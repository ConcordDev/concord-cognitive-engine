'use client';
/** Shared Bench identity tokens + honest charts (recorded/entered points only). */
/* Bench identity: lab-coat warm paper, brushed stainless, borosilicate
   green-grey, flame orange as the sole action colour. */
export const chip = 'inline-flex items-center gap-1 rounded-full bg-[#eef4ec] border border-[#cfe0cb] text-[#2f5d3a] px-2 py-0.5 text-[11px] font-medium';
export const chipAmber = 'inline-flex items-center gap-1 rounded-full bg-[#fdf3e3] border border-[#f0dcb4] text-[#7c5410] px-2 py-0.5 text-[11px] font-medium';
export const chipStone = 'inline-flex items-center gap-1 rounded-full bg-[#f3f0e8] border border-[#e3ddd0] text-[#6b6557] px-2 py-0.5 text-[11px] font-medium';
export const card = 'rounded-xl border border-[#e3ddd0] bg-[#fffdf8] shadow-[inset_0_1px_0_#ffffff,0_1px_2px_rgba(80,66,40,0.05),0_10px_28px_-18px_rgba(80,66,40,0.35)]';
export const input = 'min-h-[40px] rounded-lg border border-[#d8d0bf] bg-white px-3 text-sm text-stone-900 shadow-[inset_0_1px_2px_rgba(80,66,40,0.06)] outline-none placeholder:text-stone-400 focus:border-[#7d9b84] focus:ring-2 focus:ring-[#7d9b84]/25';
export const btn = 'shrink-0 min-h-[40px] rounded-lg border border-[#d8d0bf] bg-gradient-to-b from-white to-[#f6f2e9] px-3 text-sm font-medium text-stone-800 shadow-[0_1px_2px_rgba(80,66,40,0.08)] transition hover:from-[#fffdf8] hover:to-[#efe9da] active:translate-y-px disabled:opacity-50';
export const primary = 'shrink-0 min-h-[44px] rounded-[10px] bg-gradient-to-b from-[#f97316] to-[#ea580c] px-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_6px_16px_-6px_rgba(234,88,12,0.65)] transition hover:from-[#fb923c] hover:to-[#f97316] active:translate-y-px disabled:opacity-50';
export const eyebrow = 'text-[11px] font-semibold uppercase tracking-[0.14em] text-[#8a8271]';
export const selectedRow = 'bg-[#eef4ec] ring-1 ring-[#cfe0cb]';
export type Act = (action: string, params: Record<string, unknown>, okMsg?: string) => Promise<any | null>;

export function ComputedChip({ from }: { from: string }) {
  return <span className={chip}>computed here · from {from} · formula shown</span>;
}

