/** Where each record's bubble sits in its year: height is the date, area is the tonnes, and no two overlap. */
export interface Dot { id: string; date: string; t: number }
export interface Placed extends Dot { x: number; y: number; r: number }

export function hash(id: string) { let h = 2166136261; for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }
export function yearFraction(date: string) {
  const y = Number(date.slice(0, 4)), start = Date.UTC(y, 0, 1), end = Date.UTC(y + 1, 0, 1), at = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(at) ? Math.min(1, Math.max(0, (at - start) / (end - start))) : 0.5;
}
/** One scale for the whole core, so a bubble in one year can be read against another. */
export function scaleFor(layers: { dots: Dot[]; h: number }[], w: number) {
  let k = Infinity;
  for (const { dots, h } of layers) {
    const total = dots.reduce((n, d) => n + d.t, 0), most = Math.max(0, ...dots.map((d) => d.t));
    if (most > 0) k = Math.min(k, Math.sqrt((0.27 * w * h) / (Math.PI * total)), Math.min(w * 0.19, h * 0.27) / Math.sqrt(most));
  }
  return Number.isFinite(k) ? k : 0;
}
export function pack(dots: Dot[], w: number, h: number, k: number): Placed[] {
  const placed: Placed[] = [];
  for (const d of [...dots].sort((a, b) => b.t - a.t || a.id.localeCompare(b.id))) {
    const r = k * Math.sqrt(Math.max(0, d.t)), pad = r + 5, lo = Math.min(pad, w / 2), hi = Math.max(w - pad, w / 2);
    const inY = (y: number) => Math.min(Math.max(y, Math.min(pad, h / 2)), Math.max(h - pad, h / 2));
    const want = h * (1 - yearFraction(d.date)), start = hash(d.id);
    let best = { x: lo + start * (hi - lo), y: inY(want), gap: -Infinity };
    search: for (let step = 0; step <= 24; step++) {
      const y = inY(want + (step % 2 ? -1 : 1) * Math.ceil(step / 2) * 5);
      for (let i = 0; i < 18; i++) {
        const x = lo + ((start + i * 0.381966) % 1) * (hi - lo);
        let gap = Infinity;
        for (const p of placed) gap = Math.min(gap, Math.hypot(p.x - x, p.y - y) - p.r - r);
        if (gap > best.gap) best = { x, y, gap };
        if (gap >= 3) break search;
      }
    }
    placed.push({ ...d, r, x: best.x, y: best.y });
  }
  return placed;
}
