import type { Board, Booking, Table } from './kit';

/** Working out the evening: who fits where, what is due, and when the kitchen gets hit. */
export const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const hhmm = (n: number) => `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
export const turnOf = (b: Board) => b.settings.turnMinutes ?? 120;
export const holding = (x: Booking) => x.status === 'accepted' || x.status === 'seated';

/** Tables that seat the party and are not held for anyone else around that time, snuggest first. The server checks again. */
export function tablesFor(b: Board, party: number, at: number, but?: string): Table[] {
  const turn = turnOf(b);
  return b.tables
    .filter((t) => t.seats >= party && t.status !== 'out-of-service' && !b.bookings.some((x) => x.id !== but && x.tableId === t.id && holding(x) && Math.abs(mins(x.time) - at) < turn))
    .sort((x, y) => x.seats - y.seats);
}
export function tableFor(b: Board, x: Booking): Table | undefined {
  const free = tablesFor(b, x.partySize, mins(x.time), x.id);
  return free.find((t) => t.id === x.tableId) || free[0];
}
/** The clock on the wall here, in minutes. */
export const minute = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
/** A free table a walk-in can have right now without taking it from a booking. */
export const walkInTable = (b: Board, party: number, now: number) => tablesFor(b, party, now).find((t) => t.status === 'free');
/** The closest other times, a quarter hour apart, that a party would fit. */
export function otherTimes(b: Board, party: number, at: number): number[] {
  const out: number[] = [];
  for (let step = 15; step <= 180 && out.length < 3; step += 15) for (const t of [at - step, at + step]) if (out.length < 3 && t >= 0 && t < 1440 && tablesFor(b, party, t).length) out.push(t);
  return out.sort((x, y) => x - y);
}

/** The hours worth drawing, on whole hours: every booking and its table time. */
export function hours(b: Board): [number, number] {
  const live = b.bookings.filter((x) => holding(x) || x.status === 'requested').map((x) => mins(x.time));
  if (!live.length) return [17 * 60, 23 * 60];
  const from = Math.floor(Math.min(...live) / 60) * 60;
  return [from, Math.max(from + 300, Math.ceil((Math.max(...live) + turnOf(b)) / 60) * 60)];
}
/** Covers sitting down in each half hour. */
export function arrivals(b: Board, [from, to]: [number, number]) {
  return Array.from({ length: (to - from) / 30 }, (_, i) => {
    const at = from + i * 30; const here = b.bookings.filter((x) => mins(x.time) >= at && mins(x.time) < at + 30); const sum = (l: Booking[]) => l.reduce((n, x) => n + x.partySize, 0);
    return { at, booked: sum(here.filter(holding)), asked: sum(here.filter((x) => x.status === 'requested')) };
  });
}

export type Next =
  | { do: 'seat' | 'accept' | 'wait-for-table'; booking: Booking; table?: Table }
  | { do: 'clear'; table: Table; booking?: Booking }
  | { do: 'walk-in'; id: string; guest: string; party: number; table: Table }
  | { do: 'send'; orderId: string; supplier: string; note: string }
  | { do: 'prep'; prepId: string; index: number; name: string; amount: string }
  | { do: 'reply'; reviewId: string; guest: string }
  | { do: 'rest'; booking?: Booking };

/** The one thing to do now: people at the door first, then people waiting on an answer, then the work. */
export function nextUp(b: Board, now: number | null): Next {
  const at = (id: string | null) => b.tables.find((t) => t.id === id);
  const coming = b.bookings.filter((x) => x.status === 'accepted').sort((x, y) => x.time.localeCompare(y.time));
  const due = now == null ? undefined : coming.find((x) => mins(x.time) - now <= 15);
  if (due) {
    const t = at(due.tableId);
    if (t?.status === 'needs-clearing') return { do: 'clear', table: t, booking: due };
    return { do: t && t.status !== 'free' ? 'wait-for-table' : 'seat', booking: due, table: t };
  }
  const asked = b.bookings.filter((x) => x.status === 'requested').sort((x, y) => x.time.localeCompare(y.time))[0];
  if (asked) return { do: 'accept', booking: asked, table: tableFor(b, asked) };
  if (now != null) {
    const dirty = b.tables.find((t) => t.status === 'needs-clearing'); if (dirty) return { do: 'clear', table: dirty };
    for (const w of b.waitlist) { const t = walkInTable(b, w.partySize, now); if (t) return { do: 'walk-in', id: w.id, guest: w.guest, party: w.partySize, table: t }; }
  }
  const draft = b.purchaseOrders.find((p) => p.status === 'draft');
  if (draft) { const s = b.suppliers.find((x) => x.id === draft.supplierId); return { do: 'send', orderId: draft.id, supplier: s?.name || 'the supplier', note: s?.contactNote || '' }; }
  for (const p of b.prepLists.filter((x) => x.date === b.date)) { const index = p.tasks.findIndex((t) => !t.done); if (index >= 0) { const t = p.tasks[index]; return { do: 'prep', prepId: p.id, index, name: t.name, amount: t.scaledQty == null ? '' : `${t.scaledQty.toLocaleString()} ${t.unit}` }; } }
  const review = b.reviews.find((r) => !r.reply); if (review) return { do: 'reply', reviewId: review.id, guest: review.guest };
  return { do: 'rest', booking: coming[0] };
}
