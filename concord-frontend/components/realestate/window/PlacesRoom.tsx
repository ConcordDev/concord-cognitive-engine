'use client';

/** Where the homes are. An address goes to OpenStreetMap only when you ask for a pin. */
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { Card, many, nameOf, run, type Home, type RoomProps } from './kit';
import css from './window.module.css';

const MapView = dynamic(() => import('@/components/common/MapView'), { ssr: false, loading: () => <p className={css.hint}>Opening the map…</p> });

export default function PlacesRoom({ w, money, act, busy, go }: RoomProps) {
  const [area, setArea] = useState('');
  const homes = useMemo(() => w.places.filter((h) => !area || (h.area || 'Area not recorded') === area), [w.places, area]);
  const pins = useMemo(() => homes.filter((h) => h.lat != null && h.lng != null).map((h) => ({ lat: h.lat!, lng: h.lng!, label: `${nameOf(h)}${h.price ? `, ${money(h.price)}` : ''}` })), [homes, money]);
  const lost = homes.filter((h) => h.lat == null);
  const find = (list: Home[]) => void act(async () => {
    const missed: string[] = [];
    let found = 0;
    for (const h of list) {
      try { await run('place-find', { id: h.id }); found++; }
      catch (e) {
        const why = (e as Error).message;
        if (list.length === 1 || (!found && !/does not know/.test(why))) throw e;
        if (!/does not know/.test(why)) return `${found} of ${list.length} found. ${why}`; // the service stopped, the addresses may be fine
        missed.push(nameOf(h));
      }
    }
    return missed.length ? `${found} of ${list.length} found. Not known to OpenStreetMap: ${missed.join(', ')}. Check the address or add the town.` : `${many(found, 'home')} on the map. Check each pin is in the right place.`;
  });
  return (
    <div className={css.map}>
      <Card title="On the map" className={css.mapCard} aside={w.byArea.length > 1 ? <select aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}><option value="">Every area</option>{w.byArea.map((a) => <option key={a.area} value={a.area}>{a.area} ({a.count})</option>)}</select> : undefined}>
        {pins.length ? <MapView className={css.mapView} markers={pins} onMarkerClick={(m) => { const h = homes.find((x) => x.lat === m.lat && x.lng === m.lng); if (h) go('listings', h.id); }} /> : <p className={css.hint}>{w.places.length ? 'No home here has a pin yet. Find one from the list.' : 'Add a home first, then find it on the map.'}</p>}
      </Card>
      <Card title={many(homes.length, 'home')} aside={lost.length > 1 ? <button type="button" className={css.main} disabled={busy} onClick={() => find(lost)}>{busy ? 'Looking…' : `Find all ${lost.length}`}</button> : undefined}>
        <ul className={css.list}>{homes.map((h) => (
          <li key={h.id}>
            <div><button type="button" className={css.name} onClick={() => go('listings', h.id)}>{nameOf(h)}</button><small>{h.foundAs || [h.address, h.city].filter(Boolean).join(', ')}</small></div>
            {h.lat == null ? <button type="button" className={css.btn} disabled={busy} aria-label={`Find ${nameOf(h)} on the map`} onClick={() => find([h])}>Find it</button> : <button type="button" className={css.link} disabled={busy} aria-label={`Remove the pin for ${nameOf(h)}`} onClick={() => void act(async () => { await run('place-find', { id: h.id, clear: true }); return 'Pin removed.'; })}>Wrong spot</button>}
          </li>))}</ul>
        {lost.length > 0 && <p className={css.foot}>Finding a home sends its address to OpenStreetMap, nothing else.</p>}
      </Card>
    </div>
  );
}
