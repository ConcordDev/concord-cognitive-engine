'use client';

/**
 * Agriculture — Field Rows.
 * Aerial schematic hero from the operator's own field records: crop-row
 * stripes, selected field outlined in tractor orange, and a pass line
 * only where a planting or harvest pass is actually logged. Domain
 * records (fields/passes/prescriptions/equipment/bins…) come from the
 * fieldrows-board aggregate; generic artifact records (crops, livestock,
 * water, harvest lots, certifications, legacy field/equipment records)
 * are a separate basis loaded per room and never summed into board
 * counts. Weather/spray/greenness are Open-Meteo modelled values with
 * source and date — never satellite imagery, sensors, or live telemetry.
 * Money is record-only: costs and price scenarios, no sale or payout.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Beef, Bug, CalendarPlus, CloudSun, Download, Droplets,
  FlaskConical, Layers, Map as MapIcon, Plus, Search, ShieldCheck, Sprout,
  Tractor, Trash2, Upload, Wheat, Wind, Wrench,
} from 'lucide-react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { useLensData, type LensItem } from '@/lib/hooks/use-lens-data';
import type { AgricultureArtifact } from './ag-types';
import { AgricultureTools } from './AgricultureTools';
import './fieldrows.css';

export const ROOMS = [
  ['fields', 'Fields'], ['crops', 'Crops'], ['livestock', 'Livestock'],
  ['equipment', 'Equipment'], ['water', 'Water'], ['harvest', 'Harvest'],
  ['certifications', 'Certifications'], ['map', 'Map'],
  ['tools', 'Planner'],
] as const;
export type Room = (typeof ROOMS)[number][0];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = Record<string, any>;
interface Board {
  generatedAt: string; basis: string;
  fields: Rec[]; zones: Rec[]; scouts: Rec[]; equipment: Rec[];
  prescriptions: Rec[]; plantingPasses: Rec[]; harvestPasses: Rec[];
  passLines: Rec[]; nitrogenPlans: Rec[]; imagery: Rec[]; tankMixes: Rec[];
  workOrders: Rec[]; bins: Rec[]; greennessLayers: Rec[];
  telemetrySyncs: Rec[]; costEntries: Rec[]; trialEntries: Rec[];
  soilGrids: Rec[]; yieldMaps: Rec[]; counts: Rec;
}

const ORANGE = '#e8590c';
const inputCls = 'min-h-11 w-full min-w-0 rounded-lg border border-[color:var(--fr-line-2)] bg-[color:var(--fr-card)] px-3 py-2 text-sm text-[color:var(--fr-ink)] placeholder:text-[color:var(--fr-faint)] focus:border-[color:var(--fr-green)] focus:outline-none';
const btnCls = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[color:var(--fr-line-2)] bg-[color:var(--fr-card)] px-3 py-2 text-sm font-medium text-[color:var(--fr-ink-2)] hover:bg-[color:var(--fr-well)] disabled:opacity-50';
const cardCls = 'min-w-0 rounded-2xl border border-[color:var(--fr-line)] bg-[color:var(--fr-card)] p-4 shadow-[0_1px_2px_rgba(41,37,36,0.06)]';

function validDayStr(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const raw = v.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, mo, da] = raw.split('-').map(Number);
  const d = new Date(y, mo - 1, da);
  return d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === da ? raw : null;
}
function fmtDate(v: unknown): string {
  if (!v) return '—';
  const raw = String(v).trim();
  // An impossible calendar date (Feb 30) is never presented as a
  // day, in date-only or datetime form.
  const dayPrefix = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T|$)/);
  if (dayPrefix && !validDayStr(dayPrefix[1])) return 'unreadable date';
  // Date-only (and UTC-midnight) values are a calendar day: build
  // a local date, never the UTC-midnight instant (previous day
  // west of UTC). Other datetimes keep their instant.
  const utcMidnight = raw.match(/^(\d{4}-\d{2}-\d{2})T00:00:00(\.000)?Z$/);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw) || utcMidnight) {
    const [y, mo, da] = (utcMidnight ? utcMidnight[1] : raw).split('-').map(Number);
    const d = new Date(y, mo - 1, da);
    if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return 'unreadable date';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? 'unreadable date' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
// Spray hours arrive as field-local naive wall times (Open-Meteo
// timezone=auto): render the wall time as written, never converted
// through the browser timezone, which shifts the displayed window
// for a field outside the browser zone. The zone is named beside it.
function fmtFieldLocal(v: unknown, withWeekday = false): string {
  const raw = String(v ?? '').trim();
  // Whole-label validation: impossible dates/times and
  // offset-suffixed labels are not rendered as field-local wall
  // time (Feb 30 must not roll over to Mar 2).
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::00)?$/);
  if (!m || !validDayStr(`${m[1]}-${m[2]}-${m[3]}`) || Number(m[4]) > 23 || Number(m[5]) > 59) return 'invalid hour label';
  const [, y, mo, da, hh, mm] = m;
  const day = new Date(Number(y), Number(mo) - 1, Number(da));
  const hour12 = Number(hh) % 12 === 0 ? 12 : Number(hh) % 12;
  const ampm = Number(hh) < 12 ? 'AM' : 'PM';
  const datePart = day.toLocaleDateString('en-US', withWeekday
    ? { weekday: 'short', month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
  return `${datePart}, ${hour12}${mm === '00' ? '' : `:${mm}`} ${ampm}`;
}
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function num(v: unknown, digits = 0): string {
  if (v == null || v === '' || typeof v === 'boolean') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '—';
}
function Lbl({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[color:var(--fr-muted)]">{label}</span>
      {children}
    </label>
  );
}
function Section({ title, sub, children, action }: { title: string; sub?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className={cardCls} aria-label={title}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[color:var(--fr-ink)]">{title}</h3>
          {sub ? <p className="mt-0.5 text-sm text-[color:var(--fr-muted)]">{sub}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-[color:var(--fr-well)] px-3 py-3 text-sm text-[color:var(--fr-muted)]">{children}</p>;
}
function ArmDelete({ label, consequence, onConfirm }: { label: string; consequence: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button type="button" aria-label={label} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-[color:var(--fr-red-ink)] hover:bg-[color:var(--fr-red-wash)]" onClick={() => setArmed(true)}>
        <Trash2 className="h-4 w-4" aria-hidden /> Delete
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm">
      <span className="text-[color:var(--fr-red-ink)]">{consequence}</span>
      <button type="button" aria-label={`Confirm ${label}`} className="min-h-11 rounded-lg bg-red-700 px-3 py-2 font-medium text-white" onClick={onConfirm}>Confirm delete</button>
      <button type="button" className={btnCls} onClick={() => setArmed(false)}>Keep</button>
    </span>
  );
}

const CROP_COLORS: Record<string, string> = {
  corn: '#3f7a2e', soybeans: '#5da244', soybean: '#5da244', wheat: '#c9a44c',
  alfalfa: '#2e6b46', canola: '#d9c84a', cover: '#7a9a52', fallow: '#a08b6d',
};
function fieldColor(f: Rec): string {
  const crop = String(f.currentCrop || '').toLowerCase();
  for (const k of Object.keys(CROP_COLORS)) if (crop.includes(k)) return CROP_COLORS[k];
  let h = 0; const s = String(f.name || f.id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return `hsl(${70 + (h % 60)} 38% ${30 + (h % 18)}%)`;
}

/** Schematic aerial: rectangles sized by recorded acreage share, row
 * stripes, selected outline, one dashed line per logged pass. */
function SchematicMap({ board, selectedId, onSelect, layers }: {
  board: Board; selectedId: string | null; onSelect: (id: string) => void;
  layers: { passes: boolean; zones: boolean; scouts: boolean };
}) {
  const fields = board.fields;
  const W = 880, H = 560;
  const rects = useMemo(() => {
    if (!fields.length) return [];
    const cols = Math.max(1, Math.round(Math.sqrt(fields.length * (W / H))));
    const rows = Math.ceil(fields.length / cols);
    const total = fields.reduce((s, f) => s + (Number(f.acreage) || 0), 0) || fields.length;
    return fields.map((f, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const cw = W / cols, ch = H / rows;
      const share = Math.sqrt(Math.max(0.12, (Number(f.acreage) || total / fields.length) / (total / fields.length)));
      const w = Math.min(cw - 10, Math.max(cw * 0.45, (cw - 10) * Math.min(1, share)));
      const h = Math.min(ch - 10, Math.max(ch * 0.45, (ch - 10) * Math.min(1, share)));
      return { f, x: col * cw + (cw - w) / 2, y: row * ch + (ch - h) / 2, w, h, pivot: /pivot/i.test(String(f.name)) };
    });
  }, [fields]);
  const byId = new Map(rects.map((r) => [r.f.id, r]));
  return (
    <div className="relative min-w-0 overflow-hidden rounded-2xl border border-[color:var(--fr-line-2)] bg-[#8a7a5c]">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img"
        aria-label={fields.length ? `Schematic map of ${fields.length} recorded fields` : 'Schematic field map, no fields recorded yet'}>
        <defs>
          <pattern id="fr-rows" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(24)">
            <rect width="7" height="7" fill="transparent" />
            <rect width="3" height="7" fill="rgba(0,0,0,0.16)" />
          </pattern>
          <pattern id="fr-soil" width="26" height="26" patternUnits="userSpaceOnUse">
            <rect width="26" height="26" fill="#96835f" />
            <rect y="13" width="26" height="13" fill="#8a7a5c" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="url(#fr-soil)" />
        {rects.map(({ f, x, y, w, h, pivot }) => {
          const selected = f.id === selectedId;
          const zones = layers.zones ? board.zones.filter((z) => z.fieldId === f.id) : [];
          return (
            <g key={f.id} onClick={() => onSelect(f.id)} className="cursor-pointer">
              {pivot ? (
                <>
                  <circle cx={x + w / 2} cy={y + h / 2} r={Math.min(w, h) / 2} fill={fieldColor(f)} />
                  <circle cx={x + w / 2} cy={y + h / 2} r={Math.min(w, h) / 2} fill="url(#fr-rows)" />
                  <circle cx={x + w / 2} cy={y + h / 2} r={Math.min(w, h) / 2} fill="none"
                    stroke={selected ? ORANGE : 'rgba(255,255,255,0.55)'} strokeWidth={selected ? 5 : 2} />
                </>
              ) : (
                <>
                  <rect x={x} y={y} width={w} height={h} rx={4} fill={fieldColor(f)} />
                  <rect x={x} y={y} width={w} height={h} rx={4} fill="url(#fr-rows)" />
                  {zones.map((z, zi) => (
                    <g key={z.id}>
                      <rect x={x} y={y + (h / Math.max(1, zones.length)) * zi} width={w}
                        height={h / Math.max(1, zones.length)} fill={zi % 2 ? 'rgba(59,130,246,0.30)' : 'rgba(250,204,21,0.24)'} />
                      <text x={x + 16} y={y + (h / Math.max(1, zones.length)) * zi + 26} fontSize="13" fontWeight="600" fill="#fff"
                        style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,0.45)', strokeWidth: 3 }}>{z.name}</text>
                    </g>
                  ))}
                  <rect x={x} y={y} width={w} height={h} rx={4} fill="none"
                    stroke={selected ? ORANGE : 'rgba(255,255,255,0.55)'} strokeWidth={selected ? 5 : 2} />
                </>
              )}
              <rect x={x + w / 2 - Math.min(w / 2 - 8, Math.max(70, String(f.name).length * 5.2))} y={y + h / 2 - 26}
                width={Math.min(w - 16, Math.max(140, String(f.name).length * 10.4))} height={52} rx={10} fill="rgba(20,40,24,0.55)" />
              <text x={x + w / 2} y={y + h / 2 - 2} textAnchor="middle" fontSize="17" fontWeight="600" fill="#fff"
                style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,0.45)', strokeWidth: 4 }}>{f.name}</text>
              <text x={x + w / 2} y={y + h / 2 + 20} textAnchor="middle" fontSize="13" fill="#fff"
                style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,0.45)', strokeWidth: 4 }}>
                {[f.currentCrop, `${num(f.acreage, Number(f.acreage) % 1 ? 1 : 0)} ac`].filter(Boolean).join(' · ')}
              </text>
            </g>
          );
        })}
        {layers.passes && board.passLines.map((p, i) => {
          const r = byId.get(p.fieldId);
          if (!r) return null;
          const off = (i % 6) * 38;
          return (
            <g key={p.id}>
              <line x1={r.x + 14} y1={r.y + r.h - 16 - off} x2={r.x + r.w - 14} y2={r.y + 16 + off}
                stroke="#fff" strokeWidth="3" strokeDasharray="9 7" strokeLinecap="round" />
              <circle cx={r.x + r.w - 14} cy={r.y + 16 + off} r="6" fill={ORANGE} stroke="#fff" strokeWidth="2" />
            </g>
          );
        })}
        {layers.scouts && board.scouts.map((pin, i) => {
          const r = byId.get(pin.fieldId);
          if (!r) return null;
          const cx = r.x + 44 + ((i * 53) % Math.max(40, r.w - 88));
          const cy = r.y + 44 + ((i * 37) % Math.max(40, r.h - 88));
          return (
            <g key={pin.id}>
              <circle cx={cx} cy={cy} r="9" fill={pin.severity === 'high' ? '#b91c1c' : pin.severity === 'medium' ? '#d97706' : '#57534e'} stroke="#fff" strokeWidth="2" />
              <text x={cx} y={cy + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff">!</text>
            </g>
          );
        })}
        {!fields.length && (
          <text x={W / 2} y={H / 2} textAnchor="middle" fontSize="22" fontWeight="600" fill="#fff"
            style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,0.4)', strokeWidth: 5 }}>
            No fields yet — add your first field record below
          </text>
        )}
      </svg>
      <div className="absolute bottom-3 left-3 max-w-[min(92%,430px)] rounded-xl bg-[color:var(--fr-card)]/95 px-3 py-2 text-sm text-[color:var(--fr-ink-2)] shadow">
        <p className="font-medium">A pass line appears only when a planting or harvest pass is logged.</p>
        <p className="mt-0.5 text-xs text-[color:var(--fr-muted)] sm:hidden">Schematic from your records — not satellite imagery or a surveyed boundary.</p>
        <p className="mt-0.5 hidden text-xs text-[color:var(--fr-muted)] sm:block">
          Schematic field map drawn from your field records (rectangle size follows recorded acreage) — not satellite
          imagery and not a surveyed boundary. Blue/yellow bands are your recorded zones, a different basis from the
          modelled greenness proxy.
        </p>
      </div>
      <div className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full bg-[color:var(--fr-card)]/95 text-sm font-bold text-[color:var(--fr-ink-2)] shadow" aria-hidden>N↑</div>
    </div>
  );
}

const ROOM_ICONS: Record<Room, typeof Layers> = {
  fields: Layers, crops: Sprout, livestock: Beef, equipment: Tractor,
  water: Droplets, harvest: Wheat, certifications: ShieldCheck, map: MapIcon,
  tools: Wrench,
};

