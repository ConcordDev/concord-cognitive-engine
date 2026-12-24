'use client';
/** Pieces every Bench room uses: class names from the one token file, and charts that draw only entered or recorded points. */
import { useEffect, useRef, useState } from 'react';
import css from './bench.module.css';
import type { Act } from './useBench';

export type { Act };
export const chip = css.chip;
export const chipAmber = `${css.chip} ${css.warn}`;
export const chipBad = `${css.chip} ${css.bad}`;
export const chipStone = `${css.chip} ${css.plain}`;
export const card = css.card;
export const input = css.field;
export const btn = css.button;
export const primary = css.act;

/** Says where a computed number came from. */
export function ComputedChip({ from }: { from: string }) {
  return <span className={chipStone}>Computed from {from}</span>;
}

/** Scatter + optional fit polyline. Points are entered/recorded values only. */
/** The width the chart really has, so its text keeps one size on a phone and on a wide screen. */
function useWidth(first: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [w, setW] = useState(first);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(([e]) => { if (e.contentRect.width > 0) setW(Math.max(260, Math.round(e.contentRect.width))); });
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, w] as const;
}

export function ScatterChart({ points, fit, xLabel, yLabel, height, mark, crossed = [] }: {
  points: { x: number; y: number }[]; mark?: { x: number; label: string }; crossed?: { x: number; y: number }[]; fit?: { x: number; y: number }[]; xLabel: string; yLabel: string; height?: number;
}) {
  const all = [...points, ...crossed, ...(fit || [])];
  const [ref, W] = useWidth(520);
  const H = height ?? 300, P = 60, R = 26, empty = !all.length;
  if (empty) all.push({ x: 0, y: 0 }, { x: 1, y: 1 });
  const xs = all.map(p => p.x), ys = all.map(p => p.y);
  let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (x0 === x1) { x0 -= 1; x1 += 1; } if (y0 === y1) { y0 -= 1; y1 += 1; }
  const sx = (x: number) => P + ((x - x0) / (x1 - x0)) * (W - P - R);
  const sy = (y: number) => H - P - ((y - y0) / (y1 - y0)) * (H - P - 12);
  const fmt = (v: number) => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} height={H} className="w-full" role="img" aria-label={`${yLabel} versus ${xLabel}, ${points.length} entered points`}>
      {[0, 0.25, 0.5, 0.75, 1].map(t => (
        <g key={t}>
          <line x1={P} x2={W - R} y1={sy(y0 + t * (y1 - y0))} y2={sy(y0 + t * (y1 - y0))} stroke="var(--line)" strokeDasharray="2 3" />
          <text x={P - 5} y={sy(y0 + t * (y1 - y0)) + 3} textAnchor="end" fontSize="12" fill="var(--faint)" fontFamily="var(--mono)">{!empty && fmt(y0 + t * (y1 - y0))}</text>
          <text x={sx(x0 + t * (x1 - x0))} y={H - P + 15} textAnchor="middle" fontSize="12" fill="var(--faint)" fontFamily="var(--mono)">{!empty && fmt(x0 + t * (x1 - x0))}</text>
        </g>
      ))}
      {(fit && fit.length > 1 ? fit : points.length > 1 ? [...points].sort((a, b) => a.x - b.x) : []).length > 1 && (
        <polygon fill="var(--glass)" fillOpacity="0.10" stroke="none"
          points={`${sx((fit && fit.length > 1 ? fit : [...points].sort((a, b) => a.x - b.x))[0].x)},${sy(y0)} ${(fit && fit.length > 1 ? fit : [...points].sort((a, b) => a.x - b.x)).map(p => `${sx(p.x)},${sy(p.y)}`).join(' ')} ${sx((fit && fit.length > 1 ? fit : [...points].sort((a, b) => a.x - b.x)).slice(-1)[0].x)},${sy(y0)}`} />
      )}
      <line x1={P} x2={P} y1={12} y2={H - P} stroke="var(--edge)" />
      <line x1={P} x2={W - R} y1={H - P} y2={H - P} stroke="var(--edge)" />
      {fit && fit.length > 1 && <polyline fill="none" stroke="var(--glass)" strokeWidth="2.5" strokeLinejoin="round" points={fit.map(p => `${sx(p.x)},${sy(p.y)}`).join(' ')} />}
      {!fit && points.length > 1 && <polyline fill="none" stroke="var(--glass)" strokeWidth="2" strokeLinejoin="round" points={[...points].sort((a, b) => a.x - b.x).map(p => `${sx(p.x)},${sy(p.y)}`).join(' ')} />}
      {points.map((p, i) => <g key={i}><circle cx={sx(p.x)} cy={sy(p.y)} r="8" fill="var(--glass)" fillOpacity="0.12" /><circle cx={sx(p.x)} cy={sy(p.y)} r="4.5" fill="var(--glass)" stroke="var(--coat)" strokeWidth="1.5" /></g>)}
      {crossed.map((p, i) => <path key={i} d={`M${sx(p.x) - 4} ${sy(p.y) - 4}l8 8m0 -8l-8 8`} stroke="var(--faint)" strokeWidth="1.5" />)}
      {mark && <g><line x1={sx(mark.x)} x2={sx(mark.x)} y1={12} y2={H - P} stroke="var(--ink)" strokeWidth="1.5" strokeDasharray="5 3" /><text x={sx(mark.x) + (mark.x > (x0 + x1) / 2 ? -6 : 6)} y={22} textAnchor={mark.x > (x0 + x1) / 2 ? 'end' : 'start'} fontSize="12" fontWeight="600" fill="var(--ink)">{mark.label}</text></g>}
      <text x={(W + P - R) / 2} y={H - 10} textAnchor="middle" fontSize="13" fill="var(--muted)">{xLabel}</text>
      <text x={12} y={H / 2} textAnchor="middle" fontSize="13" fill="var(--muted)" transform={`rotate(-90 12 ${H / 2})`}>{yLabel}</text>
      {empty && <text x={(W + P) / 2} y={(H - P) / 2 + 6} textAnchor="middle" fontSize="14" fill="var(--muted)">Your points are drawn here</text>}
    </svg>
  );
}

