'use client';

/**
 * Multiband compressor: two crossovers and, for each of the low, mid and
 * high bands, its own threshold, ratio and gain. Attack, release and makeup
 * are shared.
 */

import { Power, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { EffectInstance } from '@/lib/daw/types';
import {
  HIGH_CROSS_RANGE,
  LOW_CROSS_RANGE,
  MB_BANDS,
  bandSettings,
  crossovers,
  setBand,
  setCrossover,
  type BandSettings,
  type MbBand,
} from '@/lib/daw/multiband';

const BAND_LABEL: Record<MbBand, string> = { low: 'Low', mid: 'Mid', high: 'High' };

const hz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `${Math.round(v)}`);

const BAND_KNOBS: Array<{ key: keyof BandSettings; label: string; min: number; max: number; step: number; fmt: (v: number) => string }> = [
  { key: 'threshold', label: 'Threshold', min: -40, max: 0, step: 0.5, fmt: (v) => `${v.toFixed(1)}` },
  { key: 'ratio', label: 'Ratio', min: 1, max: 8, step: 0.1, fmt: (v) => `${v.toFixed(1)}:1` },
  { key: 'gain', label: 'Gain', min: -12, max: 12, step: 0.5, fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}` },
];

export function MultibandCard({ fx, onChange, onRemove, onMove }: {
  fx: EffectInstance;
  onChange: (fx: EffectInstance, key?: string) => void;
  onRemove?: () => void;
  onMove?: (d: -1 | 1) => void;
}) {
  const p = fx.params as Record<string, unknown>;
  const x = crossovers(p);
  const set = (params: Record<string, unknown>, key: string) => onChange({ ...fx, params: params as EffectInstance['params'] }, `fx-${fx.id}-${key}`);
  const shared = (key: string, d: number) => {
    const v = p[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : d;
  };
  return (
    <div className={cn('flex w-72 flex-shrink-0 flex-col rounded-lg border bg-[var(--bo-panel)] p-2', fx.enabled !== false ? 'border-white/10' : 'border-white/5 opacity-50')} data-testid="studio-multiband">
      <div className="mb-1 flex items-center gap-1">
        <button type="button" onClick={() => onChange({ ...fx, enabled: fx.enabled === false })} className={cn('rounded p-0.5', fx.enabled !== false ? 'text-emerald-400' : 'text-zinc-600')} title="Bypass" aria-label={`${fx.name} on`} aria-pressed={fx.enabled !== false}><Power className="h-3 w-3" /></button>
        <span className="flex-1 truncate text-[11px] font-medium text-zinc-200">{fx.name}</span>
        {onMove && <button type="button" onClick={() => onMove(-1)} className="text-zinc-500 hover:text-white" title="Move earlier in the chain" aria-label={`Move ${fx.name} earlier`}><ChevronLeft className="h-3 w-3" /></button>}
        {onMove && <button type="button" onClick={() => onMove(1)} className="text-zinc-500 hover:text-white" title="Move later in the chain" aria-label={`Move ${fx.name} later`}><ChevronRight className="h-3 w-3" /></button>}
        {onRemove && <button type="button" onClick={onRemove} className="text-zinc-500 hover:text-red-400" title="Remove" aria-label={`Remove ${fx.name}`}><X className="h-3 w-3" /></button>}
      </div>
      <div className="mb-1.5 space-y-1">
        {(['low', 'high'] as const).map((w) => {
          const range = w === 'low' ? LOW_CROSS_RANGE : HIGH_CROSS_RANGE;
          const v = w === 'low' ? x.low : x.high;
          return (
            <label key={w} className="flex items-center gap-1 text-[10px] text-zinc-400">
              <span className="w-16 shrink-0">{w === 'low' ? 'Low / mid' : 'Mid / high'}</span>
              <input
                type="range" min={range[0]} max={range[1]} step={w === 'low' ? 5 : 50} value={v}
                onChange={(e) => set(setCrossover(p, w, Number(e.target.value)), `${w}Cross`)}
                className="h-1 min-w-0 flex-1 accent-violet-400"
                aria-label={w === 'low' ? 'Low to mid crossover' : 'Mid to high crossover'}
              />
              <span className="w-10 shrink-0 text-right tabular-nums text-zinc-300">{hz(v)}Hz</span>
            </label>
          );
        })}
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
        {MB_BANDS.map((b) => {
          const s = bandSettings(p, b);
          return (
            <div key={b} className="rounded bg-black/30 p-1" data-testid={`studio-mb-band-${b}`}>
              <div className="mb-0.5 text-center text-[10px] font-medium text-zinc-300">{BAND_LABEL[b]}</div>
              {BAND_KNOBS.map((k) => (
                <label key={k.key} className="block text-[9px] text-zinc-500">
                  <span className="flex justify-between"><span>{k.label}</span><span className="tabular-nums text-zinc-300">{k.fmt(s[k.key])}</span></span>
                  <input
                    type="range" min={k.min} max={k.max} step={k.step} value={s[k.key]}
                    onChange={(e) => set(setBand(p, b, k.key, Number(e.target.value)), `${b}${k.key}`)}
                    className="h-1 w-full accent-violet-400"
                    aria-label={`${BAND_LABEL[b]} band ${k.label.toLowerCase()}`}
                  />
                </label>
              ))}
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
        {([
          { key: 'attack', label: 'Attack', min: 0.001, max: 0.2, step: 0.001, d: 0.02, fmt: (v: number) => `${Math.round(v * 1000)}ms` },
          { key: 'release', label: 'Release', min: 0.02, max: 1, step: 0.01, d: 0.25, fmt: (v: number) => `${Math.round(v * 1000)}ms` },
          { key: 'makeup', label: 'Makeup', min: 0, max: 12, step: 0.5, d: 0, fmt: (v: number) => `+${v.toFixed(1)}` },
        ]).map((k) => {
          const v = shared(k.key, k.d);
          return (
            <label key={k.key} className="block text-[9px] text-zinc-500">
              <span className="flex justify-between"><span>{k.label}</span><span className="tabular-nums text-zinc-300">{k.fmt(v)}</span></span>
              <input type="range" min={k.min} max={k.max} step={k.step} value={v} onChange={(e) => set({ ...p, [k.key]: Number(e.target.value) }, k.key)} className="h-1 w-full accent-violet-400" aria-label={`Multiband ${k.label.toLowerCase()}`} />
            </label>
          );
        })}
      </div>
    </div>
  );
}
