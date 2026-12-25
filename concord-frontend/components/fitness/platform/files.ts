/**
 * Reads the files other apps and watches hand out. All of it happens in the browser:
 * only the numbers a person keeps are sent, never the file.
 */
import type { SetKind } from './say';

export interface Point { lat: number; lon: number; ele?: number | null; t?: number | null; hr?: number | null }
export interface FileActivity { name: string | null; kind: string; start: string | null; points: Point[]; km: number | null; secs: number | null; avgHr: number | null; maxHr: number | null; climbM: number | null }
const SPORT: [RegExp, string][] = [[/run|jog|treadmill/i, 'run'], [/rid|cycl|bik|velo/i, 'ride'], [/hik/i, 'hike'], [/walk/i, 'walk'], [/swim/i, 'swim'], [/row/i, 'row'], [/ski|snowboard/i, 'ski'], [/ellip/i, 'elliptical'], [/yoga/i, 'yoga']];
export const sportOf = (s: string | null | undefined) => SPORT.find(([re]) => re.test(s || ''))?.[1] || null;
const n = (v: string | null | undefined) => { const x = Number(v); return v != null && v !== '' && Number.isFinite(x) ? x : null; };
/** A long ride at a point a second is thinned, evenly, to what the server keeps anyway. */
const thin = (p: Point[], most = 12_000) => { const step = Math.ceil(p.length / most); return step > 1 ? p.filter((_, i) => i % step === 0 || i === p.length - 1) : p; };

function xml(text: string) { const d = new DOMParser().parseFromString(text, 'application/xml'); if (d.getElementsByTagName('parsererror').length) throw new Error('That file is damaged. Export it again and try once more.'); return d; }
const kid = (e: Element | null | undefined, name: string) => { for (const c of Array.from(e?.getElementsByTagName('*') || [])) if (c.localName === name) return c.textContent?.trim() || null; return null; };
export function readGpx(text: string): FileActivity {
  const d = xml(text), all = Array.from(d.getElementsByTagName('*')), pts = all.filter((e) => e.localName === 'trkpt' || e.localName === 'rtept'), trk = all.find((e) => e.localName === 'trk');
  const direct = (name: string) => Array.from(trk?.children || []).find((e) => e.localName === name)?.textContent?.trim() || null;
  const points = pts.map((e) => { const t = Date.parse(kid(e, 'time') || ''); return { lat: Number(e.getAttribute('lat')), lon: Number(e.getAttribute('lon')), ele: n(kid(e, 'ele')), t: Number.isFinite(t) ? t : null, hr: n(kid(e, 'hr')) }; });
  const first = points.find((p) => p.t)?.t; return { name: direct('name'), kind: sportOf(direct('type')) || sportOf(direct('name')) || 'run', start: first ? new Date(first).toISOString() : null, points: thin(points), km: null, secs: null, avgHr: null, maxHr: null, climbM: null };
}
export function readTcx(text: string): FileActivity {
  const d = xml(text), all = Array.from(d.getElementsByTagName('*')), act = all.find((e) => e.localName === 'Activity') || all.find((e) => e.localName === 'Course'), laps = all.filter((e) => e.localName === 'Lap'); if (!act) throw new Error('There is no activity in that file.');
  const own = (lap: Element, name: string) => n(Array.from(lap.children).find((e) => e.localName === name)?.textContent), sum = (name: string) => laps.reduce((t, l) => t + (own(l, name) || 0), 0);
  const raw = all.filter((e) => e.localName === 'Trackpoint'), hrs: number[] = [], points: Point[] = []; let first: number | null = null;
  for (const e of raw) { const t = Date.parse(kid(e, 'Time') || ''), lat = n(kid(e, 'LatitudeDegrees')), lon = n(kid(e, 'LongitudeDegrees')), beat = Array.from(e.children).find((c) => c.localName === 'HeartRateBpm'), hr = n(beat && kid(beat, 'Value')); if (Number.isFinite(t)) first ??= t; if (hr) hrs.push(hr); if (lat !== null && lon !== null) points.push({ lat, lon, ele: n(kid(e, 'AltitudeMeters')), t: Number.isFinite(t) ? t : null, hr }); }
  return { name: null, kind: sportOf(act.getAttribute('Sport')) || 'workout', start: first ? new Date(first).toISOString() : null, points: thin(points), km: sum('DistanceMeters') / 1000 || null, secs: Math.round(sum('TotalTimeSeconds')) || null, avgHr: hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null, maxHr: hrs.length ? Math.max(...hrs) : null, climbM: null };
}

