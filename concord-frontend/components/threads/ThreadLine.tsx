'use client';

/**
 * One piece of work, followed across the apps it passes through: every record
 * on it, where two of them stop agreeing, the one next step, and the way back.
 * It looks the same in every app, because it belongs to all of them.
 */

import { useState } from 'react';
import Link from 'next/link';
import { Plus, TriangleAlert, Undo2 } from 'lucide-react';
import { threadAct, useThread, type Taken, type Thread, type ThreadStep } from '@/lib/threads';
import { AppMark, hueOf } from './AppMark';
import { StepSheet } from './StepSheet';
import css from './threads.module.css';

interface Props {
  /** Any record on the thread, such as "trades.job:job_1". */
  on: string | null;
  /** The app on screen. Steps it already has its own button for are left to it. */
  within?: string;
  /** Show nothing until this many records are joined. */
  min?: number;
  /** Changes when the app on screen has changed the record itself. */
  stamp?: string;
  /** Called after a step or an undo, so the app can read its records again. */
  onChange?: () => void;
}

export function ThreadLine({ on, within, min = 1, stamp, onChange }: Props) {
  const { data: thread, isError, refetch, settle } = useThread(on, stamp);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [fresh, setFresh] = useState<string[]>([]);

  if (!on) return null;
  if (!thread) {
    if (min > 1) return null;
    return isError
      ? <section className={css.thread} aria-label="Thread"><p className={css.note} role="alert">This job’s thread didn’t load. <button type="button" onClick={() => void refetch()}>Try again</button></p></section>
      : <section className={css.thread} aria-label="Thread" aria-busy="true"><div className={css.waiting} role="status" aria-label="Loading the thread"><i /><i /><i /></div></section>;
  }
  if (thread.nodes.length < min) return null;

  const after = (taken: { said: string; thread: Thread | null; stopped?: Taken['stopped'] }) => {
    const had = new Set(thread.nodes.map((n) => n.ref));
    setFresh(taken.thread?.nodes.filter((n) => !had.has(n.ref)).map((n) => n.ref) ?? []);
    setNote({ text: taken.stopped ? `${taken.said} It stopped at “${taken.stopped.label}”. ${taken.stopped.message}` : taken.said, bad: !!taken.stopped });
    setOpen(null);
    settle(taken.thread);
    onChange?.();
  };
  const change = async (work: () => Promise<Parameters<typeof after>[0]>) => {
    setBusy(true); setNote(null);
    try { after(await work()); } catch (e) {
      setNote({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true });
      void refetch();
    }
    setBusy(false);
  };
  const take = (step: ThreadStep, input: Record<string, unknown>) => change(() => threadAct<Taken>('confirm', { ref: step.on, step: step.id, input }));
  const mute = (step: ThreadStep) => change(async () => ({ said: 'It won’t be suggested here again.', ...(await threadAct<{ thread: Thread }>('mute', { ref: step.on, step: step.id })) }));

  const settles = new Set(thread.disagree.flatMap((d) => d.fixes));
  const steps = thread.steps.filter((s) => settles.has(s.id) || s.across || s.app !== within);
  const next = steps.find((s) => s.id === thread.next && !settles.has(s.id));
  const rest = steps.filter((s) => s !== next && !settles.has(s.id));
  const sheet = steps.find((s) => s.id === open);
  const pick = (id: string) => { setNote(null); setOpen(open === id ? null : id); };
  const warnings = [...new Set(thread.nodes.map((n) => n.warning).filter(Boolean))];
  const hues = [...thread.nodes.map((n) => hueOf(n.app)), ...(next ? [hueOf(next.app)] : [])];

  return (
    <section className={css.thread} aria-label={`Thread: ${thread.title}`} data-testid="thread-line">
      <ol className={css.line}>
        {thread.nodes.map((n, i) => {
          const off = thread.disagree.some((d) => d.between.at(-1) === n.ref), here = n.ref === on;
          const body = (
            <>
              <span className={css.mark}><AppMark app={n.app} />{off && <TriangleAlert className={css.alert} aria-label="Out of step" />}</span>
              <span className={css.says}><b>{n.name}</b><small>{n.status}</small></span>
            </>
          );
          return (
            <li key={n.ref} data-state={n.state} data-off={off} data-fresh={fresh.includes(n.ref)} data-ghost-next={!!next && i === thread.nodes.length - 1}
              style={{ '--h': hues[i], '--n': hues[i + 1] ?? hues[i] } as React.CSSProperties}>
              {here ? <span className={css.node} aria-current="true">{body}</span> : <Link className={css.node} href={n.href} prefetch={false} title={n.title}>{body}</Link>}
            </li>
          );
        })}
        {next && (
          <li key="next" className={css.ghost} style={{ '--h': hueOf(next.app) } as React.CSSProperties}>
            <button type="button" className={css.node} aria-expanded={open === next.id} onClick={() => pick(next.id)} disabled={busy}>
              <span className={css.mark}><i><Plus aria-hidden /></i></span>
              <span className={css.says}><b>{next.label}</b>{next.why && <small>{next.why}</small>}</span>
            </button>
          </li>
        )}
      </ol>

      {thread.disagree.map((d) => (
        <div key={d.id} className={css.off}>
          <p><TriangleAlert aria-hidden />{d.says}</p>
          {d.fixes.map((id) => steps.find((s) => s.id === id)).map((s) => s && <button key={s.id} type="button" className={css.small} aria-expanded={open === s.id} disabled={busy} onClick={() => pick(s.id)}>{s.label}</button>)}
        </div>
      ))}
      {warnings.map((w) => <p key={w} className={css.warn}><TriangleAlert aria-hidden />{w}</p>)}

      {sheet && <StepSheet key={sheet.id} step={sheet} busy={busy} take={take} close={() => setOpen(null)} mute={sheet === next ? () => void mute(sheet) : undefined} />}
      {note && <p className={css.note} data-bad={note.bad} role={note.bad ? 'alert' : 'status'}>{note.text}</p>}

      {(rest.length > 0 || thread.undo || thread.others.length > 0) && !sheet && (
        <div className={css.foot}>
          {rest.map((s) => <button key={s.id} type="button" className={css.small} disabled={busy} onClick={() => pick(s.id)}>{s.label}</button>)}
          {thread.others.map((o) => <Link key={o.ref} href={o.href} prefetch={false}>Also quoted{o.who ? ` for ${o.who}` : ''}</Link>)}
          {thread.undo && (
            <button type="button" className={css.undo} disabled={busy} onClick={() => void change(() => threadAct<Taken>('undo', { id: thread.undo!.id }))}>
              <Undo2 aria-hidden />Undo “{thread.undo.label}”{thread.undo.by === 'agent' ? ', done by your agent' : ''}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
