'use client';

import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { Card, clock, day, Field, Fold, PickPlace, Remove, Slip, type Board, type Day, type Moment, type Place, type RoomProps, type Weather } from './kit';
import css from './trunk.module.css';

const MapView = dynamic(() => import('@/components/common/MapView'), { ssr: false, loading: () => <p className={css.none}>Unfolding the map…</p> });
const SKY: [number, string][] = [[0, 'Clear'], [3, 'Cloudy'], [48, 'Fog'], [67, 'Rain'], [77, 'Snow'], [82, 'Showers'], [86, 'Snow showers'], [99, 'Thunder']];
export const sky = (w: Weather) => [SKY.find(([c]) => (w.code ?? 0) <= c)?.[1], w.high != null && w.low != null && `${Math.round(w.low)}–${Math.round(w.high)}°`].filter(Boolean).join(' ');

/** Every place on the trip, numbered with the day it belongs to, joined in the order you reach them. */
export function pinsOf(b: Pick<Board, 'days' | 'bookings'>) {
  const at: { lat: number; lng: number; label: string; pin: string; popup?: string; id: string }[] = [];
  for (const d of b.days) for (const e of d.events) {
    const k = e.bookingId ? b.bookings.find((x) => x.id === e.bookingId) : null, spot = e.place || (e.end ? k?.toPlace : k?.fromPlace) || (e.end ? null : k?.place);
    if (spot && !(d.n === 1 && k?.fromPlace && !e.end) && !(d.last && k?.toPlace && e.end) && at.every((p) => Math.abs(p.lat - spot.lat) + Math.abs(p.lng - spot.lng) > 0.0004)) at.push({ lat: spot.lat, lng: spot.lng, label: e.text, pin: String(d.n), popup: [day(d.day), e.time && clock(e.time)].filter(Boolean).join(', '), id: e.bookingId || e.id });
  }
  return at;
}
export function TripMap({ b, onOpen, className }: { b: Pick<Board, 'days' | 'bookings'> & { trip: { place: Place | null } }; onOpen?: (id: string) => void; className?: string }) {
  const pins = useMemo(() => pinsOf(b), [b]), home = b.trip.place;
  if (!pins.length && !home) return null;
  return <div className={`${css.map} ${className || ''}`}><MapView accent="#14665a" markers={pins.length ? pins : [{ lat: home!.lat, lng: home!.lng, label: home!.label || 'Here' }]} route={pins.length > 1 ? pins : []} onMarkerClick={onOpen && ((m) => { const p = pins.find((x) => x.lat === m.lat && x.lng === m.lng); if (p) onOpen(p.id); })} /></div>;
}

export function DayEvents({ d, onOpen }: { d: Day; onOpen?: (e: Moment) => void }) {
  if (!d.events.length) return <p className={css.free}>Free</p>;
  return <ol className={css.events}>{d.events.map((e) => { const inner = <><time>{e.time ? clock(e.time) : ''}</time><span><b>{e.text}</b>{e.where && <small>{e.where}</small>}</span></>; return <li key={e.id} data-kind={e.kind} data-off={e.status === 'needs-confirmation' || undefined}>{onOpen ? <button type="button" onClick={() => onOpen(e)}>{inner}</button> : <div>{inner}</div>}</li>; })}</ol>;
}
export function DayStrip({ days, today, onOpen, onDay }: { days: Day[]; today: string; onOpen?: (e: Moment) => void; onDay?: (d: Day) => void }) {
  return <ol className={css.strip} tabIndex={0} aria-label="Day by day">{days.map((d) => (
    <li key={d.day} data-now={d.day === today || undefined}>
      <h3>{onDay ? <button type="button" onClick={() => onDay(d)}>Day {d.n}</button> : <>Day {d.n}</>}<span>{day(d.day)}</span></h3>
      {d.weather && <p className={css.sky}>{sky(d.weather)}</p>}
      <DayEvents d={d} onOpen={onOpen} />
      {!d.last && <p className={css.bed} data-none={!d.bed || undefined}>{d.bed ? (d.bed.type === 'hotel' ? d.bed.title : `On the way, ${d.bed.title}`) : 'No bed yet'}</p>}
    </li>
  ))}</ol>;
}

