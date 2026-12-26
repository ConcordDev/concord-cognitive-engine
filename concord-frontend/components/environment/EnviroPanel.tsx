'use client';

/**
 * EnviroPanel — Open-Meteo air quality + EPA Superfund + USGS Water
 * for the environment lens. Backed by environment.airnow-current
 * (Open-Meteo CAMS, no key) + environment.epa-superfund-search +
 * environment.usgs-water-realtime.
 *
 * AQI color bands follow the US AQI scale. Concentrations are labeled
 * as modeled CAMS values, not EPA monitor readings.
 */

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Leaf, Loader2, Wind, Droplets, Biohazard, Thermometer, KeyRound, ExternalLink } from 'lucide-react';
import { apiHelpers } from '@/lib/api/client';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';
import { useFeedsPlace } from './feeds-place';

interface AqiObservation {
  dateObserved: string; hourObserved: number | null;
  reportingArea: string; stateCode: string | null;
  parameterName: string; aqi: number | null;
  category?: string | null;
  value?: number | null;
  unit?: string | null;
  pm2_5?: number | null;
  pm10?: number | null;
  ozone?: number | null;
  no2?: number | null;
  co?: number | null;
}

interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string }

async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('environment', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'empty response' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) {
    return data.result as MacroEnvelope<T>;
  }
  return data as MacroEnvelope<T>;
}

function aqiColor(aqi: number) {
  if (aqi <= 50) return 'bg-emerald-500 text-emerald-50';
  if (aqi <= 100) return 'bg-yellow-500 text-yellow-950';
  if (aqi <= 150) return 'bg-orange-500 text-orange-950';
  if (aqi <= 200) return 'bg-red-500 text-red-50';
  if (aqi <= 300) return 'bg-violet-600 text-violet-50';
  return 'bg-rose-900 text-rose-50';
}

function readingLabel(o: AqiObservation) {
  if (typeof o.aqi === 'number') return String(o.aqi);
  if (typeof o.value === 'number') return `${o.value}${o.unit ? ` ${o.unit}` : ''}`;
  return '—';
}