export default function FieldRows({ room, onRoomChange }: { room: Room; onRoomChange: (r: Room) => void }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showAllFields, setShowAllFields] = useState(false);
  const [layers, setLayers] = useState({ passes: true, zones: true, scouts: true });
  const [passFormOpen, setPassFormOpen] = useState(false);
  const [weather, setWeather] = useState<Rec | null>(null);
  const [spray, setSpray] = useState<Rec | null>(null);
  const [bench, setBench] = useState<Record<string, Rec | null>>({});
  // Bench results are computed from the records as they stood; any
  // successful record mutation invalidates them, and a per-key
  // sequence guard stops a slower earlier run overwriting a newer
  // result for the same key.
  const benchSeq = useRef<Record<string, number>>({});
  const benchVersion = useRef(0);
  // Weather/spray loads carry their own sequence guards like the
  // bench: a slower earlier load landing after a newer one (or
  // after a record mutation) is discarded, never overwriting the
  // current result or wearing a fresh loaded stamp.
  const weatherSeq = useRef(0);
  const spraySeq = useRef(0);
  const invalidateBench = useCallback(() => {
    benchVersion.current += 1;
    benchSeq.current = {};
    weatherSeq.current += 1;
    spraySeq.current += 1;
    setBench({});
    // Weather/spray were loaded for the records as they stood (field
    // coordinates included): a mutation clears them like the bench.
    setWeather(null);
    setSpray(null);
  }, []);
  const fileRef = useRef<HTMLInputElement>(null);

  const crops = useLensData<AgricultureArtifact>('agriculture', 'Crop', { noSeed: true });
  const animals = useLensData<AgricultureArtifact>('agriculture', 'Animal', { noSeed: true });
  const waterSystems = useLensData<AgricultureArtifact>('agriculture', 'WaterSystem', { noSeed: true });
  const harvestLots = useLensData<AgricultureArtifact>('agriculture', 'Harvest', { noSeed: true });
  const certs = useLensData<AgricultureArtifact>('agriculture', 'Certification', { noSeed: true });
  const legacyFields = useLensData<AgricultureArtifact>('agriculture', 'Field', { noSeed: true });
  const legacyEquipment = useLensData<AgricultureArtifact>('agriculture', 'FarmEquipment', { noSeed: true });

  const load = useCallback(async () => {
    const r = await lensRun({ domain: 'agriculture', action: 'fieldrows-board', input: {}, inlineError: true });
    if (r.data?.ok && r.data.result) {
      setBoard(r.data.result as Board);
      setLoadError('');
      setSelectedId((prev) => prev && (r.data.result as Board).fields.some((f) => f.id === prev)
        ? prev : ((r.data.result as Board).fields[0]?.id ?? null));
    } else {
      setLoadError('Field records could not be loaded. Nothing was changed — try again in a moment.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = useCallback(async (action: string, input: Rec, success: string): Promise<Rec | null> => {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await lensRun({ domain: 'agriculture', action, input, inlineError: true });
      if (!r.data?.ok) {
        setError(cleanError(r.data?.error || r.data?.message || 'That record was refused. Check the values and try again.'));
        return null;
      }
      setNotice(success);
      // The records the bench read have changed (acreage/crop edited,
      // costs/harvest passes added, lab averages re-imported, …):
      // old yield/profit/water/soil results must not render as
      // current against the reloaded board.
      invalidateBench();
      await load();
      return (r.data.result || {}) as Rec;
    } catch {
      setError('That record could not be saved. Nothing was changed — try again.');
      return null;
    } finally { setBusy(false); }
  }, [load, invalidateBench]);

  const benchRun = useCallback(async (key: string, action: string, input: Rec) => {
    setError(''); setNotice('');
    const seq = (benchSeq.current[key] || 0) + 1;
    benchSeq.current[key] = seq;
    const version = benchVersion.current;
    const r = await lensRun({ domain: 'agriculture', action, input, inlineError: true });
    // A newer run for this key, or a record mutation while this run
    // was in flight, supersedes this result — discard it silently
    // rather than overwriting the current bench or error state.
    if (benchSeq.current[key] !== seq || benchVersion.current !== version) return null;
    if (!r.data?.ok) {
      setBench((b) => ({ ...b, [key]: null }));
      setError(cleanError(r.data?.message || r.data?.error || 'That estimate could not be computed from the inputs given.'));
      return null;
    }
    const stamped = { ...(r.data.result as Rec),
      ...(input.fieldId ? { fieldId: input.fieldId } : {}),
      ...(input.gridId ? { gridId: input.gridId } : {}) };
    setBench((b) => ({ ...b, [key]: stamped }));
    return stamped;
  }, []);

  const selected = board?.fields.find((f) => f.id === selectedId) || null;
  const filteredFields = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = board?.fields || [];
    return q ? all.filter((f) => `${f.name} ${f.currentCrop || ''} ${f.soilType || ''}`.toLowerCase().includes(q)) : all;
  }, [board, search]);
  const visibleFields = showAllFields || search ? filteredFields : filteredFields.slice(0, 5);
  const hiddenCount = filteredFields.length - visibleFields.length;

  const exportJson = useCallback(async () => {
    const r = await lensRun({ domain: 'agriculture', action: 'fieldrows-export', input: {}, inlineError: true });
    if (!r.data?.ok || !r.data.result) { setError('Export could not be built. Nothing was downloaded.'); return; }
    const blob = new Blob([JSON.stringify(r.data.result, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'agriculture-fieldrows-export.json'; a.click();
    URL.revokeObjectURL(url);
    setNotice('Export downloaded — domain records only, scope and provenance are inside the file.');
  }, []);

  const importFile = useCallback(async (file: File) => {
    setError(''); setNotice('');
    let payload: Rec;
    try { payload = JSON.parse(await file.text()); } catch { setError('That file is not JSON — nothing was imported.'); return; }
    const res = await run('fieldrows-import', { payload }, 'Import finished.');
    if (res) setNotice(`Import finished: ${res.added ?? 0} added, ${res.skipped ?? 0} skipped as duplicates or unusable. ${res.note || ''}`);
  }, [run]);

  if (!board) {
    return (
      <div className="fr-root min-w-0 bg-[color:var(--fr-bg)] p-4 text-[color:var(--fr-ink)] sm:p-6">
        <RoomTabs room={room} onRoomChange={onRoomChange} />
        <p className="mt-6 text-sm text-[color:var(--fr-muted-2)]">{loadError || 'Loading your field records…'}</p>
        {loadError ? <button type="button" className={`${btnCls} mt-3`} onClick={() => void load()}>Try again</button> : null}
      </div>
    );
  }

  const c = board.counts;
  const selZones = selected ? board.zones.filter((z) => z.fieldId === selected.id) : [];
  const selRx = selected ? board.prescriptions.filter((p) => p.fieldId === selected.id) : [];
  const selNitrogen = selected ? board.nitrogenPlans.filter((p) => p.fieldId === selected.id) : [];
  const selScouts = selected ? board.scouts.filter((p) => p.fieldId === selected.id) : [];
  const selCosts = selected ? board.costEntries.filter((e) => e.fieldId === selected.id) : [];
  const selGreenness = selected ? board.greennessLayers.filter((l) => l.fieldId === selected.id) : [];
  const selGrids = selected ? board.soilGrids.filter((g) => g.fieldId === selected.id) : [];
  const selImagery = selected ? board.imagery.filter((i) => i.fieldId === selected.id) : [];
  const headTotal = animals.items.reduce((s, a) => s + (Number(a.data.headCount) || 0), 0);
  const certAttention = certs.items.filter((x) => certState(x.data).tone !== 'ok').length;
  // Weather/spray render only for the field + coordinates they were
  // loaded for — selecting another field or editing coordinates can
  // never re-attribute them.
  const weatherForSelected = weather && selected && weather.weatherFieldId === selected.id
    && weather.weatherCoords?.lat === selected.lat && weather.weatherCoords?.lng === selected.lng ? weather : null;
  const sprayForSelected = spray && selected && spray.sprayFieldId === selected.id
    && spray.sprayCoords?.lat === selected.lat && spray.sprayCoords?.lng === selected.lng ? spray : null;
  // Render guards (server cures too): impossible/duplicate
  // forecast days and garbage values are never rendered as days;
  // a today with an impossible date carries no values; soil
  // moisture needs a real as-of hour and a numeric value.
  const wxToday = weatherForSelected && validDayStr(weatherForSelected.today?.date)
    && dateExistsInZone(validZoneName(weatherForSelected?.timeZone), weatherForSelected.today?.date)
    ? weatherForSelected.today
    : weatherForSelected ? { date: null, isFieldLocalToday: null, tempMax: null, tempMin: null, precipSum: null, et0: null } : null;
  const wxDays = (() => {
    const byDate = new Map<string, Rec[]>();
    for (const d of (weatherForSelected?.forecast7 || []) as Rec[]) {
      const date = validDayStr(d?.date);
      if (!date) continue;
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date)!.push(d);
    }
    const zone = validZoneName(weatherForSelected?.timeZone);
    return [...byDate.entries()]
      .filter(([date]) => dateExistsInZone(zone, date))
      .filter(([, rows]) => new Set(rows.map((r) => JSON.stringify([r.tempMax, r.tempMin, r.precip, r.et0]))).size === 1)
      .map(([, rows]) => rows[0])
      .sort((x, y) => String(x.date).localeCompare(String(y.date)))
      .slice(0, 4);
  })();
  const wxZone = validZoneName(weatherForSelected?.timeZone);
  // Skipped dates are named from the server's skippedForecastDays
  // (they no longer ride in forecast7/today) and from any forecast7
  // row that never occurs in the zone (render guard, server cures too).
  const wxSkippedDays = wxZone
    ? [...new Set([
      ...((weatherForSelected?.skippedForecastDays || []) as unknown[])
        .map((d) => validDayStr(d)).filter((day): day is string => !!day && !dateExistsInZone(wxZone, day)),
      ...((weatherForSelected?.forecast7 || []) as Rec[])
        .map((d) => validDayStr(d?.date)).filter((day): day is string => !!day && !dateExistsInZone(wxZone, day)),
    ])]
    : [];
  const sprayZone = validZoneName(sprayForSelected?.timeZone);
  const wxSoilAtRaw = weatherForSelected && fmtFieldLocal(weatherForSelected.currentSoilMoistureAt) !== 'invalid hour label'
    ? weatherForSelected.currentSoilMoistureAt : null;
  const wxSoilNonexistent = !!wxSoilAtRaw && !!wxZone && !wallLabelExists(wxZone, wxSoilAtRaw);
  // A bogus returned zone name cannot check the soil as-of hour
  // as field-local: no soil value is attributed to it (server
  // cures too). An absent zone name stays attributed.
  const wxSoilBogusZone = !!weatherForSelected && typeof weatherForSelected.timeZone === 'string'
    && !!weatherForSelected.timeZone.trim() && !wxZone;
  const wxSoilAt = wxSoilNonexistent || wxSoilBogusZone ? null : wxSoilAtRaw;
  const currentSoilMoistureChecked = wxSoilAt ? wxNum(weatherForSelected?.currentSoilMoisture) : null;
  // A next window spanning a nonexistent wall hour is never
  // presented as a real window (server cures too).
  const sprayNextWindow = (() => {
    const win = sprayForSelected?.nextWindow;
    if (!win || !sprayZone) return win || null;
    const start = String(win.start || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    const end = String(win.end || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    if (!start || !end) return null;
    let ms = Date.UTC(+start[1], +start[2] - 1, +start[3], +start[4], +start[5]);
    const endMs = Date.UTC(+end[1], +end[2] - 1, +end[3], +end[4], +end[5]);
    if (endMs < ms || endMs - ms > 168 * 3600e3) return null;
    for (; ms <= endMs; ms += 3600e3) {
      const label = new Date(ms).toISOString().slice(0, 16);
      if (!wallLabelExists(sprayZone, label)) return null;
    }
    return win;
  })();
  const sprayNextNonexistent = !!sprayForSelected?.nextWindow && !sprayNextWindow;
  // A fall-back window spanning both occurrences of a repeated
  // hour label is a real consecutive span (00, 01, 01, 02 = 4h);
  // name the repeated label so the hour count never reads as a
  // naive label-span error or an overlapping window.
  // Window duration from its real start/end instants, never the
  // hour-label count: a partial-hour transition (Lord Howe
  // 30-minute shift) makes 3 labels span 3.5 real hours.
  const sprayWindowHours = (() => {
    if (!sprayNextWindow) return null;
    const startMs = Date.parse(String(sprayNextWindow.startInstant || ''));
    const endMs = Date.parse(String(sprayNextWindow.endInstant || ''));
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      return Math.round(((endMs - startMs) / 3600e3) * 10000) / 10000;
    }
    const h = Number(sprayNextWindow.hours);
    return Number.isFinite(h) && h > 0 ? h : null;
  })();
  const sprayPartialNote = (() => {
    if (!sprayNextWindow || sprayWindowHours === null || !sprayZone) return '';
    // Verified in the zone, never taken from the payload claim: a
    // partial-hour transition cuts a presented hour bucket (offset
    // changes strictly inside it). A whole-hour fall-back, however
    // many labels repeat (Antarctica/Troll repeats two), changes
    // the offset at a bucket boundary and is not partial — a
    // payload claiming otherwise renders no partial note.
    const seen = new Map<string, number>();
    const labels: string[] = [];
    for (const h of (sprayForSelected?.hours || []) as Rec[]) {
      const label = String(h?.time || '').slice(0, 16);
      const occurrence = seen.get(label) || 0;
      seen.set(label, occurrence + 1);
      if (label < String(sprayNextWindow.start) || label > String(sprayNextWindow.end)) continue;
      if (wallBucketPartialShiftMinutes(sprayZone, label, occurrence) !== null
        && !labels.includes(label)) labels.push(label);
    }
    if (!labels.length) return '';
    return ` Window spans a partial-hour clock transition in ${sprayZone} at ${labels.map((label) => fmtFieldLocal(label)).join(', ')} — its ${sprayWindowHours}h duration is the real span between its start/end instants, not its hour-label count.`;
  })();
  const sprayRepeatedLabels = (() => {
    if (!sprayNextWindow || !sprayZone) return [] as string[];
    const counts = new Map<string, number>();
    for (const h of (sprayForSelected?.hours || []) as Rec[]) {
      const label = String(h?.time || '').slice(0, 16);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const fromServer = Array.isArray(sprayNextWindow.repeatedHourLabels) ? sprayNextWindow.repeatedHourLabels.map(String) : [];
    const derived = [...counts.entries()]
      .filter(([label, n]) => n >= 2 && label >= String(sprayNextWindow.start) && label <= String(sprayNextWindow.end)
        && wallLabelOccurrenceCount(sprayZone, label) === 2)
      .map(([label]) => label);
    return [...new Set([...fromServer, ...derived])];
  })();

  return (
    <div className="fr-root min-w-0 overflow-x-clip bg-[color:var(--fr-bg)] text-[color:var(--fr-ink)]">
      <div className="mx-auto min-w-0 max-w-[1680px] px-3 pb-10 pt-3 sm:px-5">
        <RoomTabs room={room} onRoomChange={onRoomChange} />
        {board && loadError ? (
          <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[color:var(--fr-amber-line)] bg-[color:var(--fr-amber-wash)] px-4 py-3 text-sm text-[color:var(--fr-amber-ink)]">
            <span>Field records could not be reloaded — the counts below are the last loaded board ({fmtDate(board.generatedAt)}) and may be stale, not current.</span>
            <button type="button" className={btnCls} onClick={() => void load()}>Try again</button>
          </div>
        ) : null}
        {notice ? <p role="status" className="mt-3 rounded-xl border border-[color:var(--fr-green-line)] bg-[color:var(--fr-green-wash)] px-4 py-3 text-sm text-[color:var(--fr-green-ink)]">{notice}</p> : null}
        {error ? <p role="alert" className="mt-3 rounded-xl border border-[color:var(--fr-red-line)] bg-[color:var(--fr-red-wash)] px-4 py-3 text-sm text-[color:var(--fr-red-ink)]">{error}</p> : null}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'fields' && (
          <>
            <div className="mt-3 grid min-w-0 gap-3 xl:grid-cols-[300px_minmax(0,1fr)_340px]">
              {/* Left aggregate */}
              <div className="order-2 min-w-0 space-y-3 xl:order-1">
                <section className={cardCls} aria-label="Fields aggregate">
                  <h2 className="text-lg font-semibold">Fields</h2>
                  <p className="text-sm text-[color:var(--fr-muted)]">
                    {c.fields} field{c.fields === 1 ? '' : 's'} · {num(c.totalAcres, 1)} acres recorded
                    {legacyFields.isError ? ' · legacy field records could not be loaded (count unknown)' : legacyFields.items.length ? ` · plus ${legacyFields.items.length} older field record${legacyFields.items.length === 1 ? '' : 's'}, below` : ''}
                  </p>
                  <div className="relative mt-3">
                    <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[color:var(--fr-faint)]" aria-hidden />
                    <input aria-label="Search to narrow fields" className={`${inputCls} pl-9`} placeholder="Search to narrow fields"
                      value={search} onChange={(e) => setSearch(e.target.value)} />
                  </div>
                  <ul className="mt-3 space-y-2">
                    {visibleFields.map((f) => (
                      <li key={f.id}>
                        <button type="button" onClick={() => { setSelectedId(f.id); setWeather(null); setSpray(null); weatherSeq.current += 1; spraySeq.current += 1; }}
                          aria-pressed={f.id === selectedId}
                          className={`flex min-h-11 w-full min-w-0 items-center gap-3 rounded-xl border px-3 py-2 text-left ${f.id === selectedId ? 'border-[color:var(--fr-green)] bg-[color:var(--fr-green-wash)]' : 'border-[color:var(--fr-line)] bg-[color:var(--fr-card)] hover:bg-[color:var(--fr-well)]'}`}>
                          <span className="h-9 w-9 shrink-0 rounded-md" style={{ background: fieldColor(f) }} aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block break-words font-medium">{f.name}</span>
                            <span className="block truncate text-sm text-[color:var(--fr-muted)]">{[f.currentCrop || 'No crop recorded', `${num(f.acreage, 1)} ac`, f.soilType].filter(Boolean).join(' · ')}</span>
                          </span>
                          <span className="shrink-0 text-xs text-[color:var(--fr-muted)]">
                            {board.passLines.filter((p) => p.fieldId === f.id).length} pass{board.passLines.filter((p) => p.fieldId === f.id).length === 1 ? '' : 'es'} logged
                          </span>
                        </button>
                      </li>
                    ))}
                    {!filteredFields.length && <li><Empty>{search ? 'No recorded field matches that search.' : 'No fields yet. Add your first field record below — counts here come only from records you save.'}</Empty></li>}
                  </ul>
                  {hiddenCount > 0 && (
                    <button type="button" className={`${btnCls} mt-3 w-full`} onClick={() => setShowAllFields(true)}>
                      +{hiddenCount} more field{hiddenCount === 1 ? '' : 's'} — show all
                    </button>
                  )}
                  {showAllFields && filteredFields.length > 5 && (
                    <button type="button" className={`${btnCls} mt-3 w-full`} onClick={() => setShowAllFields(false)}>Show fewer fields</button>
                  )}
                </section>

                <section className={cardCls} aria-label="Needs attention">
                  <h3 className="font-semibold">Needs attention</h3>
                  <ul className="mt-2 space-y-2 text-sm">
                    <li className="flex justify-between gap-2"><span>Draft prescriptions awaiting your approval</span><strong>{c.draftPrescriptions}</strong></li>
                    <li className="flex justify-between gap-2"><span>Open work orders</span><strong>{c.openWorkOrders}</strong></li>
                    <li className="flex justify-between gap-2"><span>High-severity scouting pins</span><strong>{c.scoutHigh}</strong></li>
                    <li className="flex justify-between gap-2"><span>Fields without coordinates (no weather basis)</span><strong>{c.fields - c.fieldsWithCoords}</strong></li>
                    <li className="flex justify-between gap-2"><span>Certifications expired or expiring within 90 days</span><strong>{certs.isError ? 'unknown — records could not be loaded' : certAttention}</strong></li>
                  </ul>
                  <p className="mt-2 text-xs text-[color:var(--fr-muted)]">Each count is records on file in its stated basis — nothing here is sensed or forecast.</p>
                </section>

                <section className={cardCls} aria-label="Farm groups">
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <GroupCount label="Livestock" value={animals.isError ? 'Count unknown — records could not be loaded' : animals.items.length ? `${num(headTotal)} head in ${animals.items.length} group${animals.items.length === 1 ? '' : 's'}` : 'No groups recorded'} onClick={() => onRoomChange('livestock')} />
                    <GroupCount label="Equipment" value={`${c.equipment} machine${c.equipment === 1 ? '' : 's'} recorded`} onClick={() => onRoomChange('equipment')} />
                    <GroupCount label="Water" value={waterSystems.isError ? 'Count unknown — records could not be loaded' : waterSystems.items.length ? `${waterSystems.items.length} system${waterSystems.items.length === 1 ? '' : 's'} recorded` : 'No systems recorded'} onClick={() => onRoomChange('water')} />
                    <GroupCount label="Harvest" value={`${num(c.grainStoredBushels)} bu in bins · ${num(c.harvestedBushelsRecorded)} bu recorded harvested`} onClick={() => onRoomChange('harvest')} />
                  </div>
                </section>
              </div>

              {/* Center schematic */}
              <div className="order-1 min-w-0 xl:order-2">
                <SchematicMap board={board} selectedId={selectedId} layers={layers}
                  onSelect={(id) => { setSelectedId(id); setWeather(null); setSpray(null); weatherSeq.current += 1; spraySeq.current += 1; }} />
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-[color:var(--fr-muted-2)]">Layers:</span>
                  {([['passes', 'Logged passes'], ['zones', 'Recorded zones'], ['scouts', 'Scouting pins']] as const).map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={layers[k]} onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}
                      className={`min-h-11 rounded-full border px-3 py-2 ${layers[k] ? 'border-[color:var(--fr-green)] bg-[color:var(--fr-green-solid)] text-white' : 'border-[color:var(--fr-line-2)] bg-[color:var(--fr-card)] text-[color:var(--fr-ink-3)]'}`}>
                      {label}
                    </button>
                  ))}
                  <span className="text-[color:var(--fr-muted)]">Greenness proxy is listed per field — it is modelled from weather archive data, not an imagery layer.</span>
                </div>
                <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-[color:var(--fr-muted-2)]">
                  <span>Forecast · Atlas fields · Files · Accounting costs — <em>link only, nothing transfers from here:</em></span>
                  <Link className="underline" href="/lenses/forecast">Forecast</Link>
                  <Link className="underline" href="/lenses/atlas">Atlas</Link>
                  <Link className="underline" href="/lenses/accounting">Accounting</Link>
                </p>
              </div>

              {/* Right selected field */}
              <div className="order-3 min-w-0 space-y-3">
                {selected ? (
                  <>
                    <section className={cardCls} aria-label="Selected field">
                      <h2 className="truncate text-xl font-semibold">{selected.name}</h2>
                      <p className="text-sm text-[color:var(--fr-muted)]">
                        {[selected.currentCrop || 'No crop recorded', `${num(selected.acreage, 1)} acres`, selected.soilType ? `${selected.soilType} soil (recorded)` : null].filter(Boolean).join(' · ')}
                      </p>
                      <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
                        <div><dt className="text-xs uppercase tracking-wide text-[color:var(--fr-muted)]">Passes logged</dt><dd className="font-semibold">{board.passLines.filter((p) => p.fieldId === selected.id).length}</dd></div>
                        <div><dt className="text-xs uppercase tracking-wide text-[color:var(--fr-muted)]">Zones</dt><dd className="font-semibold">{selZones.length}{selZones.length ? ` · ${num(selZones.reduce((s, z) => s + (Number(z.areaAcres) || 0), 0), 1)} ac zoned` : ''}</dd></div>
                        <div><dt className="text-xs uppercase tracking-wide text-[color:var(--fr-muted)]">Coordinates</dt><dd className="font-semibold">{selected.lat != null && selected.lng != null ? `${num(selected.lat, 3)}, ${num(selected.lng, 3)}` : 'Not recorded'}</dd></div>
                      </dl>
                      {selZones.length > 0 && (
                        <p className="mt-2 text-xs text-[color:var(--fr-muted)]">
                          Zone areas sum to {num(selZones.reduce((s, z) => s + (Number(z.areaAcres) || 0), 0), 1)} of {num(selected.acreage, 1)} recorded acres — zones cover the whole field only if those match.
                        </p>
                      )}
                      <button type="button" onClick={() => setPassFormOpen((o) => !o)} aria-expanded={passFormOpen}
                        className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold text-white"
                        style={{ background: ORANGE }}>
                        <Plus className="h-5 w-5" aria-hidden /> Log a pass
                      </button>
                      <p className="mt-1 text-center text-xs text-[color:var(--fr-muted)]">Log a planting or harvest pass you actually made — the map line comes from this record.</p>
                      {passFormOpen && <PassForm field={selected} busy={busy} run={run} onDone={() => setPassFormOpen(false)} />}
                    </section>

                    <section className={cardCls} aria-label="Weather and spray window">
                      <h3 className="flex items-center gap-2 font-semibold"><CloudSun className="h-5 w-5 text-[color:var(--fr-green-ink)]" aria-hidden /> Weather &amp; spray window</h3>
                      {selected.lat == null || selected.lng == null ? (
                        <p className="mt-2 text-sm text-[color:var(--fr-muted-2)]">No coordinates recorded for {selected.name}, so there is no weather basis. Add latitude/longitude in the field form below — weather is never invented for a place.</p>
                      ) : (
                        <>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                              const loadedFor = { weatherFieldId: selected.id, weatherCoords: { lat: selected.lat, lng: selected.lng } };
                              const seq = weatherSeq.current + 1;
                              weatherSeq.current = seq;
                              const version = benchVersion.current;
                              const r = await lensRun({ domain: 'agriculture', action: 'weather-for-field', input: { lat: selected.lat, lng: selected.lng }, inlineError: true });
                              if (weatherSeq.current !== seq || benchVersion.current !== version) return;
                              if (r.data?.ok) setWeather({ ...(r.data.result as Rec), ...loadedFor, weatherLoadedAt: new Date().toISOString() });
                              else { setWeather(null); setError('Open-Meteo forecast unavailable right now — no weather is shown rather than a stale or invented one.'); }
                            }}><CloudSun className="h-4 w-4" aria-hidden /> Load forecast</button>
                            <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                              const loadedFor = { sprayFieldId: selected.id, sprayCoords: { lat: selected.lat, lng: selected.lng } };
                              const seq = spraySeq.current + 1;
                              spraySeq.current = seq;
                              const version = benchVersion.current;
                              const r = await lensRun({ domain: 'agriculture', action: 'spray-window-advisor', input: { lat: selected.lat, lng: selected.lng, horizonHours: 72 }, inlineError: true });
                              if (spraySeq.current !== seq || benchVersion.current !== version) return;
                              if (r.data?.ok) setSpray({ ...(r.data.result as Rec), ...loadedFor, sprayLoadedAt: new Date().toISOString() });
                              else { setSpray(null); setError('Spray-window forecast unavailable right now — check conditions and the product label before spraying.'); }
                            }}><Wind className="h-4 w-4" aria-hidden /> Spray window</button>
                          </div>
                          {weatherForSelected && (
                            <div className="mt-3 text-sm">
                              {/* Labelled Today only when proven field-local today: a stale
    day, or one whose zone could not be checked
    (isFieldLocalToday !== true), is labelled by its date. */}
                              <p><strong>{wxToday?.isFieldLocalToday !== true ? `Forecast day ${wxToday?.date ? fmtDate(wxToday?.date) : 'date not returned'} (${wxToday?.isFieldLocalToday === false ? 'not field-local today' : 'field-local today could not be checked — labelled by date, not as today'}):` : wxToday?.date ? `Today (${fmtDate(wxToday?.date)}):` : 'Today:'}</strong> {wxTempC(wxToday?.tempMax) != null ? `${num(cToF(wxTempC(wxToday?.tempMax)))}°F` : 'high not returned'} / {wxTempC(wxToday?.tempMin) != null ? `${num(cToF(wxTempC(wxToday?.tempMin)))}°F` : 'low not returned'} · rain {wxMm(wxToday?.precipSum, 500) != null ? `${num(mmToIn(wxMm(wxToday?.precipSum, 500)), 2)} in` : 'not returned'} · ET₀ {wxMm(wxToday?.et0, 20) != null ? `${num(mmToIn(wxMm(wxToday?.et0, 20)), 2)} in` : 'not returned'}</p>
                              <p className="mt-1">Modelled soil moisture (0–1 cm): {currentSoilMoistureChecked != null && currentSoilMoistureChecked >= 0 && currentSoilMoistureChecked <= 1 ? `${num(currentSoilMoistureChecked * 100)}% by volume` : 'not returned (or outside the possible 0–1 m³/m³ range)'}{wxSoilAt ? ` as of ${fmtFieldLocal(wxSoilAt)} field-local${wxZone ? ` (${wxZone})` : ''} (first forecast hour)` : wxSoilBogusZone ? ` — the returned timezone ${String(weatherForSelected.timeZone)} is not a known IANA zone, so the soil as-of hour cannot be checked as field-local and no soil value is attributed to it` : wxSoilNonexistent ? ` — the returned as-of hour ${fmtFieldLocal(wxSoilAtRaw)} is a nonexistent field-local hour in ${wxZone} (DST spring-forward gap, that wall hour never occurs), so no soil value is attributed to it` : ''} — an Open-Meteo forecast value, not a field sensor reading and not a current measurement.</p>
                              <ul className="mt-2 space-y-1 text-[color:var(--fr-muted-2)]">
                                {wxDays.map((d: Rec, di: number) => (
                                  <li key={`${d.date}-${di}`} className="flex justify-between gap-2"><span>{fmtDate(d.date)}</span><span>{wxTempC(d.tempMax) != null ? `${num(cToF(wxTempC(d.tempMax)))}°` : 'high not returned'} / {wxTempC(d.tempMin) != null ? `${num(cToF(wxTempC(d.tempMin)))}°F` : 'low not returned'} · rain {wxMm(d.precip, 500) != null ? `${num(mmToIn(wxMm(d.precip, 500)), 2)} in` : 'not returned'}</span></li>
                                ))}
                              </ul>
                              <p className="mt-2 text-xs text-[color:var(--fr-muted)]">Source: Open-Meteo forecast for {num(weatherForSelected.weatherCoords.lat, 3)}, {num(weatherForSelected.weatherCoords.lng, 3)} (coordinates this forecast was loaded for), loaded {new Date(weatherForSelected.weatherLoadedAt).toLocaleString('en-US')}{weatherForSelected.fetchedAt ? `; upstream ${weatherForSelected.stale ? 'cache was stale when served, fetched' : 'fetched'} ${new Date(weatherForSelected.fetchedAt).toLocaleString('en-US')}` : ''}{wxZone ? `; forecast dates are field-local days in ${wxZone}` : ''}{wxSkippedDays.length ? `; forecast date(s) ${wxSkippedDays.join(', ')} never occur in ${wxZone} (skipped date — that calendar day does not occur field-locally) and are not presented as forecast days` : ''}. Temperatures converted °C→°F and rain mm→in from the source values.</p>
                            </div>
                          )}
                          {sprayForSelected && (
                            <div className="mt-3 rounded-lg bg-[color:var(--fr-well)] p-3 text-sm">
                              <p className="font-medium">{sprayNextWindow
                                ? `Next modelled window opens ${fmtFieldLocal(sprayNextWindow.start)} field-local${sprayZone ? ` (${sprayZone})` : ''} for about ${sprayWindowHours ?? sprayNextWindow.hours}h (score ${sprayNextWindow.avgScore}/100).`
                                : sprayNextNonexistent
                                  ? 'Next modelled spray window not presented — the returned window spans a nonexistent field-local hour (DST spring-forward gap, that wall hour never occurs), so it is not a real window.'
                                : sprayForSelected.elapsedCheckable === false
                                  ? 'Next modelled spray window unknown — the field timezone/UTC offset could not be checked, so no window is presented as next.'
                                  : `No future ideal modelled spray window in the forecast horizon${Number(sprayForSelected.elapsedIdealHourCount) > 0 ? ` — ${sprayForSelected.elapsedIdealHourCount} ideal hour(s) are already elapsed/past and are not a next window` : ''}.`}{sprayRepeatedLabels.length ? ` Window includes the repeated fall-back hour label(s) ${sprayRepeatedLabels.map((label) => fmtFieldLocal(label)).join(', ')} — two real hours with one field-local label, counted as real consecutive hours.` : ''}{sprayPartialNote}</p>
                              <p className="mt-1 text-[color:var(--fr-muted-2)]">
                                Scoring basis: wind 3–10 mph ideal, 50–85°F, no rain in the hour, night inversion and saturation penalties,
                                over the Open-Meteo hourly forecast. This is weather arithmetic, not permission to spray — the product
                                label and local rules govern, and conditions at the field decide.
                                {' '}Hours are field-local wall time{sprayZone ? ` in ${sprayZone}` : ' in the field timezone'}, scored on that field-local hour — not your browser timezone. The spray horizon is clamped to 12–168 hours{sprayForSelected.horizonBasis ? ` (${sprayForSelected.horizonBasis})` : ''}.
                                {' '}Source: Open-Meteo hourly forecast for {num(sprayForSelected.sprayCoords.lat, 3)}, {num(sprayForSelected.sprayCoords.lng, 3)}, loaded {new Date(sprayForSelected.sprayLoadedAt).toLocaleString('en-US')}{sprayForSelected.fetchedAt ? `; upstream ${sprayForSelected.stale ? 'cache was stale when served, fetched' : 'fetched'} ${new Date(sprayForSelected.fetchedAt).toLocaleString('en-US')}` : ''}.
                              </p>
                              <ul className="mt-2 space-y-1 text-[color:var(--fr-muted-2)]">
                                {(sprayForSelected.hours || []).slice(0, 6).map((h: Rec, hi: number) => {
                                  const nonexistent = !!sprayZone && fmtFieldLocal(h.time) !== 'invalid hour label' && !wallLabelExists(sprayZone, h.time);
                                  return (
                                  <li key={`${h.time}-${hi}`} className="flex flex-wrap justify-between gap-2">
                                    <span>{fmtFieldLocal(h.time, true)}</span>
                                    <span>{h.tempF != null ? `${h.tempF}°F` : 'temp not returned'} · wind {h.windMph != null ? `${h.windMph} mph` : 'not returned'} · rain chance {h.precipProbPct != null ? `${h.precipProbPct}%` : 'not returned'} · {nonexistent ? 'not scored (nonexistent field-local hour — DST spring-forward gap, that wall hour never occurs)' : h.rating === 'ideal' ? 'modelled ideal' : h.rating === 'marginal' ? 'marginal' : h.rating === 'not-computed' ? 'not scored (missing or impossible forecast values)' : 'modelled poor'}{h.repeatedWallHour && !nonexistent ? ` · repeated fall-back hour${h.wallHourOccurrence ? ` (occurrence ${h.wallHourOccurrence} of 2)` : ' (occurrence ambiguous)'}` : ''}{h.elapsed && !nonexistent ? ' · elapsed/past hour' : ''}{h.reasons?.length && !nonexistent ? ` (${h.reasons.join('; ')})` : ''}</span>
                                  </li>
                                  );
                                })}
                              </ul>
                            </div>
                          )}
                        </>
                      )}
                    </section>

                    <PrescriptionCard field={selected} prescriptions={selRx} nitrogen={selNitrogen} busy={busy} run={run} />
                    <YieldCard field={selected} board={board} bench={bench} benchRun={benchRun} />
                  </>
                ) : (
                  <section className={cardCls} aria-label="Selected field">
                    <h2 className="text-lg font-semibold">No field selected</h2>
                    <p className="mt-1 text-sm text-[color:var(--fr-muted-2)]">Add a field record below and it becomes the selected field here — with its passes, prescription state, weather basis and yield estimate.</p>
                  </section>
                )}
              </div>
            </div>

            <FieldDesk board={board} selected={selected} busy={busy} run={run} bench={bench} benchRun={benchRun}
              selZones={selZones} selScouts={selScouts} selCosts={selCosts} selGreenness={selGreenness}
              selGrids={selGrids} selImagery={selImagery} legacyFields={legacyFields}
              onSelect={(id) => { setSelectedId(id); weatherSeq.current += 1; spraySeq.current += 1; }} />
          </>
        )}

        {room === 'crops' && <CropsRoom board={board} crops={crops} busy={busy} run={run} bench={bench} benchRun={benchRun} />}
        {room === 'livestock' && <LivestockRoom animals={animals} />}
        {room === 'equipment' && <EquipmentRoom board={board} legacyEquipment={legacyEquipment} busy={busy} run={run} />}
        {room === 'water' && <WaterRoom board={board} waterSystems={waterSystems} bench={bench} benchRun={benchRun} />}
        {room === 'harvest' && <HarvestRoom board={board} harvestLots={harvestLots} busy={busy} run={run} />}
        {room === 'certifications' && <CertificationsRoom certs={certs} />}
        {room === 'tools' && <AgricultureTools />}
        {room === 'map' && (
          <MapRoom board={board} selectedId={selectedId} onSelect={(id) => { setSelectedId(id); weatherSeq.current += 1; spraySeq.current += 1; }} layers={layers} setLayers={setLayers}
            busy={busy} run={run} bench={bench} setBench={setBench} setError={setError} setNotice={setNotice} />
        )}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-6 space-y-3">
          <section className={cardCls} aria-label="Export and import">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="mr-2 font-semibold">Your records</h3>
              <button type="button" className={btnCls} onClick={() => void exportJson()}><Download className="h-4 w-4" aria-hidden /> Export Field Rows JSON</button>
              <button type="button" className={btnCls} onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" aria-hidden /> Import Field Rows JSON</button>
              <input ref={fileRef} type="file" accept="application/json" className="hidden" aria-label="Import Field Rows JSON file"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
            </div>
            <p className="mt-2 text-sm text-[color:var(--fr-muted)]">
              Export scope: domain records only (fields, scouting pins, equipment, zones, prescriptions, passes, nitrogen plans,
              imagery links, tank mixes, work orders, grain bins, cost entries, trial entries) with exported-at provenance.
              Generic records in the Crops/Livestock/Water/Harvest/Certifications rooms are a separate basis and are not in the
              file. Import dedupes on natural keys and remaps field ids — importing the same file twice adds nothing the second time.
            </p>
            <p className="mt-1 text-sm text-[color:var(--fr-muted)]">{board.basis}</p>
            <p className="mt-1 text-sm text-[color:var(--fr-muted)]">Buying, selling and payouts are off. Harvest prices, buyers and costs are records only.</p>
          </section>
        </footer>
      </div>
    </div>
  );
}