function PlanForm({ b, act, busy, sample, plan, on, close }: Pick<RoomProps, 'b' | 'act' | 'busy' | 'sample'> & { plan?: Moment; on?: string; close?: () => void }) {
  const [place, setPlace] = useState<Place | null>(plan?.place || null); const [where, setWhere] = useState(plan?.where || '');
  return <Slip label={plan ? `Change ${plan.text}` : 'Add a plan'} keep={!!plan} onSave={async (f) => { const r = await act('trunk-day-add', { tripId: b.trip.id, ...(plan ? { id: plan.id } : {}), title: f.get('title'), day: f.get('day') || null, time: f.get('time') || null, location: where, note: f.get('note'), place }); if (r) { setPlace(null); setWhere(''); close?.(); } return r; }}>
    <Field label="What" wide><input name="title" required maxLength={160} defaultValue={plan?.text} /></Field>
    <Field label="Day"><select name="day" defaultValue={plan ? plan.day || '' : on || ''}><option value="">Not decided</option>{b.days.map((d) => <option key={d.day} value={d.day}>Day {d.n}, {day(d.day)}</option>)}</select></Field>
    <Field label="Time"><input name="time" type="time" defaultValue={plan?.time || ''} /></Field>
    <Field label="Where"><input value={where} maxLength={160} onChange={(e) => setWhere(e.target.value)} /></Field>
    <Field label="Note" wide><input name="note" maxLength={400} defaultValue={plan?.note || ''} /></Field>
    {!sample && where.trim().length > 1 && <PickPlace label="Find it on the map" query={() => `${where}, ${b.trip.destination}`} value={place} onPick={setPlace} />}
    <div className={css.row} data-wide><button className={css.go} disabled={busy}>{plan ? 'Save' : 'Add it'}</button>{plan && <Remove what={plan.text} busy={busy} onYes={() => { void act('trunk-day-delete', { tripId: b.trip.id, id: plan.id }); close?.(); }} />}</div>
  </Slip>;
}

export default function DaysRoom(p: RoomProps) {
  const { b, act, busy, go, open } = p, [edit, setEdit] = useState<string | null>(open), views = b.role === 'viewer';
  const pick = (e: Moment) => (e.kind === 'plan' ? setEdit(edit === e.id ? null : e.id) : go('bookings', e.bookingId));
  return (
    <div className={css.split}>
      <div className={css.col}>
        {b.loose.length > 0 && <Card title="No day yet"><ul className={css.loose}>{b.loose.map((x) => <li key={x.id}><button type="button" className={css.link} onClick={() => pick(x)}>{x.text}</button>{!views && <select aria-label={`Give ${x.text} a day`} value="" disabled={busy} onChange={(e) => void act('trunk-day-add', { tripId: b.trip.id, id: x.id, day: e.target.value })}><option value="">Give it a day</option>{b.days.map((d) => <option key={d.day} value={d.day}>Day {d.n}, {day(d.day)}</option>)}</select>}{edit === x.id && !views && <PlanForm {...p} plan={x} close={() => setEdit(null)} />}</li>)}</ul></Card>}
        <ol className={css.diary}>{b.days.map((d) => (
          <li key={d.day} className={css.card} data-now={d.day === b.today || undefined}>
            <header><h2>Day {d.n}<span>{day(d.day, { weekday: 'long' })}</span></h2>{d.weather && <span className={css.sky}>{sky(d.weather)}</span>}</header>
            <DayEvents d={d} onOpen={pick} />
            {!views && d.events.filter((e) => e.kind === 'plan' && e.id === edit).map((e) => <PlanForm key={e.id} {...p} plan={e} close={() => setEdit(null)} />)}
            {!d.last && <p className={css.bed} data-none={!d.bed || undefined}>{d.bed ? <button type="button" onClick={() => go('bookings', d.bed!.id)}>{d.bed.type === 'hotel' ? d.bed.title : `On the way, ${d.bed.title}`}</button> : 'No bed booked for this night'}</p>}
            {!views && <Fold title="Add a plan">{(close) => <PlanForm {...p} on={d.day} close={close} />}</Fold>}
          </li>
        ))}</ol>
        {b.outside.length > 0 && <Card title="Outside these dates"><DayEvents d={{ n: 0, day: '', events: b.outside.map((e) => ({ ...e, text: `${day(e.day!)}: ${e.text}` })), bed: null, last: true, weather: null }} onOpen={pick} /></Card>}
      </div>
      <div className={`${css.col} ${css.sticky}`}><TripMap b={b} onOpen={(id) => (b.bookings.some((x) => x.id === id) ? go('bookings', id) : setEdit(id))} />{b.weather && <p className={css.note}>Forecast from {b.weather.source}, {day(b.weather.at.slice(0, 10))}</p>}{!b.trip.place && <p className={css.note}>Put {b.trip.destination} on the map from Change the trip, on the Trunk page.</p>}</div>
    </div>
  );
}
