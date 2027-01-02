'use client';
/**
 * Earth, The Flag Line (approved look, 2026-12-22): a topo sheet with one pink
 * flag per place. This file is the frame and the map room; the rest is in flag/.
 */
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PlaceForm, Tape, VisitCard, VisitForm, WaitingStrip } from './flag/Bits';
import { KITS, download, kitOf, nameOf, pointOf, readPlaces, showDay, showPoint, toCsv, toGeoJson, toGpx, type Place, type Point } from './flag/data';
import { flagFonts } from './flag/flagFonts';
import { KitsRoom } from './flag/Kits';
import { NowHere, UnitSwitch } from './flag/Rail';
import { RecordsRoom } from './flag/Records';
import { ask, useEarth, type Earth } from './flag/useEarth';
import { WatchRoom } from './flag/Watch';
import css from './flag/flag.module.css';

const TopoMap = dynamic(() => import('./flag/TopoMap'), { ssr: false, loading: () => <div className={css.sheet} /> });
const RoomMap = dynamic(() => import('./flag/TopoMap').then((m) => m.RoomMap), { ssr: false });
const ROOMS = [['map', 'Map'], ['places', 'Places'], ['log', 'Field Log'], ['kits', 'Kits'], ['monitoring', 'Monitoring'], ['records', 'Records']] as const;
// On a phone the tabs scroll sideways; keep the open one in sight.
const intoView = (el: HTMLElement | null) => { const row = el?.parentElement; if (el && row && row.scrollWidth > row.clientWidth) row.scrollLeft = el.offsetLeft - row.offsetLeft - 20; };
type Room = (typeof ROOMS)[number][0];

function FindPlace({ onGo }: { onGo: (p: Point, name: string) => void }) {
  const [q, setQ] = useState(''), [hits, setHits] = useState<{ displayName: string; latitude: number; longitude: number }[] | null>(null), [bad, setBad] = useState<string | null>(null);
  const go = async () => {
    if (!q.trim()) return;
    setBad(null); setHits(null);
    try { const r = await ask<{ places: { displayName: string; latitude: number; longitude: number }[] }>('atlas', 'nominatim-geocode', { query: q.trim(), limit: 5 }); setHits(r.places); if (!r.places.length) setBad('Nothing by that name.'); }
    catch { setBad('Place search did not answer. You can still move the map or drop a pin.'); }
  };
  return (
    <form className={css.find} role="search" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <input aria-label="Find a town, park or address" placeholder="Find a town, park or address" value={q} onChange={(e) => setQ(e.target.value)} /><button type="submit">Find</button>
      {(bad || !!hits?.length) && <div className={css.hits}>{bad && <p role="alert">{bad}</p>}{hits?.map((h) => <button key={h.displayName} type="button" onClick={() => { onGo({ lat: h.latitude, lon: h.longitude }, h.displayName.split(',')[0].trim()); setHits(null); setQ(''); }}>{h.displayName}</button>)}</div>}
    </form>
  );
}

function NextVisit({ place }: { place: Place }) {
  const [day, setDay] = useState(''), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  const save = async () => {
    if (!day) { setSaid({ ok: false, text: 'Pick a day and time.' }); return; }
    setBusy(true); setSaid(null);
    try { await ask('calendar', 'events-create', { title: `Visit ${nameOf(place)}`, start: new Date(day).toISOString(), location: pointOf(place) ? showPoint(pointOf(place)) : '', description: place.data.notes ?? '' }); setSaid({ ok: true, text: 'In your calendar.' }); }
    catch { setSaid({ ok: false, text: 'Calendar did not take it. Try again.' }); }
    setBusy(false);
  };
  return (
    <form className={css.next} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label>Next visit<input type="datetime-local" value={day} onChange={(e) => { setDay(e.target.value); setSaid(null); }} /></label><button type="submit" className={css.quiet} disabled={busy}>Add to Calendar</button>
      {said && <p role={said.ok ? 'status' : 'alert'} className={said.ok ? css.good : css.bad}>{said.text} {said.ok && <Link className={css.link} href="/lenses/calendar">Open Calendar</Link>}</p>}
    </form>
  );
}

