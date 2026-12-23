'use client';

/**
 * PrintIt — send a printed part to the person's own 3D printer, answer the
 * question their computer asks before anything moves, and watch the print.
 * The same server actions an agent uses (printers.*). Every state on screen is
 * the last thing the printer itself said.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Printer } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { decideApproval, fetchApprovals, type PendingApproval } from '@/components/concord-local/model';

interface MyPrinter { id: string; name: string; computer: string; materials: string[]; canSlice: boolean; tested: boolean; reachable: boolean; why: string | null }
interface Part { name: string; qty: number; size: string; material: string | null }
interface Heat { now: number; target: number | null }
interface Status { state: 'idle' | 'printing' | 'paused' | 'busy' | 'finished' | 'error'; file: string | null; progress: number | null; secondsLeft: number | null; nozzle: Heat | null; bed: Heat | null; message: string | null }
interface Job { id: string; printerId: string; state: 'waiting' | 'sent' | 'check' | 'refused'; message: string | null }

const field = 'rounded border border-[color:var(--ws-line-strong)] bg-transparent px-1.5 py-1 text-[11px] text-[color:var(--ws-text)]';
const button = 'flex w-fit items-center gap-1.5 rounded-md border border-[color:var(--ws-arc)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40';
const quiet = 'rounded-md border border-[color:var(--ws-line-strong)] px-2.5 py-1 text-[11px] text-[color:var(--ws-text)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40';
const SAYS: Record<Status['state'], string> = { idle: 'Ready', printing: 'Printing', paused: 'Paused', busy: 'Busy', finished: 'Finished', error: 'Needs you' };
const WAITING_MS = 2_000, WATCHING_MS = 10_000;

class Refused extends Error { constructor(message: string, readonly code: string) { super(message); } }
async function act<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const { data } = await lensRun({ domain: 'printers', action, input, inlineError: true });
  const d = data as { ok?: boolean; result?: T; message?: string; error?: string } | undefined;
  if (!d?.ok || !d.result) throw new Refused(d?.message || 'That did not work. Try again.', d?.error || '');
  return d.result;
}
const request = (...a: Parameters<typeof fetch>) => fetch(...a);
const left = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`);
const degrees = (what: string, h: Heat | null) => (h ? `${what} ${Math.round(h.now)}${h.target ? ` of ${Math.round(h.target)}` : ''} °C` : null);

function Setup() {
  return (
    <details className="mt-2 rounded-md border border-[color:var(--ws-line)] p-2" data-testid="printer-setup">
      <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-[color:var(--ws-text)]"><Printer className="h-3.5 w-3.5" aria-hidden />Print on your own 3D printer</summary>
      <p className="mt-1.5">A small program on your computer, Concord Local, sends parts to your printer. Your printer&apos;s code stays on your computer, and nothing prints until you say yes.</p>
      <ol className="mt-1.5 list-decimal space-y-1 pl-5">
        <li>Connect your computer in <Link href="/settings/local" className="text-[color:var(--ws-arc)] underline underline-offset-2">Settings, Local files</Link>.</li>
        <li>There, add your printer: <code className="ws-num break-words text-[color:var(--ws-text)]">concord-local printer add</code>. It lists the printers it knows: FlashForge, Prusa, Klipper and OctoPrint.</li>
        <li>Point it at your slicer and the settings you use for each material: <code className="ws-num break-words text-[color:var(--ws-text)]">concord-local printer slicer</code>, then <code className="ws-num break-words text-[color:var(--ws-text)]">printer material</code>.</li>
      </ol>
      <p className="mt-1.5 text-[color:var(--ws-faint)]">Any other printer: use Download everything and open the STL file in your slicer.</p>
    </details>
  );
}

function Ask({ approval, onDone }: { approval: PendingApproval; onDone: (decision: 'approved' | 'rejected') => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const say = async (decision: 'approved' | 'rejected') => {
    setBusy(true); setError('');
    try { await decideApproval(request, approval.id, decision); onDone(decision); } catch (e) { setError(e instanceof Error ? e.message : 'That did not go through. Try again.'); setBusy(false); }
  };
  return (
    <div className="mt-2 rounded-md border border-[color:var(--ws-arc)] p-2" role="alertdialog" aria-label="Start this print?" data-testid="print-ask">
      <p className="font-medium text-[color:var(--ws-text)]">{approval.summary}</p>
      {approval.warning ? <p className="mt-0.5">{approval.warning}</p> : null}
      <div className="mt-1.5 flex gap-2">
        <button type="button" className={button} disabled={busy} onClick={() => void say('approved')}>Yes, start</button>
        <button type="button" className={quiet} disabled={busy} onClick={() => void say('rejected')}>No</button>
      </div>
      {error ? <p role="alert" className="mt-1 text-[color:var(--ws-amber)]">{error}</p> : null}
    </div>
  );
}

function Watch({ printer, status, onAct, busy }: { printer: MyPrinter; status: Status; onAct: (action: 'pause' | 'resume' | 'stop') => void; busy: boolean }) {
  const [sure, setSure] = useState(false);
  const running = status.state === 'printing' || status.state === 'paused';
  const facts = [status.progress !== null && running ? `${Math.round(status.progress * 100)}%` : null, status.secondsLeft !== null && running ? `about ${left(status.secondsLeft)} left` : null, degrees('nozzle', status.nozzle), degrees('plate', status.bed)].filter(Boolean);
  return (
    <div className="mt-2" data-testid="printer-status">
      <p aria-live="polite"><span className="text-[color:var(--ws-text)]">{printer.name}: {SAYS[status.state]}</span>{status.file && status.state !== 'idle' ? ` · ${status.file}` : ''}</p>
      {facts.length ? <p className="ws-num">{facts.join(' · ')}</p> : null}
      {running && status.progress !== null ? (
        <div role="progressbar" aria-label="Print progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(status.progress * 100)} className="mt-1 h-1 overflow-hidden rounded bg-[color:var(--ws-line)]"><div className="h-full bg-[color:var(--ws-arc)]" style={{ width: `${status.progress * 100}%` }} /></div>
      ) : null}
      {status.message ? <p className="mt-0.5 text-[color:var(--ws-amber)]">{status.message}</p> : null}
      {running ? (
        <div className="mt-1.5 flex flex-wrap gap-2">
          {sure ? (
            <>
              <button type="button" className={`${quiet} border-[color:var(--ws-red)]`} disabled={busy} onClick={() => { setSure(false); onAct('stop'); }}>Stop for good</button>
              <button type="button" className={quiet} onClick={() => setSure(false)}>Keep printing</button>
            </>
          ) : (
            <>
              <button type="button" className={quiet} disabled={busy} onClick={() => onAct(status.state === 'paused' ? 'resume' : 'pause')}>{status.state === 'paused' ? 'Resume' : 'Pause'}</button>
              <button type="button" className={quiet} disabled={busy} onClick={() => setSure(true)}>Stop</button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function PrintIt({ buildId }: { buildId: string }) {
  const [printers, setPrinters] = useState<MyPrinter[] | null>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const [printerId, setPrinterId] = useState('');
  const [partName, setPartName] = useState('');
  const [material, setMaterial] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [ask, setAsk] = useState<PendingApproval | null>(null);
  const [saidYes, setSaidYes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; anyway?: boolean } | null>(null);

  const printer = printers?.find((p) => p.id === printerId) ?? null;
  const part = parts.find((p) => p.name === partName) ?? null;
  const waiting = job?.state === 'waiting';

  useEffect(() => {
    let on = true;
    void Promise.all([act<{ printers: MyPrinter[] }>('list'), act<{ parts: Part[] }>('parts', { buildId }), act<{ jobs: Job[] }>('jobs')]).then(([l, p, j]) => {
      if (!on) return;
      const first = l.printers.find((x) => x.reachable) ?? l.printers[0];
      setPrinters(l.printers); setParts(p.parts); setPartName(p.parts[0]?.name ?? ''); setPrinterId(first?.id ?? '');
      setJob(j.jobs.find((x) => x.printerId === first?.id && x.state === 'waiting') ?? null);
    }).catch((e: unknown) => { if (on) setError({ text: e instanceof Error ? e.message : 'Could not read your printers.' }); });
    return () => { on = false; };
  }, [buildId]);

  // The material the design was checked in, when this printer has it.
  useEffect(() => {
    if (!printer) return;
    const same = printer.materials.find((m) => part?.material?.toUpperCase().startsWith(m.split(/[ +]/)[0]));
    setMaterial(same ?? printer.materials[0] ?? '');
  }, [printer, part]);

  const read = useCallback(async () => {
    if (!printer?.reachable) return;
    try { setStatus((await act<{ status: Status }>('status', { printerId: printer.id })).status); } catch (e) { setStatus(null); setError({ text: e instanceof Error ? e.message : 'The printer did not answer.' }); }
  }, [printer]);
  useEffect(() => { setStatus(null); void read(); }, [read]);

  // While a print waits for a yes, look for the question and the outcome; while one runs, ask the printer how it is going.
  const active = status?.state === 'printing' || status?.state === 'paused' || status?.state === 'busy';
  useEffect(() => {
    if (!waiting && !active) return undefined;
    let on = true, timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (!waiting) await read();
      else {
        try {
          const [list, { jobs }] = await Promise.all([fetchApprovals(request), act<{ jobs: Job[] }>('jobs')]);
          if (!on) return;
          const mine = jobs.find((x) => x.id === job?.id);
          setAsk(list.find((a) => a.kind === 'printer_print' && a.workspaceId === printerId) ?? null);
          if (mine && mine.state !== 'waiting') { setJob(mine); setAsk(null); if (mine.state === 'refused') setError({ text: mine.message || 'Nothing was printed.' }); void read(); return; }
        } catch { /* the next look may get through */ }
      }
      if (on) timer = setTimeout(() => void look(), waiting ? WAITING_MS : WATCHING_MS);
    };
    timer = setTimeout(() => void look(), waiting ? 200 : WATCHING_MS);
    return () => { on = false; clearTimeout(timer); };
  }, [waiting, active, read, job?.id, printerId]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null); setSaidYes(false);
    try { await fn(); } catch (e) { setError({ text: e instanceof Error ? e.message : 'That did not work. Try again.', anyway: e instanceof Refused && e.code === 'other_material' }); }
    setBusy(false);
  };
  const send = (anyway = false) => run(async () => { setJob((await act<{ job: Job }>('print', { printerId, buildId, part: partName, material, ...(anyway ? { otherMaterial: true } : {}) })).job); });
  const control = (action: 'pause' | 'resume' | 'stop') => run(async () => {
    const r = await act<{ job?: Job; done?: boolean; message?: string }>(action, { printerId });
    if (r.job) setJob(r.job);
    else { await read(); if (!r.done && r.message) setError({ text: r.message }); }
  });

  if (printers && !parts.length) return null;
  if (!printers) return error ? <p role="alert" className="mt-2 text-[color:var(--ws-amber)]">{error.text}</p> : null;
  if (!printers.length) return <Setup />;
  const canSend = Boolean(printer?.reachable && material && part && !waiting && !busy && (!status || status.state === 'idle' || status.state === 'finished'));
  return (
    <section className="mt-2 rounded-md border border-[color:var(--ws-line)] p-2" aria-label="Print on your 3D printer" data-testid="print-it">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Printer" value={printerId} onChange={(e) => { setPrinterId(e.target.value); setJob(null); setAsk(null); setError(null); }} disabled={waiting} className={field}>
          {printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {parts.length > 1 ? (
          <select aria-label="Part" value={partName} onChange={(e) => { setPartName(e.target.value); setError(null); }} disabled={waiting} className={field}>
            {parts.map((p) => <option key={p.name} value={p.name}>{p.name}{p.qty > 1 ? ` (${p.qty} needed)` : ''}</option>)}
          </select>
        ) : <span className="text-[color:var(--ws-text)]">{part?.name}</span>}
        {printer?.materials.length ? (
          <select aria-label="Material" value={material} onChange={(e) => { setMaterial(e.target.value); setError(null); }} disabled={waiting} className={field}>
            {printer.materials.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        ) : null}
        <button type="button" onClick={() => void send()} disabled={!canSend} className={button}>
          {busy || waiting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Printer className="h-3.5 w-3.5" aria-hidden />}Print
        </button>
      </div>
      {printer && !printer.reachable ? <p className="mt-1 text-[color:var(--ws-amber)]">{printer.why}</p> : null}
      {printer?.reachable && !printer.materials.length ? <p className="mt-1">Set up its slicer on {printer.computer} to print from here.</p> : null}
      {printer && !printer.tested ? <p className="mt-1 text-[10.5px] text-[color:var(--ws-faint)]">This kind of printer has not been tried on a real one yet. Stay with the first print.</p> : null}
      {part && part.qty > 1 ? <p className="mt-1 text-[10.5px] text-[color:var(--ws-faint)]">Prints one at a time.</p> : null}
      {waiting && !ask ? <p className="mt-1.5" role="status">{saidYes ? `Sending it to ${printer?.name}…` : `${printer?.computer} is preparing the print. It will ask you before it starts.`}</p> : null}
      {waiting && ask ? <Ask approval={ask} onDone={(d) => { setAsk(null); setSaidYes(d === 'approved'); }} /> : null}
      {job?.state === 'check' && job.message ? <p className="mt-1.5 text-[color:var(--ws-amber)]" role="status">{job.message}</p> : null}
      {error ? <div className="mt-1.5"><p role="alert" className="text-[color:var(--ws-amber)]">{error.text}</p>{error.anyway ? <button type="button" className={`${quiet} mt-1`} onClick={() => void send(true)}>Print it in {material} anyway</button> : null}</div> : null}
      {printer && status ? <Watch printer={printer} status={status} onAct={(a) => void control(a)} busy={busy || waiting} /> : null}
    </section>
  );
}
