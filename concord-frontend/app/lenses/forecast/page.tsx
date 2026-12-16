'use client';

/**
 * /lenses/forecast — world outlook / forecasting lens.
 *
 * Phase 9.3 #16. Wraps forecast.{compose, recent, multiDay, hourly, regional,
 * accuracy, archive, subscribeAlert, listAlerts, unsubscribeAlert, checkAlerts}.
 * 24h outlook + multi-day + hourly + per-district + accuracy + archive + alerts.
 */
// Error handling: LensErrorBoundary (auto-mounted by LensShell) catches render/effect errors. Local fetch errors caught with try/catch where shown.
// Empty state: handled inline when data is empty (Sprint 17 invariant).

import { useEffect, useState } from 'react';
import { CalendarDays, Clock, Bell, MapPin, Target, Archive, Sun, RefreshCw, Loader2 } from 'lucide-react';
import { useLensNav } from '@/hooks/useLensNav';
import { useEdgeFade } from '@/hooks/useEdgeFade';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useLensCommand } from '@/hooks/useLensCommand';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { cn } from '@/lib/utils';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { lensRun } from '@/lib/api/client';
import { WeatherForecast } from '@/components/forecast/WeatherForecast';
import { MultiDayOutlook } from '@/components/forecast/MultiDayOutlook';
import { HourlyBreakdown } from '@/components/forecast/HourlyBreakdown';
import { RegionalForecast } from '@/components/forecast/RegionalForecast';
import { ForecastAccuracy } from '@/components/forecast/ForecastAccuracy';
import { ForecastArchive } from '@/components/forecast/ForecastArchive';
import { AlertSubscriptions } from '@/components/forecast/AlertSubscriptions';
import { ForecastKeepMenu } from '@/components/forecast/ForecastKeepMenu';

interface Forecast {
  window_hours: number;
  weather: { kind: string; confidence: number; temperature_c: number | null; humidity_pct?: number | null } | null;
  ecology: { ecosystem_score: number; trend: string; ecosystem_score_delta: number } | null;
  factions: Array<{ id: string; predicted_kind: string; momentum: number; eta_hours: number | null; confidence: number }>;
  events: Array<{ kind: string; summary: string; eta_hours: number | null; confidence: number }>;
  drift: { likely_kind: string; severity: string } | null;
  composedAt?: number;
}

type Tab = 'now' | 'multiday' | 'hourly' | 'regional' | 'accuracy' | 'archive' | 'alerts';

const TABS: Array<{ id: Tab; label: string; keys: string; icon: typeof Sun }> = [
  { id: 'now', label: '24h', keys: '1', icon: Sun },
  { id: 'multiday', label: 'Multi-day', keys: '2', icon: CalendarDays },
  { id: 'hourly', label: 'Hourly', keys: '3', icon: Clock },
  { id: 'regional', label: 'Per-district', keys: '4', icon: MapPin },
  { id: 'accuracy', label: 'Consistency', keys: '5', icon: Target },
  { id: 'archive', label: 'Archive', keys: '6', icon: Archive },
  { id: 'alerts', label: 'Alerts', keys: '7', icon: Bell },
];