function PlaceCard({ earth, onEdit, onGone }: { earth: Earth; onEdit: () => void; onGone: () => void }) {
  const p = earth.chosen!, mine = earth.visits.filter((v) => v.data.placeId === p.id), [sure, setSure] = useState(false), [bad, setBad] = useState(false);
  const at = pointOf(p);
  return (
    <section className={css.placeCard} style={{ '--band': kitOf(p.data.kit).band } as React.CSSProperties}>
      <h2 className={css.placeName}>{nameOf(p)}</h2>
      <p className={css.mono}>{showPoint(at)}</p>
      <Tape tied={mine.length > 0} fresh={earth.tied === p.id}>{mine.length ? `${mine.length} ${mine.length === 1 ? 'visit' : 'visits'}, last on ${showDay(mine[0].data.date)}` : 'No visits yet'}</Tape>
      {p.data.notes && <p>{p.data.notes}</p>}
      {sure ? <div className={css.row}><span>{mine.length ? 'Delete this place? Its visits stay in the Field Log.' : 'Delete this place?'}</span><button type="button" className={css.danger} onClick={() => earth.removePlace(p.id).then(() => { earth.choose(null); onGone(); }, () => { setBad(true); setSure(false); })}>Delete</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep it</button></div>
        : <div className={css.row}><button type="button" className={css.link} onClick={onEdit}>Change</button><button type="button" className={css.link} onClick={() => setSure(true)}>Delete</button><Link className={css.link} href={`/lenses/conkay?ask=${encodeURIComponent(`Help me plan work at ${nameOf(p)}${at ? `, ${showPoint(at)}` : ''}.${p.data.notes ? ` Notes: ${p.data.notes}` : ''}`)}`}>Plan it with ConKay</Link></div>}
      {bad && <p className={css.bad} role="alert">It could not be deleted. Try again.</p>}
      <NextVisit key={p.id} place={p} />
    </section>
  );
}

