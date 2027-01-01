'use client';

/**
 * SculptPanel — "From scratch". Say what you want, and ConKay designs it as
 * solid pieces, measures them, and puts right what the checks find. Turn it,
 * move its joints, take it apart, change it in words, and download files to
 * print. Every number and every fault on screen came from the server's checks.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Check, Download, Loader2, Trash2, TriangleAlert, Undo2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { DEMO_SIGNUP_HREF, demoFailure, getDemoJson } from '@/lib/conkay/demo-api';
import { cn } from '@/lib/utils';
import { fileName, stlOf, unpack, type Joint, type PackedPiece } from './solid';

const SculptStage = dynamic(() => import('./SculptStage'), { ssr: false });

interface PieceFacts { name: string; size: number[]; grams: number; thinnest: number | null }
export interface Sculpt {
  id: string | null; example?: string; title: string | null; asked: string; status: 'working' | 'ready' | 'failed' | 'stopped'; step: string; message: string; versions: number;
  design: { title: string; about: string; material: string } | null; joints?: Joint[]; pieces: PackedPiece[];
  facts?: { grams: number; size: number[]; leanDegrees?: number; pieces: PieceFacts[] }; faults?: string[]; notes?: string[]; checked?: string[]; notChecked?: string[];
}
interface Saved { id: string; title: string | null; asked: string; status: Sculpt['status']; message: string; updatedAt: number; faults: number; made: boolean }
interface Example { id: string; title: string; about: string }

class Refused extends Error { constructor(message: string, readonly code: string) { super(message); } }
async function act<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const { data } = await lensRun({ domain: 'conkay_design', action: `sculpt.${action}`, input, inlineError: true });
  const d = data as { ok?: boolean; result?: T; message?: string; error?: string } | undefined;
  if (!d?.ok || !d.result) throw new Refused(d?.message || 'That did not work. Try again.', d?.error || '');
  return d.result;
}
/** The examples, for anyone. Without an account they come from the no-login routes. */
async function examplesFrom<T>(guest: boolean, id?: string): Promise<T> {
  if (!guest) return act<T>(id ? 'example' : 'examples', id ? { id } : {});
  const { status, body } = await getDemoJson(`/api/conkay/demo/sculpts${id ? `/${encodeURIComponent(id)}` : ''}`);
  if (status !== 200 || !body?.ok || !body.result) throw new Error(demoFailure(status, null, 'The examples could not be loaded. Try again.').error);
  return body.result as T;
}
const say = (e: unknown) => (e instanceof Error ? e.message : 'That did not work. Try again.');
const ASK_AGAIN_MS = 2_000;
const MATERIAL: Record<string, string> = { pla: 'PLA', petg: 'PETG', abs: 'ABS', tpu: 'TPU', resin: 'resin', nylon: 'nylon', aluminium: 'aluminium', steel: 'steel', wood: 'wood' };
const weight = (g: number) => (g >= 1000 ? `${(g / 1000).toFixed(1)} kg` : `${Math.round(g)} g`);
const mm = (s: number[]) => `${s.map((v) => (v < 10 ? Math.round(v * 10) / 10 : Math.round(v))).join(' × ')} mm`;

const primary = 'flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-[color:var(--ws-arc)] px-4 text-[14px] font-semibold text-[color:var(--ws-void)] disabled:opacity-40';
const quiet = 'flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-[color:var(--ws-line-strong)] px-3.5 text-[13.5px] font-medium text-[color:var(--ws-text)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40 md:min-h-[38px]';
const H = ({ children }: { children: React.ReactNode }) => <h3 className="text-[13.5px] font-semibold text-[color:var(--ws-text)]">{children}</h3>;

