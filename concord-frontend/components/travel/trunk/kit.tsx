'use client';

/** The pieces every room of the trunk shares. */
import { useState } from 'react';
import { appPieces } from '@/components/lens/app-pieces';
import { appRun, today, type Act } from '@/lib/app-board';
import css from './trunk.module.css';

export { download, today, type Act, type Saved } from '@/lib/app-board';
export const run = appRun('travel');
export const { Card, Field, Slip, Fold, Remove, Copy } = appPieces(css);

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
export interface RoomProps { b: Board; act: Act; busy: boolean; go: (r: Room, open?: string | null) => void; open: string | null; sample: boolean; fresh: string[]; say: (text: string, bad?: boolean) => void }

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