function MapRoom({ earth, goTo, setGoTo, onLog }: { earth: Earth; goTo: Point | null; setGoTo: (p: Point | null) => void; onLog: () => void }) {
  const [mode, setMode] = useState<'here' | 'new' | 'edit'>('here'), [placing, setPlacing] = useState(false), [pin, setPin] = useState<Point | null>(null), [named, setNamed] = useState('');
  const cards = earth.now?.r?.cards;
  const gauges = useMemo(() => (cards?.river.ok ? cards.river.gauges : []), [cards]), quakes = useMemo(() => (cards?.quakes.ok ? cards.quakes.events : []), [cards]);
  const close = () => { setMode('here'); setPlacing(false); setPin(null); setNamed(''); };
  // A search hit moves the map when it loads, and always fills the New place form, so it works without the 3D map.
  const found = (p: Point, name: string) => { setGoTo(p); setPin(p); setNamed(name); setPlacing(false); if (mode !== 'edit') setMode('new'); };
  const side = useRef<HTMLDivElement>(null);
  // On a phone the button sits below the map, so bring the map to the finger.
  const dropPin = () => { side.current?.scrollIntoView?.({ block: 'nearest' }); setPlacing(true); if (mode === 'here') setMode('new'); };
  return (
    <div className={css.mapRoom}>
      <div className={css.mapSide} ref={side}>
        <TopoMap stakes={earth.stakes} chosen={earth.chosen?.id ?? null} fresh={earth.tied} gauges={gauges} quakes={quakes} placing={placing} pin={pin} goTo={goTo} us={earth.units === 'us'} onPin={(p) => { setPin(p); setPlacing(false); if (mode === 'here') setMode('new'); }} onChoose={(id) => { close(); setGoTo(null); earth.choose(id); }} />
        <FindPlace onGo={found} />
        {placing && <p className={css.placing} role="status">Tap the map where the place is. <button type="button" onClick={() => setPlacing(false)}>Cancel</button></p>}
      </div>
      <aside className={css.rail} aria-label="Chosen place">
        {mode !== 'here' ? <div className={css.placeCard}><h2>{mode === 'edit' ? 'Change place' : 'New place'}</h2><PlaceForm earth={earth} place={mode === 'edit' ? earth.chosen! : undefined} pin={pin} named={mode === 'edit' ? undefined : named} onPin={(p) => { setPin(p); setGoTo(p); }} onDropPin={dropPin} onDone={() => { close(); setGoTo(null); }} onCancel={close} /></div>
          : earth.chosen ? <><PlaceCard earth={earth} onEdit={() => setMode('edit')} onGone={() => setGoTo(null)} /><div className={css.railTop}><h2>Now, here</h2><UnitSwitch earth={earth} /><button type="button" className={css.link} disabled={earth.asking} onClick={() => void earth.refresh()}>{earth.asking ? 'Reading' : 'Refresh'}</button></div><NowHere earth={earth} /></>
            : <div className={css.placeCard}><h2>{earth.places.length ? 'Pick a flag' : 'Flag your first place'}</h2><p>{earth.places.length ? 'Choose a flag on the map or from the list to see what is happening there.' : 'A creek, a trailhead, a stand of oak. See its weather, air, rivers, earthquakes and tides, and keep a log of every visit.'}</p>
              {!!earth.places.length && <ul className={css.pick}>{earth.places.map((p) => <li key={p.id}><button type="button" className={css.placeName} style={{ '--band': kitOf(p.data.kit).band } as React.CSSProperties} onClick={() => { setGoTo(null); earth.choose(p.id); }}><i />{nameOf(p)}</button></li>)}</ul>}</div>}
        {mode === 'here' && <div className={css.railFoot}><button type="button" className={earth.chosen ? css.quiet : css.go} onClick={dropPin}>Drop a pin</button><button type="button" className={css.quiet} onClick={() => setMode('new')}>Type it in</button></div>}
      </aside>
      <div className={css.drawer}>
        <div><h2>Field log</h2><button type="button" className={css.link} onClick={onLog}>{earth.visits.length > 1 ? `All ${earth.visits.length} visits` : 'Open the log'}</button></div>
        {earth.visits.length ? <ul>{earth.visits.slice(0, 6).map((v) => <li key={v.id}><button type="button" onClick={() => { setGoTo(null); earth.choose(v.data.placeId); }} style={{ '--band': kitOf(v.data.kit).band } as React.CSSProperties}><time>{showDay(v.data.date)}</time><strong className={css.placeName}>{v.data.placeName}</strong><span>{v.data.notes}</span></button></li>)}</ul> : <p className={css.hint}>Visits you log show here, newest first.</p>}
      </div>
    </div>
  );
}

