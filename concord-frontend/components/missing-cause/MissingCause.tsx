'use client';

/**
 * "You're missing something." Give it a table, say what you measured and what
 * you think explains it, and it tells you whether that's enough, and which of
 * your other columns you left out. Every number and dot is the server's answer
 * about the table on screen (`rnd.missing_cause`), and it never claims a cause.
 *
 * It belongs to no app: Lab and Analytics both show it in their own colours.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Check, Copy, Loader2, Plus, Table2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { numberColumns, readTable } from '@/lib/table-text';
import { SAMPLE_PICK, sampleTable } from './sample';
import css from './missing.module.css';

interface Candidate { column: string; gain: number; withIt: number; leftover: number[] }
export interface MissingAnswer {
  verdict: 'found' | 'missing' | 'explained' | 'shape' | 'scatter';
  measured: string; causes: string[]; explained: number; ordered: boolean; bent: string | null;
  candidates: Candidate[]; checked: string[]; notChecked: string[]; rows: number; skipped: number; typicalMiss: number; leftover: { row: number; value: number }[];
}
export interface MissingFile { id: string; name: string; columns: string[]; rows: Record<string, unknown>[] }

const list = (names: string[]) => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
/** Never "100%" for something that isn't. */
const pct = (share: number) => `${Math.min(share >= 0.9995 ? 100 : 99, Math.round(share * 100))}%`;
const MOST = 4;

/** The answer in words. `more` is what to do about it. */
export function sayMissing(a: MissingAnswer): { title: string; text: string; more: string } {
  const known = list(a.causes), one = a.causes.length === 1, much = `${known} ${one ? 'explains' : 'explain'} ${pct(a.explained)} of the change in ${a.measured}.`;
  const top = a.candidates[0];
  if (a.verdict === 'found') return { title: `You’re missing ${top.column}.`, text: `${much} With ${top.column} too, it’s ${pct(top.withIt)}.`, more: `They move together in this table. To know if ${top.column} is the cause, change it on purpose, keep the rest the same, and measure again.` };
  if (a.verdict === 'missing') return { title: 'You’re missing something, and it isn’t in this table.', text: `${much} What’s left rises and falls together down the rows, which chance rarely does.`, more: 'Think of what changed while you were measuring: the time of day, the weather, a new batch, a tool wearing down. Write it down as a column and check again.' };
  if (a.verdict === 'explained') return { title: 'Nothing looks to be missing.', text: much, more: `The rest is ${a.ordered ? 'scatter that follows no other column and no pattern down the rows' : 'scatter that follows no other column'}.` };
  if (a.verdict === 'shape') return { title: 'It’s too soon to say.', text: `${much} What’s left still follows ${a.bent}, so its curve hasn’t been caught yet.`, more: `More rows across the range of ${a.bent} would show its shape. Then this can tell whether anything else is at work.` };
  return { title: 'What’s left looks like chance.', text: much, more: a.ordered ? 'No other column explains the rest, and it follows no pattern down the rows. Steadier measuring would shrink it.' : 'No other column explains the rest. If your rows are in the order you measured them, tick that box and check again: it can then look for something that isn’t in the table.' };
}

const NARROW = '(max-width: 620px)';
const isNarrow = () => window.matchMedia?.(NARROW)?.matches ?? false;
const onResize = (tell: () => void) => { const m = window.matchMedia?.(NARROW); m?.addEventListener?.('change', tell); return () => m?.removeEventListener?.('change', tell); };

/** How far each row was from what the columns say it should be. Adding the missing column moves the same dots. */
function Leftover({ answer, withIt }: { answer: MissingAnswer; withIt: Candidate | null }) {
  const W = useSyncExternalStore(onResize, isNarrow, () => false) ? 340 : 720, H = 250, L = 46, top = 14, bottom = 34;
  const most = Math.max(...answer.leftover.map((d) => Math.abs(d.value)), 1e-12), n = answer.leftover.length;
  const x = (i: number) => L + 10 + (i / Math.max(1, n - 1)) * (W - L - 24), y = (v: number) => top + (1 - v / most) * (H - top - bottom) / 2;
  const tick = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : Number(v.toPrecision(2)).toString());
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={css.plot} role="img" aria-label={`How far off each of ${n} rows is${withIt ? `, with ${withIt.column} added` : ''}`}>
      {[most, 0, -most].map((v) => <g key={v}><line x1={L} x2={W - 6} y1={y(v)} y2={y(v)} data-zero={v === 0} /><text x={L - 8} y={y(v) + 4} textAnchor="end">{v > 0 ? '+' : ''}{tick(v)}</text></g>)}
      {answer.leftover.map((d, i) => {
        const v = withIt ? withIt.leftover[i] : d.value;
        return <g key={d.row} className={css.dot} style={{ transform: `translateY(${y(Math.max(-most, Math.min(most, v)))}px)`, transitionDelay: `${(i / n) * 260}ms` } as CSSProperties}><circle cx={x(i)} r={n > 200 ? 2.5 : W < 400 ? 3.5 : 4.5} /></g>;
      })}
      <text x={(L + W) / 2} y={H - 8} textAnchor="middle">{answer.ordered ? 'your rows, in the order measured' : 'your rows'}</text>
    </svg>
  );
}

