'use client';

/**
 * BuildMakePanel — from the checked design to the real thing, and back.
 * MakeIt: parts and how each is made, bars and cuts, the order, a load test,
 * and every file as one zip. BuiltIt: what the person measured on the real
 * build against the prediction, the causes that would explain a difference,
 * and the correction they choose. Every number comes from the server.
 */

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download, Loader2 } from 'lucide-react';
import { api } from '@/lib/api/client';
import { ThreadLine } from '@/components/threads/ThreadLine';
import { PrintIt } from './PrintIt';
import { QuoteThisJob } from './QuoteThisJob';
import type { ChatArtifact } from '@/components/chat/ChatArtifacts';
import type { BuildFinding, BuildMakePack, BuildQuantity } from '@/lib/conkay/build-report';

const HOW: Record<string, string> = { buy: 'buy', print: '3D print', 'cut-length': 'cut to length', 'cut-sheet': 'cut from sheet', machine: 'machine or cast' };
const CHANCE: Record<string, string> = { likely: 'likely', possible: 'possible', unlikely: 'unlikely on its own', unknown: 'cannot say how likely' };
const button = 'flex items-center gap-1.5 rounded-md border border-[color:var(--ws-arc)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40';
const field = 'rounded border border-[color:var(--ws-line-strong)] bg-transparent px-1.5 py-1 text-[11px] text-[color:var(--ws-text)]';

type Reply = { ok?: boolean; message?: string; error?: string; errors?: string[] };
const why = (d: Reply) => d.message || d.errors?.join('; ') || (d.error === 'not_found' ? 'That build was not found in your account.' : 'That did not work. Try again.');

/** One call to the open build, with a refusal turned into words. */
async function call<T extends Reply>(buildId: string, path: string, body?: unknown): Promise<{ data?: T; error?: string }> {
  const url = `/api/conkay/build/${encodeURIComponent(buildId)}/${path}`, opts = { validateStatus: (st: number) => st < 600 };
  try {
    const r = body === undefined ? await api.get(url, opts) : await api.post(url, body, opts);
    const data = (r?.data ?? {}) as T;
    return data.ok ? { data } : { error: why(data) };
  } catch {
    return { error: 'Could not reach ConKay. Check your connection and try again.' };
  }
}

function Waiting({ text }: { text: string }) {
  return <p className="flex items-center gap-1.5" role="status"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{text}</p>;
}
const Heading = ({ children }: { children: React.ReactNode }) => <p className="mt-2.5 font-medium text-[color:var(--ws-text)]">{children}</p>;

