'use client';
import { useState } from 'react';
import { MapPin } from 'lucide-react';
import { parsePlace, saveEcoPlace } from './eco-place';

/** Asked for when the browser won't share a location. Saving it updates every Eco card. */
export function EcoPlacePicker({ what = 'readings' }: { what?: string }) {
  const [latText, setLatText] = useState('');
  const [lngText, setLngText] = useState('');
  const place = parsePlace(latText, lngText);
  return (
    <form
      className="space-y-2 text-xs"
      onSubmit={(e) => { e.preventDefault(); if (place) saveEcoPlace(place); }}
    >
      <p className="flex items-center gap-1.5 text-gray-300">
        <MapPin className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
        Your location isn&apos;t available. Enter a latitude and longitude to see {what}.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <input aria-label="Latitude" type="number" step="any" value={latText} onChange={(e) => setLatText(e.target.value)} placeholder="Latitude, e.g. 41.70" className="w-36 rounded border border-white/10 bg-black/40 px-2 py-1 text-white" />
        <input aria-label="Longitude" type="number" step="any" value={lngText} onChange={(e) => setLngText(e.target.value)} placeholder="Longitude, e.g. -73.92" className="w-36 rounded border border-white/10 bg-black/40 px-2 py-1 text-white" />
        <button type="submit" disabled={!place} className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-emerald-200 disabled:opacity-50">Use this place</button>
      </div>
    </form>
  );
}
