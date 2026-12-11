'use client';

/**
 * Spectrum analyzer for the master: 1/6-octave bands from 20 Hz to 20 kHz
 * on a log axis, with an optional 4.5 dB/octave slope and peak hold.
 */

import { useMemo, useRef, useState } from 'react';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import {
  DEFAULT_SLOPE_DB_PER_OCT,
  SPECTRUM_FLOOR_DB,
  binsToBands,
  fmtHz,
  freqToX,
  holdPeaks,
  levelToY,
  makeBands,
  strongestBand,
  tilt,
  type Band,
} from '@/lib/daw/spectrum';
import { useBeatFrame } from '../daw/engine-hooks';

export type SpectrumSource = () => { bins: Float32Array; sampleRate: number; fftSize: number } | null;

const W = 240;
const H = 96;
const GRID_HZ = [100, 1000, 10000];

function paint(canvas: HTMLCanvasElement, bands: Band[], now: Float32Array, held: Float32Array | null) {
  let g: CanvasRenderingContext2D | null = null;
  try { g = canvas.getContext('2d'); } catch { g = null; }
  if (!g) return;
  const w = canvas.width;
  const h = canvas.height;
  g.clearRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,0.08)';
  g.beginPath();
  for (const hz of GRID_HZ) { const x = freqToX(hz) * w; g.moveTo(x, 0); g.lineTo(x, h); }
  for (let db = -12; db > SPECTRUM_FLOOR_DB; db -= 24) { const y = levelToY(db) * h; g.moveTo(0, y); g.lineTo(w, y); }
  g.stroke();
  g.beginPath();
  g.moveTo(0, h);
  bands.forEach((b, i) => g!.lineTo(freqToX(b.center) * w, levelToY(now[i]) * h));
  g.lineTo(w, h);
  g.closePath();
  g.fillStyle = 'rgba(56,189,248,0.35)';
  g.fill();
  if (held) {
    g.strokeStyle = 'rgba(251,191,36,0.8)';
    g.beginPath();
    bands.forEach((b, i) => {
      const x = freqToX(b.center) * w;
      const y = levelToY(held[i]) * h;
      if (i === 0) g!.moveTo(x, y); else g!.lineTo(x, y);
    });
    g.stroke();
  }
}

export function SpectrumAnalyzer({ read }: { read?: SpectrumSource }) {
  const bands = useMemo(() => makeBands(), []);
  const [slope, setSlope] = useState(true);
  const [hold, setHold] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const strongest = useRef<HTMLSpanElement>(null);
  const held = useRef<Float32Array | null>(null);
  const last = useRef(0);

  useBeatFrame(() => {
    const src = read ? read() : getStudioEngine().masterSpectrum?.() ?? null;
    if (!src) return;
    const raw = binsToBands(src.bins, src.sampleRate, src.fftSize, bands);
    const top = strongestBand(raw, bands);
    if (strongest.current) strongest.current.textContent = top ? fmtHz(top.center) : '—';
    const shown = slope ? raw.map((db, i) => tilt(db, bands[i].center, DEFAULT_SLOPE_DB_PER_OCT)) : raw;
    const t = typeof performance !== 'undefined' ? performance.now() / 1000 : 0;
    const dt = last.current ? t - last.current : 0;
    last.current = t;
    held.current = hold ? holdPeaks(held.current ?? shown, shown, dt) : null;
    if (canvas.current) paint(canvas.current, bands, shown, held.current);
  });

  return (
    <div className="bo-well mt-2 rounded-md p-2 text-[10px]" data-testid="booth-spectrum">
      <div className="flex items-center justify-between">
        <span className="bo-engrave">Spectrum</span>
        <span className="text-zinc-500">Strongest <span ref={strongest} className="text-zinc-300" data-testid="booth-spectrum-strongest">—</span></span>
      </div>
      <canvas ref={canvas} width={W} height={H} className="mt-1 h-20 w-full rounded bg-black/40" role="img" aria-label="Master spectrum, 20 Hz to 20 kHz" />
      <div className="relative h-3 text-zinc-500" aria-hidden="true">
        {GRID_HZ.map((hz) => (
          <span key={hz} className="absolute -translate-x-1/2" style={{ left: `${freqToX(hz) * 100}%` }}>{fmtHz(hz).replace(' ', '')}</span>
        ))}
      </div>
      <div className="mt-1 flex gap-3">
        <label className="flex items-center gap-1" title="Tilts the curve 4.5 dB per octave so a balanced mix looks about flat">
          <input type="checkbox" checked={slope} onChange={(e) => setSlope(e.target.checked)} data-testid="booth-spectrum-slope" /> Slope 4.5 dB/oct
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={hold} onChange={(e) => { setHold(e.target.checked); held.current = null; }} data-testid="booth-spectrum-hold" /> Hold peaks
        </label>
      </div>
    </div>
  );
}
