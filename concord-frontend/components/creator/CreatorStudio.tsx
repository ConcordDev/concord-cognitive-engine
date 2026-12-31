'use client';

/**
 * Creator — Creator Studio v2 (approved look 2026-12-22 17:41 ET;
 * Fan Club v1 rejected). Warm off-white/charcoal, amber sole action.
 * Tabs once: Overview · Creations · Feedback · Sales · Public
 * profile · Plan · Audience · Media kit. Record only: sales,
 * supporters and payouts are records — payments/charging not open,
 * totals per currency, On Concord vs received-elsewhere halves
 * apart. Profile draft is not published until publish confirmed;
 * preview-as-visitor shows only the published profile. Feedback
 * replies recorded, not sent. Audience entered/imported snapshots,
 * nothing pulled live. Counters operator-recorded; no sparkline or
 * referrer share invented. Old creator panels unmounted
 * (do-not-rewire), records preserved.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';
import './creator-studio.css';
import { ListingsPanel } from './ListingsPanel';
import { CascadeTreePanel } from './CascadeTreePanel';

type Room = 'overview' | 'creations' | 'feedback' | 'sales' | 'listings' | 'royalties' | 'profile' | 'plan' | 'audience' | 'mediakit';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'creations', label: 'Creations' },
  { id: 'feedback', label: 'Feedback' }, { id: 'sales', label: 'Sales' },
  { id: 'listings', label: 'Listings' }, { id: 'royalties', label: 'Royalties' },
  { id: 'profile', label: 'Public profile' }, { id: 'plan', label: 'Plan' },
  { id: 'audience', label: 'Audience' }, { id: 'mediakit', label: 'Media kit' },
];
const AMBER = 'var(--cs-amber)';

// Profile links are only made clickable when they are full https URLs,
// the same rule the server applies when the profile is saved.
function httpsHref(link: string): string | null {
  try {
    const u = new URL(link);
    return u.protocol === 'https:' && u.hostname.includes('.') ? u.href : null;
  } catch {
    return null;
  }
}

function ConfirmButton({ question, onConfirm, children, className, disabled, ...rest }:
  { question: string; onConfirm: () => unknown; children: React.ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span role="alertdialog" aria-label={question} className="inline-flex flex-wrap items-center gap-2 text-sm font-semibold">
        {question}
        <button type="button" disabled={disabled} className={className} onClick={() => { setAsking(false); void onConfirm(); }}>{children}</button>
        <button type="button" className={className} onClick={() => setAsking(false)}>Keep</button>
      </span>
    );
  }
  return <button {...rest} type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
}

const STAGE_LABEL: Record<string, string> = {
  idea: 'Idea', scripted: 'Making', in_production: 'Making', scheduled: 'Scheduled', published: 'Posted',
};

const panel = 'rounded-xl border border-[color:var(--cs-line)] bg-[color:var(--cs-card)] shadow-[0_2px_10px_var(--cs-shadow)]';
const inputCls = 'w-full rounded-lg border border-[color:var(--cs-line-2)] bg-[color:var(--cs-card)] px-2.5 py-2 text-sm text-[color:var(--cs-ink)] placeholder:text-[color:var(--cs-hint)] focus:outline-none focus:ring-2 focus:ring-[color:var(--cs-amber-ring)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--cs-mute)]';
const btnMain = 'min-h-[40px] rounded-lg px-4 py-2 text-sm font-bold text-[color:var(--cs-on-amber)] disabled:opacity-50';
const btnQuiet = 'min-h-[40px] rounded-lg border border-[color:var(--cs-mute)] bg-[color:var(--cs-card)] px-3 py-1.5 text-sm font-medium text-[color:var(--cs-ink)] hover:bg-[color:var(--cs-wash)] disabled:opacity-50';
const btnLink = 'text-xs font-medium text-[color:var(--cs-mute)] underline-offset-2 hover:underline disabled:opacity-50';
const chip = 'rounded-full border border-[color:var(--cs-line)] bg-[color:var(--cs-wash)] px-2 py-0.5 text-[11px] font-bold text-[color:var(--cs-ink-2)]';

function studioWords(message: string): string {
  if (/STATE unavailable/i.test(message)) return 'The studio could not reach its records just now — nothing was changed. Try again in a moment.';
  if (/not found/i.test(message)) return 'That record is no longer in your studio — nothing was changed.';
  if (/auth_required/i.test(message)) return 'Sign in to open your studio.';
  return message;
}

async function runRaw(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'creator', action, input, inlineError: true });
  const macro = r?.data?.result ?? r?.data ?? r;
  if (r?.data?.ok === false) throw new Error(studioWords(r.data.error || `${action} failed`));
  if (macro?.ok === false) throw new Error(studioWords(macro.error || `${action} failed`));
  const data = macro?.result ?? macro;
  return { data, note: (macro?.note || data?.note) as string | undefined };
}

export default function CreatorStudio() {
  const [room, setRoom] = useState<Room>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [board, setBoard] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'published' | 'drafts' | 'scheduled'>('all');
  const [selectedId, setSelectedId] = useState('');
  const [creationForm, setCreationForm] = useState({ title: '', format: 'video', platform: '', stage: 'idea', scheduledDate: '', notes: '' });
  const [trackForm, setTrackForm] = useState({ metric: 'views', delta: '' });
  const [feedbackForm, setFeedbackForm] = useState({ author: '', body: '', category: 'praise', contentId: '' });
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});
  const [salesForm, setSalesForm] = useState({ amount: '', currency: '', sourceKind: 'elsewhere', source: 'tips', note: '', date: '' });
  const [tierForm, setTierForm] = useState({ name: '', priceMonthly: '', perks: '' });
  const [supporterForm, setSupporterForm] = useState({ tierId: '', supporter: '' });
  const [payoutForm, setPayoutForm] = useState({ amount: '', method: 'bank', status: 'completed', reference: '' });
  const [profileForm, setProfileForm] = useState({ displayName: '', bio: '', links: '', featured: [] as string[] });
  const [previewVisitor, setPreviewVisitor] = useState(false);
  const [platformForm, setPlatformForm] = useState({ name: '', handle: '' });
  const [snapshotForm, setSnapshotForm] = useState({ platformId: '', followers: '', date: '' });
  const [demoForm, setDemoForm] = useState({ segment: 'referral', label: '', count: '' });
  const [queueForm, setQueueForm] = useState({ title: '', releaseAt: '', contentId: '' });
  const [goalForm, setGoalForm] = useState({ metric: 'followers', target: '' });
  const [kit, setKit] = useState<any>(null);
  const [currencyForm, setCurrencyForm] = useState('');

  const load = useCallback(async () => {
    const { data } = await runRaw('studio-board');
    setBoard(data);
    setCurrencyForm(data.settings?.currency || '');
    const draft = data.profile?.draft;
    if (draft) {
      setProfileForm({
        displayName: draft.displayName || '', bio: draft.bio || '',
        links: (draft.links || []).join('\n'), featured: draft.featuredContentIds || [],
      });
    }
    setSelectedId((prev) => (data.creations?.some((c: any) => c.id === prev) ? prev : data.creations?.[0]?.id || ''));
    return data;
  }, []);

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false));
  }, [load]);

  const act = useCallback(async (fn: () => Promise<{ data: any; note?: string }>, reload = true) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (reload) await load();
      if (r.note) setNotice(r.note);
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [load]);

  const creations: any[] = board?.creations || [];
  const selected = creations.find((c) => c.id === selectedId) || null;
  const commentsFor = useCallback((id: string) => (board?.feedback?.comments || []).filter((c: any) => c.contentId === id).length, [board]);
  const visibleCreations = useMemo(() => creations.filter((c) => {
    if (filter === 'published' && c.stage !== 'published') return false;
    if (filter === 'scheduled' && c.stage !== 'scheduled') return false;
    if (filter === 'drafts' && !['idea', 'scripted', 'in_production'].includes(c.stage)) return false;
    const q = search.trim().toLowerCase();
    return !q || c.title.toLowerCase().includes(q) || c.format.includes(q);
  }), [creations, filter, search]);

  if (loading) return <div role="status" className="min-h-full bg-[color:var(--cs-paper)] p-6 text-sm">Opening the studio…</div>;

  const feedback = board?.feedback || { comments: [], total: 0, open: 0, byCategory: {} };
  const sales = board?.sales || { entries: [], byCurrency: [] };
  const audience = board?.audience || { platforms: [], outsideTotal: 0 };
  const profile = board?.profile || {};
  const money = (n: number, cur?: string | null) => cur ? `${cur} ${Number(n).toFixed(2)}` : `${Number(n).toFixed(2)} (currency not stated)`;

  const coverFor = (format: string) => ({
    video: 'from-[#2e2a3a] via-[#5b4a6e] to-[#d9a441]',
    short: 'from-[#3f3a30] via-[#8a6a35] to-[#e3c878]',
    post: 'from-[#33413a] via-[#5f7263] to-[#cfe0c8]',
    article: 'from-[#40342a] via-[#7a5c42] to-[#e8d9bd]',
    podcast: 'from-[#2f3a44] via-[#54687a] to-[#b9cfdd]',
    stream: 'from-[#442f35] via-[#7a5460] to-[#e0bcc4]',
    newsletter: 'from-[#3a3f2e] via-[#6e7a4a] to-[#dde3bd]',
  } as Record<string, string>)[format] || 'from-[#3f3a30] via-[#6b5b3e] to-[#d9a441]';
  const creationCard = (c: any) => (
    <article key={c.id} className={`${panel} overflow-hidden ${selected?.id === c.id ? 'outline outline-1 outline-[color:var(--cs-ink)]/50' : ''}`}>
      <button type="button" className="w-full text-left" onClick={() => { setSelectedId(c.id); setRoom('creations'); }}
        aria-label={`Open ${c.title}`}>
        <span className={`relative flex h-24 items-end overflow-hidden bg-gradient-to-br ${coverFor(c.format)} p-3`}>
          <span aria-hidden="true" className="absolute -right-1 -top-4 select-none text-[88px] font-black leading-none text-white/15">{c.title.charAt(0)}</span>
          <span className="relative rounded bg-black/55 px-2 py-0.5 text-[11px] font-bold capitalize text-white">{c.format}{c.platform ? ` · ${c.platform}` : ''}</span>
        </span>
        <span className="block p-3">
          <span className="block truncate font-extrabold">{c.title}</span>
          <span className="mt-1 flex flex-wrap gap-1.5">
            <span className={chip}>{STAGE_LABEL[c.stage] || c.stage}</span>
            {c.scheduledDate && <span className={chip}>{c.scheduledDate}</span>}
          </span>
          <span className="mt-2 block text-xs text-[color:var(--cs-ink-2)]">
            {c.views} views · {c.clicks} clicks · {c.citations} citations · {commentsFor(c.id)} feedback
            <span className="block text-[color:var(--cs-mute)]">counters as recorded by you{c.stage !== 'published' ? ' — not audience' : ''}</span>
          </span>
        </span>
      </button>
    </article>
  );

  const feedbackList = (limit: number) => {
    const q = search.trim().toLowerCase();
    const rows = feedback.comments.filter((c: any) => room !== 'feedback' || !q
      || c.author.toLowerCase().includes(q) || c.body.toLowerCase().includes(q));
    const shown = rows.slice(0, limit);
    return (
      <div>
        {shown.map((c: any) => (
          <article key={c.id} className="border-b border-[color:var(--cs-rule)] py-3 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <strong>{c.author}</strong>
              <span className={chip}>{c.category || 'other'}</span>
              <span className={chip}>{c.status}</span>
              {c.pinned && <span className={chip}>pinned</span>}
              <span className="text-xs text-[color:var(--cs-mute)]">{new Date(c.at).toLocaleDateString()}</span>
            </p>
            <p className="mt-1">{c.body}</p>
            {c.reply && <p className="mt-1 rounded bg-[color:var(--cs-wash)] px-2 py-1 text-xs">Your recorded reply: {c.reply} <span className="text-[color:var(--cs-mute)]">(recorded, not sent from here)</span></p>}
            {room === 'feedback' && (
              <span className="mt-2 flex flex-wrap items-center gap-2">
                <input aria-label={`Reply to ${c.author}`} className={`${inputCls} max-w-sm`} placeholder="Write a reply to record"
                  value={replyDraft[c.id] || ''} onChange={(e) => setReplyDraft({ ...replyDraft, [c.id]: e.target.value })} />
                <button type="button" disabled={busy || !(replyDraft[c.id] || '').trim()} className={btnQuiet}
                  onClick={() => act(() => runRaw('studio-comment-reply', { id: c.id, reply: replyDraft[c.id] }))}>Record reply</button>
                <select aria-label={`Category for feedback from ${c.author}`} className="min-h-11 rounded-lg border border-[color:var(--cs-line-2)] bg-[color:var(--cs-card)] px-2 text-sm"
                  value={c.category || 'other'}
                  onChange={(e) => act(() => runRaw('studio-comment-category', { id: c.id, category: e.target.value }))}>
                  <option value="praise">Praise</option><option value="request">Request</option>
                  <option value="question">Question</option><option value="other">Other</option>
                </select>
                <button type="button" disabled={busy} className={btnLink}
                  onClick={() => act(() => runRaw('comment-update', { id: c.id, pinned: !c.pinned }))}>{c.pinned ? 'Unpin' : 'Pin'}</button>
                <button type="button" disabled={busy} className={btnLink}
                  onClick={() => act(() => runRaw('comment-update', { id: c.id, status: c.status === 'hidden' ? 'open' : 'hidden' }))}>
                  {c.status === 'hidden' ? 'Unhide' : 'Hide'}
                </button>
                <ConfirmButton disabled={busy} className={btnLink} question={`Delete the feedback from ${c.author}?`}
                  onConfirm={() => act(() => runRaw('comment-delete', { id: c.id })).then((r) => r && setNotice('Feedback record deleted.'))}>Delete</ConfirmButton>
              </span>
            )}
          </article>
        ))}
        {rows.length === 0 && <p className="py-3 text-sm text-[color:var(--cs-mute)]">No feedback recorded{room === 'feedback' && search ? ' matching that search' : ''} yet.</p>}
        {rows.length > shown.length && (
          <p className="py-2 text-xs text-[color:var(--cs-mute)]">Showing {shown.length} of {rows.length} — {rows.length - shown.length} more, search to narrow.</p>
        )}
      </div>
    );
  };

  const salesPanel = (
    <div className={`${panel} p-4`}>
      <h3 className="font-extrabold">Sales — your record</h3>
      <p className="mt-1 rounded-lg bg-[color:var(--cs-note)] px-3 py-2 text-sm">Payments are not open yet — this is a record, no money moves here.</p>
      {sales.byCurrency.map((c: any) => (
        <p key={c.currency || 'unstated'} className="mt-2 border-b border-[color:var(--cs-rule)] pb-2 text-sm">
          <strong>{money(c.total, c.currency)}</strong> total recorded
          <span className="block text-xs text-[color:var(--cs-ink-2)]">
            On Concord {money(c.concord, c.currency)} · received elsewhere — you entered {money(c.elsewhere, c.currency)}
            {c.unstated ? ` · half not stated ${money(c.unstated, c.currency)}` : ''} · {c.count} entries
          </span>
        </p>
      ))}
      {sales.entries.length === 0 && <p className="mt-2 text-sm text-[color:var(--cs-mute)]">No sales recorded yet. Record what you received, with its source — nothing is pulled from a payment provider.</p>}
    </div>
  );

  return (
    <div className="cs-root min-h-full bg-[color:var(--cs-paper)] text-[color:var(--cs-ink)]">
      <div className="mx-auto max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-[240px] flex-1 sm:max-w-md">
            <label className={labelCls} htmlFor="studio-search">Search creations, feedback, sales</label>
            <input id="studio-search" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by title or type…" />
          </span>
          <span className="ml-auto text-xs text-[color:var(--cs-mute)]">
            {creations.length} creations · {feedback.open} feedback open · outside audience {audience.outsideTotal} (entered)
          </span>
        </div>
        <nav aria-label="Creator rooms" className="mt-3 flex flex-nowrap gap-1.5 overflow-x-auto whitespace-nowrap border-b border-[color:var(--cs-line)]">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`min-h-11 px-3 py-2 text-base ${room === r.id ? 'font-bold shadow-[inset_0_-3px_0_var(--cs-amber)]' : 'text-[color:var(--cs-mute)] hover:text-[color:var(--cs-ink)]'}`}
              style={room === r.id ? { color: AMBER } : undefined}>
              {r.label}
            </button>
          ))}
        </nav>
        {error && <p role="alert" className="mt-3 rounded border border-[color:var(--cs-err-line)] bg-[color:var(--cs-err-bg)] px-3 py-2 text-sm font-medium text-[color:var(--cs-err-ink)]">{error}</p>}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[color:var(--cs-amber-line)] bg-[color:var(--cs-card)] px-3 py-2 text-sm font-medium text-[color:var(--cs-amber-ink)]">{notice}</p>}

        {room === 'overview' && (
          <section aria-label="Overview" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
            <div className="space-y-4">
              <div>
                <h2 className="text-2xl font-extrabold">Your creations</h2>
                <p className="text-sm text-[color:var(--cs-ink-2)]">{creations.length} creations — search to narrow. Showing {Math.min(visibleCreations.length, 6)} of {visibleCreations.length}.</p>
                <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Creation filter">
                  {([['all', 'All'], ['published', 'Published'], ['drafts', `Drafts ${creations.filter((c) => ['idea', 'scripted', 'in_production'].includes(c.stage)).length}`], ['scheduled', `Scheduled ${creations.filter((c) => c.stage === 'scheduled').length}`]] as const).map(([id, label]) => (
                    <button key={id} type="button" onClick={() => setFilter(id)}
                      className={`min-h-11 rounded-full border px-3 py-1.5 text-sm ${filter === id ? 'border-[color:var(--cs-ink)] bg-[color:var(--cs-ink)] font-bold text-[color:var(--cs-paper)]' : 'border-[color:var(--cs-line-2)] bg-[color:var(--cs-card)]'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {visibleCreations.length === 0
                  ? <p className={`${panel} mt-3 p-4 text-sm text-[color:var(--cs-ink-2)]`}>No creations yet. Add the first in Creations — cards show only counters you record.</p>
                  : <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{visibleCreations.slice(0, 6).map(creationCard)}</div>}
              </div>
              <div className="grid gap-4 lg:grid-cols-3">
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Plan board</h3>
                  {(['idea', 'making', 'scheduled', 'published'] as const).map((lane) => {
                    const rows = creations.filter((c) => lane === 'making' ? ['scripted', 'in_production'].includes(c.stage) : c.stage === lane);
                    return <p key={lane} className="mt-1 text-sm"><strong className="capitalize">{lane === 'published' ? 'Posted' : lane}</strong> {rows.length}{rows[0] ? ` — ${rows[0].title}` : ''}</p>;
                  })}
                  <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('plan')}>Open full board</button>
                </div>
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Audience</h3>
                  <p className="mt-1 text-sm">Outside platforms you entered/imported: <strong>{audience.outsideTotal}</strong></p>
                  <p className="text-sm">Concord DTUs: {board?.concord?.dtuCount ?? 0} ({board?.concord?.publishedDtus ?? 0} published)</p>
                  <p className="mt-1 text-xs text-[color:var(--cs-mute)]">Nothing here is pulled live; halves stay apart, no blended total.</p>
                  <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('audience')}>Manage sources</button>
                </div>
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Media kit</h3>
                  <p className="mt-1 text-sm">One-page overview for collaborators and press — every number source + date.</p>
                  <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('mediakit')}>Build media kit</button>
                </div>
              </div>
            </div>
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Fan feedback <span className={chip}>{feedback.open} open</span></h3>
                {(['praise', 'request', 'question', 'other'] as const).map((cat) => (
                  <p key={cat} className="mt-1 flex items-center gap-2 text-sm capitalize">
                    <span className="w-20">{cat === 'request' ? 'Requests' : cat === 'question' ? 'Questions' : cat}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded bg-[color:var(--cs-rule)]">
                      <span className="block h-full"  style={{ width: feedback.total ? `${(feedback.byCategory[cat] / feedback.total) * 100}%` : '0%', backgroundColor: { praise: '#7a9a5b', request: AMBER, question: '#64748b', other: '#a89a7d' }[cat] }} />
                    </span>
                    <strong>{feedback.byCategory[cat] || 0}</strong>
                  </p>
                ))}
                {feedbackList(2)}
                <button type="button" className={btnLink} onClick={() => setRoom('feedback')}>Open Feedback</button>
              </div>
              {salesPanel}
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Public profile</h3>
                <p className="mt-1 text-sm">
                  {profile.published
                    ? <>Published as <strong>{profile.published.displayName}</strong> ({new Date(profile.publishedAt).toLocaleDateString()}){profile.dirty ? ' · draft changes not published yet' : ''}</>
                    : 'Draft — not published yet. Nothing is public until publishing is confirmed.'}
                </p>
                <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('profile')}>Edit public profile</button>
              </div>
            </div>
          </section>
        )}

        {room === 'creations' && (
          <section aria-label="Creations" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-2xl font-extrabold">Creations</h2>
                <span className="text-sm text-[color:var(--cs-ink-2)]">Showing {visibleCreations.length} of {creations.length}</span>
                <span className="ml-auto flex gap-1.5" role="group" aria-label="Creation filter">
                  {([['all', 'All'], ['published', 'Published'], ['drafts', 'Drafts'], ['scheduled', 'Scheduled']] as const).map(([id, label]) => (
                    <button key={id} type="button" onClick={() => setFilter(id)}
                      className={`min-h-11 rounded-full border px-3 py-1.5 text-sm ${filter === id ? 'border-[color:var(--cs-ink)] bg-[color:var(--cs-ink)] font-bold text-[color:var(--cs-paper)]' : 'border-[color:var(--cs-line-2)] bg-[color:var(--cs-card)]'}`}>
                      {label}
                    </button>
                  ))}
                </span>
              </div>
              {visibleCreations.length === 0
                ? <p className={`${panel} mt-3 p-4 text-sm text-[color:var(--cs-ink-2)]`}>No creations match. Add one on the right.</p>
                : <div className="mt-3 grid gap-3 sm:grid-cols-2">{visibleCreations.map(creationCard)}</div>}
              {selected && visibleCreations.some((c) => c.id === selected.id) && (
                <div className={`${panel} mt-4 p-4`}>
                  <h3 className="text-lg font-extrabold">{selected.title}</h3>
                  <p className="mt-1 flex flex-wrap gap-1.5">
                    <span className={chip}>{STAGE_LABEL[selected.stage]}</span>
                    <span className="capitalize" ><span className={chip}>{selected.format}</span></span>
                    {selected.platform && <span className={chip}>{selected.platform}</span>}
                    {selected.publishedAt && <span className={chip}>posted {new Date(selected.publishedAt).toLocaleDateString()}</span>}
                  </p>
                  {selected.notes && <p className="mt-2 whitespace-pre-wrap text-sm">{selected.notes}</p>}
                  <p className="mt-3 text-sm">
                    {selected.views} views · {selected.clicks} clicks ({selected.views ? Math.round(selected.clicks / selected.views * 1000) / 10 : 0}% of views) ·
                    {' '}{selected.conversions} conversions · {selected.citations} citations · {commentsFor(selected.id)} feedback
                  </p>
                  <p className="text-xs text-[color:var(--cs-mute)]">Counters move only when you record them below — Concord does not pull platform analytics live, and no saves/referrer share is invented. Referral segments you log live in Audience.</p>
                  <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
                    e.preventDefault();
                    act(() => runRaw('content-track', { id: selected.id, metric: trackForm.metric, delta: Number(trackForm.delta) }))
                      .then((r) => { if (r) { setNotice(`Recorded ${trackForm.delta} ${trackForm.metric} for ${selected.title} — your entered count.`); setTrackForm({ ...trackForm, delta: '' }); } });
                  }}>
                    <span>
                      <label className={labelCls} htmlFor="track-metric">Counter</label>
                      <select id="track-metric" aria-label="Counter" className={`${inputCls} min-h-11`} value={trackForm.metric}
                        onChange={(e) => setTrackForm({ ...trackForm, metric: e.target.value })}>
                        <option value="views">Views</option><option value="clicks">Clicks</option>
                        <option value="conversions">Conversions</option><option value="citations">Citations</option>
                      </select>
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="track-delta">Add how many</label>
                      <input id="track-delta" type="number" required className={inputCls} value={trackForm.delta}
                        onChange={(e) => setTrackForm({ ...trackForm, delta: e.target.value })} />
                    </span>
                    <button type="submit" disabled={busy} className={btnQuiet}>Record counter</button>
                  </form>
                  <p className="mt-3 flex flex-wrap gap-2">
                    {selected.stage !== 'published' && (
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => act(() => runRaw('content-advance', { id: selected.id }))
                          .then((r) => r && setNotice(`${selected.title} moved to ${STAGE_LABEL[r.data.stage] || r.data.stage}.`))}>
                        Advance stage
                      </button>
                    )}
                    {selected.scheduledDate && (
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => act(() => runRaw('studio-calendar', { contentId: selected.id, date: selected.scheduledDate }))}>
                        Add scheduled post to Calendar
                      </button>
                    )}
                    <ConfirmButton disabled={busy} className={btnLink} question={`Delete “${selected.title}” and its counts?`}
                      onConfirm={() => act(() => runRaw('content-delete', { id: selected.id }))
                        .then((r) => r && setNotice(`Creation deleted: ${selected.title}.`))}>
                      Delete creation
                    </ConfirmButton>
                  </p>
                </div>
              )}
            </div>
            <form className={`${panel} h-fit p-4`} onSubmit={(e) => {
              e.preventDefault();
              act(() => runRaw('content-add', {
                title: creationForm.title, format: creationForm.format,
                platform: creationForm.platform || undefined, stage: creationForm.stage,
                scheduledDate: creationForm.scheduledDate || undefined, notes: creationForm.notes || undefined,
              })).then((r) => {
                if (r) {
                  setNotice(`Creation added: ${creationForm.title} (${STAGE_LABEL[creationForm.stage]}). Counters start at zero and move only when you record them.`);
                  setCreationForm({ title: '', format: 'video', platform: '', stage: 'idea', scheduledDate: '', notes: '' });
                }
              });
            }}>
              <h3 className="text-lg font-extrabold">New creation</h3>
              <label className={`${labelCls} mt-3`} htmlFor="creation-title">Title</label>
              <input id="creation-title" required className={inputCls} value={creationForm.title}
                onChange={(e) => setCreationForm({ ...creationForm, title: e.target.value })} placeholder="e.g. Golden Hour Loops" />
              <div className="mt-3 grid grid-cols-2 gap-3">
                <span>
                  <label className={labelCls} htmlFor="creation-format">Format</label>
                  <select id="creation-format" aria-label="Format" className={`${inputCls} min-h-11`} value={creationForm.format}
                    onChange={(e) => setCreationForm({ ...creationForm, format: e.target.value })}>
                    {['video', 'short', 'post', 'article', 'podcast', 'stream', 'newsletter', 'other'].map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </span>
                <span>
                  <label className={labelCls} htmlFor="creation-stage">Stage</label>
                  <select id="creation-stage" aria-label="Stage" className={`${inputCls} min-h-11`} value={creationForm.stage}
                    onChange={(e) => setCreationForm({ ...creationForm, stage: e.target.value })}>
                    <option value="idea">Idea</option><option value="scripted">Making (scripted)</option>
                    <option value="in_production">Making (in production)</option>
                    <option value="scheduled">Scheduled</option><option value="published">Posted</option>
                  </select>
                </span>
              </div>
              <label className={`${labelCls} mt-3`} htmlFor="creation-platform">Where it lives (optional)</label>
              <input id="creation-platform" className={inputCls} value={creationForm.platform}
                onChange={(e) => setCreationForm({ ...creationForm, platform: e.target.value })} placeholder="e.g. YouTube, Concord, Bandcamp" />
              <label className={`${labelCls} mt-3`} htmlFor="creation-date">Scheduled date (optional)</label>
              <input id="creation-date" type="date" className={inputCls} value={creationForm.scheduledDate}
                onChange={(e) => setCreationForm({ ...creationForm, scheduledDate: e.target.value })} />
              <label className={`${labelCls} mt-3`} htmlFor="creation-notes">Notes</label>
              <textarea id="creation-notes" className={inputCls} rows={3} value={creationForm.notes}
                onChange={(e) => setCreationForm({ ...creationForm, notes: e.target.value })} />
              <button type="submit" disabled={busy} className={`${btnMain} mt-4 w-full`} style={{ backgroundColor: AMBER }}>Add creation</button>
            </form>
          </section>
        )}

        {room === 'feedback' && (
          <section aria-label="Feedback" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className={`${panel} p-4`}>
              <h2 className="text-xl font-extrabold">Fan feedback <span className={chip}>{feedback.open} open</span></h2>
              <p className="mt-1 text-sm text-[color:var(--cs-ink-2)]">
                Praise {feedback.byCategory.praise || 0} · Requests {feedback.byCategory.request || 0} ·
                Questions {feedback.byCategory.question || 0} · Other {feedback.byCategory.other || 0} = {feedback.total} recorded.
                Replies are recorded here, not sent — send them where the feedback came from.
              </p>
              {feedbackList(50)}
            </div>
            <form className={`${panel} h-fit p-4`} onSubmit={(e) => {
              e.preventDefault();
              act(async () => {
                const r = await runRaw('comment-add', {
                  author: feedbackForm.author, body: feedbackForm.body,
                  contentId: feedbackForm.contentId || undefined,
                });
                if (r.data.comment?.id && feedbackForm.category !== 'other') {
                  await runRaw('studio-comment-category', { id: r.data.comment.id, category: feedbackForm.category });
                }
                return r;
              }).then((r) => {
                if (r) {
                  setNotice(`Feedback recorded from ${feedbackForm.author} (${feedbackForm.category}).`);
                  setFeedbackForm({ author: '', body: '', category: 'praise', contentId: '' });
                }
              });
            }}>
              <h3 className="text-lg font-extrabold">Record feedback</h3>
              <p className="mt-1 text-xs text-[color:var(--cs-mute)]">Paste in feedback from wherever fans reach you. Concord does not pull comments live from outside platforms.</p>
              <label className={`${labelCls} mt-3`} htmlFor="fb-author">From</label>
              <input id="fb-author" required className={inputCls} value={feedbackForm.author}
                onChange={(e) => setFeedbackForm({ ...feedbackForm, author: e.target.value })} placeholder="e.g. Maya R." />
              <label className={`${labelCls} mt-3`} htmlFor="fb-body">What they said</label>
              <textarea id="fb-body" required className={inputCls} rows={3} value={feedbackForm.body}
                onChange={(e) => setFeedbackForm({ ...feedbackForm, body: e.target.value })} />
              <div className="mt-3 grid grid-cols-2 gap-3">
                <span>
                  <label className={labelCls} htmlFor="fb-category">Category</label>
                  <select id="fb-category" aria-label="Feedback category" className={`${inputCls} min-h-11`} value={feedbackForm.category}
                    onChange={(e) => setFeedbackForm({ ...feedbackForm, category: e.target.value })}>
                    <option value="praise">Praise</option><option value="request">Request</option>
                    <option value="question">Question</option><option value="other">Other</option>
                  </select>
                </span>
                <span>
                  <label className={labelCls} htmlFor="fb-creation">About creation</label>
                  <select id="fb-creation" aria-label="About creation" className={`${inputCls} min-h-11`} value={feedbackForm.contentId}
                    onChange={(e) => setFeedbackForm({ ...feedbackForm, contentId: e.target.value })}>
                    <option value="">General</option>
                    {creations.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                </span>
              </div>
              <button type="submit" disabled={busy} className={`${btnMain} mt-4 w-full`} style={{ backgroundColor: AMBER }}>Record feedback</button>
            </form>
          </section>
        )}

        {room === 'sales' && (
          <section aria-label="Sales" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
            <div className="space-y-4">
              {salesPanel}
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Recorded entries · {sales.entries.length}</h3>
                {sales.entries.map((e: any) => (
                  <p key={e.id} className="mt-2 flex flex-wrap gap-2 border-b border-[color:var(--cs-rule)] pb-2 text-sm">
                    <strong>{money(e.amount, e.currency)}</strong>
                    <span className={chip}>{e.sourceKind === 'concord' ? 'On Concord' : e.sourceKind === 'elsewhere' ? 'Received elsewhere — you entered' : 'Half not stated'}</span>
                    <span className="capitalize">{String(e.source).replace('_', ' ')}</span>
                    <span className="text-xs text-[color:var(--cs-mute)]">{e.date}{e.note ? ` · ${e.note}` : ''}</span>
                  </p>
                ))}
                {sales.entries.length === 0 && <p className="mt-2 text-sm text-[color:var(--cs-mute)]">No entries yet — the not-open state above is the honest balance, not $0.00.</p>}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Supporters you recorded</h3>
                <p className="mt-1 text-sm text-[color:var(--cs-ink-2)]">{board?.supportersNote}</p>
                {(board?.tiers || []).map((t: any) => (
                  <p key={t.id} className="mt-2 border-b border-[color:var(--cs-rule)] pb-2 text-sm">
                    <strong>{t.name}</strong> — stated {money(t.priceMonthly, board?.settings?.currency || null)}/month ·
                    {' '}{t.activeSubscribers} active recorded{t.perks?.length ? ` · perks: ${t.perks.join(', ')}` : ''}
                  </p>
                ))}
                {(board?.subscriptions || []).map((sub: any) => (
                  <p key={sub.id} className="mt-1 flex flex-wrap gap-2 text-sm">
                    <span>{sub.supporter}</span><span className={chip}>{sub.tierName}</span><span className={chip}>{sub.status}</span>
                    {sub.status === 'active' && (
                      <button type="button" disabled={busy} className={btnLink}
                        onClick={() => act(() => runRaw('subscription-cancel', { id: sub.id }))
                          .then((r) => r && setNotice(`Supporter record cancelled: ${sub.supporter}. No charge existed to stop.`))}>
                        Cancel record
                      </button>
                    )}
                  </p>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('membership-tier-add', {
                    name: tierForm.name, priceMonthly: Number(tierForm.priceMonthly),
                    perks: tierForm.perks.split(',').map((p) => p.trim()).filter(Boolean),
                  })).then((r) => { if (r) { setNotice(`Tier recorded: ${tierForm.name}. Stated price only — charging is not open.`); setTierForm({ name: '', priceMonthly: '', perks: '' }); } });
                }}>
                  <span>
                    <label className={labelCls} htmlFor="tier-name">Tier name</label>
                    <input id="tier-name" required className={inputCls} value={tierForm.name}
                      onChange={(e) => setTierForm({ ...tierForm, name: e.target.value })} placeholder="e.g. Front Row" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="tier-price">Stated price / month</label>
                    <input id="tier-price" required type="number" min="0" step="any" className={inputCls} value={tierForm.priceMonthly}
                      onChange={(e) => setTierForm({ ...tierForm, priceMonthly: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="tier-perks">Perks, comma separated</label>
                    <input id="tier-perks" className={inputCls} value={tierForm.perks}
                      onChange={(e) => setTierForm({ ...tierForm, perks: e.target.value })} placeholder="monthly post, demos" />
                  </span>
                  <button type="submit" disabled={busy} className={btnQuiet}>Record tier</button>
                </form>
                <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('subscription-add', { tierId: supporterForm.tierId, supporter: supporterForm.supporter }))
                    .then((r) => { if (r) { setNotice(`Supporter recorded: ${supporterForm.supporter}. No charge was made.`); setSupporterForm({ tierId: '', supporter: '' }); } });
                }}>
                  <span>
                    <label className={labelCls} htmlFor="sub-tier">Tier</label>
                    <select id="sub-tier" aria-label="Supporter tier" required className={`${inputCls} min-h-11`} value={supporterForm.tierId}
                      onChange={(e) => setSupporterForm({ ...supporterForm, tierId: e.target.value })}>
                      <option value="">Choose tier</option>
                      {(board?.tiers || []).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="sub-name">Supporter name/handle</label>
                    <input id="sub-name" required className={inputCls} value={supporterForm.supporter}
                      onChange={(e) => setSupporterForm({ ...supporterForm, supporter: e.target.value })} />
                  </span>
                  <button type="submit" disabled={busy} className={`${btnQuiet} self-end`}>Record supporter</button>
                </form>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Payout ledger — your record</h3>
                <p className="mt-1 text-sm text-[color:var(--cs-ink-2)]">{board?.payoutsNote}</p>
                {(board?.payouts || []).map((p: any) => (
                  <p key={p.id} className="mt-2 flex flex-wrap gap-2 border-b border-[color:var(--cs-rule)] pb-2 text-sm">
                    <strong>{money(p.amount, board?.settings?.currency || null)}</strong>
                    <span className={chip}>{p.method}</span><span className={chip}>{p.status}</span>
                    <span className="text-xs text-[color:var(--cs-mute)]">{new Date(p.at).toLocaleDateString()}{p.reference ? ` · ref ${p.reference}` : ''}</span>
                  </p>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-4" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('payout-record', {
                    amount: Number(payoutForm.amount), method: payoutForm.method,
                    status: payoutForm.status, reference: payoutForm.reference || undefined,
                  })).then((r) => { if (r) { setNotice('Payout recorded in your ledger. Concord paid nothing out.'); setPayoutForm({ amount: '', method: 'bank', status: 'completed', reference: '' }); } });
                }}>
                  <span>
                    <label className={labelCls} htmlFor="pay-amount">Amount received elsewhere</label>
                    <input id="pay-amount" required type="number" min="0" step="any" className={inputCls} value={payoutForm.amount}
                      onChange={(e) => setPayoutForm({ ...payoutForm, amount: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="pay-method">Method</label>
                    <select id="pay-method" aria-label="Payout method" className={`${inputCls} min-h-11`} value={payoutForm.method}
                      onChange={(e) => setPayoutForm({ ...payoutForm, method: e.target.value })}>
                      {['bank', 'stripe', 'paypal', 'crypto', 'other'].map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="pay-status">Status</label>
                    <select id="pay-status" aria-label="Payout status" className={`${inputCls} min-h-11`} value={payoutForm.status}
                      onChange={(e) => setPayoutForm({ ...payoutForm, status: e.target.value })}>
                      <option value="completed">Completed (received)</option><option value="pending">Pending</option><option value="failed">Failed</option>
                    </select>
                  </span>
                  <button type="submit" disabled={busy} className={`${btnQuiet} self-end`}>Record payout</button>
                </form>
              </div>
            </div>
            <form className={`${panel} h-fit p-4`} onSubmit={(e) => {
              e.preventDefault();
              act(() => runRaw('studio-revenue-add', {
                amount: Number(salesForm.amount), currency: salesForm.currency || undefined,
                sourceKind: salesForm.sourceKind, source: salesForm.source,
                note: salesForm.note || undefined, date: salesForm.date || undefined,
              })).then((r) => { if (r) setSalesForm({ amount: '', currency: '', sourceKind: 'elsewhere', source: 'tips', note: '', date: '' }); });
            }}>
              <h3 className="text-lg font-extrabold">Record a sale</h3>
              <label className={`${labelCls} mt-3`} htmlFor="sale-amount">Amount</label>
              <input id="sale-amount" required type="number" min="0" step="any" className={inputCls} value={salesForm.amount}
                onChange={(e) => setSalesForm({ ...salesForm, amount: e.target.value })} />
              <div className="mt-3 grid grid-cols-2 gap-3">
                <span>
                  <label className={labelCls} htmlFor="sale-currency">Currency</label>
                  <input id="sale-currency" className={inputCls} maxLength={3} value={salesForm.currency}
                    onChange={(e) => setSalesForm({ ...salesForm, currency: e.target.value.toUpperCase() })}
                    placeholder={board?.settings?.currency || 'USD'} />
                </span>
                <span>
                  <label className={labelCls} htmlFor="sale-date">Date</label>
                  <input id="sale-date" type="date" className={inputCls} value={salesForm.date}
                    onChange={(e) => setSalesForm({ ...salesForm, date: e.target.value })} />
                </span>
              </div>
              <label className={`${labelCls} mt-3`} htmlFor="sale-kind">Where recorded</label>
              <select id="sale-kind" aria-label="Where recorded" className={`${inputCls} min-h-11`} value={salesForm.sourceKind}
                onChange={(e) => setSalesForm({ ...salesForm, sourceKind: e.target.value })}>
                <option value="elsewhere">Received elsewhere — you entered it</option>
                <option value="concord">On Concord</option>
              </select>
              <label className={`${labelCls} mt-3`} htmlFor="sale-source">Source</label>
              <select id="sale-source" aria-label="Sale source" className={`${inputCls} min-h-11`} value={salesForm.source}
                onChange={(e) => setSalesForm({ ...salesForm, source: e.target.value })}>
                {['ad_revenue', 'sponsorship', 'memberships', 'merch', 'tips', 'affiliate', 'other'].map((src) => (
                  <option key={src} value={src}>{src.replace('_', ' ')}</option>
                ))}
              </select>
              <label className={`${labelCls} mt-3`} htmlFor="sale-note">Note (creation, buyer context)</label>
              <input id="sale-note" className={inputCls} value={salesForm.note}
                onChange={(e) => setSalesForm({ ...salesForm, note: e.target.value })} placeholder="e.g. Golden Hour Loops" />
              <button type="submit" disabled={busy} className={`${btnMain} mt-4 w-full`} style={{ backgroundColor: AMBER }}>Record sale</button>
              <p className="mt-2 text-xs text-[color:var(--cs-mute)]">Record only. No buy, charge, withdraw or payout happens here.</p>
            </form>
          </section>
        )}

        {room === 'listings' && (
          <section aria-label="Listings" className="mt-4">
            <ListingsPanel />
          </section>
        )}

        {room === 'royalties' && (
          <section aria-label="Royalties" className="mt-4">
            <CascadeTreePanel />
          </section>
        )}

        {room === 'profile' && (
          <section aria-label="Public profile" className="mt-4 grid gap-4 lg:grid-cols-2">
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              act(() => runRaw('studio-profile-save', {
                displayName: profileForm.displayName, bio: profileForm.bio,
                links: profileForm.links.split('\n').map((l) => l.trim()).filter(Boolean),
                featuredContentIds: profileForm.featured,
              }));
            }}>
              <h2 className="text-xl font-extrabold">Public profile</h2>
              <p className="mt-1 text-sm">
                {profile.published
                  ? <>Published {new Date(profile.publishedAt).toLocaleString()}{profile.dirty ? ' · draft changes not published yet' : ' · draft matches published'}</>
                  : <span className={chip}>Draft — not published yet</span>}
              </p>
              <label className={`${labelCls} mt-3`} htmlFor="profile-name">Display name</label>
              <input id="profile-name" required className={inputCls} maxLength={80} value={profileForm.displayName}
                onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })} placeholder="e.g. Mara Ellis" />
              <label className={`${labelCls} mt-3`} htmlFor="profile-bio">Bio</label>
              <textarea id="profile-bio" className={inputCls} rows={3} maxLength={500} value={profileForm.bio}
                onChange={(e) => setProfileForm({ ...profileForm, bio: e.target.value })}
                placeholder="What you make, in your words" />
              <label className={`${labelCls} mt-3`} htmlFor="profile-links">Links, one https URL per line</label>
              <textarea id="profile-links" className={inputCls} rows={3} value={profileForm.links}
                onChange={(e) => setProfileForm({ ...profileForm, links: e.target.value })}
                placeholder={'https://example.com/you'} />
              <fieldset className="mt-3">
                <legend className={labelCls}>Featured creations</legend>
                {creations.length === 0 && <p className="text-sm text-[color:var(--cs-mute)]">No creations to feature yet.</p>}
                {creations.slice(0, 12).map((c) => (
                  <label key={c.id} className="flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" className="h-5 w-5 accent-[color:var(--cs-amber)]"
                      checked={profileForm.featured.includes(c.id)}
                      onChange={(e) => setProfileForm({
                        ...profileForm,
                        featured: e.target.checked
                          ? [...profileForm.featured, c.id].slice(0, 6)
                          : profileForm.featured.filter((id) => id !== c.id),
                      })} />
                    {c.title} <span className={chip}>{STAGE_LABEL[c.stage]}</span>
                  </label>
                ))}
              </fieldset>
              <span className="mt-4 flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className={btnQuiet}>Save draft</button>
                <button type="button" disabled={busy || !profile.draft} className={btnMain} style={{ backgroundColor: AMBER }}
                  onClick={() => act(() => runRaw('studio-profile-publish'))}>
                  Publish profile
                </button>
              </span>
              <p className="mt-2 text-xs text-[color:var(--cs-mute)]">Profile changes go live only when publishing is confirmed. Avatar upload is not built — no photo is claimed.</p>
            </form>
            <div className={`${panel} h-fit p-4`}>
              <div className="flex items-center gap-3">
                <h3 className="font-extrabold">{previewVisitor ? 'Preview as visitor' : 'Draft preview'}</h3>
                <label className="ml-auto flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="h-5 w-5 accent-[color:var(--cs-amber)]" checked={previewVisitor}
                    onChange={(e) => setPreviewVisitor(e.target.checked)} />
                  Preview as visitor
                </label>
              </div>
              {(() => {
                const shown = previewVisitor ? profile.published : (profile.draft || {
                  displayName: profileForm.displayName, bio: profileForm.bio,
                  links: profileForm.links.split('\n').filter(Boolean), featuredContentIds: profileForm.featured,
                });
                if (!shown) {
                  return <p className="mt-3 text-sm text-[color:var(--cs-ink-2)]">Nothing published yet — a visitor sees no profile until you publish. This empty state is the truth, not a placeholder person.</p>;
                }
                return (
                  <div className="mt-3 rounded-xl border border-[color:var(--cs-line)] bg-[color:var(--cs-paper)] p-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-[color:var(--cs-mute)]">
                      {previewVisitor ? `Published ${new Date(profile.publishedAt).toLocaleDateString()}` : 'Draft — not published yet'}
                    </p>
                    <p className="mt-1 text-2xl font-extrabold">{shown.displayName || 'Unnamed creator'}</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm">{shown.bio || 'No bio written.'}</p>
                    {(shown.links || []).map((l: string) => {
                      const href = httpsHref(l);
                      return (
                        <p key={l} className="mt-1 text-sm">
                          {href ? <a className="underline" href={href} target="_blank" rel="noreferrer">{l}</a> : <span>{l}</span>}
                        </p>
                      );
                    })}
                    {(shown.featuredContentIds || []).length > 0 && (
                      <p className="mt-3 flex flex-wrap gap-1.5">
                        {shown.featuredContentIds.map((id: string) => {
                          const c = creations.find((x) => x.id === id);
                          return c ? <span key={id} className={chip}>{c.title}</span> : null;
                        })}
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
          </section>
        )}

        {room === 'plan' && (
          <section aria-label="Plan" className="mt-4 space-y-4">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {([['idea', 'Idea'], ['making', 'Making'], ['scheduled', 'Scheduled'], ['published', 'Posted']] as const).map(([lane, label]) => {
                const rows = creations.filter((c) => lane === 'making' ? ['scripted', 'in_production'].includes(c.stage) : c.stage === lane);
                return (
                  <div key={lane} className={`${panel} p-3`}>
                    <h3 className="font-extrabold">{label} <span className={chip}>{rows.length}</span></h3>
                    {rows.map((c) => (
                      <article key={c.id} className="mt-2 rounded-lg border border-[color:var(--cs-rule)] bg-[color:var(--cs-paper)] p-2 text-sm">
                        <p className="font-bold">{c.title}</p>
                        <p className="text-xs capitalize text-[color:var(--cs-mute)]">{c.format}{c.scheduledDate ? ` · ${c.scheduledDate}` : ''}{c.stage === 'scripted' ? ' · scripted' : c.stage === 'in_production' ? ' · in production' : ''}</p>
                        {c.stage !== 'published' && (
                          <button type="button" disabled={busy} className={btnLink}
                            onClick={() => act(() => runRaw('content-advance', { id: c.id }))
                              .then((r) => r && setNotice(`${c.title} moved to ${STAGE_LABEL[r.data.stage] || r.data.stage}.`))}>
                            {c.stage === 'scheduled' ? 'Mark as posted' : 'Move forward'}
                          </button>
                        )}
                      </article>
                    ))}
                    {rows.length === 0 && <p className="mt-2 text-sm text-[color:var(--cs-mute)]">Nothing here.</p>}
                  </div>
                );
              })}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Publish queue — reminders, not auto-posting</h3>
                <p className="mt-1 text-sm text-[color:var(--cs-ink-2)]">Queue entries flip to published in the studio when due and you run them; nothing posts to outside platforms from here.</p>
                {(board?.queue || []).map((q: any) => (
                  <p key={q.id} className="mt-2 flex flex-wrap gap-2 border-b border-[color:var(--cs-rule)] pb-2 text-sm">
                    <strong>{q.title}</strong><span className={chip}>{q.status}</span>
                    <span className="text-xs text-[color:var(--cs-mute)]">{new Date(q.releaseAt).toLocaleString()}</span>
                    {q.status === 'scheduled' && (
                      <button type="button" disabled={busy} className={btnLink}
                        onClick={() => act(() => runRaw('publish-queue-cancel', { id: q.id }))
                          .then((r) => r && setNotice(`Queue entry cancelled: ${q.title}.`))}>Cancel</button>
                    )}
                  </p>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('publish-queue-add', {
                    title: queueForm.title, releaseAt: new Date(queueForm.releaseAt).toISOString(),
                    contentId: queueForm.contentId || undefined,
                  })).then((r) => { if (r) { setNotice(`Queued reminder: ${queueForm.title}. It will not post itself.`); setQueueForm({ title: '', releaseAt: '', contentId: '' }); } });
                }}>
                  <span>
                    <label className={labelCls} htmlFor="queue-title">Queue title</label>
                    <input id="queue-title" required className={inputCls} value={queueForm.title}
                      onChange={(e) => setQueueForm({ ...queueForm, title: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="queue-when">Release reminder</label>
                    <input id="queue-when" required type="datetime-local" className={inputCls} value={queueForm.releaseAt}
                      onChange={(e) => setQueueForm({ ...queueForm, releaseAt: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="queue-creation">Linked creation</label>
                    <select id="queue-creation" aria-label="Linked creation" className={`${inputCls} min-h-11`} value={queueForm.contentId}
                      onChange={(e) => setQueueForm({ ...queueForm, contentId: e.target.value })}>
                      <option value="">None</option>
                      {creations.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                    </select>
                  </span>
                  <button type="submit" disabled={busy} className={btnQuiet}>Queue reminder</button>
                  <button type="button" disabled={busy} className={btnQuiet}
                    onClick={() => act(() => runRaw('publish-queue-run-due'))
                      .then((r) => r && setNotice(r.data.count
                        ? `${r.data.count} due entr${r.data.count === 1 ? 'y' : 'ies'} marked published in the studio. Nothing posted outside Concord.`
                        : 'Nothing due yet.'))}>
                    Run due entries
                  </button>
                </form>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Goal</h3>
                {board?.goal
                  ? <p className="mt-1 text-sm">Target: {board.goal.target} {String(board.goal.metric).replace('_', ' ')} — progress is computed from studio records in the goal check below.</p>
                  : <p className="mt-1 text-sm text-[color:var(--cs-ink-2)]">No goal set. A goal is your target against recorded numbers — no badge is pressed for a typed number.</p>}
                <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={(e) => {
                  e.preventDefault();
                  act(async () => {
                    await runRaw('creator-goal-set', { metric: goalForm.metric, target: Number(goalForm.target) });
                    return runRaw('creator-goal-status');
                  }).then((r) => r && setNotice(r.data.hasGoal
                    ? `Goal: ${r.data.current} of ${r.data.target} ${String(r.data.metric).replace('_', ' ')} (${r.data.pct}%)${r.data.met ? ' — met on recorded numbers' : ''}.`
                    : 'Goal saved.'));
                }}>
                  <span>
                    <label className={labelCls} htmlFor="goal-metric">Metric</label>
                    <select id="goal-metric" aria-label="Goal metric" className={`${inputCls} min-h-11`} value={goalForm.metric}
                      onChange={(e) => setGoalForm({ ...goalForm, metric: e.target.value })}>
                      <option value="followers">Outside followers (entered)</option>
                      <option value="monthly_posts">Posts this month</option>
                      <option value="monthly_revenue">Recorded sales this month</option>
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="goal-target">Target</label>
                    <input id="goal-target" required type="number" min="1" className={inputCls} value={goalForm.target}
                      onChange={(e) => setGoalForm({ ...goalForm, target: e.target.value })} />
                  </span>
                  <button type="submit" disabled={busy} className={`${btnQuiet} self-end`}>Set + check goal</button>
                </form>
              </div>
            </div>
          </section>
        )}

        {room === 'audience' && (
          <section aria-label="Audience" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h2 className="text-xl font-extrabold">Audience — entered, not pulled live</h2>
                <p className="mt-1 text-sm text-[color:var(--cs-ink-2)]">{audience.note}</p>
                <p className="mt-2 text-sm">
                  Outside total <strong>{audience.outsideTotal}</strong> (latest snapshot per platform) ·
                  Concord DTUs {board?.concord?.dtuCount ?? 0} ({board?.concord?.publishedDtus ?? 0} published) — kept apart, no blended donut total.
                </p>
                {audience.platforms.map((p: any) => (
                  <div key={p.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--cs-rule)] pb-2 text-sm">
                    <strong>{p.name}</strong>{p.handle && <span className="text-xs text-[color:var(--cs-mute)]">{p.handle}</span>}
                    <span>{p.followers} followers</span>
                    <span className="text-xs text-[color:var(--cs-ink-2)]">
                      {p.latestDate ? `latest snapshot ${p.latestDate} · growth ${p.growth >= 0 ? '+' : ''}${p.growth} since first of ${p.snapshots}` : 'no snapshot logged yet'}
                    </span>
                    <span className="ml-auto">
                      <ConfirmButton disabled={busy} className={btnLink} question={`Remove ${p.name} and its snapshots?`}
                        onConfirm={() => act(() => runRaw('platform-delete', { id: p.id }))
                          .then((r) => r && setNotice(`Platform removed with its snapshots: ${p.name}.`))}>Remove</ConfirmButton>
                    </span>
                  </div>
                ))}
                {audience.platforms.length === 0 && <p className="mt-2 text-sm text-[color:var(--cs-mute)]">No outside platforms recorded. Add one and log dated snapshots — growth is first-to-latest, stated.</p>}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Segments you logged</h3>
                {(() => {
                  const rows = board?.demographics || [];
                  const latest = new Map<string, any>();
                  for (const r of rows) {
                    const k = `${r.segment}::${r.label}`;
                    if (!latest.has(k) || r.at > latest.get(k).at) latest.set(k, r);
                  }
                  const bySeg: Record<string, any[]> = {};
                  for (const r of latest.values()) (bySeg[r.segment] ||= []).push(r);
                  const segs = Object.entries(bySeg);
                  if (!segs.length) return <p className="mt-1 text-sm text-[color:var(--cs-mute)]">No segments logged. Referral/geography/age shares appear only from counts you enter — denominators stated, shares of the logged segment total.</p>;
                  return segs.map(([seg, list]) => {
                    const total = list.reduce((a, r) => a + r.count, 0);
                    return (
                      <div key={seg} className="mt-2 text-sm">
                        <p className="font-bold capitalize">{seg} <span className="font-normal text-[color:var(--cs-mute)]">(logged total {total})</span></p>
                        {list.sort((a, b) => b.count - a.count).map((r) => (
                          <p key={r.id} className="mt-0.5 flex gap-2">
                            <span className="flex-1">{r.label}</span>
                            <span>{r.count}</span>
                            <span className="text-[color:var(--cs-mute)]">{total ? Math.round(r.count / total * 1000) / 10 : 0}% of logged</span>
                            <span className="text-xs text-[color:var(--cs-mute)]">{r.date}</span>
                          </p>
                        ))}
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('platform-add', { name: platformForm.name, handle: platformForm.handle || undefined }))
                  .then((r) => { if (r) { setNotice(`Platform recorded: ${platformForm.name}. Log a dated follower snapshot next.`); setPlatformForm({ name: '', handle: '' }); } });
              }}>
                <h3 className="font-extrabold">Add outside platform</h3>
                <label className={`${labelCls} mt-3`} htmlFor="platform-name">Platform</label>
                <input id="platform-name" required className={inputCls} value={platformForm.name}
                  onChange={(e) => setPlatformForm({ ...platformForm, name: e.target.value })} placeholder="e.g. Instagram" />
                <label className={`${labelCls} mt-3`} htmlFor="platform-handle">Handle</label>
                <input id="platform-handle" className={inputCls} value={platformForm.handle}
                  onChange={(e) => setPlatformForm({ ...platformForm, handle: e.target.value })} placeholder="@you" />
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Add platform</button>
              </form>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('audience-log', {
                  platformId: snapshotForm.platformId, followers: Number(snapshotForm.followers),
                  date: snapshotForm.date || undefined,
                })).then((r) => { if (r) { setNotice('Audience snapshot logged with its date — entered by you, not pulled live.'); setSnapshotForm({ platformId: '', followers: '', date: '' }); } });
              }}>
                <h3 className="font-extrabold">Log follower snapshot</h3>
                <label className={`${labelCls} mt-3`} htmlFor="snap-platform">Platform</label>
                <select id="snap-platform" aria-label="Snapshot platform" required className={`${inputCls} min-h-11`} value={snapshotForm.platformId}
                  onChange={(e) => setSnapshotForm({ ...snapshotForm, platformId: e.target.value })}>
                  <option value="">Choose platform</option>
                  {audience.platforms.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span>
                    <label className={labelCls} htmlFor="snap-followers">Followers</label>
                    <input id="snap-followers" required type="number" min="0" className={inputCls} value={snapshotForm.followers}
                      onChange={(e) => setSnapshotForm({ ...snapshotForm, followers: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="snap-date">Snapshot date</label>
                    <input id="snap-date" type="date" className={inputCls} value={snapshotForm.date}
                      onChange={(e) => setSnapshotForm({ ...snapshotForm, date: e.target.value })} />
                  </span>
                </div>
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: AMBER }}>Log snapshot</button>
              </form>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('audience-demographic-log', {
                  segment: demoForm.segment, label: demoForm.label, count: Number(demoForm.count),
                })).then((r) => { if (r) { setNotice(`Segment logged: ${demoForm.segment} / ${demoForm.label}.`); setDemoForm({ segment: 'referral', label: '', count: '' }); } });
              }}>
                <h3 className="font-extrabold">Log audience segment</h3>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <span>
                    <label className={labelCls} htmlFor="demo-segment">Segment</label>
                    <select id="demo-segment" aria-label="Segment" className={`${inputCls} min-h-11`} value={demoForm.segment}
                      onChange={(e) => setDemoForm({ ...demoForm, segment: e.target.value })}>
                      {['referral', 'geography', 'age', 'device', 'acquisition'].map((seg) => <option key={seg} value={seg}>{seg}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="demo-label">Label</label>
                    <input id="demo-label" required className={inputCls} value={demoForm.label}
                      onChange={(e) => setDemoForm({ ...demoForm, label: e.target.value })} placeholder="e.g. YouTube" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="demo-count">Count</label>
                    <input id="demo-count" required type="number" min="0" className={inputCls} value={demoForm.count}
                      onChange={(e) => setDemoForm({ ...demoForm, count: e.target.value })} />
                  </span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Log segment</button>
              </form>
            </div>
          </section>
        )}

        {room === 'mediakit' && (
          <section aria-label="Media kit" className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h2 className="text-xl font-extrabold">Media kit</h2>
              <p className="mt-1 text-sm text-[color:var(--cs-ink-2)]">One-page overview for collaborators and press. Every number carries its source and date; audience and sales are your entered records.</p>
              <button type="button" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: AMBER }}
                onClick={() => act(() => runRaw('studio-media-kit'), false).then((r) => r && setKit(r.data))}>
                Build media kit
              </button>
              {kit && (
                <div className="mt-4">
                  {kit.lines.map((l: any) => (
                    <p key={l.label} className="border-b border-[color:var(--cs-rule)] py-2 text-sm">
                      <strong>{l.label}: {l.value}</strong>
                      <span className="block text-xs text-[color:var(--cs-ink-2)]">Source: {l.source} · as of {l.asOf}</span>
                    </p>
                  ))}
                  <button type="button" className={`${btnQuiet} mt-3`} onClick={() => {
                    const blob = new Blob([kit.text], { type: 'text/plain' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = kit.filename || 'creator-media-kit.txt'; a.click();
                    URL.revokeObjectURL(url);
                  }}>Download media kit (.txt)</button>
                  <p className="mt-2 text-xs text-[color:var(--cs-mute)]">Text kit from studio records. No PDF is claimed; build again after records change — the date on each line is the build date.</p>
                </div>
              )}
            </div>
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('studio-settings', { currency: currencyForm }));
              }}>
                <h3 className="font-extrabold">Studio settings</h3>
                <label className={`${labelCls} mt-3`} htmlFor="studio-currency">Default currency for new sales records</label>
                <span className="mt-1 flex gap-2">
                  <input id="studio-currency" className={inputCls} maxLength={3} value={currencyForm}
                    onChange={(e) => setCurrencyForm(e.target.value.toUpperCase())} placeholder="USD" />
                  <button type="submit" disabled={busy} className={btnQuiet}>Save</button>
                </span>
                <p className="mt-2 text-xs text-[color:var(--cs-mute)]">Each entry keeps its stated currency; totals never sum across currencies.</p>
              </form>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Take the studio with you</h3>
                <span className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={btnQuiet} onClick={async () => {
                    const r = await act(() => runRaw('studio-export'), false);
                    if (!r?.data?.content) return;
                    const blob = new Blob([r.data.content], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = r.data.filename || 'creator-studio.json'; a.click();
                    URL.revokeObjectURL(url);
                  }}>Download studio export</button>
                  <label className={`${btnQuiet} cursor-pointer`}>
                    Import studio export
                    <input type="file" accept="application/json" className="hidden" aria-label="Import creations file"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                          const parsed = JSON.parse(await file.text());
                          await act(() => runRaw('studio-import', Array.isArray(parsed) ? { content: parsed } : parsed));
                        } catch {
                          setError('That file is not a Creator Studio export (JSON with a content array).');
                        }
                      }} />
                  </label>
                </span>
                <p className="mt-2 text-xs text-[color:var(--cs-mute)]">Export carries provenance. Import brings creations and every export bucket (platforms, audience, sales, feedback, tiers, supporters, profile-as-draft, settings) with dedupe and named rejections; counters start at zero.</p>
              </div>
            </div>
          </section>
        )}

        <footer className="mt-8 border-t border-[color:var(--cs-line)] pt-3 text-xs text-[color:var(--cs-ink-2)]">
          <p>
            Elsewhere: <strong>Calendar</strong> scheduled posts (Creations, confirmed + deduped) ·{' '}
            <Link className="underline" href="/lenses/social">Social</Link> (link only) ·{' '}
            <Link className="underline" href="/lenses/marketplace">Marketplace shelf</Link> (link only — nothing sold here) ·{' '}
            <Link className="underline" href="/lenses/messages">Messages</Link> (link only) ·{' '}
            <strong>Files</strong> via media-kit/export download. Link-only stops copy nothing automatically.
          </p>
          <p className="mt-1">
            Not in the studio yet, named: royalty cascade + listings panels, leaderboard, revenue chart, demographics/
            membership/payout/performance/calendar/scheduled/comments old panels (unmounted, records preserved and
            surfaced here where the approved rooms call for them); avatar/photo uploads; live platform analytics,
            saves and referrer shares (no source — counters and segments are your records); sending feedback replies;
            auto-posting; charging supporters, payouts, withdraw/buy (record only); manifest label held for the Home pass.
          </p>
        </footer>
      </div>
    </div>
  );
}