const FIT_START = Date.UTC(1989, 11, 31), DEGREES = 180 / 2 ** 31;
const SPORTS_FIT: Record<number, string> = { 1: 'run', 2: 'ride', 4: 'elliptical', 5: 'swim', 11: 'walk', 12: 'ski', 13: 'ski', 15: 'row', 17: 'hike', 21: 'ride' };
/** A Garmin, Wahoo or Coros .fit file: the record, session and sport messages, which is all a page like this needs. */
export function readFit(buf: ArrayBuffer): FileActivity {
  const v = new DataView(buf), size = v.byteLength > 12 ? v.getUint8(0) : 0; if (size < 12 || String.fromCharCode(v.getUint8(8), v.getUint8(9), v.getUint8(10), v.getUint8(11)) !== '.FIT') throw new Error("That isn't a .fit file, or it's damaged.");
  const end = Math.min(v.byteLength, size + v.getUint32(4, true)), defs: { msg: number; little: boolean; fields: [number, number, number][]; dev: number }[] = [], points: Point[] = [], hrs: number[] = []; let at = size, now = 0, sport: string | null = null, session: Record<number, number> = {}, cycling = false;
  const NONE: Record<number, number> = { 0: 0xff, 1: 0x7f, 2: 0xff, 0x83: 0x7fff, 0x84: 0xffff, 0x85: 0x7fffffff, 0x86: 0xffffffff, 0x0a: 0, 0x8b: 0, 0x8c: 0 };
  const read = (o: number, len: number, type: number, le: boolean) => { const x = type === 0 || type === 2 || type === 0x0a ? v.getUint8(o) : type === 1 ? v.getInt8(o) : (type === 0x83 || type === 0x84 || type === 0x8b) && len >= 2 ? (type === 0x83 ? v.getInt16(o, le) : v.getUint16(o, le)) : (type === 0x85 || type === 0x86 || type === 0x8c) && len >= 4 ? (type === 0x85 ? v.getInt32(o, le) : v.getUint32(o, le)) : null; return x === null || x === NONE[type] ? null : x; };
  try {
    while (at < end) {
      const h = v.getUint8(at++), short = !!(h & 0x80), slot = short ? (h >> 5) & 3 : h & 15;
      if (!short && h & 0x40) {
        const little = v.getUint8(at + 1) === 0, msg = v.getUint16(at + 2, little), k = v.getUint8(at + 4), fields: [number, number, number][] = []; at += 5; for (let i = 0; i < k; i++, at += 3) fields.push([v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2)]);
        let dev = 0; if (h & 0x20) { const m = v.getUint8(at++); for (let i = 0; i < m; i++, at += 3) dev += v.getUint8(at + 1); } defs[slot] = { msg, little, fields, dev }; continue;
      }
      const d = defs[slot]; if (!d) break; const row: Record<number, number> = {}; for (const [id, len, type] of d.fields) { const x = read(at, len, type, d.little); if (x !== null) row[id] = x; at += len; } at += d.dev;
      if (short) { const o = h & 31; now += (o - (now & 31) + 32) & 31; row[253] ??= now; } else if (row[253]) now = row[253];
      if (d.msg === 20) { const alt = row[78] ?? row[2]; if (row[3]) hrs.push(row[3]); if (row[0] !== undefined && row[1] !== undefined) points.push({ lat: row[0] * DEGREES, lon: row[1] * DEGREES, ele: alt === undefined ? null : alt / 5 - 500, t: row[253] ? FIT_START + row[253] * 1000 : null, hr: row[3] ?? null }); }
      else if (d.msg === 18 && !Object.keys(session).length) { session = row; if (row[5] !== undefined) { sport = SPORTS_FIT[row[5]] || 'workout'; cycling = row[5] === 2; } } else if (d.msg === 12 && row[0] !== undefined) sport ??= SPORTS_FIT[row[0]] || 'workout';
    }
  } catch { /* A watch that died mid-run leaves a short file. What was read still counts. */ }
  const start = session[2] ? FIT_START + session[2] * 1000 : points.find((p) => p.t)?.t; if (!points.length && !session[9] && !session[8]) throw new Error('There is no activity in that file.');
  return { name: null, kind: sport || (cycling ? 'ride' : 'workout'), start: start ? new Date(start).toISOString() : null, points: thin(points), km: session[9] ? session[9] / 100_000 : null, secs: session[8] ? Math.round(session[8] / 1000) : null, avgHr: session[16] ?? (hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null), maxHr: session[17] ?? (hrs.length ? hrs.reduce((a, b) => Math.max(a, b), 0) : null), climbM: session[22] ?? null };
}
async function unpacked(f: Blob) { return new Response(f.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); }
export async function readActivityFile(f: File): Promise<FileActivity> {
  const gz = /\.gz$/i.test(f.name), name = f.name.replace(/\.gz$/i, ''), buf = gz ? await unpacked(f) : await f.arrayBuffer(); const text = () => new TextDecoder().decode(buf).trim();
  if (/\.fit$/i.test(name)) return readFit(buf); if (/\.gpx$/i.test(name)) return readGpx(text()); if (/\.tcx$/i.test(name)) return readTcx(text());
  throw new Error(`${f.name}: open a .gpx, .tcx or .fit file.`);
}

