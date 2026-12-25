/** Working out what goes on the bar, from the plates a person really has. */
import { LB, type Plate, type Settings, type Unit } from './say';

const GYM: Record<Unit, Plate[]> = {
  kg: [25, 20, 15, 10, 5, 2.5, 1.25].map((w) => ({ w, pairs: w > 20 ? 6 : 2 })),
  lb: [45, 35, 25, 10, 5, 2.5].map((w) => ({ w, pairs: w > 40 ? 6 : 2 })),
};
export const gymPlates = (unit: Unit) => GYM[unit];
export const barOf = (s: Settings) => Math.round((s.unit === 'lb' ? s.bar / LB : s.bar) * 100) / 100;

export interface Load { side: number[]; total: number; exact: boolean }
/**
 * The fewest plates that make a weight, or the nearest under and over it that these plates can.
 * Greedy gets this wrong when a pair is missing (30 a side from 20, 15, 15), so it tries every sum.
 */
export function loadBar(total: number, bar: number, plates: Plate[]): { on: Load; under: number | null; over: number | null } | null {
  if (!(total >= bar)) return null;
  const goal = Math.round((total - bar) * 500), best = new Map<number, number[]>([[0, []]]), top = goal + 100_000;
  for (const p of [...plates].sort((a, b) => b.w - a.w)) {
    const w = Math.round(p.w * 1000); if (w <= 0) continue;
    for (const [sum, side] of [...best]) for (let n = 1; n <= p.pairs && sum + n * w <= top; n++) { const at = sum + n * w, was = best.get(at); if (!was || was.length > side.length + n) best.set(at, [...side, ...Array<number>(n).fill(p.w)]); }
  }
  const said = (sum: number) => Math.round(bar * 1000 + sum * 2) / 1000, sums = [...best.keys()], low = Math.max(...sums.filter((s) => s <= goal)), high = Math.min(...sums.filter((s) => s >= goal)), exact = low === goal;
  return { on: { side: best.get(low)!, total: said(low), exact }, under: exact ? null : said(low), over: exact || !Number.isFinite(high) ? null : said(high) };
}
/** "25, 15 and 2 × 2.5" */
export function sideText(side: number[]) {
  const n = new Map<number, number>(); for (const w of side) n.set(w, (n.get(w) || 0) + 1); const parts = [...n].map(([w, k]) => (k > 1 ? `${k} × ${w}` : `${w}`));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] || 'nothing';
}
/** Warm-up sets for a working weight, on plates the person has. Light bars need none. */
export function warmups(work: number, bar: number, plates: Plate[]): { weight: number; reps: number }[] {
  if (work < bar * 1.5) return []; const out: { weight: number; reps: number }[] = [{ weight: bar, reps: 8 }];
  for (const [f, reps] of [[0.4, 5], [0.6, 3], [0.8, 2]] as const) { const w = loadBar(work * f, bar, plates.filter((p) => p.w >= 2.5))?.on.total; if (w && w > out.at(-1)!.weight && w < work) out.push({ weight: w, reps }); }
  return out;
}
const KG: Record<string, [string, number, number]> = { 25: ['k25', 56, 450], 20: ['k20', 48, 450], 15: ['k15', 38, 450], 10: ['k10', 28, 450], 5: ['k5', 24, 230], 2.5: ['k2', 18, 210] };
/** The picture for a plate and its size in millimetres. Kilo plates wear their competition colours; pound plates are iron. */
export function plateLook(w: number, unit: Unit): { file: string; wide: number; tall: number } {
  const k = unit === 'kg' ? KG[w] : undefined; if (k) return { file: k[0], wide: k[1], tall: k[2] };
  if (unit === 'kg' && w < 2.5) return { file: 'k1', wide: 15, tall: 160 };
  const lb = unit === 'lb' ? w : w / LB; return lb >= 40 ? { file: 'iron', wide: 40, tall: 450 } : lb >= 30 ? { file: 'iron', wide: 34, tall: 360 } : lb >= 20 ? { file: 'iron2', wide: 28, tall: 290 } : lb >= 9 ? { file: 'iron3', wide: 22, tall: 230 } : { file: 'iron3', wide: 16, tall: lb >= 4 ? 190 : 150 };
}
