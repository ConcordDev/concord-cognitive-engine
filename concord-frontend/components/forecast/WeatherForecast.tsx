'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CloudSun, Loader2, Thermometer, Droplets, Wind, ExternalLink } from 'lucide-react';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';
import { lensRun } from '@/lib/api/client';

interface MeteoResponse {
  daily?: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
    weather_code: number[];
    wind_speed_10m_max: number[];
  };
  current?: { temperature_2m: number; relative_humidity_2m: number; weather_code: number };
}

const CITIES = [
  { id: 'sf', label: 'San Francisco (US)', lat: 37.77, lon: -122.42 },
  { id: 'nyc', label: 'New York (US)', lat: 40.71, lon: -74.0 },
  { id: 'london', label: 'London (UK)', lat: 51.51, lon: -0.13 },
  { id: 'tokyo', label: 'Tokyo (JP)', lat: 35.68, lon: 139.69 },
  { id: 'sydney', label: 'Sydney (AU)', lat: -33.87, lon: 151.21 },
  { id: 'lagos', label: 'Lagos (NG)', lat: 6.45, lon: 3.4 },
  { id: 'rio', label: 'Rio de Janeiro (BR)', lat: -22.91, lon: -43.17 },
];

const HERE = 'here';
export const FORECAST_PLACE_KEY = 'forecast-real-place';

/**
 * Real-world weather for the person's own place: their device location, or a
 * city they picked (remembered on this device). There is no default city —
 * it used to open on San Francisco for everyone.
 */
export function WeatherForecast() {
  const [city, setCity] = useState<string>(HERE);
  const [here, setHere] = useState<{ lat: number; lon: number } | null>(null);
  const [hereState, setHereState] = useState<'idle' | 'finding' | 'unavailable'>('idle');

  useEffect(() => {
    try {
      const saved = localStorage.getItem(FORECAST_PLACE_KEY);
      if (saved && CITIES.some((c) => c.id === saved)) setCity(saved);
    } catch { /* private window */ }
  }, []);

  useEffect(() => {
    if (city !== HERE || here) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setHereState('unavailable'); return; }
    let settled = false;
    const fail = () => { if (!settled) { settled = true; setHereState('unavailable'); } };
    setHereState('finding');
    const watchdog = setTimeout(fail, 6000);
    navigator.geolocation.getCurrentPosition(
      (pos) => { if (!settled) { settled = true; setHere({ lat: pos.coords.latitude, lon: pos.coords.longitude }); setHereState('idle'); } },
      fail,
      { maximumAge: 10 * 60 * 1000, timeout: 5000 },
    );
    return () => clearTimeout(watchdog);
  }, [city, here]);

  const pick = (id: string) => {
    setCity(id);
    try { if (id === HERE) localStorage.removeItem(FORECAST_PLACE_KEY); else localStorage.setItem(FORECAST_PLACE_KEY, id); } catch { /* not remembered */ }
  };
  const named = CITIES.find((c) => c.id === city);
  const sel = city === HERE
    ? (here ? { id: HERE, label: 'Your location', lat: here.lat, lon: here.lon } : null)
    : named ?? null;

  const data = useQuery({
    queryKey: ['weather-forecast', city, sel?.lat, sel?.lon],
    enabled: !!sel,
    queryFn: async () => {
      if (!sel) throw new Error('no place');
      // The browser never calls the weather provider: the server answers from its shared, cached feed.
      const r = await lensRun<{ ok: boolean; data: MeteoResponse; fetchedAt: number; stale: boolean }>(
        'forecast', 'realWeather', { lat: sel.lat, lon: sel.lon, preset: 'week' });
      if (!r.data.ok || !r.data.result?.data) throw new Error(r.data.error || 'weather unavailable');
      return r.data.result.data;
    },
    staleTime: 30 * 60 * 1000,
  });

  const d = data.data?.daily;
  const c = data.data?.current;
  const days = d?.time?.length || 0;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/15 pb-3">
        <div className="flex items-center gap-2">
          <CloudSun className="h-5 w-5 text-sky-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">Real-world 7-day forecast</h2>
            <p className="text-[11px] text-zinc-400">Live Earth weather from Open-Meteo, not the game world&apos;s simulated weather.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="Forecast place" value={city} onChange={(e) => pick(e.target.value)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white"><option value={HERE}>My location</option>{CITIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
          {d && sel && (
            <SaveAsDtuButton
              compact
              apiSource="open-meteo-forecast"
              apiUrl="https://open-meteo.com/"
              title={`${sel.label} — 7-day forecast`}
              content={d.time.map((t, i) => `${t}: ${d.temperature_2m_min[i].toFixed(1)}°C / ${d.temperature_2m_max[i].toFixed(1)}°C · precip ${d.precipitation_sum[i].toFixed(1)}mm · wind ${d.wind_speed_10m_max[i].toFixed(1)}km/h`).join('\n')}
              extraTags={['forecast', 'weather', 'open-meteo', sel.id]}
              rawData={{ city: sel, current: c, daily: d }}
            />
          )}
        </div>
      </header>
      {city === HERE && hereState === 'finding' && <div className="text-xs text-zinc-400">Finding your location…</div>}
      {city === HERE && hereState === 'unavailable' && (
        <div data-testid="forecast-pick-city" className="rounded border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-200">Your location isn&apos;t available. Pick a city above to see its forecast.</div>
      )}
      {data.isError && <div className="rounded border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-300">Weather data is temporarily unavailable — {data.error instanceof Error ? data.error.message : 'try again shortly'}.</div>}
      {c && (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-400"><Thermometer className="h-2.5 w-2.5" />Now</div><div className="mt-0.5 font-mono text-lg text-sky-300">{c.temperature_2m.toFixed(1)}°C</div></div>
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-400"><Droplets className="h-2.5 w-2.5" />Humidity</div><div className="mt-0.5 font-mono text-lg text-cyan-300">{c.relative_humidity_2m}%</div></div>
        </div>
      )}
      <div className="space-y-1.5">
        {Array.from({ length: days }, (_, i) => (
          <div key={d!.time[i]} className="flex items-center gap-3 rounded-lg border border-sky-500/15 bg-sky-500/5 p-2">
            <span className="w-24 shrink-0 font-mono text-[11px] text-zinc-300">{d!.time[i]}</span>
            <span className="flex items-center gap-1 font-mono text-xs"><Thermometer className="h-3 w-3 text-rose-400" />{d!.temperature_2m_min[i].toFixed(0)}° / {d!.temperature_2m_max[i].toFixed(0)}°</span>
            <span className="flex items-center gap-1 font-mono text-xs text-cyan-300"><Droplets className="h-3 w-3" />{d!.precipitation_sum[i].toFixed(1)}mm</span>
            <span className="flex items-center gap-1 font-mono text-xs text-zinc-400"><Wind className="h-3 w-3" />{d!.wind_speed_10m_max[i].toFixed(0)}km/h</span>
          </div>
        ))}
      </div>
      {data.isPending && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Pulling…</div>}
      <p className="flex items-center gap-1 text-[10px] text-zinc-400"><ExternalLink className="h-3 w-3" /><a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="underline decoration-dotted">Weather data by Open-Meteo.com</a> (CC BY 4.0) · refreshes every 30 min.</p>
    </div>
  );
}