/** Rows out of a CSV or semicolon file, quotes and all. */
export function rowsOf(text: string): Record<string, string>[] {
  const t = text.replace(/^\ufeff/, ''), cut = t.slice(0, t.indexOf('\n') < 0 ? undefined : t.indexOf('\n')), sep = (cut.match(/;/g)?.length || 0) > (cut.match(/,/g)?.length || 0) ? ';' : ',', out: string[][] = [[]]; let cell = '', q = false;
  for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === sep) { out.at(-1)!.push(cell); cell = ''; } else if (c === '\n') { out.at(-1)!.push(cell); cell = ''; out.push([]); } else if (c !== '\r') cell += c; }
  out.at(-1)!.push(cell); const [head, ...body] = out, names = head.map((h) => h.trim().toLowerCase().replace(/[_\s]+/g, ' ')); return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(names.map((h, i) => [h, (r[i] || '').trim()])));
}
export interface FileSession { name: string; start: string | null; day: string; minutes: number | null; note: string; unit?: 'kg' | 'lb'; lifts: { name: string; note: string; sets: { weight: number; reps: number; secs: number; kind: SetKind }[] }[] }
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const minutesOf = (s: string) => { const h = /(\d+)\s*h/i.exec(s), m = /(\d+)\s*m/i.exec(s), x = /^(\d+)$/.exec(s); return (Number(h?.[1]) || 0) * 60 + (Number(m?.[1]) || 0) || (x ? Math.round(Number(x[1]) / 60) : 0) || null; };
/** A Strong or Hevy export. `unit` is null when the file doesn't say, so the person is asked. */
export function readSessions(text: string): { from: 'Strong' | 'Hevy'; unit: 'kg' | 'lb' | null; sessions: FileSession[] } {
  const rows = rowsOf(text), has = (h: string) => !!rows[0] && h in rows[0], hevy = has('exercise title'), dot = (s: string) => Number((s || '').replace(',', '.')) || 0; if (!hevy && !(has('exercise name') && has('date'))) throw new Error("That doesn't look like an export from Strong or Hevy. Both make one .csv file.");
  let unit: 'kg' | 'lb' | null = hevy ? (has('weight lbs') ? 'lb' : 'kg') : null; const said = rows.find((r) => r['weight unit'])?.['weight unit']; if (said) unit = /lb/i.test(said) ? 'lb' : 'kg'; if (!hevy && has('weight (kg)')) unit = 'kg'; if (!hevy && has('weight (lbs)')) unit = 'lb';
  const by = new Map<string, FileSession>();
  for (const r of rows) {
    const when = hevy ? r['start time'] : r.date, title = hevy ? r.title : r['workout name'], what = hevy ? r['exercise title'] : r['exercise name'], mark = (hevy ? r['set type'] : r['set order']) || ''; if (!when || !what || /rest timer|note/i.test(mark)) continue;
    const d = new Date(/^\d{4}-\d\d-\d\d \d/.test(when) ? when.replace(' ', 'T') : when); if (Number.isNaN(d.getTime())) continue; const key = `${when}|${title}`, end = hevy ? new Date(r['end time']) : null;
    if (!by.has(key)) by.set(key, { name: title || 'Session', start: d.toISOString(), day: localDay(d), minutes: end ? Math.round((end.getTime() - d.getTime()) / 60_000) || null : minutesOf(r.duration || ''), note: (hevy ? r.description : r['workout notes']) || '', lifts: [] });
    const s = by.get(key)!; let l = s.lifts.find((x) => x.name === what); if (!l) s.lifts.push(l = { name: what, note: (hevy ? r['exercise notes'] : '') || '', sets: [] });
    const kind: SetKind = /^w/i.test(mark) ? 'warmup' : /^d/i.test(mark) ? 'drop' : /^f/i.test(mark) ? 'fail' : 'work'; l.sets.push({ weight: dot(hevy ? r['weight kg'] ?? r['weight lbs'] : r.weight ?? r['weight (kg)'] ?? r['weight (lbs)']), reps: Math.round(dot(r.reps)), secs: Math.round(dot(hevy ? r['duration seconds'] : r.seconds)), kind });
  }
  if (!by.size) throw new Error('There were no workouts in that file.'); return { from: hevy ? 'Hevy' : 'Strong', unit, sessions: [...by.values()] };
}

