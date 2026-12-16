/**
 * Leak-soak verdict: is a lens's memory growing, from post-GC samples over time?
 *
 * Used by tests/e2e/leak-soak.spec.ts. Pure, so the rule is tested without a 30-minute run
 * (tests/lib/leak-verdict.test.ts).
 *
 * Rule: drop the warm-up samples (a lens settles its caches for a few minutes), fit a
 * least-squares line to the post-GC JS heap, and fail if the slope exceeds
 * `maxHeapMBPerMin`. A slope, not first-vs-last, so one noisy sample can't decide it.
 * DOM nodes and JS listeners fail if the last post-warm-up sample exceeds the first by
 * more than `maxCountGrowth` (fractional).
 */

export interface SoakSample { min: number; heapMB: number; nodes: number; listeners: number }

export interface SoakLimits { warmupMin: number; maxHeapMBPerMin: number; maxCountGrowth: number }

export const DEFAULT_LIMITS: SoakLimits = { warmupMin: 4, maxHeapMBPerMin: 0.1, maxCountGrowth: 0.1 };

export function slope(points: Array<[number, number]>): number {
  const n = points.length;
  if (n < 2) return 0;
  const mx = points.reduce((s, [x]) => s + x, 0) / n;
  const my = points.reduce((s, [, y]) => s + y, 0) / n;
  let num = 0, den = 0;
  for (const [x, y] of points) { num += (x - mx) * (y - my); den += (x - mx) ** 2; }
  return den === 0 ? 0 : num / den;
}

export interface SoakVerdict { ok: boolean; heapMBPerMin: number; nodesGrowth: number; listenersGrowth: number; reasons: string[]; samplesUsed: number }

export function leakVerdict(samples: SoakSample[], limits: SoakLimits = DEFAULT_LIMITS): SoakVerdict {
  const used = samples.filter((s) => s.min >= limits.warmupMin);
  const reasons: string[] = [];
  if (used.length < 3) {
    return { ok: false, heapMBPerMin: 0, nodesGrowth: 0, listenersGrowth: 0, reasons: [`only ${used.length} samples after the ${limits.warmupMin}-min warm-up; need 3`], samplesUsed: used.length };
  }
  const heapMBPerMin = slope(used.map((s) => [s.min, s.heapMB]));
  const growth = (a: number, b: number) => (a > 0 ? (b - a) / a : 0);
  const nodesGrowth = growth(used[0].nodes, used[used.length - 1].nodes);
  const listenersGrowth = growth(used[0].listeners, used[used.length - 1].listeners);
  if (heapMBPerMin > limits.maxHeapMBPerMin) reasons.push(`post-GC heap grows ${heapMBPerMin.toFixed(3)} MB/min (limit ${limits.maxHeapMBPerMin})`);
  if (nodesGrowth > limits.maxCountGrowth) reasons.push(`DOM nodes grew ${(nodesGrowth * 100).toFixed(0)}% (limit ${limits.maxCountGrowth * 100}%)`);
  if (listenersGrowth > limits.maxCountGrowth) reasons.push(`JS listeners grew ${(listenersGrowth * 100).toFixed(0)}% (limit ${limits.maxCountGrowth * 100}%)`);
  return { ok: reasons.length === 0, heapMBPerMin, nodesGrowth, listenersGrowth, reasons, samplesUsed: used.length };
}
