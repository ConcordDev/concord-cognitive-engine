'use client';

import { useState, type FormEvent } from 'react';
import { Field, num, plusDays, run, today, type Place, type Trip } from './kit';
import css from './trunk.module.css';

/** Where and when. A new trip asks which place is meant before it goes on the map, so the clock, weather and money are for the right one. */
export default function TripForm({ trip, sample, busy, onSave }: { trip?: Trip; sample: boolean; busy: boolean; onSave: (input: Record<string, unknown>) => Promise<unknown> }) {
  const [asked, setAsked] = useState<{ input: Record<string, unknown>; places: Place[] } | null>(null); const [finding, setFinding] = useState(false); const [from, setFrom] = useState(trip?.startDate || '');
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    const input: Record<string, unknown> = { ...(trip ? { id: trip.id } : {}), destination: f.get('destination'), name: f.get('name'), startDate: f.get('startDate'), endDate: f.get('endDate'), travelers: num(f.get('travelers')) ?? 1, currency: f.get('currency') };
    if (sample || (trip?.place && trip.destination === input.destination)) { await onSave(input); return; }
    setFinding(true); const places = await run<{ places: Place[] }>('trunk-find-place', { q: input.destination }).then((r) => r.places, () => []); setFinding(false);
    if (places.length) setAsked({ input, places }); else await onSave(input);
  };
  if (asked) return (
    <div className={css.pick}><p><b>Which {String(asked.input.destination)}?</b></p>
      <ul>{asked.places.map((p) => <li key={`${p.lat}${p.lng}`}><button type="button" disabled={busy} onClick={() => void onSave({ ...asked.input, place: p })}>{p.label}</button></li>)}</ul>
      <div className={css.row}><button type="button" className={css.link} disabled={busy} onClick={() => void onSave({ ...asked.input, place: null })}>None of these, save without a map</button><button type="button" className={css.link} onClick={() => setAsked(null)}>Go back</button></div></div>
  );
  return (
    <form className={css.slip} aria-label={trip ? 'Change the trip' : 'New trip'} onSubmit={submit}>
      <Field label="Where to?" wide><input name="destination" required maxLength={120} defaultValue={trip?.destination} placeholder="City, region or country" /></Field>
      <Field label="You leave"><input name="startDate" type="date" required defaultValue={trip?.startDate} min={trip ? undefined : plusDays(today(), -30)} onChange={(e) => setFrom(e.target.value)} /></Field>
      <Field label="You’re back"><input name="endDate" type="date" required defaultValue={trip?.endDate} min={from || undefined} /></Field>
      <Field label="How many going"><input name="travelers" type="number" min={1} max={100} defaultValue={trip?.travelers || 1} /></Field>
      <Field label="Count money in"><input name="currency" maxLength={3} placeholder="USD" defaultValue={trip?.currency || ''} /></Field>
      <Field label="Call it" wide><input name="name" maxLength={120} defaultValue={trip?.name} placeholder="Leave empty to use the place" /></Field>
      <button className={css.go} disabled={busy || finding}>{finding ? 'Finding it…' : trip ? 'Save the trip' : 'Start the trip'}</button>
    </form>
  );
}
