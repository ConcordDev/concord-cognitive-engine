// server/lib/fitness/track.js
//
// What a recorded track says: how far, how long, how high, each split, the quickest
// stretch at each distance, and time in each heart-rate zone. Pure sums, no storage.
//
// A point is { lat, lon, t?: seconds from the start, ele?: metres, hr?: beats a minute }.

/** Faster than this between two fixes is the receiver jumping, not the person. m/s. */
const TOP_SPEED = { walk: 4, hike: 4, run: 12, row: 9, swim: 4, ride: 32, ski: 40 };
/** Below this the person is standing still. m/s. */
const STILL = { ride: 1, ski: 0.8 };
const MAX_POINTS = 20_000, KEEP_POINTS = 2_000;
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export function metres(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Reads raw points into order, drops impossible jumps, and adds the running distance `d` and moving time `m`. */
export function cleanTrack(raw, kind = "run") {
  const top = TOP_SPEED[kind] || 40, still = STILL[kind] ?? 0.4, out = []; let t0 = null, dropped = 0;
  for (const p of (Array.isArray(raw) ? raw : []).slice(0, MAX_POINTS)) {
    const lat = num(p?.lat), lon = num(p?.lon); if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { dropped++; continue; }
    // A time arrives as a date, or as seconds already counted from the start.
    const when = p.t == null ? null : typeof p.t === "number" && p.t < 1e8 ? p.t : new Date(p.t).getTime() / 1000;
    let t = when !== null && Number.isFinite(when) ? when : null; if (t !== null) { t0 ??= t; t -= t0; }
    const last = out[out.length - 1], hr = num(p.hr), ele = num(p.ele), q = { lat, lon, t, ele: ele !== null && Math.abs(ele) < 12_000 ? ele : null, hr: hr !== null && hr >= 25 && hr <= 250 ? Math.round(hr) : null, d: 0, m: 0 };
    if (last) {
      const step = metres(last, q), dt = t !== null && last.t !== null ? t - last.t : null;
      if (dt !== null && (dt < 0 || (dt === 0 && step > 0) || (dt > 0 && step / dt > top))) {
        // A receiver's very first fix is often the wrong one, so a jump away from it replaces it.
        if (out.length === 1 && dt > 0) out[0] = { ...q, d: 0, m: 0 }; dropped++; continue;
      }
      const moved = dt === null || (dt > 0 && step / dt >= still);
      q.d = last.d + (moved ? step : 0); q.m = last.m + (dt !== null && moved ? dt : 0);
    }
    out.push(q);
  }
  return { points: out, dropped };
}

/** Reads the points, name and heart rate out of a GPX file's text. */
export function readGpx(xml) {
  const text = String(xml || ""), points = [], say = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
  for (const part of text.split(/<(?:trkpt|rtept)\b/i).slice(1)) {
    const head = part.slice(0, 400), lat = /\blat\s*=\s*["']([-\d.]+)/i.exec(head), lon = /\blon\s*=\s*["']([-\d.]+)/i.exec(head); if (!lat || !lon) continue;
    const one = (re) => re.exec(part.slice(0, 2000))?.[1]?.trim();
    points.push({ lat: Number(lat[1]), lon: Number(lon[1]), ele: one(/<ele>([^<]*)</i), t: one(/<time>([^<]*)</i), hr: one(/<(?:\w+:)?hr>([^<]*)</i) });
  }
  const at = text.search(/<trk\b/i), name = at < 0 ? null : /<name>(?:<!\[CDATA\[)?([^<\]]*)/i.exec(text.slice(at, at + 2000).split(/<trkseg\b/i)[0])?.[1];
  return { name: name ? say(name).slice(0, 120) || null : null, points };
}

/** Climb, ignoring wobble under three metres so a flat run doesn't grow a hill. */
export function climbOf(points) {
  let low = null, up = 0; for (const p of points) { if (p.ele === null) continue; if (low === null || p.ele < low) low = p.ele; else if (p.ele - low >= 3) { up += p.ele - low; low = p.ele; } }
  return Math.round(up);
}
export function measure(points) {
  const last = points[points.length - 1], beats = points.filter((p) => p.hr !== null).map((p) => p.hr), timed = !!last && last.t !== null && last.t > 0;
  return {
    km: Math.round((last?.d || 0)) / 1000, secs: timed ? Math.round(last.m) : null, elapsed: timed ? Math.round(last.t) : null, climbM: climbOf(points),
    avgHr: beats.length ? Math.round(beats.reduce((a, b) => a + b, 0) / beats.length) : null, maxHr: beats.length ? Math.max(...beats) : null, timed,
  };
}
/** Moving seconds when the track passed `d` metres. */
function timeAt(points, d) {
  let lo = 0, hi = points.length - 1; if (d <= 0) return points[0].m; if (d >= points[hi].d) return points[hi].m;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid].d < d) lo = mid; else hi = mid; }
  const a = points[lo], b = points[hi]; return b.d === a.d ? b.m : a.m + ((d - a.d) / (b.d - a.d)) * (b.m - a.m);
}
/** Each kilometre or mile, and the bit left over at the end. */
export function splits(points, unit = 1000) {
  const total = points[points.length - 1]?.d || 0; if (!points.length || points[points.length - 1].t === null || total < 50) return [];
  const out = []; let from = 0;
  for (let i = 1; from < total - 20 && i <= 1000; i++) {
    const to = Math.min(total, i * unit), inside = points.filter((p) => p.d >= from && p.d <= to), beats = inside.filter((p) => p.hr !== null).map((p) => p.hr);
    const secs = timeAt(points, to) - timeAt(points, from), len = to - from;
    out.push({ n: i, m: Math.round(len), secs: Math.round(secs), pace: Math.round((secs / len) * 1000), climbM: climbOf(inside), hr: beats.length ? Math.round(beats.reduce((a, b) => a + b, 0) / beats.length) : null }); from = to;
  }
  return out;
}
export const DISTANCES = [["400 m", 400], ["1 km", 1000], ["1 mile", 1609.344], ["5 km", 5000], ["10 km", 10_000], ["Half marathon", 21_097.5], ["Marathon", 42_195]];
/** The quickest this track covered each distance, anywhere along it. */
export function bests(points) {
  const total = points[points.length - 1]?.d || 0; if (!points.length || points[points.length - 1].t === null) return [];
  return DISTANCES.filter(([, m]) => total >= m).map(([name, m]) => {
    let secs = Infinity, from = 0; for (const p of points) { if (p.d + m > total) break; const took = timeAt(points, p.d + m) - p.m; if (took < secs) { secs = took; from = p.d; } }
    // The last possible start sits between two fixes.
    const tail = timeAt(points, total) - timeAt(points, total - m); if (tail < secs) { secs = tail; from = total - m; }
    return { name, m, secs: Math.round(secs), fromM: Math.round(from) };
  }).filter((x) => x.secs > 0);
}
/** Seconds spent in each zone. A gap in the heart-rate signal is left out, not guessed. */
export function zoneTime(points, zones) {
  const out = zones.map((z) => ({ ...z, secs: 0 })); let seen = 0;
  for (let i = 1; i < points.length; i++) { const p = points[i], dt = p.t !== null && points[i - 1].t !== null ? p.t - points[i - 1].t : 0; if (p.hr === null || dt <= 0 || dt > 30) continue; seen += dt; const z = [...out].reverse().find((x) => p.hr >= x.from); if (z) z.secs += dt; }
  return seen ? out.map((z) => ({ ...z, secs: Math.round(z.secs) })) : null;
}

