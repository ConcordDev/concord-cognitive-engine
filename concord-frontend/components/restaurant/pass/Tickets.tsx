'use client';

import { useState } from 'react';
import { clock, many, num, type RoomProps, type Room, type Ticket } from './kit';
import { tableFor } from './night';
import css from './pass.module.css';

const KIND: Record<string, { head: string; room: Room; go: string }> = {
  booking: { head: 'Booking', room: 'floor', go: 'Answer it' },
  'purchase-order': { head: 'Order', room: 'ordering', go: 'Open the order' },
  prep: { head: 'Prep', room: 'prep', go: 'Open the list' },
  review: { head: 'Review', room: 'page', go: 'Reply' },
  'plate-cost': { head: 'Plate cost', room: 'menu', go: 'Look at the cost' },
};

/** A ticket carries the work itself, so most of them can be finished without leaving the rail. */
export function TicketSlip({ t, i, ...p }: RoomProps & { t: Ticket; i: number }) {
  const k = KIND[t.kind] || KIND.booking;
  const booking = t.kind === 'booking' ? p.b.bookings.find((x) => x.id === t.refId) : undefined;
  return (
    <li className={css.ticket} data-lean={i % 3}>
      <article>
        <span className={css.head}>{k.head}{booking && <time>{clock(booking.time)}</time>}</span>
        <strong>{booking ? `${booking.guest}, ${many(booking.partySize, 'person', 'people')}` : t.title}</strong>
        <Body t={t} {...p} />
        <button type="button" className={css.link} onClick={() => p.go(k.room, t.refId)} aria-label={`${k.head}: ${t.title}. ${k.go}`}>{k.go}</button>
      </article>
    </li>
  );
}

function Body({ t, b, act, busy, money }: RoomProps & { t: Ticket }) {
  const [ticking, setTicking] = useState<number | null>(null);
  if (t.kind === 'booking') {
    const x = b.bookings.find((k) => k.id === t.refId); if (!x) return <span>{t.detail}</span>; const table = tableFor(b, x);
    return <>{x.notes && <span className={css.hand}>{x.notes}</span>}<span>{table ? `Table ${table.label} fits, seats ${table.seats}` : 'No table fits at that time'}</span>
      {table && <button type="button" className={css.go} disabled={busy} aria-label={`Accept ${x.guest} at table ${table.label}`} onClick={() => void act('pass-booking-transition', { bookingId: x.id, to: 'accepted', tableId: table.id }, `${x.guest} has table ${table.label}.`)}>Accept</button>}</>;
  }
  if (t.kind === 'purchase-order') {
    const o = b.purchaseOrders.find((k) => k.id === t.refId); if (!o) return <span>{t.detail}</span>; const known = o.lines.every((l) => l.costPerUnit != null);
    return <><ul>{o.lines.slice(0, 3).map((l) => <li key={l.stockId}><span>{l.name}</span><b>{l.cases ? many(l.cases, 'case') : `${l.qtyOrdered} ${l.unit}`}</b></li>)}</ul><span>{o.lines.length > 3 && `${o.lines.length - 3} more. `}{known && `About ${money(o.lines.reduce((n, l) => n + l.qtyOrdered * (l.costPerUnit as number), 0))}. `}{t.detail}</span></>;
  }
  if (t.kind === 'prep') {
    const list = b.prepLists.find((k) => k.id === t.refId); if (!list) return <span>{t.detail}</span>;
    const left = list.tasks.map((task, index) => ({ task, index })).filter((x) => !x.task.done);
    const tick = async (index: number) => { setTicking(index); await act('pass-prep-toggle', { prepId: list.id, taskIndex: index, done: true }, ' '); setTicking(null); };
    return <><ul>{left.slice(0, 3).map(({ task, index }) => <li key={index}><label><input type="checkbox" checked={ticking === index} disabled={busy} onChange={() => void tick(index)} /><span>{task.name}</span></label>{task.scaledQty != null && <b>{task.scaledQty.toLocaleString()} {task.unit}</b>}</li>)}</ul><span>{list.doneCount} of {list.tasks.length} done</span></>;
  }
  if (t.kind === 'review') { const r = b.reviews.find((k) => k.id === t.refId); return <>{r?.text && <q className={css.hand}>{r.text}</q>}<span>{r ? `From ${r.guest}` : t.detail}</span></>; }
  const d = b.dishes.find((k) => k.id === t.refId); if (!d || d.foodCostPct == null || d.price == null) return <span>{t.detail}</span>;
  const cost = num(String(d.foodCostPct)) as number;
  return <><dl><div><dt>Costs you</dt><dd>{money(d.plateCost)}</dd></div><div><dt>You charge</dt><dd>{money(d.price)}</dd></div><div><dt>Food cost</dt><dd data-over>{Math.round(cost * 10) / 10}%</dd></div></dl>{d.suggestedPrice != null && <span>{money(d.suggestedPrice)} would meet your {d.targetFoodCostPct}%</span>}</>;
}
