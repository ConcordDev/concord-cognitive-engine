'use client';

/**
 * Earth — The Flag Line (approved Ramaj 2026-12-22).
 * A surveyor's field book: topo paper, sienna contours, lichen, slate ink,
 * flagging-tape pink as the sole action colour. Rooms live in ONE nav:
 * Map · Places · Field Log · Kits · Monitoring.
 *
 * Data integrity: no invented places, coordinates, weather, dates or
 * sensors. A place exists only when the user creates it (name + optional
 * lat/lon they enter, or browser geolocation on their click). Readings
 * carry source + time or say plainly that none exists yet. The pink tape
 * knot appears only after the server confirms a field record save; an
 * unsaved draft shows an untied strip, labelled as such.
 *
 * Persistence: places are environment `Site` artifacts and visits are
 * environment `EnvironmentalSample` artifacts tagged kind:'field-visit'
 * (the domain's valid types reject 'Survey'; verified live 422) — same store the old Sites
 * tab used), shared across every kit in this lens. Kit tools call the
 * real domain macros via lensRun; deep tools link to their own lenses.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Map as MapIcon, MapPin, NotebookPen, Backpack, Activity, Search, Plus,
  Download, LocateFixed, Trash2, ExternalLink, Wind, Mountain, Waves,
  Sun, Trees, Loader2, Flag,
} from 'lucide-react';
import { useLensData, type LensItem } from '@/lib/hooks/use-lens-data';
import { lensRun } from '@/lib/api/client';

const MapView = dynamic(() => import('@/components/common/MapView'), { ssr: false });

type Room = 'map' | 'places' | 'log' | 'kits' | 'monitoring';
type KitId = 'air-water' | 'rocks' | 'sea' | 'desert' | 'woods';

const KITS: { id: KitId; label: string; band: string; icon: typeof Wind; lens?: string; lensLabel?: string }[] = [
  { id: 'air-water', label: 'Air & water', band: '#3F7FA8', icon: Wind },
  { id: 'rocks', label: 'Rocks', band: '#8A6A4F', icon: Mountain, lens: '/lenses/geology', lensLabel: 'Geology lens' },
  { id: 'sea', label: 'Sea', band: '#2F8C8C', icon: Waves, lens: '/lenses/ocean', lensLabel: 'Ocean lens' },
  { id: 'desert', label: 'Desert', band: '#C9953F', icon: Sun, lens: '/lenses/desert', lensLabel: 'Desert lens' },
  { id: 'woods', label: 'Woods', band: '#4F7A45', icon: Trees, lens: '/lenses/forestry', lensLabel: 'Forestry lens' },
];
const kitLabel = (id?: string) => KITS.find((k) => k.id === id)?.label || 'General';
const kitBand = (id?: string) => KITS.find((k) => k.id === id)?.band || '#8FA38A';

interface PlaceData {
  name: string; kit?: KitId; lat?: number | null; lon?: number | null;
  notes?: string; coordSource?: string;
  // legacy Site fields from the old Sites tab may also be present
  siteType?: string; watershed?: string;
}
interface VisitData {
  kind?: string;
  placeId: string; placeName: string; date: string; kit?: KitId; notes: string;
  readingLabel?: string; readingValue?: string; readingUnit?: string;
}

const ROOMS: { id: Room; label: string; icon: typeof MapIcon }[] = [
  { id: 'map', label: 'Map', icon: MapIcon },
  { id: 'places', label: 'Places', icon: MapPin },
  { id: 'log', label: 'Field Log', icon: NotebookPen },
  { id: 'kits', label: 'Kits', icon: Backpack },
  { id: 'monitoring', label: 'Monitoring', icon: Activity },
];

function fmtCoord(lat?: number | null, lon?: number | null) {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return 'no coordinates entered';
  return `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? 'E' : 'W'}`;
}
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
/** Upstream errors can leak hostnames/IPs — show plain words instead. */
const plainError = (e?: string | null) => {
  if (!e) return 'source not connected / unreachable';
  if (/upstream|private IP|Hostname|fetch failed|ECONN|ENOTFOUND|timed? ?out/i.test(e)) return 'the source could not be reached from this server';
  return e;
};

/** Pink tape knot — rendered ONLY for server-confirmed records. */
function Knot({ tied, label }: { tied: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium" data-knot={tied ? 'tied' : 'untied'}>
      <span aria-hidden className="relative inline-block h-4 w-[3px] rounded bg-[#7a5a3a]">
        {tied ? (
          <span className="absolute left-[3px] top-0 h-[7px] w-[14px] rounded-r-sm bg-[#FF3D8B]" style={{ clipPath: 'polygon(0 0,100% 25%,82% 100%,0 78%)' }} />
        ) : (
          <span className="absolute left-[3px] top-[9px] h-[3px] w-[16px] rotate-[24deg] rounded bg-[#FF3D8B]/50" />
        )}
      </span>
      <span className={tied ? 'text-[#c2185b]' : 'text-[#8a6d3b]'}>{label}</span>
    </span>
  );
}

