'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { day, money, type Envelope as Env, type Tx } from './data';
import type { Act } from './useDesk';
import s from './desk.module.css';

/** Sends a form's words to one action; clears the form when the server says yes. */
export const send = (act: Act, fn: (v: Record<string, string>) => Promise<string>, done?: () => void) => async (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = e.currentTarget, v = Object.fromEntries(new FormData(f)) as Record<string, string>;
  if (await act(() => fn(v))) { if (done) done(); else f.reset(); }
};

/** A button that asks once more before it removes something. */
export function Sure({ children, ask: question, onYes, busy }: { children: ReactNode; ask: string; onYes: () => void; busy?: boolean }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={s.link} onClick={() => setSure(true)}>{children}</button>;
  return <span className={s.sure}><button type="button" className={s.danger} disabled={busy} onClick={() => { setSure(false); onYes(); }}>{question}</button><button type="button" className={s.link} onClick={() => setSure(false)}>Keep it</button></span>;
}

export function Pane({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <><div className={s.head}><h2>{title}</h2><button type="button" className={s.close} aria-label={`Close ${title}`} onClick={close}>×</button></div>{children}</>;
}

export function Meter({ part, whole, label, over }: { part: number; whole: number; label: string; over?: boolean }) {
  const w = whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0;
  return <span className={s.meter} role="img" aria-label={label} data-over={over || undefined}><i style={{ width: `${w}%` }} /></span>;
}

const PAPERS = ['cream', 'manila', 'kraft'];
const paper = (name: string) => PAPERS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % PAPERS.length];

/** An open envelope. The slips are this month's receipts; the newest one shows its words. */
export function Envelope({ e, newest, open, fresh, onOpen }: { e: Env; newest?: Tx; open?: boolean; fresh?: boolean; onOpen: () => void }) {
  const room = e.planned + e.carriedIn, over = e.remaining < 0;
  return (
    <button type="button" className={s.envelope} data-paper={paper(e.category)} data-over={over || undefined} data-fresh={fresh || undefined} aria-pressed={open} onClick={onOpen}
      aria-label={`${e.category}: planned ${money(e.planned)}${e.carriedIn ? `, brought over ${money(e.carriedIn)}` : ''}, spent ${money(e.spentThisMonth)}, ${e.noPlan ? 'before this envelope existed' : over ? `${money(-e.remaining)} over` : `${money(e.remaining)} remaining`}`}>
      <span className={s.flap} />
      <span className={s.slips} data-n={Math.min(4, e.receiptCount)}>
        {Array.from({ length: Math.min(4, e.receiptCount) }, (_, i) => <i key={i} />)}
        {newest && <em><span>{newest.description}</span><span>{money(-newest.amount)}</span></em>}
      </span>
      <span className={s.pocket}>
        <b>{e.category}</b>
        <strong>{money(Math.abs(e.noPlan ? e.spentThisMonth : e.remaining))} <small>{e.noPlan ? 'spent' : over ? 'over' : 'left'}</small></strong>
        {!e.noPlan && <Meter part={e.spentThisMonth} whole={room} over={over} label="" />}
        <span className={s.pocketFoot}>{e.noPlan ? <span>No plan yet that month</span> : <><span>{money(e.spentThisMonth)} spent</span><span>of {money(room)}</span></>}</span>
      </span>
    </button>
  );
}

export interface Point { date: string; value: number; note?: string }
/** A line of balances over days, with the day under the pointer read out above it. */
export function Line({ points, label, dots, height = 150, unit = '$', limit, until }: { points: Point[]; label: string; dots?: boolean; limit?: number; until?: string; height?: number; unit?: string }) {
  const say = (n: number, cents = true) => (unit ? money(n, cents) : String(n));
  const [at, setAt] = useState<number | null>(null);
  const W = 600, H = height, values = points.map((p) => p.value), t0 = Date.parse(points[0].date), end = until ?? points[points.length - 1].date, span = Math.max(1, Date.parse(end) - t0);
  let lo = Math.min(...values), hi = Math.max(...values, limit ?? -Infinity);
  if (lo > 0 && lo < hi * 0.4) lo = 0;
  if (hi === lo) { hi += Math.abs(hi) * 0.1 || 1; lo -= Math.abs(lo) * 0.1 || 1; }
  const x = (p: Point) => (points.length === 1 ? W / 2 : ((Date.parse(p.date) - t0) / span) * W), y = (v: number) => 10 + (1 - (v - lo) / (hi - lo)) * (H - 20);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p.value).toFixed(1)}`).join(''), p = at === null ? null : points[at];
  const near = (cx: number, box: DOMRect) => { const want = ((cx - box.left) / box.width) * W; let best = 0; points.forEach((q, i) => { if (Math.abs(x(q) - want) < Math.abs(x(points[best]) - want)) best = i; }); setAt(best); };
  return (
    <figure className={s.line}>
      <figcaption>{p ? <><b>{day(p.date)}</b> {say(p.value)}{p.note && <span> {p.note}</span>}</> : label}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height }} role="img" aria-label={label} onPointerMove={(e) => near(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setAt(null)}>
        <path d={`${path}L${x(points[points.length - 1])} ${H}L0 ${H}Z`} data-fill />
        {lo < 0 && hi > 0 && <line x1={0} x2={W} y1={y(0)} y2={y(0)} data-zero />}
        {limit !== undefined && <line x1={0} x2={W} y1={y(limit)} y2={y(limit)} data-limit />}
        <path d={path} data-stroke />
        {dots && points.map((q) => q.note && <path key={q.date} d={`M${x(q)} ${y(q.value)}h0`} data-dot />)}
        {(p || points.length === 1) && <line x1={x(p ?? points[0])} x2={x(p ?? points[0])} y1={0} y2={H} data-at />}
      </svg>
      <div className={s.axis}><span>{day(points[0].date)}</span><span>{say(Math.min(...values), false)} to {say(Math.max(...values), false)}</span><span>{day(end)}</span></div>
    </figure>
  );
}
