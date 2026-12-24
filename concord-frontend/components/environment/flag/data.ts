import type { LensItem } from '@/lib/hooks/use-lens-data';

export type KitId = 'air-water' | 'rocks' | 'sea' | 'desert' | 'woods';
export const KITS: { id: KitId; label: string; band: string; lens?: [string, string] }[] = [
  { id: 'air-water', label: 'Air and water', band: '#3f7fa8' },
  { id: 'rocks', label: 'Rocks', band: '#8a6a4f', lens: ['/lenses/geology', 'Geology'] },
  { id: 'sea', label: 'Sea', band: '#2f8c8c', lens: ['/lenses/ocean', 'Ocean'] },
  { id: 'desert', label: 'Desert', band: '#c9953f', lens: ['/lenses/desert', 'Desert'] },
  { id: 'woods', label: 'Woods', band: '#4f7a45', lens: ['/lenses/forestry', 'Forestry'] },
];
export const kitOf = (id?: string) => KITS.find((k) => k.id === id) ?? { id: '', label: 'No kit', band: '#8fa38a' };

export interface PlaceData { name: string; kit?: KitId; lat?: number | null; lon?: number | null; notes?: string; coordSource?: string }
export interface VisitData { kind?: string; placeId: string; placeName: string; date: string; kit?: KitId; notes: string; readingLabel?: string; readingValue?: string; readingUnit?: string; clientKey?: string }
export type Place = LensItem<PlaceData>;
export type Visit = LensItem<VisitData>;
export interface Point { lat: number; lon: number }

export const nameOf = (p: Place) => p.title || p.data?.name || 'Unnamed place';
const coord = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export function pointOf(p?: Place | null): Point | null {
  const lat = coord(p?.data?.lat), lon = coord(p?.data?.lon);
  return lat === null || lon === null ? null : { lat, lon };
}
export const showPoint = (p: Point | null) => (p ? `${Math.abs(p.lat).toFixed(5)}° ${p.lat >= 0 ? 'N' : 'S'}, ${Math.abs(p.lon).toFixed(5)}° ${p.lon >= 0 ? 'E' : 'W'}` : 'Not on the map yet');

/** Both or neither, in range. Returns the point, null for "left blank", or what is wrong. */
export function readPoint(lat: string, lon: string): { point: Point | null } | { error: string; field: 'lat' | 'lon' } {
  const a = lat.trim(), o = lon.trim();
  if (!a && !o) return { point: null };
  if (!a) return { error: 'Add the latitude too, or clear both.', field: 'lat' };
  if (!o) return { error: 'Add the longitude too, or clear both.', field: 'lon' };
  const la = Number(a), lo = Number(o);
  if (!Number.isFinite(la) || Math.abs(la) > 90) return { error: 'Latitude is a number from -90 to 90.', field: 'lat' };
  if (!Number.isFinite(lo) || Math.abs(lo) > 180) return { error: 'Longitude is a number from -180 to 180.', field: 'lon' };
  return { point: { lat: la, lon: lo } };
}

// ── What place-now answers (server/lib/place-now.js) ─────────────────────
interface From { readAt: string | null; source: string; sourceUrl: string }
type Card<T> = (T & From & { ok: true }) | { ok: false; reason: 'none_near' | 'unreachable' | 'still_reading' | 'over_limit' };
export interface Gauge { id: string; name: string; km: number; latitude: number; longitude: number; flowCfs?: number; heightFt?: number; readAt: string; url: string }
export interface Quake { id: string; magnitude: number | null; place: string | null; at: string | null; latitude: number; longitude: number; depthKm: number | null; url: string | null }
export interface Now {
  askedAt: string;
  cards: {
    weather: Card<{ sky: string | null; temperatureC: number; feelsLikeC: number | null; humidityPct: number | null; windKmh: number | null; windFromDeg: number | null; uvIndex: number | null; sunrise: string | null; sunset: string | null; timeZone: string | null }>;
    air: Card<{ aqi: number | null; category: string | null; pm25: number | null; readAtLocal: string | null }>;
    river: Card<{ gauges: Gauge[] }>;
    quakes: Card<{ radiusKm: number; since: string; events: Quake[] }>;
    tide: Card<{ station: { id: string; name: string; km: number }; next: { at: string; kind: string; heightM: number | null }[] }>;
  };
}