export function MissingCause({ look = 'dark', files = [], keep }: {
  look?: 'dark' | 'light';
  /** Tables the app already has. */
  files?: MissingFile[];
  /** A way to keep the answer in the app it is shown in. */
  keep?: (title: string, body: string) => ReactNode;
}) {
  const [text, setText] = useState(''), [fileId, setFileId] = useState('');
  const [result, setResult] = useState(''), [causes, setCauses] = useState<string[]>([]), [ordered, setOrdered] = useState(true);
  const [answer, setAnswer] = useState<MissingAnswer | null>(null), [added, setAdded] = useState(false);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [copied, setCopied] = useState(false), [sample, setSample] = useState(false);
  const turn = useRef(0), box = useRef<HTMLElement>(null);

  const file = files.find((f) => f.id === fileId);
  const table = useMemo(() => (file ? { columns: file.columns.filter((c) => !c.startsWith('_')), rows: file.rows } : readTable(text)), [file, text]);
  const numbers = useMemo(() => numberColumns(table.rows, table.columns), [table]);
  const measured = numbers.includes(result) ? result : '', picked = causes.filter((c) => numbers.includes(c) && c !== measured);

  /** A new table or a new pick makes the old answer about something else. */
  const clear = () => { turn.current++; setAnswer(null); setAdded(false); setProblem(''); setCopied(false); setBusy(false); };
  const put = (next: string, isSample = false) => { clear(); setFileId(''); setText(next); setSample(isSample); if (isSample) { setResult(SAMPLE_PICK.result); setCauses(SAMPLE_PICK.causes); } };
  const pickFile = (id: string) => { clear(); setFileId(id); setSample(false); if (!id) setText(''); };
  const toggle = (c: string) => { clear(); setCauses(picked.includes(c) ? picked.filter((p) => p !== c) : [...picked, c]); };

  const check = async () => {
    const mine = ++turn.current;
    setBusy(true); setProblem(''); setAnswer(null); setAdded(false); setCopied(false);
    try {
      const { data } = await lensRun({ domain: 'rnd', action: 'missing_cause', input: { rows: table.rows, result: measured, causes: picked, ordered }, inlineError: true });
      if (mine !== turn.current) return;
      const got = (data?.result ?? data) as MissingAnswer | undefined;
      if (data?.ok && got?.verdict) setAnswer(got); else setProblem((data as { message?: string } | undefined)?.message || 'It couldn’t be checked. Try again.');
    } catch { if (mine === turn.current) setProblem('Concord could not be reached. Check your connection and try again.'); }
    if (mine === turn.current) setBusy(false);
  };
  useEffect(() => { if (answer) box.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, [answer]);

  const said = answer && sayMissing(answer), top = answer?.candidates[0] ?? null, others = answer?.candidates.slice(1) ?? [];
  const words = answer && said ? [said.title, said.text, said.more, '', `Checked ${answer.rows} rows${answer.skipped ? `, ${answer.skipped} skipped for blanks` : ''}. Measured: ${answer.measured}. Picked: ${list(answer.causes)}.${answer.checked.length ? ` Also looked at: ${list(answer.checked)}.` : ''}`, ...(sample ? ['This was the made-up sample table.'] : [])].join('\n') : '';
  const copy = async () => { try { await navigator.clipboard.writeText(words); setCopied(true); } catch { setProblem('It couldn’t be copied. Your browser may be blocking it.'); } };
  const fits = answer ? (added && top ? top.withIt : answer.explained) : 0;

  return (
    <div className={css.wrap} data-look={look} data-testid="missing-cause">
      <form className={css.card} aria-label="Your table" onSubmit={(e) => { e.preventDefault(); if (measured && picked.length && !busy) void check(); }}>
        <h2>What’s missing?</h2>
        <p>Say what you measured and what you think explains it. This looks for what you left out.</p>
        {files.length > 0 && (
          <label>Your files<select value={fileId} onChange={(e) => pickFile(e.target.value)}><option value="">Paste a table instead</option>{files.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        )}
        {!file && (
          <>
            <label>Paste a table, column names first
              <textarea rows={text ? 4 : 6} value={text} onChange={(e) => put(e.target.value)} spellCheck={false} placeholder={'hours,humidity,strength\n6,48,33.1\n12,61,34.8'}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const f = e.dataTransfer.files[0]; if (f) { e.preventDefault(); void f.text().then((t) => put(t)); } }} />
            </label>
            <div className={css.row}>
              <label className={css.pick}><Table2 aria-hidden />Open a CSV<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then((t) => put(t)); }} /></label>
              <button type="button" onClick={() => put(sampleTable(), true)}>Try a sample</button>
            </div>
          </>
        )}
        {sample && <p className={css.sample}>Sample: a made-up table of 48 glued joints.</p>}
        {table.rows.length > 0 && (numbers.length < 2 ? <p role="alert">This needs at least two columns of numbers that change. {table.columns.length ? `It read ${table.columns.length === 1 ? 'one column' : `${table.columns.length} columns`} and ${table.rows.length} rows.` : ''}</p> : (
          <>
            <label>What did you measure?<select value={measured} onChange={(e) => { clear(); setResult(e.target.value); }}><option value="" disabled>Pick a column</option>{numbers.map((n) => <option key={n}>{n}</option>)}</select></label>
            {measured && (
              <fieldset><legend>What do you think explains it?</legend>
                <div className={css.chips}>{numbers.filter((n) => n !== measured).map((n) => <button key={n} type="button" aria-pressed={picked.includes(n)} disabled={!picked.includes(n) && picked.length >= MOST} onClick={() => toggle(n)}>{picked.includes(n) && <Check aria-hidden />}{n}</button>)}</div>
              </fieldset>
            )}
            <label className={css.tick}><input type="checkbox" checked={ordered} onChange={(e) => { clear(); setOrdered(e.target.checked); }} />The rows are in the order I measured them</label>
            <button type="submit" className={css.go} disabled={busy || !measured || !picked.length}>{busy && <Loader2 className={css.spin} aria-hidden />}{busy ? `Checking ${table.rows.length} rows` : 'Find what’s missing'}</button>
          </>
        ))}
        {problem && <p role="alert" className={css.bad}>{problem}</p>}
      </form>

      <section ref={box} className={css.card} aria-label="Answer" aria-busy={busy} data-verdict={answer?.verdict}>
        {!answer || !said ? (
          <div className={css.empty}>
            <svg viewBox="0 0 320 120" aria-hidden><path d="M8 60H312" /><path d="M8 84C40 20 70 20 104 60S170 104 204 60s70-44 108-14" /></svg>
            <p>{busy ? 'Working out what your columns explain, then testing the others against chance.' : 'Your answer goes here: how much is explained, and what isn’t.'}</p>
          </div>
        ) : (
          <>
            <div aria-live="polite"><h2 className={css.verdict}>{said.title}</h2><p className={css.text}>{said.text}</p></div>
            <div className={css.gauge} role="img" aria-label={`${pct(fits)} explained`}><i style={{ width: `${Math.max(1, fits * 100)}%` }} /><b>{pct(fits)}</b><span>explained{added && top ? ` with ${top.column}` : ''}</span></div>
            <h3>How far off each row is</h3>
            <Leftover answer={answer} withIt={added ? top : null} />
            {top && <button type="button" className={css.add} aria-pressed={added} onClick={() => setAdded(!added)}>{added ? <>Take {top.column} out again</> : <><Plus aria-hidden />Add {top.column} and watch</>}</button>}
            <p>{said.more}</p>
            {others.length > 0 && <p>{list(others.map((c) => c.column))} would also explain some of it.</p>}
            <p className={css.fine}>{answer.rows} rows checked{answer.skipped > 0 ? `, ${answer.skipped} skipped because of blanks` : ''}. Every score is on rows it hadn’t seen.{answer.notChecked.length ? ` Not checked: ${list(answer.notChecked)}, which aren’t numbers in every row or never change.` : ''}</p>
            <div className={css.row}>
              {keep?.(said.title, words)}
              <button type="button" onClick={() => void copy()}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? 'Copied' : 'Copy the answer'}</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