/** Five zones from the person's own numbers. Says which rule it used; never assumes an age. */
export function zonesFor({ age, maxHr, restHr }) {
  const top = maxHr || (age ? Math.round(208 - 0.7 * age) : null); if (!top) return null;
  const at = (f) => Math.round(restHr ? restHr + (top - restHr) * f : top * f), names = ["Very easy", "Easy", "Steady", "Hard", "All out"];
  const from = [0.5, 0.6, 0.7, 0.8, 0.9].map(at);
  return {
    max: top, zones: names.map((name, i) => ({ n: i + 1, name, from: from[i], to: i < 4 ? from[i + 1] - 1 : top })),
    how: `${maxHr ? `Your own highest, ${maxHr}` : `Highest worked out from your age (208 − 0.7 × ${age}), which can be 10 or so beats out`}${restHr ? `, and your resting ${restHr}` : ""}.`,
  };
}

/** What gets kept: enough points to redraw and re-time it, not every second of a long ride. */
export function pack(points) {
  const step = Math.max(1, Math.ceil(points.length / KEEP_POINTS));
  return points.filter((_, i) => i % step === 0 || i === points.length - 1).map((p) => ({ lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6, ele: p.ele === null ? null : Math.round(p.ele * 10) / 10, t: p.t === null ? null : Math.round(p.t * 10) / 10, m: Math.round(p.m * 10) / 10, d: Math.round(p.d * 10) / 10, ...(p.hr !== null ? { hr: p.hr } : {}) }));
}
/** A kept track, with distance filled in for the ones saved before it was stored. */
export function unpack(track, kind) {
  const pts = track?.points || []; if (pts.length && pts[0].d === undefined) return cleanTrack(pts.map((p) => ({ ...p, t: null })), kind).points;
  return pts.map((p) => ({ ...p, hr: p.hr ?? null }));
}