function save(name: string, data: Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type })), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Slide({ label, value, from, to, unit, onChange }: { label: string; value: number; from: number; to: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-3 text-[13px] text-[color:var(--ws-text)]">
      <span className="w-24 shrink-0 truncate first-letter:uppercase">{label}</span>
      <input type="range" min={from} max={to} step={(to - from) / 100 || 1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-8 min-w-0 flex-1 accent-[color:var(--ws-arc)]" />
      <span className="ws-num w-12 shrink-0 text-right text-[12px] text-[color:var(--ws-muted)]">{Math.round(value)}{unit}</span>
    </label>
  );
}

export function SculptPanel({ guest = false }: { guest?: boolean }) {
  const [shape, setShape] = useState<Sculpt | null>(null);
  const [examples, setExamples] = useState<Example[]>([]);
  const [saved, setSaved] = useState<Saved[] | null>(null);
  const [savedError, setSavedError] = useState('');
  const [words, setWords] = useState('');
  const [change, setChange] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [away, setAway] = useState(false);
  const [at, setAt] = useState<Record<string, number>>({});
  const [apart, setApart] = useState(0);
  const [only, setOnly] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const page = useRef<HTMLDivElement>(null); // on a phone the picture is at the top of it
  const wanted = useRef(0); // the newest thing asked to be shown; an older answer never replaces it

  const show = useCallback((s: Sculpt) => { setShape(s); setAt({}); setApart(0); setOnly(null); setChange(''); setRemoving(null); }, []);
  const refresh = useCallback(async () => {
    if (guest) return [];
    try { const r = await act<{ sculpts: Saved[] }>('list'); setSaved(r.sculpts); setSavedError(''); return r.sculpts; } catch (e) { setSavedError(say(e)); return []; }
  }, [guest]);
  const load = useCallback(async (action: 'get' | 'example', id: string) => {
    const mine = (wanted.current += 1); setBusy(id); setError('');
    try { const r = action === 'example' ? await examplesFrom<{ sculpt: Sculpt }>(guest, id) : await act<{ sculpt: Sculpt }>('get', { id }); if (mine === wanted.current) { show(r.sculpt); page.current?.scrollTo?.({ top: 0 }); } } catch (e) { if (mine === wanted.current) setError(say(e)); } finally { if (mine === wanted.current) setBusy(''); }
  }, [show, guest]);

  useEffect(() => {
    void (async () => {
      const [list, ex] = await Promise.all([refresh(), examplesFrom<{ examples: Example[] }>(guest).then((r) => r.examples, (e) => { setError(say(e)); return []; })]);
      setExamples(ex); if (wanted.current) return; // the person has already picked something
      const last = list.find((s) => s.status === 'working') ?? list.find((s) => s.made);
      if (last) void load('get', last.id); else if (ex[0]) void load('example', (ex.find((e) => e.id === 'gripper') ?? ex[0]).id);
    })();
  }, [refresh, load, guest]);

  // While ConKay works, ask how it is going. A missed answer is tried again and said.
  const working = shape?.status === 'working' ? shape.id : null;
  useEffect(() => {
    if (!working) return undefined;
    let live = true, timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const { sculpt } = await act<{ sculpt: Sculpt }>('get', { id: working }); if (!live) return; setAway(false);
        if (sculpt.status === 'working') setShape((s) => (s?.id === working ? { ...s, step: sculpt.step } : s)); else { show(sculpt); void refresh(); return; }
      } catch (e) { if (!live) return; if (e instanceof Refused && e.code === 'not_found') { setShape(null); setError(e.message); return; } setAway(true); }
      timer = setTimeout(() => void ask(), ASK_AGAIN_MS);
    };
    timer = setTimeout(() => void ask(), ASK_AGAIN_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [working, show, refresh]);

  const make = async () => {
    wanted.current += 1; setBusy('make'); setError('');
    try { const r = await act<{ id: string }>('make', { words }); show({ id: r.id, title: null, asked: words, status: 'working', step: 'Starting', message: '', versions: 0, design: null, pieces: [] }); setWords(''); void refresh(); } catch (e) { setError(say(e)); } finally { setBusy(''); }
  };
  const alter = async () => {
    if (!shape?.id) return; setBusy('change'); setError('');
    try { await act('change', { id: shape.id, words: change }); setChange(''); setShape({ ...shape, status: 'working', step: 'Starting', message: '' }); } catch (e) { setError(say(e)); } finally { setBusy(''); }
  };
  const undo = async () => { if (!shape?.id) return; setBusy('undo'); setError(''); try { await act('undo', { id: shape.id }); await load('get', shape.id); void refresh(); } catch (e) { setError(say(e)); } finally { setBusy(''); } };
  const remove = async (id: string) => { setBusy(id); setError(''); try { await act('remove', { id }); if (shape?.id === id) setShape(null); setRemoving(null); await refresh(); } catch (e) { setError(say(e)); } finally { setBusy(''); } };

  const packed = shape?.pieces, pieces = useMemo(() => (packed ?? []).map((p) => ({ name: p.name, colour: p.colour, solid: unpack(p) })), [packed]);
  const joints = shape?.joints ?? [], title = shape?.design?.title ?? shape?.title ?? '';
  const download = async () => {
    if (pieces.length === 1) { save(`${fileName(title)}.stl`, stlOf(pieces[0].solid), 'model/stl'); return; }
    const { zipSync } = await import('three/examples/jsm/libs/fflate.module.js');
    save(`${fileName(title)}.zip`, zipSync(Object.fromEntries(pieces.map((p, i) => [`${String(i + 1).padStart(2, '0')}-${fileName(p.name)}.stl`, stlOf(p.solid)]))), 'application/zip');
  };
  const faults = shape?.faults ?? [], isWorking = shape?.status === 'working';

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden" data-testid="sculpt" ref={page}>
      <section aria-label="The shape" className="relative h-[52vh] shrink-0 md:h-auto md:min-w-0 md:flex-1">
        {pieces.length > 0 && <div className={cn('absolute inset-0', isWorking && 'opacity-40')}><SculptStage pieces={pieces} joints={joints} at={at} apart={apart} only={only} /></div>}
        {isWorking ? (
          <div role="status" aria-live="polite" className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-[color:var(--ws-arc)] motion-reduce:animate-none" aria-hidden />
            <p className="text-[16px] font-medium text-[color:var(--ws-text)]">{shape.step || 'Working on it'}</p>
            <p className="max-w-sm text-[13px] text-[color:var(--ws-muted)]">{away ? 'Can’t reach ConKay just now. Still trying.' : 'This takes a few minutes. You can leave this page; it will be saved here.'}</p>
          </div>
        ) : busy && !pieces.length ? (
          <p role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-[14px] text-[color:var(--ws-muted)]"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />Opening…</p>
        ) : !pieces.length ? (
          <p className="absolute inset-0 flex items-center justify-center px-8 text-center text-[15px] text-[color:var(--ws-muted)]">{shape?.message || (guest ? 'Open an example.' : 'Say what you want made, or open an example.')}</p>
        ) : null}
        {pieces.length > 0 && !isWorking && (joints.length > 0 || pieces.length > 1) && (
          <div className="absolute inset-x-3 bottom-3 rounded-lg border border-[color:var(--ws-line)] bg-[color:var(--ws-glass)] px-3.5 py-1.5 md:right-auto md:w-[380px]">
            {joints.map((j) => <Slide key={j.name} label={j.name} value={at[j.name] ?? 0} from={j.from} to={j.to} unit={j.kind === 'hinge' ? '°' : ' mm'} onChange={(v) => setAt((s) => ({ ...s, [j.name]: v }))} />)}
            {pieces.length > 1 && <Slide label="Take apart" value={apart * 100} from={0} to={100} unit="%" onChange={(v) => setApart(v / 100)} />}
          </div>
        )}
      </section>

      <aside aria-label="Make and change" className="flex w-full shrink-0 flex-col gap-5 border-[color:var(--ws-line)] bg-[color:var(--ws-glass)] p-4 max-md:border-t md:w-[360px] md:overflow-y-auto md:border-l xl:w-[400px]">
        {error && <p role="alert" className="rounded-md border border-[color:var(--ws-amber)] px-3 py-2 text-[13px] text-[color:var(--ws-amber)]">{error}</p>}

        {shape && pieces.length > 0 && (
          <div className="flex flex-col gap-3" data-testid="sculpt-facts">
            <div>
              <h2 className="text-[19px] font-semibold leading-tight text-[color:var(--ws-text)]">{title}</h2>
              {shape.design?.about && <p className="mt-1 text-[13.5px] leading-relaxed text-[color:var(--ws-muted)]">{shape.design.about}</p>}
              {shape.facts && <p className="ws-num mt-2 text-[12.5px] text-[color:var(--ws-text)]">{mm(shape.facts.size)}, {weight(shape.facts.grams)} in solid {MATERIAL[shape.design?.material ?? ''] ?? shape.design?.material}</p>}
            </div>
            {shape.message && <p role="status" className="text-[13px] text-[color:var(--ws-amber)]">{shape.message} The shape is as it was.</p>}
            {faults.length > 0 ? (
              <div className="rounded-md bg-[color:var(--ws-amber-soft)] px-3 py-2.5 text-[13px] text-[color:var(--ws-text)]">
                <p className="flex items-center gap-1.5 font-semibold"><TriangleAlert className="h-4 w-4 text-[color:var(--ws-amber)]" aria-hidden />Still wrong with it</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">{faults.map((f) => <li key={f}>{f}.</li>)}</ul>
              </div>
            ) : <p className="flex items-center gap-1.5 text-[13px] text-[color:var(--ws-go)]"><Check className="h-4 w-4" aria-hidden />Passed every check that was run</p>}
            {(shape.notes ?? []).map((n) => <p key={n} className="text-[13px] text-[color:var(--ws-muted)]">{n}.</p>)}
            <details className="text-[13px] text-[color:var(--ws-muted)]">
              <summary className="cursor-pointer py-1 text-[color:var(--ws-text)]">What was checked</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">{(shape.checked ?? []).map((c) => <li key={c}>{c}</li>)}</ul>
              <p className="mt-2">Not checked: {(shape.notChecked ?? []).join('; ')}.</p>
            </details>
            {pieces.length > 1 && (
              <div>
                <H>Pieces</H>
                <ul className="mt-1">{(shape.facts?.pieces ?? []).map((p) => (
                  <li key={p.name}><button type="button" aria-pressed={only === p.name} onClick={() => setOnly(only === p.name ? null : p.name)} className={cn('flex min-h-[40px] w-full items-baseline justify-between gap-3 rounded-md px-2 py-2 text-left text-[13px] hover:bg-[color:var(--ws-arc-soft)]', only === p.name ? 'bg-[color:var(--ws-arc-soft)] text-[color:var(--ws-arc)]' : 'text-[color:var(--ws-text)]')}>
                    <span className="min-w-0 truncate">{p.name}</span>{' '}<span className="ws-num shrink-0 text-[11.5px] text-[color:var(--ws-muted)]">{mm(p.size)}</span>
                  </button></li>))}</ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={quiet} onClick={() => void download()} disabled={isWorking}><Download className="h-4 w-4" aria-hidden />{pieces.length > 1 ? `Download ${pieces.length} print files` : 'Download print file'}</button>
              {shape.id && shape.versions > 0 && <button type="button" className={quiet} onClick={() => void undo()} disabled={isWorking || Boolean(busy)}><Undo2 className="h-4 w-4" aria-hidden />Undo last change</button>}
            </div>
            {shape.id && (
              <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void alter(); }}>
                <label htmlFor="sculpt-change" className="text-[13.5px] font-semibold text-[color:var(--ws-text)]">Change it</label>
                <textarea id="sculpt-change" rows={2} value={change} onChange={(e) => setChange(e.target.value)} placeholder="Make the base wider and round the corners more" className="w-full resize-y rounded-md border border-[color:var(--ws-line-strong)] bg-transparent px-3 py-2 text-[15px] text-[color:var(--ws-text)] placeholder:text-[color:var(--ws-faint)]" />
                <button type="submit" className={quiet} disabled={!change.trim() || isWorking || Boolean(busy)}>Change it</button>
              </form>
            )}
          </div>
        )}

        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void make(); }}>
          <label htmlFor="sculpt-words" className="text-[15px] font-semibold text-[color:var(--ws-text)]">Make something new</label>
          {guest ? <p className="text-[13.5px] text-[color:var(--ws-muted)]"><Link href={DEMO_SIGNUP_HREF} className="text-[color:var(--ws-arc)] underline underline-offset-2">Sign up free</Link> to make your own. The examples below work without an account.</p> : (<>
            <textarea id="sculpt-words" rows={3} value={words} onChange={(e) => setWords(e.target.value)} placeholder="A desk lamp arm with two joints that clamps to a 30 mm table edge" className="w-full resize-y rounded-md border border-[color:var(--ws-line-strong)] bg-transparent px-3 py-2 text-[15px] text-[color:var(--ws-text)] placeholder:text-[color:var(--ws-faint)]" />
            <button type="submit" className={primary} disabled={!words.trim() || isWorking || Boolean(busy)}>{busy === 'make' ? 'Starting…' : 'Make it'}</button>
            {isWorking && <p className="text-[12.5px] text-[color:var(--ws-muted)]">ConKay makes one at a time.</p>}
          </>)}
        </form>

        {examples.length > 0 && (
          <div>
            <H>Examples</H>
            <div className="mt-2 flex flex-wrap gap-2">{examples.map((e) => <button key={e.id} type="button" title={e.about} disabled={isWorking} onClick={() => void load('example', e.id)} className={cn(quiet, shape?.example === e.id && 'border-[color:var(--ws-arc)] text-[color:var(--ws-arc)]')}>{busy === e.id && <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}{e.title}</button>)}</div>
          </div>
        )}

        {!guest && (savedError ? <p role="alert" className="text-[13px] text-[color:var(--ws-amber)]">Your shapes couldn&rsquo;t be loaded: {savedError} <button type="button" className="underline" onClick={() => void refresh()}>Try again</button></p> : saved && saved.length > 0 && (
          <div>
            <H>Yours</H>
            <ul className="mt-1">{saved.map((s) => (
              <li key={s.id} className="flex items-center gap-1">
                <button type="button" onClick={() => void load('get', s.id)} className={cn('min-h-[44px] min-w-0 flex-1 rounded-md px-2 py-1.5 text-left hover:bg-[color:var(--ws-arc-soft)]', shape?.id === s.id && 'bg-[color:var(--ws-arc-soft)]')}>
                  <span className="block truncate text-[13.5px] text-[color:var(--ws-text)] first-letter:uppercase">{s.title || s.asked}</span>
                  <span className="block truncate text-[12px] text-[color:var(--ws-muted)]">{s.status === 'working' ? 'Being made' : !s.made ? s.message || 'Wasn’t made' : s.faults ? `${s.faults} still wrong` : 'Passed its checks'}</span>
                </button>
                {removing === s.id ? <button type="button" className="min-h-[44px] rounded-md px-2 text-[13px] font-medium text-[color:var(--ws-red)]" disabled={busy === s.id} onClick={() => void remove(s.id)}>Remove for good</button>
                  : <button type="button" aria-label={`Remove ${s.title || s.asked}`} className="flex h-11 w-11 items-center justify-center rounded-md text-[color:var(--ws-faint)] hover:text-[color:var(--ws-text)]" onClick={() => setRemoving(s.id)}><Trash2 className="h-4 w-4" aria-hidden /></button>}
              </li>))}</ul>
          </div>
        ))}
      </aside>
    </div>
  );
}
