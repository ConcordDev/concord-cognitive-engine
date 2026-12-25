// server/lib/flight-category.js
//
// FAA flight category from ceiling and visibility (AIM 7-1-7):
//   LIFR  ceiling below 500 ft   and/or visibility below 1 SM
//   IFR   500 to below 1,000 ft  and/or 1 to below 3 SM
//   MVFR  1,000 to 3,000 ft      and/or 3 to 5 SM
//   VFR   above 3,000 ft         and    above 5 SM
//
// A missing number is never read as good weather: with one half unknown the
// answer is UNK unless the half we do have is already IFR or worse.
//
// Browser copy: concord-frontend/lib/aviation/flight-category.ts. Both are
// pinned to the same table by their tests.

/** "10", "10+", "P6", "1/2", "M1/4" or "1 1/2" to statute miles; null when unreadable. */
export function parseVisibilitySM(v) {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  const s = String(v ?? "").trim().toUpperCase().replace(/\s*SM$/, "");
  const m = /^([MP]?)(?:(\d+(?:\.\d+)?)\s+)?(\d+(?:\.\d+)?)(?:\/(\d+))?\+?$/.exec(s);
  if (!m) return null;
  const whole = m[2] ? Number(m[2]) : 0;
  if (m[2] && !m[4]) return null; // "1 2" is not a number
  const last = m[4] ? Number(m[3]) / Number(m[4]) : Number(m[3]);
  const n = whole + last;
  if (!Number.isFinite(n)) return null;
  // "M1/4" means below a quarter mile.
  return m[1] === "M" ? Math.max(0, n - 0.01) : n;
}

/** True when the text reports the sky and reports no ceiling in it. */
export function reportsNoCeiling(text) {
  const t = String(text ?? "").toUpperCase();
  return /\b(CLR|SKC|CAVOK|NSC|NCD|FEW(\d{3})?|SCT(\d{3})?)\b/.test(t) && !/\b(BKN|OVC|VV)(\d{3}|\/\/\/)?/.test(t);
}

/** Visibility (SM) and ceiling (ft, Infinity for none) read out of a raw METAR. */
export function readMetar(raw) {
  const body = String(raw ?? "").toUpperCase().split(/\sRMK\b/)[0];
  if (!body.trim()) return { visibilitySM: null, ceilingFt: null };
  let visibilitySM = null;
  if (/\bCAVOK\b/.test(body)) visibilitySM = 10;
  else {
    const v = /(?:^|\s)((?:\d{1,2}\s+)?[MP]?\d{1,3}(?:\/\d{1,2})?)SM(?=\s|$)/.exec(body);
    if (v) visibilitySM = parseVisibilitySM(v[1]) ?? parseVisibilitySM(v[1].split(/\s+/).pop());
    else {
      const metres = /\s(\d{4})(?:NDV)?(?=\s)/.exec(body);
      if (metres) visibilitySM = metres[1] === "9999" ? 7 : Number(metres[1]) / 1609.344;
    }
  }
  const layers = [...body.matchAll(/\b(?:BKN|OVC|VV)(\d{3})/g)].map((m) => Number(m[1]) * 100);
  const ceilingFt = layers.length ? Math.min(...layers) : reportsNoCeiling(body) ? Infinity : null;
  return { visibilitySM, ceilingFt };
}

/** @returns {"VFR"|"MVFR"|"IFR"|"LIFR"|"UNK"} */
export function flightCategory(visibilitySM, ceilingFt) {
  const vis = typeof visibilitySM === "number" && visibilitySM >= 0 ? visibilitySM : null;
  const ceil = typeof ceilingFt === "number" && ceilingFt >= 0 ? ceilingFt : null;
  if ((vis !== null && vis < 1) || (ceil !== null && ceil < 500)) return "LIFR";
  if ((vis !== null && vis < 3) || (ceil !== null && ceil < 1000)) return "IFR";
  if (vis === null || ceil === null) return "UNK";
  if (vis <= 5 || ceil <= 3000) return "MVFR";
  return "VFR";
}

export const NOT_A_BRIEFING =
  "Not an official weather briefing and not a go/no-go decision. Get one from 1800wxbrief.com or your flight service before you fly.";
