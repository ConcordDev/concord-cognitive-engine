/** Bench arithmetic, written out so each answer can show its own working. Every function returns null for input that has no answer. */
const ok = (...n: number[]) => n.every((x) => Number.isFinite(x) && x > 0);
export const sig = (n: number, d = 4) => (n === 0 ? '0' : Math.abs(n) >= 1e-3 && Math.abs(n) < 1e6 ? String(Number(n.toPrecision(d))) : n.toExponential(d - 1));

/** Mass of solid for a solution: m = c V M / purity. Molar, millilitres, g/mol, percent. */
export function powder(molar: number, ml: number, gPerMol: number, purity = 100) {
  if (!ok(molar, ml, gPerMol, purity) || purity > 100) return null;
  return { grams: (molar * (ml / 1000) * gPerMol) / (purity / 100) };
}
/** Henderson-Hasselbalch: pH = pKa + log10([A-]/[HA]). Returns the share of each form and its concentration. */
export function buffer(pH: number, pKa: number, totalMolar: number) {
  if (![pH, pKa].every(Number.isFinite) || !ok(totalMolar)) return null;
  const ratio = 10 ** (pH - pKa);
  return { ratio, base: (totalMolar * ratio) / (1 + ratio), acid: totalMolar / (1 + ratio), inRange: Math.abs(pH - pKa) <= 1 };
}
/** A serial dilution: every tube takes `transfer` from the one before and is made up to `volume`. */
export function serial(start: number, factor: number, volume: number, tubes: number) {
  if (!ok(start, factor, volume) || factor <= 1 || !Number.isInteger(tubes) || tubes < 1 || tubes > 24) return null;
  const transfer = volume / factor;
  return { transfer, diluent: volume - transfer, tubes: Array.from({ length: tubes }, (_, i) => ({ tube: i + 1, conc: start / factor ** (i + 1) })) };
}
