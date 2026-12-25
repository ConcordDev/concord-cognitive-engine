'use client';

/** The pieces every room of the Platform shares. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import { LB, inUnit, today, type Board, type Exercise, type Line, type Room, type Settings } from './say';
import css from './platform.module.css';

export * from './say';
export type Saved = Record<string, unknown> & { note?: string; record?: { text: string } | null; records?: { text: string }[] };
/** Saves something, reads the board again, then says what happened. Null means it did not save. */
export type Act = (action: string, input?: Record<string, unknown>, said?: string) => Promise<Saved | null>;
/** Reads one thing without changing anything. */
export type Look = <T>(action: string, input?: Record<string, unknown>) => Promise<T>;
export interface RoomProps { b: Board; act: Act; look: Look; busy: boolean; go: (r: Room, open?: string | null) => void; open: string | null; sample: boolean; older: (what: 'sessions' | 'activities', n: number) => void; say: (text: string, bad?: boolean) => void }

const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };
/** `unsent` means nothing answered, so it's worth sending again. Anything else is an answer. */
export class Refused extends Error { constructor(message: string, readonly unsent: boolean) { super(message); } }
export async function run<T = Saved>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun({ domain: 'fitness', action, input: { today: today(), tz: zone(), ...input }, inlineError: true });
  const d = r.data as { ok?: boolean; error?: string; message?: string; result?: T; status?: number } | undefined;
  if (!d?.ok) { const s = d?.status, unsent = s === 0 || s === 401 || s === 408 || s === 429 || (!!s && s >= 500) || (!s && /network|timeout|fetch|offline/i.test(d?.error || '')); throw new Refused(unsent ? 'No answer from Concord. Try again in a moment.' : d?.message || d?.error || 'That did not save. Try again.', unsent); }
  return d.result as T;
}
export function download(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** The exercise list, fetched once and kept while the page is open, so it's there when the signal isn't. */
let list: Promise<Exercise[]> | null = null;
export function useExercises() {
  const [all, setAll] = useState<Exercise[]>([]); useEffect(() => { let on = true; (list ||= run<{ exercises: Exercise[] }>('floor-exercises').then((r) => r.exercises)).then((x) => { if (on) setAll(x); }, () => { list = null; }); return () => { on = false; }; }, []); return all;
}

export function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`${css.card} ${className || ''}`} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
}
export function Slate({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return <section className={css.slate} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
}
export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) { return <label className={css.field} data-wide={wide || undefined}><span>{label}</span>{children}</label>; }
/** A form that clears itself once the server has saved it, and keeps what was typed when it has not. */
export function Slip({ onSave, children, label, keep }: { onSave: (f: FormData) => Promise<unknown>; children: ReactNode; label: string; keep?: boolean }) {
  const submit = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = e.currentTarget; if (await onSave(new FormData(form)) && !keep) form.reset(); };
  return <form className={css.slip} aria-label={label} onSubmit={submit}>{children}</form>;
}
/** Kept folded until it is wanted, so a room opens on its work and not on its forms. */
export function Fold({ title, children, start = false }: { title: string; children: ReactNode | ((close: () => void) => ReactNode); start?: boolean }) {
  const [open, setOpen] = useState(start), at = useRef<HTMLDivElement>(null);
  useEffect(() => { if (start) at.current?.scrollIntoView?.({ block: 'center' }); }, [start]);
  return <div ref={at} className={css.fold}><button type="button" className={css.quiet} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : title}</button>{open && (typeof children === 'function' ? children(() => setOpen(false)) : children)}</div>;
}
/** Removing asks once more, in place. */
export function Remove({ what, onYes, busy, label = 'Delete' }: { what: string; onYes: () => void; busy: boolean; label?: string }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.row}><button type="button" className={css.stop} disabled={busy} aria-label={`Yes, ${label.toLowerCase()} ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, {label.toLowerCase()}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button></span>;
}
export function Copy({ text, label = 'Copy the link', className = css.quiet }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className={className} onClick={() => { void navigator.clipboard?.writeText(text).then(() => setDone(true), () => setDone(false)); }}>{done ? 'Copied' : label}</button>;
}
export const whole = (path: string) => `${typeof window === 'undefined' ? '' : window.location.origin}${path}`;
/** A number with a step either side of it, big enough for chalky hands. */
export function Stepper({ label, value, onChange, step, unit, max, decimals }: { label: string; value: string; onChange: (v: string) => void; step: number; unit?: string; max: number; decimals?: boolean }) {
  const n = Number(value.replace(',', '.')) || 0, move = (by: number) => onChange(String(Math.min(max, Math.max(0, Math.round((n + by) * 100) / 100))));
  return (
    <div className={css.stepper}><span aria-hidden="true">{label}</span>
      <button type="button" aria-label={`${label}: ${step} less`} onClick={() => move(-step)}>−</button>
      <label><span className="sr-only">{label}</span><input name="amount" value={value} inputMode={decimals ? 'decimal' : 'numeric'} autoComplete="off" onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value.replace(decimals ? /[^\d.,]/g : /\D/g, ''))} />{unit && <i>{unit}</i>}</label>
      <button type="button" aria-label={`${label}: ${step} more`} onClick={() => move(step)}>+</button>
    </div>
  );
}

/** The course of a run, drawn north up. */
export function Course({ line, label }: { line: Line | undefined; label?: string }) {
  if (!line || line.length < 2) return null; const d = line.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * 92 + 4).toFixed(1)} ${(y * 92 + 4).toFixed(1)}`).join('');
  return <svg className={css.course} viewBox="0 0 100 100" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}><path d={d} /><circle cx={line[0][0] * 92 + 4} cy={line[0][1] * 92 + 4} r="3" /></svg>;
}
/** A line over days, with the readings it was worked out from as dots. */
export function Trend({ dots, line, label, say, from, to }: { dots: { day: string; v: number }[]; line?: { day: string; v: number }[]; label: string; say: (v: number) => string; from: string; to: string }) {
  const [at, setAt] = useState<number | null>(null), t0 = Date.parse(from), t1 = Math.max(t0 + 86400000, Date.parse(to)), seen = dots.filter((d) => d.day >= from); if (!seen.length) return null;
  const vs = [...seen, ...(line || []).filter((d) => d.day >= from)].map((d) => d.v), lo = Math.min(...vs), hi = Math.max(...vs), pad = Math.max((hi - lo) * 0.15, hi * 0.004, 0.2), x = (d: string) => 4 + ((Date.parse(d) - t0) / (t1 - t0)) * 292, y = (v: number) => 92 - ((v - lo + pad) / (hi - lo + 2 * pad)) * 84;
  const path = (line || seen).filter((d) => d.day >= from).map((d, i) => `${i ? 'L' : 'M'}${x(d.day).toFixed(1)} ${y(d.v).toFixed(1)}`).join(''), on = at === null ? null : seen[at];
  const find = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * 300; let k = 0; seen.forEach((d, i) => { if (Math.abs(x(d.day) - px) < Math.abs(x(seen[k].day) - px)) k = i; }); setAt(k); };
  return (
    <figure className={css.trend}>
      <svg viewBox="0 0 300 100" preserveAspectRatio="none" role="img" aria-label={label} onPointerMove={find} onPointerDown={find} onPointerLeave={() => setAt(null)}>
        <path d={`${path}L${x((line || seen).at(-1)!.day)} 100L${x(seen[0].day)} 100Z`} data-fill="" /><path d={path} />{on && <line x1={x(on.day)} x2={x(on.day)} y1="0" y2="100" />}
      </svg>
      {seen.map((d, i) => <i key={`${d.day}${i}`} data-on={at === i || undefined} style={{ left: `${x(d.day) / 3}%`, top: `${y(d.v)}%` }} />)}
      <figcaption>{on ? <><b>{say(on.v)}</b> {dayShort(on.day)}</> : <><span>{dayShort(from)}</span><span>{say(lo)} to {say(hi)}</span><span>{dayShort(to)}</span></>}</figcaption>
    </figure>
  );
}
const dayShort = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** Twelve weeks side by side; the one in progress is outlined. */
export function Weeks({ rows, say, label }: { rows: { from: string; v: number }[]; say: (v: number) => string; label: string }) {
  const top = Math.max(...rows.map((r) => r.v), 1), [at, setAt] = useState<number | null>(null), on = rows[at ?? rows.length - 1];
  return (
    <figure className={css.weeks} aria-label={label}>
      <div>{rows.map((r, i) => <button key={r.from} type="button" aria-label={`Week of ${dayShort(r.from)}: ${say(r.v)}`} data-on={i === (at ?? rows.length - 1) || undefined} onPointerEnter={() => setAt(i)} onPointerLeave={() => setAt(null)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)}><i style={{ height: `${r.v ? Math.max(4, (r.v / top) * 100) : 0}%` }} /></button>)}</div>
      <figcaption><b>{say(on.v)}</b> {on === rows.at(-1) ? 'this week' : `week of ${dayShort(on.from)}`}</figcaption>
    </figure>
  );
}
/** A weight typed in the person's unit, as the server wants it. */
export const typed = (s: Settings, kg: number) => String(inUnit(kg, s.unit));
export const asKg = (s: Settings, v: string) => { const n = Number(v.replace(',', '.')) || 0; return s.unit === 'lb' ? n * LB : n; };
