'use client';

import { useState, type FormEvent } from 'react';
import { Field, num, plusDays, run, today, type Board, type Kind, type Place } from './kit';
import css from './box.module.css';

/** What, when and where. A new event is asked which place is meant before it goes on a map. */
export default function EventForm({ b, isNew, sample, busy, onSave }: { b: Board | null; isNew?: boolean; sample: boolean; busy: boolean; onSave: (input: Record<string, unknown>) => Promise<unknown> }) {
  const e = isNew ? null : b?.event, [kind, setKind] = useState<Kind>(e?.kind || 'party'), [asked, setAsked] = useState<{ input: Record<string, unknown>; places: Place[] } | null>(null), [finding, setFinding] = useState(false), [start, setStart] = useState(e?.start || '');
  const submit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault(); const f = new FormData(ev.currentTarget), input: Record<string, unknown> = { kind, name: f.get('name'), day: f.get('day') || null, start: f.get('start') || null, end: f.get('end') || null, venue: f.get('venue'), address: f.get('address'), places: num(f.get('places')), host: f.get('host'), ...(e ? {} : { starter: f.get('starter') === 'on' }) };
    if (e) Object.assign(input, { replyBy: f.get('replyBy') || null, queueOn: f.get('queueOn') === 'on', shift: f.get('shift') === 'on' });
    const where = [input.venue, input.address].filter(Boolean).join(', '), same = e && (e.venue || '') === input.venue && (e.address || '') === input.address;
    if (sample || !input.address || (same && e.place)) { await onSave(input); return; }
    setFinding(true); const places = await run<{ places: Place[] }>('box-find-place', { q: where }).then((r) => (r.places.length ? r.places : run<{ places: Place[] }>('box-find-place', { q: input.address }).then((x) => x.places)), () => []); setFinding(false);
    if (places.length) setAsked({ input, places }); else await onSave({ ...input, place: null });
  };
  const which = asked && <div className={css.pick}><p><b>Which one is it?</b> Guests get a map and directions to the one you choose.</p><ul>{asked.places.map((p) => <li key={`${p.lat}${p.lng}`}><button type="button" disabled={busy} onClick={() => void onSave({ ...asked.input, place: p })}>{p.label}</button></li>)}</ul>
    <div className={css.row}><button type="button" className={css.link} disabled={busy} onClick={() => void onSave({ ...asked.input, place: null })}>None of these, save without a map</button><button type="button" className={css.link} onClick={() => setAsked(null)}>Go back</button></div></div>;
  return (<>{which}
    <form hidden={!!asked} className={css.slip} aria-label={e ? 'Change the event' : 'New event'} onSubmit={submit}>
      <div className={css.kinds} role="group" aria-label="What kind of event" data-wide>{Object.entries(b?.kinds || {}).map(([k, v]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k as Kind)}>{v.name}</button>)}</div>
      <Field label="Its name" wide><input name="name" required maxLength={120} defaultValue={e?.name} /></Field>
      <Field label="Day"><input name="day" type="date" defaultValue={e?.day || ''} min={e ? undefined : plusDays(today(), -1)} /></Field>
      <Field label="Starts"><input name="start" type="time" value={start} onChange={(x) => setStart(x.target.value)} /></Field>
      <Field label="Ends"><input name="end" type="time" defaultValue={e?.end || ''} /></Field>
      <Field label="How many places"><input name="places" type="number" min={1} max={100000} placeholder="No limit" defaultValue={e?.places || ''} /></Field>
      <Field label="Venue, or “our house”" wide><input name="venue" maxLength={200} defaultValue={e?.venue || ''} /></Field>
      <Field label="Address, for the map" wide><input name="address" maxLength={300} defaultValue={e?.address || ''} /></Field>
      <Field label="Who it’s from" wide><input name="host" maxLength={120} defaultValue={e?.host || ''} placeholder="The names guests know" /></Field>
      {!e && <label className={css.tick} data-wide><input type="checkbox" name="starter" />Start with a typical plan for a {(b?.kinds?.[kind]?.name || 'event').toLowerCase()}: a run of show and a to-do list you can change</label>}
      {e && <><Field label="Reply by"><input name="replyBy" type="date" defaultValue={e.replyBy || ''} max={e.day || undefined} /></Field>
        <label className={css.tick} data-wide><input type="checkbox" name="queueOn" defaultChecked={e.queueOn} />Keep a waiting list when it’s full</label>
        {e.start && start && start !== e.start && b!.show.length > 0 && <label className={css.tick} data-wide><input type="checkbox" name="shift" defaultChecked />Move the whole run of show with the start</label>}</>}
      <button type="submit" className={css.go} disabled={busy || finding}>{finding ? 'Finding it…' : e ? 'Save the event' : 'Open the box office'}</button>
    </form></>
  );
}
