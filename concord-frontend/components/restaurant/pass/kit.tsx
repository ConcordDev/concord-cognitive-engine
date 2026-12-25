'use client';

/** The pieces every room of The Pass shares. */
import { useState, type FormEvent, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import css from './pass.module.css';

export type Room = 'pass' | 'menu' | 'ordering' | 'prep' | 'floor' | 'schedule' | 'page';
export interface Settings { name: string; currency: string | null; targetFoodCostPct: number; hours: string; address: string; cuisine: string; published: boolean; pageId?: string; turnMinutes?: number; weekSales: number | null; weekSalesBasis: string }
export interface Line { name: string; stockId?: string | null; qty: number | null; unit: string; costPerUnit: number | null; costUnit?: string; costFrom?: string; unitMismatch?: boolean; yieldPct: number | null; lineCost: number | null }
export interface Dish { id: string; name: string; kind: string; section: string; price: number | null; plateCost: number | null; foodCostPct: number | null; costStatus: 'unknown' | 'on-target' | 'over-target'; targetFoodCostPct: number; suggestedPrice: number | null; margin?: number | null; allergenStatus: string; allergens: string[]; lines: Line[]; unknownCostLines: string[]; quadrant: string | null; quadrantBasis?: string; nutrition: { kcal: number; source: string } | null; salesCount: number | null }
export interface Table { id: string; label: string; seats: number; section: string; status: 'free' | 'occupied' | 'needs-clearing' | 'out-of-service'; bookingId: string | null }
export interface Booking { id: string; guest: string; partySize: number; date: string; time: string; tableId: string | null; status: string; source: string; notes: string; hasAccount?: boolean; calendar: { confirmed: boolean } | null }
export interface Stock { id: string; name: string; supplierId: string | null; qty: number; unit: string; par: number | null; caseSize: number | null; costPerUnit: number | null; expiryDate: string | null; storage: string; countedAt: string; countedDaysAgo: number | null; daysToExpiry: number | null; flags: string[]; stale: boolean; stockValue: number | null }
export interface OrderLine { stockId: string; name: string; unit: string; onHand: number; par: number; need: number; caseSize: number | null; cases: number | null; qtyOrdered: number; receivedQty: number; costPerUnit: number | null }
export interface Order { id: string; supplierId: string | null; status: string; lines: OrderLine[]; createdAt: string }
export interface PrepTask { name: string; station: string; qtyPerCover: number | null; unit: string; scaledQty: number | null; done: boolean }
export interface PrepList { id: string; date: string; covers: number; status: string; doneCount: number; tasks: PrepTask[] }
export interface Shift { id: string; staffName: string; station: string; date: string; start: string; end: string; hours: number; ratePerHour: number | null; labourCost: number | null }
export interface Review { id: string; guest: string; rating: number; text: string; byGuest?: boolean; verifiedVisitBasis: string; reply: { text: string } | null }
export interface Ticket { id: string; kind: string; refId: string; title: string; detail: string }
export interface Board {
  date: string; settings: Settings; dishes: Dish[]; tables: Table[]; bookings: Booking[]; allBookings: Booking[];
  waitlist: { id: string; guest: string; partySize: number; quotedWaitMin: number | null; joinedAt: string }[];
  suppliers: { id: string; name: string; contactNote: string }[]; stock: Stock[]; purchaseOrders: Order[]; prepLists: PrepList[]; shifts: Shift[]; reviews: Review[];
  temps: { id: string; area: string; kind: string; tempF: number; flag: string; date: string }[];
  tonight: { covers: number; requestedCovers: number; tablesTotal: number; tablesOccupied: number; tablesFree: number; seatsTotal: number };
  tickets: Ticket[]; spiked: { id: string; detail: string; at?: string }[]; audit: { id: string; at: string; detail: string }[];
  reviewsSummary: { count: number; average: number | null; basis: string };
  schedule: { weekStart: string; weekEnd: string; shifts: number; hours: number; labourCostKnown: number; shiftsWithoutRate: number; labourPct: number | null; basis: string };
  waste: { entries: { id: string; item: string; qty: number; unit: string; reason: string; costImpact: number; date: string }[]; totalsByUnit: Record<string, number>; totalCostImpact: number };
  allergens: string[];
}
export type Saved = Record<string, unknown> & { note?: string };
/** Saves something, reads the board again, then says what happened. Null means it did not save. */
export type Act = (action: string, input?: Record<string, unknown>, said?: string) => Promise<Saved | null>;
export interface RoomProps { b: Board; act: Act; busy: boolean; money: (n: number | null | undefined) => string; go: (r: Room, open?: string) => void; open: string | null; pick: (id: string | null) => void; setDate: (d: string) => void; trySample?: () => void }

/** The person's own date, not the server's. */
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };
export const plusDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
export const day = (iso: string, style: 'long' | 'short' = 'short') => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { weekday: style, day: 'numeric', month: style, timeZone: 'UTC' });
export const clock = (t: string) => new Date(`2000-01-01T${t}:00`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const num = (v: FormDataEntryValue | string | null) => { const s = String(v ?? '').trim(); return s === '' || !Number.isFinite(Number(s)) ? null : Number(s); };
export const moneyIn = (currency: string | null) => (n: number | null | undefined) => (n == null ? 'not known' : n.toLocaleString(undefined, { ...(currency ? { style: 'currency' as const, currency } : {}), minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const words = (s: string) => { const t = s.replace(/[-_]/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

export async function run<T = Saved>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun('food', action, { today: today(), tz: zone(), ...input });
  const d = r.data as { ok?: boolean; error?: string; message?: string; result?: T } | undefined;
  if (!d?.ok) throw new Error(d?.message || d?.error || 'That did not save. Try again.');
  return d.result as T;
}

export function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`${css.card} ${className || ''}`} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
}
export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) { return <label className={css.field} data-wide={wide || undefined}><span>{label}</span>{children}</label>; }
/** A form that clears itself once the server has saved it, and keeps what was typed when it has not. */
export function Slip({ onSave, children, label }: { onSave: (f: FormData) => Promise<unknown>; children: ReactNode; label: string }) {
  const submit = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = e.currentTarget; if (await onSave(new FormData(form))) form.reset(); };
  return <form className={css.slip} aria-label={label} onSubmit={submit}>{children}</form>;
}
/** Kept folded until it is wanted, so a room opens on its work and not on its forms. */
export function Fold({ title, children, start = false }: { title: string; children: ReactNode; start?: boolean }) {
  const [open, setOpen] = useState(start);
  return <div className={css.fold}><button type="button" className={css.quiet} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : title}</button>{open && children}</div>;
}
/** Removing asks once more, in place. */
export function Remove({ what, onYes, busy, label = 'Remove' }: { what: string; onYes: () => void; busy: boolean; label?: string }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.row}><button type="button" className={css.stop} disabled={busy} aria-label={`Yes, ${label.toLowerCase()} ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, {label.toLowerCase()}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button></span>;
}
export function Allergens({ dish }: { dish: Pick<Dish, 'allergenStatus' | 'allergens'> }) {
  if (dish.allergenStatus === 'declared') return <p className={css.allergens}><b>Contains</b> {dish.allergens.map((a) => <span key={a}>{a}</span>)}</p>;
  return <p className={css.note}>{dish.allergenStatus === 'none-declared' ? 'None of the listed allergens declared. Traces are possible.' : 'Allergens not declared yet. Ask the kitchen.'}</p>;
}
