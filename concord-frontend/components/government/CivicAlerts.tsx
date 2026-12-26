'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Bell, Loader2, MapPin } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';

export interface CivicAlert {
  id: string;
  category: 'weather' | 'amber' | 'fire' | 'public_health' | 'civil' | 'evacuation' | 'other';
  severity: 'extreme' | 'severe' | 'moderate' | 'minor';
  title: string;
  summary: string;
  area: string;
  issuedAt: string;
  expiresAt?: string;
  source: string;
  url?: string;
}

/** Where alerts were last read for, kept on this device. */
export const PLACE_KEY = 'government-alerts-place';
type Coords = { lat: number; lng: number };

function readSavedPlace(): Coords | null {
  try {
    const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null') as Partial<Coords> | null;
    if (p && Number.isFinite(p.lat) && Number.isFinite(p.lng)) return { lat: Number(p.lat), lng: Number(p.lng) };
  } catch { /* private window */ }
  return null;
}

/**
 * Alerts are for a place the person chose: their device location, or a point
 * they typed. There is no stand-in city. When the location can't be read the
 * panel asks for one instead of showing another city's alerts.
 */
export function CivicAlerts() {
  const [coords, setCoords] = useState<Coords | null>(null);
  const [source, setSource] = useState<'device' | 'typed' | null>(null);
  const [needPlace, setNeedPlace] = useState(false);
  const [latText, setLatText] = useState('');
  const [lngText, setLngText] = useState('');
  const [alerts, setAlerts] = useState<CivicAlert[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const saved = readSavedPlace();
    if (saved) { setCoords(saved); setSource('typed'); return; }
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setNeedPlace(true); return; }
    let settled = false;
    const giveUp = () => { if (!settled) { settled = true; setNeedPlace(true); } };
    const watchdog = setTimeout(giveUp, 6000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (settled) return;
        settled = true;
        setSource('device');
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      giveUp,
      { maximumAge: 5 * 60 * 1000, timeout: 5000 },
    );
    return () => clearTimeout(watchdog);
  }, []);

  useEffect(() => {
    if (!coords) return;
    let live = true;
    setLoading(true);
    setFailed(false);
    (async () => {
      try {
        const res = await lensRun({
          domain: 'government', action: 'alerts-current', input: { lat: coords.lat, lng: coords.lng },
        });
        const result = res.data?.result as { alerts?: CivicAlert[]; source?: string } | undefined;
        if (!live) return;
        // The server answers source "fallback" with no alerts when the weather service didn't respond.
        if (!res.data?.ok || result?.source === 'fallback') { setAlerts([]); setFailed(true); }
        else setAlerts(result?.alerts || []);
      } catch (e) {
        console.error('[Alerts] failed', e);
        if (live) { setAlerts([]); setFailed(true); }
      } finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [coords]);

  const lat = Number(latText), lng = Number(lngText);
  const typedOk = latText.trim() !== '' && lngText.trim() !== '' && Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  function applyTyped() {
    if (!typedOk) return;
    try { localStorage.setItem(PLACE_KEY, JSON.stringify({ lat, lng })); } catch { /* not remembered */ }
    setSource('typed');
    setNeedPlace(false);
    setCoords({ lat, lng });
  }
  function changePlace() {
    try { localStorage.removeItem(PLACE_KEY); } catch { /* nothing kept */ }
    setLatText(coords ? String(coords.lat) : '');
    setLngText(coords ? String(coords.lng) : '');
    setNeedPlace(true);
  }

  const sev: Record<CivicAlert['severity'], string> = {
    extreme: 'bg-red-500/20 text-red-300 border-red-500/40',
    severe: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
    moderate: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40',
    minor: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
  };


  return (
    <div className="bg-[#0d1117] border border-cyan-500/20 rounded-lg overflow-hidden">
      <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
        <Bell className="w-4 h-4 text-cyan-400" />
        <span className="text-xs uppercase font-semibold text-gray-300 tracking-wider">Civic alerts</span>
        {coords && !needPlace && (
          <button type="button" onClick={changePlace} className="ml-auto text-[10px] text-gray-400 hover:text-gray-200 inline-flex items-center gap-1" title="Change place">
            <MapPin className="w-3 h-3" />
            {source === 'device' ? 'Your location' : 'Your place'} · {coords.lat.toFixed(2)}, {coords.lng.toFixed(2)}
          </button>
        )}
      </header>
      <div className="max-h-96 overflow-y-auto">
        {needPlace ? (
          <form className="px-4 py-6 space-y-3 text-xs" onSubmit={(e) => { e.preventDefault(); applyTyped(); }}>
            <p className="text-gray-300">Your location isn&apos;t available. Enter the latitude and longitude you want alerts for (US only).</p>
            <div className="flex flex-wrap gap-2">
              <label className="flex flex-col gap-1 text-gray-400">Latitude
                <input aria-label="Latitude" type="number" step="any" value={latText} onChange={(e) => setLatText(e.target.value)} placeholder="e.g. 41.70" className="w-32 rounded border border-white/10 bg-black/40 px-2 py-1 text-white" />
              </label>
              <label className="flex flex-col gap-1 text-gray-400">Longitude
                <input aria-label="Longitude" type="number" step="any" value={lngText} onChange={(e) => setLngText(e.target.value)} placeholder="e.g. -73.92" className="w-32 rounded border border-white/10 bg-black/40 px-2 py-1 text-white" />
              </label>
            </div>
            <button type="submit" disabled={!typedOk} className="rounded border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-cyan-200 disabled:opacity-50">Show alerts</button>
          </form>
        ) : loading || !coords ? (
          <div className="flex items-center justify-center py-6 text-xs text-gray-400"><Loader2 className="w-4 h-4 animate-spin mr-2" /> {coords ? 'Loading alerts…' : 'Locating…'}</div>
        ) : failed ? (
          <div className="px-3 py-10 text-center text-xs text-amber-300">The National Weather Service didn&apos;t answer, so alerts can&apos;t be shown right now. Try again in a minute.</div>
        ) : alerts.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-gray-400">No active alerts for {source === 'device' ? 'your location' : 'this place'}.</div>
        ) : (
          <ul className="divide-y divide-white/5">
            {alerts.map(a => (
              <li key={a.id} className={cn('px-3 py-2 border-l-2', sev[a.severity].split(' ')[2])}>
                <div className="flex items-center gap-2 mb-1">
                  <AlertTriangle className={cn('w-3.5 h-3.5', sev[a.severity].split(' ')[1])} />
                  <span className="text-sm font-bold text-white">{a.title}</span>
                  <span className={cn('ml-auto text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border', sev[a.severity])}>{a.severity}</span>
                </div>
                <p className="text-xs text-gray-300 line-clamp-3">{a.summary}</p>
                <div className="text-[10px] text-gray-400 mt-1">
                  {a.area} · {a.source} · issued {new Date(a.issuedAt).toLocaleString()}
                  {a.expiresAt && <> · expires {new Date(a.expiresAt).toLocaleString()}</>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default CivicAlerts;
