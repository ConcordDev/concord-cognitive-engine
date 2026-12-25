'use client';

/** The pieces every room of the box office shares. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import { today, type Board, type Room } from './say';
import css from './box.module.css';

export type { Room, Kind, Theme, Layout, Reply, Place, Person, Look, Design, Page, Ticket, Guest, Table, Row, Vendor, Line, Brief, Board } from './say';
export { today, plusDays, day, clock, many, num, money, when, nowThere, dayThere, REPLIES } from './say';

export type Saved = Record<string, unknown> & { note?: string };
/** Saves something, reads the event again, then says what happened. Null means it did not save. */
export type Act = (action: string, input?: Record<string, unknown>, said?: string) => Promise<Saved | null>;
export interface RoomProps { b: Board; act: Act; busy: boolean; go: (r: Room, open?: string | null) => void; open: string | null; sample: boolean; say: (text: string, bad?: boolean) => void }

const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };

export async function run<T = Saved>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun({ domain: 'events', action, input: { today: today(), tz: zone(), ...input }, inlineError: true });
  const d = r.data as { ok?: boolean; error?: string; message?: string; result?: T } | undefined;
  if (!d?.ok) throw new Error(d?.message || d?.error || 'That did not save. Try again.');
  return d.result as T;
}
export function download(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`${css.card} ${className || ''}`} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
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
export function Remove({ what, onYes, busy, label = 'Remove' }: { what: string; onYes: () => void; busy: boolean; label?: string }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.row}><button type="button" className={css.stop} disabled={busy} aria-label={`Yes, ${label.toLowerCase()} ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, {label.toLowerCase()}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button></span>;
}
/** Copies a link and says so. */
export function Copy({ text, label = 'Copy the link', className = css.quiet }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className={className} onClick={() => { void navigator.clipboard?.writeText(text).then(() => setDone(true), () => setDone(false)); }}>{done ? 'Copied' : label}</button>;
}
/** A whole address for a link inside Concord. */
export const whole = (path: string) => `${typeof window === 'undefined' ? '' : window.location.origin}${path}`;
