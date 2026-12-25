'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Field, KINDS, num, PickPlace, words, type Draft, type Kind, type Place } from './kit';
import css from './trunk.module.css';

const MOVES = ['flight', 'rail', 'cruise'];
const FROM: Partial<Record<Kind, [string, string]>> = { flight: ['From, airport code or city', 'To'], rail: ['From station', 'To station'], cruise: ['From port', 'To port'], car: ['Pick up at', 'Return to'] };
const ENDS: Record<Kind, [string, string, string, string]> = { flight: ['Leaves', 'at', 'Lands', 'at'], rail: ['Leaves', 'at', 'Arrives', 'at'], cruise: ['Leaves', 'at', 'Back', 'at'], hotel: ['Check in', 'from', 'Check out', 'by'], car: ['Pick up', 'at', 'Return', 'at'], activity: ['On', 'at', 'Until', 'at'] };

/** One booking's words, whether typed, read from an email or being changed. */
export default function BookingForm({ start, busy, submit, onSave, sample, place: placed, also }: { start?: Partial<Draft>; busy: boolean; submit: string; onSave: (input: Record<string, unknown>) => Promise<unknown>; sample: boolean; place?: Place | null; also?: React.ReactNode }) {
  const s = start || {}, [kind, setKind] = useState<Kind>(s.type || 'flight'), [place, setPlace] = useState<Place | null>(placed || null), form = useRef<HTMLFormElement>(null);
  const read = (k: string) => String(new FormData(form.current!).get(k) || '').trim(), [a, at, z, zt] = ENDS[kind], ends = FROM[kind], v = (k: keyof Draft) => (s[k] == null ? '' : String(s[k])), miss = (k: string) => (s.missing?.includes(k) ? { 'data-missing': true } : {});
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = new FormData(e.currentTarget), out: Record<string, unknown> = { type: kind, place };
    for (const k of ['provider', 'number', 'from', 'to', 'date', 'time', 'endDate', 'endTime', 'confirmationCode', 'seat', 'address', 'note', 'currency']) out[k] = String(f.get(k) || '').trim();
    out.cost = num(f.get('cost')) ?? null; await onSave(out);
  };
  return (
    <form ref={form} className={css.slip} aria-label={submit} onSubmit={save}>
      <div className={css.chips} data-wide role="group" aria-label="Kind of booking">{(Object.keys(KINDS) as Kind[]).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{KINDS[k]}</button>)}</div>
      <Field label={kind === 'hotel' || kind === 'activity' ? 'Name' : 'Company'}><input name="provider" defaultValue={v('provider')} maxLength={120} /></Field>
      {(kind === 'flight' || kind === 'rail') && <Field label={`${KINDS[kind]} number`}><input name="number" defaultValue={v('number')} maxLength={24} /></Field>}
      {ends && <><Field label={ends[0]}><input name="from" defaultValue={v('from')} maxLength={80} {...miss('from')} /></Field><Field label={ends[1]}><input name="to" defaultValue={v('to')} maxLength={80} {...miss('to')} /></Field></>}
      <Field label={a}><input name="date" type="date" required defaultValue={v('date')} {...miss('date')} /></Field><Field label={at}><input name="time" type="time" defaultValue={v('time')} /></Field>
      <Field label={z}><input name="endDate" type="date" defaultValue={v('endDate')} /></Field><Field label={zt}><input name="endTime" type="time" defaultValue={v('endTime')} /></Field>
      <Field label="Confirmation code"><input name="confirmationCode" defaultValue={v('confirmationCode')} maxLength={60} autoCapitalize="characters" {...miss('confirmationCode')} /></Field>
      {MOVES.includes(kind) && <Field label="Seat"><input name="seat" defaultValue={v('seat')} maxLength={40} /></Field>}
      <Field label="What it cost"><input name="cost" inputMode="decimal" type="number" min={0} step="any" defaultValue={v('cost')} /></Field><Field label="Currency"><input name="currency" defaultValue={v('currency')} maxLength={3} placeholder="EUR" /></Field>
      {!MOVES.includes(kind) && <Field label="Address" wide><input name="address" defaultValue={v('address')} maxLength={200} /></Field>}
      <Field label="Note" wide><input name="note" defaultValue={v('note')} maxLength={300} /></Field>
      {!MOVES.includes(kind) && !sample && <PickPlace label="Find it on the map" query={() => [read('address') || read('provider'), read('from')].filter(Boolean).join(', ')} value={place} onPick={setPlace} />}
      <div className={css.row} data-wide><button className={css.go} disabled={busy}>{submit}</button>{also}{s.missing && s.missing.length > 0 && <span className={css.note}>Couldn’t read: {s.missing.map((m) => words(m.replace('confirmationCode', 'code').replace('endDate', 'last day'))).join(', ').toLowerCase()}</span>}</div>
    </form>
  );
}