function cleanError(msg: string): string {
  const m = String(msg || '');
  if (/weather api|open-meteo|fetch|ECONN|network|satellite fetch|spray advisor failed|worldbank/i.test(m)) {
    return 'That external source is unavailable right now — nothing was shown in its place.';
  }
  return m.slice(0, 300);
}
function cToF(v: unknown): number | null { const n = Number(v); return v == null || !Number.isFinite(n) ? null : Math.round(n * 9 / 5 + 32); }
function mmToIn(v: unknown): number | null { const n = Number(v); return v == null || !Number.isFinite(n) ? null : n / 25.4; }
// Impossible daily values are never rendered as forecast values
// (server nulls them too): temperature outside −60–60 °C, negative
// or over-range precip/ET0 read as not returned.
function wxNum(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(v.trim())) return Number(v.trim());
  return null;
}
function wxTempC(v: unknown): number | null { const n = wxNum(v); return n === null || n < -60 || n > 60 ? null : n; }
function wxMm(v: unknown, max: number): number | null { const n = wxNum(v); return n === null || n < 0 || n > max ? null : n; }
function validZoneName(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  try { return new Intl.DateTimeFormat('en-US', { timeZone: v.trim() }).resolvedOptions().timeZone || null; } catch { return null; }
}
// A wall label that never occurs in the zone (DST spring-forward
// gap) is not a real field-local hour, however ideal a payload
// claims it is: round-trip candidate instants from the offsets
// observed around the label (server cures too).
// A calendar date that never occurs in the zone (Pacific/Apia
// skipped 2011-12-30 whole) is not a field-local forecast day:
// no hour label that date exists. A DST transition date still
// exists (some hour labels that date are real).
function dateExistsInZone(zone: string | null, date: unknown): boolean {
  if (!zone) return true;
  const day = validDayStr(date);
  if (!day) return false;
  return ['00', '06', '12', '18', '23'].some((hh) => wallLabelExists(zone, `${day}T${hh}:00`));
}
function wallLabelExists(zone: string | null, label: unknown): boolean {
  if (!zone) return true;
  return wallLabelOccurrenceCount(zone, label) > 0;
}
function zoneOffsetAtMs(zone: string, ms: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const pp = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const wallMs = Date.UTC(+pp.year, +pp.month - 1, +pp.day, +pp.hour % 24, +pp.minute, +pp.second) + (+pp.hour === 24 ? 86400000 : 0);
  return (wallMs - Math.floor(ms / 1000) * 1000) / 1000;
}
// Real instants carrying this wall label, in instant order.
function wallLabelInstants(zone: string, label: unknown): number[] {
  const m = String(label ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return [];
  const naiveMs = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const offsets = new Set<number>();
  for (let dh = -48; dh <= 48; dh += 6) offsets.add(zoneOffsetAtMs(zone, naiveMs + dh * 3600e3));
  const instants: number[] = [];
  for (const off of offsets) {
    const instant = naiveMs - off * 1000;
    if (instant + zoneOffsetAtMs(zone, instant) * 1000 === naiveMs) instants.push(instant);
  }
  return instants.sort((x, y) => x - y);
}
// How many real instants carry this wall label: 0 nonexistent
// (spring-forward gap), 1 ordinary, 2 repeated (fall-back).
function wallLabelOccurrenceCount(zone: string | null, label: unknown): number {
  if (!zone) return 1;
  return wallLabelInstants(zone, label).length;
}
// Shift minutes when a clock transition cuts this hour bucket
// (offset changes strictly inside it, to the next real wall-clock
// hour boundary — boundary labels searched on both sides, so a
// multi-hour fall-back's intervening repeated boundary is found);
// null when the bucket is whole, however many labels repeat.
function wallBucketPartialShiftMinutes(zone: string, label: string, occurrence: number): number | null {
  const instants = wallLabelInstants(zone, label);
  const start = instants[occurrence];
  if (start === undefined) return null;
  const m = label.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  const mins = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000;
  let end: number | null = null;
  for (let add = -26 * 60; add <= 26 * 60; add += 60) {
    const bLabel = new Date((mins + add) * 60000).toISOString().slice(0, 16);
    for (const ms of wallLabelInstants(zone, bLabel)) {
      if (ms > start && (end === null || ms < end)) end = ms;
    }
  }
  if (end === null) return null;
  const startOffset = zoneOffsetAtMs(zone, start);
  const insideOffset = zoneOffsetAtMs(zone, end - 1000);
  if (insideOffset !== startOffset) return Math.abs(insideOffset - startOffset) / 60;
  const bucketMinutes = Math.round((end - start) / 60000);
  if (bucketMinutes === 60) return null;
  // Transition exactly at the bucket end truncating the wall hour.
  return Math.abs(zoneOffsetAtMs(zone, end) - startOffset) / 60 || Math.abs(bucketMinutes - 60);
}

function RoomTabs({ room, onRoomChange }: { room: Room; onRoomChange: (r: Room) => void }) {
  return (
    <nav aria-label="Agriculture rooms" className="no-scrollbar flex min-w-0 gap-1 overflow-x-auto border-b border-[color:var(--fr-line-2)] pb-0">
      {ROOMS.map(([id, label]) => {
        const Icon = ROOM_ICONS[id];
        const active = room === id;
        return (
          <button key={id} type="button" aria-current={active ? 'page' : undefined} onClick={() => onRoomChange(id)}
            className={`relative flex min-h-11 shrink-0 items-center gap-1.5 px-3 py-2 text-sm font-medium transition-colors ${active ? 'text-[color:var(--fr-green-ink)]' : 'text-[color:var(--fr-muted-2)] hover:text-[color:var(--fr-ink)]'}`}>
            <Icon className="h-4 w-4" aria-hidden /> {label}
            {/* A planted row slides under the open room. */}
            {active && (
              <motion.span layoutId="fr-room-row" aria-hidden className="absolute inset-x-1 bottom-0 h-[3px] rounded-full bg-[color:var(--fr-green)]"
                transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
            )}
          </button>
        );
      })}
    </nav>
  );
}
function GroupCount({ label, value, onClick }: { label: string; value: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="min-h-11 min-w-0 rounded-xl border border-[color:var(--fr-line)] bg-[color:var(--fr-well)] px-3 py-2 text-left hover:bg-[color:var(--fr-well-2)]">
      <span className="block font-semibold">{label}</span>
      <span className="block text-[color:var(--fr-muted-2)]">{value}</span>
    </button>
  );
}
function certState(d: AgricultureArtifact): { label: string; tone: 'ok' | 'soon' | 'expired' | 'unknown' } {
  if (!d.expiryDate) return { label: 'No expiry date on file', tone: 'unknown' };
  // Calendar-day math in local time: a date-only expiry is that
  // calendar day (not UTC midnight, which labelled it Expired for
  // most of its expiry day west of UTC); a datetime expiry counts
  // its local calendar day. Days are whole local days from today.
  const raw = String(d.expiryDate);
  const trimmed = raw.trim();
  let expiryDay: Date;
  // A UTC-midnight datetime expiry is that UTC calendar day (the
  // date-only form stored as an instant), not the previous local
  // day west of UTC.
  const utcMidnight = trimmed.match(/^(\d{4}-\d{2}-\d{2})T00:00:00(\.000)?Z$/);
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) || utcMidnight) {
    const dayRaw = utcMidnight ? utcMidnight[1] : trimmed;
    const [y, mo, da] = dayRaw.split('-').map(Number);
    expiryDay = new Date(y, mo - 1, da);
    if (expiryDay.getFullYear() !== y || expiryDay.getMonth() !== mo - 1 || expiryDay.getDate() !== da) {
      return { label: 'Expiry date unreadable', tone: 'unknown' };
    }
  } else {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return { label: 'Expiry date unreadable', tone: 'unknown' };
    expiryDay = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  }
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((expiryDay.getTime() - today.getTime()) / 86400000);
  if (days < 0) return { label: `Expired ${fmtDate(d.expiryDate)} (date on file)`, tone: 'expired' };
  if (days === 0) return { label: `Expires ${fmtDate(d.expiryDate)} — today (date on file)`, tone: 'soon' };
  if (days <= 90) return { label: `Expires ${fmtDate(d.expiryDate)} — ${days} days (date on file)`, tone: 'soon' };
  return { label: `Expiry on file ${fmtDate(d.expiryDate)}`, tone: 'ok' };
}

