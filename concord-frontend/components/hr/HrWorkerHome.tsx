'use client';

/**
 * HrWorkerHome — what a linked worker sees: Punch, Time off, Pay stubs, Me.
 * It only ever shows the signed-in worker's own record (every `me-*` action
 * resolves the worker on the server). Pay stubs are calculated figures; this
 * app never moves money.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Coffee } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { downloadFile, fmtInZone, hoursHm, usd, plural } from './hrFormat';
import { StampMark, announcePunch } from './StampMark';
import './app/punchclock.css';
import { punchclockFontVars } from './app/punchclockFonts';

interface Shift { id: string; clockIn: string; clockOut: string; hours: number; approved: boolean }
interface Balance { kind: string; accrued: number; used: number; remaining: number }
interface Req { id: string; kind: string; startDate: string; days: number; status: string }
interface Stub { runId: string; payDate: string; periodStart: string; periodEnd: string; net: number }
interface Summary {
  profile: { id: string; name: string; title: string | null; department: string; email: string | null; phone: string | null };
  timeZone: string;
  clock: { open: { since: string; onBreak: boolean } | null; weekHours: number };
  recentShifts: Shift[];
  balances: Balance[];
  requests: Req[];
  stubs: Stub[];
}

type Tab = 'punch' | 'timeoff' | 'stubs' | 'me';
const TABS: { id: Tab; label: string }[] = [
  { id: 'punch', label: 'Punch' },
  { id: 'timeoff', label: 'Time off' },
  { id: 'stubs', label: 'Pay stubs' },
  { id: 'me', label: 'Me' },
];
const input = 'w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100';
const STATUS: Record<string, string> = { pending: 'text-amber-400', approved: 'text-emerald-400', denied: 'text-rose-400' };

export function HrWorkerHome({ initial }: { initial?: Summary | null }) {
  const [sum, setSum] = useState<Summary | null>(initial ?? null);
  const [tab, setTab] = useState<Tab>('punch');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stamp, setStamp] = useState<{ kind: 'IN' | 'OUT'; at: string } | null>(null);
  const [pto, setPto] = useState({ kind: 'vacation', days: '', startDate: '' });
  const [contact, setContact] = useState({ phone: '', email: '', address: '', emergencyContact: '' });

  const load = useCallback(async () => {
    const r = await lensRun('hr', 'me-summary', {});
    if (r.data?.ok) {
      const s = r.data.result as Summary;
      setSum(s);
      setContact((c) => ({ ...c, phone: s.profile.phone || '', email: s.profile.email || '' }));
    } else setError(r.data?.error || 'Could not load your page.');
  }, []);

  useEffect(() => { void load(); }, [load]);

  const act = async (name: string, input: Record<string, unknown> = {}) => {
    setBusy(true); setError(null);
    try {
      const r = await lensRun('hr', name, input);
      if (r.data?.ok === false || r.data?.result?.ok === false) setError(r.data?.result?.message || r.data?.result?.error || r.data?.error || 'That did not work.');
      else if (name === 'me-clock-in' || name === 'me-clock-out') {
        // Stamped only after the server confirmed the punch.
        const entry = r.data?.result?.entry as { clockIn?: string; clockOut?: string | null } | undefined;
        const kind = name === 'me-clock-in' ? 'IN' : 'OUT';
        const at = (kind === 'IN' ? entry?.clockIn : entry?.clockOut) || new Date().toISOString();
        setStamp({ kind, at });
        announcePunch({ employeeId: sum?.profile.id ?? '', kind, at });
      }
      await load();
    } finally { setBusy(false); }
  };

  const requestTimeOff = async () => {
    if (!(Number(pto.days) > 0)) { setError('Enter how many days.'); return; }
    if (!pto.startDate) { setError('Pick the first day.'); return; }
    await act('me-timeoff-request', { kind: pto.kind, days: Number(pto.days), startDate: pto.startDate });
    setPto({ kind: 'vacation', days: '', startDate: '' });
  };

  const stubPdf = async (runId: string) => {
    const r = await lensRun('hr', 'me-stub-pdf', { runId });
    const res = r.data?.result;
    if (r.data?.ok && res) downloadFile(res.fileName, res.mime, res.base64, true);
    else setError(r.data?.error || 'Could not make the PDF.');
  };

  if (!sum) {
    return <div className="flex items-center justify-center py-10 text-zinc-400" role="status">{error ? error : <Loader2 className="w-5 h-5 animate-spin" aria-label="Loading" />}</div>;
  }
  const open = sum.clock.open;

  return (
    <div className={cn('pc pc-worker', punchclockFontVars)} data-testid="hr-worker-home" data-lens-theme="hr">
      <header>
        <h2 className="pc-title" style={{ fontSize: 30 }}>{sum.profile.name}</h2>
        <p className="pc-sub">{[sum.profile.title, sum.profile.department].filter(Boolean).join(' · ')}</p>
      </header>

      {error && <div role="alert" className="text-xs text-rose-300 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {tab === 'punch' && (
        <section className="space-y-3">
          <div className="pc-clockface" aria-live="polite">
            <p className="text-sm">{open ? (open.onBreak ? 'On a break' : 'Clocked in') : 'Not clocked in'}</p>
            <p className="pc-time">{open ? fmtInZone(open.since, sum.timeZone).replace(/^.*, /, '') : '--:--'}</p>
            <p className="text-xs mt-1">This week: {hoursHm(sum.clock.weekHours)} hours</p>
          </div>
          {stamp && <div><StampMark kind={stamp.kind} time={fmtInZone(stamp.at, sum.timeZone).replace(/^.*, /, '')} fresh /></div>}
          <div className="flex flex-col gap-2">
            {!open && (
              <button type="button" disabled={busy} onClick={() => act('me-clock-in')} className="pc-punch-btn">Clock in</button>
            )}
            {open && (
              <>
                <button type="button" disabled={busy} onClick={() => act('me-clock-out')} className="pc-punch-btn pc-punch-out">Clock out</button>
                <button type="button" disabled={busy} onClick={() => act(open.onBreak ? 'me-break-end' : 'me-break-start')} className="pc-btn flex items-center justify-center gap-2 disabled:opacity-50">
                  <Coffee className="w-4 h-4" /> {open.onBreak ? 'End break' : 'Start break'}
                </button>
              </>
            )}
          </div>
          <h3 className="text-xs font-semibold text-zinc-300">Recent shifts</h3>
          {sum.recentShifts.length === 0 ? (
            <p className="text-xs text-zinc-400">No shifts yet. Your first punch will show up here.</p>
          ) : (
            <ul className="space-y-1">
              {sum.recentShifts.map((s) => (
                <li key={s.id} className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs">
                  <span className="text-zinc-200">{fmtInZone(s.clockIn, sum.timeZone)} to {fmtInZone(s.clockOut, sum.timeZone).replace(/^.*, /, '')}</span>
                  <span className="text-zinc-400">{hoursHm(s.hours)} · {s.approved ? 'approved' : 'waiting for approval'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'timeoff' && (
        <section className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {sum.balances.map((b) => (
              <div key={b.kind} className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-2 text-center">
                <p className="text-lg font-bold text-zinc-100">{b.remaining}</p>
                <p className="text-[10px] text-zinc-400 capitalize">{b.kind} left</p>
              </div>
            ))}
          </div>
          <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
            <label className="block text-xs text-zinc-300">Kind
              <select value={pto.kind} onChange={(e) => setPto({ ...pto, kind: e.target.value })} className={cn(input, 'mt-1')}>
                {['vacation', 'sick', 'personal'].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label className="block text-xs text-zinc-300">First day
              <input type="date" value={pto.startDate} onChange={(e) => setPto({ ...pto, startDate: e.target.value })} className={cn(input, 'mt-1')} />
            </label>
            <label className="block text-xs text-zinc-300">Days
              <input inputMode="decimal" value={pto.days} onChange={(e) => setPto({ ...pto, days: e.target.value })} className={cn(input, 'mt-1')} />
            </label>
            <button type="button" disabled={busy} onClick={requestTimeOff} className="w-full rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium py-2 disabled:opacity-50">Ask for time off</button>
          </div>
          {sum.requests.length > 0 && (
            <ul className="space-y-1">
              {sum.requests.map((r) => (
                <li key={r.id} className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs">
                  <span className="text-zinc-200 capitalize">{r.kind}, {plural(r.days, 'day')} from {r.startDate}</span>
                  <span className={cn('capitalize', STATUS[r.status] || 'text-zinc-400')}>{r.status}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'stubs' && (
        <section className="space-y-2">
          <p className="text-[11px] text-zinc-400">Calculated from your approved hours. These are not payments; your employer pays you outside this app.</p>
          {sum.stubs.length === 0 ? (
            <p className="text-xs text-zinc-400">No pay stubs yet. They appear after your employer saves a pay run.</p>
          ) : (
            <ul className="space-y-1">
              {sum.stubs.map((s) => (
                <li key={s.runId} className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2">
                  <div>
                    <p className="text-xs text-zinc-200">{s.periodStart} to {s.periodEnd}</p>
                    <p className="text-[10px] text-zinc-400">pay date {s.payDate}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-semibold text-emerald-300">{usd(s.net)}</span>
                    <button type="button" onClick={() => stubPdf(s.runId)} className="text-[11px] text-zinc-300 underline">PDF</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'me' && (
        <section className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
          {(['email', 'phone', 'address', 'emergencyContact'] as const).map((k) => (
            <label key={k} className="block text-xs text-zinc-300">
              {k === 'emergencyContact' ? 'Emergency contact' : k[0].toUpperCase() + k.slice(1)}
              <input value={contact[k]} onChange={(e) => setContact({ ...contact, [k]: e.target.value })} className={cn(input, 'mt-1')} />
            </label>
          ))}
          <button type="button" disabled={busy} onClick={() => act('me-update-contact', contact)} className="w-full rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-medium py-2 disabled:opacity-50">Save</button>
        </section>
      )}

      <nav aria-label="Worker sections" className="pc-wnav">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>{t.label}</button>
        ))}
      </nav>
    </div>
  );
}