/** Scatter + optional fit polyline. Points are entered/recorded values only. */
export function ScatterChart({ points, fit, xLabel, yLabel, height }: {
  points: { x: number; y: number }[]; fit?: { x: number; y: number }[]; xLabel: string; yLabel: string; height?: number;
}) {
  const all = [...points, ...(fit || [])];
  if (!all.length) return null;
  const W = 520, H = height ?? 260, P = 42;
  const xs = all.map(p => p.x), ys = all.map(p => p.y);
  let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (x0 === x1) { x0 -= 1; x1 += 1; } if (y0 === y1) { y0 -= 1; y1 += 1; }
  const sx = (x: number) => P + ((x - x0) / (x1 - x0)) * (W - P - 12);
  const sy = (y: number) => H - P - ((y - y0) / (y1 - y0)) * (H - P - 12);
  const fmt = (v: number) => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${yLabel} versus ${xLabel}, ${points.length} entered points`}>
      {[0, 0.25, 0.5, 0.75, 1].map(t => (
        <g key={t}>
          <line x1={P} x2={W - 12} y1={sy(y0 + t * (y1 - y0))} y2={sy(y0 + t * (y1 - y0))} stroke="#ece5d5" strokeDasharray="2 3" />
          <text x={P - 5} y={sy(y0 + t * (y1 - y0)) + 3} textAnchor="end" fontSize="10" fill="#8a8271" fontFamily="ui-monospace,monospace">{fmt(y0 + t * (y1 - y0))}</text>
          <text x={sx(x0 + t * (x1 - x0))} y={H - P + 15} textAnchor="middle" fontSize="10" fill="#8a8271" fontFamily="ui-monospace,monospace">{fmt(x0 + t * (x1 - x0))}</text>
        </g>
      ))}
      {(fit && fit.length > 1 ? fit : points.length > 1 ? [...points].sort((a, b) => a.x - b.x) : []).length > 1 && (
        <polygon fill="#f97316" fillOpacity="0.10" stroke="none"
          points={`${sx((fit && fit.length > 1 ? fit : [...points].sort((a, b) => a.x - b.x))[0].x)},${sy(y0)} ${(fit && fit.length > 1 ? fit : [...points].sort((a, b) => a.x - b.x)).map(p => `${sx(p.x)},${sy(p.y)}`).join(' ')} ${sx((fit && fit.length > 1 ? fit : [...points].sort((a, b) => a.x - b.x)).slice(-1)[0].x)},${sy(y0)}`} />
      )}
      <line x1={P} x2={P} y1={12} y2={H - P} stroke="#d8d0bf" />
      <line x1={P} x2={W - 12} y1={H - P} y2={H - P} stroke="#d8d0bf" />
      {fit && fit.length > 1 && <polyline fill="none" stroke="#ea580c" strokeWidth="2.5" strokeLinejoin="round" points={fit.map(p => `${sx(p.x)},${sy(p.y)}`).join(' ')} />}
      {!fit && points.length > 1 && <polyline fill="none" stroke="#ea580c" strokeWidth="2" strokeLinejoin="round" points={[...points].sort((a, b) => a.x - b.x).map(p => `${sx(p.x)},${sy(p.y)}`).join(' ')} />}
      {points.map((p, i) => <g key={i}><circle cx={sx(p.x)} cy={sy(p.y)} r="8" fill="#2f5d3a" fillOpacity="0.12" /><circle cx={sx(p.x)} cy={sy(p.y)} r="4.5" fill="#2f5d3a" stroke="#fffdf8" strokeWidth="1.5" /></g>)}
      <text x={(W + P) / 2} y={H - 4} textAnchor="middle" fontSize="11" fill="#57534e">{xLabel}</text>
      <text x={12} y={H / 2} textAnchor="middle" fontSize="11" fill="#57534e" transform={`rotate(-90 12 ${H / 2})`}>{yLabel}</text>
    </svg>
  );
}

/** Levey–Jennings: entered control values against mean ±1/2/3 SD bands. */
export function LeveyJennings({ values, mean, sd }: { values: number[]; mean: number; sd: number }) {
  if (values.length < 2 || !(sd > 0)) return null;
  const W = 520, H = 240, P = 46;
  const lo = Math.min(mean - 3.4 * sd, ...values), hi = Math.max(mean + 3.4 * sd, ...values);
  const sx = (i: number) => P + (i / Math.max(1, values.length - 1)) * (W - P - 14);
  const sy = (v: number) => 12 + ((hi - v) / (hi - lo)) * (H - 44);
  const bands: [number, string, string][] = [[3, '#fca5a5', '+3s'], [2, '#fcd34d', '+2s'], [1, '#d6d3d1', '+1s'], [0, '#047857', 'mean'], [-1, '#d6d3d1', '−1s'], [-2, '#fcd34d', '−2s'], [-3, '#fca5a5', '−3s']];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Levey-Jennings chart, ${values.length} entered controls`}>
      {bands.map(([k, color, label]) => (
        <g key={label}>
          <line x1={P} x2={W - 14} y1={sy(mean + k * sd)} y2={sy(mean + k * sd)} stroke={color} strokeWidth={k === 0 ? 2 : 1} strokeDasharray={k === 0 ? '' : '4 3'} />
          <text x={P - 5} y={sy(mean + k * sd) + 3} textAnchor="end" fontSize="10" fill="#8a8271" fontFamily="ui-monospace,monospace">{label}</text>
        </g>
      ))}
      <polyline fill="none" stroke="#44403c" strokeWidth="1.5" points={values.map((v, i) => `${sx(i)},${sy(v)}`).join(' ')} />
      {values.map((v, i) => {
        const z = Math.abs((v - mean) / sd);
        return <circle key={i} cx={sx(i)} cy={sy(v)} r="4.5" fill={z > 3 ? '#dc2626' : z > 2 ? '#d97706' : '#047857'} stroke="#fff" strokeWidth="1.5" />;
      })}
      <text x={(W + P) / 2} y={H - 4} textAnchor="middle" fontSize="11" fill="#57534e">control order as entered</text>
    </svg>
  );
}

export const parsePairs = (text: string) => text.split('\n').map(l => l.trim()).filter(Boolean)
  .map(l => l.split(/[,\t ]+/).map(Number)).filter(a => a.length >= 2 && a.every(Number.isFinite));