type RunFn = (action: string, input: Rec, success: string) => Promise<Rec | null>;
type BenchFn = (key: string, action: string, input: Rec) => Promise<Rec | null>;

function useForm<T extends Rec>(init: T) {
  const [form, setForm] = useState<T>(init);
  const set = (k: keyof T) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return { form, setForm, set };
}
const optNum = (v: string) => (v.trim() === '' ? undefined : Number(v));

function PassForm({ field, busy, run, onDone }: { field: Rec; busy: boolean; run: RunFn; onDone: () => void }) {
  const [kind, setKind] = useState<'planting' | 'harvest'>('planting');
  const { form, set } = useForm({ crop: String(field.currentCrop || ''), variety: '', acres: '', seedingRate: '', yieldBushels: '', moisturePct: '', date: '' });
  return (
    <form className="mt-3 space-y-2 rounded-xl bg-[color:var(--fr-well)] p-3" onSubmit={async (e) => {
      e.preventDefault();
      const res = kind === 'planting'
        ? await run('planting-log', {
            fieldId: field.id, crop: form.crop, variety: form.variety,
            acresPlanted: optNum(form.acres), seedingRate: optNum(form.seedingRate),
            plantedAt: form.date ? new Date(`${form.date}T12:00:00`).toISOString() : undefined,
          }, `Planting pass logged on ${field.name} — its line is now on the map.`)
        : await run('harvest-log', {
            fieldId: field.id, crop: form.crop, acresHarvested: optNum(form.acres),
            yieldBushels: optNum(form.yieldBushels), moisturePct: optNum(form.moisturePct),
            harvestedAt: form.date ? new Date(`${form.date}T12:00:00`).toISOString() : undefined,
          }, `Harvest pass logged on ${field.name} — recorded yield, not an estimate.`);
      if (res) onDone();
    }}>
      <div className="flex gap-2" role="group" aria-label="Pass kind">
        {(['planting', 'harvest'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
            className={`min-h-11 flex-1 rounded-lg border px-3 py-2 text-sm font-medium capitalize ${kind === k ? 'border-[color:var(--fr-green)] bg-[color:var(--fr-green-solid)] text-white' : 'border-[color:var(--fr-line-2)] bg-[color:var(--fr-card)]'}`}>
            {k} pass
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Lbl label="Crop"><input aria-label="Pass crop" className={inputCls} value={form.crop} onChange={set('crop')} required /></Lbl>
        <Lbl label="Date made"><input aria-label="Pass date" type="date" className={inputCls} value={form.date} onChange={set('date')} /></Lbl>
        <Lbl label={kind === 'planting' ? 'Acres planted' : 'Acres harvested'}><input aria-label="Pass acres" type="number" min="0" step="any" className={inputCls} value={form.acres} onChange={set('acres')} required={kind === 'harvest'} /></Lbl>
        {kind === 'planting' ? (
          <>
            <Lbl label="Variety"><input aria-label="Pass variety" className={inputCls} value={form.variety} onChange={set('variety')} /></Lbl>
            <Lbl label="Seeding rate (seeds/acre)"><input aria-label="Seeding rate" type="number" min="0" step="any" className={inputCls} value={form.seedingRate} onChange={set('seedingRate')} /></Lbl>
          </>
        ) : (
          <>
            <Lbl label="Yield (bushels, recorded)"><input aria-label="Harvest yield bushels" type="number" min="0" step="any" className={inputCls} value={form.yieldBushels} onChange={set('yieldBushels')} required /></Lbl>
            <Lbl label="Moisture % (if measured)"><input aria-label="Harvest moisture" type="number" min="0" step="any" className={inputCls} value={form.moisturePct} onChange={set('moisturePct')} /></Lbl>
          </>
        )}
      </div>
      <button type="submit" disabled={busy} className="min-h-11 w-full rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-50" style={{ background: ORANGE }}>
        Record this {kind} pass
      </button>
      <p className="text-xs text-[color:var(--fr-muted)]">Only passes you record here draw a line. Planned work orders and draft prescriptions do not.</p>
    </form>
  );
}

function PrescriptionCard({ field, prescriptions, nitrogen, busy, run }: {
  field: Rec; prescriptions: Rec[]; nitrogen: Rec[]; busy: boolean; run: RunFn;
}) {
  const { form, set, setForm } = useForm({ product: '', kind: 'nitrogen', flatRate: '', unit: 'lbs/acre', target: '', applyRate: '', applyProduct: 'UAN-32' });
  const latest = prescriptions[prescriptions.length - 1];
  return (
    <section className={cardCls} aria-label="Prescription and nitrogen">
      <h3 className="font-semibold">Prescription{latest?.kind ? ` — ${latest.kind}` : ''}</h3>
      {latest ? (
        <div className="mt-2 text-sm">
          <p>
            <strong>{latest.product}</strong> · {latest.flatRate != null ? `${num(latest.flatRate, 1)} ${latest.unit || 'unit not recorded'}` : `avg ${num(latest.avgRate, 1)} ${latest.unit || 'unit not recorded'} across zones`}
            {' '}· authored by {latest.authoredBy || 'not recorded'} · {fmtDate(latest.createdAt)}
          </p>
          {latest.status === 'draft' ? (
            <>
              <p className="mt-2 rounded-lg bg-[color:var(--fr-amber-wash)] px-3 py-2 font-medium text-[color:var(--fr-amber-ink)]">Draft — not approved yet. No rate applied until approved.</p>
              <button type="button" disabled={busy} className={`${btnCls} mt-2`}
                onClick={() => void run('prescriptions-approve', { id: latest.id }, `Prescription approved for ${field.name}. Approval records your decision — it applies nothing by itself.`)}>
                Approve this prescription
              </button>
            </>
          ) : (
            <p className="mt-2 rounded-lg bg-[color:var(--fr-green-wash)] px-3 py-2 text-[color:var(--fr-green-ink)]">
              Approved {fmtDate(latest.approvedAt)} — approval is a recorded decision. What was actually applied is tracked separately in the nitrogen plan below.
            </p>
          )}
          {prescriptions.length > 1 && <p className="mt-1 text-xs text-[color:var(--fr-muted)]">{prescriptions.length} prescriptions on file for this field; showing the latest. Full list in the field desk below.</p>}
        </div>
      ) : <Empty>No prescription on file for {field.name}. Draft one below — it stays a draft until you approve it.</Empty>}

      <form className="mt-3 grid grid-cols-2 gap-2" onSubmit={async (e) => {
        e.preventDefault();
        const res = await run('prescriptions-create', { fieldId: field.id, product: form.product, kind: form.kind, flatRate: optNum(form.flatRate), unit: form.unit },
          `Draft prescription saved for ${field.name} — not approved, nothing applied.`);
        if (res) setForm((f) => ({ ...f, product: '', flatRate: '' }));
      }}>
        <Lbl label="Product"><input aria-label="Prescription product" className={inputCls} value={form.product} onChange={set('product')} required placeholder="e.g. UAN-32" /></Lbl>
        <Lbl label="Kind">
          <select aria-label="Prescription kind" className={inputCls} value={form.kind} onChange={set('kind')}>
            {['nitrogen', 'phosphorus', 'potassium', 'seed', 'herbicide', 'fungicide', 'insecticide'].map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </Lbl>
        <Lbl label="Flat rate"><input aria-label="Prescription rate" type="number" min="0" step="any" className={inputCls} value={form.flatRate} onChange={set('flatRate')} /></Lbl>
        <Lbl label="Unit"><input aria-label="Prescription unit" className={inputCls} value={form.unit} onChange={set('unit')} /></Lbl>
        <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Save draft prescription</button>
      </form>
      <p className="mt-2 text-xs text-[color:var(--fr-muted)]">Rates here are your records. Field Rows does not recommend a rate — follow soil tests, product labels and local rules.</p>

      <div className="mt-4 border-t border-[color:var(--fr-line)] pt-3">
        <h4 className="text-sm font-semibold">Nitrogen plan — target vs recorded applied</h4>
        {nitrogen.length ? nitrogen.map((plan) => (
          <div key={plan.id} className="mt-2 rounded-lg bg-[color:var(--fr-well)] p-3 text-sm">
            <p><strong>{num(plan.targetLbsPerAcre)} lbs/acre target</strong> · {plan.crop || 'crop not recorded'} · season {plan.season}</p>
            <div className="mt-2 h-3 overflow-hidden rounded-full bg-[color:var(--fr-chip)]" role="img" aria-label={`${num(plan.totalApplied)} of ${num(plan.targetLbsPerAcre)} lbs per acre recorded applied`}>
              <div className="h-full bg-[color:var(--fr-green-solid)]" style={{ width: `${Math.min(100, plan.targetLbsPerAcre ? (plan.totalApplied / plan.targetLbsPerAcre) * 100 : 0)}%` }} />
            </div>
            <p className="mt-1">{num(plan.totalApplied, 1)} lbs/acre recorded applied · {num(plan.remaining, 1)} remaining against target
              {(plan.applications || []).length ? ` · ${(plan.applications || []).map((a: Rec) => `${num(a.lbsPerAcre, 1)} ${a.product || 'product not recorded'} ${fmtDate(a.appliedAt)}`).join('; ')}` : ' · no applications recorded'}</p>
            <form className="mt-2 flex flex-wrap gap-2" onSubmit={async (e) => {
              e.preventDefault();
              await run('nitrogen-apply', { planId: plan.id, lbsPerAcre: optNum(form.applyRate), product: form.applyProduct },
                `Application recorded on ${field.name} — a record of what you applied, entered by you.`);
            }}>
              <input aria-label="Applied lbs per acre" type="number" min="0" step="any" required className={`${inputCls} max-w-36`} placeholder="lbs/acre applied" value={form.applyRate} onChange={set('applyRate')} />
              <input aria-label="Applied product" className={`${inputCls} max-w-36`} value={form.applyProduct} onChange={set('applyProduct')} />
              <button type="submit" disabled={busy} className={btnCls}>Record application</button>
            </form>
          </div>
        )) : <p className="mt-1 text-sm text-[color:var(--fr-muted)]">No nitrogen plan for this field yet.</p>}
        <form className="mt-2 flex flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault();
          const res = await run('nitrogen-plan-create', { fieldId: field.id, targetLbsPerAcre: optNum(form.target), crop: field.currentCrop || '' },
            `Nitrogen plan saved for ${field.name} — target only, nothing applied.`);
          if (res) setForm((f) => ({ ...f, target: '' }));
        }}>
          <input aria-label="Nitrogen target lbs per acre" type="number" min="0" step="any" required className={`${inputCls} max-w-44`} placeholder="Target lbs/acre" value={form.target} onChange={set('target')} />
          <button type="submit" disabled={busy} className={btnCls}>Save nitrogen plan</button>
        </form>
      </div>
    </section>
  );
}

function YieldCard({ field, board, bench, benchRun }: { field: Rec; board: Board; bench: Record<string, Rec | null>; benchRun: BenchFn }) {
  const history = board.harvestPasses.filter((h) => h.fieldId === field.id && h.yieldPerAcre != null)
    .map((h) => ({ yieldPerAcre: h.yieldPerAcre }));
  const est = bench.yieldEstimate?.fieldId === field.id ? bench.yieldEstimate : null;
  const trials = board.trialEntries;
  const trialNames = [...new Set(trials.map((t) => t.trialName))];
  const cmp = bench.trialCompare;
  return (
    <section className={cardCls} aria-label="Yield estimate and seed trials">
      <h3 className="font-semibold">Yield estimate</h3>
      <p className="text-sm text-[color:var(--fr-muted)]">From your records and a simple band model — not a guarantee, and not a harvested quantity.</p>
      <button type="button" className={`${btnCls} mt-2`} onClick={() => void benchRun('yieldEstimate', 'predict-yield', {
        fieldId: field.id,
        crop: field.currentCrop ? String(field.currentCrop).toLowerCase() : undefined, acreage: field.acreage,
        soilType: field.soilType ? String(field.soilType).toLowerCase() : undefined, history,
      })}>Estimate from records + model</button>
      {est?.status === 'NOT_COMPUTED' && <p className="mt-2 text-sm text-[color:var(--fr-muted-2)]">{est.message || 'No yield band for this crop — no estimate was invented.'}</p>}
      {est && est.status !== 'NOT_COMPUTED' && (
        <div className="mt-2 text-sm">
          <p className="text-lg font-semibold">{num(est.estimatedYieldPerAcre, 1)} {est.unit}/ac
            {est.totalYield != null ? <span className="text-sm font-normal text-[color:var(--fr-muted-2)]"> · ≈{num(est.totalYield)} {est.unit} over {num(est.acreage, 1)} ac</span> : null}</p>
          <p className="text-[color:var(--fr-muted-2)]">
            Basis: {est.crop} band {est.band?.low}–{est.band?.high} {est.unit}/ac, {est.soilType} soil adjustment
            {est.historyAvg != null ? `, blended with your ${est.historyCount ?? 0} recorded harvest pass${est.historyCount === 1 ? '' : 'es'} on this field (avg ${num(est.historyAvg, 1)}/ac)` : ', no recorded harvest history on this field yet'}.
            Weather, pests and timing are not in this model.
          </p>
        </div>
      )}
      <div className="mt-4 border-t border-[color:var(--fr-line)] pt-3">
        <h4 className="text-sm font-semibold">Seed trial comparison</h4>
        {trials.length ? (
          <>
            <p className="text-sm text-[color:var(--fr-muted-2)]">{trials.length} trial entr{trials.length === 1 ? 'y' : 'ies'} recorded across {trialNames.length} trial{trialNames.length === 1 ? '' : 's'}: {trialNames.join(', ')}.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {trialNames.map((name) => (
                <button key={name} type="button" className={btnCls}
                  onClick={() => void benchRun('trialCompare', 'trial-compare', { trialName: name })}>Compare {name}</button>
              ))}
            </div>
            {cmp && (
              <div className="mt-2 text-sm">
                <p className="font-medium">{cmp.trialName}: trial average {num(cmp.trialAvgYield, 1)} bu/ac over {cmp.entryCount} entries.</p>
                <ul className="mt-1 space-y-1">
                  {(cmp.ranked || []).map((r: Rec) => (
                    <li key={r.hybrid} className="flex flex-wrap justify-between gap-2 rounded bg-[color:var(--fr-well)] px-2 py-1">
                      <span>{r.hybrid}{r.brand ? ` (${r.brand})` : ''} · {r.replicates} replicate{r.replicates === 1 ? '' : 's'}</span>
                      <span>{num(r.avgYieldPerAcre, 1)} bu/ac · {r.vsTrialAvgPct >= 0 ? '+' : ''}{num(r.vsTrialAvgPct, 1)}% vs trial avg{r.avgMoisturePct != null ? ` · ${num(r.avgMoisturePct, 1)}% moisture` : ''}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-[color:var(--fr-muted)]">Ranked on recorded yields only. One season on one field does not prove a hybrid — replicates and years are the basis that matters.</p>
              </div>
            )}
          </>
        ) : <p className="mt-1 text-sm text-[color:var(--fr-muted)]">No seed trial entries recorded yet. Add entries in the Crops room and the comparison builds from your measured yields.</p>}
      </div>
    </section>
  );
}

function FieldDesk({ board, selected, busy, run, bench, benchRun, selZones, selScouts, selCosts, selGreenness, selGrids, selImagery, legacyFields, onSelect }: {
  board: Board; selected: Rec | null; busy: boolean; run: RunFn;
  bench: Record<string, Rec | null>; benchRun: BenchFn;
  selZones: Rec[]; selScouts: Rec[]; selCosts: Rec[]; selGreenness: Rec[]; selGrids: Rec[]; selImagery: Rec[];
  legacyFields: ReturnType<typeof useLensData<AgricultureArtifact>>; onSelect: (id: string) => void;
}) {
  const fieldForm = useForm({ name: '', acreage: '', currentCrop: '', soilType: '', ph: '', lat: '', lng: '' });
  const editForm = useForm({ name: '', acreage: '', currentCrop: '', soilType: '', ph: '', lat: '', lng: '' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const zoneForm = useForm({ name: '', areaAcres: '', productivityClass: 'medium', soilType: '' });
  const scoutForm = useForm({ note: '', category: 'pest', severity: 'medium' });
  const costForm = useForm({ label: '', amount: '', category: 'seed', perAcre: 'total', price: '' });
  const imgForm = useForm({ url: '', source: 'drone', kind: 'rgb', capturedAt: '' });
  const gridForm = useForm({ acresPerSample: '2.5', labPoint: 'S1', labPh: '', labOm: '' });
  const woForm = useForm({ operation: '', kind: 'spraying', scheduledFor: '', notes: '' });
  const profit = bench.profit;
  const soilBench = bench.soilAnalysis?.fieldId === selected?.id
    && selGrids.some((g) => g.id === bench.soilAnalysis?.gridId) ? bench.soilAnalysis : null;

  return (
    <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
      <Section title="Field records" sub="Domain field records — the basis for the map, counts and passes above.">
        <form className="grid grid-cols-2 gap-2" onSubmit={async (e) => {
          e.preventDefault();
          const res = await run('field-create', {
            name: fieldForm.form.name, acreage: optNum(fieldForm.form.acreage),
            currentCrop: fieldForm.form.currentCrop, soilType: fieldForm.form.soilType, ph: fieldForm.form.ph,
            lat: optNum(fieldForm.form.lat), lng: optNum(fieldForm.form.lng),
          }, `Field record saved: ${fieldForm.form.name}.`);
          if (res?.field?.id) { onSelect(res.field.id); fieldForm.setForm({ name: '', acreage: '', currentCrop: '', soilType: '', ph: '', lat: '', lng: '' }); }
        }}>
          <Lbl label="Field name"><input aria-label="New field name" className={inputCls} value={fieldForm.form.name} onChange={fieldForm.set('name')} required maxLength={60} placeholder="e.g. North 40" /></Lbl>
          <Lbl label="Acres"><input aria-label="New field acres" type="number" min="0" step="any" className={inputCls} value={fieldForm.form.acreage} onChange={fieldForm.set('acreage')} required /></Lbl>
          <Lbl label="Current crop"><input aria-label="New field crop" className={inputCls} value={fieldForm.form.currentCrop} onChange={fieldForm.set('currentCrop')} placeholder="corn, soybeans, wheat…" /></Lbl>
          <Lbl label="Soil type (recorded, optional)"><input aria-label="New field soil" className={inputCls} value={fieldForm.form.soilType} onChange={fieldForm.set('soilType')} placeholder="e.g. loam — blank stays unrecorded" /></Lbl>
          <Lbl label="Soil pH (from a soil test, optional)"><input aria-label="New field soil pH" type="number" min="3" max="10" step="0.1" className={inputCls} value={fieldForm.form.ph} onChange={fieldForm.set('ph')} placeholder="e.g. 6.5" /></Lbl>
          <Lbl label="Latitude (optional)"><input aria-label="New field latitude" type="number" step="any" className={inputCls} value={fieldForm.form.lat} onChange={fieldForm.set('lat')} placeholder="For weather basis" /></Lbl>
          <Lbl label="Longitude (optional)"><input aria-label="New field longitude" type="number" step="any" className={inputCls} value={fieldForm.form.lng} onChange={fieldForm.set('lng')} /></Lbl>
          <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}><Plus className="h-4 w-4" aria-hidden /> Add field record</button>
        </form>
        <ul className="mt-3 divide-y divide-stone-100">
          {board.fields.map((f) => (
            <li key={f.id} className="py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="min-h-11 font-medium underline-offset-2 hover:underline" onClick={() => onSelect(f.id)}>
                  {f.name} · {num(f.acreage, 1)} ac{f.currentCrop ? ` · ${f.currentCrop}` : ''}{f.ph != null ? ` · pH ${f.ph}` : ''}{f.lat != null && f.lng != null ? ` · ${num(f.lat, 3)}, ${num(f.lng, 3)}` : f.lat != null ? ` · lat ${num(f.lat, 3)} only, no longitude recorded` : f.lng != null ? ` · lng ${num(f.lng, 3)} only, no latitude recorded` : ' · no coordinates'}
                </button>
                <span className="flex items-center gap-1">
                  <button type="button" className={btnCls} aria-label={`Edit ${f.name}`} onClick={() => {
                    setEditingId(editingId === f.id ? null : f.id);
                    editForm.setForm({ name: f.name, acreage: String(f.acreage ?? ''), currentCrop: f.currentCrop || '', soilType: f.soilType || '', ph: f.ph != null ? String(f.ph) : '', lat: f.lat ?? '', lng: f.lng ?? '' });
                  }}>Edit</button>
                  <ArmDelete label={`Delete field ${f.name}`}
                    consequence={`Delete ${f.name} and its zones, passes, prescriptions, plans, work orders, costs and scouting pins?`}
                    onConfirm={() => void run('fieldrows-delete-field', { id: f.id }, `${f.name} and its child domain records were deleted together.`)} />
                </span>
              </div>
              {editingId === f.id && (
                <form className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-[color:var(--fr-well)] p-3" onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await run('field-update', {
                    id: f.id, name: editForm.form.name, acreage: optNum(editForm.form.acreage),
                    currentCrop: editForm.form.currentCrop, soilType: editForm.form.soilType, ph: editForm.form.ph,
                    lat: editForm.form.lat === '' ? null : Number(editForm.form.lat),
                    lng: editForm.form.lng === '' ? null : Number(editForm.form.lng),
                  }, `${editForm.form.name} updated.`);
                  if (res) setEditingId(null);
                }}>
                  <Lbl label="Name"><input aria-label="Edit field name" className={inputCls} value={editForm.form.name} onChange={editForm.set('name')} required /></Lbl>
                  <Lbl label="Acres"><input aria-label="Edit field acres" type="number" min="0" step="any" className={inputCls} value={editForm.form.acreage} onChange={editForm.set('acreage')} /></Lbl>
                  <Lbl label="Current crop"><input aria-label="Edit field crop" className={inputCls} value={editForm.form.currentCrop} onChange={editForm.set('currentCrop')} /></Lbl>
                  <Lbl label="Soil type"><input aria-label="Edit field soil" className={inputCls} value={editForm.form.soilType} onChange={editForm.set('soilType')} /></Lbl>
                  <Lbl label="Soil pH (blank clears)"><input aria-label="Edit field soil pH" type="number" min="3" max="10" step="0.1" className={inputCls} value={editForm.form.ph} onChange={editForm.set('ph')} /></Lbl>
                  <Lbl label="Latitude (blank clears)"><input aria-label="Edit field latitude" type="number" step="any" className={inputCls} value={editForm.form.lat} onChange={editForm.set('lat')} /></Lbl>
                  <Lbl label="Longitude (blank clears)"><input aria-label="Edit field longitude" type="number" step="any" className={inputCls} value={editForm.form.lng} onChange={editForm.set('lng')} /></Lbl>
                  <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Save field changes</button>
                </form>
              )}
            </li>
          ))}
          {!board.fields.length && <li className="py-2"><Empty>No domain field records yet.</Empty></li>}
        </ul>
        {legacyFields.isError && (
          <div className="mt-3 rounded-lg bg-[color:var(--fr-red-wash)] p-3 text-sm text-[color:var(--fr-red-ink)]" role="alert">
            <p>Legacy field records could not be loaded — the count is unknown, not zero.</p>
            <button type="button" className={`${btnCls} mt-2`} onClick={() => void legacyFields.refetch()}>Try again</button>
          </div>
        )}
        {legacyFields.items.length > 0 && (
          <div className="mt-3 rounded-lg bg-[color:var(--fr-amber-wash)] p-3 text-sm text-[color:var(--fr-amber-ink)]">
            <p className="font-medium">{legacyFields.items.length} older field record{legacyFields.items.length === 1 ? '' : 's'}</p>
            <p>These were saved before the map. They aren&apos;t on the map or in the acreage totals. Add the field again above to put it on the map, then delete the old one here.</p>
            <ul className="mt-1 space-y-1">
              {legacyFields.items.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{x.data.name || x.title}{x.data.acreage ? ` · ${x.data.acreage} ac` : ''}{x.data.currentCrop ? ` · ${x.data.currentCrop}` : ''}</span>
                  <ArmDelete label={`Delete older record ${x.data.name || x.title}`} consequence={`Delete the older record ${x.data.name || x.title}?`}
                    onConfirm={() => void legacyFields.remove(x.id)} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <Section title={selected ? `Zones, scouting & work — ${selected.name}` : 'Zones, scouting & work'}
        sub="Zones are your recorded management areas. Scouting pins are your observations. Work orders are plans until completed.">
        {!selected ? <Empty>Select or add a field first.</Empty> : (
          <>
            <h4 className="text-sm font-semibold">Zones ({selZones.length})</h4>
            <ul className="mt-1 space-y-1 text-sm">
              {selZones.map((z) => (
                <li key={z.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[color:var(--fr-well)] px-2 py-1">
                  <span>{z.name} · {num(z.areaAcres, 1)} ac · {z.productivityClass ? `${z.productivityClass} productivity (recorded)` : 'productivity not recorded'}{z.soilType ? ` · ${z.soilType}` : ''}</span>
                  <ArmDelete label={`Delete zone ${z.name}`} consequence={`Delete zone ${z.name}?`}
                    onConfirm={() => void run('zones-delete', { id: z.id }, `Zone ${z.name} deleted.`)} />
                </li>
              ))}
              {!selZones.length && <li className="text-[color:var(--fr-muted)]">No zones recorded for this field — the map shows no zone bands for it.</li>}
            </ul>
            <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
              e.preventDefault();
              const res = await run('zones-create', { fieldId: selected.id, name: zoneForm.form.name, areaAcres: optNum(zoneForm.form.areaAcres), productivityClass: zoneForm.form.productivityClass, soilType: zoneForm.form.soilType },
                `Zone ${zoneForm.form.name} recorded on ${selected.name}.`);
              if (res) zoneForm.setForm({ name: '', areaAcres: '', productivityClass: 'medium', soilType: '' });
            }}>
              <Lbl label="Zone name"><input aria-label="Zone name" className={inputCls} value={zoneForm.form.name} onChange={zoneForm.set('name')} required placeholder="Zone A" /></Lbl>
              <Lbl label="Zone acres"><input aria-label="Zone acres" type="number" min="0" step="any" className={inputCls} value={zoneForm.form.areaAcres} onChange={zoneForm.set('areaAcres')} /></Lbl>
              <Lbl label="Productivity class (your call)">
                <select aria-label="Zone productivity" className={inputCls} value={zoneForm.form.productivityClass} onChange={zoneForm.set('productivityClass')}>
                  <option value="high">high</option><option value="medium">medium</option><option value="low">low</option>
                </select>
              </Lbl>
              <Lbl label="Zone soil"><input aria-label="Zone soil" className={inputCls} value={zoneForm.form.soilType} onChange={zoneForm.set('soilType')} /></Lbl>
              <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Record zone</button>
            </form>

            <h4 className="mt-4 flex items-center gap-1.5 text-sm font-semibold"><Bug className="h-4 w-4" aria-hidden /> Scouting pins ({selScouts.length})</h4>
            <ul className="mt-1 space-y-1 text-sm">
              {selScouts.map((pin) => (
                <li key={pin.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[color:var(--fr-well)] px-2 py-1">
                  <span><strong className="capitalize">{pin.severity}</strong> · {pin.category} · {pin.note} <span className="text-[color:var(--fr-muted)]">({fmtDate(pin.createdAt)}{pin.lat != null && pin.lng != null ? ` · ${num(pin.lat, 3)}, ${num(pin.lng, 3)}` : pin.lat != null ? ` · lat ${num(pin.lat, 3)} only, no longitude recorded` : pin.lng != null ? ` · lng ${num(pin.lng, 3)} only, no latitude recorded` : ' · no coordinates recorded'})</span></span>
                  <ArmDelete label={`Delete scouting pin ${pin.note}`} consequence="Delete this scouting pin?"
                    onConfirm={() => void run('scout-delete', { id: pin.id }, 'Scouting pin deleted.')} />
                </li>
              ))}
              {!selScouts.length && <li className="text-[color:var(--fr-muted)]">No scouting observations recorded for this field.</li>}
            </ul>
            <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
              e.preventDefault();
              const res = await run('scout-add', { fieldId: selected.id, note: scoutForm.form.note, category: scoutForm.form.category, severity: scoutForm.form.severity },
                `Scouting pin recorded on ${selected.name}.`);
              if (res) scoutForm.setForm((f) => ({ ...f, note: '' }));
            }}>
              <div className="col-span-2"><Lbl label="Observation"><input aria-label="Scouting observation" className={inputCls} value={scoutForm.form.note} onChange={scoutForm.set('note')} required placeholder="What you saw, where in the field" /></Lbl></div>
              <Lbl label="Category">
                <select aria-label="Scouting category" className={inputCls} value={scoutForm.form.category} onChange={scoutForm.set('category')}>
                  {['pest', 'disease', 'weed', 'irrigation', 'growth', 'soil', 'other'].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </Lbl>
              <Lbl label="Severity (your call)">
                <select aria-label="Scouting severity" className={inputCls} value={scoutForm.form.severity} onChange={scoutForm.set('severity')}>
                  <option value="low">low</option><option value="medium">medium</option><option value="high">high</option>
                </select>
              </Lbl>
              <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Record scouting pin</button>
            </form>

            <h4 className="mt-4 text-sm font-semibold">Work orders ({board.workOrders.filter((o) => o.fieldId === selected.id).length} on this field · {board.counts.openWorkOrders} open farm-wide)</h4>
            <ul className="mt-1 space-y-1 text-sm">
              {board.workOrders.filter((o) => o.fieldId === selected.id).map((o) => (
                <li key={o.id} className="rounded bg-[color:var(--fr-well)] px-2 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span><strong>{o.operation}</strong> · {o.kind || 'kind not recorded'} · {o.status}{o.scheduledFor ? ` · scheduled ${fmtDate(o.scheduledFor)}` : ' · no date set'}{o.completedAt ? ` · completed ${fmtDate(o.completedAt)}` : ''}</span>
                    <span className="flex flex-wrap gap-1">
                      {o.status === 'scheduled' && (
                        <button type="button" disabled={busy} className={btnCls}
                          onClick={() => void run('work-orders-complete', { id: o.id }, `Work order completed: ${o.operation}. Completion is your record — log a pass separately for the map line.`)}>
                          Mark completed
                        </button>
                      )}
                      <button type="button" disabled={busy} className={btnCls} aria-label={`Send work order ${o.operation} to Calendar`}
                        onClick={async () => {
                          const res = await run('fieldrows-calendar-work-order', { workOrderId: o.id }, 'Work order sent to Calendar.');
                          if (res?.deduped) { /* notice replaced below via run success is generic; board shows calendarEventId */ }
                        }}>
                        <CalendarPlus className="h-4 w-4" aria-hidden /> {o.calendarEventId ? 'On Calendar (send again dedupes)' : 'Send to Calendar'}
                      </button>
                    </span>
                  </div>
                  {o.calendarEventId && <p className="mt-1 text-xs text-[color:var(--fr-muted)]">Calendar event {o.calendarEventId} · sent {fmtDate(o.calendarSentAt)}. The calendar entry carries the operation and field; completing work is recorded here.</p>}
                </li>
              ))}
              {!board.workOrders.some((o) => o.fieldId === selected.id) && <li className="text-[color:var(--fr-muted)]">No work orders for this field. A work order is a plan — it draws no pass line.</li>}
            </ul>
            <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
              e.preventDefault();
              const res = await run('work-orders-create', { fieldId: selected.id, operation: woForm.form.operation, kind: woForm.form.kind, scheduledFor: woForm.form.scheduledFor || undefined, notes: woForm.form.notes },
                `Work order scheduled on ${selected.name} — a plan, not a completed pass.`);
              if (res) woForm.setForm({ operation: '', kind: 'spraying', scheduledFor: '', notes: '' });
            }}>
              <Lbl label="Operation"><input aria-label="Work order operation" className={inputCls} value={woForm.form.operation} onChange={woForm.set('operation')} required placeholder="e.g. Sidedress pass" /></Lbl>
              <Lbl label="Kind">
                <select aria-label="Work order kind" className={inputCls} value={woForm.form.kind} onChange={woForm.set('kind')}>
                  {['planting', 'spraying', 'tillage', 'harvest', 'scouting', 'irrigation', 'fertilize'].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </Lbl>
              <Lbl label="Scheduled date"><input aria-label="Work order date" type="date" className={inputCls} value={woForm.form.scheduledFor} onChange={woForm.set('scheduledFor')} /></Lbl>
              <Lbl label="Notes"><input aria-label="Work order notes" className={inputCls} value={woForm.form.notes} onChange={woForm.set('notes')} /></Lbl>
              <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Schedule work order</button>
            </form>
          </>
        )}
      </Section>

      <Section title={selected ? `Soil, greenness & imagery — ${selected.name}` : 'Soil, greenness & imagery'}
        sub="A generated grid is a sampling plan. Lab results are records you import. The greenness proxy is modelled from weather archive data.">
        {!selected ? <Empty>Select or add a field first.</Empty> : (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || selected.lat == null} className={btnCls}
                onClick={() => void run('satellite-ndvi-fetch', { fieldId: selected.id, lat: selected.lat, lng: selected.lng },
                  'Greenness proxy computed from Open-Meteo archive drivers — modelled, not satellite imagery.')}>
                Compute greenness proxy (30-day weather archive)
              </button>
              {selected.lat == null && <span className="self-center text-sm text-[color:var(--fr-muted)]">Needs field coordinates first.</span>}
            </div>
            <ul className="mt-2 space-y-2 text-sm">
              {selGreenness.map((l) => (
                <li key={l.id} className="rounded bg-[color:var(--fr-well)] px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span><strong>Greenness proxy {num(l.latestIndex, 3)}</strong> latest · avg {num(l.avgIndex, 3)} · peak {num(l.peakIndex, 3)} over {l.windowDays} days · proxy class {l.proxyClass}</span>
                    <ArmDelete label="Delete greenness proxy layer" consequence="Delete this greenness proxy record?"
                      onConfirm={() => void run('satellite-ndvi-delete', { id: l.id }, 'Greenness proxy record deleted.')} />
                  </div>
                  <p className="mt-1 text-xs text-[color:var(--fr-muted)]">{l.sourceLabel} Computed {fmtDate(l.capturedAt)} for {num(l.lat, 3)}, {num(l.lng, 3)}. Formula: soil-moisture-led index scaled by temperature and radiation — a weather-driver estimate of canopy conditions, not a measured vegetation index and not a yield or health diagnosis.</p>
                  <div className="mt-2 flex h-10 items-end gap-[2px]" aria-hidden>
                    {(l.series || []).map((p: Rec) => (
                      <div key={p.date} title={`${p.date}: ${p.value}`} className="min-w-[3px] flex-1 rounded-t bg-[color:var(--fr-green-solid)]/70" style={{ height: `${Math.max(6, Number(p.value) * 100)}%` }} />
                    ))}
                  </div>
                </li>
              ))}
              {!selGreenness.length && <li className="text-[color:var(--fr-muted)]">No greenness proxy computed for this field. There is no satellite NDVI imagery in Field Rows — attached imagery below is your own linked record with its stated source.</li>}
            </ul>

            <h4 className="mt-4 flex items-center gap-1.5 text-sm font-semibold"><FlaskConical className="h-4 w-4" aria-hidden /> Soil sampling grids ({selGrids.length})</h4>
            <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
              e.preventDefault();
              await run('soil-grid-generate', { fieldId: selected.id, acresPerSample: optNum(gridForm.form.acresPerSample) },
                `Sampling grid generated for ${selected.name} — a plan of points to sample, with no soil values until lab results are imported.`);
            }}>
              <Lbl label="Acres per sample"><input aria-label="Acres per sample" type="number" min="0.5" max="40" step="any" className={`${inputCls} max-w-36`} value={gridForm.form.acresPerSample} onChange={gridForm.set('acresPerSample')} /></Lbl>
              <button type="submit" disabled={busy} className={btnCls}>Generate sampling grid</button>
            </form>
            <ul className="mt-2 space-y-2 text-sm">
              {selGrids.map((g) => (
                <li key={g.id} className="rounded bg-[color:var(--fr-well)] px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span><strong>{g.sampleCount} sampling points</strong> · 1 per {g.actualAcresPerSample ?? g.acresPerSample} ac{g.densityBasis ? ` (${g.densityBasis})` : ''} · generated {fmtDate(g.generatedAt)}
                      {g.pointsWithResults ? ` · lab results on ${g.pointsWithResults} point${g.pointsWithResults === 1 ? '' : 's'}` : ' · no lab results imported yet'}</span>
                    <ArmDelete label="Delete soil grid" consequence="Delete this sampling grid and its imported lab results?"
                      onConfirm={() => void run('soil-grid-delete', { id: g.id }, 'Soil grid deleted.')} />
                  </div>
                  {g.averages && Object.keys(g.averages).length > 0 && (
                    <p className="mt-1 text-[color:var(--fr-muted-2)]">Lab averages, each over the points carrying that field{g.averageCounts ? `: ${Object.entries(g.averages).map(([k, v]) => `${k} ${v} (n=${g.averageCounts[k] ?? '?'})`).join(' · ')}` : `: ${Object.entries(g.averages).map(([k, v]) => `${k} ${v}`).join(' · ')}`} (units as imported: pH, % organic matter, ppm){g.averagesBasis ? ` — ${g.averagesBasis}` : ''}.</p>
                  )}
                  <form className="mt-2 flex flex-wrap gap-2" onSubmit={async (e) => {
                    e.preventDefault();
                    await run('soil-grid-import-results', {
                      gridId: g.id,
                      results: [{ pointId: gridForm.form.labPoint, ph: optNum(gridForm.form.labPh), organicMatterPct: optNum(gridForm.form.labOm) }],
                    }, 'Lab result imported against the grid point — a record you entered, with its import date.');
                  }}>
                    <input aria-label="Lab point id" className={`${inputCls} max-w-24`} value={gridForm.form.labPoint} onChange={gridForm.set('labPoint')} />
                    <input aria-label="Lab pH" type="number" step="any" className={`${inputCls} max-w-28`} placeholder="pH" value={gridForm.form.labPh} onChange={gridForm.set('labPh')} />
                    <input aria-label="Lab organic matter percent" type="number" step="any" className={`${inputCls} max-w-36`} placeholder="Organic matter %" value={gridForm.form.labOm} onChange={gridForm.set('labOm')} />
                    <button type="submit" disabled={busy} className={btnCls}>Import lab result</button>
                  </form>
                  {g.averages && Object.keys(g.averages).length > 0 && (
                    <button type="button" className={`${btnCls} mt-2`} onClick={() => void benchRun('soilAnalysis', 'analyze-soil', {
                      fieldId: selected.id, gridId: g.id,
                      soilTests: [{ date: g.resultsImportedAt || g.generatedAt, ph: g.averages.ph, organicMatter: g.averages.organicMatterPct, n_ppm: g.averages.n_ppm, p_ppm: g.averages.p_ppm, k_ppm: g.averages.k_ppm, cec: g.averages.cec }],
                    })}>Compare lab averages to typical row-crop ranges</button>
                  )}
                </li>
              ))}
              {!selGrids.length && <li className="text-[color:var(--fr-muted)]">No sampling grid yet. Generating one needs field coordinates and acreage — it plans points, it does not measure soil.</li>}
            </ul>
            {soilBench && (
              <div className="mt-2 rounded-lg bg-[color:var(--fr-well)] p-3 text-sm">
                <p className="font-medium">Range comparison (typical Midwest row-crop ranges, from your imported lab averages)</p>
                <ul className="mt-1 space-y-1">
                  {Object.entries((soilBench.trends || {}) as Record<string, Rec>).map(([k, t]) => (
                    <li key={k} className="flex justify-between gap-2"><span>{k}</span><span>{t.latest ?? 'no data'} · {t.status}</span></li>
                  ))}
                </ul>
                <p className="mt-1 text-[color:var(--fr-muted-2)]">Amendment ideas from the bench are general information, not a prescription for this field: {(soilBench.recommendations || []).map((r: Rec) => r.action).join('; ') || 'none flagged'}. Confirm with your lab report, extension advice and local rules before applying anything.</p>
              </div>
            )}

            <h4 className="mt-4 text-sm font-semibold">Attached imagery records ({selImagery.length})</h4>
            <ul className="mt-1 space-y-1 text-sm">
              {selImagery.map((img) => (
                <li key={img.id} className="rounded bg-[color:var(--fr-well)] px-2 py-1">
                  <a className="underline" href={img.url} target="_blank" rel="noreferrer">{img.kind || 'kind not recorded'} imagery</a>
                  {' '}· source stated: {img.source || 'not recorded'} · captured {img.capturedAt ? fmtDate(img.capturedAt) : 'date not recorded'}{img.cloudCoverPct != null ? ` · cloud ${img.cloudCoverPct}% (stated)` : ''}
                  {img.notes ? ` · ${img.notes}` : ''}
                </li>
              ))}
              {!selImagery.length && <li className="text-[color:var(--fr-muted)]">No imagery attached. Attaching a link records your stated source and capture date — Field Rows does not fetch or verify the image.</li>}
            </ul>
            <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
              e.preventDefault();
              const res = await run('imagery-attach', { fieldId: selected.id, url: imgForm.form.url, source: imgForm.form.source, kind: imgForm.form.kind, capturedAt: imgForm.form.capturedAt || undefined },
                'Imagery link recorded with its stated source and date.');
              if (res) imgForm.setForm({ url: '', source: 'drone', kind: 'rgb', capturedAt: '' });
            }}>
              <div className="col-span-2"><Lbl label="Imagery URL"><input aria-label="Imagery URL" type="url" className={inputCls} value={imgForm.form.url} onChange={imgForm.set('url')} required placeholder="https://…" /></Lbl></div>
              <Lbl label="Stated source">
                <select aria-label="Imagery source" className={inputCls} value={imgForm.form.source} onChange={imgForm.set('source')}>
                  <option value="drone">drone</option><option value="satellite">satellite</option><option value="uav">uav</option><option value="handheld">handheld</option>
                </select>
              </Lbl>
              <Lbl label="Kind">
                <select aria-label="Imagery kind" className={inputCls} value={imgForm.form.kind} onChange={imgForm.set('kind')}>
                  {['rgb', 'ndvi', 'ndre', 'thermal', 'elevation', 'orthomosaic'].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </Lbl>
              <Lbl label="Capture date"><input aria-label="Imagery capture date" type="date" className={inputCls} value={imgForm.form.capturedAt} onChange={imgForm.set('capturedAt')} /></Lbl>
              <button type="submit" disabled={busy} className={btnCls}>Attach imagery record</button>
            </form>
          </>
        )}
      </Section>

      <Section title={selected ? `Costs & scenario — ${selected.name}` : 'Costs & scenario'}
        sub="Record-only money: your cost entries and a price you type. No sale, payout or market price is claimed.">
        {!selected ? <Empty>Select or add a field first.</Empty> : (
          <>
            <ul className="space-y-1 text-sm">
              {selCosts.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[color:var(--fr-well)] px-2 py-1">
                  <span>{e.label} · {e.category} · ${num(e.amount, 2)}{e.perAcre ? '/acre' : ' total'} · season {e.season}</span>
                  <ArmDelete label={`Delete cost ${e.label}`} consequence={`Delete cost entry ${e.label}?`}
                    onConfirm={() => void run('cost-entry-delete', { id: e.id }, 'Cost entry deleted.')} />
                </li>
              ))}
              {!selCosts.length && <li className="text-[color:var(--fr-muted)]">No cost entries for this field yet.</li>}
            </ul>
            <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
              e.preventDefault();
              const res = await run('cost-entry-add', {
                fieldId: selected.id, label: costForm.form.label, amount: optNum(costForm.form.amount),
                category: costForm.form.category, perAcre: costForm.form.perAcre === 'perAcre',
              }, `Cost recorded on ${selected.name} — a record only, nothing was paid through Concord.`);
              if (res) costForm.setForm((f) => ({ ...f, label: '', amount: '' }));
            }}>
              <Lbl label="Cost label"><input aria-label="Cost label" className={inputCls} value={costForm.form.label} onChange={costForm.set('label')} required placeholder="e.g. Seed" /></Lbl>
              <Lbl label="Amount ($)"><input aria-label="Cost amount" type="number" min="0" step="any" className={inputCls} value={costForm.form.amount} onChange={costForm.set('amount')} required /></Lbl>
              <Lbl label="Category">
                <select aria-label="Cost category" className={inputCls} value={costForm.form.category} onChange={costForm.set('category')}>
                  {['seed', 'fertilizer', 'chemical', 'fuel', 'labor', 'machinery', 'land', 'insurance', 'drying', 'other'].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </Lbl>
              <Lbl label="Basis">
                <select aria-label="Cost basis" className={inputCls} value={costForm.form.perAcre} onChange={costForm.set('perAcre')}>
                  <option value="total">field total</option><option value="perAcre">per acre</option>
                </select>
              </Lbl>
              <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Record cost</button>
            </form>
            <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
              e.preventDefault();
              await benchRun('profit', 'profit-analysis', { fieldId: selected.id, commodityPrice: optNum(costForm.form.price) });
            }}>
              <Lbl label="Scenario price ($/bu, you type it)"><input aria-label="Scenario price per bushel" type="number" min="0" step="any" required className={`${inputCls} max-w-48`} value={costForm.form.price} onChange={costForm.set('price')} placeholder="e.g. 4.50" /></Lbl>
              <button type="submit" disabled={busy} className={btnCls}>Run cost scenario</button>
            </form>
            {profit && profit.fieldId === selected.id && (
              <div className="mt-2 rounded-lg bg-[color:var(--fr-well)] p-3 text-sm">
                <p className="font-medium">Scenario at ${num(profit.commodityPrice, 2)}/bu — arithmetic on your records, not a sale or a forecast.</p>
                {profit.acreageBasis ? <p className="mt-1 text-[color:var(--fr-muted-2)]">Acreage basis: {profit.acreageBasis}.</p> : null}
                <ul className="mt-1 space-y-1">
                  <li className="flex justify-between"><span>Recorded harvest basis</span><span>{num(profit.totalBushels)} bu ({num(profit.yieldPerAcre, 1)} bu/ac over {num(profit.acreage, 1)} ac)</span></li>
                  <li className="flex justify-between"><span>Scenario gross</span><span>${num(profit.grossRevenue, 2)}</span></li>
                  <li className="flex justify-between"><span>Recorded costs</span><span>${num(profit.totalCost, 2)} (${num(profit.costPerAcre, 2)}/ac)</span></li>
                  <li className="flex justify-between font-semibold"><span>Scenario net</span><span>${num(profit.netProfit, 2)} (${num(profit.profitPerAcre, 2)}/ac)</span></li>
                  <li className="flex justify-between"><span>Breakeven price on these records</span><span>{profit.breakevenPrice != null ? `$${num(profit.breakevenPrice, 2)}/bu` : 'not computable — no recorded bushels'}</span></li>
                </ul>
                <p className="mt-1 text-xs text-[color:var(--fr-muted)]">Costs by category: {Object.entries(profit.costBreakdown || {}).map(([k, v]) => `${k} $${num(v as number, 2)}`).join(' · ') || 'none recorded'}. Missing costs make the net look better than reality — the scenario is only as complete as your entries.</p>
              </div>
            )}
            <p className="mt-2 text-xs text-[color:var(--fr-muted)]">Accounting costs connection is link-only from Field Rows — nothing transfers until a populated, deduped handoff exists. <Link className="underline" href="/lenses/accounting">Open Accounting</Link></p>
          </>
        )}
      </Section>
    </div>
  );
}

