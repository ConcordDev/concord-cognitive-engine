'use client';

/** The pieces every room of the Estate Agent Window shares. */
import { useState, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import css from './window.module.css';

export type Verdict = 'yes' | 'maybe' | 'no';
export interface Photo { id: string; url: string; caption: string; own: boolean }
export interface Monthly { total: number; loan: number; tax: number; insurance: number; mortgageInsurance: number; fees: number; deposit: number; borrowed: number; interestOverTerm: number; notCounted: string[] }
export interface Home {
  id: string; title: string; address: string; area: string; city: string; region: string; postalCode: string;
  price: number | null; prices: { date: string; price: number }[]; priceWas: { date: string; price: number } | null; pricePerSqft: number | null; yearlyTax: number | null; monthlyFees: number | null; monthly: Monthly | null;
  beds: number | null; baths: number | null; sqft: number | null; lotSqft: number | null; yearBuilt: number | null; kind: string; description: string; lat: number | null; lng: number | null; foundAs: string; listingUrl: string;
  openHouse: { date: string; startTime: string | null; endTime: string | null } | null; verdict: Verdict | null; why: string; sourceType: 'recorded' | 'imported'; sourceName: string; sourceDate: string | null;
  createdAt: string | null; lastCheckedAt: string | null; stale: boolean; checkedOn: string | null; photoUrl: string; photos: Photo[]; floorPlanUrl: string; notes: { id: string; text: string; on: string }[]; documentCount: number;
}
export interface Viewing { id: string; listingId: string; listingTitle: string; address: string; date: string; time: string | null; status: 'requested' | 'booked' | 'cancelled'; notes: string; thoughts: string; seen: boolean }
export interface Step { text: string; done: boolean }
export interface Offer { id: string; listingId: string; listingTitle: string; status: string; checklist: Step[]; externalSource: string | null; externalDate: string | null; notes: string }
export interface Paper { id: string; listingId: string; listingTitle: string; title: string; kind: string; url: string; file: { mediaId: string; mime: string | null; size: number | null } | null; recordedAt: string }
export interface Loan { downPercent: number | null; rate: number | null; termYears: number | null; insurance: number | null; pmiRatePct: number | null }
export interface WindowData { currency: string | null; loan: Loan; places: Home[]; byArea: { area: string; count: number }[]; staleAfterDays: number; viewings: Viewing[]; offers: Offer[]; documents: Paper[] }

export type Room = 'listings' | 'compare' | 'places' | 'viewings' | 'offers' | 'documents';
export type Go = (room: Room, home?: string) => void;
/** Runs something that changes the records, reads them again, then says what happened. */
export type Act = (fn: () => Promise<string | void>) => Promise<boolean>;
export interface RoomProps { w: WindowData; money: (n: number | null) => string; act: Act; busy: boolean; go: Go; open: string | null }

export async function run<T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun('realestate', action, input);
  if (!r.data?.ok) { const d = r.data as { message?: string; error?: string } | undefined; throw new Error(d?.message || d?.error || 'That did not work. Try again.'); }
  return r.data.result as T;
}

