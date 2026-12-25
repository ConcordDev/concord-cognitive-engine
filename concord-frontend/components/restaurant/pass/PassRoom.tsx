'use client';

import { useMemo, useState } from 'react';
import { TableArt } from './TableArt';
import { Card, clock, many, today, type Room, type RoomProps, type Ticket } from './kit';
import css from './pass.module.css';

const KIND: Record<string, { head: string; room: Room; go: string }> = {
  booking: { head: 'Booking', room: 'floor', go: 'Answer it' },
  'purchase-order': { head: 'Order', room: 'ordering', go: 'Open the order' },
  prep: { head: 'Prep', room: 'prep', go: 'Open the list' },
  review: { head: 'Review', room: 'page', go: 'Reply' },
  'plate-cost': { head: 'Plate cost', room: 'menu', go: 'Look at the cost' },
};

export default function PassRoom({ b, go, money, trySample }: RoomProps) {
  const [find, setFind] = useState('');
  const shown = useMemo(() => { const q = find.trim().toLowerCase(); return q ? b.tickets.filter((t) => `${t.title} ${t.detail} ${t.kind}`.toLowerCase().includes(q)) : b.tickets; }, [b.tickets, find]);
  const night = b.bookings.filter((x) => ['accepted', 'seated'].includes(x.status));
  const list = b.prepLists.filter((p) => p.date === b.date);
  const empty = !b.dishes.length && !b.tables.length && !b.allBookings.length;
  return (
    <>
      <section className={css.pass} aria-label="The rail">
        <div className={css.rail} aria-hidden />
        <ul className={css.tickets}>
          {shown.map((t, i) => <TicketSlip key={t.id} t={t} i={i} go={go} />)}
          {!shown.length && <li className={css.clear}>{find ? 'No ticket matches that.' : empty ? 'Nothing on the rail yet.' : 'The rail is clear.'}</li>}
        </ul>
        <Spike done={b.spiked} />
      </section>
      {b.tickets.length > 4 && <label className={css.find}><span>Find a ticket</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Guest, supplier or dish" /></label>}
      {empty && (
        <Card title="Start here" className={css.start}>
          <p>Bookings, orders and prep lists clip to the rail as they come in. Begin with any one of these.</p>
          <div className={css.row}>
            <button type="button" className={css.go} onClick={() => go('floor')}>Set up the floor</button>
            <button type="button" className={css.quiet} onClick={() => go('menu')}>Cost a dish</button>
            <button type="button" className={css.quiet} onClick={() => go('ordering')}>Count your stock</button>
            {trySample && <button type="button" className={css.link} onClick={trySample}>Look around a sample first</button>}
          </div>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Card title="The floor" aside={<button type="button" className={css.link} onClick={() => go('floor')}>Open the floor</button>}>
          {b.tables.length ? <ul className={`${css.miniFloor} ${css.boards}`}>{b.tables.map((t) => <li key={t.id}><TableArt table={t} small /></li>)}</ul> : <p className={css.none}>No tables yet.</p>}
        </Card>
        <Card title={b.date === today() ? 'Tonight’s book' : 'The book'} aside={<span className={css.note}>{many(b.tonight.covers, 'cover')}</span>}>
          {night.length ? <ol className={css.book}>{night.map((x) => <li key={x.id} data-in={x.status === 'seated' || undefined}><time>{clock(x.time)}</time><b>{x.guest}</b><span>{x.partySize}</span><em>{x.status === 'seated' ? 'Seated' : `Table ${b.tables.find((t) => t.id === x.tableId)?.label ?? 'not set'}`}</em></li>)}</ol> : <p className={css.none}>No accepted bookings.</p>}
        </Card>
        <Card title="The kitchen" aside={<button type="button" className={css.link} onClick={() => go('prep')}>Open prep</button>}>
          {list.map((p) => <p key={p.id} className={css.meter}><span>{p.doneCount} of {p.tasks.length} prep jobs done for {p.covers}</span><progress max={p.tasks.length} value={p.doneCount} aria-label="Prep done" /></p>)}
          {!list.length && <p className={css.none}>No prep list for this day.</p>}
          <ul className={css.plain}>{b.dishes.slice(0, 5).map((d) => <li key={d.id}><span>{d.name}</span><span data-over={d.costStatus === 'over-target' || undefined}>{d.foodCostPct == null ? 'cost not known' : `${money(d.plateCost)}, ${Math.round(d.foodCostPct)}%`}</span></li>)}</ul>
        </Card>
      </div>
    </>
  );
}

function TicketSlip({ t, i, go }: { t: Ticket; i: number; go: RoomProps['go'] }) {
  const k = KIND[t.kind] || KIND.booking;
  return (
    <li className={css.ticket} data-lean={i % 3}>
      <button type="button" onClick={() => go(k.room, t.refId)} aria-label={`${k.head}: ${t.title}. ${k.go}`}>
        <span className={css.head}>{k.head}</span><strong>{t.title}</strong><span>{t.detail}</span><u>{k.go}</u>
      </button>
    </li>
  );
}

/** Tickets land here only after the server has recorded the work as done. The newest one drops on. */
function Spike({ done }: { done: { id: string; detail: string }[] }) {
  const [start] = useState(() => new Set(done.map((d) => d.id)));
  const [open, setOpen] = useState(false);
  const stack = done.slice(-9);
  return (
    <div className={css.spike}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`The spike: ${many(done.length, 'job')} finished today`}>
        <span className={css.needle} aria-hidden />
        <span className={css.stack} aria-hidden>{stack.map((d, i) => <i key={d.id} data-new={!start.has(d.id) || undefined} data-turn={i % 4} />)}</span>
        <span className={css.foot} aria-hidden />
        <b>{done.length}</b><small>done today</small>
      </button>
      {open && <ol className={css.readBack}>{done.length ? [...done].reverse().map((d) => <li key={d.id}>{d.detail}</li>) : <li>Seat a party, take in a delivery, finish prep or answer a review and its ticket lands here.</li>}</ol>}
    </div>
  );
}