interface SpecField { key: string; label: string; type?: 'text' | 'number' | 'date' | 'select'; options?: string[]; placeholder?: string }
function RecordRoom({ title, sub, store, typeName, specs, summary, statusWords }: {
  title: string; sub: string;
  store: ReturnType<typeof useLensData<AgricultureArtifact>>;
  typeName: AgricultureArtifact['type']; specs: SpecField[];
  summary: (d: AgricultureArtifact) => string;
  statusWords?: { value: string; label: string }[];
}) {
  const [form, setForm] = useState<Rec>({});
  const [editing, setEditing] = useState<LensItem<AgricultureArtifact> | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const set = (k: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const payload = (): AgricultureArtifact => {
    const d: Rec = {
      name: String(form.name || '').trim(), type: typeName,
      status: form.status || statusWords?.[0]?.value || 'planned',
      description: String(form.description || ''), notes: String(form.notes || ''),
    };
    for (const s of specs) {
      const v = form[s.key];
      if (v === undefined || v === '') continue;
      d[s.key] = s.type === 'number' ? Number(v) : v;
    }
    return d as AgricultureArtifact;
  };
  return (
    <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      <Section title={editing ? `Edit ${title.toLowerCase()} record` : `Add ${title.toLowerCase()} record`} sub={sub}>
        {msg && <p role="status" className="mb-2 rounded-lg bg-[color:var(--fr-green-wash)] px-3 py-2 text-sm text-[color:var(--fr-green-ink)]">{msg}</p>}
        {err && <p role="alert" className="mb-2 rounded-lg bg-[color:var(--fr-red-wash)] px-3 py-2 text-sm text-[color:var(--fr-red-ink)]">{err}</p>}
        <form className="grid grid-cols-2 gap-2" onSubmit={async (e) => {
          e.preventDefault(); setMsg(''); setErr('');
          const d = payload();
          if (!d.name) { setErr('A name is required — records are never created nameless.'); return; }
          try {
            if (editing) { await store.update(editing.id, { title: d.name, data: d }); setMsg(`${d.name} updated.`); }
            else { await store.create({ title: d.name, data: d }); setMsg(`${d.name} recorded.`); }
            setForm({}); setEditing(null);
          } catch { setErr('That record could not be saved. Nothing was changed.'); }
        }}>
          <div className="col-span-2"><Lbl label="Name"><input aria-label={`${title} record name`} className={inputCls} value={form.name || ''} onChange={set('name')} required /></Lbl></div>
          {statusWords && (
            <Lbl label="Status (your record)">
              <select aria-label={`${title} status`} className={inputCls} value={form.status || statusWords[0].value} onChange={set('status')}>
                {statusWords.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </Lbl>
          )}
          {specs.map((s) => (
            <Lbl key={s.key} label={s.label}>
              {s.type === 'select' ? (
                <select aria-label={s.label} className={inputCls} value={form[s.key] || s.options?.[0] || ''} onChange={set(s.key)}>
                  {(s.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input aria-label={s.label} type={s.type || 'text'} step={s.type === 'number' ? 'any' : undefined}
                  className={inputCls} value={form[s.key] || ''} onChange={set(s.key)} placeholder={s.placeholder} />
              )}
            </Lbl>
          ))}
          <div className="col-span-2"><Lbl label="Notes"><input aria-label={`${title} notes`} className={inputCls} value={form.notes || ''} onChange={set('notes')} /></Lbl></div>
          <button type="submit" className={`${btnCls} col-span-2`}>{editing ? 'Save changes' : `Record ${title.toLowerCase()}`}</button>
          {editing && <button type="button" className={`${btnCls} col-span-2`} onClick={() => { setEditing(null); setForm({}); }}>Cancel edit</button>}
        </form>
        <p className="mt-2 text-xs text-[color:var(--fr-muted)]">Blank numbers stay absent — Field Rows never stores an invented 0 for a value you did not enter.</p>
      </Section>
      <Section title={`${title} records (${store.isError ? 'count unknown' : store.items.length})`} sub="Generic artifact basis — preserved from the older Farm Desk and kept separate from domain counts.">
        {store.isSample ? <p className="mb-2 rounded-lg bg-[color:var(--fr-amber-wash)] px-3 py-2 text-sm text-[color:var(--fr-amber-ink)]">Sample records are shown below — they are not your farm records.</p> : null}
        {store.isError ? (
          <div className="text-sm text-[color:var(--fr-red-ink)]" role="alert">
            <p>{title} records could not be loaded — this room is not empty, the count is unknown. Nothing was changed.</p>
            <button type="button" className={`${btnCls} mt-2`} onClick={() => void store.refetch()}>Try again</button>
          </div>
        ) : store.isLoading ? <p className="text-sm text-[color:var(--fr-muted)]">Loading records…</p> : (
          <ul className="divide-y divide-stone-100">
            {store.items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0">
                  <strong>{item.data.name || item.title}</strong>
                  <span className="block text-[color:var(--fr-muted-2)]">{summary(item.data)}</span>
                  {item.data.notes ? <span className="block text-[color:var(--fr-muted)]">{item.data.notes}</span> : null}
                </span>
                <span className="flex items-center gap-1">
                  <button type="button" className={btnCls} aria-label={`Edit ${item.data.name || item.title}`} onClick={() => {
                    setEditing(item);
                    const f: Rec = { name: item.data.name || item.title, status: item.data.status, notes: item.data.notes || '' };
                    for (const s of specs) f[s.key] = (item.data as Rec)[s.key] ?? '';
                    setForm(f);
                  }}>Edit</button>
                  <ArmDelete label={`Delete ${item.data.name || item.title}`} consequence={`Delete record ${item.data.name || item.title}?`}
                    onConfirm={() => { void store.remove(item.id).then(() => setMsg('Record deleted.')).catch(() => setErr('Delete failed — record kept.')); }} />
                </span>
              </li>
            ))}
            {!store.items.length && <li className="py-2"><Empty>No {title.toLowerCase()} records yet. Add the first one — an honest empty room beats invented rows.</Empty></li>}
          </ul>
        )}
      </Section>
    </div>
  );
}

function CropsRoom({ board, crops, busy, run, bench, benchRun }: {
  board: Board; crops: ReturnType<typeof useLensData<AgricultureArtifact>>;
  busy: boolean; run: RunFn; bench: Record<string, Rec | null>; benchRun: BenchFn;
}) {
  const planForm = useForm({ soilType: '', lastCrop: '', plantDate: '', avgTempC: '', observation: '', obsCrop: '' });
  const trialForm = useForm({ trialName: '', hybrid: '', brand: '', yieldPerAcre: '', moisturePct: '', replicate: '1' });
  const plan = bench.cropPlan; const season = bench.seasonTrack; const pest = bench.pest;
  return (
    <>
      <RecordRoom title="Crop" typeName="Crop" store={crops}
        sub="Crop cycle records: variety, field name as you wrote it, dates and your yield expectation (labelled an estimate wherever shown)."
        statusWords={[
          { value: 'planned', label: 'Planned' }, { value: 'planted', label: 'Planted' },
          { value: 'growing', label: 'Growing' }, { value: 'ready', label: 'Ready' }, { value: 'harvested', label: 'Harvested' },
        ]}
        specs={[
          { key: 'variety', label: 'Variety / hybrid' }, { key: 'fieldName', label: 'Field name (as recorded)' },
          { key: 'plantDate', label: 'Plant date', type: 'date' }, { key: 'expectedHarvest', label: 'Expected harvest', type: 'date' },
          { key: 'seedSource', label: 'Seed source' }, { key: 'rowSpacing', label: 'Row spacing' },
          { key: 'estimatedYield', label: 'Your yield expectation', type: 'number' }, { key: 'yieldUnit', label: 'Yield unit', placeholder: 'bu/ac' },
          { key: 'pestPressure', label: 'Pest pressure (your note)' },
        ]}
        summary={(d) => [d.status, d.variety, d.fieldName ? `on ${d.fieldName}` : null,
          d.plantDate ? `planted ${fmtDate(d.plantDate)}` : null,
          d.estimatedYield != null ? `your expectation ${d.estimatedYield} ${d.yieldUnit || ''} (estimate, not measured)` : null].filter(Boolean).join(' · ')} />

      <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
        <Section title="Planting passes logged" sub="Domain pass records — these draw the map lines. Log new passes from a selected field in the Fields room.">
          <ul className="space-y-1 text-sm">
            {board.plantingPasses.map((p) => {
              const f = board.fields.find((x) => x.id === p.fieldId);
              return <li key={p.id} className="rounded bg-[color:var(--fr-well)] px-2 py-1">{fmtDate(p.plantedAt)} · {p.crop}{p.variety ? ` ${p.variety}` : ''} on {f?.name || 'a deleted field'} · {num(p.acresPlanted, 1)} ac{p.seedingRate ? ` · ${num(p.seedingRate)} ${p.seedingRateUnit}` : ''}</li>;
            })}
            {!board.plantingPasses.length && <li className="text-[color:var(--fr-muted)]">No planting passes logged yet.</li>}
          </ul>
        </Section>

        <Section title="Rotation & season benches" sub="Simple table models with their basis stated — planning aids, not agronomic prescriptions.">
          <form className="grid grid-cols-2 gap-2" onSubmit={async (e) => {
            e.preventDefault();
            await benchRun('cropPlan', 'plan-crop', {
              soilType: planForm.form.soilType,
              history: planForm.form.lastCrop ? [{ crop: planForm.form.lastCrop }] : [],
            });
          }}>
            <Lbl label="Soil type"><input aria-label="Plan soil type" className={inputCls} value={planForm.form.soilType} onChange={planForm.set('soilType')} required placeholder="sand / clay / loam / silt" /></Lbl>
            <Lbl label="Last crop grown"><input aria-label="Plan last crop" className={inputCls} value={planForm.form.lastCrop} onChange={planForm.set('lastCrop')} required placeholder="corn / soybeans / wheat / alfalfa" /></Lbl>
            <button type="submit" className={`${btnCls} col-span-2`}>Rank next-crop options (Midwest rotation table)</button>
          </form>
          {plan && (
            <div className="mt-2 rounded-lg bg-[color:var(--fr-well)] p-3 text-sm">
              <p>Table ranking after {plan.lastCrop} on {plan.field?.soilType}: {(plan.candidates || []).map((x: Rec) => `${x.crop} (soil ${x.soilFit}, rotation ${x.historyAvoidance})`).join(' · ')}.</p>
              <p className="mt-1">Top-ranked {plan.recommended}: typical window {plan.plantingWindow?.start}–{plan.plantingWindow?.end}, yield band {plan.expectedYield?.low}–{plan.expectedYield?.high} {plan.expectedYield?.unit}. Bands are generic table values, not a promise for your field or season.</p>
            </div>
          )}
          <form className="mt-3 grid grid-cols-2 gap-2" onSubmit={async (e) => {
            e.preventDefault();
            await benchRun('seasonTrack', 'track-season', {
              crop: planForm.form.obsCrop, plantDate: planForm.form.plantDate,
              avgTempC: optNum(planForm.form.avgTempC),
            });
          }}>
            <Lbl label="Crop"><input aria-label="Season crop" className={inputCls} value={planForm.form.obsCrop} onChange={planForm.set('obsCrop')} required placeholder="corn / soybeans / wheat / alfalfa" /></Lbl>
            <Lbl label="Plant date"><input aria-label="Season plant date" type="date" className={inputCls} value={planForm.form.plantDate} onChange={planForm.set('plantDate')} required /></Lbl>
            <Lbl label="Mean daily temp since planting (°C, you supply it)"><input aria-label="Season mean temp C" type="number" step="any" className={inputCls} value={planForm.form.avgTempC} onChange={planForm.set('avgTempC')} required /></Lbl>
            <button type="submit" className={btnCls}>Estimate growth stage (GDD model)</button>
          </form>
          {season && (
            <p className="mt-2 rounded-lg bg-[color:var(--fr-well)] p-3 text-sm">
              Model estimate: {season.cropCycle?.crop} at {season.gddToDate} growing degree-days over {season.cropCycle?.daysElapsed} days — {season.stage} stage, {season.pctThroughCycle}% through the modelled cycle.
              Basis: your plant date and mean temperature against fixed GDD thresholds. It is not an observed growth stage — scout the field for that.
            </p>
          )}
          <form className="mt-3 grid grid-cols-2 gap-2" onSubmit={async (e) => {
            e.preventDefault();
            await benchRun('pest', 'identify-pest', { observation: planForm.form.observation, crop: planForm.form.obsCrop });
          }}>
            <div className="col-span-2"><Lbl label="Scouting observation (symptoms you saw)"><input aria-label="Pest observation" className={inputCls} value={planForm.form.observation} onChange={planForm.set('observation')} required placeholder="e.g. aphids, sticky leaves, yellowing" /></Lbl></div>
            <Lbl label="Crop observed"><input aria-label="Pest crop" className={inputCls} value={planForm.form.obsCrop} onChange={planForm.set('obsCrop')} required placeholder="corn / soybeans / wheat / alfalfa" /></Lbl>
            <button type="submit" className={`${btnCls} col-span-2`}>Find possible matches (keyword library)</button>
          </form>
          {pest && (
            <div className="mt-2 rounded-lg bg-[color:var(--fr-amber-wash)] p-3 text-sm text-[color:var(--fr-amber-ink)]">
              <p className="font-medium">Possible matches from your words — not a diagnosis.</p>
              <ul className="mt-1 list-disc pl-5">
                {(pest.candidates || []).filter((x: Rec) => x.confidence > 0).map((x: Rec) => (
                  <li key={x.name}>{x.name} — keyword overlap {Math.round(x.confidence * 100)}% ({x.hits} matched words)</li>
                ))}
                {!(pest.candidates || []).some((x: Rec) => x.confidence > 0) && <li>No library entry matched those words.</li>}
              </ul>
              <p className="mt-1">Field Rows deliberately does not turn a keyword match into a chemical recommendation. Confirm with a sample/photo and your county extension or agronomist, and follow product labels and local rules for any treatment decision.</p>
            </div>
          )}
        </Section>

        <Section title="Seed trial entries" sub="Measured yields you recorded per hybrid and replicate — the comparison in the Fields room ranks these records.">
          <form className="grid grid-cols-2 gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const res = await run('trial-entry-add', {
              trialName: trialForm.form.trialName, hybrid: trialForm.form.hybrid, brand: trialForm.form.brand,
              yieldPerAcre: optNum(trialForm.form.yieldPerAcre), moisturePct: optNum(trialForm.form.moisturePct),
              replicate: trialForm.form.replicate,
            }, `Trial entry recorded: ${trialForm.form.hybrid} in ${trialForm.form.trialName}.`);
            if (res) trialForm.setForm((f) => ({ ...f, hybrid: '', yieldPerAcre: '', moisturePct: '' }));
          }}>
            <Lbl label="Trial name"><input aria-label="Trial name" className={inputCls} value={trialForm.form.trialName} onChange={trialForm.set('trialName')} required placeholder="e.g. 2026 corn trial" /></Lbl>
            <Lbl label="Hybrid"><input aria-label="Trial hybrid" className={inputCls} value={trialForm.form.hybrid} onChange={trialForm.set('hybrid')} required /></Lbl>
            <Lbl label="Brand"><input aria-label="Trial brand" className={inputCls} value={trialForm.form.brand} onChange={trialForm.set('brand')} /></Lbl>
            <Lbl label="Measured yield (bu/ac)"><input aria-label="Trial yield" type="number" min="0" step="any" className={inputCls} value={trialForm.form.yieldPerAcre} onChange={trialForm.set('yieldPerAcre')} required /></Lbl>
            <Lbl label="Moisture % (if measured)"><input aria-label="Trial moisture" type="number" min="0" step="any" className={inputCls} value={trialForm.form.moisturePct} onChange={trialForm.set('moisturePct')} /></Lbl>
            <Lbl label="Replicate"><input aria-label="Trial replicate" className={inputCls} value={trialForm.form.replicate} onChange={trialForm.set('replicate')} /></Lbl>
            <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Record trial entry</button>
          </form>
          <ul className="mt-2 space-y-1 text-sm">
            {board.trialEntries.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[color:var(--fr-well)] px-2 py-1">
                <span>{t.trialName} · {t.hybrid}{t.brand ? ` (${t.brand})` : ''} · rep {t.replicate} · {num(t.yieldPerAcre, 1)} bu/ac{t.moisturePct != null ? ` · ${num(t.moisturePct, 1)}% moisture` : ''}</span>
                <ArmDelete label={`Delete trial entry ${t.hybrid}`} consequence={`Delete trial entry ${t.hybrid}?`}
                  onConfirm={() => void run('trial-entry-delete', { id: t.id }, 'Trial entry deleted.')} />
              </li>
            ))}
            {!board.trialEntries.length && <li className="text-[color:var(--fr-muted)]">No trial entries recorded yet.</li>}
          </ul>
        </Section>
      </div>
    </>
  );
}