export interface Reading { kind: 'weight' | 'sleep' | 'restHr' | 'hrv'; day: string; value: number }
const COLUMN: [Reading['kind'], RegExp][] = [['sleep', /^(total sleep( duration| time)?|asleep duration|minutes asleep|time asleep|sleep( hours| duration)?)\b/], ['restHr', /^(average )?resting (heart ?rate|hr)\b/], ['hrv', /^((average )?hrv|heart rate variability|rmssd)\b/], ['weight', /^(body )?weight\b/]];
/** A daily .csv from Whoop, Oura, Fitbit, a scale or anyone's own sheet: a date column and at least one reading it knows. */
export function readDailyCsv(text: string, unit: 'kg' | 'lb'): Reading[] {
  const rows = rowsOf(text), heads = Object.keys(rows[0] || {}), when = heads.find((h) => /^(date|day|calendar date)$/.test(h)) || heads.find((h) => /^(wake onset|cycle start|start|timestamp)/.test(h)), found = COLUMN.map(([kind, re]) => [kind, heads.find((h) => re.test(h))] as const).filter((x): x is readonly [Reading['kind'], string] => !!x[1]), out = new Map<string, Reading>();
  if (!when || !found.length) throw new Error('That sheet needs a date column, and one for weight, sleep, resting heart rate or HRV.');
  for (const r of rows) {
    const day = (r[when] || '').match(/^\d{4}-\d{2}-\d{2}/)?.[0]; if (!day) continue;
    for (const [kind, h] of found) {
      let v = Number((r[h] || '').replace(',', '.')); if (!r[h] || !(v > 0)) continue;
      // Sleep arrives as hours, minutes or seconds; a night only makes sense as one of them.
      if (kind === 'sleep') v = v > 1440 ? v / 3600 : v > 24 ? v / 60 : v;
      if (kind === 'weight' && (/\b(lbs?|pounds)\b/.test(h) || (unit === 'lb' && !/\bkg\b/.test(h)))) v *= 0.45359237;
      out.set(`${kind}|${day}`, { kind, day, value: Math.round(v * 100) / 100 });
    }
  }
  if (!out.size) throw new Error('No dated readings in that sheet. Dates need to look like 2026-05-20.'); return [...out.values()];
}
/** Finds export.xml inside the zip an iPhone makes, without unpacking the rest of it. */
async function insideZip(f: Blob): Promise<ReadableStream<Uint8Array>> {
  const tail = new DataView(await f.slice(Math.max(0, f.size - 66_000)).arrayBuffer()); let e = tail.byteLength - 22; while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error("That zip is damaged. Export it from Health again.");
  const count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), from = tail.getUint32(e + 16, true), dir = new DataView(await f.slice(from, from + size).arrayBuffer());
  for (let i = 0, o = 0; i < count && o + 46 <= dir.byteLength; i++) {
    const packed = dir.getUint32(o + 20, true), len = dir.getUint16(o + 28, true), name = new TextDecoder().decode(new Uint8Array(dir.buffer, o + 46, len)), at = dir.getUint32(o + 42, true), way = dir.getUint16(o + 10, true);
    if (/(^|\/)(export|exportación|exportation|exportieren|esportazione|exportar)\.xml$/i.test(name) || (/^apple_health_export\/[^/]+\.xml$/i.test(name) && !/cda/i.test(name))) { const h = new DataView(await f.slice(at, at + 30).arrayBuffer()), body = at + 30 + h.getUint16(26, true) + h.getUint16(28, true), part = f.slice(body, body + packed).stream(); return way === 0 ? part : part.pipeThrough(new DecompressionStream('deflate-raw')); }
    o += 46 + len + dir.getUint16(o + 30, true) + dir.getUint16(o + 32, true);
  }
  throw new Error('There is no Apple Health export in that zip.');
}
const appleTime = (s: string) => Date.parse(s.replace(/^(\S+) (\S+) ([+-]\d\d)(\d\d)$/, '$1T$2$3:$4'));
/**
 * Apple Health's own export, which can be a gigabyte. It is read as a stream and only weight,
 * sleep and resting heart rate are kept. HRV is left: Apple measures it another way (SDNN).
 */