export function MakeIt({ buildId }: { buildId: string }) {
  const [pack, setPack] = useState<BuildMakePack | null>(null);
  const [error, setError] = useState('');
  const [quoted, setQuoted] = useState(0);
  useEffect(() => {
    let on = true;
    void call<Reply & { pack: BuildMakePack }>(buildId, 'make').then((r) => { if (on) { setPack(r.data?.pack ?? null); setError(r.error ?? ''); } });
    return () => { on = false; };
  }, [buildId]);
  if (error) return <p role="alert" className="text-[color:var(--ws-amber)]">{error}</p>;
  if (!pack) return <Waiting text="Working out parts, cuts and the load test" />;
  return (
    <div data-testid="build-make">
      {!pack.ready ? <p className="mb-2 flex gap-1.5 text-[color:var(--ws-amber)]"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />This design does not pass yet. Do not build it to carry a load.</p> : null}
      <a href={`/api/conkay/build/${encodeURIComponent(buildId)}/make.zip`} download className={`${button} w-fit`} data-testid="build-make-zip"><Download className="h-3.5 w-3.5" aria-hidden />Download everything</a>
      <p className="mt-1 text-[10.5px] text-[color:var(--ws-faint)]">Build sheet, parts list, and the print, cut and CAD files.</p>
      <QuoteThisJob buildId={buildId} ready={pack.ready} onDrafted={() => setQuoted((n) => n + 1)} />
      <div className="mt-2 empty:hidden"><ThreadLine on={`conkay.design:${buildId}`} min={2} stamp={String(quoted)} /></div>
      {pack.parts.some((p) => p.how === 'print') ? <PrintIt buildId={buildId} /> : null}
      <Heading>Parts</Heading>
      <ul className="mt-0.5 space-y-1">
        {pack.parts.map((p) => (
          <li key={p.ids.join()}>
            <span className="text-[color:var(--ws-text)]">{p.qty} × {p.names.join(', ')}</span> · {HOW[p.how]}
            <span className="ws-num block">{[p.stock, p.size, p.material, p.mass && `${p.mass} each`].filter(Boolean).join(' · ')}</span>
            {p.notes.map((n) => <span key={n} className="block text-[10.5px] text-[color:var(--ws-faint)]">{n}</span>)}
          </li>
        ))}
      </ul>
      <p className="mt-1.5">Material about <span className="ws-num text-[color:var(--ws-text)]">${pack.cost.materialUsd.toFixed(2)}</span>{pack.totalMass ? <>, <span className="ws-num text-[color:var(--ws-text)]">{pack.totalMass}</span> in all</> : null}. <span className="text-[color:var(--ws-faint)]">Based on {pack.cost.basis}.{pack.cost.notPriced.length ? ` Not priced: ${pack.cost.notPriced.join(', ')}.` : ''}</span></p>
      {pack.stock.length ? (
        <>
          <Heading>Bars to buy</Heading>
          {pack.stock.map((b) => (
            <div key={`${b.material}${b.section}`} className="mt-0.5">
              <p>{b.buy} × {b.stockLength} of {b.section}, {b.material}</p>
              <ul className="ws-num pl-3">{b.bars.map((x, i) => <li key={i}>bar {i + 1}: {x.cuts.map((c) => `${c.name} ${c.length}`).join(', ')} ({x.left} left)</li>)}</ul>
            </div>
          ))}
        </>
      ) : null}
      <details className="mt-2.5">
        <summary className="cursor-pointer font-medium text-[color:var(--ws-text)]">Put it together ({pack.steps.length} steps)</summary>
        <p className="mt-1 text-[10.5px] text-[color:var(--ws-faint)]">{pack.origin}</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5">{pack.steps.map((x) => <li key={x.n}>{x.text}</li>)}</ol>
      </details>
      <Heading>Test it before you trust it</Heading>
      {pack.test.none ? <p className="mt-0.5">{pack.test.none}</p> : (
        <div className="mt-0.5 space-y-1" data-testid="build-make-test">
          <p>Load to reach: {pack.test.loads?.join('; ')}.</p>
          <ul className="list-disc pl-4">{pack.test.safety?.map((x) => <li key={x}>{x}</li>)}</ul>
          <ul className="ws-num">{pack.test.steps?.map((x) => <li key={x.share}>{x.text}</li>)}</ul>
          <p className="text-[color:var(--ws-amber)]">{pack.test.stop}</p>
          {pack.test.note ? <p>{pack.test.note}</p> : null}
        </div>
      )}
      <details className="mt-2.5">
        <summary className="cursor-pointer font-medium text-[color:var(--ws-text)]">Not in this pack ({pack.missing.length})</summary>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">{pack.missing.map((m) => <li key={m}>{m}</li>)}</ul>
      </details>
    </div>
  );
}

