'use client';

import { useState } from 'react';
import { Card, Field, clock, many, num, today, type RoomProps } from './kit';
import { arrivals, holding, hhmm, hours, mins, otherTimes, tablesFor, turnOf } from './night';
import css from './pass.module.css';

/** The evening from first table to last: a row for every table, and the half hours the kitchen gets hit. */
export default function Night({ b, act, busy, go, now }: RoomProps & { now: number | null }) {
  const span = hours(b); const [from, to] = span; const x = (at: number) => `${((at - from) / (to - from)) * 100}%`; const turn = turnOf(b);
  const load = arrivals(b, span); const most = Math.max(1, ...load.map((l) => l.booked + l.asked)); const peak = load.reduce((a, l) => (l.booked > a.booked ? l : a), load[0]);
  const live = b.bookings.filter((k) => holding(k) || k.status === 'requested');
  const rows = [...b.tables.map((t) => ({ id: t.id, name: `Table ${t.label}`, seats: t.seats, off: t.status === 'out-of-service', here: live.filter((k) => k.tableId === t.id) })), ...live.filter((k) => !b.tables.some((t) => t.id === k.tableId)).map((k) => ({ id: k.id, name: 'No table', seats: 0, off: false, here: [k] }))];
  const ticks = Array.from({ length: (to - from) / 60 }, (_, i) => from + i * 60);
  return (
    <Card title={b.date === today() ? 'The night' : 'The day'} className={`${css.night} md:col-span-2 xl:col-span-4`} aside={<span className={css.note}>{peak.booked ? `Busiest at ${clock(hhmm(peak.at))}, ${many(peak.booked, 'cover')} sitting down` : 'Nobody booked yet'}</span>}>
      <div className={css.sheet} tabIndex={0} role="group" aria-label="Bookings by table and time">
        <div className={css.grid}>
          {live.length > 0 && <>
          <span className={css.load}>Sitting down</span>
          <div className={css.bars}>{load.map((l) => <span key={l.at} className={css.bar2} data-peak={(l.booked > 0 && l.at === peak.at) || undefined}>{l.booked + l.asked > 0 && <b>{l.booked + l.asked}</b>}<i data-asked style={{ height: `${(l.asked / most) * 34}px` }} /><i style={{ height: `${(l.booked / most) * 34}px` }} /></span>)}</div>
          </>}
          <span />
          <div className={css.hours}>{ticks.filter((h) => now == null || now < from || h < now - 8 || h > now + 45).map((h) => <time key={h} style={{ left: x(h) }}>{clock(hhmm(h)).replace(':00', '')}</time>)}</div>
          {rows.map((r) => (
            <div key={r.id} className={css.lane} data-off={r.off || undefined}>
              <span><b>{r.name}</b>{r.seats > 0 && <small>{r.off ? 'out of use' : `seats ${r.seats}`}</small>}</span>
              <div style={{ backgroundSize: `${100 / ticks.length}% 100%` }}>
                {r.here.map((k) => { const end = Math.min(mins(k.time) + turn, to); const over = k.status === 'seated' && now != null && now > mins(k.time) + turn; const word = over ? 'over time' : k.status === 'seated' ? 'seated' : k.status === 'requested' ? 'asking' : 'booked';
                  return <button key={k.id} type="button" className={`${css.stay} transition-colors duration-500`} data-s={over ? 'over' : k.status} style={{ left: x(mins(k.time)), width: `${((end - mins(k.time)) / (to - from)) * 100}%` }} onClick={() => go('floor', k.id)} aria-label={`${k.guest}, ${k.partySize} at ${clock(k.time)}, ${word}`}><b>{k.guest}</b><span>{k.partySize}</span><em>{word}</em></button>; })}
              </div>
            </div>
          ))}
          {now != null && now >= from && now <= to && <div className={css.nowLine} data-quiet={!live.length || undefined} aria-hidden><i style={{ left: x(now) }}><b>{clock(hhmm(now))}</b></i></div>}
        </div>
      </div>
      {b.tables.length > 0 && <Room4 b={b} act={act} busy={busy} />}
    </Card>
  );
}

/** What the phone asks: have you got a table for four at eight? */
function Room4({ b, act, busy }: Pick<RoomProps, 'b' | 'act' | 'busy'>) {
  const [party, setParty] = useState('2'); const [time, setTime] = useState('19:30'); const [guest, setGuest] = useState('');
  const n = num(party); const at = /^\d\d:\d\d$/.test(time) ? mins(time) : null;
  const free = n && at != null ? tablesFor(b, n, at) : []; const fits = n ? b.tables.some((t) => t.seats >= n && t.status !== 'out-of-service') : true;
  const others = n && at != null && !free.length && fits ? otherTimes(b, n, at) : [];
  const book = async () => {
    const r = await act('pass-booking-create', { guest, partySize: n, date: b.date, time }, ' ');
    const id = (r?.booking as { id?: string } | undefined)?.id; if (!id) return;
    setGuest(''); await act('pass-booking-transition', { bookingId: id, to: 'accepted', tableId: free[0].id }, `${guest} has table ${free[0].label} at ${clock(time)}.`);
  };
  return (
    <form className={css.ask} aria-label="Is there a table?" onSubmit={(e) => { e.preventDefault(); void book(); }}>
      <Field label="A table for"><input type="number" min={1} max={100} value={party} onChange={(e) => setParty(e.target.value)} required /></Field>
      <Field label="At"><input type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></Field>
      <p role="note">{!n || at == null ? 'Say how many and when.' : free.length ? <><b>Yes, table {free[0].label}.</b> {free.length > 1 ? `${many(free.length - 1, 'more')} open`.replace('mores', 'more') : 'It is the last one that fits'}.</> : !fits ? <b>No table seats {n}.</b> : <><b>Not then.</b> {others.length ? 'There is room at' : 'Nothing within three hours either.'}</>}
        {others.map((t) => <button key={t} type="button" className={css.link} onClick={() => setTime(hhmm(t))}>{clock(hhmm(t))}</button>)}</p>
      {free.length > 0 && <><Field label="Name"><input value={guest} onChange={(e) => setGuest(e.target.value)} required maxLength={80} /></Field><button className={css.quiet} disabled={busy}>Book it</button></>}
    </form>
  );
}
