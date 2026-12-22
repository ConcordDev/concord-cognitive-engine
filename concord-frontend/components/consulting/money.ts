/** Dollars and cents, always two decimals ($2,500.00). Every figure the server sends is already to the cent. */
const FMT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function usd(n: number | null | undefined): string {
  return FMT.format(Number.isFinite(Number(n)) ? Number(n) : 0);
}