/** Times this track covered a saved stretch, start to finish, near enough the same way. */
export function passes(points, stretch) {
  const out = [], near = 35; if (!points.length || points[points.length - 1].t === null) return out;
  const { line, m } = stretch, a = line[0], z = line[line.length - 1], mid = line[line.length >> 1];
  for (let i = 0; i < points.length; i++) {
    if (metres(points[i], a) > near) continue;
    // Stand on the closest fix to the start line, then look for the finish at the right distance.
    while (i + 1 < points.length && metres(points[i + 1], a) <= metres(points[i], a)) i++;
    let end = -1; for (let j = i + 1; j < points.length && points[j].d - points[i].d <= m * 1.12 + 20; j++) if (points[j].d - points[i].d >= m * 0.88 - 20 && metres(points[j], z) <= near && (end < 0 || metres(points[j], z) < metres(points[end], z))) end = j;
    if (end < 0) continue;
    if (!points.slice(i, end + 1).some((p) => metres(p, mid) <= near * 1.5)) continue;
    const secs = points[end].m - points[i].m; if (secs > 0) out.push({ secs: Math.round(secs), atM: Math.round(points[i].d) }); i = end;
  }
  return out;
}
/** Cuts a stretch out of a track. */
export function cut(points, fromM, toM) {
  const part = points.filter((p) => p.d >= fromM && p.d <= toM); if (part.length < 3) return null;
  const step = Math.max(1, Math.ceil(part.length / 120)); return { line: part.filter((_, i) => i % step === 0 || i === part.length - 1).map((p) => ({ lat: p.lat, lon: p.lon })), m: Math.round(part[part.length - 1].d - part[0].d) };
}
/** Hides the start and finish, so a shared line doesn't show where someone lives. */
export function trimEnds(points, hideM) { const total = points[points.length - 1]?.d || 0; return points.filter((p) => p.d >= hideM && p.d <= total - hideM); }

// Daniels and Gilbert's running formula, for what one run says about another distance.
const oxygen = (m, mins) => { const v = m / mins; return (-4.6 + 0.182258 * v + 0.000104 * v * v) / (0.8 + 0.1894393 * Math.exp(-0.012778 * mins) + 0.2989558 * Math.exp(-0.1932605 * mins)); };
export function predict(fromM, secs, toM) {
  if (!(fromM > 0) || !(secs > 0)) return null; const level = oxygen(fromM, secs / 60); let lo = 1, hi = 1200;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (oxygen(toM, mid) > level) lo = mid; else hi = mid; }
  return Math.round(((lo + hi) / 2) * 60);
}