/** Levey–Jennings: entered control values against mean ±1/2/3 SD bands. */
export function LeveyJennings({ values, mean, sd }: { values: number[]; mean: number; sd: number }) {
  const [ref, W] = useWidth(520);
  if (values.length && !(sd > 0)) return null;
  const H = 290, P = 52;
  const lo = Math.min(mean - 3.4 * sd, ...values), hi = Math.max(mean + 3.4 * sd, ...values);
  const sx = (i: number) => P + (i / Math.max(1, values.length - 1)) * (W - P - 14);
  const sy = (v: number) => 12 + ((hi - v) / (hi - lo)) * (H - 44);
  const bands: [number, string, string][] = [[3, 'var(--bad)', '+3s'], [2, 'var(--warn-line)', '+2s'], [1, 'var(--line)', '+1s'], [0, 'var(--glass)', 'mean'], [-1, 'var(--line)', '−1s'], [-2, 'var(--warn-line)', '−2s'], [-3, 'var(--bad)', '−3s']];
  return (
    <svg ref={ref} height={H} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Levey-Jennings chart, ${values.length} entered controls`}>
      {bands.map(([k, color, label]) => (
        <g key={label}>
          <line x1={P} x2={W - 14} y1={sy(mean + k * sd)} y2={sy(mean + k * sd)} stroke={color} strokeWidth={k === 0 ? 2 : 1} strokeDasharray={k === 0 ? '' : '4 3'} />
          <text x={P - 5} y={sy(mean + k * sd) + 3} textAnchor="end" fontSize="12" fill="var(--faint)" fontFamily="var(--mono)">{label}</text>
        </g>
      ))}
      <polyline fill="none" stroke="var(--ink)" strokeWidth="1.5" points={values.map((v, i) => `${sx(i)},${sy(v)}`).join(' ')} />
      {values.map((v, i) => {
        const z = Math.abs((v - mean) / sd);
        return <circle key={i} cx={sx(i)} cy={sy(v)} r="4.5" fill={z > 3 ? 'var(--bad)' : z > 2 ? 'var(--warn)' : 'var(--glass)'} stroke="var(--coat)" strokeWidth="1.5" />;
      })}
      <text x={(W + P) / 2} y={H - 4} textAnchor="middle" fontSize="13" fill="var(--muted)">{values.length ? 'control order as entered' : 'your controls are drawn here'}</text>
    </svg>
  );
}

export const parsePairs = (text: string) => text.split('\n').map(l => l.trim()).filter(Boolean)
  .map(l => l.split(/[,\t ]+/).map(Number)).filter(a => a.length >= 2 && a.every(Number.isFinite));