function PlacesRoom({ earth, onShow }: { earth: Earth; onShow: (p: Place) => void }) {
  const [q, setQ] = useState(''), [kit, setKit] = useState(''), [sort, setSort] = useState<'name' | 'visit' | 'new'>('name'), [editing, setEditing] = useState<string | null>(null), [said, setSaid] = useState<string | null>(null), [asking, setAsking] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const last = (p: Place) => earth.visits.find((v) => v.data.placeId === p.id)?.data.date ?? '';
  const rows = earth.places.filter((p) => (!kit || p.data.kit === kit) && `${nameOf(p)} ${p.data.notes ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (sort === 'name' ? nameOf(a).localeCompare(nameOf(b)) : sort === 'visit' ? last(b).localeCompare(last(a)) : b.createdAt.localeCompare(a.createdAt)));
  const bring = async (f: File) => {
    setSaid('Reading the file.');
    let found; try { found = readPlaces(await f.text()); } catch { setSaid('That file could not be read. Use GPX or GeoJSON.'); return; }
    const have = new Set(earth.places.map((p) => `${nameOf(p)}@${pointOf(p)?.lat},${pointOf(p)?.lon}`)), fresh = found.filter((p) => !have.has(`${p.name}@${p.lat},${p.lon}`)).slice(0, 200);
    let done = 0;
    try { for (const p of fresh) { await earth.savePlace(p); done++; } } catch { /* the count below says how far it got */ }
    setSaid(!found.length ? 'No named points in that file.' : `${done} of ${found.length} places added.${found.length - fresh.length ? ` ${found.length - fresh.length} skipped: already here, or past 200 at once.` : ''}${done < fresh.length ? ' The rest did not reach the server.' : ''}`);
  };
  return (
    <div className={css.room}>
      <div className={css.roomTop}>
        <input type="search" aria-label="Search places" placeholder="Search places" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="min-h-11" aria-label="Kit" value={kit} onChange={(e) => setKit(e.target.value)}><option value="">Every kit</option>{KITS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
        <select className="min-h-11" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="name">By name</option><option value="visit">Last visited</option><option value="new">Newest</option></select>
        <div className={css.row}><button type="button" className={css.quiet} onClick={() => file.current?.click()}>Import</button><button type="button" className={css.quiet} disabled={!earth.places.length} onClick={() => download('earth-places.gpx', toGpx(earth.places), 'application/gpx+xml')}>Export GPX</button><button type="button" className={css.quiet} disabled={!earth.places.length} onClick={() => download('earth.geojson', toGeoJson(earth.places, earth.visits), 'application/geo+json')}>Export GeoJSON</button></div>
        <input ref={file} type="file" hidden accept=".gpx,.geojson,.json" aria-label="Places file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void bring(f); }} />
      </div>
      {said && <p role="status" className={css.hint}>{said}</p>}
      <div className={css.twoCol}>
        <div className={css.fillCol}><ul className={css.places}>{rows.map((p) => <li key={p.id} style={{ '--band': kitOf(p.data.kit).band } as React.CSSProperties}>
          {editing === p.id ? <PlaceForm earth={earth} place={p} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} /> : <>
            <div><h2 className={css.placeName}>{nameOf(p)}</h2><p className={css.mono}>{showPoint(pointOf(p))}</p>{p.data.notes && <p>{p.data.notes}</p>}</div>
            <Tape tied={!!last(p)}>{last(p) ? showDay(last(p)) : 'No visits yet'}</Tape>
            {asking === p.id
              ? <div className={css.row}><span>Delete {nameOf(p)}? Its visits stay in the Field Log.</span><button type="button" className={css.danger} onClick={() => earth.removePlace(p.id).then(() => { setAsking(null); setSaid('Place deleted.'); }, () => { setAsking(null); setSaid('It could not be deleted. Try again.'); })}>Delete</button><button type="button" className={css.link} onClick={() => setAsking(null)}>Keep it</button></div>
              : <div className={css.row}><button type="button" className={css.link} onClick={() => onShow(p)}>Open on the map</button><button type="button" className={css.link} onClick={() => setEditing(p.id)}>Change</button><button type="button" className={css.link} onClick={() => setAsking(p.id)}>Delete</button></div>}</>}
        </li>)}{!rows.length && <li className={css.none}>{earth.places.length ? 'No place matches.' : 'No places yet. Add one here, drop a pin on the map, or import a GPX or GeoJSON file.'}</li>}</ul><RoomMap earth={earth} /></div>
        <div className={css.card}><h2>New place</h2><PlaceForm key={earth.places.length} earth={earth} onDone={() => setSaid('Place saved.')} /></div>
      </div>
    </div>
  );
}

function LogRoom({ earth }: { earth: Earth }) {
  const [q, setQ] = useState(''), [place, setPlace] = useState(''), [old, setOld] = useState(false), [said, setSaid] = useState<string | null>(null);
  const rows = earth.visits.filter((v) => (!place || v.data.placeId === place) && `${v.data.placeName} ${v.data.notes} ${v.data.readingLabel ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  if (old) rows.reverse();
  return (
    <div className={css.room}><div className={css.twoCol}>
      <div className={css.fillCol}>
        <div className={css.roomTop}><input type="search" aria-label="Search visits" placeholder="Search visits" value={q} onChange={(e) => setQ(e.target.value)} /><select className="min-h-11" aria-label="Show visits from" value={place} onChange={(e) => setPlace(e.target.value)}><option value="">Every place</option>{earth.places.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}</select><button type="button" className={css.quiet} onClick={() => setOld(!old)}>{old ? 'Oldest first' : 'Newest first'}</button><button type="button" className={css.quiet} disabled={!earth.visits.length} onClick={() => download('earth-field-log.csv', toCsv(earth.places, earth.visits), 'text/csv')}>Export CSV</button></div>
        <ul className={css.visits}>
          {earth.waiting.map((w) => <li key={w.key} className={css.visit}><time>{showDay(w.data.date)}</time><div><strong>{w.data.placeName}</strong><p>{w.data.notes}</p><Tape tied={false}>On this device only</Tape><button type="button" className={css.link} onClick={() => earth.dropWaiting(w.key)}>Throw this away</button></div></li>)}
          {rows.map((v) => <VisitCard key={v.id} earth={earth} v={v} />)}{!rows.length && <li className={css.none}>{earth.visits.length ? 'No visit matches.' : 'No visits yet.'}</li>}
        </ul>
        <RoomMap earth={earth} />
      </div>
      <div className={`${css.card} ${css.first}`}><h2>Log a visit</h2>{earth.places.length ? <VisitForm earth={earth} onDone={(how) => setSaid(how === 'saved' ? 'Saved. The tape is tied.' : 'No connection. It is on this device and saves when you are back.')} /> : <p>Save a place first, then log your visits to it.</p>}{said && <p role="status" className={css.good}>{said}</p>}</div>
    </div></div>
  );
}

export function FlagLine() {
  const earth = useEarth();
  const [room, setRoom] = useState<Room>('map'), [goTo, setGoTo] = useState<Point | null>(null);
  useEffect(() => { // the address says which room is open, so a link or a reload lands on it
    const read = () => { const r = new URLSearchParams(window.location.search).get('room'); setRoom(ROOMS.find(([id]) => id === r)?.[0] ?? 'map'); };
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  const open = (r: Room) => { setRoom(r); const u = new URL(window.location.href); u.searchParams.set('room', r); window.history.pushState(null, '', u); };
  return (
    <div className={`${css.earth} ${flagFonts}`} data-flag-line>
      <div className={css.rooms}><div role="tablist" aria-label="Earth rooms">{ROOMS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={room === id} ref={room === id ? intoView : undefined} onClick={() => open(id)}>{label}</button>)}</div><button type="button" className={css.go} onClick={() => open('log')}>Log a visit</button></div>
      <WaitingStrip earth={earth} />
      {earth.failed && <p className={css.waiting} role="alert">Your places could not be loaded. <button type="button" className={css.quiet} onClick={earth.reload}>Try again</button></p>}
      {room === 'map' && <MapRoom earth={earth} goTo={goTo} setGoTo={setGoTo} onLog={() => open('log')} />}
      {room === 'places' && <PlacesRoom earth={earth} onShow={(p) => { setGoTo(null); earth.choose(p.id); open('map'); }} />}
      {room === 'log' && <LogRoom earth={earth} />}
      {room === 'kits' && <KitsRoom earth={earth} map={<RoomMap earth={earth} />} />}
      {room === 'monitoring' && <WatchRoom earth={earth} map={<RoomMap earth={earth} />} />}
      {room === 'records' && <RecordsRoom />}
    </div>
  );
}
export default FlagLine;
