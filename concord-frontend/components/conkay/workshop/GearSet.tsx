'use client';

/**
 * A planetary gear set, drawn from its own numbers: 20 teeth in the middle, four
 * planets of 14, and a ring of 48 (20 + 2 × 14). The teeth mesh, and moving the
 * pointer turns each gear at its real ratio with the arm held still. It never
 * moves by itself: in ConKay, motion on its own means Kay is doing something.
 */
import { useEffect, useId, useRef } from 'react';

export const TEETH = { sun: 20, planet: 14, ring: 48 };
/** Turns of each gear for one turn of the middle one, with the arm held still. */
export const RATIO = { sun: 1, planet: -TEETH.sun / TEETH.planet, ring: -TEETH.sun / TEETH.ring };
const MODULE = 3.5, DEPTH = 9;
const pt = (r: number, a: number) => `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;

/** Outline of a gear with a tooth centred on angle 0. A ring's teeth point inwards. */
export function outline(teeth: number, inward = false): string {
  const r = (teeth * MODULE) / 2, step = (2 * Math.PI) / teeth;
  const tip = r + (inward ? -3 : 3), root = r + (inward ? 3.8 : -3.8);
  const at: string[] = [];
  for (let i = 0; i < teeth; i++) for (const [rad, off] of [[root, -0.31], [tip, -0.13], [tip, 0.13], [root, 0.31]]) at.push(pt(rad, (i + off) * step));
  return `M${at.join('L')}Z`;
}
const hole = (r: number) => `M${r} 0A${r} ${r} 0 1 0 ${-r} 0A${r} ${r} 0 1 0 ${r} 0Z`;
const holes = (n: number, at: number, r: number) => Array.from({ length: n }, (_, i) => { const a = ((i + 0.5) * 2 * Math.PI) / n, x = at * Math.cos(a), y = at * Math.sin(a); return `M${(x + r).toFixed(2)} ${y.toFixed(2)}a${r} ${r} 0 1 0 ${-2 * r} 0a${r} ${r} 0 1 0 ${2 * r} 0Z`; }).join('');
const SUN = outline(TEETH.sun) + hole(9), PLANET = outline(TEETH.planet) + hole(6.5), RING = `M104 0A104 104 0 1 0 -104 0A104 104 0 1 0 104 0Z${outline(TEETH.ring, true)}${holes(12, 96, 2.6)}`;
const ARM = ((TEETH.sun + TEETH.planet) * MODULE) / 2;

function Gear({ d, turn, start = 0, x = 0, y = 0, top, side }: { d: string; turn: number; start?: number; x?: number; y?: number; top: string; side: string }) {
  const layer = (lift: number, fill: string, edge?: string) => (
    <g key={lift} transform={`translate(0 ${lift}) scale(1 .6) translate(${x} ${y})`}><g style={{ transform: `rotate(calc(var(--turn, 0) * ${turn}deg))` }}><path d={d} transform={`rotate(${start})`} fill={fill} fillRule="evenodd" stroke={edge} strokeWidth=".7" vectorEffect="non-scaling-stroke" /></g></g>
  );
  return <>{Array.from({ length: DEPTH }, (_, i) => layer(DEPTH - i, side))}{layer(0, top, '#ffffff66')}</>;
}

export function GearSet({ className }: { className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const move = (e: PointerEvent) => ref.current?.style.setProperty('--turn', ((e.clientX + e.clientY) / 12).toFixed(2));
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);
  const id = useId();
  const paint = (name: string) => `url(#${id}${name})`;
  const half = 180 / TEETH.planet;
  return (
    <svg ref={ref} className={className} viewBox="-122 -80 244 168" aria-hidden="true" data-testid="kay-gears">
      <defs>
        <linearGradient id={`${id}steel`} gradientUnits="userSpaceOnUse" x1="-104" y1="-104" x2="104" y2="104"><stop stopColor="#eef3f8" /><stop offset=".22" stopColor="#7d8996" /><stop offset=".4" stopColor="#c5ced8" /><stop offset=".58" stopColor="#4b5561" /><stop offset=".78" stopColor="#98a3af" /><stop offset="1" stopColor="#39424d" /></linearGradient>
        <linearGradient id={`${id}part`} gradientUnits="userSpaceOnUse" x1="-26" y1="-26" x2="26" y2="26"><stop stopColor="#fbfdff" /><stop offset=".45" stopColor="#8f9ba8" /><stop offset=".6" stopColor="#d3dae2" /><stop offset="1" stopColor="#56616d" /></linearGradient>
        <linearGradient id={`${id}hot`} gradientUnits="userSpaceOnUse" x1="-34" y1="-34" x2="34" y2="34"><stop stopColor="#ffd9ba" /><stop offset=".35" stopColor="#f2762e" /><stop offset=".55" stopColor="#ffae78" /><stop offset="1" stopColor="#a13e0c" /></linearGradient>
        <radialGradient id={`${id}floor`}><stop stopColor="#f2762e" stopOpacity=".42" /><stop offset=".6" stopColor="#f2762e" stopOpacity=".1" /><stop offset="1" stopColor="#f2762e" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx="0" cy="22" rx="121" ry="64" fill={paint('floor')} />
      <ellipse cx="0" cy="15" rx="106" ry="65" fill="#05070a" opacity=".75" />
      <Gear d={RING} turn={RATIO.ring} top={paint('steel')} side="#1d242c" />
      {[270, 180, 0, 90].map((a) => <Gear key={a} d={PLANET} turn={RATIO.planet} start={a + 180 + half} x={ARM * Math.cos((a * Math.PI) / 180)} y={ARM * Math.sin((a * Math.PI) / 180)} top={paint('part')} side="#2c353f" />)}
      <Gear d={SUN} turn={RATIO.sun} top={paint('hot')} side="#6b2a0a" />
    </svg>
  );
}
