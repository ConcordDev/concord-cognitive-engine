'use client';

/**
 * SharedComputersPanel — "Your computers" (wild sweep F7, draft).
 *
 * Pair your own spare computer with a one-time code so it can run
 * named, checked engine jobs for you. Your computers only: there is
 * no list to join and nobody else's computer can see or take your
 * jobs. Off unless the operator turns it on; the off state says so
 * plainly and pairs nothing. Results stay labelled as reported by
 * that computer.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MonitorSmartphone, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useClientConfig } from '@/hooks/useClientConfig';
import { cn } from '@/lib/utils';

interface Machine { id: string; name: string; status: string; keyPrefix: string;
  createdAt: number; lastSeenAt: number | null; removedAt: number | null }
interface Job { id: string; kind: string; label: string; status: string; attempts: number;
  machineId: string | null; request: Record<string, number> | null;
  result: { status: string; values: Record<string, unknown>; note: string;
    provenance: { kernelVerified: boolean } } | null;
  refusalReason: string | null; createdAt: number; finishedAt: number | null }
interface LedgerEntry { id: string; machineId: string | null; kind: string;
  detail: string | null; at: number }
interface Status { enabled: boolean; machines: Machine[]; jobs: Job[]; jobsTotal?: number;
  ledger: LedgerEntry[]; ledgerTotal?: number; message?: string }

const JOB_FORMS = [
  { kind: 'engine.swmm.runoff', label: 'EPA SWMM runoff check',
    fields: [{ name: 'rainMm', label: 'Rain (mm)', step: '1' }] },
  { kind: 'engine.code-aster.tension', label: 'Code_Aster bar tension check',
    fields: [
      { name: 'lengthM', label: 'Length (m)', step: '0.1' },
      { name: 'areaM2', label: 'Area (m²)', step: '0.0001' },
      { name: 'ePa', label: 'Stiffness E (Pa)', step: '1000000000' },
      { name: 'forceN', label: 'Force (N)', step: '100' }] },
  { kind: 'engine.openfoam.cavity', label: 'OpenFOAM lid-driven cavity check',
    fields: [{ name: 'endTime', label: 'Run time (s)', step: '0.5' }] },
] as const;

type LensResult<T> = { data: { ok?: boolean; result?: T; error?: string; message?: string } };
async function act<T>(name: string, params: Record<string, unknown>):
  Promise<{ ok: boolean; result?: T; message?: string; confirmed?: boolean }> {
  try {
    const { data } = (await lensRun('shared_computers', name, params)) as LensResult<T>;
    return data.ok ? { ok: true, result: data.result, confirmed: true }
      : { ok: false, confirmed: true, message: data.message || data.error || 'That did not work.' };
  } catch (e) {
    return { ok: false, confirmed: false, message: e instanceof Error ? e.message : String(e) };
  }
}

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : 'never');
const btn = 'inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium disabled:opacity-50';

export function SharedComputersPanel() {
  const cfg = useClientConfig();
  const enabled = !!cfg.flags.sharedComputers;
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pairing, setPairing] = useState<{ code: string; name: string; expiresAt: number } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [jobKind, setJobKind] = useState<string>(JOB_FORMS[0].kind);
  const [fields, setFields] = useState<Record<string, string>>({ rainMm: '25' });
  const [jobsShown, setJobsShown] = useState(20);
  const [ledgerShown, setLedgerShown] = useState(20);
  const [now, setNow] = useState(() => Date.now());
  const pressKey = useRef<string | null>(null);

  const refresh = useCallback(async (jobs = jobsShown, ledger = ledgerShown) => {
    const r = await act<Status>('status',
      { jobsLimit: jobs, jobsOffset: 0, ledgerLimit: ledger, ledgerOffset: 0 });
    if (r.ok && r.result) { setStatus(r.result); setLoadError(null); }
    else setLoadError(r.message || 'Could not load your computers.');
  }, [jobsShown, ledgerShown]);

  useEffect(() => { if (enabled) void refresh(); }, [enabled, refresh]);

  // The pairing code display counts down and clears itself at
  // expiry (pass 2) — a stale code never stays on screen.
  useEffect(() => {
    if (!pairing) return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t >= pairing.expiresAt) {
        setPairing(null);
        setNote('That pairing code expired. Make a new one when you are ready.');
      }
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [pairing]);

  if (!enabled) {
    return (
      <section aria-label="Your computers" className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
          <MonitorSmartphone className="h-5 w-5 text-teal-300" /> Your computers
        </h2>
        <p className="mt-2 text-sm text-zinc-400">
          Shared computers are switched off. Nothing is paired and nothing is sent anywhere.
          When the operator turns this on, you will be able to pair your own spare computer
          here so it can run named, checked jobs for you.
        </p>
      </section>
    );
  }

  const press = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setNote(null);
    try { await fn(); } finally { setBusy(null); }
  };

  const addComputer = () => press('pair', async () => {
    const r = await act<{ code: string; name: string; expiresAt: number; message: string }>(
      'pair-start', { name: name.trim() });
    if (r.ok && r.result) { setPairing(r.result); setName(''); setNote(r.result.message); }
    else setNote(r.message || 'That did not work.');
    await refresh();
  });

  const setMachine = (m: Machine, action: 'pause' | 'resume' | 'remove') =>
    press(`${action}-${m.id}`, async () => {
      const r = await act<{ message: string }>(action, { machineId: m.id });
      setNote(r.ok ? r.result?.message || 'Done.' : r.message || 'That did not work.');
      setConfirmRemove(null);
      await refresh();
    });

  const queueJob = () => press('enqueue', async () => {
    const form = JOB_FORMS.find((f) => f.kind === jobKind) || JOB_FORMS[0];
    const request: Record<string, number> = {};
    for (const f of form.fields) {
      const raw = (fields[f.name] ?? '').trim();
      const v = raw === '' ? Number.NaN : Number(raw);
      if (!Number.isFinite(v)) { setNote(`${f.label} needs a number.`); return; }
      request[f.name] = v;
    }
    if (!pressKey.current) {
      pressKey.current = `press-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    const r = await act<{ job: Job }>('enqueue',
      { kind: jobKind, request, idempotencyKey: pressKey.current });
    if (r.confirmed) pressKey.current = null;
    setNote(r.ok ? `Queued: ${form.label}. Your computer will claim it when it checks in.`
      : r.message || 'That did not work.');
    await refresh();
  });

  const form = JOB_FORMS.find((f) => f.kind === jobKind) || JOB_FORMS[0];
  const machines = status?.machines ?? [];
  const live = machines.filter((m) => m.status !== 'removed');

  return (
    <section aria-label="Your computers" className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
      <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
        <MonitorSmartphone className="h-5 w-5 text-teal-300" /> Your computers
      </h2>
      <p className="mt-2 text-sm text-zinc-400">
        Pair your own spare computer so it can run named, checked jobs for you.
        Your computers only — a computer here can only ever take your jobs, and
        only the checked numbers for that job are sent to it.
      </p>

      {loadError && (
        <div className="mt-3 rounded-lg border border-amber-900 bg-amber-950/40 p-3 text-sm text-amber-200">
          {status ? 'Showing the last loaded list; refreshing failed. ' : ''}{loadError}{' '}
          <button type="button" className="underline" onClick={() => void refresh()}>Try again</button>
        </div>
      )}
      {!status && !loadError && (
        <p className="mt-3 flex items-center gap-2 text-sm text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your computers…
        </p>
      )}
      {note && <p role="status" className="mt-3 text-sm text-zinc-200">{note}</p>}

      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="text-sm text-zinc-300">
          Name your computer
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60}
            placeholder="Spare laptop"
            className="mt-1 block min-h-10 w-56 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100" />
        </label>
        <button type="button" disabled={!name.trim() || busy === 'pair'} onClick={() => void addComputer()}
          className={cn(btn, 'bg-teal-600 text-white hover:bg-teal-500')}>
          <Plus className="h-4 w-4" /> Add my computer
        </button>
      </div>
      {pairing && (
        <div className="mt-3 rounded-lg border border-teal-900 bg-teal-950/40 p-3 text-sm text-teal-100">
          Pairing code for <strong>{pairing.name}</strong>:{' '}
          <span className="font-mono text-base tracking-widest">{pairing.code}</span>
          <span className="block text-teal-200/80">
            Type it on that computer before {when(pairing.expiresAt)} (
            {Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000))}s left). It works once.
          </span>
        </div>
      )}

      {status && machines.length === 0 && (
        <p className="mt-4 text-sm text-zinc-400">No computers paired yet.</p>
      )}
      <ul className="mt-4 space-y-2">
        {machines.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-zinc-100">{m.name}</span>
              <span className="block text-sm text-zinc-400">
                {m.status} · key {m.keyPrefix}… · last seen {when(m.lastSeenAt)}
              </span>
            </span>
            {m.status === 'active' && (
              <button type="button" disabled={busy === `pause-${m.id}`}
                onClick={() => void setMachine(m, 'pause')}
                className={cn(btn, 'border border-zinc-700 text-zinc-200')}>
                <Pause className="h-4 w-4" /> Pause
              </button>
            )}
            {m.status === 'paused' && (
              <button type="button" disabled={busy === `resume-${m.id}`}
                onClick={() => void setMachine(m, 'resume')}
                className={cn(btn, 'border border-zinc-700 text-zinc-200')}>
                <Play className="h-4 w-4" /> Resume
              </button>
            )}
            {m.status !== 'removed' && confirmRemove !== m.id && (
              <button type="button" onClick={() => setConfirmRemove(m.id)}
                className={cn(btn, 'border border-red-900 text-red-300')}>
                <Trash2 className="h-4 w-4" /> Remove
              </button>
            )}
            {confirmRemove === m.id && (
              <span className="flex flex-wrap items-center gap-2 text-sm text-red-200">
                Its key stops at once. Its jobs queue again for your other computers.
                <button type="button" disabled={busy === `remove-${m.id}`}
                  onClick={() => void setMachine(m, 'remove')}
                  className={cn(btn, 'bg-red-700 text-white')}>Remove it</button>
                <button type="button" onClick={() => setConfirmRemove(null)}
                  className={cn(btn, 'border border-zinc-700 text-zinc-200')}>Keep it</button>
              </span>
            )}
          </li>
        ))}
      </ul>

      <h3 className="mt-6 text-sm font-semibold text-zinc-100">Queue a checked job</h3>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-sm text-zinc-300">
          Job
          <select value={jobKind} onChange={(e) => setJobKind(e.target.value)}
            className="mt-1 block min-h-10 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100">
            {JOB_FORMS.map((f) => <option key={f.kind} value={f.kind}>{f.label}</option>)}
          </select>
        </label>
        {form.fields.map((f) => (
          <label key={f.name} className="text-sm text-zinc-300">
            {f.label}
            <input inputMode="decimal" step={f.step} value={fields[f.name] ?? ''}
              onChange={(e) => setFields((s) => ({ ...s, [f.name]: e.target.value }))}
              className="mt-1 block min-h-10 w-36 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-sm text-zinc-100" />
          </label>
        ))}
        <button type="button" disabled={busy === 'enqueue' || live.length === 0}
          onClick={() => void queueJob()}
          className={cn(btn, 'bg-teal-600 text-white hover:bg-teal-500')}>
          Queue for my computer
        </button>
      </div>
      {live.length === 0 && status && (
        <p className="mt-2 text-sm text-zinc-400">Pair a computer first; then jobs can queue for it.</p>
      )}

      <h3 className="mt-6 text-sm font-semibold text-zinc-100">Jobs</h3>
      {status && status.jobs.length === 0 && (
        <p className="mt-2 text-sm text-zinc-400">No jobs yet.</p>
      )}
      <ul className="mt-2 space-y-2">
        {(status?.jobs ?? []).map((j) => (
          <li key={j.id} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 text-sm">
            <span className="font-medium text-zinc-100">{j.label}</span>{' '}
            <span className="text-zinc-400">· {j.status}
              {j.attempts > 0 ? ` · attempts ${j.attempts}` : ''} · {when(j.createdAt)}</span>
            {j.result && (
              <span className="mt-1 block text-zinc-300">
                {j.result.status} — {Object.entries(j.result.values)
                  .map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}
                <span className="block text-zinc-400">{j.result.note}</span>
              </span>
            )}
            {j.refusalReason && (
              <span className="mt-1 block text-amber-300">Refused: {j.refusalReason}</span>
            )}
          </li>
        ))}
      </ul>
      {status && (status.jobsTotal ?? 0) > status.jobs.length && (
        <p className="mt-2 text-sm text-zinc-400">
          Showing {status.jobs.length} of {status.jobsTotal} jobs.{' '}
          <button type="button" className={cn(btn, 'border border-zinc-700 text-zinc-200')}
            onClick={() => { const next = jobsShown + 20; setJobsShown(next); void refresh(next, ledgerShown); }}>
            Show more jobs
          </button>
        </p>
      )}

      <h3 className="mt-6 text-sm font-semibold text-zinc-100">What it did</h3>
      {status && status.ledger.length === 0 && (
        <p className="mt-2 text-sm text-zinc-400">Nothing yet. Pairing, jobs, and refusals will be recorded here.</p>
      )}
      <ul className="mt-2 space-y-1">
        {(status?.ledger ?? []).map((e) => (
          <li key={e.id} className="text-sm text-zinc-300">
            <span className="text-zinc-500">{when(e.at)}</span> · {e.kind}
            {e.detail ? ` — ${e.detail}` : ''}
          </li>
        ))}
      </ul>
      {status && (status.ledgerTotal ?? 0) > status.ledger.length && (
        <button type="button" className={cn(btn, 'mt-2 border border-zinc-700 text-zinc-200')}
          onClick={() => { const next = ledgerShown + 20; setLedgerShown(next); void refresh(jobsShown, next); }}>
          Show more (showing {status.ledger.length} of {status.ledgerTotal})
        </button>
      )}
    </section>
  );
}
