'use client';

/**
 * CalendarParityHub — the Calendar settings surface (Sync & share).
 *
 * Tabbed hub wiring the six backend backlog macros to real, purpose-built
 * UI: external account sync (ICS feed subscription), per-calendar sharing
 * + permissions, reminders that actually fire, working-location / OOO
 * status events, video-conference link auto-generation, and guest RSVP +
 * invites. Every value here is real user input or computed platform state
 * — no seed or mock data.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  RefreshCw, Users2, BellRing, MapPin, Video, MailCheck,
  Plus, Trash2, Loader2, Check, X, Link2, AlertCircle,
  LayoutDashboard, CalendarSearch, Send,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { browserTimeZone, calendarDateKey, fromZonedInputValue, shiftDateKey, toZonedInputValue, zonedWallTimeToUtc } from '@/lib/calendar-date';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui';
import { useSmartPolling } from '@/hooks/useSmartPolling';
import { copyText, deliveryLabel, rsvpLabel } from '@/components/calendar/almanac';

// ── Shared types ──────────────────────────────────────────────────────
interface Calendar { id: string; name: string; color: string; isDefault: boolean }
interface Account {
  id: string; provider: string; label: string; icsUrl: string;
  direction: string; lastSyncAt: string | null; lastSyncCount: number;
}
interface Share {
  id: string; calendarId: string; calendarName: string;
  sharedWith: string; role: string;
}
interface Reminder {
  id: string; eventTitle: string; occurrenceStart: string; offsetMin: number;
  fireAt?: string; missed?: boolean; snoozedUntil?: string | null;
}
interface StatusEvent {
  id: string; title: string; eventCategory: string; start: string;
  end: string; blocksAvailability: boolean; allDay?: boolean;
}
interface CalEvent { id: string; title: string; start: string; conferenceLink?: string }
interface Invite {
  id: string; token: string; eventId: string; eventTitle: string;
  guest: string; rsvp: string;
  delivery?: string; inviteUrl?: string; ics?: string; respondedAt?: string | null;
}

type Tab = 'dashboard' | 'sync' | 'sharing' | 'reminders' | 'status' | 'conference' | 'invites' | 'conflicts' | 'trash';

const TABS: { id: Tab; label: string; icon: typeof RefreshCw }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'sync', label: 'Account Sync', icon: RefreshCw },
  { id: 'sharing', label: 'Sharing', icon: Users2 },
  { id: 'reminders', label: 'Reminders', icon: BellRing },
  { id: 'status', label: 'Working / OOO', icon: MapPin },
  { id: 'conference', label: 'Video Links', icon: Video },
  { id: 'invites', label: 'Guest RSVP', icon: MailCheck },
  { id: 'conflicts', label: 'Conflicts & Availability', icon: CalendarSearch },
  { id: 'trash', label: 'Trash', icon: Trash2 },
];

const RSVP_COLOR: Record<string, string> = {
  accepted: 'text-emerald-400',
  declined: 'text-rose-400',
  tentative: 'text-amber-400',
  pending: 'text-gray-400',
};

function fmt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

export function CalendarParityHub({ onUseFreeTime }: { onUseFreeTime?: () => void } = {}) {
  const [tab, setTab] = useState<Tab>('dashboard');

  return (
    <div className="rounded-xl border border-lattice-border bg-lattice-surface/40">
      <div className="flex items-center gap-2 border-b border-lattice-border px-3 py-2 overflow-x-auto">
        <span className="text-xs font-bold text-gray-300 mr-1 whitespace-nowrap">
          Calendar settings
        </span>
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors',
              tab === id
                ? 'alm-action-icon border alm-border-sky'
                : 'text-gray-400 hover:text-white border border-transparent',
            )}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>
      <div className="p-3">
        {tab === 'dashboard' && <DashboardPanel />}
        {tab === 'sync' && <SyncPanel />}
        {tab === 'sharing' && <SharingPanel />}
        {tab === 'reminders' && <RemindersPanel />}
        {tab === 'status' && <StatusPanel />}
        {tab === 'conference' && <ConferencePanel />}
        {tab === 'invites' && <InvitesPanel />}
        {tab === 'conflicts' && <ConflictsAvailabilityPanel onUseFreeTime={onUseFreeTime} />}
        {tab === 'trash' && <TrashPanel />}
      </div>
    </div>
  );
}

// ── Item 1 — external account sync ────────────────────────────────────
function SyncPanel() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({ provider: 'ics', label: '', icsUrl: '', direction: 'two-way' });
  const [pushOpenId, setPushOpenId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pushForm, setPushForm] = useState({ title: '', start: '', end: '' });
  const [pushBusy, setPushBusy] = useState(false);
  const [pushResult, setPushResult] = useState<{ id: string; ok: boolean; msg: string } | null>(null);

  const refresh = useCallback(async () => {
    const r = await lensRun<{ accounts: Account[] }>('calendar', 'accounts-list', {});
    if (r.data?.ok) setAccounts(r.data.result?.accounts || []);
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function connect() {
    setErr(null);
    setNote(null);
    if (!form.label.trim()) { setErr('Account label required.'); return; }
    if (!/^https?:\/\//i.test(form.icsUrl.trim())) { setErr('A valid https iCal feed URL is required.'); return; }
    setBusy('connect');
    const r = await lensRun<{ validatedEventCount?: number }>('calendar', 'accounts-connect', {
      provider: form.provider, label: form.label.trim(),
      icsUrl: form.icsUrl.trim(), direction: form.direction,
    });
    setBusy(null);
    if (r.data?.ok) {
      const n = r.data.result?.validatedEventCount;
      setNote(`Connected — the feed was checked first and holds ${n ?? 0} event${n === 1 ? '' : 's'}. Sync pulls them into a dedicated calendar.`);
      setForm({ provider: 'ics', label: '', icsUrl: '', direction: 'two-way' });
      await refresh();
    } else { setErr(r.data?.error || 'Could not connect account.'); }
  }
  async function sync(id: string) {
    setErr(null); setBusy(id);
    const r = await lensRun<{ imported: number; updated: number }>('calendar', 'accounts-sync', { id });
    setBusy(null);
    if (!r.data?.ok) setErr(r.data?.error || 'Sync failed.');
    await refresh();
  }
  async function disconnect(id: string) {
    setBusy(id);
    const r = await lensRun('calendar', 'accounts-disconnect', { id });
    setBusy(null);
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not disconnect that account. It is still connected.'); return; }
    // F14: disconnect clears the panel's residual state — a stale sync
    // error or push result for a gone account must not linger.
    setErr(null);
    setNote(null);
    setPushResult((p) => (p && p.id === id ? null : p));
    setPushOpenId((p) => (p === id ? null : p));
    await refresh();
  }

  // Track C real two-way sync — push a one-off event straight to the connected
  // Google account via calendar.accounts-push-event (SSRF-guarded connector).
  async function pushEvent(accountId: string) {
    if (!pushForm.title.trim() || !pushForm.start) { setPushResult({ id: accountId, ok: false, msg: 'Title and start time required.' }); return; }
    setPushBusy(true);
    setPushResult(null);
    const r = await lensRun<{ pushed: boolean; providerEventId: string | null }>('calendar', 'accounts-push-event', {
      accountId,
      event: {
        title: pushForm.title.trim(),
        start: new Date(pushForm.start).toISOString(),
        end: pushForm.end ? new Date(pushForm.end).toISOString() : new Date(new Date(pushForm.start).getTime() + 3600000).toISOString(),
      },
    });
    setPushBusy(false);
    if (r.data?.ok) {
      setPushResult({ id: accountId, ok: true, msg: 'Pushed to Google Calendar.' });
      setPushForm({ title: '', start: '', end: '' });
    } else {
      setPushResult({ id: accountId, ok: false, msg: r.data?.error || 'Push failed.' });
    }
  }

  if (loading) return <Spin />;

  return (
    <div className="space-y-3">
      <SubscribeOut />
      <p className="text-xs text-gray-400">
        Connect an external Google, Outlook or Apple calendar by its public/secret
        iCal feed URL. Sync pulls live events into a dedicated calendar.
      </p>
      {note && <p className="text-xs text-emerald-300">{note}</p>}
      <div className="bg-lattice-elevated/70 border border-lattice-border rounded-lg p-3 grid sm:grid-cols-2 gap-2">
        <input value={form.label} onChange={e => setForm({ ...form, label: e.target.value })}
          placeholder="Account label (e.g. Work Google)"
          className="bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-white" />
        <input value={form.icsUrl} onChange={e => setForm({ ...form, icsUrl: e.target.value })}
          placeholder="https://...calendar.ics feed URL"
          className="bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-white" />
        <select value={form.provider} onChange={e => setForm({ ...form, provider: e.target.value })}
          className="bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-gray-200">
          {['ics', 'google', 'outlook', 'apple'].map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <div className="flex gap-2">
          <select value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value })}
            className="flex-1 bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-gray-200">
            {['two-way', 'pull', 'push'].map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <button onClick={connect} disabled={busy === 'connect'}
            className="px-3 py-1.5 rounded alm-btn-primary text-sm font-semibold inline-flex items-center gap-1 disabled:opacity-50">
            {busy === 'connect' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Connect
          </button>
        </div>
      </div>
      {err && <ErrLine msg={err} />}
      {accounts.length === 0 ? (
        <Empty msg="No connected accounts yet." />
      ) : (
        <ul className="space-y-1.5">
          {accounts.map(a => (
            <li key={a.id} className="bg-lattice-elevated/60 border border-lattice-border rounded-lg px-3 py-2">
              <div className="flex items-center gap-2">
                <Link2 className="w-3.5 h-3.5 alm-text-sky shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{a.label}</p>
                  <p className="text-[10px] text-gray-400 tabular-nums">
                    {a.provider} · {a.direction} ·{' '}
                    {a.lastSyncAt ? `synced ${fmt(a.lastSyncAt)} (${a.lastSyncCount} events)` : 'never synced'}
                  </p>
                </div>
                {a.provider === 'google' && ['push', 'two-way'].includes(a.direction) && (
                  <button onClick={() => { setPushOpenId(pushOpenId === a.id ? null : a.id); setPushResult(null); }}
                    className="px-2 py-1 rounded text-[11px] bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30 inline-flex items-center gap-1"
                    aria-expanded={pushOpenId === a.id}>
                    <Send className="w-3 h-3" /> Push event
                  </button>
                )}
                <button onClick={() => sync(a.id)} disabled={busy === a.id}
                  className="px-2 py-1 rounded text-[11px] alm-action-icon inline-flex items-center gap-1 disabled:opacity-50">
                  {busy === a.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                  Sync
                </button>
                <button onClick={() => disconnect(a.id)} className="p-1 text-rose-400 hover:text-rose-300" aria-label="Disconnect">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {pushOpenId === a.id && (
                <div className="mt-2 pt-2 border-t border-lattice-border grid sm:grid-cols-3 gap-1.5">
                  <input value={pushForm.title} onChange={e => setPushForm(f => ({ ...f, title: e.target.value }))}
                    placeholder="Event title" aria-label="Push event title"
                    className="bg-lattice-deep border border-lattice-border rounded px-2 py-1 text-xs text-white sm:col-span-1" />
                  <input type="datetime-local" value={pushForm.start} onChange={e => setPushForm(f => ({ ...f, start: e.target.value }))}
                    aria-label="Push event start" className="bg-lattice-deep border border-lattice-border rounded px-2 py-1 text-xs text-white" />
                  <div className="flex gap-1.5">
                    <input type="datetime-local" value={pushForm.end} onChange={e => setPushForm(f => ({ ...f, end: e.target.value }))}
                      aria-label="Push event end" className="flex-1 bg-lattice-deep border border-lattice-border rounded px-2 py-1 text-xs text-white" />
                    <button onClick={() => pushEvent(a.id)} disabled={pushBusy}
                      className="px-2 py-1 rounded text-[11px] bg-emerald-700 hover:bg-emerald-600 text-white font-semibold disabled:opacity-50 inline-flex items-center gap-1">
                      {pushBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                      Push
                    </button>
                  </div>
                  {pushResult?.id === a.id && (
                    pushResult.ok
                      ? <p className="sm:col-span-3 text-[11px] text-emerald-400 inline-flex items-center gap-1"><Check className="w-3 h-3" />{pushResult.msg}</p>
                      : <ErrLine msg={pushResult.msg} />
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


// ── Subscribe out: a private URL other calendar apps can follow ──────
function SubscribeOut() {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = useCallback(async (action: 'subscribe-link' | 'subscribe-rotate') => {
    const r = await lensRun<{ url: string }>('calendar', action, {});
    if (r.data?.ok && r.data.result?.url) {
      setUrl(new URL(r.data.result.url, window.location.origin).href);
      setErr(null);
    } else setErr(r.data?.error || 'Could not get your subscribe link.');
  }, []);
  useEffect(() => { void load('subscribe-link'); }, [load]);
  return (
    <div className="bg-lattice-elevated/70 border border-lattice-border rounded-lg p-3 space-y-2">
      <p className="text-xs font-semibold text-gray-200">Subscribe to your calendar from another app</p>
      <p className="text-[11px] text-gray-400">
        Paste this private link into Google, Apple or Outlook as a subscribed calendar.
        Anyone with the link can read your events, so treat it like a password —
        rotate it if it leaks and the old link stops working.
      </p>
      {err && <ErrLine msg={err} />}
      {url && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1 min-w-[200px] truncate rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-[11px] text-gray-300">{url}</span>
          <button type="button" className="alm-text-sky text-[11px] hover:underline"
            onClick={() => void copyText(url).then((done) => { if (done) setCopied(true); else setErr('Your browser blocked copying. Select the link and copy it by hand.'); })}>
            {copied ? 'Copied' : 'Copy subscribe link'}
          </button>
          <button type="button" className="text-[11px] text-gray-400 hover:underline"
            onClick={() => { setCopied(false); void load('subscribe-rotate'); }}>
            Rotate link
          </button>
        </div>
      )}
      <p className="text-[11px] text-gray-400">
        Plainly, what Calendar won&apos;t do: no text-message reminders, and no
        payments for bookings.
      </p>
    </div>
  );
}

// ── Item 2 — calendar sharing + permissions ───────────────────────────
function SharingPanel() {
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [shares, setShares] = useState<Share[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({ calendarId: '', sharedWith: '', role: 'viewer' });
  const [note, setNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [c, s] = await Promise.all([
      lensRun<{ calendars: Calendar[] }>('calendar', 'calendars-list', {}),
      lensRun<{ shares: Share[] }>('calendar', 'calendar-shares-list', {}),
    ]);
    const cals = c.data?.result?.calendars || [];
    setCalendars(cals);
    setShares(s.data?.result?.shares || []);
    setForm(f => ({ ...f, calendarId: f.calendarId || cals[0]?.id || '' }));
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function share() {
    setErr(null); setNote(null);
    if (!form.calendarId) { setErr('Select a calendar.'); return; }
    if (!form.sharedWith.trim()) { setErr('Recipient identifier or email required.'); return; }
    const r = await lensRun('calendar', 'calendar-share', {
      calendarId: form.calendarId, sharedWith: form.sharedWith.trim(), role: form.role,
    });
    if (r.data?.ok) { setNote('They can see it now.'); setForm({ ...form, sharedWith: '' }); await refresh(); }
    else setErr(r.data?.error || 'Could not share calendar.');
  }
  async function unshare(id: string) {
    setErr(null); setNote(null);
    const r = await lensRun('calendar', 'calendar-unshare', { id });
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not stop sharing. They can still see it.'); return; }
    await refresh();
  }

  if (loading) return <Spin />;

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-400">
        Share a calendar with others and control whether they can view, edit or manage it.
      </p>
      <div className="bg-lattice-elevated/70 border border-lattice-border rounded-lg p-3 flex flex-wrap gap-2 items-center">
        <select value={form.calendarId} onChange={e => setForm({ ...form, calendarId: e.target.value })}
          className="bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-gray-200">
          {calendars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input value={form.sharedWith} onChange={e => setForm({ ...form, sharedWith: e.target.value })}
          placeholder="Person (email or username)"
          className="flex-1 min-w-[160px] bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-white" />
        <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}
          className="bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-gray-200">
          {['viewer', 'editor', 'manager'].map(r => <option key={r} value={r}>{r}</option>)}
        </select>
        <button onClick={share}
          className="px-3 py-1.5 rounded alm-btn-primary text-sm font-semibold">
          Share
        </button>
      </div>
      {err && <ErrLine msg={err} />}
      {note && <p className="text-xs alm-text-sky" role="status">{note}</p>}
      {shares.length === 0 ? (
        <Empty msg="No shares yet." />
      ) : (
        <ul className="space-y-1.5">
          {shares.map(s => (
            <li key={s.id} className="flex items-center gap-2 bg-lattice-elevated/60 border border-lattice-border rounded-lg px-3 py-2">
              <Users2 className="w-3.5 h-3.5 alm-text-sky shrink-0" />
              <span className="text-xs text-white truncate flex-1">{s.sharedWith}</span>
              <span className="text-[10px] text-gray-400">{s.calendarName}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded alm-action-icon">{s.role}</span>
              <button onClick={() => unshare(s.id)} className="p-1 text-rose-400 hover:text-rose-300" aria-label="Unshare">
                <X className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Item 3 — reminders that fire ──────────────────────────────────────
function RemindersPanel() {
  const [pending, setPending] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [firedNow, setFiredNow] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const check = useCallback(async () => {
    setChecking(true);
    const r = await lensRun<{ pending: Reminder[]; firedNow: number }>(
      'calendar', 'reminders-due', {},
    );
    setChecking(false);
    if (r.data?.ok) {
      setPending(r.data.result?.pending || []);
      setFiredNow(r.data.result?.firedNow ?? 0);
      setErr(null);
    } else setErr(r.data?.error || 'Could not check reminders.');
    setLoading(false);
  }, []);
  useSmartPolling(() => { void check(); }, 60_000);

  async function acknowledge(input: { id: string; snoozeMin?: number } | { all: true }) {
    setErr(null);
    const r = await lensRun('calendar', 'reminders-acknowledge', input);
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not update that reminder.'); return; }
    await check();
  }
  const ack = (id: string) => acknowledge({ id });
  const snooze = (id: string) => acknowledge({ id, snoozeMin: 10 });
  const ackAll = () => acknowledge({ all: true });

  if (loading) return <Spin />;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="text-xs text-gray-400 flex-1">
          Reminders appear at their set time — never early. One that came due
          while you were away is marked missed, not dropped.
        </p>
        <button onClick={check} disabled={checking}
          className="px-2 py-1 rounded text-[11px] bg-lattice-elevated hover:bg-lattice-border text-gray-200 inline-flex items-center gap-1 disabled:opacity-50">
          {checking ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
          Check now
        </button>
        {pending.length > 0 && (
          <button onClick={ackAll}
            className="px-2 py-1 rounded text-[11px] alm-action-icon">
            Clear all
          </button>
        )}
      </div>
      {err && <ErrLine msg={err} />}
      {firedNow !== null && firedNow > 0 && (
        <p className="text-[11px] text-emerald-400">
          {firedNow} new reminder{firedNow !== 1 ? 's' : ''} fired.
        </p>
      )}
      {pending.length === 0 ? (
        <Empty msg="No pending reminders." />
      ) : (
        <ul className="space-y-1.5">
          {pending.map(r => (
            <li key={r.id} className="flex items-center gap-2 bg-amber-950/30 border border-amber-800/40 rounded-lg px-3 py-2">
              <BellRing className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-white truncate">{r.eventTitle}</p>
                <p className="text-[10px] text-gray-400">
                  due <span className="tabular-nums">{r.fireAt ? fmt(r.fireAt) : fmt(r.occurrenceStart)}</span>
                  {' · '}starts <span className="tabular-nums">{fmt(r.occurrenceStart)}</span>
                  {' · '}{r.offsetMin} min before
                  {r.missed && <span className="ml-1 rounded bg-rose-500/20 px-1 py-px text-rose-300">missed</span>}
                </p>
              </div>
              <button onClick={() => snooze(r.id)}
                className="px-2 py-1 rounded text-[11px] bg-lattice-elevated hover:bg-lattice-border text-gray-200">
                Snooze 10m
              </button>
              <button onClick={() => ack(r.id)}
                className="px-2 py-1 rounded text-[11px] bg-lattice-elevated hover:bg-lattice-border text-gray-200 inline-flex items-center gap-1">
                <Check className="w-3 h-3" /> Dismiss
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Item 4 — working-location + out-of-office events ──────────────────
function StatusPanel() {
  const [events, setEvents] = useState<StatusEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({
    kind: 'working-location', detail: '',
    start: toZonedInputValue(new Date(), browserTimeZone()),
    end: '', allDay: false,
  });

  const refresh = useCallback(async () => {
    const r = await lensRun<{ statusEvents: StatusEvent[] }>(
      'calendar', 'status-events-list', { includeAll: true },
    );
    if (r.data?.ok) setEvents(r.data.result?.statusEvents || []);
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  async function removeStatus(id: string) {
    // Two-step inline confirm; the delete is soft (F12) — the block
    // leaves this list at once and sits in the Trash tab.
    if (confirmDeleteId !== id) { setConfirmDeleteId(id); return; }
    setConfirmDeleteId(null);
    setErr(null);
    const r = await lensRun('calendar', 'events-delete', { id });
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not delete that.'); return; }
    await refresh();
  }

  async function create() {
    setErr(null);
    if (!form.start) { setErr('Start date/time required.'); return; }
    const tz = browserTimeZone();
    let startIso: string;
    let endIso: string | undefined;
    if (form.allDay) {
      // F13: "All day" means the calendar day in the user's zone —
      // zoned midnight to zoned midnight, whatever time was picked.
      const dateKey = form.start.slice(0, 10);
      const [y, m, d] = dateKey.split('-').map(Number);
      if (!y || !m || !d) { setErr('Start date required.'); return; }
      startIso = zonedWallTimeToUtc(tz, { year: y, month: m, day: d, hour: 0, minute: 0, second: 0 }).toISOString();
      const nk = shiftDateKey(dateKey, 1).split('-').map(Number);
      endIso = zonedWallTimeToUtc(tz, { year: nk[0], month: nk[1], day: nk[2], hour: 0, minute: 0, second: 0 }).toISOString();
    } else {
      const s = fromZonedInputValue(form.start, tz);
      if (!s) { setErr('Start date/time required.'); return; }
      startIso = s.toISOString();
      const e = form.end ? fromZonedInputValue(form.end, tz) : null;
      endIso = e ? e.toISOString() : undefined;
    }
    const r = await lensRun('calendar', 'status-event-create', {
      kind: form.kind,
      detail: form.detail.trim(),
      start: startIso,
      end: endIso,
      allDay: form.allDay,
    });
    if (r.data?.ok) { setForm({ ...form, detail: '' }); await refresh(); }
    else setErr(r.data?.error || 'Could not create status event.');
  }

  if (loading) return <Spin />;

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-400">
        Set your working location, out-of-office or focus-time blocks. OOO and
        focus-time block availability so you are not double-booked.
      </p>
      <div className="bg-lattice-elevated/70 border border-lattice-border rounded-lg p-3 space-y-2">
        <div className="flex flex-wrap gap-2">
          {[
            { v: 'working-location', l: 'Working location' },
            { v: 'out-of-office', l: 'Out of office' },
            { v: 'focus-time', l: 'Focus time' },
          ].map(k => (
            <button key={k.v} onClick={() => setForm({ ...form, kind: k.v })}
              className={cn('px-2.5 py-1 rounded-lg text-xs border',
                form.kind === k.v
                  ? 'alm-action-icon border alm-border-sky'
                  : 'border-lattice-border text-gray-400 hover:border-white/20')}>
              {k.l}
            </button>
          ))}
        </div>
        <input value={form.detail} onChange={e => setForm({ ...form, detail: e.target.value })}
          placeholder={form.kind === 'working-location' ? 'Where? (e.g. Home office)' : 'Detail (e.g. Vacation)'}
          className="w-full bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-white" />
        <div className="flex flex-wrap gap-2 items-center text-xs text-gray-400">
          <label>Start
            <input type="datetime-local" value={form.start} onChange={e => setForm({ ...form, start: e.target.value })}
              className="ml-1 bg-lattice-deep border border-lattice-border rounded px-1.5 py-1 text-gray-200" />
          </label>
          <label>End
            <input type="datetime-local" value={form.end} onChange={e => setForm({ ...form, end: e.target.value })}
              className="ml-1 bg-lattice-deep border border-lattice-border rounded px-1.5 py-1 text-gray-200" />
          </label>
          <label className="inline-flex items-center gap-1">
            <input type="checkbox" checked={form.allDay} onChange={e => setForm({ ...form, allDay: e.target.checked })} />
            All day
          </label>
          <button onClick={create}
            className="ml-auto px-3 py-1 rounded alm-btn-primary font-semibold">
            Add
          </button>
        </div>
      </div>
      {err && <ErrLine msg={err} />}
      {events.length === 0 ? (
        <Empty msg="No working-location or OOO events yet." />
      ) : (
        <ul className="space-y-1.5">
          {events.map(e => (
            <li key={e.id} className="flex items-center gap-2 bg-lattice-elevated/60 border border-lattice-border rounded-lg px-3 py-2">
              <MapPin className="w-3.5 h-3.5 alm-text-sky shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-white truncate">{e.title}</p>
                <p className="text-[10px] text-gray-400 tabular-nums">{e.allDay
                  ? `All day · ${new Date(e.start).toLocaleDateString('en-US', { timeZone: browserTimeZone(), month: 'short', day: 'numeric' })}`
                  : `${fmt(e.start)} → ${fmt(e.end)}`}</p>
              </div>
              <span className={cn('text-[10px] px-1.5 py-0.5 rounded',
                e.blocksAvailability ? 'bg-rose-600/20 text-rose-300' : 'bg-lattice-border/40 text-gray-300')}>
                {e.blocksAvailability ? 'blocks availability' : 'visible only'}
              </span>
              <button onClick={() => void removeStatus(e.id)}
                className={cn('px-2 py-1 rounded text-[11px] shrink-0', confirmDeleteId === e.id ? 'bg-rose-600 text-white font-semibold' : 'text-rose-300 hover:bg-rose-500/10')}
                aria-label={confirmDeleteId === e.id ? `Confirm delete ${e.title}` : `Delete ${e.title}`}>
                {confirmDeleteId === e.id ? 'Delete?' : <Trash2 className="w-3.5 h-3.5" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Item 5 — video-conference link auto-generation ────────────────────
function ConferencePanel() {
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [provider, setProvider] = useState('jitsi');
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const now = Date.now();
    const r = await lensRun<{ events: CalEvent[] }>('calendar', 'events-list', {
      rangeStart: new Date(now - 86_400_000).toISOString(),
      rangeEnd: new Date(now + 90 * 86_400_000).toISOString(),
    });
    if (r.data?.ok) {
      const seen = new Set<string>();
      const uniq = (r.data.result?.events || []).filter(e => {
        if (seen.has(e.id)) return false;
        seen.add(e.id); return true;
      });
      setEvents(uniq);
    }
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function generate(eventId: string) {
    setBusy(eventId); setErr(null);
    const r = await lensRun('calendar', 'conference-generate', { eventId, provider });
    setBusy(null);
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not add a video link.'); return; }
    await refresh();
  }
  async function clear(eventId: string) {
    setBusy(eventId); setErr(null);
    const r = await lensRun('calendar', 'conference-clear', { eventId });
    setBusy(null);
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not remove that video link.'); return; }
    await refresh();
  }

  if (loading) return <Spin />;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="text-xs text-gray-400 flex-1">
          Auto-generate a joinable video-conference room for any event. Rooms are
          free and keyless.
        </p>
        <select value={provider} onChange={e => setProvider(e.target.value)}
          className="bg-lattice-deep border border-lattice-border rounded px-2 py-1 text-xs text-gray-200">
          <option value="jitsi">Jitsi Meet</option>
          <option value="concord">Concord Meet</option>
        </select>
      </div>
      {err && <ErrLine msg={err} />}
      {events.length === 0 ? (
        <Empty msg="No events yet — create an event to add a video link." />
      ) : (
        <ul className="space-y-1.5">
          {events.map(e => (
            <li key={e.id} className="flex items-center gap-2 bg-lattice-elevated/60 border border-lattice-border rounded-lg px-3 py-2">
              <Video className="w-3.5 h-3.5 alm-text-sky shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-white truncate">{e.title}</p>
                {e.conferenceLink
                  ? <a href={e.conferenceLink} target="_blank" rel="noreferrer"
                      className="text-[10px] alm-text-sky hover:underline truncate block">{e.conferenceLink}</a>
                  : <p className="text-[10px] text-gray-400">no video link</p>}
              </div>
              {e.conferenceLink ? (
                <button onClick={() => clear(e.id)} disabled={busy === e.id}
                  className="px-2 py-1 rounded text-[11px] bg-lattice-elevated hover:bg-lattice-border text-gray-300 disabled:opacity-50">
                  Remove
                </button>
              ) : (
                <button onClick={() => generate(e.id)} disabled={busy === e.id}
                  className="px-2 py-1 rounded text-[11px] alm-action-icon inline-flex items-center gap-1 disabled:opacity-50">
                  {busy === e.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                  Add link
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Item 6 — guest RSVP + invites ─────────────────────────────────────
function InvitesPanel() {
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState('');
  const [guests, setGuests] = useState('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState<Invite[]>([]);
  const [copiedGuest, setCopiedGuest] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    const now = Date.now();
    const r = await lensRun<{ events: CalEvent[] }>('calendar', 'events-list', {
      rangeStart: new Date(now - 86_400_000).toISOString(),
      rangeEnd: new Date(now + 90 * 86_400_000).toISOString(),
    });
    if (r.data?.ok) {
      const seen = new Set<string>();
      const uniq = (r.data.result?.events || []).filter(e => {
        if (seen.has(e.id)) return false;
        seen.add(e.id); return true;
      });
      setEvents(uniq);
      setSelectedEvent(s => s || uniq[0]?.id || '');
    }
    setLoading(false);
  }, []);
  const loadInvites = useCallback(async (eventId: string) => {
    if (!eventId) { setInvites([]); setCounts({}); return; }
    const r = await lensRun<{ invites: Invite[]; rsvpCounts: Record<string, number> }>(
      'calendar', 'invites-list', { eventId },
    );
    if (r.data?.ok) {
      setInvites(r.data.result?.invites || []);
      setCounts(r.data.result?.rsvpCounts || {});
    }
  }, []);
  useEffect(() => { void loadEvents(); }, [loadEvents]);
  useEffect(() => { void loadInvites(selectedEvent); }, [selectedEvent, loadInvites]);

  async function send() {
    setErr(null);
    if (!selectedEvent) { setErr('Select an event.'); return; }
    const list = guests.split(/[,\n]/).map(g => g.trim()).filter(Boolean);
    if (list.length === 0) { setErr('Add at least one guest email or identifier.'); return; }
    const r = await lensRun('calendar', 'invites-send', {
      eventId: selectedEvent, guests: list, message: message.trim(),
    });
    if (r.data?.ok) {
      setSent(((r.data.result as { invites?: Invite[] } | undefined)?.invites) || []);
      setGuests(''); setMessage(''); await loadInvites(selectedEvent);
    }
    else setErr(r.data?.error || 'Could not send invites.');
  }
  async function revoke(id: string) {
    setErr(null);
    const r = await lensRun('calendar', 'invite-revoke', { id });
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not revoke that invite. The guest can still answer it.'); return; }
    await loadInvites(selectedEvent);
  }

  if (loading) return <Spin />;

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-400">
        Invite guests to an event. People with a Concord account get a notice;
        others are emailed a calendar file, or you get a link to copy and send
        yourself. Guests answer for themselves — answers show here read-only.
      </p>
      {events.length === 0 ? (
        <Empty msg="No events yet — create an event to invite guests." />
      ) : (
        <>
          <div className="bg-lattice-elevated/70 border border-lattice-border rounded-lg p-3 space-y-2">
            <select value={selectedEvent} onChange={e => setSelectedEvent(e.target.value)}
              className="w-full bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-gray-200">
              {events.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
            <textarea value={guests} onChange={e => setGuests(e.target.value)}
              placeholder="Guest emails / usernames, comma or newline separated"
              rows={2}
              className="w-full bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-white resize-none" />
            <input value={message} onChange={e => setMessage(e.target.value)}
              placeholder="Optional message"
              className="w-full bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-sm text-white" />
            <button onClick={send}
              className="px-3 py-1.5 rounded alm-btn-primary text-sm font-semibold inline-flex items-center gap-1">
              <MailCheck className="w-3.5 h-3.5" /> Send invites
            </button>
          </div>
          {err && <ErrLine msg={err} />}
          {sent.length > 0 && (
            <ul className="space-y-1" aria-label="How each guest was reached">
              {sent.map(iv => (
                <li key={iv.guest} className="flex flex-wrap items-center gap-2 text-[11px] text-gray-300">
                  <span className="font-medium">{iv.guest}</span>
                  <span className="text-gray-400">{deliveryLabel(iv.delivery)}</span>
                  {iv.delivery === 'copy' && iv.inviteUrl && (
                    <button type="button" className="alm-text-sky hover:underline"
                      onClick={() => { const href = new URL(iv.inviteUrl!, window.location.origin).href; void copyText(href).then((done) => { if (done) setCopiedGuest(iv.guest); else setErr(`Your browser blocked copying. The link is ${href}`); }); }}>
                      {copiedGuest === iv.guest ? 'Copied' : 'Copy invite link'}
                    </button>
                  )}
                  {iv.delivery === 'copy' && iv.ics && (
                    <button type="button" className="alm-text-sky hover:underline"
                      onClick={() => {
                        const url = URL.createObjectURL(new Blob([iv.ics!], { type: 'text/calendar;charset=utf-8' }));
                        const a = document.createElement('a'); a.href = url; a.download = 'invite.ics'; a.click();
                        URL.revokeObjectURL(url);
                      }}>
                      Download .ics
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {invites.length > 0 && (
            <div className="flex flex-wrap gap-2 text-[11px]">
              {(['accepted', 'tentative', 'declined', 'pending'] as const).map(k => (
                <span key={k} className={cn('px-1.5 py-0.5 rounded bg-lattice-elevated', RSVP_COLOR[k])}>
                  {k}: {counts[k] || 0}
                </span>
              ))}
            </div>
          )}
          {invites.length === 0 ? (
            <Empty msg="No invites for this event yet." />
          ) : (
            <ul className="space-y-1.5">
              {invites.map(iv => (
                <li key={iv.id} className="flex items-center gap-2 bg-lattice-elevated/60 border border-lattice-border rounded-lg px-3 py-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-white truncate">{iv.guest}</p>
                    <p className={cn('text-[10px]', RSVP_COLOR[iv.rsvp])}>
                      {rsvpLabel(iv.rsvp, iv.respondedAt)}{iv.delivery ? ` · ${deliveryLabel(iv.delivery)}` : ''}
                    </p>
                  </div>
                  <button onClick={() => revoke(iv.id)} className="p-1 text-rose-400 hover:text-rose-300" aria-label="Revoke invite">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ── Dashboard — at-a-glance summary (calendar-dashboard-summary) ──────
interface DashboardSummary {
  calendarCount: number; eventsToday: number; eventsThisWeek: number;
  openTasks: number; overdueTasks: number; unblockedTasks: number;
}
function DashboardPanel() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true); setErr(null);
    const r = await lensRun<DashboardSummary>('calendar', 'calendar-dashboard-summary', { tz: browserTimeZone() });
    if (r.data?.ok) setSummary(r.data.result || null);
    else setErr(r.data?.error || 'Could not load dashboard summary.');
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  if (loading) return <Spin />;
  if (err) return <ErrLine msg={err} />;
  if (!summary) return <Empty msg="No dashboard data yet." />;

  const tiles: { label: string; value: number; tone: string }[] = [
    { label: 'Calendars', value: summary.calendarCount, tone: 'text-white' },
    { label: 'Events today', value: summary.eventsToday, tone: 'alm-text-sky' },
    { label: 'Events this week', value: summary.eventsThisWeek, tone: 'alm-text-sky' },
    { label: 'Open tasks', value: summary.openTasks, tone: 'text-white' },
    { label: 'Overdue tasks', value: summary.overdueTasks, tone: summary.overdueTasks > 0 ? 'text-rose-400' : 'text-white' },
    { label: 'Unblocked tasks', value: summary.unblockedTasks, tone: 'text-emerald-400' },
  ];
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs text-gray-400">Real-time snapshot across every calendar and task you own.</p>
        <button onClick={() => void refresh()} className="p-1 text-gray-400 hover:text-white" aria-label="Refresh dashboard">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {tiles.map(t => (
          <div key={t.label} className="bg-lattice-elevated/60 border border-lattice-border rounded-lg px-3 py-2">
            <p className={cn('text-xl font-bold tabular-nums', t.tone)}>{t.value}</p>
            <p className="text-[10px] text-gray-400">{t.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Conflicts & availability — against the user's REAL saved calendar ─
// (calendar.conflicts-check / calendar.availability-find — STATE-backed,
// distinct from the scratch-pad detectConflicts/findAvailability calculators
// in ScheduleAnalyzer, which operate on ad-hoc pasted events.)
interface ConflictRow { eventId: string; title: string; start: string; end: string }
interface FreeSlot { start: string; end: string }
function ConflictsAvailabilityPanel({ onUseFreeTime }: { onUseFreeTime?: () => void } = {}) {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [conflicts, setConflicts] = useState<ConflictRow[] | null>(null);
  const [conflictErr, setConflictErr] = useState<string | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);

  const [day, setDay] = useState(() => calendarDateKey());
  const [durationMin, setDurationMin] = useState(30);
  const [slots, setSlots] = useState<FreeSlot[] | null>(null);
  const [availErr, setAvailErr] = useState<string | null>(null);
  const [availBusy, setAvailBusy] = useState(false);


  // Group free time: invitees + range + duration → shared free slots.
  const [groupGuests, setGroupGuests] = useState('');
  const [rangeStart, setRangeStart] = useState(() => calendarDateKey());
  const [rangeEnd, setRangeEnd] = useState(() => shiftDateKey(calendarDateKey(), 7));
  const [groupDuration, setGroupDuration] = useState(60);
  const [workStart, setWorkStart] = useState(9);
  const [workEnd, setWorkEnd] = useState(17);
  const [groupSlots, setGroupSlots] = useState<FreeSlot[] | null>(null);
  const [groupPeople, setGroupPeople] = useState<Array<{ name: string; tz?: string; busyCount?: number }>>([]);
  const [groupUnknown, setGroupUnknown] = useState<string[]>([]);
  const [groupErr, setGroupErr] = useState<string | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);

  async function findGroupSlots() {
    const invitees = groupGuests.split(/[,\n]/).map(g => g.trim()).filter(Boolean);
    if (invitees.length === 0) { setGroupErr('Add at least one person (username or email).'); return; }
    setGroupBusy(true); setGroupErr(null); setGroupSlots(null);
    const r = await lensRun<{ slots: FreeSlot[]; people: typeof groupPeople; unknown: string[] }>(
      'calendar', 'availability-group', {
        invitees, rangeStart, rangeEnd, durationMin: groupDuration,
        tz: browserTimeZone(), workStartHour: workStart, workEndHour: workEnd,
      });
    setGroupBusy(false);
    if (r.data?.ok) {
      setGroupSlots(r.data.result?.slots || []);
      setGroupPeople(r.data.result?.people || []);
      setGroupUnknown(r.data.result?.unknown || []);
    } else setGroupErr(r.data?.error || 'Could not find a shared free time.');
  }

  function pickFreeTime(slot: FreeSlot) {
    const invitees = groupGuests.split(/[,\n]/).map(g => g.trim()).filter(Boolean);
    try {
      sessionStorage.setItem('concord:calendar:prefill', JSON.stringify({
        start: slot.start, end: slot.end, guests: invitees,
      }));
    } catch { /* the grid still opens; guests can be re-added */ }
    onUseFreeTime?.();
  }

  async function checkConflicts() {
    if (!start || !end) { setConflictErr('Start and end required.'); return; }
    setConflictBusy(true); setConflictErr(null); setConflicts(null);
    const r = await lensRun<{ hasConflict: boolean; conflicts: ConflictRow[] }>('calendar', 'conflicts-check', {
      start: new Date(start).toISOString(), end: new Date(end).toISOString(),
    });
    setConflictBusy(false);
    if (r.data?.ok) setConflicts(r.data.result?.conflicts || []);
    else setConflictErr(r.data?.error || 'Could not check conflicts.');
  }

  async function findSlots() {
    setAvailBusy(true); setAvailErr(null); setSlots(null);
    const r = await lensRun<{ freeSlots: FreeSlot[] }>('calendar', 'availability-find', { day, durationMin, tz: browserTimeZone() });
    setAvailBusy(false);
    if (r.data?.ok) setSlots(r.data.result?.freeSlots || []);
    else setAvailErr(r.data?.error || 'Could not find availability.');
  }

  return (
    <div className="grid md:grid-cols-2 gap-4">
      <div className="space-y-2">
        <p className="text-xs font-semibold text-gray-200">Check a time window against my real calendar</p>
        <div className="flex flex-col gap-1.5">
          <input type="datetime-local" value={start} onChange={e => setStart(e.target.value)}
            aria-label="Conflict check start" className="bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-xs text-white" />
          <input type="datetime-local" value={end} onChange={e => setEnd(e.target.value)}
            aria-label="Conflict check end" className="bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-xs text-white" />
          <button onClick={checkConflicts} disabled={conflictBusy}
            className="px-3 py-1.5 rounded alm-btn-primary text-xs font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-1">
            {conflictBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarSearch className="w-3.5 h-3.5" />}
            Check conflicts
          </button>
        </div>
        {conflictErr && <ErrLine msg={conflictErr} />}
        {conflicts && (
          conflicts.length === 0
            ? <p className="text-xs text-emerald-400 inline-flex items-center gap-1"><Check className="w-3 h-3" />No conflicts in this window.</p>
            : (
              <ul className="space-y-1">
                {conflicts.map(c => (
                  <li key={`${c.eventId}-${c.start}`} className="text-[11px] text-rose-300 bg-rose-500/5 border border-rose-500/20 rounded px-2 py-1">
                    {c.title} · <span className="tabular-nums">{fmt(c.start)} – {fmt(c.end)}</span>
                  </li>
                ))}
              </ul>
            )
        )}
      </div>
      <div className="space-y-2">
        <p className="text-xs font-semibold text-gray-200">Find free slots on my real calendar</p>
        <div className="flex flex-col gap-1.5">
          <input type="date" value={day} onChange={e => setDay(e.target.value)}
            aria-label="Availability day" className="bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-xs text-white" />
          <div className="flex items-center gap-2">
            <input type="number" min={15} max={480} step={15} value={durationMin}
              onChange={e => setDurationMin(Number(e.target.value) || 30)}
              aria-label="Slot duration minutes" className="w-20 bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-xs text-white" />
            <span className="text-[11px] text-gray-400">minutes, 9am–6pm work window</span>
          </div>
          <button onClick={findSlots} disabled={availBusy}
            className="px-3 py-1.5 rounded alm-btn-primary text-xs font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-1">
            {availBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarSearch className="w-3.5 h-3.5" />}
            Find slots
          </button>
        </div>
        {availErr && <ErrLine msg={availErr} />}
        {slots && (
          slots.length === 0
            ? <Empty msg="No free slots of that length in the work window." />
            : (
              <ul className="space-y-1">
                {slots.map(s => (
                  <li key={s.start} className="text-[11px] text-emerald-300 bg-emerald-500/5 border border-emerald-500/20 rounded px-2 py-1 tabular-nums">
                    {fmt(s.start)} – {fmt(s.end)}
                  </li>
                ))}
              </ul>
            )
        )}
      </div>

      <div className="space-y-2 md:col-span-2 border-t border-lattice-border pt-3">
        <p className="text-xs font-semibold text-gray-200">Find a time that works for everyone</p>
        <p className="text-[11px] text-gray-400">
          Add people by username or email and a date range. Busy times and working
          hours are respected in each person&apos;s own time zone ({browserTimeZone().replace(/_/g, ' ')} for you).
        </p>
        <textarea value={groupGuests} onChange={e => setGroupGuests(e.target.value)} rows={2}
          placeholder="People — usernames or emails, comma or newline separated"
          aria-label="Free-time invitees"
          className="w-full bg-lattice-deep border border-lattice-border rounded px-2 py-1.5 text-xs text-white resize-none" />
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-400">
          <label>From <input type="date" value={rangeStart} onChange={e => setRangeStart(e.target.value)} aria-label="Range start"
            className="bg-lattice-deep border border-lattice-border rounded px-2 py-1 text-xs text-white" /></label>
          <label>To <input type="date" value={rangeEnd} onChange={e => setRangeEnd(e.target.value)} aria-label="Range end"
            className="bg-lattice-deep border border-lattice-border rounded px-2 py-1 text-xs text-white" /></label>
          <label>Length
            <select value={groupDuration} onChange={e => setGroupDuration(Number(e.target.value))} aria-label="Meeting length"
              className="ml-1 bg-lattice-deep border border-lattice-border rounded px-1.5 py-1 text-xs text-gray-200">
              {[30, 45, 60, 90, 120].map(m => <option key={m} value={m}>{m} min</option>)}
            </select>
          </label>
          <label>Work hours
            <input type="number" min={0} max={23} value={workStart} onChange={e => setWorkStart(Number(e.target.value) || 0)} aria-label="Work start hour"
              className="ml-1 w-14 bg-lattice-deep border border-lattice-border rounded px-1.5 py-1 text-xs text-white" />
            –
            <input type="number" min={1} max={24} value={workEnd} onChange={e => setWorkEnd(Number(e.target.value) || 17)} aria-label="Work end hour"
              className="w-14 bg-lattice-deep border border-lattice-border rounded px-1.5 py-1 text-xs text-white" />
          </label>
          <button onClick={() => void findGroupSlots()} disabled={groupBusy}
            className="alm-btn-primary px-3 py-1.5 rounded text-xs font-semibold disabled:opacity-50 inline-flex items-center gap-1">
            {groupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarSearch className="w-3.5 h-3.5" />}
            Find free times
          </button>
        </div>
        {groupErr && <ErrLine msg={groupErr} />}
        {groupUnknown.length > 0 && (
          <p className="text-[11px] text-amber-300">Not counted (no calendar we can read): {groupUnknown.join(', ')}</p>
        )}
        {groupPeople.length > 0 && (
          <p className="text-[11px] text-gray-400">
            Checked: {groupPeople.map(p => `${p.name}${p.tz ? ` (${p.tz.replace(/_/g, ' ')})` : ''}`).join(' · ')}
          </p>
        )}
        {groupSlots && (groupSlots.length === 0
          ? <Empty msg="No shared free time of that length in that range." />
          : (
            <ul className="space-y-1">
              {groupSlots.map(slot => (
                <li key={slot.start} className="flex flex-wrap items-center gap-2 text-[11px] bg-lattice-elevated/50 border border-lattice-border rounded px-2 py-1.5">
                  <span className="tabular-nums text-gray-200">{fmt(slot.start)} – {fmt(slot.end)}</span>
                  <button type="button" onClick={() => pickFreeTime(slot)} className="alm-text-sky ml-auto hover:underline">
                    Use this time
                  </button>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </div>
  );
}

// ── Shared primitives ─────────────────────────────────────────────────
// Tab-body loading placeholder, shaped like the row lists each panel
// renders once loaded (rather than a bare spinner) — real skeleton rows,
// not a fabricated preview of content.
function Spin() {
  return (
    <div className="space-y-1.5" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading</span>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="bg-lattice-elevated/60 border border-lattice-border rounded-lg px-3 py-2">
          <Skeleton variant="line" width="55%" className="mb-1.5" />
          <Skeleton variant="line" width="30%" height="0.625rem" />
        </div>
      ))}
    </div>
  );
}
function Empty({ msg }: { msg: string }) {
  return <p className="text-xs text-gray-400 italic py-2">{msg}</p>;
}
function ErrLine({ msg }: { msg: string }) {
  return (
    <p role="alert" className="text-[11px] text-rose-400 inline-flex items-center gap-1">
      <AlertCircle className="w-3 h-3" /> {msg}
    </p>
  );
}


// ── Trash — soft-deleted events (F12) ────────────────────────────────
interface TrashedEvent { id: string; title: string; start: string; end: string; deletedAt: string }
function TrashPanel() {
  const [items, setItems] = useState<TrashedEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmPermanentId, setConfirmPermanentId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await lensRun<{ events: TrashedEvent[]; count: number }>('calendar', 'events-trash-list', {});
    if (r.data?.ok) setItems(r.data.result?.events || []);
    else setErr(r.data?.error || 'Could not load the trash.');
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function restore(id: string) {
    setErr(null);
    const r = await lensRun('calendar', 'events-restore', { id });
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not restore that event.'); return; }
    await load();
  }
  async function destroy(id: string) {
    if (confirmPermanentId !== id) { setConfirmPermanentId(id); return; }
    setConfirmPermanentId(null);
    setErr(null);
    const r = await lensRun('calendar', 'events-delete-permanent', { id });
    if (!r.data?.ok) { setErr(r.data?.error || 'Could not delete that event. It is still in the trash.'); return; }
    await load();
  }

  if (loading) return <Spin />;
  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-400">
        Deleted events live here until you empty the trash. Restoring puts an event
        back on your calendar exactly as it was.
      </p>
      {err && <ErrLine msg={err} />}
      {items.length === 0 ? (
        <Empty msg="Trash is empty." />
      ) : (
        <ul className="space-y-1.5">
          {items.map((e) => (
            <li key={e.id} className="flex items-center gap-2 bg-lattice-elevated/50 border border-lattice-border rounded-lg px-3 py-2">
              <Trash2 className="w-3.5 h-3.5 text-lattice-muted shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-white truncate">{e.title}</p>
                <p className="text-[10px] text-gray-400 tabular-nums">
                  {fmt(e.start)} · deleted {fmt(e.deletedAt)}
                </p>
              </div>
              <button onClick={() => void restore(e.id)}
                className="px-2 py-1 rounded text-[11px] alm-action-icon">
                Restore
              </button>
              <button onClick={() => void destroy(e.id)}
                className={cn('px-2 py-1 rounded text-[11px]', confirmPermanentId === e.id ? 'bg-rose-600 text-white font-semibold' : 'bg-lattice-elevated hover:bg-lattice-border text-rose-300')}>
                {confirmPermanentId === e.id ? 'Delete forever?' : 'Delete forever'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
