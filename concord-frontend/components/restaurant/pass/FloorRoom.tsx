'use client';

import { useState } from 'react';
import { hhmm, minute, walkInTable } from './night';
import { TableArt } from './TableArt';
import { Card, Field, Fold, Remove, Slip, clock, day, many, num, today, words, type Booking, type RoomProps } from './kit';
import css from './pass.module.css';

export default function FloorRoom({ b, act, busy, open }: RoomProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const t = b.tables.find((x) => x.id === picked);
  const label = (id: string | null) => b.tables.find((x) => x.id === id)?.label;
  const set = (status: string, said: string) => t && act('pass-table-save', { id: t.id, label: t.label, seats: t.seats, section: t.section, status }, said);
  const sections = [...new Set(b.tables.map((x) => x.section))];
  const order = (x: Booking) => (x.status === 'requested' ? 0 : ['accepted', 'seated'].includes(x.status) ? 1 : 2);
  return (
    <div className={css.split}>
      <div className={css.col}>
        <Card title="Floor plan" aside={<span className={css.note}>{many(b.tables.length, 'table')}, {many(b.tonight.seatsTotal, 'seat')}</span>}>
          {!b.tables.length && <p className={css.none}>Add your tables and they appear here, drawn with a chair for every seat.</p>}
          {sections.map((s) => (
            <div key={s} className={css.dining}>
              <h3>{s}</h3>
              <ul className={css.boards}>{b.tables.filter((x) => x.section === s).map((x) => <li key={x.id}><button type="button" aria-pressed={picked === x.id} onClick={() => setPicked(picked === x.id ? null : x.id)}><TableArt table={x} /></button></li>)}</ul>
            </div>
          ))}
          {t && (
            <div className={css.tray} role="group" aria-label={`Table ${t.label}`}>
              <p><b>Table {t.label}</b> seats {t.seats}. {words(t.status)}.</p>
              <div className={css.row}>
                {t.status === 'needs-clearing' && <button type="button" className={css.go} disabled={busy} onClick={() => set('free', `Table ${t.label} is free.`)}>Cleared</button>}
                {t.status === 'free' && <button type="button" className={css.quiet} disabled={busy} onClick={() => set('out-of-service', `Table ${t.label} is out of use.`)}>Take out of use</button>}
                {t.status === 'out-of-service' && <button type="button" className={css.go} disabled={busy} onClick={() => set('free', `Table ${t.label} is back in use.`)}>Back in use</button>}
              </div>
            </div>
          )}
          <Fold title="Add a table" start={!b.tables.length}>
            <Slip label="Add a table" onSave={(f) => act('pass-table-save', { label: f.get('label'), seats: num(f.get('seats')), section: f.get('section') || 'Main room' }, 'Table added.')}>
              <Field label="Number or name"><input name="label" required maxLength={12} /></Field>
              <Field label="Seats"><input name="seats" type="number" min={1} max={50} defaultValue={4} required /></Field>
              <Field label="Area"><input name="section" defaultValue="Main room" /></Field>
              <button className={css.go} disabled={busy}>Add table</button>
            </Slip>
          </Fold>
        </Card>
        <Card title="Walk-ins waiting" aside={<span className={css.note}>{b.waitlist.length || 'Nobody'}</span>}>
          <ul className={css.queue}>{b.waitlist.map((w) => ({ w, at: b.date === today() ? walkInTable(b, w.partySize, minute()) : undefined })).map(({ w, at }) => (
            <li key={w.id}><b>{w.guest}</b><span>{many(w.partySize, 'person', 'people')}{w.quotedWaitMin != null && `, told ${w.quotedWaitMin} min`}</span>
              <span className={css.row}><button type="button" className={css.go} disabled={busy} aria-label={`Seat ${w.guest}`} onClick={() => act('pass-waitlist-transition', { id: w.id, to: 'seated', ...(at && { tableId: at.id, time: hhmm(minute()) }) }, `${w.guest} is seated${at ? ` at table ${at.label}` : ''}.`)}>{at ? `Seat at table ${at.label}` : 'Seat'}</button><button type="button" className={css.link} disabled={busy} aria-label={`${w.guest} left`} onClick={() => act('pass-waitlist-transition', { id: w.id, to: 'left' }, `${w.guest} left.`)}>Left</button></span></li>
          ))}</ul>
          <Fold title="Add a walk-in">
            <Slip label="Add a walk-in" onSave={(f) => act('pass-waitlist-add', { guest: f.get('guest'), partySize: num(f.get('party')), quotedWaitMin: num(f.get('wait')) }, 'Added to the list.')}>
              <Field label="Name"><input name="guest" required /></Field>
              <Field label="How many"><input name="party" type="number" min={1} defaultValue={2} required /></Field>
              <Field label="Wait you quoted, min"><input name="wait" type="number" min={0} max={600} /></Field>
              <button className={css.go} disabled={busy}>Add walk-in</button>
            </Slip>
          </Fold>
        </Card>
      </div>
      <Card title={b.date === today() ? 'Tonight’s book' : day(b.date, 'long')} aside={<span className={css.note}>{many(b.tonight.covers, 'cover')}{b.tonight.requestedCovers > 0 && `, ${b.tonight.requestedCovers} asked for`}</span>}>
        <Fold title="Add a booking" start={!b.bookings.length}>
          <Slip label="Add a booking" onSave={(f) => act('pass-booking-create', { guest: f.get('guest'), partySize: num(f.get('party')), date: f.get('date'), time: f.get('time'), notes: f.get('notes') }, 'In the book. Accept it to hold a table.')}>
            <Field label="Guest"><input name="guest" required /></Field>
            <Field label="How many"><input name="party" type="number" min={1} max={100} defaultValue={2} required /></Field>
            <Field label="Date"><input name="date" type="date" defaultValue={b.date} required /></Field>
            <Field label="Time"><input name="time" type="time" defaultValue="19:00" required /></Field>
            <Field label="Allergies or notes" wide><input name="notes" maxLength={300} /></Field>
            <button className={css.go} disabled={busy}>Add booking</button>
          </Slip>
        </Fold>
        {!b.bookings.length && <p className={css.none}>Nobody is booked for this day.</p>}
        <ul className={css.cards}>{[...b.bookings].sort((x, y) => order(x) - order(y) || x.time.localeCompare(y.time)).map((x) => <BookingCard key={x.id} x={x} b={b} act={act} busy={busy} lit={open === x.id} table={label(x.tableId)} />)}</ul>
      </Card>
    </div>
  );
}

