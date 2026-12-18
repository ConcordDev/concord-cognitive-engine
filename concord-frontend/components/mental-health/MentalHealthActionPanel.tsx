'use client';

/**
 * MentalHealthActionPanel — read-only reference for the Toolkit: crisis lines
 * by country and public CDC statistics. It reads and shows; it never sends a
 * message to anyone, publishes, or creates a record. (A mood series box, a DM
 * recipient, Mint and Publish were removed: your own records belong in Journal
 * and Patterns, and nothing here can reach another person.)
 */

import { useState } from 'react';
import { Phone, BarChart3, Loader2 } from 'lucide-react';
import { apiHelpers } from '@/lib/api/client';

interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string }
async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('mental-health', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'empty response' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) return data.result as MacroEnvelope<T>;
  return data as MacroEnvelope<T>;
}

interface HotlineEntry { name: string; phone?: string; text?: string; availability?: string }
interface HotlineResult { country: string; hotlines?: Record<string, HotlineEntry>; disclaimer?: string; lastChecked?: string }
interface StatMeasure { measure: string; value: number; confidenceLow: number; confidenceHigh: number }
interface StatsResult { year: number; stateAbbr: string; measures: StatMeasure[]; count: number }

export function MentalHealthActionPanel() {
  const [country, setCountry] = useState<'US' | 'UK' | 'CA' | 'AU'>('US');
  const [stateAbbr, setStateAbbr] = useState('');
  const [year, setYear] = useState('');
  const [busy, setBusy] = useState<'hotline' | 'stats' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hotlines, setHotlines] = useState<HotlineResult | null>(null);
  const [stats, setStats] = useState<StatsResult | null>(null);

  async function loadHotlines() {
    setBusy('hotline'); setError(null);
    try {
      const r = await callMacro<HotlineResult>('crisis-hotlines', { country });
      if (r.ok && r.result) setHotlines(r.result); else setError(r.error ?? 'Could not load the crisis lines.');
    } catch { setError('Could not load the crisis lines.'); } finally { setBusy(null); }
  }
  async function loadStats() {
    const y = parseInt(year, 10);
    if (!Number.isFinite(y) || !stateAbbr.trim()) { setError('Enter a year and a two-letter state.'); return; }
    setBusy('stats'); setError(null);
    try {
      const r = await callMacro<StatsResult>('cdc-mental-health-stats', { year: y, locationAbbr: stateAbbr.toUpperCase() });
      if (r.ok && r.result) setStats(r.result); else setError(r.error ?? 'Could not load the statistics.');
    } catch { setError('Could not load the statistics.'); } finally { setBusy(null); }
  }

  const field = 'min-h-[44px] bg-zinc-900 border border-zinc-800 rounded px-3 text-sm text-white';
  const btn = 'min-h-[44px] px-4 rounded-lg border border-zinc-700 text-sm flex items-center gap-2 disabled:opacity-40';

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 space-y-4">
      <h3 className="text-sm font-semibold text-white">Look it up</h3>

      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Country" value={country} onChange={(e) => setCountry(e.target.value as typeof country)} className={field}>
          <option value="US">US</option><option value="UK">UK</option><option value="CA">CA</option><option value="AU">AU</option>
        </select>
        <button type="button" disabled={!!busy} onClick={loadHotlines} className={btn}>
          {busy === 'hotline' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Phone className="w-4 h-4" />} Crisis lines
        </button>
      </div>
      {hotlines?.hotlines && (
        <div className="rounded-md border border-zinc-700 p-3 text-sm space-y-1">
          <div className="font-medium">{hotlines.country} crisis lines</div>
          {Object.entries(hotlines.hotlines).slice(0, 6).map(([k, h]) => (
            <div key={k}><strong>{h.name}</strong> · <span className="font-mono">{h.phone}</span>{h.text ? ` · text: ${h.text}` : ''}{h.availability ? ` · ${h.availability}` : ''}</div>
          ))}
          {hotlines.lastChecked && <div className="text-xs text-zinc-400">Last checked {hotlines.lastChecked}</div>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="State" value={stateAbbr} onChange={(e) => setStateAbbr(e.target.value.toUpperCase().slice(0, 2))} className={`${field} w-24 font-mono`} placeholder="State" />
        <input aria-label="Year" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} className={`${field} w-24 font-mono`} placeholder="Year" />
        <button type="button" disabled={!!busy} onClick={loadStats} className={btn}>
          {busy === 'stats' ? <Loader2 className="w-4 h-4 animate-spin" /> : <BarChart3 className="w-4 h-4" />} CDC statistics
        </button>
      </div>
      {stats && (
        <div className="rounded-md border border-zinc-700 p-3 text-sm space-y-2">
          <div className="font-medium">CDC · {stats.stateAbbr} {stats.year} (public data about a population, not about you)</div>
          {stats.measures.slice(0, 4).map((m, i) => (
            <div key={i}><div className="text-xs text-zinc-400">{m.measure}</div><div className="text-xl font-semibold">{m.value}%</div><div className="text-xs text-zinc-400">CI {m.confidenceLow}-{m.confidenceHigh}</div></div>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </div>
  );
}
