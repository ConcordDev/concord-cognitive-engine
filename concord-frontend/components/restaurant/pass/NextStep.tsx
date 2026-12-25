'use client';

import { clock, many, type RoomProps } from './kit';
import { hhmm, minute, nextUp } from './night';
import css from './pass.module.css';

/** One line, one button: whatever matters most this minute. */
export default function NextStep({ b, act, busy, go, now }: RoomProps & { now: number | null }) {
  const n = nextUp(b, now);
  const move = (id: string, to: string, said: string, extra = {}) => void act('pass-booking-transition', { bookingId: id, to, ...extra }, said);
  let say: string; let why = ''; let press: { label: string; run: () => void } | null = null; let also: { label: string; run: () => void } | null = null;
  if (n.do === 'seat') { const k = n.booking; say = `Seat ${k.guest}, ${many(k.partySize, 'person', 'people')}`; why = `${clock(k.time)}${n.table ? `, table ${n.table.label} is ready` : ', no table set'}${k.notes ? `. ${k.notes}` : ''}`; press = { label: 'Seat them', run: () => move(k.id, 'seated', `${k.guest} is seated.`) }; also = { label: 'Did not come', run: () => move(k.id, 'no-show', `${k.guest} did not come.`) }; }
  else if (n.do === 'wait-for-table') { const k = n.booking; say = `${k.guest} is due at ${clock(k.time)}`; why = `Table ${n.table?.label} is not free yet`; press = { label: 'Open the floor', run: () => go('floor', k.id) }; }
  else if (n.do === 'accept') { const k = n.booking; say = `Answer ${k.guest}, ${many(k.partySize, 'person', 'people')} at ${clock(k.time)}`; why = `${n.table ? `Table ${n.table.label} fits and is open` : 'No table fits at that time'}${k.notes ? `. ${k.notes}` : ''}`; press = n.table ? { label: `Accept, table ${n.table.label}`, run: () => move(k.id, 'accepted', `${k.guest} has table ${n.table?.label}.`, { tableId: n.table?.id }) } : { label: 'Look at the book', run: () => go('floor', k.id) }; if (n.table) also = { label: 'Choose another table', run: () => go('floor', k.id) }; }
  else if (n.do === 'clear') { const t = n.table; say = `Clear table ${t.label}`; why = n.booking ? `${n.booking.guest} is due at ${clock(n.booking.time)}` : 'Then it can be used again'; press = { label: 'It’s clear', run: () => void act('pass-table-save', { id: t.id, label: t.label, seats: t.seats, section: t.section, status: 'free' }, `Table ${t.label} is free.`) }; }
  else if (n.do === 'walk-in') { say = `Seat ${n.guest}, ${many(n.party, 'person', 'people')} waiting`; why = `Table ${n.table.label} is free`; press = { label: 'Seat them', run: () => void act('pass-waitlist-transition', { id: n.id, to: 'seated', tableId: n.table.id, time: hhmm(minute()) }, `${n.guest} is seated at table ${n.table.label}.`) }; }
  else if (n.do === 'send') { say = `Send the order to ${n.supplier}`; why = n.note || 'It is drafted from what is low'; press = { label: 'Open the order', run: () => go('ordering', n.orderId) }; }
  else if (n.do === 'prep') { say = n.name; why = n.amount || 'Next on the prep list'; press = { label: 'Done', run: () => void act('pass-prep-toggle', { prepId: n.prepId, taskIndex: n.index, done: true }) }; }
  else if (n.do === 'reply') { say = `Reply to ${n.guest}’s review`; press = { label: 'Read it', run: () => go('page', n.reviewId) }; }
  else { say = 'Nothing needs you'; why = n.booking ? `${n.booking.guest} is next, at ${clock(n.booking.time)}` : 'Nobody else is booked'; }
  return (
    <section className={css.next} aria-label="Next">
      <span>Next</span><p><b>{say}</b>{why && <small>{why}</small>}</p>
      {also && <button type="button" className={css.link} disabled={busy} onClick={also.run}>{also.label}</button>}
      {press && <button type="button" className={css.go} disabled={busy} onClick={press.run}>{press.label}</button>}
    </section>
  );
}