function LivestockRoom({ animals }: { animals: ReturnType<typeof useLensData<AgricultureArtifact>> }) {
  const head = animals.items.reduce((s, a) => s + (Number(a.data.headCount) || 0), 0);
  const missingHead = animals.items.filter((a) => a.data.headCount == null).length;
  return (
    <>
      <p className="mt-3 rounded-xl border border-[color:var(--fr-line)] bg-[color:var(--fr-card)] px-4 py-3 text-sm">
        {animals.isError
          ? <strong>Livestock count unknown — records could not be loaded</strong>
          : <><strong>{num(head)} head</strong> across {animals.items.length} recorded group{animals.items.length === 1 ? '' : 's'}</>}
        {missingHead ? ` — ${missingHead} group${missingHead === 1 ? ' has' : 's have'} no head count on file, so the total is a floor, not a census.` : ' (sum of head counts on file).'}
        {' '}Vet and feed entries are your records, not veterinary advice.
      </p>
      <RecordRoom title="Livestock" typeName="Animal" store={animals}
        sub="Animal group records: species, head count, pasture, vet dates and feed as you recorded them."
        specs={[
          { key: 'species', label: 'Species', type: 'select', options: ['Cattle', 'Poultry', 'Swine', 'Sheep', 'Goats', 'Horses', 'Bees', 'Other'] },
          { key: 'breed', label: 'Breed' }, { key: 'headCount', label: 'Head count', type: 'number' },
          { key: 'pasture', label: 'Pasture / location' },
          { key: 'lastVetVisit', label: 'Last vet visit', type: 'date' }, { key: 'nextVetVisit', label: 'Next vet visit (planned)', type: 'date' },
          { key: 'feedType', label: 'Feed type' }, { key: 'weightAvg', label: 'Average weight (your unit in notes)', type: 'number' },
        ]}
        summary={(d) => [d.species, d.breed, d.headCount != null ? `${d.headCount} head` : 'head count not recorded',
          d.pasture, d.nextVetVisit ? `next vet visit on file ${fmtDate(d.nextVetVisit)}` : null,
          d.feedType ? `feed: ${d.feedType}` : null].filter(Boolean).join(' · ')} />
    </>
  );
}

