/** Small shared formatters for the HR panels. Pure functions, no styling. */

/** 0.02 -> "0:01", 7.5 -> "7:30", 40 -> "40:00" (hours as hours:minutes). */
export function hoursHm(h: number | null | undefined): string {
  if (h == null || !Number.isFinite(h)) return '0:00';
  const totalMin = Math.round(h * 60);
  const sign = totalMin < 0 ? '-' : '';
  const m = Math.abs(totalMin);
  return `${sign}${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export const usd = (n: number | null | undefined): string =>
  n == null || !Number.isFinite(n)
    ? '—'
    : `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A clock time in the business time zone, e.g. "Dec 7, 8:02 AM". */
export function fmtInZone(iso: string | null | undefined, timeZone = 'UTC'): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
  } catch {
    return d.toISOString();
  }
}

/** "Dec 19" from 2026-12-19, with no time-zone shift. */
export function fmtDay(day: string | null | undefined): string {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return day || '';
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
}

/** Save text or base64 content as a file in the browser. */
export function downloadFile(fileName: string, mime: string, body: string, base64 = false): void {
  const bytes = base64 ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(body);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Until the business has chosen a time zone, adopt the owner's own from
 * this device (saved, and changeable in settings) rather than show UTC.
 * Returns the zone to show.
 */
export async function adoptDeviceZone(
  current: string,
  isSet: boolean | undefined,
  save: (timeZone: string) => Promise<unknown>,
): Promise<string> {
  if (isSet !== false) return current;
  let device = '';
  try { device = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { device = ''; }
  if (!device || device === current) return current;
  // Several panels load at once; save the zone once for all of them.
  adopting ??= Promise.resolve(save(device)).then(() => device, () => { adopting = null; return current; });
  return adopting;
}
let adopting: Promise<string> | null = null;
/** For tests: forget an adoption made earlier in this page. */
export function _resetAdoptedZone() { adopting = null; }