function BookingCard({ x, b, act, busy, lit, table }: { x: Booking; b: RoomProps['b']; act: RoomProps['act']; busy: boolean; lit: boolean; table?: string }) {
  const fits = b.tables.filter((t) => t.seats >= x.partySize && t.status !== 'out-of-service');
  const [at, setAt] = useState(x.tableId || '');
  const move = (to: string, said: string, extra = {}) => act('pass-booking-transition', { bookingId: x.id, to, ...extra }, said);
  return (
    <li data-lit={lit || undefined} data-off={['cancelled', 'no-show', 'completed'].includes(x.status) || undefined}>
      <p className={css.when}><time>{clock(x.time)}</time><b>{x.guest}</b><span>{many(x.partySize, 'person', 'people')}</span><em data-s={x.status}>{x.status === 'requested' ? 'Asked for' : words(x.status)}</em></p>
      <p className={css.note}>{table ? `Table ${table}` : 'No table yet'}{x.source === 'guest-request' && ', from your page'}{x.source === 'walk-in' && ', walked in'}{x.notes && `. ${x.notes}`}</p>
      <div className={css.row}>
        {x.status === 'requested' && <>
          <label className={css.inline}><span className="sr-only">Table for {x.guest}</span><select value={at} onChange={(e) => setAt(e.target.value)}><option value="">No table yet</option>{fits.map((t) => <option key={t.id} value={t.id}>Table {t.label}, seats {t.seats}</option>)}</select></label>
          <button type="button" className={css.go} disabled={busy} aria-label={`Accept ${x.guest}`} onClick={() => move('accepted', `${x.guest} has a booking.`, { tableId: at || undefined })}>Accept</button>
          <Remove what={x.guest} label="Turn down" busy={busy} onYes={() => move('cancelled', `${x.guest} was turned down.`)} />
        </>}
        {x.status === 'accepted' && <>
          {x.date === today() && <button type="button" className={css.go} disabled={busy} aria-label={`Seat ${x.guest}`} onClick={() => move('seated', `${x.guest} is seated.`)}>Seat</button>}
          {!x.calendar?.confirmed && <button type="button" className={css.quiet} disabled={busy} aria-label={`Put ${x.guest} in Calendar`} onClick={() => act('pass-booking-calendar', { bookingId: x.id })}>Put in Calendar</button>}
          {x.date <= today() && <button type="button" className={css.link} disabled={busy} aria-label={`${x.guest} did not come`} onClick={() => move('no-show', `${x.guest} did not come.`)}>Did not come</button>}
          <Remove what={x.guest} label="Cancel" busy={busy} onYes={() => move('cancelled', `${x.guest}’s booking is cancelled.`)} />
        </>}
        {x.status === 'seated' && <button type="button" className={css.go} disabled={busy} aria-label={`${x.guest} has finished`} onClick={() => move('completed', table ? `Table ${table} needs clearing.` : 'Visit finished.')}>Finished</button>}
      </div>
    </li>
  );
}
