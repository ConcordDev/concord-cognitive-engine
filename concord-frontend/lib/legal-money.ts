/** Money for the legal rooms: always dollars and cents with thousands separators ("$2,500.00"). */
const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function formatMoney(n: number | null | undefined): string {
  return fmt.format(Number.isFinite(Number(n)) ? Number(n) : 0);
}