export type Units = 'metric' | 'us';
const n = (v: number, digits = 0) => v.toLocaleString('en-US', { maximumFractionDigits: digits });
export const showTemp = (c: number, u: Units) => (u === 'us' ? `${n(c * 1.8 + 32)} °F` : `${n(c)} °C`);
export const showWind = (kmh: number, u: Units) => (u === 'us' ? `${n(kmh / 1.609344)} mph` : `${n(kmh)} km/h`);
export const showKm = (km: number, u: Units) => { const v = u === 'us' ? km / 1.609344 : km; return `${n(v, v < 10 ? 1 : 0)} ${u === 'us' ? 'mi' : 'km'}`; };
export const showHeight = (m: number, u: Units) => (u === 'us' ? `${n(m / 0.3048, 1)} ft` : `${n(m, 1)} m`);
export const showFlow = (cfs: number, u: Units) => (u === 'us' ? `${n(cfs)} cu ft/s` : `${n(cfs * 0.0283168, 1)} m³/s`);
export const compass = (deg: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
export function ago(at: string | null, now = Date.now()) {
  if (!at) return null;
  const min = Math.round((now - Date.parse(at)) / 60000);
  if (!Number.isFinite(min)) return null;
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}
export const showDay = (d: string) => { const t = new Date(`${d}T12:00:00`); return Number.isNaN(t.getTime()) ? 'No date' : t.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };

// ── In and out ───────────────────────────────────────────────────────────
// A cell that starts like a formula would run when the file is opened.
const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) && !Number.isFinite(Number(s)) ? `'${s}` : s).replace(/"/g, '""')}"`; };
export function toCsv(places: Place[], visits: Visit[]) {
  const rows: unknown[][] = [['record', 'place', 'date', 'kit', 'latitude', 'longitude', 'notes', 'reading', 'value', 'unit', 'saved at']];
  for (const p of places) { const at = pointOf(p); rows.push(['place', nameOf(p), '', kitOf(p.data.kit).label, at?.lat, at?.lon, p.data.notes, '', '', '', p.createdAt]); }
  for (const v of visits) { const at = pointOf(places.find((p) => p.id === v.data.placeId)); rows.push(['visit', v.data.placeName, v.data.date, kitOf(v.data.kit).label, at?.lat, at?.lon, v.data.notes, v.data.readingLabel, v.data.readingValue, v.data.readingUnit, v.createdAt]); }
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}
export function toGeoJson(places: Place[], visits: Visit[]) {
  const geometry = (p?: Place) => { const at = pointOf(p); return at ? { type: 'Point', coordinates: [at.lon, at.lat] } : null; };
  return JSON.stringify({ type: 'FeatureCollection', features: [
    ...places.map((p) => ({ type: 'Feature', geometry: geometry(p), properties: { record: 'place', name: nameOf(p), kit: p.data.kit ?? null, notes: p.data.notes ?? '' } })),
    ...visits.map((v) => ({ type: 'Feature', geometry: geometry(places.find((p) => p.id === v.data.placeId)), properties: { record: 'visit', name: v.data.placeName, date: v.data.date, kit: v.data.kit ?? null, notes: v.data.notes, reading: v.data.readingLabel ?? null, value: v.data.readingValue ?? null, unit: v.data.readingUnit ?? null } })),
  ] }, null, 2);
}
const xml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function toGpx(places: Place[]) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Concord Earth" xmlns="http://www.topografix.com/GPX/1/1">\n${places.map((p) => { const at = pointOf(p); return at ? `  <wpt lat="${at.lat}" lon="${at.lon}"><name>${xml(nameOf(p))}</name>${p.data.notes ? `<desc>${xml(p.data.notes)}</desc>` : ''}</wpt>\n` : ''; }).join('')}</gpx>\n`;
}
/** Named points from a GPX or GeoJSON file. Lines and shapes are not places, so they are left out. */
export function readPlaces(text: string): { name: string; notes: string; lat: number; lon: number }[] {
  const keep = (name: unknown, notes: unknown, lat: unknown, lon: unknown) => {
    const la = coord(lat), lo = coord(lon);
    return la === null || lo === null || Math.abs(la) > 90 || Math.abs(lo) > 180 ? [] : [{ name: String(name || 'Imported place').trim().slice(0, 120), notes: String(notes ?? '').slice(0, 2000), lat: la, lon: lo }];
  };
  if (text.trimStart().startsWith('{')) {
    const j = JSON.parse(text) as { features?: { geometry?: { type?: string; coordinates?: unknown[] }; properties?: Record<string, unknown> }[] };
    return (j.features ?? []).flatMap((f) => (f.geometry?.type === 'Point' && f.properties?.record !== 'visit' ? keep(f.properties?.name ?? f.properties?.title, f.properties?.notes ?? f.properties?.description, f.geometry.coordinates?.[1], f.geometry.coordinates?.[0]) : []));
  }
  if (!/<(?:\w+:)?gpx[\s>]/i.test(text)) throw new Error('not readable');
  // Comments are cut out by walking the text; one that never closes hides everything after it.
  const body = text.split('<!--').map((part, i) => { if (!i) return part; const end = part.indexOf('-->'); return end < 0 ? '' : part.slice(end + 3); }).join(' ');
  return [...body.matchAll(/<(?:\w+:)?wpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?wpt\s*>)/g)].flatMap(([, attrs, inside = '']) => keep(tagText(inside, 'name'), tagText(inside, 'desc'), attrOf(attrs, 'lat'), attrOf(attrs, 'lon')));
}
// A waypoint is two attributes and two plain-text tags, so the file is read as text and never handed to the page's own parser.
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plainText = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|&(?:#x([\da-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (all, cdata, hex, dec, word) => {
  if (cdata !== undefined) return cdata;
  if (word) return NAMED[word.toLowerCase()];
  const n = hex ? parseInt(hex, 16) : Number(dec);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
});
const tagText = (inside: string, tag: string) => { const m = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}\\s*>`).exec(inside); return m ? plainText(m[1]) : undefined; };
const attrOf = (attrs: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`).exec(attrs)?.[1];
export function download(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