export const nameOf = (h: Pick<Home, 'title' | 'address'>) => h.title || h.address;
/** The person's own date, not the server's. */
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const plusDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
export const day = (iso: string | null | undefined, long = false) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { ...(long ? { weekday: 'long' as const } : {}), day: 'numeric', month: long ? 'long' : 'short', year: iso.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric', timeZone: 'UTC' }) : '');
export const clock = (t: string | null) => (t ? new Date(`2000-01-01T${t}:00`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const kindName = (k: string) => { const s = k.replace(/_/g, ' ').trim(); return s ? s[0].toUpperCase() + s.slice(1) : ''; };
export const facts = (h: Home) => [h.beds && many(h.beds, 'bed'), h.baths && many(h.baths, 'bath'), h.sqft && `${h.sqft.toLocaleString()} sq ft`].filter(Boolean).join(', ');
export const VERDICT: Record<Verdict, string> = { yes: 'Shortlisted', maybe: 'Maybe', no: 'Ruled out' };

export function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`${css.card} ${className || ''}`} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
}
export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) { return <label className={css.field} data-wide={wide || undefined}>{label}{children}</label>; }
export function HomePick({ homes, value, onChange, label = 'Home' }: { homes: Home[]; value: string; onChange: (id: string) => void; label?: string }) {
  return <Field label={label}><select value={value} onChange={(e) => onChange(e.target.value)}>{homes.map((h) => <option key={h.id} value={h.id}>{nameOf(h)}</option>)}</select></Field>;
}
/** Removing asks once more, in place. */
export function Remove({ what, onYes, busy, label = 'Remove', also }: { what: string; onYes: () => void; busy: boolean; label?: string; also?: string }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.row}>{also && <span className={css.note}>{also}</span>}<button type="button" className={css.danger} disabled={busy} aria-label={`Yes, ${label.toLowerCase()} ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, {label.toLowerCase()}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button></span>;
}

/** The home's photo, or its door number when there is none. */
export function Front({ home, big }: { home: Home; big?: boolean }) {
  const [broken, setBroken] = useState('');
  if (home.photoUrl && broken !== home.photoUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- the person's own photo or the link they saved
    return <img className={css.front} data-big={big || undefined} src={home.photoUrl} alt={`${nameOf(home)}`} loading="lazy" onError={() => setBroken(home.photoUrl)} />;
  }
  return <span className={css.front} data-big={big || undefined} data-plate data-paint={paintOf(home.id)}><FrontDoor number={home.address.match(/^\s*(\d+[a-z]?)\b/i)?.[1] || ''} /><small>{home.photoUrl ? 'The photo would not load' : 'No photo yet'}</small></span>;
}
/** Each home without a photo keeps the same door colour every time it is drawn. */
const paintOf = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7) % 5;
/** A painted front door with the home's own number on it. It stands in for a photo and never pretends to be one. */
function FrontDoor({ number }: { number: string }) {
  return (
    <svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMax meet" aria-hidden>
      <g className={css.stone}><path d="M50 21 80 8l30 13v5H50Z" /><path d="M54 26h8v66h-8zM98 26h8v66h-8z" /><path d="M46 92h68v4H46zM40 96h80v4H40z" /></g>
      <path className={css.recess} d="M62 26h36v66H62z" />
      <path className={css.fan} d="M65 42a15 13 0 0 1 30 0Z" /><path className={css.bars} d="M80 42V29M80 42 69.5 33M80 42l10.5-9M65 42h30" />
      <path className={css.leaf} d="M65 44h30v48H65z" />
      <g className={css.panel}><path d="M68 47h11v17H68zM81 47h11v17H81zM68 74h11v15H68zM81 74h11v15H81z" /></g>
      <path className={css.shine} d="M65 44h13L69 92h-4Z" />
      <g className={css.brassy}><rect x="72" y="67.5" width="16" height="3" rx="1" /><circle cx="91.5" cy="69" r="1.5" /></g>
      {number && <g><rect className={css.plaque} x={80 - 3 - number.length * 2.6} y="11.5" width={6 + number.length * 5.2} height="11" rx="2" /><text x="80" y="20" textAnchor="middle">{number}</text></g>}
    </svg>
  );
}
/** The small sign clipped to a card. It drops in when a choice made here has been saved. */
export function Sash({ verdict }: { verdict: Verdict | null }) {
  const [before] = useState(verdict);
  return verdict && <em key={verdict} data-fresh={verdict !== before || undefined}>{VERDICT[verdict]}</em>;
}
// eslint-disable-next-line @next/next/no-img-element -- the person's own photo
export const Thumb = ({ src }: { src: string }) => <img src={src} alt="" loading="lazy" />;
export function Verdicts({ home, act, busy }: { home: Home; act: Act; busy: boolean }) {
  const set = (v: Verdict) => { const next = home.verdict === v ? null : v; void act(async () => { await run('place-verdict', { id: home.id, verdict: next }); }); };
  return <div className={css.verdicts} role="group" aria-label={`What you think of ${nameOf(home)}`}>{(['yes', 'maybe', 'no'] as const).map((v) => <button key={v} type="button" data-v={v} aria-pressed={home.verdict === v} disabled={busy} onClick={() => set(v)}>{v === 'yes' ? 'Shortlist' : v === 'maybe' ? 'Maybe' : 'Rule out'}</button>)}</div>;
}
