/**
 * FAA flight category from ceiling and visibility (AIM 7-1-7). Browser copy of
 * server/lib/flight-category.js; both are pinned to the same table by tests.
 *
 * A missing number is never read as good weather: with one half unknown the
 * answer is UNK unless the half we do have is already IFR or worse.
 */
export type FlightCategory = 'VFR' | 'MVFR' | 'IFR' | 'LIFR' | 'UNK';

export const NOT_A_BRIEFING =
  'Not an official weather briefing and not a go/no-go decision. Get one from 1800wxbrief.com or your flight service before you fly.';

export function parseVisibilitySM(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  const s = String(v ?? '').trim().toUpperCase().replace(/\s*SM$/, '');
  const m = /^([MP]?)(?:(\d+(?:\.\d+)?)\s+)?(\d+(?:\.\d+)?)(?:\/(\d+))?\+?$/.exec(s);
  if (!m) return null;
  if (m[2] && !m[4]) return null;
  const n = (m[2] ? Number(m[2]) : 0) + (m[4] ? Number(m[3]) / Number(m[4]) : Number(m[3]));
  if (!Number.isFinite(n)) return null;
  return m[1] === 'M' ? Math.max(0, n - 0.01) : n;
}

export function reportsNoCeiling(text: unknown): boolean {
  const t = String(text ?? '').toUpperCase();
  return /\b(CLR|SKC|CAVOK|NSC|NCD|FEW(\d{3})?|SCT(\d{3})?)\b/.test(t) && !/\b(BKN|OVC|VV)(\d{3}|\/\/\/)?/.test(t);
}

export function readMetar(raw: unknown): { visibilitySM: number | null; ceilingFt: number | null } {
  const body = String(raw ?? '').toUpperCase().split(/\sRMK\b/)[0];
  if (!body.trim()) return { visibilitySM: null, ceilingFt: null };
  let visibilitySM: number | null = null;
  if (/\bCAVOK\b/.test(body)) visibilitySM = 10;
  else {
    const v = /(?:^|\s)((?:\d{1,2}\s+)?[MP]?\d{1,3}(?:\/\d{1,2})?)SM(?=\s|$)/.exec(body);
    if (v) visibilitySM = parseVisibilitySM(v[1]) ?? parseVisibilitySM(v[1].split(/\s+/).pop());
    else {
      const metres = /\s(\d{4})(?:NDV)?(?=\s)/.exec(body);
      if (metres) visibilitySM = metres[1] === '9999' ? 7 : Number(metres[1]) / 1609.344;
    }
  }
  const layers = [...body.matchAll(/\b(?:BKN|OVC|VV)(\d{3})/g)].map((m) => Number(m[1]) * 100);
  return { visibilitySM, ceilingFt: layers.length ? Math.min(...layers) : reportsNoCeiling(body) ? Infinity : null };
}

export function flightCategory(visibilitySM: number | null, ceilingFt: number | null): FlightCategory {
  const vis = typeof visibilitySM === 'number' && visibilitySM >= 0 ? visibilitySM : null;
  const ceil = typeof ceilingFt === 'number' && ceilingFt >= 0 ? ceilingFt : null;
  if ((vis !== null && vis < 1) || (ceil !== null && ceil < 500)) return 'LIFR';
  if ((vis !== null && vis < 3) || (ceil !== null && ceil < 1000)) return 'IFR';
  if (vis === null || ceil === null) return 'UNK';
  if (vis <= 5 || ceil <= 3000) return 'MVFR';
  return 'VFR';
}

export interface WeatherNumbers { visibility?: unknown; ceiling?: unknown; rawMetar?: unknown; cloudLayers?: unknown }

/** The category for a saved weather record. Typed numbers win; its METAR fills whichever is missing. */
export function recordFlightCategory(d: WeatherNumbers): FlightCategory {
  const metar = readMetar(d.rawMetar);
  const typed = d.ceiling != null && String(d.ceiling).trim() !== '' ? Number(d.ceiling) : NaN;
  const ceiling = Number.isFinite(typed) && typed >= 0 ? typed
    : metar.ceilingFt ?? (reportsNoCeiling(d.cloudLayers) ? Infinity : null);
  return flightCategory(parseVisibilitySM(d.visibility) ?? metar.visibilitySM, ceiling);
}

export const CATEGORY_WORDS: Record<FlightCategory, string> = {
  VFR: 'VFR', MVFR: 'MVFR', IFR: 'IFR', LIFR: 'LIFR', UNK: 'Category unknown',
};
