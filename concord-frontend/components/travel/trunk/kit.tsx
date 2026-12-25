'use client';

/** The pieces every room of the trunk shares. */
import { useState, type FormEvent, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import css from './trunk.module.css';

export type Room = 'trunk' | 'days' | 'bookings' | 'papers' | 'pack' | 'money' | 'know';
export type Kind = 'flight' | 'hotel' | 'car' | 'rail' | 'activity' | 'cruise';
export const KINDS: Record<Kind, string> = { flight: 'Flight', hotel: 'Hotel', rail: 'Train', car: 'Car', activity: 'Activity', cruise: 'Boat' };
export interface Place { label: string | null; lat: number; lng: number; country?: string | null; tz?: string | null }
export interface Air { code: string; name: string; city: string; country: string; lat: number; lng: number }
export interface Draft { type: Kind; provider: string | null; number: string | null; from: string | null; to: string | null; date: string | null; time: string | null; endDate: string | null; endTime: string | null; confirmationCode: string | null; seat: string | null; address: string | null; cost: number | null; currency: string | null; note?: string | null; missing?: string[] }
export interface Booking extends Draft { id: string; title: string; status: 'confirmed' | 'needs-confirmation' | 'cancelled'; labelPasted: boolean; minutes?: number; km?: number; place: Place | null; fromPlace: Air | null; toPlace: Air | null; calendar: { eventId: string } | null }
export interface Moment { id: string; kind: 'booking' | 'plan'; bookingId?: string; type?: Kind; day: string | null; time: string | null; text: string; where?: string | null; note?: string | null; place?: Place | null; status?: string; end?: boolean }
export interface Weather { day: string; high: number | null; low: number | null; rain: number | null; code: number | null }
export interface Day { n: number; day: string; events: Moment[]; bed: { id: string; title: string; type: Kind } | null; last: boolean; weather: Weather | null }
export interface Paper { id: string; title: string; kind: string; everyTrip: boolean; number: string | null; expiryDate: string | null; files: { id: string; name: string; bytes: number }[] }
export interface Check { id: string; text: string; room: Room; open: string | null }
export interface Country { code: string; name: string; money: { code: string; name: string; symbol: string }[]; languages: string[]; calling: string | null; drives: string; capital: string | null }
export interface Trip { id: string; name: string; destination: string; startDate: string; endDate: string; travelers: number; place: Place | null; currency: string | null; status: 'draft' | 'past' | 'upcoming' | 'active'; notes: string | null; shared: string | null; calendar: unknown; nights: number }
export interface Board {
  today: string; settings: { currency: string | null }; trips: { id: string; name: string; destination: string; startDate: string; endDate: string; status: Trip['status']; bookings: number; from: string | null }[];
  trip: Trip; role: 'owner' | 'editor' | 'viewer'; from: string | null; invite: string | null; bookings: Booking[]; days: Day[]; loose: Moment[]; outside: Moment[]; papers: Paper[]; memberships: { id: string; program: string; tier: string | null; number: string | null }[];
  pack: { items: { id: string; item: string; category: string; who: string | null; done: boolean }[]; total: number; done: number }; ideas: { item: string; why: string }[];
  companions: { id: string; name: string; role: string | null; joined: boolean }[]; people: string[]; notes: { id: string; title: string; body: string; source: string | null; sourceDate: string | null }[];
  money: { currency: string | null; planned: Record<string, number>; spent: Record<string, number>; plannedTotal: number; spentTotal: number; others: { currency: string; total: number }[]; unpriced: number; spends: { id: string; what: string; amount: number; currency: string | null; category: string; day: string; paidBy: string; split: string[] }[]; settle: { currency: string | null; pays: { from: string; to: string; amount: number }[] }[]; categories: string[] };
  checks: Check[]; next: { text: string; why: string; room: Room | null; open: string | null }; weather: { at: string; source: string } | null; facts: { countries: Country[]; ahead: number | null; tz: string | null };
}
export type Saved = Record<string, unknown> & { note?: string };
/** Saves something, reads the trunk again, then says what happened. Null means it did not save. */
export type Act = (action: string, input?: Record<string, unknown>, said?: string) => Promise<Saved | null>;
export interface RoomProps { b: Board; act: Act; busy: boolean; go: (r: Room, open?: string | null) => void; open: string | null; sample: boolean; fresh: string[]; say: (text: string, bad?: boolean) => void }

/** The person's own date, not the server's. */
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };
export const plusDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
export const daysTo = (iso: string, from = today()) => Math.round((Date.parse(iso) - Date.parse(from)) / 86400000);
export const day = (iso: string, more: Intl.DateTimeFormatOptions = { weekday: 'short' }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC', ...more });
export const span = (a: string, z: string) => `${day(a, {})} to ${day(z, a.slice(0, 4) === z.slice(0, 4) ? {} : { year: 'numeric' })}`;
export const clock = (t: string) => new Date(`2000-01-01T${t}:00`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const lasts = (m: number) => [Math.floor(m / 60) && `${Math.floor(m / 60)} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(' ');
export const num = (v: FormDataEntryValue | null) => { const s = String(v ?? '').trim(); return s === '' || !Number.isFinite(Number(s)) ? null : Number(s); };
export const money = (n: number, currency: string | null) => n.toLocaleString(undefined, currency ? { style: 'currency', currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const words = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/[-_]/g, ' ');
export const until = (t: { startDate: string; endDate: string }) => { const n = daysTo(t.startDate); return n > 1 ? `${n} days to go` : n === 1 ? 'Tomorrow' : daysTo(t.endDate) < 0 ? 'Home again' : `Day ${1 - n}`; };

export async function run<T = Saved>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun({ domain: 'travel', action, input: { today: today(), tz: zone(), ...input }, inlineError: true });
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
  const [open, setOpen] = useState(start);
  return <div className={css.fold}><button type="button" className={css.quiet} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : title}</button>{open && (typeof children === 'function' ? children(() => setOpen(false)) : children)}</div>;
}
/** Removing asks once more, in place. */
export function Remove({ what, onYes, busy, label = 'Remove' }: { what: string; onYes: () => void; busy: boolean; label?: string }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.row}><button type="button" className={css.stop} disabled={busy} aria-label={`Yes, ${label.toLowerCase()} ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, {label.toLowerCase()}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button></span>;
}
/** Copies a link and says so. */
export function Copy({ text, label = 'Copy the link' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className={css.quiet} onClick={() => { void navigator.clipboard?.writeText(text).then(() => setDone(true), () => setDone(false)); }}>{done ? 'Copied' : label}</button>;
}
/** Look a place up on OpenStreetMap and choose the right one. Nothing is pinned on a guess. */
export function PickPlace({ label, start, query, value, onPick }: { label: string; start?: Place | null; query: () => string; value?: Place | null; onPick: (p: Place | null) => void }) {
  const [found, setFound] = useState<Place[] | null>(null); const [said, setSaid] = useState(''); const at = value === undefined ? start : value;
  const look = async () => { setSaid('Looking…'); setFound(null); try { const { places } = await run<{ places: Place[] }>('trunk-find-place', { q: query() }); setFound(places); setSaid(places.length ? '' : 'Nothing by that name. Try adding the city or country.'); } catch (e) { setSaid((e as Error).message); } };
  return <div className={css.pick} data-wide>
    {at ? <p><b>On the map:</b> {at.label} <button type="button" className={css.link} onClick={() => onPick(null)}>Take it off</button></p> : <button type="button" className={css.quiet} onClick={() => void look()}>{label}</button>}
    {said && <p role="status">{said}</p>}
    {found && found.length > 0 && !at && <ul>{found.map((p) => <li key={`${p.lat}${p.lng}`}><button type="button" onClick={() => { onPick(p); setFound(null); }}>{p.label}</button></li>)}</ul>}
  </div>;
}