export function BuiltIt({ buildId, onCorrected }: { buildId: string; onCorrected?: (artifact: ChatArtifact) => void }) {
  const [quantities, setQuantities] = useState<BuildQuantity[] | null>(null);
  const [history, setHistory] = useState<BuildFinding[]>([]);
  const [quantity, setQuantity] = useState('');
  const [value, setValue] = useState('');
  const [share, setShare] = useState('100');
  const [finding, setFinding] = useState<BuildFinding | null>(null);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await call<Reply & { quantities: BuildQuantity[]; history: BuildFinding[] }>(buildId, 'measurements');
    if (!r.data) { setError(r.error ?? ''); return; }
    const { quantities: qs, history: past } = r.data;
    setQuantities(qs); setHistory(past);
    setQuantity((q) => (qs.some((x) => x.id === q) ? q : qs[0]?.id ?? ''));
  }, [buildId]);
  useEffect(() => { void load(); }, [load]);
  const picked = quantities?.find((q) => q.id === quantity);

  const compare = async () => {
    setWorking('compare'); setError(''); setFinding(null);
    const r = await call<Reply & BuildFinding>(buildId, 'measurements', { quantity, value, share: picked?.partialLoad ? Number(share) / 100 : 1 });
    setWorking(''); setError(r.error ?? '');
    if (r.data) { setFinding(r.data); void load(); }
  };
  const correct = async (cause: number) => {
    if (!finding?.measurementId) return;
    setWorking('correct'); setError('');
    const r = await call<Reply & { artifact: ChatArtifact; cause: string }>(buildId, 'correct', { measurementId: finding.measurementId, cause });
    setWorking(''); setError(r.error ?? '');
    if (r.data) { setFinding(null); setValue(''); void load(); onCorrected?.(r.data.artifact); }
  };

  if (!quantities) return error ? <p role="alert" className="text-[color:var(--ws-amber)]">{error}</p> : <Waiting text="Reading what this design predicts" />;
  if (!quantities.length) return <p>This design predicts nothing you could measure on the real one yet.</p>;
  return (
    <div data-testid="build-measure">
      <p className="mb-1.5">Built it? Measure one thing and see whether the design was right.</p>
      <div className="flex flex-col gap-1.5">
        <select aria-label="What you measured" value={quantity} onChange={(e) => { setQuantity(e.target.value); setFinding(null); }} className={field}>
          {quantities.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
        </select>
        {picked ? <p>Predicted: <span className="ws-num text-[color:var(--ws-text)]">{picked.predicted}</span>{picked.partialLoad ? ' with all of the load on' : ''}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label="What it measured, with its unit" placeholder={picked?.predicted ?? '4 mm'} value={value} onChange={(e) => setValue(e.target.value)} className={`${field} ws-num w-24`} />
          {picked?.partialLoad ? <label className="flex items-center gap-1">with <input aria-label="Part of the load, in percent" inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} className={`${field} ws-num w-12 text-right`} />% of the load</label> : null}
          <button type="button" onClick={() => void compare()} disabled={!value.trim() || Boolean(working)} className={button} data-testid="build-measure-run">{working === 'compare' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}Compare</button>
        </div>
      </div>
      {error ? <p role="alert" className="mt-1.5 text-[color:var(--ws-amber)]">{error}</p> : null}
      {finding ? (
        <div className="mt-2" data-testid="build-finding">
          {finding.danger ? <p role="alert" className="mb-1 flex gap-1.5 text-[color:var(--ws-bad,#f87171)]"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{finding.danger}</p> : null}
          <p className={finding.agrees ? 'text-[color:var(--ws-go)]' : 'text-[color:var(--ws-text)]'}>{finding.headline}</p>
          {finding.causes.length ? (
            <>
              <Heading>What would explain it</Heading>
              <ul className="mt-0.5 space-y-2">
                {finding.causes.map((c, i) => (
                  <li key={c.text}>
                    <span className="text-[color:var(--ws-text)]">{c.text}</span> · {CHANCE[c.chance]}
                    <span className="block text-[color:var(--ws-faint)]">{c.settle}</span>
                    {c.kind !== 'load' && c.kind !== 'joints' ? <button type="button" onClick={() => void correct(i)} disabled={Boolean(working)} className={`${button} mt-1`}>{working === 'correct' ? 'Checking again' : 'That was it, correct the design'}</button> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
      {history.length ? (
        <details className="mt-2.5">
          <summary className="cursor-pointer font-medium text-[color:var(--ws-text)]">Measured so far ({history.length})</summary>
          <ul className="mt-1 space-y-1">{history.map((h) => <li key={h.id}>{h.label}: {h.headline}{h.applied ? <span className="block text-[color:var(--ws-faint)]">Corrected: {h.applied.cause}. {h.applied.after}</span> : null}</li>)}</ul>
        </details>
      ) : null}
    </div>
  );
}