export default function ForecastPage() {
  useLensNav('forecast');
  useLensIdentity('forecast');
  // FIX-forecast-003: the views strip is hand-rolled; bind the shared
  // edge-fade cue so its off-screen views are signalled at rest.
  const { ref: viewsNavRef, style: viewsNavStyle } = useEdgeFade<HTMLElement>();
  const [worldId, setWorldId] = useState('concordia-hub');
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [tab, setTab] = useState<Tab>('now');
  // Bumped on every successful compose. The sibling panels fetch once on
  // mount, so without this signal a view mounted before a compose keeps
  // rendering the previous forecast until a reload (F2) — the version is
  // their re-read key, so one compose re-reads across every view.
  const [forecastVersion, setForecastVersion] = useState(0);

  // The forecast.* macros return their payload at the top level
  // ({ ok, worldId, forecast }); lensRun unwraps the { ok, result } envelope so
  // r.data.result IS that payload. We surface the four canonical UX states:
  // loading (role=status), error (role=alert + Retry), empty, populated.
  const refresh = async () => {
    setLoading(true);
    setError(null);
    const r = await lensRun<{ ok: boolean; forecast: Forecast | null }>('forecast', 'recent', { worldId });
    if (r.data?.ok && r.data.result?.ok) {
      const fc = r.data.result.forecast || null;
      setForecast(fc);
      // FIX-forecast-006: a forecast with no weather means the world
      // served no sensor data — an unknown id composes "successfully"
      // with weather: null and the Weather card silently vanished.
      // Name it instead of letting the card disappear.
      if (fc && !fc.weather) {
        setError(`No weather data for world "${worldId}" — the world id may not exist, or the world has no sensors yet.`);
      }
    } else {
      setForecast(null);
      // An unknown world id must read as an error, not a silent empty
      // card (FIX-forecast-006): fall back to a worded message naming
      // the id when the run carries no error text of its own.
      setError(r.data?.error || `No forecast could be loaded for world "${worldId}" — the world id may not exist.`);
    }
    setLoading(false);
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh is a stable inline arrow; worldId is the only legitimate change trigger
  useEffect(() => { void refresh(); }, [worldId]);

  const composeFresh = async () => {
    setComposing(true);
    setError(null);
    const r = await lensRun<{ ok: boolean; forecast: Forecast | null }>('forecast', 'compose', { worldId, persist: true });
    if (r.data?.ok && r.data.result?.ok) {
      const fc = r.data.result.forecast || null;
      setForecast(fc);
      setForecastVersion((v) => v + 1);
      // FIX-forecast-006: same no-weather notice as refresh().
      if (fc && !fc.weather) {
        setError(`No weather data for world "${worldId}" — the world id may not exist, or the world has no sensors yet.`);
      }
    } else {
      setError(r.data?.error || `Couldn't compose a forecast for world "${worldId}" — the world id may not exist.`);
    }
    setComposing(false);
  };

  useLensCommand(
    [
      { id: 'tab-now', keys: '1', description: '24h forecast', category: 'navigation', action: () => setTab('now') },
      { id: 'tab-multiday', keys: '2', description: 'Multi-day outlook', category: 'navigation', action: () => setTab('multiday') },
      { id: 'tab-hourly', keys: '3', description: 'Hourly breakdown', category: 'navigation', action: () => setTab('hourly') },
      { id: 'tab-regional', keys: '4', description: 'Per-district forecast', category: 'navigation', action: () => setTab('regional') },
      { id: 'tab-accuracy', keys: '5', description: 'Forecast consistency', category: 'navigation', action: () => setTab('accuracy') },
      { id: 'tab-archive', keys: '6', description: 'Historical archive', category: 'navigation', action: () => setTab('archive') },
      { id: 'tab-alerts', keys: '7', description: 'Alert subscriptions', category: 'navigation', action: () => setTab('alerts') },
      { id: 'compose-fresh', keys: 'c', description: 'Compose fresh forecast', category: 'actions', action: () => { void composeFresh(); } },
      { id: 'refresh', keys: 'r', description: 'Refresh from cache', category: 'actions', action: () => { void refresh(); } },
    ],
    { lensId: 'forecast' },
  );

  const card = 'rounded-2xl border border-white/10 bg-[#111] p-5';

  return (
    <LensShell lensId="forecast" asMain={false}>

      <DepthBadge lensId="forecast" size="sm" className="ml-2" />
      <div data-lens-theme="forecast" className="relative min-h-full px-8 pb-28 pt-6">
        {/* FIX-forecast-003: flex-wrap — at phone width the world-id
            group wraps below the heading instead of striking through
            it (the unwrapped shrink-0 group also widened the whole
            content column, which defeated the views strip's scroll). */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="mb-5 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Forecast</h1>
          </div>
          <div className="flex shrink-0 items-center gap-3 pt-2">
            <input
              type="text" value={worldId} onChange={(e) => setWorldId(e.target.value)}
              aria-label="World id"
              className="w-44 rounded-full border border-white/10 bg-black/30 px-3 py-1.5 font-mono text-[12px] text-zinc-200 focus:border-teal-400/50 focus:outline-none"
            />
            <DTUExportButton domain="forecast" data={{ worldId, forecast }} compact />
          </div>
        </div>

        <nav ref={viewsNavRef} style={viewsNavStyle} className="no-scrollbar mb-6 inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1" aria-label="Forecast views">
          {TABS.map((t) => {
            const Icon = t.icon;
            const on = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] transition-colors',
                  on ? 'bg-white/10 text-zinc-50' : 'text-zinc-400 hover:text-zinc-200',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
                <kbd aria-hidden="true" className="hidden rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[10px] text-white/30 sm:inline-block">{t.keys}</kbd>
              </button>
            );
          })}
        </nav>

        {tab === 'now' && (
          loading ? (
            <div role="status" aria-live="polite" className="text-center text-zinc-400 italic py-12 border border-white/10 rounded-2xl">
              <span className="inline-block h-3 w-3 mr-2 rounded-full bg-indigo-500 animate-pulse" aria-hidden="true" />
              Loading the latest forecast…
            </div>
          ) : error ? (
            <div role="alert" className="text-center py-12 border border-rose-800/60 bg-rose-950/20 rounded-xl">
              <p className="text-rose-300 text-sm">Couldn&apos;t load the forecast.</p>
              <p className="text-[11px] text-rose-400/70 font-mono mt-1 break-all px-4">{error}</p>
              <button
                type="button" onClick={() => void refresh()}
                className="mt-4 bg-rose-800 hover:bg-rose-700 text-white text-xs px-4 py-2 rounded font-medium focus:outline-none focus:ring-2 focus:ring-amber-500"
              >Retry</button>
            </div>
          ) : !forecast ? (
            <div className="text-center text-zinc-400 italic py-12 border border-white/10 rounded-2xl">
              No forecast yet for world &ldquo;{worldId}&rdquo;. Check the world id, or use Refresh forecast to compose the first one.
            </div>
          ) : (
            <div className="space-y-4">
              {forecast.weather && (
                <section className="bg-[#111] border border-cyan-700/40 rounded-2xl p-5">
                  <h2 className="text-xs font-bold text-cyan-300 uppercase tracking-wider mb-2">Weather</h2>
                  <p className="text-zinc-100">{forecast.weather.kind}{forecast.weather.temperature_c !== null ? ` · ${forecast.weather.temperature_c.toFixed(1)}°C` : ''}{forecast.weather.humidity_pct != null ? ` · ${Math.round(forecast.weather.humidity_pct)}% humidity` : ''}</p>
                  <p className="text-[10px] text-zinc-400 font-mono mt-1">confidence {(forecast.weather.confidence * 100).toFixed(0)}%</p>
                </section>
              )}
              {forecast.ecology && (
                <section className="bg-[#111] border border-emerald-700/40 rounded-2xl p-5">
                  <h2 className="text-xs font-bold text-emerald-300 uppercase tracking-wider mb-2">Ecology</h2>
                  <p className="text-zinc-100">Trend: {forecast.ecology.trend} · current score {forecast.ecology.ecosystem_score?.toFixed(2)}</p>
                </section>
              )}
              {forecast.factions.length > 0 && (
                <section className="bg-[#111] border border-amber-700/40 rounded-2xl p-5">
                  <h2 className="text-xs font-bold text-amber-300 uppercase tracking-wider mb-2">Faction Strategy</h2>
                  <ul className="space-y-1 text-xs">
                    {forecast.factions.map(f => (
                      <li key={f.id} className="flex justify-between gap-2">
                        <span className="text-zinc-100">{f.id}</span>
                        <span className="text-amber-200">{f.predicted_kind} · {f.eta_hours ? `${f.eta_hours.toFixed(1)}h` : 'soon'}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {forecast.events.length > 0 && (
                <section className="bg-[#111] border border-purple-700/40 rounded-2xl p-5">
                  <h2 className="text-xs font-bold text-purple-300 uppercase tracking-wider mb-2">Premonitions</h2>
                  <ul className="space-y-2 text-xs">
                    {forecast.events.map((e, i) => (
                      <li key={i} className="border-l-2 border-purple-500/50 pl-2">
                        <p className="text-zinc-100 italic">{e.summary}</p>
                        <p className="text-[10px] text-zinc-400 mt-0.5 font-mono">{e.kind} · {(e.confidence * 100).toFixed(0)}% conf · {e.eta_hours ? `${e.eta_hours.toFixed(1)}h` : '—'}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {forecast.drift && (
                <section className="bg-[#111] border border-rose-700/40 rounded-2xl p-5">
                  <h2 className="text-xs font-bold text-rose-300 uppercase tracking-wider mb-2">Drift Watch</h2>
                  <p className="text-zinc-100">{forecast.drift.likely_kind} · severity {forecast.drift.severity}</p>
                </section>
              )}
              {forecast.composedAt && (
                <p className="text-[10px] text-zinc-400 font-mono text-right">composed {new Date(forecast.composedAt * 1000).toLocaleString()}</p>
              )}
              <ForecastKeepMenu facts={{ worldId, forecast }} />
            </div>
          )
        )}

        {tab === 'multiday' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-cyan-300">Multi-day outlook</h2>
            <MultiDayOutlook worldId={worldId} refreshKey={forecastVersion} />
          </section>
        )}

        {tab === 'hourly' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-amber-300">Hourly breakdown</h2>
            <HourlyBreakdown worldId={worldId} refreshKey={forecastVersion} />
          </section>
        )}

        {tab === 'regional' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-emerald-300">Per-district forecast</h2>
            <RegionalForecast worldId={worldId} refreshKey={forecastVersion} />
          </section>
        )}

        {tab === 'accuracy' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-purple-300">Forecast consistency</h2>
            <ForecastAccuracy worldId={worldId} refreshKey={forecastVersion} />
          </section>
        )}

        {tab === 'archive' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-zinc-300">Historical archive</h2>
            <ForecastArchive worldId={worldId} refreshKey={forecastVersion} />
          </section>
        )}

        {tab === 'alerts' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-indigo-300">Alert subscriptions</h2>
            <AlertSubscriptions worldId={worldId} />
          </section>
        )}

        <section className={cn(card, 'mt-6')}>
          <WeatherForecast />
        </section>

        <CrossLensRecentsPanel lensId="forecast" sinceDays={7} limit={6} hideWhenEmpty className="mt-8" />

        <button
          type="button"
          onClick={composeFresh}
          disabled={composing}
          title="Compose a fresh forecast (C)"
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300 disabled:opacity-60 sm:fixed sm:bottom-8 sm:right-8 sm:z-30 sm:mt-0 sm:w-auto"
        >
          {composing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {composing ? 'Composing…' : 'Refresh forecast'}
        </button>
      </div>
    </LensShell>
  );
}
