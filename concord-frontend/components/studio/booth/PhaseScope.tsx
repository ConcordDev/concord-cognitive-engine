'use client';

/** Goniometer and correlation meter for the master. */

import { useRef } from 'react';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { phaseLabel, phaseReading, scopePoints, type ScopePoint } from '@/lib/daw/phase-scope';
import { useBeatFrame } from '../daw/engine-hooks';

export const SCOPE_SIZE = 112;

function paint(canvas: HTMLCanvasElement, points: ScopePoint[]) {
  let g: CanvasRenderingContext2D | null = null;
  try { g = canvas.getContext('2d'); } catch { g = null; }
  if (!g) return;
  const s = canvas.width;
  const h = s / 2;
  g.clearRect(0, 0, s, s);
  g.strokeStyle = 'rgba(255,255,255,0.12)';
  g.beginPath();
  g.moveTo(h, 0); g.lineTo(h, s);
  g.moveTo(0, h); g.lineTo(s, h);
  g.stroke();
  g.fillStyle = 'rgba(52,211,153,0.7)';
  for (const p of points) g.fillRect(h + p.x * h, h - p.y * h, 1, 1);
}

export function PhaseScope({ read }: { read?: () => { left: Float32Array; right: Float32Array } | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const corr = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  useBeatFrame(() => {
    const st = read ? read() : getStudioEngine().masterStereo?.() ?? null;
    if (!st) return;
    const r = phaseReading(st.left, st.right);
    if (corr.current) {
      corr.current.textContent = r.zone === 'silent' ? '—' : (r.correlation > 0 ? '+' : '') + r.correlation.toFixed(2);
      corr.current.dataset.zone = r.zone;
    }
    if (label.current) label.current.textContent = phaseLabel(r.zone);
    if (canvas.current) paint(canvas.current, r.zone === 'silent' ? [] : scopePoints(st.left, st.right));
  });
  return (
    <div className="mt-2 flex items-center gap-2" data-testid="booth-phase">
      <canvas ref={canvas} width={SCOPE_SIZE} height={SCOPE_SIZE} className="h-16 w-16 flex-shrink-0 rounded bg-black/40" aria-label="Phase scope" role="img" />
      <div className="min-w-0 text-[10px]">
        <div className="bo-engrave">Phase</div>
        <span ref={corr} className="bo-led text-base" aria-label="Correlation" data-testid="booth-phase-correlation">—</span>
        <div><span ref={label} className="text-zinc-500" data-testid="booth-phase-label">No signal</span></div>
      </div>
    </div>
  );
}