export function EnviroPanel() {
  const [zip, setZip] = useFeedsPlace('zip');
  const [observations, setObservations] = useState<AqiObservation[]>([]);
  const [sourceNote, setSourceNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const aqiMutation = useMutation({
    mutationFn: async () => callMacro<{ observations: AqiObservation[]; source?: string; sourceNote?: string }>('airnow-current', { zipCode: zip }),
    onSuccess: (env) => {
      if (env.ok && env.result) {
        setObservations(env.result.observations || []);
        setSourceNote(env.result.sourceNote || 'Modeled CAMS data, not EPA monitor readings');
        setError(null);
      } else {
        setObservations([]);
        setSourceNote(null);
        setError(env.error || 'no AQI data');
      }
    },
  });

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3 border-b border-cyan-500/15 pb-3">
        <div className="flex items-center gap-2">
          <Leaf className="h-5 w-5 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">Environmental data (EPA / USGS)</h2>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">open-meteo · envirofacts · usgs</span>
        </div>
      </header>

      <div className="rounded-lg border border-cyan-500/20 bg-zinc-950/60 p-3 space-y-2">
        <div className="flex items-center gap-2">
          <Wind className="h-3.5 w-3.5 text-cyan-400" />
          <span className="text-xs font-semibold text-zinc-200">Current AQI (Open-Meteo)</span>
          <input type="text" maxLength={5} value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, ''))} placeholder="ZIP, e.g. 12601" className="ml-2 w-28 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs font-mono text-white" />
          <button type="button" onClick={() => aqiMutation.mutate()} disabled={zip.length !== 5 || aqiMutation.isPending} className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50">
            {aqiMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Load AQI'}
          </button>
        </div>
        <p className="text-[10px] text-zinc-400">Open-Meteo modeled CAMS data, not EPA monitor readings.</p>
        {error && <div className="text-[11px] text-red-300">{error}</div>}
        {sourceNote && observations.length > 0 && (
          <p className="text-[10px] text-zinc-400">{sourceNote}</p>
        )}
        {observations.length > 0 && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-1.5">
            {observations.map((o, i) => (
              <div key={`${o.parameterName}-${i}`} className="flex items-center gap-2 rounded border border-zinc-800 bg-zinc-950 p-2 text-xs">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${typeof o.aqi === 'number' ? aqiColor(o.aqi) : 'bg-zinc-800 text-zinc-200'}`}>{readingLabel(o)}</span>
                <span className="font-mono text-zinc-300">{o.parameterName}</span>
                <span className="text-zinc-400">{o.category || ''}</span>
                <span className="ml-auto text-[10px] text-zinc-400">{o.reportingArea}{o.stateCode ? `, ${o.stateCode}` : ''}</span>
                <SaveAsDtuButton
                  compact
                  apiSource="open-meteo"
                  title={`${o.parameterName} ${readingLabel(o)} — ${o.reportingArea}${o.stateCode ? `, ${o.stateCode}` : ''}`}
                  content={`Source: Open-Meteo (modeled CAMS, not EPA monitor readings)\nParameter: ${o.parameterName}\nValue: ${readingLabel(o)}\nCategory: ${o.category || '—'}\nReporting area: ${o.reportingArea}${o.stateCode ? `, ${o.stateCode}` : ''}\nObserved: ${o.dateObserved} ${o.hourObserved ?? '—'}:00`}
                  extraTags={['environment', 'aqi', 'open-meteo', o.parameterName.toLowerCase().replace(/\./g, '-')]}
                  rawData={o}
                />
              </div>
            ))}
          </motion.div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <SuperfundSearch />
        <UsgsWater />
        <NoaaStations />
      </div>
    </div>
  );
}

interface SuperfundSite { siteId: string; siteName: string; npListStatus: string; city: string; state: string }

function SuperfundSearch() {
  const [state, setState] = useFeedsPlace('state');
  const [sites, setSites] = useState<SuperfundSite[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const search = useMutation({
    mutationFn: async () => callMacro<{ sites: SuperfundSite[] }>('epa-superfund-search', { state }),
    onSuccess: (env) => {
      setSearched(true);
      if (env.ok && env.result) {
        setSites(env.result.sites);
        setSearchError(null);
      } else {
        // Silence is not a response shape (F6): the handler's real reason
        // (e.g. the upstream table's retirement) reaches the user.
        setSites([]);
        setSearchError(env.error || 'Superfund search failed.');
      }
    },
  });
  return (
    <div className="rounded-lg border border-cyan-500/20 bg-zinc-950/60 p-3 space-y-2">
      <div className="flex items-center gap-2 text-xs">
        <Biohazard className="h-3.5 w-3.5 text-cyan-400" />
        <span className="font-semibold text-zinc-200">Superfund sites</span>
        <input type="text" maxLength={2} value={state} onChange={(e) => setState(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} placeholder="State" className="ml-2 w-12 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono uppercase text-xs text-white" />
        <button type="button" onClick={() => search.mutate()} disabled={state.length !== 2 || search.isPending} className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50">
          {search.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Search'}
        </button>
      </div>
      {searchError && (
        <div className="text-[11px] text-rose-300">Superfund search unavailable: {searchError}</div>
      )}
      {searched && !searchError && sites.length === 0 && (
        <div className="text-[11px] text-zinc-400">No Superfund sites found for {state}.</div>
      )}
      <div className="space-y-1 max-h-64 overflow-y-auto">
        {sites.map((s) => (
          <div key={s.siteId} className="rounded border border-zinc-800 bg-zinc-950 p-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-white">{s.siteName}</span>
              <span className="shrink-0 rounded bg-amber-500/15 px-1.5 text-[9px] text-amber-300">{s.npListStatus}</span>
            </div>
            <div className="text-[10px] text-zinc-400">{s.city}, {s.state} · EPA ID {s.siteId}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface UsgsReading {
  siteName?: string; variableName?: string; variableDescription?: string;
  unit?: string; latestValue?: number | null; latestDateTime?: string;
}

function UsgsWater() {
  const [siteCode, setSiteCode] = useState('');
  const [data, setData] = useState<{ readings: UsgsReading[] } | null>(null);
  const load = useMutation({
    mutationFn: async () => callMacro<{ readings: UsgsReading[] }>('usgs-water-realtime', { siteCode }),
    onSuccess: (env) => { if (env.ok && env.result) setData(env.result); else setData(null); },
  });
  return (
    <div className="rounded-lg border border-cyan-500/20 bg-zinc-950/60 p-3 space-y-2">
      <div className="flex items-center gap-2 text-xs">
        <Droplets className="h-3.5 w-3.5 text-cyan-400" />
        <span className="font-semibold text-zinc-200">USGS water</span>
        <input type="text" value={siteCode} onChange={(e) => setSiteCode(e.target.value)} placeholder="Site code" className="ml-2 w-28 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-xs text-white" />
        <button type="button" onClick={() => load.mutate()} disabled={!siteCode || load.isPending} className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50">
          {load.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Load'}
        </button>
      </div>
      {data && data.readings.length === 0 && (
        <div className="text-[11px] text-zinc-400">No active readings for that site code.</div>
      )}
      {data && data.readings.length > 0 && (
        <>
          <div className="text-[11px] text-zinc-300">{data.readings[0].siteName}</div>
          {data.readings.map((r, i) => (
            <div key={i} className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950 p-1.5 text-[11px]">
              <span className="text-zinc-400">{r.variableDescription || r.variableName}</span>
              <span className="font-mono text-cyan-300">{r.latestValue ?? '—'} {r.unit}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function NoaaStations() {
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [stations, setStations] = useState<Array<{ id: string; name: string; latitude: number; longitude: number; mindate: string; maxdate: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const search = useMutation({
    mutationFn: async () => callMacro<{ stations: typeof stations }>('noaa-climate-stations', { lat: Number(lat), lng: Number(lng) }),
    onSuccess: (env) => {
      if (env.ok && env.result) { setStations(env.result.stations); setError(null); }
      else { setStations([]); setError(env.error || 'no stations found'); }
    },
  });
  return (
    <div className="rounded-lg border border-cyan-500/20 bg-zinc-950/60 p-3 space-y-2">
      <div className="flex items-center gap-2 text-xs">
        <Thermometer className="h-3.5 w-3.5 text-cyan-400" />
        <span className="font-semibold text-zinc-200">NOAA climate stations</span>
      </div>
      <div className="flex items-center gap-1.5">
        <input type="text" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Lat" className="w-16 rounded border border-zinc-800 bg-zinc-950 px-1.5 py-1 font-mono text-xs text-white" />
        <input type="text" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Lng" className="w-16 rounded border border-zinc-800 bg-zinc-950 px-1.5 py-1 font-mono text-xs text-white" />
        <button type="button" onClick={() => search.mutate()} disabled={!lat || !lng || search.isPending} className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50">
          {search.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Search'}
        </button>
      </div>
      {error && /NOAA_CDO_TOKEN/.test(error) ? (
        <div className="rounded border border-amber-500/20 bg-amber-500/5 p-2 text-[10px] text-amber-200 space-y-1">
          <div className="flex items-center gap-1"><KeyRound className="h-3 w-3" /> API token required</div>
          {/* @env-config-ok: this is a doc/signup link telling the user where to get a free
              NOAA_CDO_TOKEN — never fetched by the app itself, so it isn't deployment config. */}
          <a href="https://www.ncdc.noaa.gov/cdo-web/token" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200"><ExternalLink className="h-3 w-3" /> Free signup</a>
        </div>
      ) : error ? (
        <div className="text-[11px] text-rose-300">{error}</div>
      ) : null}
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {stations.map((s) => (
          <div key={s.id} className="rounded border border-zinc-800 bg-zinc-950 p-2 text-[11px]">
            <div className="truncate text-white">{s.name}</div>
            <div className="text-[10px] text-zinc-400">{s.latitude?.toFixed(3)}, {s.longitude?.toFixed(3)} · records {s.mindate}–{s.maxdate}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