function EquipmentRoom({ board, legacyEquipment, busy, run }: {
  board: Board; legacyEquipment: ReturnType<typeof useLensData<AgricultureArtifact>>;
  busy: boolean; run: RunFn;
}) {
  const eqForm = useForm({ name: '', kind: 'tractor', make: '', model: '', year: '', hoursEngine: '' });
  const telForm = useForm({ equipmentId: '', fuelLevelPct: '', defLevelPct: '', speedMph: '', hoursEngine: '', status: 'idle' });
  const mixForm = useForm({ name: '', components: '', carrierGalPerAcre: '10' });
  const importForm = useForm({ equipmentId: '', rows: '' });
  const [importErr, setImportErr] = useState('');
  return (
    <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
      <Section title={`Machines (${board.equipment.length})`}
        sub="Domain equipment records. Fuel/DEF/speed show only after a recorded update or import — a new machine's levels are unknown, never a default 100%.">
        <ul className="space-y-2 text-sm">
          {board.equipment.map((eq) => (
            <li key={eq.id} className="rounded-xl bg-[color:var(--fr-well)] px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><strong>{eq.name}</strong> · {eq.kind || 'kind not recorded'}{eq.make || eq.model ? ` · ${eq.make} ${eq.model}` : ''}{eq.year ? ` · ${eq.year}` : ''} · {eq.hoursEngine != null ? `${num(eq.hoursEngine, 1)} engine hours recorded` : 'engine hours not recorded'}</span>
                <ArmDelete label={`Delete equipment ${eq.name}`} consequence={`Delete machine record ${eq.name}? Work orders naming it keep their text.`}
                  onConfirm={() => void run('equipment-delete', { id: eq.id }, `Machine record ${eq.name} deleted.`)} />
              </div>
              {eq.hasTelemetry ? (
                <p className="mt-1 text-[color:var(--fr-muted-2)]">
                  Last recorded update {new Date(eq.telemetryUpdatedAt).toLocaleString('en-US')}: status {eq.status}
                  {eq.fuelLevelPct != null ? ` · fuel ${num(eq.fuelLevelPct)}%` : ''}
                  {eq.defLevelPct != null ? ` · DEF ${num(eq.defLevelPct)}%` : ''}
                  {eq.speedMph != null ? ` · speed ${num(eq.speedMph, 1)} mph at update` : ''}
                  {eq.lat != null && eq.lng != null ? ` · ${num(eq.lat, 3)}, ${num(eq.lng, 3)}` : eq.lat != null ? ` · lat ${num(eq.lat, 3)} only (no longitude recorded as current — no position pair claimed)` : eq.lng != null ? ` · lng ${num(eq.lng, 3)} only (no latitude recorded as current — no position pair claimed)` : ''}
                  {eq.coordinateBasis ? <span className="block text-xs">{eq.coordinateBasis}</span> : null}
                  <span className="block text-xs">{eq.telemetryBasis}</span>
                </p>
              ) : (
                <p className="mt-1 font-medium text-[color:var(--fr-amber-ink)]">No telemetry recorded yet — fuel, DEF, speed and position are unknown for this machine.</p>
              )}
            </li>
          ))}
          {!board.equipment.length && <li className="text-[color:var(--fr-muted)]">No machines recorded yet.</li>}
        </ul>
        <form className="mt-3 grid grid-cols-2 gap-2" onSubmit={async (e) => {
          e.preventDefault();
          const res = await run('equipment-add', {
            name: eqForm.form.name, kind: eqForm.form.kind, make: eqForm.form.make, model: eqForm.form.model,
            year: optNum(eqForm.form.year), hoursEngine: optNum(eqForm.form.hoursEngine),
          }, `Machine recorded: ${eqForm.form.name}. Its telemetry levels stay unknown until you record an update.`);
          if (res) eqForm.setForm({ name: '', kind: 'tractor', make: '', model: '', year: '', hoursEngine: '' });
        }}>
          <Lbl label="Machine name"><input aria-label="Equipment name" className={inputCls} value={eqForm.form.name} onChange={eqForm.set('name')} required placeholder="e.g. TEST Tractor 1" /></Lbl>
          <Lbl label="Kind">
            <select aria-label="Equipment kind" className={inputCls} value={eqForm.form.kind} onChange={eqForm.set('kind')}>
              {['tractor', 'combine', 'sprayer', 'planter', 'tillage', 'harvester', 'spreader', 'drone'].map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </Lbl>
          <Lbl label="Make"><input aria-label="Equipment make" className={inputCls} value={eqForm.form.make} onChange={eqForm.set('make')} /></Lbl>
          <Lbl label="Model"><input aria-label="Equipment model" className={inputCls} value={eqForm.form.model} onChange={eqForm.set('model')} /></Lbl>
          <Lbl label="Year"><input aria-label="Equipment year" type="number" className={inputCls} value={eqForm.form.year} onChange={eqForm.set('year')} /></Lbl>
          <Lbl label="Engine hours (read off the meter)"><input aria-label="Equipment hours" type="number" min="0" step="any" className={inputCls} value={eqForm.form.hoursEngine} onChange={eqForm.set('hoursEngine')} /></Lbl>
          <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}><Tractor className="h-4 w-4" aria-hidden /> Record machine</button>
        </form>
        {legacyEquipment.isError && (
          <div className="mt-3 rounded-lg bg-[color:var(--fr-red-wash)] p-3 text-sm text-[color:var(--fr-red-ink)]" role="alert">
            <p>Legacy equipment records could not be loaded — the count is unknown, not zero.</p>
            <button type="button" className={`${btnCls} mt-2`} onClick={() => void legacyEquipment.refetch()}>Try again</button>
          </div>
        )}
        {legacyEquipment.items.length > 0 && (
          <div className="mt-3 rounded-lg bg-[color:var(--fr-amber-wash)] p-3 text-sm text-[color:var(--fr-amber-ink)]">
            <p className="font-medium">{legacyEquipment.items.length} legacy equipment record{legacyEquipment.items.length === 1 ? '' : 's'} (generic basis, not counted above)</p>
            <ul className="mt-1 list-disc pl-5">
              {legacyEquipment.items.map((x) => <li key={x.id}>{x.data.name || x.title}{x.data.equipmentType ? ` · ${x.data.equipmentType}` : ''}{x.data.condition ? ` · condition ${x.data.condition} (recorded)` : ''}{x.data.nextService ? ` · next service on file ${fmtDate(x.data.nextService)}` : ''}</li>)}
            </ul>
          </div>
        )}
      </Section>

      <div className="min-w-0 space-y-3">
        <Section title="Record a telemetry update" sub="A manual record with a timestamp — labelled as such, never a live GPS or machine feed.">
          <form className="grid grid-cols-2 gap-2" onSubmit={async (e) => {
            e.preventDefault();
            await run('equipment-update-telemetry', {
              id: telForm.form.equipmentId || board.equipment[0]?.id,
              fuelLevelPct: optNum(telForm.form.fuelLevelPct), defLevelPct: optNum(telForm.form.defLevelPct),
              speedMph: optNum(telForm.form.speedMph), hoursEngine: optNum(telForm.form.hoursEngine),
              status: telForm.form.status,
            }, 'Telemetry update recorded with its timestamp — a manual record, not a live feed.');
          }}>
            <Lbl label="Machine">
              <select aria-label="Telemetry machine" className={inputCls} value={telForm.form.equipmentId || board.equipment[0]?.id || ''} onChange={telForm.set('equipmentId')} required>
                {board.equipment.map((eq) => <option key={eq.id} value={eq.id}>{eq.name}</option>)}
              </select>
            </Lbl>
            <Lbl label="Status">
              <select aria-label="Telemetry status" className={inputCls} value={telForm.form.status} onChange={telForm.set('status')}>
                {['idle', 'working', 'transporting', 'maintenance', 'offline'].map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </Lbl>
            <Lbl label="Fuel % (read off gauge)"><input aria-label="Fuel percent" type="number" min="0" max="100" step="any" className={inputCls} value={telForm.form.fuelLevelPct} onChange={telForm.set('fuelLevelPct')} /></Lbl>
            <Lbl label="DEF %"><input aria-label="DEF percent" type="number" min="0" max="100" step="any" className={inputCls} value={telForm.form.defLevelPct} onChange={telForm.set('defLevelPct')} /></Lbl>
            <Lbl label="Speed mph"><input aria-label="Speed mph" type="number" min="0" step="any" className={inputCls} value={telForm.form.speedMph} onChange={telForm.set('speedMph')} /></Lbl>
            <Lbl label="Engine hours"><input aria-label="Telemetry hours" type="number" min="0" step="any" className={inputCls} value={telForm.form.hoursEngine} onChange={telForm.set('hoursEngine')} /></Lbl>
            <button type="submit" disabled={busy || !board.equipment.length} className={`${btnCls} col-span-2`}>Record update</button>
          </form>
          <form className="mt-3 space-y-2" onSubmit={async (e) => {
            e.preventDefault(); setImportErr('');
            let rows: unknown;
            try { rows = JSON.parse(importForm.form.rows); } catch { setImportErr('Telemetry rows must be a JSON array — nothing was imported.'); return; }
            if (!Array.isArray(rows)) { setImportErr('Telemetry rows must be a JSON array — nothing was imported.'); return; }
            await run('telemetry-import', { equipmentId: importForm.form.equipmentId || board.equipment[0]?.id, rows, protocol: 'csv' },
              'Telemetry batch imported and recorded as an import — the sync list below is its provenance, not a live connection.');
          }}>
            <Lbl label="Import telemetry batch (JSON array of rows you exported)">
              <textarea aria-label="Telemetry rows JSON" className={`${inputCls} min-h-20`} value={importForm.form.rows} onChange={importForm.set('rows')}
                placeholder='[{"fuelLevelPct": 63, "engineHours": 1204, "speedMph": 0}]' />
            </Lbl>
            {importErr && <p role="alert" className="text-sm text-[color:var(--fr-red-ink)]">{importErr}</p>}
            <button type="submit" disabled={busy || !board.equipment.length} className={btnCls}>Import batch for selected machine</button>
          </form>
          <ul className="mt-2 space-y-1 text-sm text-[color:var(--fr-muted-2)]">
            {board.telemetrySyncs.slice(0, 5).map((s) => {
              const eq = board.equipment.find((x) => x.id === s.equipmentId);
              return <li key={s.id}>Imported {fmtDate(s.importedAt)} · {eq?.name || 'machine'} · {s.rowsApplied}/{s.rowsReceived} rows applied{s.rowsRejected ? ` · ${s.rowsRejected} rejected` : ''}{s.rowsStale ? ` · ${s.rowsStale} stale (older than the recorded state — not applied${s.staleAreaWorkedAcres ? `, ${num(s.staleAreaWorkedAcres, 2)} ac stale area excluded` : ', area not counted'})` : ''}{s.rowsDuplicate ? ` · ${s.rowsDuplicate} duplicate (already applied — not counted again${s.duplicateAreaWorkedAcres ? `, ${num(s.duplicateAreaWorkedAcres, 2)} ac duplicate area excluded` : ''})` : ''}{s.areaDuplicateRows ? ` · ${s.areaDuplicateRows} enriched-duplicate area row(s) counted once${s.duplicateAreaWorkedAcres ? ` (${num(s.duplicateAreaWorkedAcres, 2)} ac duplicate area excluded)` : ''}` : ''}{s.aliasConflictRows ? ` · ${s.aliasConflictRows} row(s) with alias conflicts dropped and named (${(s.aliasConflicts || []).join(', ')})` : ''}{s.areaWorkedAcres != null ? ` · area counted ${num(s.areaWorkedAcres, 2)} ac (applied rows only)` : ''} · protocol stated: {s.protocol || 'not stated'}</li>;
            })}
            {!board.telemetrySyncs.length && <li>No telemetry imports recorded.</li>}
          </ul>
        </Section>

        <Section title="Tank mixes" sub="Your mix records. Compatibility is never inferred from a component count — labels govern.">
          <ul className="space-y-1 text-sm">
            {board.tankMixes.map((m) => (
              <li key={m.id} className="rounded bg-[color:var(--fr-well)] px-2 py-1">
                <strong>{m.name}</strong> · {(m.components || []).map((x: Rec) => `${x.name || x.product || 'component'}${x.rate ? ` ${x.rate}` : ''}`).join(' + ')}
                {m.carrierGalPerAcre != null ? ` · carrier ${m.carrierGalPerAcre} gal/ac` : ' · carrier not recorded'}
                {m.totalCostPerAcre != null ? ` · recorded component cost $${num(m.totalCostPerAcre, 2)}/ac` : ' · component cost not recorded'}
                <span className="block text-xs text-[color:var(--fr-amber-ink)]">{m.compatibility}</span>
              </li>
            ))}
            {!board.tankMixes.length && <li className="text-[color:var(--fr-muted)]">No tank mixes recorded.</li>}
          </ul>
          <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const components = mixForm.form.components.split('\n').map((line) => line.trim()).filter(Boolean)
              .map((line) => { const [name, ...rest] = line.split(/\s+/); return { name, rate: rest.join(' ') }; });
            const res = await run('tank-mix-create', { name: mixForm.form.name, components, carrierGalPerAcre: optNum(mixForm.form.carrierGalPerAcre) },
              `Tank mix recorded: ${mixForm.form.name}. Compatibility was not checked — follow each label.`);
            if (res) mixForm.setForm({ name: '', components: '', carrierGalPerAcre: '10' });
          }}>
            <Lbl label="Mix name"><input aria-label="Tank mix name" className={inputCls} value={mixForm.form.name} onChange={mixForm.set('name')} required /></Lbl>
            <Lbl label="Carrier (gal/acre)"><input aria-label="Carrier gallons per acre" type="number" min="0" step="any" className={inputCls} value={mixForm.form.carrierGalPerAcre} onChange={mixForm.set('carrierGalPerAcre')} /></Lbl>
            <div className="col-span-2">
              <Lbl label="Components — one per line: name rate">
                <textarea aria-label="Tank mix components" className={`${inputCls} min-h-20`} value={mixForm.form.components} onChange={mixForm.set('components')} required placeholder={'ProductA 1 qt/ac\nProductB 2 oz/ac'} />
              </Lbl>
            </div>
            <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Record tank mix</button>
          </form>
        </Section>
      </div>
    </div>
  );
}

