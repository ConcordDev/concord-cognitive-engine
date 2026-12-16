// Fixture: discount applied after tax instead of before.
export function applyDiscount(total, pct) {
  return Math.round(total * (1 - pct / 100) * 100) / 100;
}
