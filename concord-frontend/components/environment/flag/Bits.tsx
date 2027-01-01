'use client';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { KITS, kitOf, nameOf, pointOf, readPoint, showDay, type KitId, type Place, type Point, type Visit, type VisitData } from './data';
import type { Earth } from './useEarth';
import css from './flag.module.css';

/** Pink tape, knotted only once the server has a visit. Until then the strip hangs loose. */
export function Tape({ tied, fresh, children }: { tied: boolean; fresh?: boolean; children: ReactNode }) {
  return <span className={css.tape} data-tied={tied || undefined} data-fresh={fresh || undefined}><svg viewBox="0 0 26 20" aria-hidden="true"><path d="M5 1v18" />{tied ? <><path d="M5 6l15-3-3 4 4 3-16 1z" /><circle cx="6" cy="8" r="2.6" /></> : <path d="M5 7c5 0 5 5 9 5s4-3 8-2" />}</svg><span>{children}</span></span>;
}
export function Field({ label, bad, hint, children }: { label: string; bad?: string | null; hint?: string; children: (p: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  return <div className={css.field}><label htmlFor={id}>{label}</label>{children({ id, ...(bad ? { 'aria-invalid': true as const } : {}), ...(bad || hint ? { 'aria-describedby': `${id}-n` } : {}) })}{(bad || hint) && <p id={`${id}-n`} className={bad ? css.bad : css.hint} role={bad ? 'alert' : undefined}>{bad ?? hint}</p>}</div>;
}
export function KitPick({ value, onChange }: { value?: KitId; onChange: (k: KitId) => void }) {
  return <fieldset className={css.kits}><legend>Kit</legend>{KITS.map((k) => <button key={k.id} type="button" aria-pressed={value === k.id} onClick={() => onChange(k.id)} style={{ '--band': k.band } as React.CSSProperties}><i />{k.label}</button>)}</fieldset>;
}

export function PlaceForm({ earth, place, pin, named, onPin, onDone, onCancel, onDropPin }: { earth: Earth; place?: Place; pin?: Point | null; named?: string; onPin?: (p: Point | null) => void; onDone: (id: string) => void; onCancel?: () => void; onDropPin?: () => void }) {
  const start = pointOf(place);
  const [name, setName] = useState(place ? nameOf(place) : (named ?? ''));
  // A place found by search fills in its name, as a pin fills in the point.
  useEffect(() => { if (named && !place) setName(named); }, [named, place]);
  const [kit, setKit] = useState<KitId>(place?.data.kit ?? 'air-water');
  const [lat, setLat] = useState(start ? String(start.lat) : ''), [lon, setLon] = useState(start ? String(start.lon) : '');
  const [notes, setNotes] = useState(place?.data.notes ?? '');
  const [bad, setBad] = useState<{ field: 'name' | 'lat' | 'lon' | 'all'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (pin) { setLat(String(pin.lat)); setLon(String(pin.lon)); setBad(null); } }, [pin]);
  const locate = () => {
    if (!navigator.geolocation) { setBad({ field: 'all', text: 'This browser cannot share a location. Drop a pin or type the coordinates.' }); return; }
    navigator.geolocation.getCurrentPosition((g) => { const p = { lat: Number(g.coords.latitude.toFixed(6)), lon: Number(g.coords.longitude.toFixed(6)) }; setLat(String(p.lat)); setLon(String(p.lon)); onPin?.(p); }, () => setBad({ field: 'all', text: 'Your location was not shared. Drop a pin or type the coordinates.' }), { timeout: 10000 });
  };
  const save = async () => {
    if (!name.trim()) { setBad({ field: 'name', text: 'Give the place a name.' }); return; }
    const at = readPoint(lat, lon);
    if ('error' in at) { setBad({ field: at.field, text: at.error }); return; }
    setBad(null); setBusy(true);
    try { onDone(await earth.savePlace({ name: name.trim(), kit, lat: at.point?.lat ?? null, lon: at.point?.lon ?? null, notes: notes.trim() }, place?.id)); }
    catch { setBad({ field: 'all', text: 'That did not reach the server, so nothing was saved. Try again.' }); }
    setBusy(false);
  };
  const of = (f: string) => (bad?.field === f ? bad.text : null);
  return (
    <form className={css.form} aria-label={place ? 'Change this place' : 'New place'} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label="Place name" bad={of('name')}>{(p) => <input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="The creek behind the school" />}</Field>
      <KitPick value={kit} onChange={setKit} />
      <div className={css.pair}>
        <Field label="Latitude" bad={of('lat')}>{(p) => <input {...p} className={css.mono} inputMode="text" value={lat} onChange={(e) => setLat(e.target.value)} />}</Field>
        <Field label="Longitude" bad={of('lon')}>{(p) => <input {...p} className={css.mono} inputMode="text" value={lon} onChange={(e) => setLon(e.target.value)} />}</Field>
      </div>
      <div className={css.row}><button type="button" className={css.quiet} onClick={locate}>Use my location</button>{onDropPin && <button type="button" className={css.quiet} onClick={onDropPin}>Drop a pin</button>}</div>
      <Field label="Notes (optional)">{(p) => <textarea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
      {of('all') && <p className={css.bad} role="alert">{of('all')}</p>}
      <div className={css.row}><button type="submit" className={css.go} disabled={busy}>{busy ? 'Saving' : place ? 'Save changes' : 'Save place'}</button>{onCancel && <button type="button" className={css.link} onClick={onCancel}>Cancel</button>}</div>
    </form>
  );
}

export function VisitForm({ earth, visit, onDone, onCancel }: { earth: Earth; visit?: Visit; onDone?: (how: 'saved' | 'waiting') => void; onCancel?: () => void }) {
  const [placeId, setPlaceId] = useState(visit?.data.placeId ?? earth.chosen?.id ?? (earth.places.length === 1 ? earth.places[0].id : ''));
  const [d, setD] = useState<Pick<VisitData, 'date' | 'notes' | 'readingLabel' | 'readingValue' | 'readingUnit'>>(() => visit ? { ...visit.data } : { date: new Date().toLocaleDateString('en-CA'), notes: '' });
  const [bad, setBad] = useState<{ field: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const chosenId = earth.chosen?.id;
  useEffect(() => { if (!visit && chosenId) setPlaceId(chosenId); }, [visit, chosenId]);
  const set = (k: keyof typeof d) => (e: { target: { value: string } }) => setD((v) => ({ ...v, [k]: e.target.value }));
  const save = async () => {
    const place = earth.places.find((p) => p.id === placeId);
    if (!place && !visit) { setBad({ field: 'place', text: 'Pick the place you visited.' }); return; }
    if (!d.date) { setBad({ field: 'date', text: 'Pick the day.' }); return; }
    if (!d.notes.trim()) { setBad({ field: 'notes', text: 'Write what you saw.' }); return; }
    if (!!d.readingLabel?.trim() !== !!d.readingValue?.trim()) { setBad({ field: 'reading', text: 'A reading needs both what it is and its value.' }); return; }
    setBad(null); setBusy(true);
    const data = { date: d.date, notes: d.notes.trim(), readingLabel: d.readingLabel?.trim() || undefined, readingValue: d.readingValue?.trim() || undefined, readingUnit: d.readingUnit?.trim() || undefined };
    try {
      if (visit) { await earth.updateVisit(visit, data); onDone?.('saved'); }
      else { const how = await earth.saveVisit(place!, { ...data, kit: place!.data.kit }); earth.choose(place!.id); setD({ date: d.date, notes: '', readingLabel: d.readingLabel, readingUnit: d.readingUnit, readingValue: '' }); onDone?.(how); }
    } catch (e) { setBad({ field: 'all', text: visit ? 'That change did not reach the server. Try again.' : (e as Error).message }); }
    setBusy(false);
  };
  const of = (f: string) => (bad?.field === f ? bad.text : null);
  return (
    <form className={css.form} aria-label={visit ? 'Change this visit' : 'Log a visit'} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className={css.pair}>
        {visit ? <div className={css.field}><span>Place</span><strong>{visit.data.placeName}</strong></div> : <Field label="Place" bad={of('place')}>{(p) => <select {...p} value={placeId} onChange={(e) => setPlaceId(e.target.value)}><option value="">Pick a place</option>{earth.places.map((x) => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}</select>}</Field>}
        <Field label="Day" bad={of('date')}>{(p) => <input {...p} type="date" value={d.date} onChange={set('date')} />}</Field>
      </div>
      <Field label="What you saw" bad={of('notes')}>{(p) => <textarea {...p} rows={3} value={d.notes} onChange={set('notes')} placeholder="Water clear and low. New flagging on the north stake." />}</Field>
      <div className={css.three}>
        <Field label="Reading (optional)" bad={of('reading')}>{(p) => <input {...p} value={d.readingLabel ?? ''} onChange={set('readingLabel')} placeholder="Stream depth" />}</Field>
        <Field label="Value">{(p) => <input {...p} className={css.mono} value={d.readingValue ?? ''} onChange={set('readingValue')} />}</Field>
        <Field label="Unit">{(p) => <input {...p} value={d.readingUnit ?? ''} onChange={set('readingUnit')} placeholder="cm" />}</Field>
      </div>
      {of('all') && <p className={css.bad} role="alert">{of('all')}</p>}
      <div className={css.row}><button type="submit" className={css.go} disabled={busy}>{busy ? 'Saving' : visit ? 'Save changes' : 'Save visit'}</button>{onCancel && <button type="button" className={css.link} onClick={onCancel}>Cancel</button>}</div>
    </form>
  );
}

export function VisitCard({ earth, v }: { earth: Earth; v: Visit }) {
  const [mode, setMode] = useState<'read' | 'edit' | 'delete'>('read');
  const [bad, setBad] = useState(false);
  if (mode === 'edit') return <li className={css.visit}><VisitForm earth={earth} visit={v} onDone={() => setMode('read')} onCancel={() => setMode('read')} /></li>;
  return (
    <li className={css.visit} style={{ '--band': kitOf(v.data.kit).band } as React.CSSProperties}>
      <time dateTime={v.data.date}>{showDay(v.data.date)}</time>
      <div>
        <strong>{v.data.placeName}</strong>
        <p>{v.data.notes}</p>
        {v.data.readingLabel && <p className={css.reading}>{v.data.readingLabel} <b>{v.data.readingValue} {v.data.readingUnit}</b></p>}
        {mode === 'delete' ? <div className={css.row}><span>Delete this visit?</span><button type="button" className={css.danger} onClick={() => earth.removeVisit(v.id).catch(() => { setBad(true); setMode('read'); })}>Delete</button><button type="button" className={css.link} onClick={() => setMode('read')}>Keep it</button></div>
          : <div className={css.row}><button type="button" className={css.link} onClick={() => setMode('edit')}>Change</button><button type="button" className={css.link} onClick={() => setMode('delete')}>Delete</button>{bad && <span className={css.bad} role="alert">It could not be deleted. Try again.</span>}</div>}
      </div>
    </li>
  );
}
export function WaitingStrip({ earth }: { earth: Earth }) {
  if (!earth.waiting.length) return null;
  return (
    <div className={css.waiting} role="status">
      <Tape tied={false}>{earth.waiting.length === 1 ? 'One visit is' : `${earth.waiting.length} visits are`} on this device only. {earth.waiting.length === 1 ? 'It saves' : 'They save'} when you have a connection.</Tape>
      <button type="button" className={css.quiet} onClick={() => void earth.send()}>Send now</button>
    </div>
  );
}