function WaterRoom({ board, waterSystems, bench, benchRun }: {
  board: Board; waterSystems: ReturnType<typeof useLensData<AgricultureArtifact>>;
  bench: Record<string, Rec | null>; benchRun: BenchFn;
}) {
  const coverage = waterSystems.items.reduce((s, x) => s + (Number(x.data.coverageAcres) || 0), 0);
  const [fieldId, setFieldId] = useState('');
  const field = board.fields.find((f) => f.id === (fieldId || board.fields[0]?.id));
  const schedRaw = bench.waterSchedule;
  const sched = schedRaw?.fields?.[0]?.fieldId && field && schedRaw.fields[0].fieldId === field.id ? schedRaw : null;
  return (
    <>
      <p className="mt-3 rounded-xl border border-[color:var(--fr-line)] bg-[color:var(--fr-card)] px-4 py-3 text-sm">
        {waterSystems.isError
          ? <strong>Water system count unknown — records could not be loaded</strong>
          : <strong>{waterSystems.items.length} water system{waterSystems.items.length === 1 ? '' : 's'} recorded</strong>}
        {coverage ? ` covering ${num(coverage, 1)} acres by their records` : ''} — coverage is what you recorded, not a measured flow.
        Nothing here starts or stops a pivot; running state is never claimed without a record.
      </p>
      <RecordRoom title="Water" typeName="WaterSystem" store={waterSystems}
        sub="Irrigation system records: type, coverage, flow as recorded, source and inspection dates."
        specs={[
          { key: 'systemType', label: 'System type', type: 'select', options: ['Center Pivot', 'Drip', 'Flood', 'Sprinkler', 'Subsurface', 'Furrow', 'Pond/Reservoir', 'Other'] },
          { key: 'coverageAcres', label: 'Coverage acres', type: 'number' },
          { key: 'flowRate', label: 'Flow rate (recorded)', type: 'number' }, { key: 'flowUnit', label: 'Flow unit', placeholder: 'gpm' },
          { key: 'waterSource', label: 'Water source' }, { key: 'scheduleFreq', label: 'Schedule (your note)' },
          { key: 'lastInspection', label: 'Last inspection', type: 'date' },
        ]}
        summary={(d) => [d.systemType, d.coverageAcres != null ? `${d.coverageAcres} ac coverage recorded` : null,
          d.flowRate != null ? `flow ${d.flowRate} ${d.flowUnit || ''} (recorded)` : null, d.waterSource,
          d.lastInspection ? `inspected ${fmtDate(d.lastInspection)}` : 'no inspection date on file'].filter(Boolean).join(' · ')} />
      <div className="mt-3">
        <Section title="Irrigation need estimate" sub="Simplified crop/soil table arithmetic — an estimate to check against soil moisture and your system, not an instruction to irrigate.">
          {field ? (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <Lbl label="Field">
                  <select aria-label="Water estimate field" className={`${inputCls} max-w-56`} value={field.id} onChange={(e) => setFieldId(e.target.value)}>
                    {board.fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select>
                </Lbl>
                <button type="button" className={btnCls} onClick={() => void benchRun('waterSchedule', 'waterSchedule', {
                  fields: [{ fieldId: field.id, name: field.name, crop: field.currentCrop || undefined, soilType: field.soilType || undefined, acreage: field.acreage, lat: field.lat, lng: field.lng }],
                  weatherForecast: [], daysAhead: 7, fetchForecast: field.lat != null && field.lng != null,
                  lat: field.lat, lng: field.lng,
                  // Field-local schedule basis: local today + this
                  // device's timezone (a fetched forecast re-anchors
                  // to its own field-local first date server-side).
                  startDate: localToday(),
                  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                })}><Droplets className="h-4 w-4" aria-hidden /> Estimate 7-day need for {field.name}</button>
              </div>
              {sched && (
                <div className="mt-2 rounded-lg bg-[color:var(--fr-well)] p-3 text-sm">
                  {(sched.fields || []).map((s: Rec) => (
                    <div key={s.fieldName || s.name}>
                      {s.status === 'NOT_COMPUTED' ? (
                        <p className="font-medium">{s.fieldName || s.name}: not computed — {s.message || 'no crop/soil table for this field; no default need was attributed to it.'}</p>
                      ) : (
                        <p className="font-medium">{s.fieldName || s.name}: base table need {num(s.baseNeedInchesPerDay, 2)} in/day for {s.crop} on {s.soilType} soil
                          {s.notComputedDays ? ` — ${s.notComputedDays} day(s) not computed (reason per day below); no temperature was assumed, and totals sum the computed days only.` : ' — forecast highs and rain joined from Open-Meteo.'}</p>
                      )}
                      <ul className="mt-1 space-y-1">
                        {(s.schedule || []).slice(0, 7).map((d: Rec) => (
                          <li key={d.date} className="flex flex-wrap justify-between gap-2">
                            <span>{fmtDate(d.date)}</span>
                            <span>{d.status === 'NOT_COMPUTED' ? `not computed — ${(d.missingInputs || [])[0] || 'forecast high unavailable'}` : `${num(d.irrigationNeededInches, 2)} in needed · ≈${num(d.totalGallons)} gal over ${num(s.acreage, 1)} ac (high ${num(d.highTemp)}°F, rain ${num(d.precipExpectedInches, 2)} in)`}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  <p className="mt-1 text-xs text-[color:var(--fr-muted)]">Basis: simplified inches/day by crop, adjusted by a soil-retention factor; gallons = inches × acres × 27,154. Crop stage, measured soil moisture and system capacity are not in the model.{sched.dateBasis ? ` Date basis: ${sched.dateBasis}.` : ''}{sched.forecastProvenance?.note ? ` Forecast provenance: ${sched.forecastProvenance.note}.` : ''}{(sched.fields || [])[0]?.totalsBasis ? ` Totals: ${(sched.fields || [])[0].totalsBasis}.` : ''}</p>
                </div>
              )}
            </>
          ) : <Empty>Add a field record first — the estimate needs its crop, soil and acreage.</Empty>}
        </Section>
      </div>
    </>
  );
}

function HarvestRoom({ board, harvestLots, busy, run }: {
  board: Board; harvestLots: ReturnType<typeof useLensData<AgricultureArtifact>>;
  busy: boolean; run: RunFn;
}) {
  const binForm = useForm({ name: '', capacityBushels: '', crop: '', location: '' });
  const moveForm = useForm({ binId: '', bushels: '' });
  const mapForm = useForm({ fieldId: '', points: '' });
  const [mapErr, setMapErr] = useState('');
  return (
    <>
      <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
        <Section title="Harvest passes recorded" sub="Recorded quantities from passes you logged. The ticket code is a system record id, not a scale ticket.">
          <ul className="space-y-1 text-sm">
            {board.harvestPasses.map((h) => {
              const f = board.fields.find((x) => x.id === h.fieldId);
              return (
                <li key={h.id} className="rounded bg-[color:var(--fr-well)] px-2 py-1">
                  {fmtDate(h.harvestedAt)} · {h.crop} on {f?.name || 'a deleted field'} · {num(h.acresHarvested, 1)} ac · <strong>{num(h.yieldBushels)} bu recorded</strong>
                  {' '}({num(h.yieldPerAcre, 1)} bu/ac derived){h.moisturePct != null ? ` · ${num(h.moisturePct, 1)}% moisture` : ''}
                  <span className="block text-xs text-[color:var(--fr-muted)]">Record id {h.ticketNumber} — generated by Concord when you logged the pass.</span>
                </li>
              );
            })}
            {!board.harvestPasses.length && <li className="text-[color:var(--fr-muted)]">No harvest passes logged yet. Log one from a selected field in the Fields room.</li>}
          </ul>
          <p className="mt-2 text-sm">Total recorded harvested: <strong>{num(board.counts.harvestedBushelsRecorded)} bu</strong> across {board.harvestPasses.length} pass{board.harvestPasses.length === 1 ? '' : 'es'}.</p>
        </Section>

        <Section title={`Grain bins — ${num(board.counts.grainStoredBushels)} of ${num(board.counts.grainCapacityBushels)} bu stored`}
          sub="Inventory arithmetic on your load/unload records. Loads past capacity and unloads past inventory are refused.">
          <ul className="space-y-2 text-sm">
            {board.bins.map((b) => (
              <li key={b.id} className="rounded bg-[color:var(--fr-well)] px-3 py-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span><strong>{b.name}</strong>{b.crop ? ` · ${b.crop}` : ''}{b.location ? ` · ${b.location}` : ''}</span>
                  <span>{num(b.currentBushels)} / {num(b.capacityBushels)} bu</span>
                </div>
                <div className="mt-1 h-3 overflow-hidden rounded-full bg-[color:var(--fr-chip)]" role="img" aria-label={`${b.name} ${num(b.currentBushels)} of ${num(b.capacityBushels)} bushels`}>
                  <div className="h-full bg-amber-600" style={{ width: `${b.capacityBushels ? Math.min(100, (b.currentBushels / b.capacityBushels) * 100) : 0}%` }} />
                </div>
              </li>
            ))}
            {!board.bins.length && <li className="text-[color:var(--fr-muted)]">No grain bins recorded yet.</li>}
          </ul>
          <form className="mt-3 grid grid-cols-2 gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const res = await run('grain-bins-create', { name: binForm.form.name, capacityBushels: optNum(binForm.form.capacityBushels), crop: binForm.form.crop, location: binForm.form.location },
              `Grain bin recorded: ${binForm.form.name}, empty until you record a load.`);
            if (res) binForm.setForm({ name: '', capacityBushels: '', crop: '', location: '' });
          }}>
            <Lbl label="Bin name"><input aria-label="Bin name" className={inputCls} value={binForm.form.name} onChange={binForm.set('name')} required placeholder="e.g. Bin 1" /></Lbl>
            <Lbl label="Capacity (bushels)"><input aria-label="Bin capacity" type="number" min="0" step="any" className={inputCls} value={binForm.form.capacityBushels} onChange={binForm.set('capacityBushels')} required /></Lbl>
            <Lbl label="Crop stored"><input aria-label="Bin crop" className={inputCls} value={binForm.form.crop} onChange={binForm.set('crop')} /></Lbl>
            <Lbl label="Location"><input aria-label="Bin location" className={inputCls} value={binForm.form.location} onChange={binForm.set('location')} /></Lbl>
            <button type="submit" disabled={busy} className={`${btnCls} col-span-2`}>Record grain bin</button>
          </form>
          <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const id = moveForm.form.binId || board.bins[0]?.id;
            await run('grain-bins-load', { id, bushels: optNum(moveForm.form.bushels) }, 'Load recorded — bin inventory updated from your entry.');
          }}>
            <Lbl label="Bin">
              <select aria-label="Load bin" className={`${inputCls} max-w-48`} value={moveForm.form.binId || board.bins[0]?.id || ''} onChange={moveForm.set('binId')}>
                {board.bins.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Lbl>
            <Lbl label="Bushels"><input aria-label="Move bushels" type="number" min="0" step="any" required className={`${inputCls} max-w-36`} value={moveForm.form.bushels} onChange={moveForm.set('bushels')} /></Lbl>
            <button type="submit" disabled={busy || !board.bins.length} className={btnCls}>Record load</button>
            <button type="button" disabled={busy || !board.bins.length} className={btnCls} onClick={() => {
              const id = moveForm.form.binId || board.bins[0]?.id;
              void run('grain-bins-unload', { id, bushels: optNum(moveForm.form.bushels) }, 'Unload recorded — bin inventory updated from your entry.');
            }}>Record unload</button>
          </form>
        </Section>

        <Section title="Yield map from monitor points" sub="Bins geo-tagged points you supply into a grid of average yields. No points, no map — nothing is interpolated into existence.">
          <form className="space-y-2" onSubmit={async (e) => {
            e.preventDefault(); setMapErr('');
            let points: unknown;
            try { points = JSON.parse(mapForm.form.points); } catch { setMapErr('Points must be a JSON array — no map was built.'); return; }
            if (!Array.isArray(points)) { setMapErr('Points must be a JSON array — no map was built.'); return; }
            await run('yield-map-build', { fieldId: mapForm.form.fieldId || board.fields[0]?.id, points },
              'Yield map built from the points you supplied — cell averages over your monitor records.');
          }}>
            <Lbl label="Field">
              <select aria-label="Yield map field" className={`${inputCls} max-w-56`} value={mapForm.form.fieldId || board.fields[0]?.id || ''} onChange={mapForm.set('fieldId')}>
                {board.fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </Lbl>
            <Lbl label="Monitor points (JSON: lat, lng, yieldPerAcre)">
              <textarea aria-label="Yield monitor points JSON" className={`${inputCls} min-h-20`} value={mapForm.form.points} onChange={mapForm.set('points')}
                placeholder='[{"lat":41.70,"lng":-73.90,"yieldPerAcre":182},{"lat":41.71,"lng":-73.89,"yieldPerAcre":165}]' />
            </Lbl>
            {mapErr && <p role="alert" className="text-sm text-[color:var(--fr-red-ink)]">{mapErr}</p>}
            <button type="submit" disabled={busy || !board.fields.length} className={btnCls}>Build yield map from these points</button>
          </form>
          <ul className="mt-2 space-y-2 text-sm">
            {board.yieldMaps.map((m) => {
              const f = board.fields.find((x) => x.id === m.fieldId);
              return (
                <li key={m.id} className="rounded bg-[color:var(--fr-well)] px-3 py-2">
                  <strong>{f?.name || 'Field'}</strong> · {m.pointCount} points · field average {num(m.fieldAvgYield, 1)} bu/ac · range {num(m.fieldMinYield, 1)}–{num(m.fieldMaxYield, 1)} · built {fmtDate(m.builtAt)}
                  <span className="mt-1 flex flex-wrap gap-1">
                    {(m.cells || []).slice(0, 24).map((cell: Rec, i: number) => (
                      <span key={i} title={`${cell.sampleCount} point(s)`}
                        className={`rounded px-1.5 py-0.5 text-xs ${cell.tier === 'high' ? 'bg-[color:var(--fr-green-solid)] text-white' : cell.tier === 'low' ? 'bg-amber-200 text-amber-950' : 'bg-[color:var(--fr-chip)] text-[color:var(--fr-ink-2)]'}`}>
                        {num(cell.avgYieldPerAcre, 0)}
                      </span>
                    ))}
                  </span>
                  <span className="mt-1 block text-xs text-[color:var(--fr-muted)]">Cell values are averages of your supplied points in that cell (bu/ac); empty ground has no cell and no invented yield.</span>
                </li>
              );
            })}
            {!board.yieldMaps.length && <li className="text-[color:var(--fr-muted)]">No yield maps built yet.</li>}
          </ul>
        </Section>
      </div>

      <RecordRoom title="Harvest lot" typeName="Harvest" store={harvestLots}
        sub="Stored-lot records. Price and buyer are records only while money is off — recording them sells nothing and pays nobody."
        statusWords={[
          { value: 'harvested', label: 'Harvested' }, { value: 'stored', label: 'Stored' },
          { value: 'ready', label: 'Ready' }, { value: 'planned', label: 'Planned' },
        ]}
        specs={[
          { key: 'crop', label: 'Crop' }, { key: 'field', label: 'Field (as recorded)' },
          { key: 'harvestDate', label: 'Harvest date', type: 'date' },
          { key: 'quantity', label: 'Quantity', type: 'number' }, { key: 'quantityUnit', label: 'Quantity unit', placeholder: 'bu' },
          { key: 'quality', label: 'Quality grade (recorded)' }, { key: 'storageLocation', label: 'Storage location' },
          { key: 'pricePerUnit', label: 'Price per unit on record ($, record only)', type: 'number' },
          { key: 'buyer', label: 'Buyer on record (record only)' },
        ]}
        summary={(d) => [d.status, d.crop, d.field ? `from ${d.field}` : null,
          d.quantity != null ? `${d.quantity} ${d.quantityUnit || ''}` : null, d.storageLocation,
          d.pricePerUnit != null ? `$${d.pricePerUnit}/unit on record (no sale made here)` : null].filter(Boolean).join(' · ')} />
    </>
  );
}

function CertificationsRoom({ certs }: { certs: ReturnType<typeof useLensData<AgricultureArtifact>> }) {
  return (
    <>
      <p className="mt-3 rounded-xl border border-[color:var(--fr-line)] bg-[color:var(--fr-card)] px-4 py-3 text-sm">
        These are <strong>your records of certifications</strong> — dates and numbers as you entered them.
        Field Rows does not verify certification status with any certifying body, and an unexpired date on file is not proof of current certification.
      </p>
      <RecordRoom title="Certification" typeName="Certification" store={certs}
        sub="Certification records: body, type, issue/expiry/inspection dates and certificate number as recorded."
        specs={[
          { key: 'certType', label: 'Certification type', placeholder: 'USDA Organic, GAP…' },
          { key: 'certBody', label: 'Certifying body' }, { key: 'certNumber', label: 'Certificate number' },
          { key: 'issueDate', label: 'Issue date', type: 'date' }, { key: 'expiryDate', label: 'Expiry date', type: 'date' },
          { key: 'inspectionDue', label: 'Inspection due', type: 'date' },
        ]}
        summary={(d) => [d.certType, d.certBody, d.certNumber ? `no. ${d.certNumber}` : null,
          certState(d).label, d.inspectionDue ? `inspection due ${fmtDate(d.inspectionDue)}` : null].filter(Boolean).join(' · ')} />
    </>
  );
}

function MapRoom({ board, selectedId, onSelect, layers, setLayers, busy, run, bench, setBench, setError, setNotice }: {
  board: Board; selectedId: string | null; onSelect: (id: string) => void;
  layers: { passes: boolean; zones: boolean; scouts: boolean };
  setLayers: (fn: (l: { passes: boolean; zones: boolean; scouts: boolean }) => { passes: boolean; zones: boolean; scouts: boolean }) => void;
  busy: boolean; run: RunFn; bench: Record<string, Rec | null>;
  setBench: (fn: (b: Record<string, Rec | null>) => Record<string, Rec | null>) => void;
  setError: (s: string) => void; setNotice: (s: string) => void;
}) {
  const feed = bench.feedList;
  const withCoords = board.fields.filter((f) => f.lat != null && f.lng != null);
  return (
    <div className="mt-3 grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0">
        <SchematicMap board={board} selectedId={selectedId} layers={layers} onSelect={onSelect} />
        <div className="mt-2 flex flex-wrap gap-2 text-sm">
          {([['passes', 'Logged passes'], ['zones', 'Recorded zones'], ['scouts', 'Scouting pins']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={layers[k]} onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}
              className={`min-h-11 rounded-full border px-3 py-2 ${layers[k] ? 'border-[color:var(--fr-green)] bg-[color:var(--fr-green-solid)] text-white' : 'border-[color:var(--fr-line-2)] bg-[color:var(--fr-card)] text-[color:var(--fr-ink-3)]'}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-sm text-[color:var(--fr-muted-2)]">
          {board.passLines.length} pass line{board.passLines.length === 1 ? '' : 's'} from {board.counts.plantingPasses} planting + {board.counts.harvestPasses} harvest
          pass records. Scouting markers sit inside their field rectangle for legibility — a pin without recorded coordinates has no surveyed position,
          and rectangle placement is schematic, not geographic. {withCoords.length} of {board.fields.length} fields carry coordinates for weather and proxy basis.
        </p>
      </div>
      <div className="min-w-0 space-y-3">
        <Section title="Field coordinates on file" sub="The geographic basis that actually exists — everything else on the map is schematic.">
          <ul className="space-y-1 text-sm">
            {board.fields.map((f) => (
              <li key={f.id} className="flex flex-wrap justify-between gap-2 rounded bg-[color:var(--fr-well)] px-2 py-1">
                <button type="button" className="min-h-11 font-medium hover:underline" onClick={() => onSelect(f.id)}>{f.name}</button>
                <span>{f.lat != null && f.lng != null ? `${num(f.lat, 4)}, ${num(f.lng, 4)}` : 'not recorded'}</span>
              </li>
            ))}
            {!board.fields.length && <li className="text-[color:var(--fr-muted)]">No fields recorded yet.</li>}
          </ul>
          <p className="mt-2 text-xs text-[color:var(--fr-muted)]">Atlas fields connection is link-only from Field Rows — coordinates do not transfer until a populated, deduped handoff exists. <Link className="underline" href="/lenses/atlas">Open Atlas</Link></p>
        </Section>
        <Section title="World Bank cereal yields" sub="External reference data with source and year — context, never your farm's yield.">
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={btnCls} onClick={async () => {
              const r = await lensRun({ domain: 'agriculture', action: 'feed-list', input: { limit: 12 }, inlineError: true });
              if (r.data?.ok) setBench((b) => ({ ...b, feedList: r.data.result as Rec }));
              else setError('World Bank reference list unavailable right now.');
            }}>Load ingested reference yields</button>
            <button type="button" disabled={busy} className={btnCls} onClick={async () => {
              const res = await run('feed', { limit: 12 }, 'World Bank ingest finished.');
              if (res) setNotice(`World Bank ingest: ${res.ingested ?? 0} new reference records, ${res.skipped ?? 0} already present. Source: World Bank Open Data, cereal yield kg/ha, 2022.`);
            }}>Ingest from World Bank</button>
          </div>
          {feed && (
            <ul className="mt-2 space-y-1 text-sm">
              {(feed.items || []).map((x: Rec) => (
                <li key={x.id} className="rounded bg-[color:var(--fr-well)] px-2 py-1">
                  {x.country || x.title} · {x.year} · {x.yieldKgHa != null ? `${num(x.yieldKgHa)} kg/ha` : 'value not carried'}
                  <span className="block text-xs text-[color:var(--fr-muted)]">Source: {x.sourceName} (AG.YLD.CREL.KG) · ingested {fmtDate(x.publishedAt)}</span>
                </li>
              ))}
              {!(feed.items || []).length && <li className="text-[color:var(--fr-muted)]">Nothing ingested yet — use Ingest, or leave it empty. No reference values are invented.</li>}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