export async function readAppleHealth(f: File, onProgress?: (mb: number) => void): Promise<Reading[]> {
  const stream = /\.zip$/i.test(f.name) ? await insideZip(f) : f.stream(), reader = stream.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader(); let rest = '', seen = 0;
  const weight = new Map<string, [string, number]>(), beats = new Map<string, number[]>(), nights = new Map<string, [number, number][]>();
  const take = (tag: string) => {
    const type = /\btype="HK(?:Quantity|Category)TypeIdentifier(BodyMass|RestingHeartRate|SleepAnalysis)"/.exec(tag)?.[1]; if (!type) return; const at = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(tag)?.[1] || '', start = at('startDate'), end = at('endDate'), v = Number(at('value'));
    if (type === 'BodyMass') { const day = start.slice(0, 10), was = weight.get(day), kg = /lb/i.test(at('unit')) ? v * 0.45359237 : /st/i.test(at('unit')) ? v * 6.35029318 : v; if (kg > 0 && (!was || start > was[0])) weight.set(day, [start, kg]); }
    else if (type === 'RestingHeartRate') { if (v > 0) beats.set(start.slice(0, 10), [...(beats.get(start.slice(0, 10)) || []), v]); }
    else if (/Asleep/.test(at('value'))) { const a = appleTime(start), z = appleTime(end), day = end.slice(0, 10); if (z > a) nights.set(day, [...(nights.get(day) || []), [a, z]]); }
  };
  for (;;) { const { value, done } = await reader.read(); if (done) break; seen += value.length; const text = rest + value, last = text.lastIndexOf('<'); for (const m of text.slice(0, last).matchAll(/<Record\b[^>]*>/g)) take(m[0]); rest = text.slice(last); onProgress?.(Math.round(seen / 1e6)); }
  for (const m of rest.matchAll(/<Record\b[^>]*>/g)) take(m[0]);
  // A watch and a phone both record the same night, so overlapping stretches count once.
  const asleep = (p: [number, number][]) => { let sum = 0, to = 0; for (const [a, z] of [...p].sort((x, y) => x[0] - y[0])) { sum += Math.max(0, z - Math.max(a, to)); to = Math.max(to, z); } return sum / 3_600_000; }, r1 = (x: number) => Math.round(x * 10) / 10;
  const out: Reading[] = [...[...weight].map(([day, [, kg]]) => ({ kind: 'weight' as const, day, value: Math.round(kg * 100) / 100 })), ...[...beats].map(([day, b]) => ({ kind: 'restHr' as const, day, value: Math.round(b.reduce((x, y) => x + y, 0) / b.length) })), ...[...nights].map(([day, p]) => ({ kind: 'sleep' as const, day, value: r1(asleep(p)) }))];
  if (!out.length) throw new Error('There was no weight, sleep or resting heart rate in that file.'); return out.sort((a, b) => b.day.localeCompare(a.day));
}

const esc = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`;
interface Export { sessions: { day: string; name: string; note: string | null; lifts: { name: string; sets: { kind: string; kg: number; reps: number; secs: number; rir: number | null }[] }[] }[] }
export const setsCsv = (d: Export) => ['Date,Session,Exercise,Set,Kind,Weight (kg),Reps,Seconds,Reps left', ...d.sessions.flatMap((s) => s.lifts.flatMap((l) => l.sets.map((x, i) => [s.day, esc(s.name), esc(l.name), i + 1, x.kind, x.kg, x.reps, x.secs, x.rir ?? ''].join(','))))].join('\n');
export function toGpx(name: string, points: { lat: number; lon: number; ele: number | null; t: number | null; hr: number | null }[], start: string | null) {
  const t0 = start ? Date.parse(start) : null, x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Concord Fitness" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><name>${x(name)}</name><trkseg>\n${points.map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}">${p.ele === null ? '' : `<ele>${p.ele}</ele>`}${t0 && p.t !== null ? `<time>${new Date(t0 + p.t * 1000).toISOString()}</time>` : ''}${p.hr ? `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${p.hr}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>` : ''}</trkpt>`).join('\n')}\n</trkseg></trk></gpx>\n`;
}
