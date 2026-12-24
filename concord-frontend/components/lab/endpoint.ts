/** Same rule as the server's endpointOf (server/lib/lab-bench.js); a test runs both on the same points. */
import type { Point } from './useBench';

export type Endpoint = { found: true; x: number; between: [number, number]; points: number } | { found: false; why: string };
export function endpointOf(points: Point[]): Endpoint {
  const by = new Map<number, number>();
  for (const p of points) if (!p.struck && Number.isFinite(p.x) && Number.isFinite(p.y)) by.set(p.x, p.y);
  const pts = [...by].map(([x, y]) => ({ x, y })).sort((a, b) => a.x - b.x);
  if (pts.length < 5) return { found: false, why: `Log ${5 - pts.length} more ${pts.length === 4 ? 'point' : 'points'} to look for an endpoint.` };
  const d1 = pts.slice(1).map((p, i) => ({ x: (p.x + pts[i].x) / 2, v: (p.y - pts[i].y) / (p.x - pts[i].x) }));
  let k = 0;
  d1.forEach((d, i) => { if (Math.abs(d.v) > Math.abs(d1[k].v)) k = i; });
  if (k === 0 || k === d1.length - 1) return { found: false, why: 'The steepest change is at the edge of your points. Keep going past it.' };
  const typical = d1.map((d) => Math.abs(d.v)).sort((a, b) => a - b)[Math.floor(d1.length / 2)];
  if (!(Math.abs(d1[k].v) > 2 * typical)) return { found: false, why: 'No clear jump yet, so no endpoint is claimed.' };
  const d2 = d1.slice(1).map((d, i) => ({ x: (d.x + d1[i].x) / 2, v: (d.v - d1[i].v) / (d.x - d1[i].x) }));
  const a = d2[k - 1], b = d2[k];
  const x = a && b && a.v !== b.v && a.v * b.v <= 0 ? a.x + ((b.x - a.x) * a.v) / (a.v - b.v) : d1[k].x;
  return { found: true, x: Number(x.toPrecision(5)), between: [pts[k].x, pts[k + 1].x], points: pts.length };
}
