/**
 * Chart data for a BLS series where a missing month is a visible break, never a zero.
 * BLS reports an unpublished month as "-" (the server sends null) or leaves it out of a
 * monthly run. Both become whitespace entries ({ time } with no value), which
 * lightweight-charts draws as a gap in the line.
 */
export interface GapPoint { time: string; value?: number }
interface Raw { year: string; period: string; value: number | null }

const month = (period: string) => (/^M(\d{2})$/.test(period) ? Number(period.slice(1)) : 1);
const iso = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}-01`;

export function withGaps(points: Raw[]): GapPoint[] {
  const sorted = [...points].sort((a, b) => Number(a.year) - Number(b.year) || month(a.period) - month(b.period));
  if (sorted.length === 0) return [];
  const monthly = sorted.every((p) => /^M\d{2}$/.test(p.period) && p.period !== 'M13');
  const byTime = new Map<string, number | undefined>();
  for (const p of sorted) {
    const ok = typeof p.value === 'number' && Number.isFinite(p.value);
    byTime.set(iso(Number(p.year), month(p.period)), ok ? (p.value as number) : undefined);
  }
  if (!monthly) return [...byTime.entries()].map(([time, value]) => (value === undefined ? { time } : { time, value }));
  const first = sorted[0]; const last = sorted[sorted.length - 1];
  const out: GapPoint[] = [];
  let y = Number(first.year); let m = month(first.period);
  const endY = Number(last.year); const endM = month(last.period);
  while (y < endY || (y === endY && m <= endM)) {
    const t = iso(y, m);
    const v = byTime.get(t);
    out.push(v === undefined ? { time: t } : { time: t, value: v });
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
}