export default function FlagLine() {
  const [room, setRoom] = useState<Room>('map');
  const [search, setSearch] = useState('');
  const [kit, setKit] = useState<KitId>('air-water');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const placesQ = useLensData<PlaceData>('environment', 'Site', { seed: [] });
  const visitsQ = useLensData<VisitData>('environment', 'EnvironmentalSample', { seed: [] });
  const places = placesQ.items;
  const visits = visitsQ.items.filter((v) => (v.data as VisitData & { kind?: string })?.kind === 'field-visit');

  useEffect(() => {
    try { setSelectedId(localStorage.getItem('earth-flagline-place')); } catch { /* private mode */ }
  }, []);
  const selectPlace = useCallback((id: string | null) => {
    setSelectedId(id);
    try { if (id) localStorage.setItem('earth-flagline-place', id); else localStorage.removeItem('earth-flagline-place'); } catch { /* ignore */ }
  }, []);
  const selected = places.find((p) => p.id === selectedId) || null;
  const visitsFor = useCallback((placeId: string) => visits.filter((v) => v.data?.placeId === placeId), [visits]);

  const q = search.trim().toLowerCase();
  const shownPlaces = places.filter((p) => !q || `${p.data?.name || p.title} ${p.data?.notes || ''} ${kitLabel(p.data?.kit)}`.toLowerCase().includes(q));
  const shownVisits = visits.filter((v) => !q || `${v.data?.placeName || ''} ${v.data?.notes || ''} ${v.data?.date || ''}`.toLowerCase().includes(q))
    .slice().sort((a, b) => String(b.data?.date || b.createdAt).localeCompare(String(a.data?.date || a.createdAt)));
  const markers = shownPlaces
    .filter((p) => p.data?.lat != null && p.data?.lon != null)
    .map((p) => ({ lat: Number(p.data.lat), lng: Number(p.data.lon), label: p.data.name || p.title, popup: `${kitLabel(p.data.kit)} · ${visitsFor(p.id).length} confirmed visit(s)` }));

  const exportGeoJSON = () => {
    const features = [
      ...places.filter((p) => p.data?.lat != null && p.data?.lon != null).map((p) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [Number(p.data.lon), Number(p.data.lat)] },
        properties: { kind: 'place', id: p.id, name: p.data.name || p.title, kit: p.data.kit || null, notes: p.data.notes || '', coordSource: p.data.coordSource || 'user-entered', createdAt: p.createdAt },
      })),
      ...visits.map((v) => {
        const place = places.find((p) => p.id === v.data?.placeId);
        return {
          type: 'Feature',
          geometry: place?.data?.lat != null && place?.data?.lon != null
            ? { type: 'Point', coordinates: [Number(place.data.lon), Number(place.data.lat)] } : null,
          properties: { kind: 'visit', id: v.id, placeId: v.data?.placeId, placeName: v.data?.placeName, date: v.data?.date, kit: v.data?.kit || null, notes: v.data?.notes, readingLabel: v.data?.readingLabel || null, readingValue: v.data?.readingValue || null, readingUnit: v.data?.readingUnit || null, serverConfirmedAt: v.createdAt },
        };
      }),
    ];
    download('earth-flagline.geojson', JSON.stringify({ type: 'FeatureCollection', features }, null, 2), 'application/geo+json');
    setNotice(`Exported ${features.length} real record(s) as GeoJSON. Places without coordinates export as visit records with no geometry — none were invented.`);
  };
  const exportCSV = () => {
    const rows = [['kind', 'id', 'name_or_place', 'date', 'kit', 'lat', 'lon', 'notes', 'reading_label', 'reading_value', 'reading_unit', 'server_confirmed_at'].join(',')];
    for (const p of places) rows.push(['place', p.id, p.data?.name || p.title, '', p.data?.kit || '', p.data?.lat ?? '', p.data?.lon ?? '', p.data?.notes || '', '', '', '', p.createdAt].map(csvCell).join(','));
    for (const v of visits) rows.push(['visit', v.id, v.data?.placeName || '', v.data?.date || '', v.data?.kit || '', '', '', v.data?.notes || '', v.data?.readingLabel || '', v.data?.readingValue || '', v.data?.readingUnit || '', v.createdAt].map(csvCell).join(','));
    download('earth-flagline.csv', rows.join('\n'), 'text/csv');
    setNotice(`Exported ${places.length} place(s) and ${visits.length} visit(s) as CSV from your real records.`);
  };

  return (
    <div className="min-h-full w-full text-[#2E3A40]" style={{ background: '#F2F1EC', fontFamily: "'Atkinson Hyperlegible', system-ui, sans-serif" }}>
      {/* slim top bar — no masthead */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#d8d2c4] bg-[#FAFAF7]/95 px-3 py-2">
        <span className="flex items-center gap-1.5 text-[15px] font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif", letterSpacing: '.02em' }}>
          <Flag className="h-4 w-4 text-[#FF3D8B]" /> Earth · Flag Line
        </span>
        <span className="min-w-0 truncate text-sm text-[#66737A]" data-testid="chosen-place">
          {selected ? <>Chosen place: <strong className="text-[#2E3A40]">{selected.data.name || selected.title}</strong> <span className="font-mono text-xs">{fmtCoord(selected.data.lat, selected.data.lon)}</span></> : 'No place chosen yet — create or pick one in Places. Nothing is defaulted to California or anywhere else.'}
        </span>
        <label className="ml-auto flex min-w-[180px] flex-1 max-w-xs items-center gap-1.5 rounded-full border border-[#d8d2c4] bg-white px-3 py-1.5 sm:flex-none">
          <Search className="h-4 w-4 shrink-0 text-[#66737A]" />
          <input aria-label="Search places and field log" value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search places, log…" className="w-full min-w-0 bg-transparent text-sm outline-none" />
        </label>
      </div>

      {/* rooms — one place only */}
      <nav aria-label="Earth rooms" className="flex gap-1 overflow-x-auto border-b border-[#d8d2c4] bg-[#FAFAF7] px-2 py-1.5">
        {ROOMS.map((r) => (
          <button key={r.id} type="button" onClick={() => setRoom(r.id)} aria-pressed={room === r.id}
            className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium ${room === r.id ? 'bg-[#2E3A40] text-white' : 'text-[#2E3A40] hover:bg-[#e9e6da]'}`}>
            <r.icon className="h-4 w-4" /> {r.label}
          </button>
        ))}
        <span className="ml-auto hidden items-center gap-3 pr-2 text-xs text-[#66737A] md:flex">
          <Link className="inline-flex items-center gap-1 hover:underline" href="/lenses/conkay">Site plan in ConKay <ExternalLink className="h-3 w-3" /></Link>
          <Link className="inline-flex items-center gap-1 hover:underline" href="/lenses/calendar">Next visit in Calendar <ExternalLink className="h-3 w-3" /></Link>
          <button type="button" onClick={exportGeoJSON} className="inline-flex items-center gap-1 hover:underline" title="Export a field folder file for Concord Local / any GIS">
            <Download className="h-3 w-3" /> Field folder (GeoJSON)
          </button>
        </span>
      </nav>

      {notice && <div role="status" className="mx-3 mt-2 flex items-start gap-2 rounded-lg border border-[#8FA38A] bg-[#eef3ea] px-3 py-2 text-sm"><span className="flex-1">{notice}</span><button type="button" aria-label="Dismiss" onClick={() => setNotice(null)} className="font-bold text-[#66737A]">×</button></div>}
      {error && <div role="alert" className="mx-3 mt-2 flex items-start gap-2 rounded-lg border border-[#d98a8a] bg-[#fbeeee] px-3 py-2 text-sm"><span className="flex-1">{error}</span><button type="button" aria-label="Dismiss" onClick={() => setError(null)} className="font-bold text-[#66737A]">×</button></div>}
      {(placesQ.isLoading || visitsQ.isLoading) && <p className="px-3 py-2 text-sm text-[#66737A]"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />Loading your places and field log…</p>}

      {room === 'map' && (
        <MapRoom searching={q !== ''} places={shownPlaces} markers={markers} visits={shownVisits} selected={selected}
          onSelect={(id) => selectPlace(id)} goPlaces={() => setRoom('places')} goLog={() => setRoom('log')}
          visitsFor={visitsFor} />
      )}
      {room === 'places' && (
        <PlacesRoom places={shownPlaces} selectedId={selectedId} onSelect={selectPlace} visitsFor={visitsFor}
          create={placesQ.create} remove={placesQ.remove} setNotice={setNotice} setError={setError}
          exportGeoJSON={exportGeoJSON} exportCSV={exportCSV} goLog={() => setRoom('log')} />
      )}
      {room === 'log' && (
        <LogRoom places={places} visits={shownVisits} selected={selected} onSelect={selectPlace}
          create={visitsQ.create} remove={visitsQ.remove} setNotice={setNotice} setError={setError} goPlaces={() => setRoom('places')} />
      )}
      {room === 'kits' && <KitsRoom kit={kit} setKit={setKit} selected={selected} />}
      {room === 'monitoring' && <MonitoringRoom selected={selected} visits={visits} goPlaces={() => setRoom('places')} />}

      <footer className="flex flex-wrap gap-x-4 gap-y-1 border-t border-[#d8d2c4] px-3 py-2 text-xs text-[#66737A]">
        <span>{places.length} place(s) · {visits.length} confirmed field record(s) — all yours, none seeded.</span>
        <span>Not for navigation, engineering design values, or emergency alerts.</span>
        <button type="button" onClick={exportCSV} className="inline-flex items-center gap-1 hover:underline"><Download className="h-3 w-3" /> Export CSV</button>
        <button type="button" onClick={exportGeoJSON} className="inline-flex items-center gap-1 hover:underline"><Download className="h-3 w-3" /> Export GeoJSON</button>
      </footer>
    </div>
  );
}

/* ---------------- Map room: full-bleed topo hero + log drawer + rail ---------------- */
function TopoBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 opacity-70"
      style={{
        background:
          'repeating-radial-gradient(ellipse 420px 260px at 22% 30%, transparent 0 26px, rgba(176,100,58,.28) 26px 27px, transparent 27px 54px),' +
          'repeating-radial-gradient(ellipse 520px 320px at 82% 68%, transparent 0 30px, rgba(176,100,58,.22) 30px 31px, transparent 31px 62px),' +
          'repeating-radial-gradient(ellipse 300px 200px at 62% 18%, transparent 0 22px, rgba(143,163,138,.35) 22px 23px, transparent 23px 46px),' +
          'linear-gradient(160deg,#eef0e6,#e6ead9 55%,#dde4d2)',
      }} />
  );
}

function MapRoom({ searching, places, markers, visits, selected, onSelect, goPlaces, goLog, visitsFor }: {
  searching?: boolean;
  places: LensItem<PlaceData>[]; markers: { lat: number; lng: number; label: string; popup?: string }[];
  visits: LensItem<VisitData>[]; selected: LensItem<PlaceData> | null;
  onSelect: (id: string) => void; goPlaces: () => void; goLog: () => void;
  visitsFor: (id: string) => LensItem<VisitData>[];
}) {
  return (
    <div className="grid lg:grid-cols-[1fr_320px]">
      <section aria-label="Map" className="relative min-h-[520px] overflow-hidden">
        <TopoBackdrop />
        <div className="relative p-3">
          {markers.length > 0 ? (
            <MapView markers={markers} center={[markers[0].lat, markers[0].lng]} zoom={11} className="shadow-sm"
              onMarkerClick={(m) => { const p = places.find((x) => (x.data.name || x.title) === m.label); if (p) onSelect(p.id); }} />
          ) : (
            <div className="flex min-h-[340px] flex-col items-center justify-center rounded-xl border border-dashed border-[#B0643A]/50 bg-[#FAFAF7]/85 p-6 text-center">
              <MapPin className="mb-2 h-8 w-8 text-[#B0643A]" />
              <h2 className="text-xl font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif" }}>{searching ? 'No places match your search' : 'No flagged places yet'}</h2>
              <p className="mt-1 max-w-md text-sm text-[#66737A]">
                {searching
                  ? 'Clear the search to see all your places. Nothing was deleted.'
                  : places.length === 0
                  ? 'What brings you outside? Create your first place — name it, add coordinates only if you have them, or use your location on your click. No default place is invented for you.'
                  : 'Your places have no coordinates entered, so there is nothing honest to pin. They are listed in Places; add coordinates there if you measured them.'}
              </p>
              <button type="button" onClick={goPlaces} className="mt-4 min-h-[44px] rounded-full bg-[#FF3D8B] px-5 font-semibold text-white hover:bg-[#e02e7a]">
                <Plus className="mr-1 inline h-4 w-4" /> Mark a place
              </button>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {KITS.map((k) => (
                  <span key={k.id} className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1 text-xs">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: k.band }} /> {k.label} kit
                  </span>
                ))}
              </div>
            </div>
          )}
          {/* stake list over the topo sheet */}
          {places.length > 0 && (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Your places">
              {places.map((p) => {
                const n = visitsFor(p.id).length;
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => onSelect(p.id)}
                      className={`w-full rounded-xl border bg-[#FAFAF7]/95 p-3 text-left shadow-sm ${selected?.id === p.id ? 'border-[#FF3D8B]' : 'border-[#d8d2c4]'}`}>
                      <span className="flex items-center gap-2">
                        <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: kitBand(p.data.kit) }} />
                        <strong className="min-w-0 truncate">{p.data.name || p.title}</strong>
                      </span>
                      <span className="mt-1 block font-mono text-xs text-[#66737A]">{fmtCoord(p.data.lat, p.data.lon)}</span>
                      <span className="mt-1 block">
                        {n > 0 ? <Knot tied label={`Tape tied · ${n} confirmed record${n === 1 ? '' : 's'}`} /> : <Knot tied={false} label="No confirmed record yet — tape untied" />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {/* field-log drawer */}
        <div className="relative mx-3 mb-3 rounded-t-2xl border border-[#d8d2c4] bg-[#FAFAF7] p-3 shadow">
          <div className="mx-auto mb-2 h-1 w-12 rounded bg-[#d8d2c4]" aria-hidden />
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif" }}>Field log</h2>
            <span className="text-sm text-[#66737A]">{visits.length ? `${visits.length} confirmed record(s), newest first` : 'Nothing logged yet — your first saved visit ties the tape.'}</span>
            <button type="button" onClick={goLog} className="ml-auto min-h-[40px] rounded-full bg-[#FF3D8B] px-4 font-semibold text-white hover:bg-[#e02e7a]">
              <Plus className="mr-1 inline h-4 w-4" /> Add field record
            </button>
          </div>
          {visits.slice(0, 3).map((v) => <VisitRow key={v.id} v={v} />)}
        </div>
      </section>
      <aside aria-label="Monitoring rail" className="border-t border-[#d8d2c4] bg-[#FAFAF7] p-3 lg:border-l lg:border-t-0">
        <h2 className="flex items-center gap-1.5 text-lg font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif" }}>
          <Activity className="h-4 w-4 text-[#B0643A]" /> Monitoring
        </h2>
        {selected ? (
          <div className="mt-2 space-y-2 text-sm">
            <p><strong>{selected.data.name || selected.title}</strong><br /><span className="font-mono text-xs text-[#66737A]">{fmtCoord(selected.data.lat, selected.data.lon)}</span></p>
            <p className="text-[#66737A]">Live readings load in the Monitoring room, each with its source and time. Nothing is shown here until a source actually returns it.</p>
            <p>{visitsFor(selected.id).length} confirmed visit(s) at this place.</p>
          </div>
        ) : (
          <p className="mt-2 text-sm text-[#66737A]">No reading yet — choose a place first. Source not connected to any place, so no values are shown.</p>
        )}
        <div className="mt-4 border-t border-[#e3ded0] pt-3 text-sm">
          <p className="font-medium">Kits</p>
          <ul className="mt-1 space-y-1">
            {KITS.map((k) => (
              <li key={k.id} className="flex items-center gap-2">
                <span className="h-2.5 w-6 rounded-sm" style={{ background: k.band }} /> {k.label}
                {k.lens && <Link href={k.lens} className="ml-auto text-xs text-[#66737A] hover:underline">{k.lensLabel} →</Link>}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

function VisitRow({ v, onDelete }: { v: LensItem<VisitData>; onDelete?: () => void }) {
  return (
    <article className="mt-2 rounded-lg border border-[#e3ded0] bg-white p-3">
      <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-mono text-xs text-[#66737A]">{v.data?.date || 'date not entered'}</span>
        <strong>{v.data?.placeName || 'Place'}</strong>
        <span className="inline-flex items-center gap-1 text-xs text-[#66737A]">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: kitBand(v.data?.kit) }} /> {kitLabel(v.data?.kit)}
        </span>
        {onDelete && <button type="button" onClick={onDelete} aria-label="Delete this field record" className="ml-auto text-[#66737A] hover:text-red-700"><Trash2 className="h-4 w-4" /></button>}
      </div>
      <p className="mt-1 whitespace-pre-wrap text-sm">{v.data?.notes}</p>
      {v.data?.readingLabel && (
        <p className="mt-1 font-mono text-xs">{v.data.readingLabel}: {v.data.readingValue} {v.data.readingUnit || ''} <span className="text-[#66737A]">(you entered this reading)</span></p>
      )}
      <p className="mt-1.5"><Knot tied label={`Tape tied · server confirmed ${v.createdAt ? new Date(v.createdAt).toLocaleString() : ''}`} /></p>
    </article>
  );
}

/* ---------------- Places room ---------------- */
const inputCls = 'w-full min-h-[40px] rounded-lg border border-[#cfc9b8] bg-white px-3 py-2 text-sm outline-none focus:border-[#FF3D8B]';
const labelCls = 'block text-xs font-semibold uppercase tracking-wide text-[#66737A] mb-1';

function PlacesRoom({ places, selectedId, onSelect, visitsFor, create, remove, setNotice, setError, exportGeoJSON, exportCSV, goLog }: {
  places: LensItem<PlaceData>[]; selectedId: string | null; onSelect: (id: string | null) => void;
  visitsFor: (id: string) => LensItem<VisitData>[];
  create: (i: { title?: string; data?: Partial<PlaceData> }) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
  setNotice: (s: string | null) => void; setError: (s: string | null) => void;
  exportGeoJSON: () => void; exportCSV: () => void; goLog: () => void;
}) {
  const [name, setName] = useState('');
  const [kit, setKit] = useState<KitId>('air-water');
  const [lat, setLat] = useState(''); const [lon, setLon] = useState('');
  const [notes, setNotes] = useState('');
  const [coordSource, setCoordSource] = useState('user-entered');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const useLocation = () => {
    if (!navigator.geolocation) { setError('This browser has no geolocation. Type coordinates you measured, or save the place without them.'); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLat(pos.coords.latitude.toFixed(6)); setLon(pos.coords.longitude.toFixed(6)); setCoordSource('browser geolocation, on your click'); setNotice('Location filled from your browser — check it before saving. Nothing was saved yet.'); },
      () => setError('Location was not shared. Type coordinates you measured, or save without them.'),
      { timeout: 10000 },
    );
  };

  const save = async () => {
    setError(null); setNotice(null);
    if (!name.trim()) { setError('Give the place a name — that is the one required field.'); return; }
    const hasLat = lat.trim() !== '', hasLon = lon.trim() !== '';
    if (hasLat !== hasLon) { setError('Enter both latitude and longitude, or neither. Half a coordinate is not a place.'); return; }
    const la = hasLat ? Number(lat) : null, lo = hasLon ? Number(lon) : null;
    if (hasLat && (!Number.isFinite(la) || Math.abs(la!) > 90 || !Number.isFinite(lo) || Math.abs(lo!) > 180)) {
      setError('Coordinates out of range: latitude −90…90, longitude −180…180.'); return;
    }
    setBusy(true);
    try {
      const r = await create({ title: name.trim(), data: { name: name.trim(), kit, lat: la, lon: lo, notes: notes.trim(), coordSource: hasLat ? coordSource : 'none entered' } }) as { artifact?: { id?: string }; id?: string };
      const id = r?.artifact?.id || r?.id;
      if (id) onSelect(id);
      setName(''); setLat(''); setLon(''); setNotes(''); setCoordSource('user-entered');
      setNotice('Place saved on the server and chosen. Log a visit to tie its tape.');
    } catch { setError('The server did not confirm that place — nothing was saved. Check your connection and try again.'); }
    setBusy(false);
  };

  return (
    <div className="grid gap-4 p-3 lg:grid-cols-[380px_1fr]">
      <section aria-label="Create a place" className="h-fit rounded-2xl border border-[#d8d2c4] bg-[#FAFAF7] p-4">
        <h2 className="text-xl font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif" }}>Mark a place</h2>
        <p className="mt-1 text-sm text-[#66737A]">One place, shared by every kit. Coordinates are optional and only ever yours — typed, or from your browser when you click.</p>
        <div className="mt-3 space-y-3">
          <div><label className={labelCls} htmlFor="place-name">Place name</label>
            <input id="place-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. the creek behind school" /></div>
          <div><span className={labelCls}>Kit</span>
            <div className="flex flex-wrap gap-1.5">
              {KITS.map((k) => (
                <button key={k.id} type="button" aria-pressed={kit === k.id} onClick={() => setKit(k.id)}
                  className={`flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-sm ${kit === k.id ? 'border-[#2E3A40] bg-[#2E3A40] text-white' : 'border-[#cfc9b8] bg-white'}`}>
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: k.band }} /> {k.label}
                </button>
              ))}
            </div></div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className={labelCls} htmlFor="place-lat">Latitude (optional)</label>
              <input id="place-lat" className={`${inputCls} font-mono`} inputMode="decimal" value={lat} onChange={(e) => { setLat(e.target.value); setCoordSource('user-entered'); }} placeholder="Latitude" /></div>
            <div><label className={labelCls} htmlFor="place-lon">Longitude (optional)</label>
              <input id="place-lon" className={`${inputCls} font-mono`} inputMode="decimal" value={lon} onChange={(e) => { setLon(e.target.value); setCoordSource('user-entered'); }} placeholder="Longitude" /></div>
          </div>
          <button type="button" onClick={useLocation} className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#cfc9b8] bg-white px-4 text-sm font-medium hover:bg-[#eef3ea]">
            <LocateFixed className="h-4 w-4" /> Use my location
          </button>
          <div><label className={labelCls} htmlFor="place-notes">Notes</label>
            <textarea id="place-notes" className={inputCls} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Access, landowner, what you watch here…" /></div>
          <button type="button" onClick={save} disabled={busy} className="min-h-[44px] w-full rounded-full bg-[#FF3D8B] font-semibold text-white hover:bg-[#e02e7a] disabled:opacity-50">
            {busy ? 'Saving…' : 'Save place'}
          </button>
        </div>
        <div className="mt-4 flex gap-2 border-t border-[#e3ded0] pt-3">
          <button type="button" onClick={exportGeoJSON} className="flex min-h-[40px] items-center gap-1 rounded-full border border-[#cfc9b8] bg-white px-3 text-sm"><Download className="h-4 w-4" /> GeoJSON</button>
          <button type="button" onClick={exportCSV} className="flex min-h-[40px] items-center gap-1 rounded-full border border-[#cfc9b8] bg-white px-3 text-sm"><Download className="h-4 w-4" /> CSV</button>
        </div>
      </section>
      <section aria-label="Your places">
        <h2 className="text-xl font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif" }}>Your places ({places.length})</h2>
        {places.length === 0 && <p className="mt-2 rounded-xl border border-dashed border-[#cfc9b8] bg-[#FAFAF7] p-4 text-sm text-[#66737A]">No places yet — and no sample places pretending to be yours. Mark your first one on the left.</p>}
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {places.map((p) => {
            const n = visitsFor(p.id).length;
            return (
              <li key={p.id} className={`rounded-xl border bg-[#FAFAF7] p-3 ${selectedId === p.id ? 'border-[#FF3D8B]' : 'border-[#d8d2c4]'}`}>
                <div className="flex items-start gap-2">
                  <span className="mt-1 h-3 w-3 shrink-0 rounded-sm" style={{ background: kitBand(p.data.kit) }} />
                  <div className="min-w-0 flex-1">
                    <strong className="block truncate">{p.data.name || p.title}</strong>
                    <span className="font-mono text-xs text-[#66737A]">{fmtCoord(p.data.lat, p.data.lon)}</span>
                    <span className="block text-xs text-[#66737A]">{kitLabel(p.data.kit)} kit{p.data.coordSource ? ` · coordinates: ${p.data.coordSource}` : ''}</span>
                    {p.data.notes && <p className="mt-1 text-sm">{p.data.notes}</p>}
                    <p className="mt-1.5">{n > 0 ? <Knot tied label={`Tape tied · ${n} confirmed record${n === 1 ? '' : 's'}`} /> : <Knot tied={false} label="Tape untied — no confirmed record yet" />}</p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => onSelect(p.id)} className="min-h-[36px] rounded-full border border-[#cfc9b8] bg-white px-3 text-sm">{selectedId === p.id ? 'Chosen ✓' : 'Choose this place'}</button>
                  <button type="button" onClick={() => { onSelect(p.id); goLog(); }} className="min-h-[36px] rounded-full bg-[#FF3D8B] px-3 text-sm font-semibold text-white">Log a visit</button>
                  {confirmDelete === p.id ? (
                    <>
                      <button type="button" className="min-h-[36px] rounded-full bg-red-700 px-3 text-sm font-semibold text-white"
                        onClick={async () => { await remove(p.id); if (selectedId === p.id) onSelect(null); setConfirmDelete(null); setNotice('Place deleted. Its field records stay in the log with the place name they were saved under.'); }}>Confirm delete</button>
                      <button type="button" className="min-h-[36px] rounded-full border px-3 text-sm" onClick={() => setConfirmDelete(null)}>Keep</button>
                    </>
                  ) : (
                    <button type="button" aria-label={`Delete ${p.data.name || p.title}`} onClick={() => setConfirmDelete(p.id)} className="min-h-[36px] rounded-full border border-[#cfc9b8] bg-white px-3 text-sm text-[#66737A]"><Trash2 className="h-4 w-4" /></button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

/* ---------------- Field Log room ---------------- */
function LogRoom({ places, visits, selected, onSelect, create, remove, setNotice, setError, goPlaces }: {
  places: LensItem<PlaceData>[]; visits: LensItem<VisitData>[]; selected: LensItem<PlaceData> | null;
  onSelect: (id: string) => void;
  create: (i: { title?: string; data?: Partial<VisitData> }) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
  setNotice: (s: string | null) => void; setError: (s: string | null) => void; goPlaces: () => void;
}) {
  const [placeId, setPlaceId] = useState(selected?.id || '');
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [kit, setKit] = useState<KitId>('air-water');
  const [notes, setNotes] = useState('');
  const [readingLabel, setReadingLabel] = useState(''); const [readingValue, setReadingValue] = useState(''); const [readingUnit, setReadingUnit] = useState('');
  const [busy, setBusy] = useState(false);
  const draft = notes.trim() !== '' || readingLabel.trim() !== '';
  useEffect(() => { if (selected && !placeId) setPlaceId(selected.id); }, [selected, placeId]);

  const save = async () => {
    setError(null); setNotice(null);
    const place = places.find((p) => p.id === placeId);
    if (!place) { setError('Pick the place this visit belongs to — create one first if you have none.'); return; }
    if (!notes.trim()) { setError('Write what you saw. An empty record ties no tape.'); return; }
    setBusy(true);
    try {
      await create({
        title: `${place.data.name || place.title} — ${date}`,
        data: { kind: 'field-visit', placeId: place.id, placeName: place.data.name || place.title, date, kit, notes: notes.trim(), readingLabel: readingLabel.trim() || undefined, readingValue: readingValue.trim() || undefined, readingUnit: readingUnit.trim() || undefined },
      });
      onSelect(place.id);
      setNotes(''); setReadingLabel(''); setReadingValue(''); setReadingUnit('');
      setNotice(`Server confirmed your field record at ${place.data.name || place.title} — tape tied.`);
    } catch {
      setError('The server did not confirm that record, so the tape stays untied and your draft is kept below. Check your connection and save again.');
    }
    setBusy(false);
  };

  return (
    <div className="grid gap-4 p-3 lg:grid-cols-[380px_1fr]">
      <section aria-label="Add a field record" className="h-fit rounded-2xl border border-[#d8d2c4] bg-[#FAFAF7] p-4">
        <h2 className="text-xl font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif" }}>Add field record</h2>
        {places.length === 0 ? (
          <div className="mt-2 text-sm text-[#66737A]">
            <p>No places yet, so there is nowhere honest to file a visit.</p>
            <button type="button" onClick={goPlaces} className="mt-3 min-h-[44px] rounded-full bg-[#FF3D8B] px-5 font-semibold text-white">Mark a place first</button>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <div><label className={labelCls} htmlFor="visit-place">Place</label>
              <select id="visit-place" aria-label="Place" className={`${inputCls} min-h-11`} value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
                <option value="">Choose a place…</option>
                {places.map((p) => <option key={p.id} value={p.id}>{p.data.name || p.title}</option>)}
              </select></div>
            <div className="grid grid-cols-2 gap-2">
              <div><label className={labelCls} htmlFor="visit-date">Visit date</label>
                <input id="visit-date" type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></div>
              <div><label className={labelCls} htmlFor="visit-kit">Kit</label>
                <select id="visit-kit" aria-label="Kit" className={`${inputCls} min-h-11`} value={kit} onChange={(e) => setKit(e.target.value as KitId)}>
                  {KITS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select></div>
            </div>
            <div><label className={labelCls} htmlFor="visit-notes">What you saw</label>
              <textarea id="visit-notes" className={inputCls} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Water clear, level steady. Flagging replaced on the north stake…" /></div>
            <div className="grid gap-2 sm:grid-cols-3">
              <div><label className={labelCls} htmlFor="reading-label">Reading (optional)</label>
                <input id="reading-label" className={inputCls} value={readingLabel} onChange={(e) => setReadingLabel(e.target.value)} placeholder="Stream level" /></div>
              <div><label className={labelCls} htmlFor="reading-value">Value you measured</label>
                <input id="reading-value" className={`${inputCls} font-mono`} value={readingValue} onChange={(e) => setReadingValue(e.target.value)} placeholder="Value" /></div>
              <div><label className={labelCls} htmlFor="reading-unit">Unit</label>
                <input id="reading-unit" className={inputCls} value={readingUnit} onChange={(e) => setReadingUnit(e.target.value)} placeholder="m" /></div>
            </div>
            {draft && <p className="rounded-lg bg-[#fdf3e3] px-3 py-2"><Knot tied={false} label="Untied strip — draft on this device only, not saved yet" /></p>}
            <button type="button" onClick={save} disabled={busy} className="min-h-[44px] w-full rounded-full bg-[#FF3D8B] font-semibold text-white hover:bg-[#e02e7a] disabled:opacity-50">
              {busy ? 'Saving — waiting for the server…' : 'Save field record'}
            </button>
            <p className="text-xs text-[#66737A]">The pink tape knots only when the server confirms the save. If it cannot, your draft stays here, untied and labelled.</p>
          </div>
        )}
      </section>
      <section aria-label="Field log entries">
        <h2 className="text-xl font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif" }}>Field log ({visits.length})</h2>
        {visits.length === 0 && <p className="mt-2 rounded-xl border border-dashed border-[#cfc9b8] bg-[#FAFAF7] p-4 text-sm text-[#66737A]">No field records yet. Saved visits appear here with their server confirmation time — nothing is pre-filled.</p>}
        {visits.map((v) => <VisitRow key={v.id} v={v} onDelete={async () => { await remove(v.id); setNotice('Field record deleted.'); }} />)}
      </section>
    </div>
  );
}

/* ---------------- Kits room: real domain tools, user-entered inputs ---------------- */
interface ToolField { key: string; label: string; placeholder?: string; numeric?: boolean }
interface Tool {
  id: string; kit: KitId; title: string; blurb: string;
  domain: string; action: string; fields: ToolField[];
  needsPlaceCoords?: boolean; buildInput?: (vals: Record<string, string>, place: LensItem<PlaceData> | null) => Record<string, unknown>;
}
const TOOLS: Tool[] = [
  { id: 'air', kit: 'air-water', title: 'Air quality at your chosen place', blurb: 'Modelled CAMS air quality (Open-Meteo) for the coordinates you entered — labelled modelled, not an EPA monitor, with its reading time.',
    domain: 'environment', action: 'airnow-current', fields: [], needsPlaceCoords: true,
    buildInput: (_v, p) => ({ latitude: p!.data.lat, longitude: p!.data.lon }) },
  { id: 'gauge', kit: 'air-water', title: 'USGS stream gauge', blurb: 'Live discharge / gauge height for a USGS gauge ID you type (find IDs at waterdata.usgs.gov). Reading time comes from USGS.',
    domain: 'environment', action: 'usgs-water-realtime', fields: [{ key: 'siteCode', label: 'USGS gauge ID', placeholder: '8–15 digits' }] },
  { id: 'rock', kit: 'rocks', title: 'Rock classification', blurb: 'Classifies from the hardness, texture and luster you observed. A field hint, not a lab ID.',
    domain: 'geology', action: 'rockClassify', fields: [
      { key: 'name', label: 'Specimen name' }, { key: 'mohsHardness', label: 'Mohs hardness you tested (1–10)', numeric: true },
      { key: 'texture', label: 'Texture (crystalline / foliated / clastic…)' }, { key: 'luster', label: 'Luster' }, { key: 'color', label: 'Colour' }] },
  { id: 'seismic', kit: 'rocks', title: 'Seismic screening at your chosen place', blurb: 'Coarse screening index from a fixed soil table — hazard information for learning, never design or retrofit advice. Sourced design values live in the Geology lens (USGS).',
    domain: 'geology', action: 'seismicRisk', fields: [{ key: 'soilType', label: 'Soil type (rock / stiff-soil / soft-soil / sand / clay)' }], needsPlaceCoords: true,
    buildInput: (v, p) => ({ latitude: p!.data.lat, longitude: p!.data.lon, soilType: v.soilType }) },
  { id: 'wave', kit: 'sea', title: 'Wave analysis', blurb: 'Energy and period class from wave height and period you measured or read off a buoy. Not a navigation verdict.',
    domain: 'ocean', action: 'waveAnalysis', fields: [
      { key: 'waveHeightMeters', label: 'Wave height (m)', numeric: true }, { key: 'wavePeriodSeconds', label: 'Wave period (s)', numeric: true }] },
  { id: 'tide', kit: 'sea', title: 'Tide prediction (NOAA station)', blurb: 'Real NOAA CO-OPS harmonic predictions for a station ID you type (tidesandcurrents.noaa.gov).',
    domain: 'ocean', action: 'tidalPrediction', fields: [{ key: 'stationId', label: 'NOAA station ID' }] },
  { id: 'heat', kit: 'desert', title: 'Heat stress index', blurb: 'From temperature, humidity and wind you measured — nothing is assumed for you.',
    domain: 'desert', action: 'heatStressIndex', fields: [
      { key: 'temperatureCelsius', label: 'Temperature (°C, measured)', numeric: true },
      { key: 'humidityPercent', label: 'Humidity (%, measured)', numeric: true },
      { key: 'windSpeedKmh', label: 'Wind (km/h, measured)', numeric: true }] },
  { id: 'water-budget', kit: 'desert', title: 'Desert water budget', blurb: 'Arithmetic on rainfall, evaporation and area you enter; the loss basis is shown with the result.',
    domain: 'desert', action: 'waterBudget', fields: [
      { key: 'annualRainfallMm', label: 'Annual rainfall (mm)', numeric: true },
      { key: 'evaporationMm', label: 'Evaporation (mm)', numeric: true },
      { key: 'areaHectares', label: 'Area (hectares)', numeric: true }] },
  { id: 'timber', kit: 'woods', title: 'Timber volume estimate', blurb: 'Board-foot curve over species, acres, age and tree count you enter; formula shown with the result.',
    domain: 'forestry', action: 'timberVolume', fields: [
      { key: 'species', label: 'Species' }, { key: 'acres', label: 'Acres', numeric: true },
      { key: 'avgAgeYears', label: 'Average age (years)', numeric: true }, { key: 'treeCount', label: 'Tree count', numeric: true }] },
  { id: 'carbon-seq', kit: 'woods', title: 'Carbon sequestration estimate', blurb: 'Rough estimate from fixed per-acre rates — a planning figure, not a credit and not verification. Credits are only ever logged bought/retired in Forestry.',
    domain: 'forestry', action: 'carbonSequestration', fields: [
      { key: 'species', label: 'Species' }, { key: 'acres', label: 'Acres', numeric: true },
      { key: 'standAge', label: 'Stand age (years)', numeric: true }, { key: 'treesPerAcre', label: 'Trees per acre', numeric: true }] },
];

function ResultView({ result }: { result: Record<string, unknown> }) {
  const rows = Object.entries(result).filter(([k, v]) => v != null && typeof v !== 'object' && k !== 'ok');
  const nested = Object.entries(result).filter(([, v]) => v != null && typeof v === 'object');
  return (
    <div className="mt-3 rounded-lg border border-[#d8d2c4] bg-white p-3 text-sm" data-testid="tool-result">
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 border-b border-[#f0ece0] py-0.5">
            <dt className="text-[#66737A]">{k}</dt><dd className="text-right font-mono text-[13px]">{String(v)}</dd>
          </div>
        ))}
      </dl>
      {nested.map(([k, v]) => (
        <details key={k} className="mt-2">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-[#66737A]">{k}</summary>
          <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded bg-[#F2F1EC] p-2 font-mono text-[11px]">{JSON.stringify(v, null, 2)}</pre>
        </details>
      ))}
    </div>
  );
}

function ToolCard({ tool, selected }: { tool: Tool; selected: LensItem<PlaceData> | null }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ranAt, setRanAt] = useState<string | null>(null);
  const missingCoords = tool.needsPlaceCoords && (!selected || selected.data.lat == null || selected.data.lon == null);

  const run = async () => {
    setErr(null); setResult(null);
    for (const f of tool.fields) {
      if (!vals[f.key]?.trim()) { setErr(`Enter ${f.label.toLowerCase()} — this tool assumes nothing for you.`); return; }
      if (f.numeric && !Number.isFinite(Number(vals[f.key]))) { setErr(`${f.label} must be a number.`); return; }
    }
    const input = tool.buildInput ? tool.buildInput(vals, selected)
      : Object.fromEntries(tool.fields.map((f) => [f.key, f.numeric ? Number(vals[f.key]) : vals[f.key].trim()]));
    setBusy(true);
    try {
      const r = await lensRun(tool.domain, tool.action, input);
      if (r.data?.ok && r.data.result) { setResult(r.data.result as Record<string, unknown>); setRanAt(new Date().toLocaleString()); }
      else setErr(plainError(r.data?.error || r.data?.message) === 'source not connected / unreachable' ? 'The tool returned no result — no value was invented to fill the gap.' : plainError(r.data?.error || r.data?.message));
    } catch { setErr('Could not reach the server — no result, and none invented.'); }
    setBusy(false);
  };

  return (
    <article className="rounded-2xl border border-[#d8d2c4] bg-[#FAFAF7] p-4">
      <h2 className="font-semibold">{tool.title}</h2>
      <p className="mt-0.5 text-sm text-[#66737A]">{tool.blurb}</p>
      {missingCoords ? (
        <p className="mt-3 rounded-lg bg-[#fdf3e3] px-3 py-2 text-sm">No reading yet — choose a place with coordinates you entered (Places room). This tool will not default to somewhere else.</p>
      ) : (
        <>
          {tool.needsPlaceCoords && selected && <p className="mt-2 font-mono text-xs text-[#66737A]">For {selected.data.name || selected.title} · {fmtCoord(selected.data.lat, selected.data.lon)} (your entered coordinates)</p>}
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {tool.fields.map((f) => (
              <div key={f.key}>
                <label className={labelCls} htmlFor={`${tool.id}-${f.key}`}>{f.label}</label>
                <input id={`${tool.id}-${f.key}`} className={`${inputCls} ${f.numeric ? 'font-mono' : ''}`} inputMode={f.numeric ? 'decimal' : undefined}
                  value={vals[f.key] || ''} placeholder={f.placeholder || f.label}
                  onChange={(e) => setVals((m) => ({ ...m, [f.key]: e.target.value }))} />
              </div>
            ))}
          </div>
          <button type="button" onClick={run} disabled={busy} className="mt-3 min-h-[44px] rounded-full bg-[#FF3D8B] px-5 font-semibold text-white hover:bg-[#e02e7a] disabled:opacity-50">
            {busy ? 'Running…' : `Run ${tool.title.split('(')[0].trim().toLowerCase()}`}
          </button>
        </>
      )}
      {err && <p role="alert" className="mt-2 rounded-lg border border-[#d98a8a] bg-[#fbeeee] px-3 py-2 text-sm">{err}</p>}
      {result && <><p className="mt-2 text-xs text-[#66737A]">Source: {tool.domain} tool · ran {ranAt}. Values below are exactly what it returned.</p><ResultView result={result} /></>}
    </article>
  );
}

function KitsRoom({ kit, setKit, selected }: { kit: KitId; setKit: (k: KitId) => void; selected: LensItem<PlaceData> | null }) {
  const active = KITS.find((k) => k.id === kit)!;
  return (
    <div className="p-3">
      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Kits">
        {KITS.map((k) => (
          <button key={k.id} type="button" role="tab" aria-selected={kit === k.id} onClick={() => setKit(k.id)}
            className={`flex min-h-[40px] items-center gap-1.5 rounded-full border px-4 text-sm font-medium ${kit === k.id ? 'border-[#2E3A40] bg-[#2E3A40] text-white' : 'border-[#cfc9b8] bg-[#FAFAF7]'}`}>
            <span className="h-2.5 w-5 rounded-sm" style={{ background: k.band }} /> <k.icon className="h-4 w-4" /> {k.label}
          </button>
        ))}
        {active.lens && <Link href={active.lens} className="ml-auto inline-flex min-h-[40px] items-center gap-1 rounded-full border border-[#cfc9b8] bg-white px-4 text-sm hover:underline">Deep tools in the {active.lensLabel} <ExternalLink className="h-3.5 w-3.5" /></Link>}
      </div>
      <p className="mt-2 text-sm text-[#66737A]">
        {selected ? <>Tools run for your chosen place, <strong className="text-[#2E3A40]">{selected.data.name || selected.title}</strong>, where a place is needed — the same place across every kit.</> : 'No place chosen yet. Place-based tools will say so instead of guessing; hand-entered calculators still run on your numbers.'}
      </p>
      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        {TOOLS.filter((t) => t.kit === kit).map((t) => <ToolCard key={t.id} tool={t} selected={selected} />)}
      </div>
    </div>
  );
}

/* ---------------- Monitoring room: real readings or honest empty ---------------- */
interface Reading { title: string; body: React.ReactNode; source: string; at?: string | null }
function MonitoringRoom({ selected, visits, goPlaces }: { selected: LensItem<PlaceData> | null; visits: LensItem<VisitData>[]; goPlaces: () => void }) {
  const [readings, setReadings] = useState<Reading[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [radiusKm, setRadiusKm] = useState('500');
  const myReadings = visits.filter((v) => v.data?.readingLabel && (!selected || v.data.placeId === selected.id));

  const load = async () => {
    setBusy(true);
    const out: Reading[] = [];
    if (selected && selected.data.lat != null && selected.data.lon != null) {
      const air = await lensRun('environment', 'airnow-current', { latitude: selected.data.lat, longitude: selected.data.lon }).catch(() => null);
      if (air?.data?.ok && air.data.result) {
        const r = air.data.result as Record<string, unknown>;
        const obs = (r.observations as Record<string, unknown>[] | undefined)?.[0];
        out.push({
          title: 'Air quality (modelled CAMS, not an EPA monitor)',
          body: obs ? <>US AQI <strong className="font-mono">{String(obs.aqi ?? '—')}</strong> · {String(obs.category ?? '')} at {String(r.reportingArea ?? '')}</> : 'Source returned no observation.',
          source: String(r.sourceNote || r.source || 'Open-Meteo Air Quality (CAMS model)'),
          at: (r.observedAt as string) || (obs?.observedAt as string) || null,
        });
      } else {
        out.push({ title: 'Air quality', body: <>No reading yet — {plainError(air?.data?.error)}. No value is shown instead.</>, source: 'Open-Meteo Air Quality (CAMS model)' });
      }
      const radius = Number(radiusKm);
      const quakes = await lensRun('geology', 'recent-earthquakes', {
        latitude: selected.data.lat, longitude: selected.data.lon,
        radiusKm: Number.isFinite(radius) && radius > 0 ? radius : 500, sinceHours: 24 * 7, limit: 10, minMagnitude: 2.5,
      }).catch(() => null);
      if (quakes?.data?.ok && quakes.data.result) {
        const events = ((quakes.data.result as Record<string, unknown>).events as Record<string, unknown>[] | undefined) || [];
        out.push({
          title: `Earthquakes M2.5+ within ${radiusKm} km, last 7 days`,
          body: events.length === 0 ? 'USGS returned none in that circle and window — that is the reading.' : (
            <ul className="space-y-1">{events.slice(0, 6).map((e, i) => (
              <li key={String(e.id || i)} className="font-mono text-[13px]">M{String(e.magnitude ?? '?')} · {String(e.place ?? '')} · {e.time ? new Date(String(e.time)).toLocaleString() : ''}</li>
            ))}</ul>),
          source: 'USGS Earthquake Catalog (FDSN)', at: new Date().toISOString(),
        });
      } else {
        out.push({ title: 'Earthquakes', body: <>No reading yet — {plainError(quakes?.data?.error)}. No events are invented.</>, source: 'USGS Earthquake Catalog (FDSN)' });
      }
    }
    const carbon = await lensRun('environment', 'emissions-log', {}).catch(() => null);
    if (carbon?.data?.ok && carbon.data.result) {
      const r = carbon.data.result as { count: number; totalTonnes: number; source: string };
      out.push({
        title: 'Carbon (GHG desk store)',
        body: r.count === 0
          ? 'No GHG activity logged yet — this reads the same store as the GHG desk, so empty here means empty there too, never a contradiction.'
          : <><strong className="font-mono">{r.totalTonnes} t CO₂e</strong> across {r.count} logged activit{r.count === 1 ? 'y' : 'ies'}.</>,
        source: r.source, at: new Date().toISOString(),
      });
    } else {
      out.push({ title: 'Carbon (GHG desk store)', body: 'No reading yet — emissions log unreachable. No total is shown instead.', source: 'GHG activities store' });
    }
    setReadings(out);
    setBusy(false);
  };

  return (
    <div className="p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold" style={{ fontFamily: "'Sofia Sans Condensed', sans-serif" }}>Monitoring</h2>
        <span className="text-sm text-[#66737A]">{selected ? <>for <strong className="text-[#2E3A40]">{selected.data.name || selected.title}</strong> · <span className="font-mono text-xs">{fmtCoord(selected.data.lat, selected.data.lon)}</span></> : 'No place chosen — place readings need one; carbon still loads.'}</span>
        <label className="ml-auto flex items-center gap-1.5 text-sm">Quake radius km
          <input aria-label="Earthquake search radius in kilometres" className="w-20 rounded-lg border border-[#cfc9b8] bg-white px-2 py-1.5 font-mono text-sm" inputMode="numeric" value={radiusKm} onChange={(e) => setRadiusKm(e.target.value)} />
        </label>
        <button type="button" onClick={load} disabled={busy} className="min-h-[44px] rounded-full bg-[#FF3D8B] px-5 font-semibold text-white hover:bg-[#e02e7a] disabled:opacity-50">
          {busy ? 'Loading readings…' : 'Load readings'}
        </button>
        {!selected && <button type="button" onClick={goPlaces} className="min-h-[44px] rounded-full border border-[#cfc9b8] bg-white px-4 text-sm">Choose a place</button>}
      </div>
      {readings === null && !busy && (
        <p className="mt-3 rounded-xl border border-dashed border-[#cfc9b8] bg-[#FAFAF7] p-4 text-sm text-[#66737A]">
          No reading yet. Press <strong>Load readings</strong> and each card will name its source and time — or say plainly that the source returned nothing. No sensor values are pre-filled.
        </p>
      )}
      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(readings || []).map((r) => (
          <article key={r.title} className="rounded-2xl border border-[#d8d2c4] bg-[#FAFAF7] p-4">
            <h2 className="font-semibold">{r.title}</h2>
            <div className="mt-1 text-sm">{r.body}</div>
            <p className="mt-2 border-t border-[#e3ded0] pt-2 text-xs text-[#66737A]">Source: {r.source}{r.at ? <> · as of <span className="font-mono">{new Date(r.at).toLocaleString()}</span></> : ' · no reading time returned'}</p>
          </article>
        ))}
        <article className="rounded-2xl border border-[#d8d2c4] bg-[#FAFAF7] p-4">
          <h2 className="font-semibold">Your field readings</h2>
          {myReadings.length === 0
            ? <p className="mt-1 text-sm text-[#66737A]">None logged{selected ? ' at this place' : ''} yet. Readings you type into a field record appear here with their visit date — Concord has no sensors of its own here.</p>
            : <ul className="mt-1 space-y-1.5 text-sm">{myReadings.slice(0, 8).map((v) => (
                <li key={v.id}><span className="font-mono text-xs text-[#66737A]">{v.data.date}</span> {v.data.placeName} — {v.data.readingLabel}: <span className="font-mono">{v.data.readingValue} {v.data.readingUnit || ''}</span></li>
              ))}</ul>}
          <p className="mt-2 border-t border-[#e3ded0] pt-2 text-xs text-[#66737A]">Source: you, via the Field Log · server-confirmed records only.</p>
        </article>
      </div>
    </div>
  );
}
