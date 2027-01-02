/** Script pages the way a stripboard counts them: 11 eighths reads "1 3/8". */
export function pagesInEighths(eighths: number | null | undefined): string {
  const n = Math.max(0, Math.round(Number(eighths) || 0));
  const whole = Math.floor(n / 8), part = n % 8;
  if (!whole) return `${part}/8`;
  return part ? `${whole} ${part}/8` : String(whole);
}
