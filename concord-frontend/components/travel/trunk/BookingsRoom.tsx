'use client';

import { useEffect, useRef } from 'react';
import BookingForm from './BookingForm';
import { Label } from './Labels';
import Paste from './Paste';
import { Card, clock, Copy, day, Fold, lasts, money, Remove, type Booking, type RoomProps } from './kit';
import css from './trunk.module.css';

const facts = (x: Booking, cur: string | null): [string, string][] => ([
  ['Leaves', x.fromPlace && `${x.fromPlace.name}${x.time ? `, ${clock(x.time)}` : ''}`], ['Lands', x.toPlace && `${x.toPlace.name}${x.endTime ? `, ${clock(x.endTime)}${x.endDate !== x.date ? ` on ${day(x.endDate!)}` : ''}` : ''}`],
  ['In the air', x.minutes && `${lasts(x.minutes)}${x.km ? `, ${x.km.toLocaleString()} km` : ''}`], ['Until', !x.toPlace && x.endDate && `${day(x.endDate)}${x.endTime ? `, ${clock(x.endTime)}` : ''}`], ['Seat', x.seat], ['Address', x.address], ['Cost', x.cost != null && money(x.cost, x.currency || cur)], ['Note', x.note],
] as [string, string | null | false | undefined | 0][]).filter((r): r is [string, string] => !!r[1]);

export default function BookingsRoom(p: RoomProps) {
  const { b, act, busy, open, go, sample } = p, views = b.role === 'viewer', at = b.bookings.find((x) => x.id === open), t = { tripId: b.trip.id }, here = useRef<HTMLElement>(null);
  useEffect(() => { if (at) here.current?.scrollIntoView?.({ block: 'nearest' }); }, [at?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const bed = open?.startsWith('bed:') ? open.split(':') : null;
  return (
    <div className={css.split}>
      <div className={css.col}>
        {at && <article ref={here} className={`${css.card} ${css.lit}`} aria-label={at.title}>
          <header><h2>{at.title}</h2><button type="button" className={css.link} onClick={() => go('bookings')}>Close</button></header>
          {at.confirmationCode && <p className={css.code}><span>Confirmation</span><b>{at.confirmationCode}</b><Copy text={at.confirmationCode} label="Copy" /></p>}
          <dl className={css.facts}>{facts(at, b.money.currency).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {!views && <>
            <div className={css.row}>
              {at.status !== 'cancelled' && !sample && (at.calendar ? <Remove what={`${at.title} from your calendar`} label="Take it off my calendar" busy={busy} onYes={() => void act('trunk-booking-calendar', { ...t, id: at.id, remove: true })} /> : at.date && <button type="button" className={css.quiet} disabled={busy} onClick={() => void act('trunk-booking-calendar', { ...t, id: at.id })}>Put it on my calendar</button>)}
              {at.status !== 'cancelled' ? <Remove what={at.title} label="Mark cancelled" busy={busy} onYes={() => void act('trunk-booking-save', { ...t, id: at.id, status: 'cancelled' })} /> : <button type="button" className={css.quiet} disabled={busy} onClick={() => void act('trunk-booking-save', { ...t, id: at.id })}>It’s back on</button>}
              <Remove what={at.title} label="Take it off the trunk" busy={busy} onYes={() => { void act('trunk-booking-delete', { ...t, id: at.id }); go('bookings'); }} />
            </div>
            {at.status === 'needs-confirmation' ? <BookingForm key={at.id} start={at} place={at.place} busy={busy} sample={sample} submit="Save it" onSave={async (f) => { const r = await act('trunk-booking-save', { ...t, id: at.id, ...f }); if (r?.labelPasted) go('trunk', `new:${at.id}`); return r; }} />
              : <Fold key={at.id} title="Change it">{(close) => <BookingForm start={at} place={at.place} busy={busy} sample={sample} submit="Save it" onSave={async (f) => { const r = await act('trunk-booking-save', { ...t, id: at.id, ...f, ...(at.status === 'cancelled' ? { status: 'cancelled' } : {}) }); if (r) close(); return r; }} />}</Fold>}
          </>}
        </article>}
        {!views && <Paste {...p} />}
        {!views && <Card title="Or fill it in"><Fold key={open || 'x'} title="Add it by hand" start={!!bed}>{(close) => <BookingForm start={bed ? { type: 'hotel', date: bed[1], endDate: bed[2] } : { date: b.trip.startDate }} busy={busy} sample={sample} submit="Save it" onSave={async (f) => { const r = await act('trunk-booking-save', { ...t, ...f }); if (r) { close(); if (r.labelPasted) go('trunk', `new:${(r.booking as Booking).id}`); } return r; }} />}</Fold></Card>}
      </div>
      <Card title={b.bookings.length ? 'Everything booked' : 'Nothing booked yet'} aside={<span className={css.note}>Concord keeps the record. It never books or sells.</span>}>
        <ul className={css.all}>{b.bookings.map((x, i) => <li key={x.id} data-cancelled={x.status === 'cancelled' || undefined}><Label b={x} lean={i} onOpen={() => go('bookings', x.id)} />{x.status === 'cancelled' && <span>Cancelled</span>}</li>)}</ul>
      </Card>
    </div>
  );
}
