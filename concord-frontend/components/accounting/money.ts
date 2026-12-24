/** The currency set on the Books page, for the older panels that print amounts themselves. */
let currency: string | null = null;
export function setBookCurrency(code: string | null) { currency = code; }

export function money(n: number, digits = 2): string {
  const v = Number(n) || 0;
  return v.toLocaleString(undefined, { ...(currency ? { style: 'currency', currency } : {}), minimumFractionDigits: digits, maximumFractionDigits: digits });
}
