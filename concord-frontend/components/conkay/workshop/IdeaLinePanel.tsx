'use client';

/**
 * IdeaLinePanel — "One idea, whole business" (wild sweep F3). Type an idea,
 * see the steps before anything is done, confirm, and follow one line:
 * ConKay designs and checks it (a failure stops the line and says why),
 * you print it on your own printer or download the files, Studio makes
 * music, Marketing drafts the launch. Nothing is sent or published, and
 * there is no selling step. Every state here came from the idea-line
 * actions; a print never happens without your press.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Download, Loader2, Music, Printer, RotateCcw, Send, Sparkles, Undo2, X } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';

export interface IdeaStep {
  id: string; app: string; label: string; ask: boolean; does: string[];
  state: string; message: string | null; link: string | null; record: string | null;
  detail?: { how?: string; file?: string } | null;
}
export interface IdeaLine {
  id: string; idea: string; status: string; buildId: string | null;
  currentStep: string | null; steps: IdeaStep[];
  history: Array<{ at: string; step: string; what: string; detail?: string }>;
}
interface Printer { id: string; name: string; reachable: boolean; why: string | null; materials: string[] }
interface Part { name: string; qty: number; material: string | null }
interface Choices { printers: Printer[]; parts: Part[]; downloadNote: string | null; printerNote: string | null; downloadFile?: { name: string; bytes: number } | null }

class Refused extends Error { constructor(message: string, readonly code: string) { super(message); } }
async function act<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const { data } = await lensRun({ domain: 'conkay_design', action, input, inlineError: true });
  const d = data as { ok?: boolean; result?: T; message?: string; error?: string } | undefined;
  if (!d?.ok || !d.result) throw new Refused(d?.message || 'That did not work. Try again.', d?.error || '');
  return d.result;
}

const btn = 'flex min-h-[44px] items-center gap-2 rounded-md bg-[color:var(--ws-arc)] px-4 py-2 text-[14px] font-semibold text-[color:var(--ws-void)] disabled:opacity-40';
const quiet = 'flex min-h-[44px] items-center gap-2 rounded-md border border-[color:var(--ws-line-strong)] px-4 py-2 text-[14px] font-medium text-[color:var(--ws-text)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40';
const field = 'min-h-[44px] w-full rounded-md border border-[color:var(--ws-line-strong)] bg-transparent px-3 py-2 text-[15px] text-[color:var(--ws-text)]';

const linkLabel = (s: IdeaStep): string =>
  s.id === 'design' ? 'Open the design in ConKay'
  : s.id === 'print' ? (s.detail?.how === 'download' ? 'Open the making files in Make' : 'Open printing in Make')
  : s.id === 'music' ? 'Open the project in Studio'
  : s.id === 'launch' ? 'Open the draft on your Marketing board'
  : 'Open it in its app';

const STATE_SAYS: Record<string, string> = {
  waiting: 'Waiting', ready: 'Your press', done: 'Done', stopped: 'Stopped here', unavailable: 'App unavailable — retry',
};

export function IdeaLinePanel({ guest = false }: { guest?: boolean }) {
  const [idea, setIdea] = useState('');
  const [plan, setPlan] = useState<IdeaStep[] | null>(null);
  const [line, setLine] = useState<IdeaLine | null>(null);
  const [lines, setLines] = useState<IdeaLine[]>([]);
  const [listState, setListState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [listError, setListError] = useState('');
  const [choices, setChoices] = useState<Choices | null>(null);
  const [printerId, setPrinterId] = useState('');
  const [part, setPart] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const startKey = useRef('');

  const refreshList = useCallback(async () => {
    if (guest) return;
    try {
      const r = await act<{ lines: IdeaLine[] }>('idea-list', { limit: 20 });
      setLines(r.lines); setListState('ok'); setListError('');
    } catch (e) {
      // A failed read is an error with a retry, never a false-empty list.
      setListState('error');
      setListError(e instanceof Error ? e.message : 'Earlier lines could not be read just now.');
    }
  }, [guest]);

  useEffect(() => { void refreshList(); }, [refreshList]);

  useEffect(() => {
    if (!line || line.currentStep !== 'print') { setChoices(null); return; }
    let live = true;
    act<Choices>('idea-print-choices', { lineId: line.id })
      .then((c) => { if (live) { setChoices(c); setPrinterId(c.printers.find((p) => p.reachable)?.id || ''); setPart(c.parts[0]?.name || ''); } })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : 'Printers could not be read.'); });
    return () => { live = false; };
  }, [line?.id, line?.currentStep]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'That did not work. Try again.'); }
    finally { setBusy(''); }
  };

  const prepare = () => run('prepare', async () => {
    const r = await act<{ steps: IdeaStep[] }>('idea-prepare', { idea });
    startKey.current = `idea-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setPlan(r.steps); setLine(null);
  });

  const start = () => run('start', async () => {
    const r = await act<{ line: IdeaLine }>('idea-start', { idea, idempotencyKey: startKey.current });
    setLine(r.line); setPlan(null); void refreshList();
  });

  const press = (step: string, input: Record<string, unknown> = {}) => run(step, async () => {
    if (!line) return;
    const action = step === 'print' && input.how !== 'download' ? 'idea-print' : 'idea-press';
    const r = await act<{ line: IdeaLine; download?: { name: string; base64: string } }>(action, { lineId: line.id, step, input });
    setLine(r.line); void refreshList();
    if (r.download) {
      const bytes = Uint8Array.from(atob(r.download.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const a = document.createElement('a'); a.href = url; a.download = r.download.name; a.click();
      URL.revokeObjectURL(url);
    }
  });

  const undo = () => run('undo', async () => {
    if (!line) return;
    const r = await act<{ line: IdeaLine }>('idea-undo', { lineId: line.id });
    setLine(r.line); void refreshList();
  });

  const stepButton = (s: IdeaStep) => {
    if (!line || line.currentStep !== s.id || s.state === 'done' || s.state === 'stopped') return null;
    if (s.id === 'design') return (
      <button type="button" className={btn} disabled={!!busy} onClick={() => press('design')}>
        {busy === 'design' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RotateCcw className="h-4 w-4" aria-hidden />} Try designing again
      </button>);
    if (s.id === 'print') return (
      <div className="flex flex-col gap-3">
        {choices?.downloadNote && <p className="text-[14px] text-[color:var(--ws-muted)]">{choices.downloadNote}</p>}
        {choices?.printerNote && <p className="text-[14px] text-[color:var(--ws-muted)]">{choices.printerNote}</p>}
        {choices && choices.printers.length > 0 && choices.parts.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <label className="flex flex-col gap-1 text-[14px]">Printer
              <select aria-label="Printer" className={field} value={printerId} onChange={(e) => setPrinterId(e.target.value)}>
                {choices.printers.map((p) => <option key={p.id} value={p.id} disabled={!p.reachable}>{p.name}{p.reachable ? '' : ' (not reachable)'}</option>)}
              </select></label>
            <label className="flex flex-col gap-1 text-[14px]">Part
              <select aria-label="Part" className={field} value={part} onChange={(e) => setPart(e.target.value)}>
                {choices.parts.map((p) => <option key={p.name} value={p.name}>{p.name}{p.qty > 1 ? ` × ${p.qty}` : ''}</option>)}
              </select></label>
          </div>)}
        <div className="flex flex-wrap gap-2">
          {choices && choices.parts.length > 0 && (
            <button type="button" className={btn} disabled={!!busy || !printerId}
              onClick={() => press('print', { printerId, part, material: choices.printers.find((p) => p.id === printerId)?.materials?.[0] })}>
              <Printer className="h-4 w-4" aria-hidden /> Print it on my printer
            </button>)}
          <button type="button" className={choices?.parts.length ? quiet : btn} disabled={!!busy}
            onClick={() => press('print', { how: 'download' })}>
            <Download className="h-4 w-4" aria-hidden /> {choices?.downloadFile ? `Download ${choices.downloadFile.name}` : 'Download the design file'}
          </button>
        </div>
        <p className="text-[14px] text-[color:var(--ws-muted)]">Nothing prints until you press print, and your computer asks you there too.</p>
      </div>);
    if (s.id === 'music') return (
      <button type="button" className={btn} disabled={!!busy} onClick={() => press('music')}>
        <Music className="h-4 w-4" aria-hidden /> Make the music
      </button>);
    return (
      <button type="button" className={btn} disabled={!!busy} onClick={() => press('launch')}>
        <Send className="h-4 w-4" aria-hidden /> Draft the launch words
      </button>);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8" data-testid="idea-line">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        <header>
          <h2 className="text-[22px] font-semibold text-[color:var(--ws-text)]">One idea, carried through</h2>
          <p className="mt-1 text-[15px] text-[color:var(--ws-muted)]">
            Say the idea. You see every step before anything is done, and the line stops at each
            step until you press it. Nothing is sent or published.
          </p>
        </header>

        {guest ? (
          <p className="rounded-md border border-[color:var(--ws-line)] p-4 text-[15px] text-[color:var(--ws-muted)]">
            Sign in to carry an idea through — the design, print, music and launch draft are saved to your account.
          </p>
        ) : (<>
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void prepare(); }}>
            <label htmlFor="idea-text" className="text-[14px] font-medium text-[color:var(--ws-text)]">Your idea</label>
            <div className="flex flex-wrap gap-2">
              <input id="idea-text" className={cn(field, 'min-w-[240px] flex-1')} value={idea} maxLength={500}
                onChange={(e) => setIdea(e.target.value)} placeholder="I want to make a phone stand" />
              <button type="submit" className={btn} disabled={!!busy || idea.trim().length < 3}>
                <Sparkles className="h-4 w-4" aria-hidden /> Show me the steps
              </button>
            </div>
          </form>

          {error && <p role="alert" className="rounded-md border border-[color:var(--ws-line-strong)] p-3 text-[14px] text-[color:var(--ws-text)]">{error}</p>}

          {plan && (
            <section aria-label="The steps" className="rounded-md border border-[color:var(--ws-line)] p-4">
              <h3 className="text-[16px] font-semibold text-[color:var(--ws-text)]">Here is the whole line. Nothing has been done yet.</h3>
              <ol className="mt-3 flex flex-col gap-3">
                {plan.map((s, i) => (
                  <li key={s.id} className="flex gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[color:var(--ws-line-strong)] text-[14px] font-semibold">{i + 1}</span>
                    <span>
                      <span className="block text-[15px] font-medium text-[color:var(--ws-text)]">{s.label}{s.ask ? ' — only your press' : ''}</span>
                      {s.does.map((d) => <span key={d} className="block text-[14px] text-[color:var(--ws-muted)]">{d}</span>)}
                    </span>
                  </li>))}
              </ol>
              <button type="button" className={cn(btn, 'mt-4')} disabled={!!busy} onClick={() => void start()}>
                {busy === 'start' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
                Start — design and check it
              </button>
            </section>
          )}

          {line && (
            <section aria-label="Your idea line" className="rounded-md border border-[color:var(--ws-line)] p-4">
              <h3 className="text-[16px] font-semibold text-[color:var(--ws-text)]">“{line.idea}”</h3>
              <ol className="mt-4 flex flex-col">
                {line.steps.map((s, i) => (
                  <li key={s.id} className="relative flex gap-3 pb-5 last:pb-0">
                    {i < line.steps.length - 1 && <span aria-hidden className="absolute left-4 top-9 h-[calc(100%-2rem)] w-px bg-[color:var(--ws-line-strong)]" />}
                    <span className={cn('z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[14px] font-semibold',
                      s.state === 'done' ? 'border-[color:var(--ws-arc)] bg-[color:var(--ws-arc)] text-[color:var(--ws-void)]'
                        : s.state === 'stopped' ? 'border-[color:var(--ws-line-strong)] text-[color:var(--ws-muted)]'
                        : 'border-[color:var(--ws-line-strong)] text-[color:var(--ws-text)]')}>
                      {s.state === 'done' ? <Check className="h-4 w-4" aria-hidden /> : s.state === 'stopped' ? <X className="h-4 w-4" aria-hidden /> : i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium text-[color:var(--ws-text)]">
                        {s.label} <span className="text-[14px] font-normal text-[color:var(--ws-muted)]">· {STATE_SAYS[s.state] || s.state}</span>
                      </p>
                      {s.message && <p className="mt-1 text-[14px] text-[color:var(--ws-muted)]">{s.message}</p>}
                      {s.link && <Link href={s.link} className="mt-1 inline-block min-h-[44px] py-2 text-[14px] font-medium text-[color:var(--ws-arc)] underline underline-offset-2">{linkLabel(s)}</Link>}
                      <div className="mt-2">{stepButton(s)}</div>
                    </div>
                  </li>))}
              </ol>
              {line.steps.some((s) => s.state === 'done' && s.id !== 'design') && (
                <button type="button" className={quiet} disabled={!!busy} onClick={() => void undo()}>
                  <Undo2 className="h-4 w-4" aria-hidden /> Undo the last step
                </button>)}
              {line.status === 'done' && (
                <p className="mt-3 text-[15px] text-[color:var(--ws-text)]">
                  Everything made is above, each piece linked to its app. The launch is a draft until you post it yourself.
                </p>)}
            </section>
          )}

          {listState === 'error' && (
            <section aria-label="Earlier idea lines" className="rounded-md border border-[color:var(--ws-line-strong)] p-4">
              <p role="alert" className="text-[14px] text-[color:var(--ws-text)]">
                {listError}{lines.length > 0 ? ' Showing the last list that did load.' : ''}
              </p>
              <button type="button" className={cn(quiet, 'mt-2')} disabled={!!busy} onClick={() => void refreshList()}>
                <RotateCcw className="h-4 w-4" aria-hidden /> Try reading earlier lines again
              </button>
            </section>
          )}
          {listState === 'ok' && lines.length === 0 && !line && !plan && (
            <p className="text-[14px] text-[color:var(--ws-muted)]">No earlier lines yet — your first idea starts above.</p>
          )}
          {lines.length > 0 && (
            <section aria-label="Earlier idea lines">
              <h3 className="text-[16px] font-semibold text-[color:var(--ws-text)]">Carry on where you left off</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {lines.map((l) => (
                  <li key={l.id}>
                    <button type="button" className={cn(quiet, 'w-full justify-between')} disabled={!!busy}
                      onClick={() => { setLine(l); setPlan(null); setIdea(l.idea); }}>
                      <span className="truncate">“{l.idea}”</span>
                      <span className="shrink-0 text-[color:var(--ws-muted)]">{l.status === 'done' ? 'Done' : l.currentStep ? `At: ${l.steps.find((s) => s.id === l.currentStep)?.label}` : l.status.replace(/_/g, ' ')}</span>
                    </button>
                  </li>))}
              </ul>
            </section>
          )}
        </>)}
      </div>
    </div>
  );
}
