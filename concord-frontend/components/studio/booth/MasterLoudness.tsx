'use client';

/**
 * Loudness of the mix bus, read every frame from the engine's live meter:
 * momentary (400 ms), short-term (3 s), integrated and loudness range over
 * the current play, and true peak. A phase scope sits underneath.
 */

import { useRef } from 'react';
import { getStudioEngine, type MasterLoudnessReading } from '@/lib/daw/playback-engine';
import { useBeatFrame } from '../daw/engine-hooks';
import { PhaseScope } from './PhaseScope';

const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '—');

/** Text for each readout, so the meter and its tests agree on what "no reading" looks like. */
export function loudnessText(l: MasterLoudnessReading) {
  return {
    momentary: fmt(l.momentaryLufs),
    shortTerm: fmt(l.shortTermLufs),
    integrated: fmt(l.integratedLufs),
    range: Number.isFinite(l.integratedLufs) && l.rangeLu > 0 ? l.rangeLu.toFixed(1) : '—',
    truePeak: fmt(l.truePeakDbtp),
    peakZone: Number.isFinite(l.truePeakDbtp) && l.truePeakDbtp > -1 ? 'clip' : 'ok',
  };
}

const CELLS: Array<{ key: 'momentary' | 'shortTerm' | 'integrated' | 'range' | 'truePeak'; label: string; unit: string; hint: string }> = [
  { key: 'momentary', label: 'Momentary', unit: 'LUFS', hint: 'Last 0.4 seconds' },
  { key: 'shortTerm', label: 'Short-term', unit: 'LUFS', hint: 'Last 3 seconds' },
  { key: 'integrated', label: 'Integrated', unit: 'LUFS', hint: 'Whole play so far' },
  { key: 'range', label: 'Range', unit: 'LU', hint: 'How much the loudness moves' },
  { key: 'truePeak', label: 'True peak', unit: 'dBTP', hint: 'Highest peak, including between samples' },
];

export function MasterLoudness({ read, readStereo }: {
  read?: () => MasterLoudnessReading;
  readStereo?: () => { left: Float32Array; right: Float32Array } | null;
} = {}) {
  const spans = useRef<Partial<Record<string, HTMLSpanElement | null>>>({});
  useBeatFrame(() => {
    const t = loudnessText(read ? read() : getStudioEngine().masterLoudness());
    for (const c of CELLS) {
      const el = spans.current[c.key];
      if (el) el.textContent = t[c.key];
    }
    const tp = spans.current.truePeak;
    if (tp) tp.dataset.zone = t.peakZone;
  });
  return (
    <div className="bo-well mt-2 rounded-md p-2" data-testid="booth-loudness">
      <div className="grid grid-cols-2 gap-2">
        {CELLS.map((c) => (
          <div key={c.key} title={c.hint} data-testid={`booth-loudness-${c.key}`} className={c.key === 'truePeak' ? 'col-span-2' : undefined}>
            <div className="bo-engrave text-[10px]">{c.label}</div>
            <div>
              <span ref={(el) => { spans.current[c.key] = el; }} className={`bo-led text-lg${c.key === 'truePeak' ? ' bo-peak' : ''}`} aria-label={`${c.label} ${c.unit}`}>—</span>{' '}
              <span className="text-[10px] text-zinc-500">{c.unit}</span>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-1 text-[10px] leading-snug text-zinc-500">Streaming targets sit near −14 LUFS integrated with true peak under −1 dBTP. Measured over the current play; resets when you stop.</p>
      <PhaseScope read={readStereo} />
    </div>
  );
}
