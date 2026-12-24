'use client';

/**
 * One piece of work, followed across the apps it passes through: every record
 * on it, where two of them stop agreeing, the one next step, the other apps it
 * can go to, and the way back.
 * It belongs to every app, so it lives in the bar above all of them (the slot
 * in app/lenses/layout.tsx) and what a step will do drops down from there.
 * Where that bar is covered or missing, `inline` draws it in place.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { ChevronDown, Copy, Plus, Share, TriangleAlert, Undo2 } from 'lucide-react';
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
  /** Draw it here instead of in the bar: as a slim strip in a dialog that covers the bar, or in full on Home. */
  inline?: 'strip' | 'full';
}

export const THREAD_SLOT = 'thread-slot';
const never = () => () => {};
const slotNow = () => document.getElementById(THREAD_SLOT);

export function ThreadLine({ on, within, min = 1, stamp, onChange, inline }: Props) {
  const found = useSyncExternalStore(never, slotNow, () => null), slot = inline ? null : found;
  const { data: thread, isError, refetch, settle } = useThread(on, stamp);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [fresh, setFresh] = useState<string[]>([]);
  const [looking, setLooking] = useState(false);
  const [sending, setSending] = useState(false);
  const bar = useRef<HTMLElement>(null), more = useRef<HTMLButtonElement>(null);
  const slim = !!slot || inline === 'strip', down = slim && (looking || sending || !!open || !!note);

  // In the bar, a press anywhere else puts the drop-down away.
  useEffect(() => {
    if (!down || !slot) return;
    const press = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node)) { setLooking(false); setSending(false); setOpen(null); setNote(null); } };
    document.addEventListener('pointerdown', press);
    return () => document.removeEventListener('pointerdown', press);
  }, [down, slot]);

  if (!on) return null;
  if (!thread) {
    if (min > 1 || slim) return null;
    return isError
      ? <section className={css.thread} aria-label="Thread"><p className={css.note} role="alert">This thread didn’t load. <button type="button" onClick={() => void refetch()}>Try again</button></p></section>
      : <section className={css.thread} aria-label="Thread" aria-busy="true"><div className={css.waiting} role="status" aria-label="Loading the thread"><i /><i /><i /></div></section>;
  }
  if (thread.nodes.length < min) return null;

  const after = (taken: { said: string; thread: Thread | null; stopped?: Taken['stopped'] }) => {
    const had = new Set(thread.nodes.map((n) => n.ref));
    setFresh(taken.thread?.nodes.filter((n) => !had.has(n.ref)).map((n) => n.ref) ?? []);
    setNote({ text: taken.stopped ? `${taken.said} It stopped at “${taken.stopped.label}”. ${taken.stopped.message}` : taken.said, bad: !!taken.stopped });
    setOpen(null); setSending(false);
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
  const take = (step: ThreadStep, input: Record<string, unknown>) => change(() => threadAct<Taken>('confirm', { ref: step.on, step: step.id, input, view: on }));
  const mute = (step: ThreadStep) => change(async () => ({ said: 'It won’t be suggested here again.', ...(await threadAct<{ thread: Thread }>('mute', { ref: step.on, step: step.id, view: on })) }));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText((await threadAct<{ text: string }>('card', { ref: on })).text);
      setNote({ text: 'Copied. Paste it anywhere.' }); setSending(false);
    } catch { setNote({ text: 'It couldn’t be copied. Your browser may be blocking it.', bad: true }); }
  };

  const settles = new Set(thread.disagree.flatMap((d) => d.fixes));
  const steps = thread.steps.filter((s) => settles.has(s.id) || s.across || s.app !== within);
  const next = steps.find((s) => s.id === thread.next && !settles.has(s.id));
  const rest = steps.filter((s) => s !== next && !s.send && !settles.has(s.id));
  const sheet = steps.find((s) => s.id === open);
  const pick = (id: string) => { setNote(null); setOpen(open === id ? null : id); };
  const away = () => { setLooking(false); setSending(false); setOpen(null); setNote(null); more.current?.focus(); };
  const warnings = [...new Set(thread.nodes.map((n) => n.warning).filter(Boolean))];
  const hues = [...thread.nodes.map((n) => hueOf(n.app)), ...(next ? [hueOf(next.app)] : [])];

  const line = (kind: string, size = 40) => (
    <ol className={kind}>
      {thread.nodes.map((n, i) => {
        const off = thread.disagree.some((d) => d.between.at(-1) === n.ref), here = n.ref === thread.here;
        const body = (
          <>
            <span className={css.mark}><AppMark app={n.app} size={size} />{off && <TriangleAlert className={css.alert} aria-label="Out of step" />}</span>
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
  );
  const places = (
    <div role="group" aria-label="Send to" className={css.places}>
      {thread.send.map((d) => {
        const body = <><AppMark app={d.app} size={32} /><span><b>{d.name}</b><small>{d.open ? 'Already there. Open it' : d.as}</small></span></>, hue = { '--h': hueOf(d.app) } as React.CSSProperties;
        return d.open
          ? <Link key={d.app} href={d.open.href} prefetch={false} style={hue}>{body}</Link>
          : <button key={d.app} type="button" style={hue} disabled={busy} onClick={() => pick(d.step!)}>{body}</button>;
      })}
      <button type="button" className={css.copy} onClick={() => void copy()}><i><Copy aria-hidden /></i><span><b>Copy a summary</b><small>to paste anywhere</small></span></button>
    </div>
  );
  const send = thread.send.length > 0 && (
    <button type="button" className={slim ? css.send : css.small} aria-expanded={sending} onClick={() => { setNote(null); setOpen(null); setLooking(false); setSending(!sending); }}><Share aria-hidden /><span>Send to…</span></button>
  );
  const picked = sheet && <StepSheet key={sheet.id} step={sheet} busy={busy} take={take} close={() => setOpen(null)} mute={sheet === next ? () => void mute(sheet) : undefined} />;
  const said = note && <p className={css.note} data-bad={note.bad} role={note.bad ? 'alert' : 'status'}>{note.text}</p>;
  const below = (
    <>
      {thread.disagree.map((d) => (
        <div key={d.between.join()} className={css.off}>
          <p><TriangleAlert aria-hidden />{d.says}</p>
          {d.fixes.map((id) => steps.find((s) => s.id === id)).map((s) => s && <button key={s.id} type="button" className={css.small} aria-expanded={open === s.id} disabled={busy} onClick={() => pick(s.id)}>{s.label}</button>)}
        </div>
      ))}
      {warnings.map((w) => <p key={w} className={css.warn}><TriangleAlert aria-hidden />{w}</p>)}

      {picked}
      {sending && !sheet && places}
      {said}

      {(rest.length > 0 || thread.undo || thread.others.length > 0 || thread.hidden > 0 || (!slim && send)) && !sheet && (
        <div className={css.foot}>
          {!slim && send}
          {rest.map((s) => <button key={s.id} type="button" className={css.small} disabled={busy} onClick={() => pick(s.id)}>{s.label}</button>)}
          {thread.others.map((o) => <Link key={o.ref} href={o.href} prefetch={false}>Also quoted{o.who ? ` for ${o.who}` : ''}</Link>)}
          {thread.hidden > 0 && <small>{thread.hidden} older not shown</small>}
          {thread.undo && (
            <button type="button" className={css.undo} disabled={busy} onClick={() => void change(() => threadAct<Taken>('undo', { id: thread.undo!.id, view: on }))}>
              <Undo2 aria-hidden />Undo “{thread.undo.label}”{thread.undo.by === 'agent' ? ', done by your agent' : ''}
            </button>
          )}
        </div>
      )}
    </>
  );
  const label = `Thread: ${thread.title}`;

  if (!slim) return <section className={css.thread} aria-label={label} data-testid="thread-line">{line(css.line)}{below}</section>;

  const off = thread.disagree.length > 0 || warnings.length > 0;
  if (thread.nodes.length < 2 && !next && !rest.length && !thread.undo && !off && !send) return null;
  const strip = (
    <section ref={bar} className={slot ? css.bar : `${css.bar} ${css.strip}`} aria-label={label} data-testid="thread-line"
      onKeyDown={(e) => { if (down && e.key === 'Escape') { e.stopPropagation(); away(); } }}>
      <div className={css.rail}>
        {line(css.stops, 26)}
        <button type="button" className={css.whole} aria-expanded={down} onClick={() => (down ? away() : setLooking(true))} aria-label={`${label}. ${next ? `Next: ${next.label}` : thread.nodes.at(-1)!.status}`} />
      </div>
      {send}
      <button ref={more} type="button" className={css.more} data-off={off} aria-expanded={down && !sending} onClick={() => (down && !sending ? away() : (setSending(false), setOpen(null), setLooking(true)))}>
        {off ? <><TriangleAlert aria-hidden /><span>{thread.disagree.length ? 'Out of step' : 'Not checked'}</span></> : <span className={css.hush}>More on this work</span>}
        <ChevronDown aria-hidden />
      </button>
      {down && <div className={`${css.thread} ${css.drop}`}>{sending ? <>{picked || places}{said}</> : <>{line(css.line)}{below}</>}</div>}
    </section>
  );
  return slot ? createPortal(strip, slot) : strip;
}
