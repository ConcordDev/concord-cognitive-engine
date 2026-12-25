/** Drawn artwork for a page with no picture yet, one kind for each look. The same event always gets the same drawing. */
import type { Theme } from './kit';

const roll = (seed: string) => { let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; };
const W = 1200, H = 420;

function garden(r: () => number) {
  const out: React.ReactNode[] = [];
  // Two hanging boughs that meet in the middle, leaves turning with the branch.
  for (const side of [0, 1]) for (let b = 0; b < 5; b++) {
    const y0 = -30 + b * 26, len = 640 - b * 62, pts: [number, number, number][] = [];
    for (let i = 0; i <= 34; i++) { const t = i / 34, x = t * len, y = y0 + Math.sin(t * 2.4 + b * 0.5) * (120 - b * 14) + t * t * 50; pts.push([side ? W - x : x, y, t]); }
    out.push(<path key={`s${side}${b}`} d={`M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`} fill="none" stroke="var(--g3)" strokeWidth={2.4 - b * 0.3} />);
    for (const [x, y, t] of pts) for (let k = 0; k < 2; k++) { const s = (20 - 9 * t) * (0.7 + r() * 0.6), a = (k ? 58 : -58) + r() * 40 - 20 + (side ? 180 : 0); out.push(<path key={`l${side}${b}${x}${k}`} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${a.toFixed(0)})`} d={`M0 0Q${s} ${-s * 0.55} ${s * 2} 0Q${s} ${s * 0.55} 0 0`} fill={`var(--g${1 + Math.floor(r() * 3)})`} opacity={0.8 + r() * 0.2} />); }
    for (let k = 0; k < 6; k++) { const [x, y] = pts[Math.floor(4 + r() * 29)], s = 7 + r() * 9; out.push(<g key={`f${side}${b}${k}`} transform={`translate(${x.toFixed(1)} ${(y + 4).toFixed(1)}) rotate(${(r() * 72).toFixed(0)})`}>{[0, 72, 144, 216, 288].map((a) => <ellipse key={a} transform={`rotate(${a})`} cx={s * 0.72} rx={s * 0.72} ry={s * 0.5} fill="var(--g4)" />)}<circle r={s * 0.32} fill="var(--g5)" /></g>); }
  }
  return out;
}
const confetti = (r: () => number) => Array.from({ length: 230 }, (_, i) => { const x = r() * W, y = Math.pow(r(), 1.5) * H, s = 6 + r() * 13, c = `var(--g${1 + (i % 5)})`, t = `translate(${x.toFixed(0)} ${y.toFixed(0)}) rotate(${(r() * 360).toFixed(0)})`; return i % 3 === 0 ? <circle key={i} cx={x} cy={y} r={s * 0.45} fill={c} /> : i % 3 === 1 ? <rect key={i} transform={t} width={s * 1.5} height={s * 0.55} rx="1.5" fill={c} /> : <path key={i} transform={t} d={`M0 0q${s * 0.5} ${-s * 0.6} ${s} 0t${s} 0`} fill="none" stroke={c} strokeWidth="4" strokeLinecap="round" />; });
const poster = (r: () => number) => { const cx = W * (0.3 + r() * 0.4), n = 22; return [...Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2, b = ((i + 0.5) / n) * Math.PI * 2, R = 1400; return <path key={i} d={`M${cx} ${H * 1.05}L${cx + Math.cos(a) * R} ${H * 1.05 + Math.sin(a) * R}L${cx + Math.cos(b) * R} ${H * 1.05 + Math.sin(b) * R}Z`} fill="var(--g1)" />; }), ...Array.from({ length: 11 }, (_, i) => <circle key={`r${i}`} cx={cx} cy={H * 1.05} r={300 - i * 28} fill={i % 2 ? 'var(--g2)' : 'var(--g3)'} />)]; };
const clean = (r: () => number) => Array.from({ length: 9 }, (_, i) => { const w = W / 9, k = Math.floor(r() * 4), x = i * w; return Array.from({ length: 4 }, (_, j) => { const y = (j * H) / 4, h = H / 4, c = `var(--g${1 + ((i * 3 + j * 2 + k) % 4)})`; return (i + j + k) % 3 === 0 ? <path key={`${i}${j}`} d={`M${x} ${y + h}A${w} ${h} 0 0 1 ${x + w} ${y}V${y + h}Z`} fill={c} /> : (i + j + k) % 3 === 1 ? <rect key={`${i}${j}`} x={x} y={y} width={w + 0.5} height={h + 0.5} fill={c} /> : <circle key={`${i}${j}`} cx={x + w / 2} cy={y + h / 2} r={h * 0.36} fill={c} />; }); });
const awning = () => Array.from({ length: 15 }, (_, i) => { const w = W / 15, x = i * w; return <path key={i} d={`M${x} 0H${x + w}V300A${w / 2} ${w / 2} 0 0 1 ${x} 300Z`} fill={i % 2 ? 'var(--g1)' : 'var(--g2)'} />; });
const plain = () => [0, 1, 2].map((i) => <rect key={i} x={24 + i * 12} y={24 + i * 12} width={W - 48 - i * 24} height={H - 48 - i * 24} fill="none" stroke="var(--g1)" strokeWidth={i === 1 ? 5 : 1.5} />);

export default function Art({ theme, seed }: { theme: Theme; seed: string }) {
  const r = roll(seed), draw = { garden, confetti, poster, clean, awning, plain, marquee: () => null }[theme](r);
  return draw && <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio={theme === 'plain' ? 'none' : 'xMidYMin slice'} aria-hidden="true">{draw}</svg>;
}
