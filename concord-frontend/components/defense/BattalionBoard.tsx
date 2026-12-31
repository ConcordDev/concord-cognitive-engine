'use client';

/**
 * Defense — Military Operations & Readiness (battalion staff board).
 * Olive/charcoal/sand staff board from operator-entered records:
 * units, personnel, equipment, training, orders, logistics,
 * intelligence watchlist, comms log, mission tasks, COP markers,
 * and live USAspending DoD contracts. Readiness percentages derive
 * only from records present; missing pillars are excluded and
 * named. Planning aid — not an official command system; do not
 * enter classified information; confirming an update here
 * transmits nothing to any unit or command system.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CalendarPlus, Download, Plus, Radio, Search, ShieldAlert, Trash2, Upload,
} from 'lucide-react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './battalionboard.css';

export const ROOMS = [
  ['dashboard', 'Dashboard'], ['units', 'Units'], ['personnel', 'Personnel'],
  ['equipment', 'Equipment'], ['training', 'Training'], ['orders', 'Orders'],
  ['logistics', 'Logistics'], ['intelligence', 'Intelligence'], ['contracts', 'Contracts'],
] as const;
export type Room = (typeof ROOMS)[number][0];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = Record<string, any>;
interface Board {
  basis: string; safety: string; counts: Rec; readiness: Rec;
  units: Rec[]; personnel: Rec[]; byAvailability: Rec; byRank: Rec; byRole: Rec;
  unassignedPersonnel: Rec[]; assets: Rec[]; assetByStatus: Rec; assetByType: Rec;
  training: Rec[]; orders: Rec[]; threats: Rec[]; threatBySeverity: Rec; threatByStatus: Rec;
  supply: Rec[]; supplyByStatus: Rec; supplyByCategory: Rec; comms: Rec[];
  tasks: Rec[]; taskByPhase: Rec; taskByStatus: Rec; markers: Rec[]; unmapped: Rec;
  invalidRecords?: Rec; commsTruncation?: Rec;
}

const AMBER = '#d99a26';
const PHASES = ['prepare', 'train', 'deploy', 'sustain', 'redeploy'];
const inputCls = 'min-h-11 w-full min-w-0 rounded-lg border border-[color:var(--db-line-2)] bg-[color:var(--db-card)] px-3 py-2 text-sm text-[color:var(--db-ink)] placeholder:text-[#77715f] focus:border-[color:var(--db-ink)] focus:outline-none';
const btnCls = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[color:var(--db-line-2)] bg-[color:var(--db-hover)] px-3 py-2 text-sm font-medium text-[color:var(--db-ink)] hover:bg-[color:var(--db-hover-2)] disabled:opacity-50';
const cardCls = 'min-w-0 rounded-xl border border-[color:var(--db-line)] bg-[color:var(--db-card-2)] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.35)]';
const TYPE_LABEL: Record<string, string> = {
  vehicle: 'Vehicles', aircraft: 'Aircraft', vessel: 'Vessels',
  weapon_system: 'Weapons systems', sensor: 'Sensors', comms: 'Comms',
};
const words = (s: unknown) => String(s ?? '').replaceAll('_', ' ');

function cleanError(raw: unknown): string {
  const s = String(raw || 'Something went wrong — nothing was recorded.');
  if (/[A-Z_]{3,}(_KEY|_SECRET|_TOKEN)\b|https?:\/\/|ENOTFOUND|ECONN/i.test(s)) {
    return 'That source is unavailable right now — no data was loaded.';
  }
  return s.slice(0, 300);
}
function fmtWhen(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function fmtDate(v: unknown): string {
  if (!v) return 'date not recorded';
  const d = new Date(`${String(v).slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}
async function externalRun(action: string, input: Rec) {
  try {
    return await lensRun({ domain: 'defense', action, input, inlineError: true, signal: AbortSignal.timeout(25000) });
  } catch {
    return { data: { ok: false, result: null, error: 'source timed out' } };
  }
}
function Lbl({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[color:var(--db-muted)]">{label}</span>
      {children}
    </label>
  );
}
function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section className={cardCls} aria-label={title}>
      <div className="mb-3 min-w-0">
        <h3 className="text-base font-semibold uppercase tracking-wide text-[color:var(--db-ink)]">{title}</h3>
        {sub ? <p className="mt-0.5 text-sm text-[color:var(--db-muted)]">{sub}</p> : null}
      </div>
      {children}
    </section>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-[color:var(--db-card)] px-3 py-3 text-sm text-[color:var(--db-muted)]">{children}</p>;
}
function ArmDelete({ label, consequence, onConfirm }: { label: string; consequence: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button type="button" aria-label={label} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-[color:var(--db-red-ink)] hover:bg-[color:var(--db-red-wash)]" onClick={() => setArmed(true)}>
        <Trash2 className="h-4 w-4" aria-hidden /> Delete
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-sm text-[color:var(--db-red-ink)]">{consequence}</span>
      <button type="button" aria-label={`Confirm ${label}`} className="min-h-11 rounded-lg bg-red-800 px-3 py-2 text-sm font-medium text-white" onClick={onConfirm}>Confirm delete</button>
      <button type="button" className={btnCls} onClick={() => setArmed(false)}>Keep</button>
    </span>
  );
}
function Bar({ pct, label }: { pct: number | null; label: string }) {
  if (pct === null || pct === undefined) return <p className="text-sm text-[color:var(--db-muted)]">{label}: not rated — no records</p>;
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-[color:var(--db-card)]" role="img" aria-label={`${label} ${pct} percent`}>
        <div className="h-full rounded-full bg-[color:var(--db-khaki)]" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </div>
    </div>
  );
}

/** Schematic COP: positioned records only, unmapped named beside it. */
function CopMap({ board }: { board: Board }) {
  const pts: Rec[] = [
    ...board.markers.map((m) => ({ ...m, pin: m.kind })),
    ...board.assets.filter((a) => a.lat != null && a.lon != null).map((a) => ({ id: a.id, label: a.designation, lat: a.lat, lon: a.lon, pin: 'asset' })),
    ...board.threats.filter((t) => t.lat != null && t.lon != null).map((t) => ({ id: t.id, label: t.name, lat: t.lat, lon: t.lon, pin: 'threat' })),
  ];
  const W = 720; const H = 340; const PAD = 54;
  let bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number } | null = null;
  if (pts.length) {
    const lats = pts.map((p) => Number(p.lat)); const lons = pts.map((p) => Number(p.lon));
    const latPad = Math.max(0.01, (Math.max(...lats) - Math.min(...lats)) * 0.3);
    const lonPad = Math.max(0.015, (Math.max(...lons) - Math.min(...lons)) * 0.3);
    bounds = { minLat: Math.min(...lats) - latPad, maxLat: Math.max(...lats) + latPad, minLon: Math.min(...lons) - lonPad, maxLon: Math.max(...lons) + lonPad };
  }
  const x = (lon: number) => bounds ? PAD + ((lon - bounds.minLon) / (bounds.maxLon - bounds.minLon)) * (W - PAD * 2) : 0;
  const y = (lat: number) => bounds ? H - PAD - ((lat - bounds.minLat) / (bounds.maxLat - bounds.minLat)) * (H - PAD * 2) : 0;
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-[color:var(--db-line)] bg-[color:var(--db-deep)]" aria-label="Common operating picture schematic">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img"
        aria-label={pts.length ? `Schematic map with ${pts.length} positioned records` : 'Schematic map with no positioned records'}>
        <defs>
          <pattern id="cop-grid" width="36" height="36" patternUnits="userSpaceOnUse">
            <path d="M36 0H0V36" fill="none" stroke="#2e3421" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="#1b1f13" />
        <rect width={W} height={H} fill="url(#cop-grid)" />
        {bounds ? [0, 0.5, 1].map((t) => {
          const lat = bounds!.minLat + t * (bounds!.maxLat - bounds!.minLat);
          const lon = bounds!.minLon + t * (bounds!.maxLon - bounds!.minLon);
          return (
            <g key={t} fontSize="11" fill="#8f8974">
              <text x={8} y={y(lat) + 4}>{lat.toFixed(3)}°</text>
              <text x={x(lon) - 20} y={H - 14}>{lon.toFixed(3)}°</text>
            </g>
          );
        }) : null}
        {pts.map((p, i) => (
          <g key={`${p.pin}-${p.id}`}>
            {p.pin === 'threat'
              ? <path d={`M ${x(Number(p.lon))} ${y(Number(p.lat)) - 11} L ${x(Number(p.lon)) + 10} ${y(Number(p.lat)) + 8} L ${x(Number(p.lon)) - 10} ${y(Number(p.lat)) + 8} Z`} fill="#3a2a1a" stroke="var(--db-ink-2)" strokeWidth="1.6" />
              : <rect x={x(Number(p.lon)) - 11} y={y(Number(p.lat)) - 9} width="22" height="18" rx="4" fill="var(--db-hover)" stroke="var(--db-khaki)" strokeWidth="1.6" />}
            <text x={x(Number(p.lon)) > W - 220 ? x(Number(p.lon)) - 16 : x(Number(p.lon)) + 16}
              y={y(Number(p.lat)) + 4 + ((i % 3) - 1) * 15} textAnchor={x(Number(p.lon)) > W - 220 ? 'end' : 'start'}
              fontSize="12" fontWeight="600" fill="var(--db-ink)" stroke="var(--db-deep)" strokeWidth="3" paintOrder="stroke">
              {String(p.label).slice(0, 34)}
            </text>
            <title>{`${p.pin}: ${p.label}`}</title>
          </g>
        ))}
        {!pts.length ? (
          <g textAnchor="middle">
            <text x={W / 2} y={H / 2 - 10} fontSize="18" fontWeight="600" fill="#ece5d3">No positioned records</text>
            <text x={W / 2} y={H / 2 + 16} fontSize="13" fill="#b8b09a">Equipment, watchlist items, and markers plot only when coordinates are recorded — nothing is placed by guess.</text>
          </g>
        ) : null}
        <text x={W - 14} y={26} textAnchor="end" fontSize="11" fill="#8f8974">SCHEMATIC — recorded coordinates only, no terrain or live tracking</text>
      </svg>
      <figcaption className="border-t border-[color:var(--db-line)] bg-[color:var(--db-card-2)] px-4 py-2.5 text-sm text-[color:var(--db-ink-2)]">
        {pts.length} positioned record(s) plotted. Unmapped: {board.unmapped.assets.length} equipment, {board.unmapped.threats.length} watchlist item(s) without recorded coordinates — listed in their rooms, not placed.
      </figcaption>
    </figure>
  );
}

export default function BattalionBoard({ room, onRoomChange }: { room: Room; onRoomChange: (r: Room) => void }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [phaseDraft, setPhaseDraft] = useState('');
  const [search, setSearch] = useState('');
  const importRef = useRef<HTMLInputElement>(null);
  const [pendingRoom, setPendingRoom] = useState<Room | null>(null);

  const [unitForm, setUnitForm] = useState({ id: '', name: '', kind: 'company', parentName: '', commander: '', firstSergeant: '', authorized: '', phase: 'prepare' });
  const [personForm, setPersonForm] = useState({ id: '', name: '', rank: '', role: '', unit: '', assignment: '', availability: 'available' });
  const [assetForm, setAssetForm] = useState({ id: '', designation: '', type: 'vehicle', status: 'operational', readiness: '', assignedUnit: '', lat: '', lon: '' });
  const [trainingForm, setTrainingForm] = useState({ id: '', title: '', unit: '', kind: 'range', date: '', status: 'scheduled', note: '' });
  const [orderForm, setOrderForm] = useState({ id: '', title: '', kind: 'FRAGO', issuedBy: '', body: '' });
  const [commsForm, setCommsForm] = useState({ id: '', channel: '', body: '', precedence: 'routine', sender: '' });
  const [taskForm, setTaskForm] = useState({ id: '', name: '', phase: 'shaping', owner: '', durationHours: '24', startOffset: '0', dependsOn: '' });
  const [supplyForm, setSupplyForm] = useState({ id: '', item: '', quantity: '', category: 'rations', priority: 'routine', destination: '', requestedBy: '' });
  const [threatForm, setThreatForm] = useState({ id: '', name: '', category: 'general', severity: 'medium', region: '', source: '', note: '', lat: '', lon: '' });
  const [markerForm, setMarkerForm] = useState({ id: '', label: '', kind: 'operation', affiliation: 'unknown', lat: '', lon: '', note: '' });
  const [contractForm, setContractForm] = useState({ keyword: '', awardType: 'contracts' });
  const [contracts, setContracts] = useState<Rec | string | null>(null);

  const editing = Boolean(unitForm.id || personForm.id || assetForm.id || trainingForm.id
    || orderForm.id || commsForm.id || taskForm.id || supplyForm.id || threatForm.id || markerForm.id);
  const requestRoom = (next: Room) => {
    if (next === room) return;
    if (editing && pendingRoom !== next) {
      setPendingRoom(next);
      setNotice('You have an unsaved edit open — click the room again to leave it unsaved, or save/cancel the edit first.');
      return;
    }
    setPendingRoom(null);
    onRoomChange(next);
  };

  const load = useCallback(async () => {
    const r = await lensRun({ domain: 'defense', action: 'readiness-board', input: {}, inlineError: true });
    if (r.data?.ok && r.data.result) { setBoard(r.data.result as Board); setLoadError(null); }
    else setLoadError(cleanError(r.data?.error));
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = useCallback(async (action: string, input: Rec, successNote?: string) => {
    setBusy(true);
    try {
      const r = await lensRun({ domain: 'defense', action, input, inlineError: true });
      if (!r.data?.ok) { setNotice(cleanError(r.data?.error || r.data?.message)); return null; }
      // Reload before announcing success so no edit form can open
      // on a stale board and overwrite the confirmed change.
      await load();
      if (successNote) setNotice(successNote);
      else if (r.data.result?.note) setNotice(String(r.data.result.note));
      return (r.data.result ?? {}) as Rec;
    } finally { setBusy(false); }
  }, [load]);

  const selectedUnit = useMemo(
    () => board?.units.find((u) => u.id === selectedUnitId) || board?.units[0] || null,
    [board, selectedUnitId],
  );
  useEffect(() => { setPhaseDraft(selectedUnit?.phase || ''); }, [selectedUnit?.id, selectedUnit?.phase]);

  if (!board) {
    return (
      <div className="db-root min-w-0 bg-[color:var(--db-bg)] p-4 sm:p-6">
        <div className="rounded-xl border border-[color:var(--db-line)] bg-[color:var(--db-card-2)] p-4 text-sm text-[color:var(--db-ink)]" role="status">
          <p>{loadError ? `Readiness board could not load: ${loadError}` : 'Loading the readiness board…'}</p>
          {loadError ? <button type="button" className={`${btnCls} mt-2`} onClick={() => void load()}>Retry load</button> : null}
        </div>
      </div>
    );
  }
  const c = board.counts;
  const pillars = board.readiness.pillars;
  const unitOptions = board.units.map((u) => u.name);
  const filteredPersonnel = search.trim()
    ? board.personnel.filter((p) => `${p.name} ${p.rank} ${p.role} ${p.unit} ${p.availability}`.toLowerCase().includes(search.trim().toLowerCase()))
    : board.personnel;
  const nextTraining = board.training.filter((t) => t.status === 'scheduled').slice(0, 6);

  async function exportBoard() {
    const r = await lensRun({ domain: 'defense', action: 'readiness-export', input: {}, inlineError: true });
    if (!r.data?.ok || !r.data.result?.export) { setNotice(cleanError(r.data?.error)); return; }
    const blob = new Blob([JSON.stringify(r.data.result.export, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'defense-readiness-export.json'; a.click();
    URL.revokeObjectURL(url);
    setNotice('Export downloaded — operator-entered planning records with provenance. Importing back dedupes by record id.');
  }
  async function importFile(file: File) {
    if (file.size > 2_000_000) { setNotice('That file is over the 2 MB import cap — nothing was imported.'); return; }
    try {
      const parsed = JSON.parse(await file.text());
      await run('readiness-import', { export: parsed });
    } catch { setNotice('That file is not a readable Defense readiness export — nothing was imported.'); }
  }

  const pillarCard = (key: string, label: string) => (
    <div key={key} className="min-w-0 rounded-xl border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--db-muted)]">{label}</p>
      <p className="mt-1 text-3xl font-bold text-[color:var(--db-ink)]">{pillars[key].pct === null ? '—' : `${pillars[key].pct}%`}</p>
      <p className="text-sm font-medium text-[color:var(--db-ink-2)]">{pillars[key].words}</p>
      <div className="my-2"><Bar pct={pillars[key].pct} label={label} /></div>
      <p className="text-sm text-[color:var(--db-muted)]">{pillars[key].basis}</p>
    </div>
  );

  return (
    <div className="db-root min-w-0 overflow-x-clip bg-[color:var(--db-bg)] text-[color:var(--db-ink)]">
      <div className="mx-auto min-w-0 max-w-[1500px] px-3 py-4 sm:px-5">
        <nav aria-label="Defense rooms" className="no-scrollbar mb-3 flex max-w-full flex-nowrap gap-1.5 overflow-x-auto">
          {ROOMS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={room === id} onClick={() => requestRoom(id)}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-colors ${room === id ? 'text-[color:var(--db-card-2)]' : 'border border-[color:var(--db-line-2)] bg-[color:var(--db-card-2)] text-[color:var(--db-ink-2)] hover:bg-[color:var(--db-hover)]'}`}>
              {/* A tan tab slides to the open room, like a status board marker. */}
              {room === id && (
                <motion.span layoutId="db-room-marker" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--db-ink)]"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
              )}
              <span className="relative">{label}</span>
            </button>
          ))}
        </nav>

        <p className="mb-3 flex items-start gap-2 rounded-xl border border-[color:var(--db-line-2)] border-l-4 border-l-[color:var(--db-ink)] bg-[color:var(--db-card-2)] px-4 py-3 text-sm font-medium text-[color:var(--db-ink)]" role="note">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>Planning aid — not an official command system. Do not enter classified information. Saving, acknowledging, or confirming an update here transmits nothing to any unit or command system.</span>
        </p>
        {notice ? <p className="mb-3 rounded-xl border border-[color:var(--db-line-2)] bg-[color:var(--db-card-2)] px-4 py-3 text-sm text-[color:var(--db-ink)]" role="status">{notice}</p> : null}
        {loadError ? (
          <p className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-[color:var(--db-line-2)] bg-[color:var(--db-card-2)] px-4 py-3 text-sm text-[color:var(--db-ink)]" role="alert">
            <span>Reload failed ({loadError}) — the board below may be stale; nothing was changed by the failed reload.</span>
            <button type="button" className={btnCls} onClick={() => void load()}>Retry reload</button>
          </p>
        ) : null}
        {board.invalidRecords?.total ? (
          <p className="mb-3 rounded-xl border border-[color:var(--db-line-2)] bg-[color:var(--db-card-2)] px-4 py-3 text-sm text-[color:var(--db-ink)]" role="note">
            {board.invalidRecords.total} stored record(s) could not be read as recorded and were excluded from every count and list on this board.
          </p>
        ) : null}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'dashboard' ? (
          <div className="grid min-w-0 gap-4 xl:grid-cols-[300px_minmax(0,1fr)_320px]">
            <div className="min-w-0 space-y-4">
              <Section title="Chain of command" sub={c.units ? `${c.personnel} personnel records · ${c.authorizedTotal} authorized where stated (${c.unitsWithAuthorized} of ${c.units} units)` : 'No unit records yet'}>
                {board.units.length ? (
                  <ul className="space-y-2">
                    {board.units.map((u) => (
                      <li key={u.id}>
                        <button type="button" aria-label={`Select unit ${u.name}`} onClick={() => setSelectedUnitId(u.id)}
                          className={`min-h-11 w-full rounded-lg border p-3 text-left ${selectedUnit?.id === u.id ? 'border-[color:var(--db-ink)] bg-[color:var(--db-hover)]' : 'border-[color:var(--db-line)] bg-[color:var(--db-card)]'}`}>
                          <span className="flex items-start gap-2.5">
                            <span aria-hidden className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-b-lg rounded-t-sm border border-[color:var(--db-khaki)] bg-[color:var(--db-hover-2)] text-[11px] font-bold tracking-wide text-[color:var(--db-ink)]">
                              {{ headquarters: 'HQ', company: 'CO', platoon: 'PLT', detachment: 'DET', other: '—' }[u.kind as string] || '—'}
                            </span>
                            <span className="min-w-0">
                              <span className="font-semibold">{u.name}</span>
                              <span className="block text-sm text-[color:var(--db-muted)]">
                                {words(u.kind)}{u.parentName ? ` · under ${u.parentName}` : ''} · phase {words(u.phase)}
                              </span>
                            </span>
                          </span>
                          <span className="block text-sm text-[color:var(--db-muted)]">
                            {u.commander ? `Commander ${u.commander}` : 'Commander not recorded'}
                            {u.firstSergeant ? ` · First Sergeant ${u.firstSergeant}` : ''}
                          </span>
                          <span className="mt-1 block text-sm">
                            {u.assignedPersonnel} assigned{u.authorized !== null && u.authorized !== undefined ? ` / ${u.authorized} authorized · ${u.fillPct}% fill` : ' · authorized not recorded'}
                          </span>
                          {u.fillPct !== null && u.fillPct !== undefined ? <span className="mt-1.5 block"><Bar pct={u.fillPct} label={`${u.name} fill`} /></span> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No units on the board. Add a headquarters/company record in Units — chain of command, fill, and phase derive from unit + personnel records, never invented.</Empty>}
                {c.unassignedPersonnel ? <p className="mt-2 text-sm text-[color:var(--db-ink-2)]">{c.unassignedPersonnel} personnel record(s) not assigned to a unit record: {board.unassignedPersonnel.map((p) => p.name).join(', ')}.</p> : null}
              </Section>
              <Section title="Personnel strength" sub={`${c.personnel} records = ${Object.entries(board.byAvailability).map(([k, v]) => `${v} ${words(k)}`).join(' + ')}`}>
                {c.personnel ? (
                  <>
                    <ul className="space-y-1 text-sm">
                      {Object.entries(board.byRole).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 8).map(([role, n]) => (
                        <li key={role} className="rounded-lg bg-[color:var(--db-card)] px-3 py-2">
                          <span className="flex justify-between gap-3"><span className="min-w-0">{role}</span><span>{String(n)}</span></span>
                          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[color:var(--db-hover)]" role="img" aria-label={`${role} ${String(n)} of ${c.personnel} personnel records`}>
                            <span className="block h-full rounded-full bg-[color:var(--db-khaki)]" style={{ width: `${c.personnel ? Math.round((Number(n) / c.personnel) * 100) : 0}%` }} />
                          </span>
                        </li>
                      ))}
                    </ul>
                    {Object.keys(board.byRole).length > 8 ? <p className="mt-1 text-sm text-[color:var(--db-muted)]">+{Object.keys(board.byRole).length - 8} more role/MOS groups — search in Personnel to narrow.</p> : null}
                    <p className="mt-2 text-sm text-[color:var(--db-muted)]">By rank as recorded: {Object.entries(board.byRank).map(([k, v]) => `${k} ${v}`).join(' · ')}. Authorized strength exists only where a unit record states it.</p>
                  </>
                ) : <Empty>No personnel records. Strength, fill, and the personnel pillar stay unrated until records exist.</Empty>}
              </Section>
            </div>

            <div className="min-w-0 space-y-4">
              <Section title="Unit readiness" sub="Overall is the unweighted mean of pillars that have records; missing pillars are excluded and named">
                <div className="grid min-w-0 gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
                  <div>
                    <p className="text-3xl font-bold leading-tight xl:text-4xl">{board.readiness.overallWords}</p>
                    <p className="mt-1 text-lg text-[color:var(--db-ink-2)]">{board.readiness.overallPct === null ? 'No percentage derived' : `${board.readiness.overallPct}% overall`}</p>
                    <p className="mt-2 text-sm text-[color:var(--db-muted)]">
                      Basis: {board.readiness.ratedPillars.length ? `rated pillars ${board.readiness.ratedPillars.join(', ')}` : 'no rated pillars'}
                      {board.readiness.unratedPillars.length ? `; not rated (no records): ${board.readiness.unratedPillars.join(', ')}` : ''}.
                      Operator-entered records only — not an official readiness determination.
                    </p>
                  </div>
                  <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                    {pillarCard('personnel', 'Personnel')}
                    {pillarCard('equipment', 'Equipment')}
                    {pillarCard('training', 'Training')}
                    {pillarCard('logistics', 'Logistics')}
                  </div>
                </div>
              </Section>

              <Section title={selectedUnit ? `Selected unit: ${selectedUnit.name}` : 'Selected unit'}
                sub={selectedUnit ? `${words(selectedUnit.kind)} · ${selectedUnit.assignedPersonnel} assigned${selectedUnit.authorized != null ? ` / ${selectedUnit.authorized} authorized` : ' · authorized not recorded'} · equipment ${selectedUnit.equipmentOperational}/${selectedUnit.equipmentInService} operational · training ${selectedUnit.trainingComplete}/${selectedUnit.trainingTotal} complete` : 'No unit selected'}>
                {selectedUnit ? (
                  <>
                    <ol className="flex flex-wrap items-center gap-1.5" aria-label="Deployment phase">
                      {PHASES.map((phase, i) => (
                        <li key={phase}
                          className={`px-4 py-2 text-sm font-semibold ${selectedUnit.phase === phase ? 'bg-[color:var(--db-ink)] text-[color:var(--db-card-2)]' : 'bg-[color:var(--db-card)] text-[color:var(--db-muted)] outline outline-1 outline-[color:var(--db-line-2)]'}`}
                          style={{ clipPath: 'polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)' }}>
                          {i + 1} {words(phase)}{selectedUnit.phase === phase ? ' · current' : ''}
                        </li>
                      ))}
                    </ol>
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <Lbl label="Confirm phase update">
                        <select aria-label="Confirm phase update" className={inputCls} value={phaseDraft} onChange={(e) => setPhaseDraft(e.target.value)}>
                          {PHASES.map((phase) => <option key={phase} value={phase}>{words(phase)}</option>)}
                        </select>
                      </Lbl>
                      <button type="button" disabled={busy || !phaseDraft}
                        onClick={async () => {
                          if (phaseDraft === selectedUnit.phase) {
                            setNotice(`No phase change selected for ${selectedUnit.name} — status remains ${words(selectedUnit.phase)}. Choose a different phase, then confirm the update.`);
                            return;
                          }
                          const res = await run('unit-upsert', {
                            id: selectedUnit.id, name: selectedUnit.name, kind: selectedUnit.kind,
                            parentName: selectedUnit.parentName, commander: selectedUnit.commander,
                            firstSergeant: selectedUnit.firstSergeant, authorized: selectedUnit.authorized,
                            phase: phaseDraft,
                          });
                          if (res?.unit) setNotice(`Update confirmed on this board: ${selectedUnit.name} phase ${words(selectedUnit.phase)} → ${words(phaseDraft)}. Nothing was transmitted to any unit or command system.`);
                        }}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-bold text-[color:var(--db-card-2)] disabled:opacity-50" style={{ backgroundColor: AMBER }}>
                        Confirm update
                      </button>
                    </div>
                    <p className="mt-2 text-sm text-[color:var(--db-ink-2)]">A unit&apos;s status changes only when an update is confirmed — nothing changes on a guess.</p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3 text-sm">
                      <div className="rounded-lg bg-[color:var(--db-card)] p-3"><p className="font-semibold">Personnel</p><p className="text-[color:var(--db-muted)]">{selectedUnit.availablePersonnel} available of {selectedUnit.assignedPersonnel} assigned{selectedUnit.fillPct !== null ? ` · ${selectedUnit.fillPct}% fill` : ''}</p><div className="mt-2"><Bar pct={selectedUnit.fillPct} label="Fill" /></div></div>
                      <div className="rounded-lg bg-[color:var(--db-card)] p-3"><p className="font-semibold">Equipment</p><p className="text-[color:var(--db-muted)]">{selectedUnit.equipmentOperational} operational/deployed of {selectedUnit.equipmentInService} in service</p><div className="mt-2"><Bar pct={selectedUnit.equipmentPct} label="Equipment" /></div></div>
                      <div className="rounded-lg bg-[color:var(--db-card)] p-3"><p className="font-semibold">Training</p><p className="text-[color:var(--db-muted)]">{selectedUnit.trainingComplete} complete of {selectedUnit.trainingTotal} counted records</p><div className="mt-2"><Bar pct={selectedUnit.trainingPct} label="Training" /></div></div>
                    </div>
                  </>
                ) : (
                  <>
                    <Empty>No unit records yet. The readiness pillars above still derive from personnel/equipment/training/logistics records; unit phase and fill need a unit record.</Empty>
                    <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('units')}><Plus className="h-4 w-4" aria-hidden /> Add a unit</button>
                  </>
                )}
              </Section>

              <Section title="Training next" sub="Scheduled training records by recorded date — undated records list in Training, never placed on a calendar by guess">
                {nextTraining.length ? (
                  <ul className="grid gap-2 text-sm sm:grid-cols-2">
                    {nextTraining.map((t) => (
                      <li key={t.id} className="flex min-w-0 gap-3 rounded-lg bg-[color:var(--db-card)] px-3 py-2">
                        <span className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg border border-[color:var(--db-line-2)] bg-[color:var(--db-card-2)] text-center">
                          <span className="text-base font-bold leading-none">{t.date ? String(t.date).slice(8, 10) : '—'}</span>
                          <span className="text-[11px] uppercase tracking-wide text-[color:var(--db-muted)]">{t.date ? fmtDate(t.date).split(' ')[1] : 'no date'}</span>
                        </span>
                        <span className="min-w-0">
                          <strong>{t.title}</strong> · {words(t.kind)}{t.unit ? ` · ${t.unit}` : ''}
                          <span className="block text-[color:var(--db-muted)]">{fmtDate(t.date)} · {t.status}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No scheduled training records. Add dated records in Training; completion derives from complete vs counted records.</Empty>}
              </Section>
            </div>

            <div className="min-w-0 space-y-4">
              <Section title="Orders" sub={`${c.orders} records · ${c.ordersAwaitingAck} awaiting acknowledgement on this board`}>
                {board.orders.length ? (
                  <ul className="space-y-2 text-sm">
                    {board.orders.slice(0, 4).map((o) => (
                      <li key={o.id} className="rounded-lg bg-[color:var(--db-card)] p-3">
                        <p className="flex flex-wrap items-start justify-between gap-2">
                          <span className="font-semibold">{o.kind} — {o.title}</span>
                          <span className="rounded-full border border-[color:var(--db-line-2)] px-2 py-0.5 text-xs font-semibold text-[color:var(--db-ink-2)]">{o.acknowledged ? 'Acknowledged' : 'Awaiting ack'}</span>
                        </p>
                        <p className="text-[color:var(--db-muted)]">Issued {fmtWhen(o.issuedAt)}{o.issuedBy ? ` · ${o.issuedBy}` : ''}{o.acknowledged ? ` · acknowledged ${fmtWhen(o.acknowledgedAt)}` : ''}</p>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No order records. OPORD/FRAGO records here are planning records; saving one transmits nothing.</Empty>}
                <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('orders')}>Orders & comms</button>
              </Section>
              <Section title="Equipment readiness" sub={`${c.operationalAssets} operational/deployed of ${c.inServiceAssets} in service · mean recorded readiness ${board.readiness.meanAssetReadiness === null ? 'not recorded' : `${board.readiness.meanAssetReadiness}% (${board.readiness.assetReadinessRecorded} recorded, ${board.readiness.assetReadinessMissing} missing)`}`}>
                {Object.keys(board.assetByType).length ? (
                  <ul className="space-y-1 text-sm">
                    {Object.entries(board.assetByType).map(([type, v]: [string, Rec]) => (
                      <li key={type} className="rounded-lg bg-[color:var(--db-card)] px-3 py-2">
                        <span className="flex justify-between"><strong>{TYPE_LABEL[type] || words(type)}</strong><span>{v.operational + v.deployed} / {v.total - v.decommissioned} operational</span></span>
                        <span className="text-[color:var(--db-muted)]">{v.maintenance} in maintenance · {v.deployed} deployed · {v.decommissioned} decommissioned</span>
                        <span className="mt-1 block"><Bar pct={(v.total - v.decommissioned) > 0 ? Math.round(((v.operational + v.deployed) / (v.total - v.decommissioned)) * 100) : null} label={`${TYPE_LABEL[type] || words(type)} availability`} /></span>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No equipment records. Availability and mean readiness stay unrated — no fleet is invented.</Empty>}
              </Section>
              <Section title="Logistics" sub={`${c.supplyOpen} open · ${c.supplyDelivered} delivered · cancelled excluded from the pillar`}>
                {c.supply ? (
                  <ul className="space-y-1 text-sm">
                    {Object.entries(board.supplyByCategory).map(([cat, n]) => (
                      <li key={cat} className="flex justify-between rounded-lg bg-[color:var(--db-card)] px-3 py-2"><span>{words(cat)}</span><span>{String(n)} request(s)</span></li>
                    ))}
                    <li className="px-1 text-[color:var(--db-muted)]">Status: {Object.entries(board.supplyByStatus).map(([k, v]) => `${words(k)} ${v}`).join(' · ')}. Days of supply are not recorded, so none are shown.</li>
                  </ul>
                ) : <Empty>No supply requests. Request status derives from confirmed advances only.</Empty>}
              </Section>
              <Section title="Comms log" sub={`${c.comms} posts · ${c.commsUnacknowledged} unacknowledged · board log only, nothing transmitted`}>
                {board.comms.length ? (
                  <ul className="space-y-1.5 text-sm">
                    {board.comms.slice(0, 4).map((m) => (
                      <li key={m.id} className="rounded-lg bg-[color:var(--db-card)] px-3 py-2">
                        <span className="font-medium">{m.channel}</span> · {words(m.precedence)} · {m.acknowledged ? 'Acknowledged' : 'Unacknowledged'}
                        <span className="block text-[color:var(--db-muted)]">{fmtWhen(m.postedAt)} · {m.sender}</span>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No comms posts. Posts here are log records, not radio traffic.</Empty>}
              </Section>
              <Section title="Intelligence watchlist" sub={`${c.threatsActive} active of ${c.threats} · severity in words, source as recorded`}>
                {board.threats.length ? (
                  <ul className="space-y-1.5 text-sm">
                    {board.threats.slice(0, 4).map((t) => (
                      <li key={t.id} className="rounded-lg bg-[color:var(--db-card)] px-3 py-2">
                        <strong>{t.name}</strong> · {t.severity} · {t.status}
                        <span className="block text-[color:var(--db-muted)]">Source: {t.source || 'not recorded'} · added {fmtWhen(t.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No watchlist records. Nothing is assessed or sourced by the board itself.</Empty>}
                <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('contracts')}>DoD contracts (USAspending)</button>
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'units' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Units" sub={`${c.units} unit records · assigned personnel derive from personnel records naming the unit`}>
              {board.units.length ? (
                <ul className="space-y-2">
                  {board.units.map((u) => (
                    <li key={u.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                      <p><span className="font-semibold">{u.name}</span> · {words(u.kind)}{u.parentName ? ` · under ${u.parentName}` : ''} · phase {words(u.phase)}</p>
                      <p className="text-[color:var(--db-muted)]">
                        {u.commander ? `Commander ${u.commander}` : 'Commander not recorded'}
                        {u.firstSergeant ? ` · First Sergeant ${u.firstSergeant}` : ' · First Sergeant not recorded'}
                      </p>
                      <p>{u.assignedPersonnel} assigned{u.authorized != null ? ` / ${u.authorized} authorized · ${u.fillPct}% fill` : ' · authorized not recorded — fill not rated'} · {u.availablePersonnel} available</p>
                      <p className="text-[color:var(--db-muted)]">Equipment {u.equipmentOperational}/{u.equipmentInService} operational · Training {u.trainingComplete}/{u.trainingTotal} complete</p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        <button type="button" className={btnCls} aria-label={`Edit unit ${u.name}`} onClick={() => setUnitForm({ id: u.id, name: u.name, kind: u.kind, parentName: u.parentName || '', commander: u.commander || '', firstSergeant: u.firstSergeant || '', authorized: u.authorized == null ? '' : String(u.authorized), phase: u.phase })}>Edit</button>
                        <button type="button" className={btnCls} aria-label={`Select unit ${u.name} on dashboard`} onClick={() => { setSelectedUnitId(u.id); onRoomChange('dashboard'); }}>Dashboard</button>
                        <ArmDelete label={`Delete unit ${u.name}`} consequence="Delete this unit record? Personnel/equipment records naming it are preserved and read as unassigned to a unit record."
                          onConfirm={() => void run('unit-delete', { id: u.id })} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <Empty>No unit records. Add headquarters/companies with commander, First Sergeant, and authorized strength only where known — blank authorized stays unknown.</Empty>}
            </Section>
            <Section title={unitForm.id ? 'Edit unit record' : 'Add a unit'} sub="Authorized strength blank = not recorded; fill is never derived from a guessed authorization">
              <div className="grid gap-3 sm:grid-cols-2">
                <Lbl label="Unit name"><input aria-label="Unit name" className={inputCls} placeholder="e.g. Alpha Company" value={unitForm.name} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })} /></Lbl>
                <Lbl label="Unit kind">
                  <select aria-label="Unit kind" className={inputCls} value={unitForm.kind} onChange={(e) => setUnitForm({ ...unitForm, kind: e.target.value })}>
                    {['headquarters', 'company', 'platoon', 'detachment', 'other'].map((k) => <option key={k} value={k}>{words(k)}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Parent unit"><input aria-label="Parent unit" className={inputCls} placeholder="e.g. Battalion HQ" value={unitForm.parentName} onChange={(e) => setUnitForm({ ...unitForm, parentName: e.target.value })} /></Lbl>
                <Lbl label="Commander"><input aria-label="Commander" className={inputCls} placeholder="e.g. CPT Example" value={unitForm.commander} onChange={(e) => setUnitForm({ ...unitForm, commander: e.target.value })} /></Lbl>
                <Lbl label="First Sergeant"><input aria-label="First Sergeant" className={inputCls} placeholder="e.g. 1SG Example" value={unitForm.firstSergeant} onChange={(e) => setUnitForm({ ...unitForm, firstSergeant: e.target.value })} /></Lbl>
                <Lbl label="Authorized strength (blank if unknown)"><input aria-label="Authorized strength" type="number" min="0" className={inputCls} value={unitForm.authorized} onChange={(e) => setUnitForm({ ...unitForm, authorized: e.target.value })} /></Lbl>
                <Lbl label="Phase">
                  <select aria-label="Unit phase" className={inputCls} value={unitForm.phase} onChange={(e) => setUnitForm({ ...unitForm, phase: e.target.value })}>
                    {PHASES.map((phase) => <option key={phase} value={phase}>{words(phase)}</option>)}
                  </select>
                </Lbl>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={btnCls} disabled={busy || !unitForm.name.trim()} onClick={async () => {
                  const res = await run('unit-upsert', { ...unitForm, id: unitForm.id || undefined, authorized: unitForm.authorized.trim() === '' ? null : Number(unitForm.authorized) });
                  if (res?.unit) {
                    setSelectedUnitId(res.unit.id);
                    setNotice(`Unit record saved: ${res.unit.name} (${words(res.unit.kind)}, phase ${words(res.unit.phase)}${res.unit.authorized == null ? ', authorized not recorded' : `, authorized ${res.unit.authorized}`}).`);
                    setUnitForm({ id: '', name: '', kind: 'company', parentName: '', commander: '', firstSergeant: '', authorized: '', phase: 'prepare' });
                  }
                }}><Plus className="h-4 w-4" aria-hidden /> {unitForm.id ? 'Save unit record' : 'Add unit'}</button>
                {unitForm.id ? <button type="button" className={btnCls} onClick={() => setUnitForm({ id: '', name: '', kind: 'company', parentName: '', commander: '', firstSergeant: '', authorized: '', phase: 'prepare' })}>Cancel edit</button> : null}
              </div>
            </Section>
          </div>
        ) : null}

        {room === 'personnel' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Personnel roster" sub={`${c.personnel} records = ${Object.entries(board.byAvailability).map(([k, v]) => `${v} ${words(k)}`).join(' + ')} · ${c.unassignedPersonnel} not assigned to a unit record`}>
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[color:var(--db-faint)]" aria-hidden />
                <input aria-label="Search personnel" className={`${inputCls} pl-9`} placeholder="Search name, rank, MOS/job, unit…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              {filteredPersonnel.length ? (
                <ul className="space-y-2">
                  {filteredPersonnel.slice(0, 30).map((p) => (
                    <li key={p.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                      <p><span className="font-semibold">{p.name}</span>{p.rank ? ` · ${p.rank}` : ' · rank not recorded'}{p.role ? ` · ${p.role}` : ' · role/MOS not recorded'}</p>
                      <p className="text-[color:var(--db-muted)]">{p.unit ? `Unit ${p.unit}` : 'No unit recorded'}{p.assignment ? ` · assignment ${p.assignment}` : ''} · {words(p.availability)}</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <button type="button" className={btnCls} aria-label={`Edit personnel ${p.name}`} onClick={() => setPersonForm({ id: p.id, name: p.name, rank: p.rank || '', role: p.role || '', unit: p.unit || '', assignment: p.assignment || '', availability: p.availability })}>Edit</button>
                        <ArmDelete label={`Delete personnel ${p.name}`} consequence="Delete this personnel record? Unit assigned counts derive from records, so they drop by one."
                          onConfirm={() => void run('personnel-delete', { id: p.id }, `Personnel record deleted: ${p.name}.`)} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <Empty>{board.personnel.length ? 'No personnel records match that search.' : 'No personnel records. Add people with rank and role/MOS as recorded — no face wall, no invented strength.'}</Empty>}
              {filteredPersonnel.length > 30 ? <p className="mt-2 text-sm text-[color:var(--db-muted)]">+{filteredPersonnel.length - 30} more — search to narrow.</p> : null}
            </Section>
            <Section title={personForm.id ? 'Edit personnel record' : 'Add personnel'} sub="Availability words drive the personnel pillar: available ÷ all personnel records">
              <div className="grid gap-3 sm:grid-cols-2">
                <Lbl label="Name"><input aria-label="Personnel name" className={inputCls} placeholder="e.g. Soldier One" value={personForm.name} onChange={(e) => setPersonForm({ ...personForm, name: e.target.value })} /></Lbl>
                <Lbl label="Rank"><input aria-label="Personnel rank" className={inputCls} placeholder="e.g. SGT" value={personForm.rank} onChange={(e) => setPersonForm({ ...personForm, rank: e.target.value })} /></Lbl>
                <Lbl label="Role / MOS"><input aria-label="Personnel role" className={inputCls} placeholder="11B Infantry" value={personForm.role} onChange={(e) => setPersonForm({ ...personForm, role: e.target.value })} /></Lbl>
                <Lbl label="Unit">
                  <select aria-label="Personnel unit" className={inputCls} value={personForm.unit} onChange={(e) => setPersonForm({ ...personForm, unit: e.target.value })}>
                    <option value="">No unit recorded</option>
                    {unitOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                    {personForm.unit && !unitOptions.includes(personForm.unit) ? <option value={personForm.unit}>{personForm.unit} (no unit record)</option> : null}
                  </select>
                </Lbl>
                <Lbl label="Assignment"><input aria-label="Personnel assignment" className={inputCls} placeholder="e.g. 1st Platoon" value={personForm.assignment} onChange={(e) => setPersonForm({ ...personForm, assignment: e.target.value })} /></Lbl>
                <Lbl label="Availability">
                  <select aria-label="Personnel availability" className={inputCls} value={personForm.availability} onChange={(e) => setPersonForm({ ...personForm, availability: e.target.value })}>
                    {['available', 'deployed', 'transit', 'leave', 'unavailable'].map((k) => <option key={k} value={k}>{words(k)}</option>)}
                  </select>
                </Lbl>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={btnCls} disabled={busy || !personForm.name.trim()} onClick={async () => {
                  const res = await run('personnel-upsert', { ...personForm, id: personForm.id || undefined });
                  if (res?.person) {
                    setNotice(`Personnel record saved: ${res.person.name} (${words(res.person.availability)}${res.person.unit ? `, ${res.person.unit}` : ', no unit recorded'}).`);
                    setPersonForm({ id: '', name: '', rank: '', role: '', unit: '', assignment: '', availability: 'available' });
                  }
                }}><Plus className="h-4 w-4" aria-hidden /> {personForm.id ? 'Save personnel record' : 'Add personnel'}</button>
                {personForm.id ? <button type="button" className={btnCls} onClick={() => setPersonForm({ id: '', name: '', rank: '', role: '', unit: '', assignment: '', availability: 'available' })}>Cancel edit</button> : null}
              </div>
              <p className="mt-2 text-sm text-[color:var(--db-muted)]">By role/MOS as recorded: {Object.entries(board.byRole).map(([k, v]) => `${k} ${v}`).join(' · ') || 'none yet'}. MOS groups come from records only — no authorization table is invented.</p>
            </Section>
          </div>
        ) : null}

        {room === 'equipment' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Equipment" sub={`${c.operationalAssets} operational/deployed of ${c.inServiceAssets} in service · ${board.assetByStatus.maintenance} in maintenance · ${board.assetByStatus.decommissioned} decommissioned · readiness recorded on ${board.readiness.assetReadinessRecorded}, missing on ${board.readiness.assetReadinessMissing}`}>
              {board.assets.length ? (
                <ul className="space-y-2">
                  {board.assets.map((a) => (
                    <li key={a.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                      <p><span className="font-semibold">{a.designation}</span> · {TYPE_LABEL[a.type] || words(a.type)} · {words(a.status)}</p>
                      <p className="text-[color:var(--db-muted)]">
                        {a.assignedUnit ? `Assigned ${a.assignedUnit}` : 'No unit recorded'} · readiness {typeof a.readiness === 'number' ? `${a.readiness}% as recorded` : 'not recorded'}
                        {a.lat != null && a.lon != null ? ` · plotted ${Number(a.lat).toFixed(3)}, ${Number(a.lon).toFixed(3)}` : ' · no coordinates recorded — unmapped'}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <button type="button" className={btnCls} aria-label={`Edit equipment ${a.designation}`} onClick={() => setAssetForm({ id: a.id, designation: a.designation, type: a.type, status: a.status, readiness: typeof a.readiness === 'number' ? String(a.readiness) : '', assignedUnit: a.assignedUnit || '', lat: a.lat == null ? '' : String(a.lat), lon: a.lon == null ? '' : String(a.lon) })}>Edit</button>
                        <ArmDelete label={`Delete equipment ${a.designation}`} consequence="Delete this equipment record? Fleet counts derive from records, so they drop by one."
                          onConfirm={() => void run('asset-delete', { id: a.id }, `Equipment record deleted: ${a.designation}.`)} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <Empty>No equipment records. Add fleets by type/status; readiness blank stays not recorded, never 100% by default.</Empty>}
            </Section>
            <Section title={assetForm.id ? 'Edit equipment record' : 'Add equipment'} sub="Status drives availability; readiness % is operator-recorded and optional — blank readiness or coordinates clear the recorded value">
              <div className="grid gap-3 sm:grid-cols-2">
                <Lbl label="Designation"><input aria-label="Equipment designation" className={inputCls} placeholder="e.g. Vehicle 1" value={assetForm.designation} onChange={(e) => setAssetForm({ ...assetForm, designation: e.target.value })} /></Lbl>
                <Lbl label="Type">
                  <select aria-label="Equipment type" className={inputCls} value={assetForm.type} onChange={(e) => setAssetForm({ ...assetForm, type: e.target.value })}>
                    {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Status">
                  <select aria-label="Equipment status" className={inputCls} value={assetForm.status} onChange={(e) => setAssetForm({ ...assetForm, status: e.target.value })}>
                    {['operational', 'maintenance', 'deployed', 'decommissioned'].map((k) => <option key={k} value={k}>{words(k)}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Readiness % (blank if not recorded)"><input aria-label="Equipment readiness" type="number" min="0" max="100" className={inputCls} value={assetForm.readiness} onChange={(e) => setAssetForm({ ...assetForm, readiness: e.target.value })} /></Lbl>
                <Lbl label="Assigned unit">
                  <select aria-label="Equipment assigned unit" className={inputCls} value={assetForm.assignedUnit} onChange={(e) => setAssetForm({ ...assetForm, assignedUnit: e.target.value })}>
                    <option value="">No unit recorded</option>
                    {unitOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                    {assetForm.assignedUnit && !unitOptions.includes(assetForm.assignedUnit) ? <option value={assetForm.assignedUnit}>{assetForm.assignedUnit} (no unit record)</option> : null}
                  </select>
                </Lbl>
                <Lbl label="Latitude (optional)"><input aria-label="Equipment latitude" type="number" step="any" className={inputCls} placeholder="e.g. 41.710" value={assetForm.lat} onChange={(e) => setAssetForm({ ...assetForm, lat: e.target.value })} /></Lbl>
                <Lbl label="Longitude (optional)"><input aria-label="Equipment longitude" type="number" step="any" className={inputCls} placeholder="e.g. -73.910" value={assetForm.lon} onChange={(e) => setAssetForm({ ...assetForm, lon: e.target.value })} /></Lbl>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={btnCls} disabled={busy || !assetForm.designation.trim()} onClick={async () => {
                  const res = await run('asset-upsert', {
                    ...assetForm, id: assetForm.id || undefined,
                    readiness: assetForm.readiness.trim() === '' ? null : Number(assetForm.readiness),
                    lat: assetForm.lat.trim() === '' ? null : Number(assetForm.lat),
                    lon: assetForm.lon.trim() === '' ? null : Number(assetForm.lon),
                  });
                  if (res?.asset) {
                    setNotice(`Equipment record saved: ${res.asset.designation} (${words(res.asset.status)}${typeof res.asset.readiness === 'number' ? `, readiness ${res.asset.readiness}% as recorded` : ', readiness not recorded'}).`);
                    setAssetForm({ id: '', designation: '', type: 'vehicle', status: 'operational', readiness: '', assignedUnit: '', lat: '', lon: '' });
                  }
                }}><Plus className="h-4 w-4" aria-hidden /> {assetForm.id ? 'Save equipment record' : 'Add equipment'}</button>
                {assetForm.id ? <button type="button" className={btnCls} onClick={() => setAssetForm({ id: '', designation: '', type: 'vehicle', status: 'operational', readiness: '', assignedUnit: '', lat: '', lon: '' })}>Cancel edit</button> : null}
              </div>
              <p className="mt-2 text-sm text-[color:var(--db-muted)]">Deadline is not a recorded status here — maintenance and decommissioned are the recorded non-operational states; no deadline count is invented.</p>
            </Section>
          </div>
        ) : null}

        {room === 'training' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Training" sub={`${c.trainingComplete} complete of ${c.trainingCounted} counted records (cancelled excluded) · pillar ${pillars.training.pct === null ? 'not rated' : `${pillars.training.pct}%`}`}>
              {board.training.length ? (
                <ul className="space-y-2">
                  {board.training.map((t) => (
                    <li key={t.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                      <p><span className="font-semibold">{t.title}</span> · {words(t.kind)}{t.unit ? ` · ${t.unit}` : ''} · {t.status}</p>
                      <p className="text-[color:var(--db-muted)]">{fmtDate(t.date)}{t.note ? ` · ${t.note}` : ''}{t.calendarEventId ? ' · on Calendar' : ''}</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {t.status === 'scheduled' ? (
                          <>
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Mark training complete ${t.title}`}
                              onClick={() => void run('training-upsert', { id: t.id, title: t.title, unit: t.unit, kind: t.kind, date: t.date, note: t.note, status: 'complete' }, `Training marked complete on this board: ${t.title}. Completion derives from records; no standard is certified here.`)}>Mark complete</button>
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Cancel training ${t.title}`}
                              onClick={() => void run('training-upsert', { id: t.id, title: t.title, unit: t.unit, kind: t.kind, date: t.date, note: t.note, status: 'cancelled' }, `Training cancelled on this board: ${t.title}. Cancelled records are excluded from the pillar.`)}>Cancel record</button>
                            <button type="button" className={btnCls} disabled={busy || !t.date} aria-label={`Send training ${t.title} to Calendar`}
                              onClick={() => void run('readiness-calendar-training', { trainingId: t.id })}>
                              <CalendarPlus className="h-4 w-4" aria-hidden /> Send to Calendar
                            </button>
                          </>
                        ) : null}
                        <button type="button" className={btnCls} aria-label={`Edit training ${t.title}`} onClick={() => setTrainingForm({ id: t.id, title: t.title, unit: t.unit || '', kind: t.kind, date: t.date || '', status: t.status, note: t.note || '' })}>Edit</button>
                        <ArmDelete label={`Delete training ${t.title}`} consequence="Delete this training record? The training pillar derives from records, so it recomputes without it."
                          onConfirm={() => void run('training-delete', { id: t.id }, `Training record deleted: ${t.title}.`)} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <Empty>No training records. Add range/field/maintenance/medical records with real dates; the calendar shows recorded dates only.</Empty>}
            </Section>
            <Section title={trainingForm.id ? 'Edit training record' : 'Add training'} sub="Date optional — undated records list but never send to Calendar or place on a timeline by guess">
              <div className="grid gap-3 sm:grid-cols-2">
                <Lbl label="Title"><input aria-label="Training title" className={inputCls} placeholder="e.g. Squad live-fire" value={trainingForm.title} onChange={(e) => setTrainingForm({ ...trainingForm, title: e.target.value })} /></Lbl>
                <Lbl label="Unit">
                  <select aria-label="Training unit" className={inputCls} value={trainingForm.unit} onChange={(e) => setTrainingForm({ ...trainingForm, unit: e.target.value })}>
                    <option value="">No unit recorded</option>
                    {unitOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Kind">
                  <select aria-label="Training kind" className={inputCls} value={trainingForm.kind} onChange={(e) => setTrainingForm({ ...trainingForm, kind: e.target.value })}>
                    {['range', 'field_exercise', 'maintenance', 'medical', 'classroom', 'other'].map((k) => <option key={k} value={k}>{words(k)}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Date"><input aria-label="Training date" type="date" className={inputCls} value={trainingForm.date} onChange={(e) => setTrainingForm({ ...trainingForm, date: e.target.value })} /></Lbl>
                <Lbl label="Status">
                  <select aria-label="Training status" className={inputCls} value={trainingForm.status} onChange={(e) => setTrainingForm({ ...trainingForm, status: e.target.value })}>
                    {['scheduled', 'complete', 'cancelled'].map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Note"><input aria-label="Training note" className={inputCls} placeholder="e.g. note" value={trainingForm.note} onChange={(e) => setTrainingForm({ ...trainingForm, note: e.target.value })} /></Lbl>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={btnCls} disabled={busy || !trainingForm.title.trim()} onClick={async () => {
                  const res = await run('training-upsert', { ...trainingForm, id: trainingForm.id || undefined, date: trainingForm.date || null });
                  if (res?.training) {
                    setNotice(`Training record saved: ${res.training.title} (${res.training.status}${res.training.date ? `, ${fmtDate(res.training.date)}` : ', no date recorded'}).`);
                    setTrainingForm({ id: '', title: '', unit: '', kind: 'range', date: '', status: 'scheduled', note: '' });
                  }
                }}><Plus className="h-4 w-4" aria-hidden /> {trainingForm.id ? 'Save training record' : 'Add training'}</button>
                {trainingForm.id ? <button type="button" className={btnCls} onClick={() => setTrainingForm({ id: '', title: '', unit: '', kind: 'range', date: '', status: 'scheduled', note: '' })}>Cancel edit</button> : null}
              </div>
              <p className="mt-2 text-sm text-[color:var(--db-muted)]">Tasks-to-standard and qualification currency are not recorded fields here — completion means the record was marked complete, nothing more.</p>
            </Section>
          </div>
        ) : null}

        {room === 'orders' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <Section title="Orders" sub={`${c.orders} records · ${c.ordersAwaitingAck} awaiting acknowledgement · records only, nothing transmitted`}>
                {board.orders.length ? (
                  <ul className="space-y-2">
                    {board.orders.map((o) => (
                      <li key={o.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                        <p><span className="font-semibold">{o.kind} — {o.title}</span></p>
                        <p className="text-[color:var(--db-muted)]">Issued {fmtWhen(o.issuedAt)}{o.issuedBy ? ` · ${o.issuedBy}` : ' · issuer not recorded'} · {o.acknowledged ? `Acknowledged ${fmtWhen(o.acknowledgedAt)}` : 'Awaiting ack'}</p>
                        {o.body ? <p className="mt-1 whitespace-pre-wrap">{o.body}</p> : null}
                        {o.ackNote ? <p className="text-[color:var(--db-muted)]">Ack note: {o.ackNote}</p> : null}
                        <div className="mt-1 flex flex-wrap gap-1">
                          {!o.acknowledged ? (
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Acknowledge order ${o.title}`}
                              onClick={() => void run('order-ack', { id: o.id })}>Acknowledge on this board</button>
                          ) : null}
                          <button type="button" className={btnCls} aria-label={`Edit order ${o.title}`} onClick={() => setOrderForm({ id: o.id, title: o.title, kind: o.kind, issuedBy: o.issuedBy || '', body: o.body || '' })}>Edit</button>
                          <ArmDelete label={`Delete order ${o.title}`} consequence="Delete this order record? Acknowledgement history on it goes with it."
                            onConfirm={() => void run('order-delete', { id: o.id }, `Order record deleted: ${o.title}.`)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No order records. Add OPORD/FRAGO planning records — issuing here sends nothing to any unit.</Empty>}
              </Section>
              <Section title={orderForm.id ? 'Edit order record' : 'Record an order'} sub="Unclassified planning text only — do not enter classified information; editing preserves issue time and acknowledgement">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Lbl label="Order title"><input aria-label="Order title" className={inputCls} placeholder="e.g. FRAGO 01 — training area change" value={orderForm.title} onChange={(e) => setOrderForm({ ...orderForm, title: e.target.value })} /></Lbl>
                  <Lbl label="Kind">
                    <select aria-label="Order kind" className={inputCls} value={orderForm.kind} onChange={(e) => setOrderForm({ ...orderForm, kind: e.target.value })}>
                      {['OPORD', 'FRAGO', 'WARNO', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Issued by"><input aria-label="Order issued by" className={inputCls} placeholder="e.g. S-3" value={orderForm.issuedBy} onChange={(e) => setOrderForm({ ...orderForm, issuedBy: e.target.value })} /></Lbl>
                  <Lbl label="Body"><input aria-label="Order body" className={inputCls} placeholder="e.g. unclassified planning note" value={orderForm.body} onChange={(e) => setOrderForm({ ...orderForm, body: e.target.value })} /></Lbl>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btnCls} disabled={busy || !orderForm.title.trim()} onClick={async () => {
                    const res = await run('order-upsert', { ...orderForm, id: orderForm.id || undefined });
                    if (res?.order) setOrderForm({ id: '', title: '', kind: 'FRAGO', issuedBy: '', body: '' });
                  }}><Plus className="h-4 w-4" aria-hidden /> {orderForm.id ? 'Save order record' : 'Record order'}</button>
                  {orderForm.id ? <button type="button" className={btnCls} onClick={() => setOrderForm({ id: '', title: '', kind: 'FRAGO', issuedBy: '', body: '' })}>Cancel edit</button> : null}
                </div>
              </Section>
            </div>
            <div className="min-w-0 space-y-4">
              <Section title="Comms log" sub={`${c.comms} posts · ${c.commsUnacknowledged} unacknowledged · log records only, not radio traffic, nothing transmitted`}>
                {board.comms.length ? (
                  <ul className="space-y-2">
                    {board.comms.slice(0, 12).map((m) => (
                      <li key={m.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                        <p><span className="font-semibold">{m.channel}</span> · {words(m.precedence)} · {m.acknowledged ? `Acknowledged ${fmtWhen(m.acknowledgedAt)}` : 'Unacknowledged'}</p>
                        <p className="mt-0.5">{m.body}</p>
                        <p className="text-[color:var(--db-muted)]">{fmtWhen(m.postedAt)} · {m.sender} · label as recorded: {words(m.classification)} (operator label, not a classification determination)</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {!m.acknowledged ? (
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Acknowledge comms post ${m.channel}`}
                              onClick={() => void run('comms-ack', { id: m.id }, `Comms post acknowledged on this board: ${m.channel}. Nothing was transmitted.`)}>Acknowledge</button>
                          ) : null}
                          <button type="button" className={btnCls} aria-label={`Edit comms post ${m.channel}`} onClick={() => setCommsForm({ id: m.id, channel: m.channel, body: m.body, precedence: m.precedence, sender: m.sender || '' })}>Edit</button>
                          <ArmDelete label={`Delete comms post ${m.channel}`} consequence="Delete this comms log record?"
                            onConfirm={() => void run('comms-delete', { id: m.id }, `Comms post deleted: ${m.channel}.`)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No comms posts. Post log entries here; they are records, not transmissions.</Empty>}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Lbl label="Channel"><input aria-label="Comms channel" className={inputCls} placeholder="e.g. BN Net" value={commsForm.channel} onChange={(e) => setCommsForm({ ...commsForm, channel: e.target.value })} /></Lbl>
                  <Lbl label="Sender"><input aria-label="Comms sender" className={inputCls} placeholder="e.g. S-3" value={commsForm.sender} onChange={(e) => setCommsForm({ ...commsForm, sender: e.target.value })} /></Lbl>
                  <Lbl label="Precedence">
                    <select aria-label="Comms precedence" className={inputCls} value={commsForm.precedence} onChange={(e) => setCommsForm({ ...commsForm, precedence: e.target.value })}>
                      {['routine', 'priority', 'immediate', 'flash'].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Message"><input aria-label="Comms message" className={inputCls} placeholder="e.g. check-in complete" value={commsForm.body} onChange={(e) => setCommsForm({ ...commsForm, body: e.target.value })} /></Lbl>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btnCls} disabled={busy || !commsForm.channel.trim() || !commsForm.body.trim()} onClick={async () => {
                    const editing = Boolean(commsForm.id);
                    const res = editing
                      ? await run('comms-update', { id: commsForm.id, channel: commsForm.channel, body: commsForm.body, precedence: commsForm.precedence, sender: commsForm.sender })
                      : await run('comms-post', { channel: commsForm.channel, body: commsForm.body, precedence: commsForm.precedence, sender: commsForm.sender, classification: 'unclassified' });
                    if (res?.message) {
                      setNotice(editing
                        ? `Comms log record edited: ${res.message.channel}. Acknowledgement state was preserved; nothing was transmitted.`
                        : `Comms log record posted: ${res.message.channel}. This is a board log entry — nothing was transmitted.`);
                      setCommsForm({ id: '', channel: '', body: '', precedence: 'routine', sender: '' });
                    }
                  }}><Radio className="h-4 w-4" aria-hidden /> {commsForm.id ? 'Save comms record' : 'Post to comms log'}</button>
                  {commsForm.id ? <button type="button" className={btnCls} onClick={() => setCommsForm({ id: '', channel: '', body: '', precedence: 'routine', sender: '' })}>Cancel edit</button> : null}
                </div>
                {board.commsTruncation?.truncated ? <p className="mt-2 text-sm text-[color:var(--db-muted)]">Showing the latest {board.commsTruncation.shown} of {board.commsTruncation.total} comms posts on the board aggregate; counts cover all posts.</p> : null}
                <p className="mt-2 text-sm text-[color:var(--db-muted)]">New posts are recorded unclassified. This board is not a secure comms system — never enter classified information.</p>
              </Section>
              <Section title="Mission tasks" sub={`${c.tasksComplete} complete of ${c.tasks} · phases shaping/decisive/sustainment/transition · dependencies from records`}>
                {board.tasks.length ? (
                  <ul className="space-y-2">
                    {board.tasks.map((t) => {
                      const blockedBy = (t.dependsOn || []).map((id: string) => board.tasks.find((x) => x.id === id)).filter((d: Rec) => d && d.status !== 'complete');
                      return (
                        <li key={t.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                          <p><span className="font-semibold">{t.name}</span> · {words(t.phase)} · {words(t.status)}{t.owner ? ` · owner ${t.owner}` : ''} · starts +{t.startOffset || 0}h · {t.durationHours}h planned</p>
                          {blockedBy.length ? <p className="text-[color:var(--db-ink-2)]">Waiting on: {blockedBy.map((d: Rec) => d.name).join(', ')}</p> : null}
                          <div className="mt-1 flex flex-wrap gap-1">
                            {['pending', 'in_progress', 'complete', 'blocked'].filter((st) => st !== t.status).map((st) => (
                              <button key={st} type="button" className={btnCls} disabled={busy} aria-label={`Mark task ${t.name} ${words(st)}`}
                                onClick={() => void run('mission-task-update', { id: t.id, status: st }, `Mission task ${t.name}: ${words(st)} (record confirmed).`)}>{words(st)}</button>
                            ))}
                            <button type="button" className={btnCls} aria-label={`Edit task ${t.name}`} onClick={() => setTaskForm({ id: t.id, name: t.name, phase: t.phase, owner: t.owner || '', durationHours: String(t.durationHours ?? 24), startOffset: String(t.startOffset ?? 0), dependsOn: (t.dependsOn || [])[0] || '' })}>Edit</button>
                            <ArmDelete label={`Delete task ${t.name}`} consequence="Delete this mission task? Dependency references to it are stripped."
                              onConfirm={() => void run('mission-task-delete', { id: t.id }, `Mission task deleted: ${t.name}.`)} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : <Empty>No mission tasks. Add phased tasks with dependencies; blocked state derives from incomplete dependencies.</Empty>}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Lbl label="Task name"><input aria-label="Task name" className={inputCls} placeholder="e.g. Prepare range" value={taskForm.name} onChange={(e) => setTaskForm({ ...taskForm, name: e.target.value })} /></Lbl>
                  <Lbl label="Phase">
                    <select aria-label="Task phase" className={inputCls} value={taskForm.phase} onChange={(e) => setTaskForm({ ...taskForm, phase: e.target.value })}>
                      {['shaping', 'decisive', 'sustainment', 'transition'].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Owner"><input aria-label="Task owner" className={inputCls} placeholder="e.g. Alpha Company" value={taskForm.owner} onChange={(e) => setTaskForm({ ...taskForm, owner: e.target.value })} /></Lbl>
                  <Lbl label="Duration hours"><input aria-label="Task duration hours" type="number" min="1" className={inputCls} value={taskForm.durationHours} onChange={(e) => setTaskForm({ ...taskForm, durationHours: e.target.value })} /></Lbl>
                  <Lbl label="Start offset hours"><input aria-label="Task start offset hours" type="number" min="0" className={inputCls} value={taskForm.startOffset} onChange={(e) => setTaskForm({ ...taskForm, startOffset: e.target.value })} /></Lbl>
                  <Lbl label="Depends on">
                    <select aria-label="Task depends on" className={inputCls} value={taskForm.dependsOn} onChange={(e) => setTaskForm({ ...taskForm, dependsOn: e.target.value })}>
                      <option value="">No dependency</option>
                      {board.tasks.filter((t) => t.id !== taskForm.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </Lbl>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btnCls} disabled={busy || !taskForm.name.trim()} onClick={async () => {
                    const payload = { name: taskForm.name, phase: taskForm.phase, owner: taskForm.owner, durationHours: Number(taskForm.durationHours) || 24, startOffset: Number(taskForm.startOffset) || 0, dependsOn: taskForm.dependsOn ? [taskForm.dependsOn] : [] };
                    const editing = Boolean(taskForm.id);
                    const res = editing
                      ? await run('mission-task-update', { id: taskForm.id, ...payload })
                      : await run('mission-task-add', payload);
                    if (res?.task) {
                      setNotice(editing
                        ? `Mission task edited: ${res.task.name} (${words(res.task.phase)}, ${words(res.task.status)} preserved).`
                        : `Mission task recorded: ${res.task.name} (${words(res.task.phase)}, pending).`);
                      setTaskForm({ id: '', name: '', phase: 'shaping', owner: '', durationHours: '24', startOffset: '0', dependsOn: '' });
                    }
                  }}><Plus className="h-4 w-4" aria-hidden /> {taskForm.id ? 'Save mission task' : 'Add mission task'}</button>
                  {taskForm.id ? <button type="button" className={btnCls} onClick={() => setTaskForm({ id: '', name: '', phase: 'shaping', owner: '', durationHours: '24', startOffset: '0', dependsOn: '' })}>Cancel edit</button> : null}
                </div>
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'logistics' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Supply requests" sub={`${c.supplyOpen} open · ${c.supplyDelivered} delivered · ${board.supplyByStatus.cancelled} cancelled · pillar delivered ÷ (delivered + open)`}>
              {board.supply.length ? (
                <ul className="space-y-2">
                  {board.supply.map((r) => {
                    const flow = ['requested', 'approved', 'in_transit', 'delivered'];
                    const next = flow[flow.indexOf(r.status) + 1];
                    return (
                      <li key={r.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                        <p><span className="font-semibold">{r.item}</span> ×{r.quantity} · {words(r.category)} · {r.priority} · {words(r.status)}</p>
                        <p className="text-[color:var(--db-muted)]">{r.destination ? `Destination ${r.destination} · ` : ''}{r.requestedBy ? `requested by ${r.requestedBy} · ` : ''}requested {fmtWhen(r.createdAt)} · history {(r.history || []).map((h: Rec) => words(h.status)).join(' → ')}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {next ? (
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Advance supply ${r.item} to ${words(next)}`}
                              onClick={() => void run('supply-advance', { id: r.id }, `Supply request ${r.item}: ${words(next)} (record confirmed). Delivery here means the record was advanced — confirm receipt through your real channel.`)}>Confirm {words(next)}</button>
                          ) : null}
                          {r.status !== 'delivered' && r.status !== 'cancelled' ? (
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Cancel supply ${r.item}`}
                              onClick={() => void run('supply-advance', { id: r.id, status: 'cancelled' }, `Supply request cancelled on this board: ${r.item}.`)}>Cancel request</button>
                          ) : null}
                          <button type="button" className={btnCls} aria-label={`Edit supply ${r.item}`} onClick={() => setSupplyForm({ id: r.id, item: r.item, quantity: String(r.quantity), category: r.category, priority: r.priority, destination: r.destination || '', requestedBy: r.requestedBy || '' })}>Edit</button>
                          <ArmDelete label={`Delete supply ${r.item}`} consequence="Delete this supply request record and its history?"
                            onConfirm={() => void run('supply-delete', { id: r.id }, `Supply request deleted: ${r.item}.`)} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : <Empty>No supply requests. Categories are recorded as entered; days of supply are not a recorded field, so none are derived or shown.</Empty>}
            </Section>
            <Section title={supplyForm.id ? 'Edit supply request' : 'New supply request'} sub="Status advances only on confirmed updates: requested → approved → in transit → delivered; editing preserves status and history">
              <div className="grid gap-3 sm:grid-cols-2">
                <Lbl label="Item"><input aria-label="Supply item" className={inputCls} placeholder="e.g. MRE cases" value={supplyForm.item} onChange={(e) => setSupplyForm({ ...supplyForm, item: e.target.value })} /></Lbl>
                <Lbl label="Quantity"><input aria-label="Supply quantity" type="number" min="1" className={inputCls} value={supplyForm.quantity} onChange={(e) => setSupplyForm({ ...supplyForm, quantity: e.target.value })} /></Lbl>
                <Lbl label="Category">
                  <select aria-label="Supply category" className={inputCls} value={supplyForm.category} onChange={(e) => setSupplyForm({ ...supplyForm, category: e.target.value })}>
                    {['rations', 'fuel', 'ammunition', 'medical', 'parts', 'equipment'].map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Priority">
                  <select aria-label="Supply priority" className={inputCls} value={supplyForm.priority} onChange={(e) => setSupplyForm({ ...supplyForm, priority: e.target.value })}>
                    {['routine', 'priority', 'urgent', 'flash'].map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Destination"><input aria-label="Supply destination" className={inputCls} placeholder="e.g. Alpha Company" value={supplyForm.destination} onChange={(e) => setSupplyForm({ ...supplyForm, destination: e.target.value })} /></Lbl>
                <Lbl label="Requested by"><input aria-label="Supply requested by" className={inputCls} placeholder="e.g. S-4" value={supplyForm.requestedBy} onChange={(e) => setSupplyForm({ ...supplyForm, requestedBy: e.target.value })} /></Lbl>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={btnCls} disabled={busy || !supplyForm.item.trim() || !supplyForm.quantity} onClick={async () => {
                  const payload = { item: supplyForm.item, quantity: Number(supplyForm.quantity), category: supplyForm.category, priority: supplyForm.priority, destination: supplyForm.destination, requestedBy: supplyForm.requestedBy };
                  const editing = Boolean(supplyForm.id);
                  const res = editing
                    ? await run('supply-update', { id: supplyForm.id, ...payload })
                    : await run('supply-request', payload);
                  if (res?.request) {
                    setNotice(editing
                      ? `Supply request edited: ${res.request.item} ×${res.request.quantity} (${words(res.request.status)} and history preserved). No requisition was submitted anywhere.`
                      : `Supply request recorded: ${res.request.item} ×${res.request.quantity} (${res.request.priority}, requested). No requisition was submitted anywhere.`);
                    setSupplyForm({ id: '', item: '', quantity: '', category: 'rations', priority: 'routine', destination: '', requestedBy: '' });
                  }
                }}><Plus className="h-4 w-4" aria-hidden /> {supplyForm.id ? 'Save supply request' : 'Record supply request'}</button>
                {supplyForm.id ? <button type="button" className={btnCls} onClick={() => setSupplyForm({ id: '', item: '', quantity: '', category: 'rations', priority: 'routine', destination: '', requestedBy: '' })}>Cancel edit</button> : null}
              </div>
              <p className="mt-2 text-sm text-[color:var(--db-muted)]">By category: {Object.entries(board.supplyByCategory).map(([k, v]) => `${words(k)} ${v}`).join(' · ') || 'none yet'}. Days of supply are not a recorded field, so none are derived or shown; supply classes from the concept are likewise not recorded fields — categories and statuses above are the honest basis. No requisition was submitted anywhere.</p>
            </Section>
          </div>
        ) : null}

        {room === 'intelligence' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <Section title="Watchlist" sub={`${c.threatsActive} active of ${c.threats} · severity ${Object.entries(board.threatBySeverity).map(([k, v]) => `${k} ${v}`).join(' · ')} · operator records, source as recorded`}>
                {board.threats.length ? (
                  <ul className="space-y-2">
                    {board.threats.map((t) => (
                      <li key={t.id} className="rounded-lg border border-[color:var(--db-line)] bg-[color:var(--db-card)] p-3 text-sm">
                        <p><span className="font-semibold">{t.name}</span> · {t.severity} · {t.status} · {words(t.category)}</p>
                        <p className="text-[color:var(--db-muted)]">
                          Source: {t.source || 'not recorded'} · added {fmtWhen(t.createdAt)}
                          {t.region ? ` · region ${t.region}` : ''}
                          {t.lat != null && t.lon != null ? ` · plotted ${Number(t.lat).toFixed(3)}, ${Number(t.lon).toFixed(3)}` : ' · no coordinates — unmapped'}
                        </p>
                        {t.note ? <p className="mt-0.5">{t.note}</p> : null}
                        <p className="text-[color:var(--db-muted)]">History: {(t.history || []).map((h: Rec) => `${h.event} (${h.severity})`).join(' → ')}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <button type="button" className={btnCls} disabled={busy || t.severity === 'critical'} aria-label={`Escalate watchlist ${t.name}`}
                            onClick={() => void run('threat-escalate', { id: t.id, direction: 'up' }, `Watchlist severity escalated on this board: ${t.name}. This is an operator record change, not an intelligence assessment.`)}>Escalate</button>
                          <button type="button" className={btnCls} disabled={busy || t.severity === 'low'} aria-label={`De-escalate watchlist ${t.name}`}
                            onClick={() => void run('threat-escalate', { id: t.id, direction: 'down' }, `Watchlist severity de-escalated on this board: ${t.name}.`)}>De-escalate</button>
                          {t.status !== 'neutralized' ? (
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Close watchlist ${t.name}`}
                              onClick={() => void run('threat-update', { id: t.id, status: 'neutralized' }, `Watchlist item closed on this board: ${t.name} (status neutralized as recorded).`)}>Close item</button>
                          ) : (
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Reopen watchlist ${t.name}`}
                              onClick={() => void run('threat-update', { id: t.id, status: 'watching' }, `Watchlist item reopened: ${t.name} (watching).`)}>Reopen</button>
                          )}
                          <button type="button" className={btnCls} aria-label={`Edit watchlist ${t.name}`} onClick={() => setThreatForm({ id: t.id, name: t.name, category: t.category || 'general', severity: t.severity, region: t.region || '', source: t.source || '', note: t.note || '', lat: t.lat == null ? '' : String(t.lat), lon: t.lon == null ? '' : String(t.lon) })}>Edit</button>
                          <ArmDelete label={`Delete watchlist ${t.name}`} consequence="Delete this watchlist record and its history?"
                            onConfirm={() => void run('threat-delete', { id: t.id }, `Watchlist record deleted: ${t.name}.`)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No watchlist records. The board assesses nothing itself — add items with source and date so severity never floats free of provenance.</Empty>}
                <p className="mt-2 text-sm text-[color:var(--db-muted)]">Severity changes are operator record changes, not intelligence assessments. No targeting or enemy imagery is rendered.</p>
              </Section>
              <Section title={threatForm.id ? 'Edit watchlist item' : 'Add watchlist item'} sub="Unclassified planning records only — source and date travel with severity; blank coordinates clear the plotted position">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Lbl label="Name"><input aria-label="Watchlist name" className={inputCls} placeholder="e.g. Route clearance concern" value={threatForm.name} onChange={(e) => setThreatForm({ ...threatForm, name: e.target.value })} /></Lbl>
                  <Lbl label="Category"><input aria-label="Watchlist category" className={inputCls} placeholder="general" value={threatForm.category} onChange={(e) => setThreatForm({ ...threatForm, category: e.target.value })} /></Lbl>
                  <Lbl label="Severity">
                    <select aria-label="Watchlist severity" className={inputCls} value={threatForm.severity} onChange={(e) => setThreatForm({ ...threatForm, severity: e.target.value })}>
                      {['low', 'medium', 'high', 'critical'].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Region"><input aria-label="Watchlist region" className={inputCls} placeholder="e.g. Training area" value={threatForm.region} onChange={(e) => setThreatForm({ ...threatForm, region: e.target.value })} /></Lbl>
                  <Lbl label="Source"><input aria-label="Watchlist source" className={inputCls} placeholder="e.g. S-2 report, date" value={threatForm.source} onChange={(e) => setThreatForm({ ...threatForm, source: e.target.value })} /></Lbl>
                  <Lbl label="Note"><input aria-label="Watchlist note" className={inputCls} placeholder="e.g. note" value={threatForm.note} onChange={(e) => setThreatForm({ ...threatForm, note: e.target.value })} /></Lbl>
                  <Lbl label="Latitude (optional)"><input aria-label="Watchlist latitude" type="number" step="any" className={inputCls} value={threatForm.lat} onChange={(e) => setThreatForm({ ...threatForm, lat: e.target.value })} /></Lbl>
                  <Lbl label="Longitude (optional)"><input aria-label="Watchlist longitude" type="number" step="any" className={inputCls} value={threatForm.lon} onChange={(e) => setThreatForm({ ...threatForm, lon: e.target.value })} /></Lbl>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btnCls} disabled={busy || !threatForm.name.trim()} onClick={async () => {
                    const payload = {
                      name: threatForm.name, category: threatForm.category, severity: threatForm.severity,
                      region: threatForm.region, source: threatForm.source, note: threatForm.note,
                      lat: threatForm.lat.trim() === '' ? null : Number(threatForm.lat),
                      lon: threatForm.lon.trim() === '' ? null : Number(threatForm.lon),
                    };
                    const editing = Boolean(threatForm.id);
                    const res = editing
                      ? await run('threat-update', { id: threatForm.id, ...payload })
                      : await run('threat-add', payload);
                    if (res?.threat) {
                      setNotice(editing
                        ? `Watchlist record edited: ${res.threat.name} (${res.threat.severity}, source ${res.threat.source || 'not recorded'}). Status and history were preserved.`
                        : `Watchlist record added: ${res.threat.name} (${res.threat.severity}, source ${res.threat.source || 'not recorded'}).`);
                      setThreatForm({ id: '', name: '', category: 'general', severity: 'medium', region: '', source: '', note: '', lat: '', lon: '' });
                    }
                  }}><Plus className="h-4 w-4" aria-hidden /> {threatForm.id ? 'Save watchlist item' : 'Add watchlist item'}</button>
                  {threatForm.id ? <button type="button" className={btnCls} onClick={() => setThreatForm({ id: '', name: '', category: 'general', severity: 'medium', region: '', source: '', note: '', lat: '', lon: '' })}>Cancel edit</button> : null}
                </div>
              </Section>
            </div>
            <div className="min-w-0 space-y-4">
              <CopMap board={board} />
              <Section title="Map markers" sub={`${c.markers} explicit markers · equipment/watchlist plot from their own recorded coordinates`}>
                {board.markers.length ? (
                  <ul className="space-y-1.5 text-sm">
                    {board.markers.map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[color:var(--db-card)] px-3 py-2">
                        <span><strong>{m.label}</strong> · {m.kind} · {m.affiliation} · {Number(m.lat).toFixed(3)}, {Number(m.lon).toFixed(3)}{m.note ? ` · ${m.note}` : ''}</span>
                        <span className="inline-flex flex-wrap gap-1">
                          <button type="button" className={btnCls} aria-label={`Edit marker ${m.label}`} onClick={() => setMarkerForm({ id: m.id, label: m.label, kind: m.kind, affiliation: m.affiliation || 'unknown', lat: String(m.lat), lon: String(m.lon), note: m.note || '' })}>Edit</button>
                          <ArmDelete label={`Delete marker ${m.label}`} consequence="Delete this map marker?"
                            onConfirm={() => void run('cop-remove', { id: m.id }, `Map marker deleted: ${m.label}.`)} />
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No explicit markers. Markers move only when their recorded coordinates are edited — there is no live tracking.</Empty>}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Lbl label="Marker label"><input aria-label="Marker label" className={inputCls} placeholder="e.g. Assembly area" value={markerForm.label} onChange={(e) => setMarkerForm({ ...markerForm, label: e.target.value })} /></Lbl>
                  <Lbl label="Kind">
                    <select aria-label="Marker kind" className={inputCls} value={markerForm.kind} onChange={(e) => setMarkerForm({ ...markerForm, kind: e.target.value })}>
                      {['operation', 'asset', 'threat'].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Affiliation">
                    <select aria-label="Marker affiliation" className={inputCls} value={markerForm.affiliation} onChange={(e) => setMarkerForm({ ...markerForm, affiliation: e.target.value })}>
                      {['friendly', 'hostile', 'neutral', 'unknown'].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Latitude"><input aria-label="Marker latitude" type="number" step="any" className={inputCls} value={markerForm.lat} onChange={(e) => setMarkerForm({ ...markerForm, lat: e.target.value })} /></Lbl>
                  <Lbl label="Longitude"><input aria-label="Marker longitude" type="number" step="any" className={inputCls} value={markerForm.lon} onChange={(e) => setMarkerForm({ ...markerForm, lon: e.target.value })} /></Lbl>
                  <Lbl label="Note"><input aria-label="Marker note" className={inputCls} placeholder="e.g. note" value={markerForm.note} onChange={(e) => setMarkerForm({ ...markerForm, note: e.target.value })} /></Lbl>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btnCls} disabled={busy || !markerForm.label.trim() || !markerForm.lat || !markerForm.lon} onClick={async () => {
                    const payload = { label: markerForm.label, kind: markerForm.kind, affiliation: markerForm.affiliation, lat: Number(markerForm.lat), lon: Number(markerForm.lon), note: markerForm.note };
                    const editing = Boolean(markerForm.id);
                    const res = editing
                      ? await run('cop-update', { id: markerForm.id, ...payload })
                      : await run('cop-add', payload);
                    if (res?.marker) {
                      setNotice(editing
                        ? `Map marker edited at recorded coordinates: ${res.marker.label}. Schematic only — no terrain or live position.`
                        : `Map marker plotted at recorded coordinates: ${res.marker.label}. Schematic only — no terrain or live position.`);
                      setMarkerForm({ id: '', label: '', kind: 'operation', affiliation: 'unknown', lat: '', lon: '', note: '' });
                    }
                  }}><Plus className="h-4 w-4" aria-hidden /> {markerForm.id ? 'Save marker' : 'Plot marker'}</button>
                  {markerForm.id ? <button type="button" className={btnCls} onClick={() => setMarkerForm({ id: '', label: '', kind: 'operation', affiliation: 'unknown', lat: '', lon: '', note: '' })}>Cancel edit</button> : null}
                </div>
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'contracts' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
            <Section title="DoD contracts" sub="Live USAspending.gov search, Department of Defense awarding agency — sourced with fetch time or plainly unavailable">
              <div className="grid gap-3">
                <Lbl label="Keyword"><input aria-label="Contract keyword" className={inputCls} placeholder="e.g. aircraft maintenance" value={contractForm.keyword} onChange={(e) => setContractForm({ ...contractForm, keyword: e.target.value })} /></Lbl>
                <Lbl label="Award type">
                  <select aria-label="Contract award type" className={inputCls} value={contractForm.awardType} onChange={(e) => setContractForm({ ...contractForm, awardType: e.target.value })}>
                    <option value="contracts">Contracts</option>
                    <option value="grants">Grants</option>
                    <option value="loans">Loans</option>
                    <option value="idvs">IDVs</option>
                  </select>
                </Lbl>
              </div>
              <button type="button" className={`${btnCls} mt-3`} disabled={busy || !contractForm.keyword.trim()} onClick={async () => {
                setContracts(null);
                const r = await externalRun('usaspending-dod-contracts', { keyword: contractForm.keyword.trim(), awardType: contractForm.awardType, limit: 10 });
                if (r.data?.ok) setContracts(r.data.result);
                else setContracts('USAspending unavailable right now — no contract data was loaded. Nothing here is cached and presented as current; check usaspending.gov directly.');
              }}>Search USAspending</button>
              <p className="mt-2 text-sm text-[color:var(--db-muted)]">Amounts are as reported by USAspending for each award. The page sum is the returned page only, sorted by amount — never a program total, and no contract is claimed to support this unit.</p>
            </Section>
            <Section title="Results" sub="Recipient, amount, agency, period, NAICS/PSC as reported">
              {typeof contracts === 'string' ? <p className="rounded-lg bg-[color:var(--db-card)] px-3 py-2 text-sm text-[color:var(--db-ink)]">{contracts}</p> : null}
              {contracts && typeof contracts !== 'string' ? (
                <div className="text-sm">
                  <p className="text-[color:var(--db-muted)]">
                    {contracts.count} award(s) on this page for “{contracts.keyword}” · source {contracts.source} · fetched {fmtWhen(contracts.fetchedAt)}
                    {contracts.searchWindow ? ` · search window ${contracts.searchWindow.start_date} to ${contracts.searchWindow.end_date}` : ''}
                    {contracts.totalResults != null ? ` · USAspending reports ${Number(contracts.totalResults).toLocaleString('en-US')} matching award(s) in this filtered window; this is one sorted page` : ''}.
                  </p>
                  {contracts.skippedRows ? <p className="mt-1 text-[color:var(--db-muted)]">{contracts.skippedRows} returned row(s) could not be read as reported and were excluded from the page sum.</p> : null}
                  <p className="mt-1 text-[color:var(--db-muted)]">Page sum ${Number(contracts.totalAmount || 0).toLocaleString('en-US')} — {contracts.totalAmountBasis}</p>
                  {contracts.results?.length ? (
                    <ul className="mt-2 space-y-2">
                      {contracts.results.map((row: Rec, i: number) => (
                        <li key={`${row.awardId || i}`} className="rounded-lg bg-[color:var(--db-card)] p-3">
                          <p className="font-semibold">{row.recipient || 'Recipient not reported'} — ${Number(row.amount || 0).toLocaleString('en-US')}</p>
                          <p className="text-[color:var(--db-muted)]">
                            Award {row.awardId || 'id not reported'} · {row.agency || 'agency not reported'}{row.subAgency ? ` · ${row.subAgency}` : ''}
                            {row.startDate || row.endDate ? ` · period ${row.startDate || '?'} to ${row.endDate || '?'}` : ''}
                            {row.naicsCode ? ` · NAICS ${row.naicsCode}` : ''}{row.pscCode ? ` · PSC ${row.pscCode}` : ''}
                            {row.placeOfPerformanceState ? ` · place ${row.placeOfPerformanceState}` : ''}
                          </p>
                          {row.description ? <p className="mt-0.5">{row.description}</p> : null}
                        </li>
                      ))}
                    </ul>
                  ) : <Empty>USAspending returned no awards for that keyword in the search window. That is the registry response, not a statement that no contracts exist.</Empty>}
                </div>
              ) : null}
              {!contracts ? <Empty>No contract search run yet. Results load live from USAspending with source and fetch time; nothing is pre-filled.</Empty> : null}
            </Section>
          </div>
        ) : null}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-4 rounded-xl border border-[color:var(--db-line)] bg-[color:var(--db-card-2)] p-4 text-sm text-[color:var(--db-muted)]">
          <p>{board.basis}</p>
          <p className="mt-1">
            Ecosystem: Calendar training transfer is the counted connection — a dated training record sent once, verified on Calendar, deduped on resend, planning-aid boundary in the event text.
            {' '}<Link className="font-medium text-[color:var(--db-ink)] underline" href="/lenses/atlas">Atlas</Link> terrain and{' '}
            <Link className="font-medium text-[color:var(--db-ink)] underline" href="/lenses/calendar">Calendar</Link> are link-only beyond that transfer; Messages comms is not wired — comms posts are board log records, nothing transmitted.
          </p>
          <p className="mt-1">
            Older Defense panels (workspace, COP, mission planner, asset readiness, threat board, personnel, logistics, comms, contract search, analysis) are unmounted in this redesign; their records are preserved and surfaced above.
            Unsurfaced substrate, named: threatAssessment / readinessScore / incidentResponse / resourceAllocation artifact calculators (strict explicit-input calculators superseded by record-derived pillars; readinessScore weights remain pinned server-side); asset-rollup / threat-board / personnel-roster / supply-board / comms-log / cop-map / mission-plan / activity-feed individual reads are superseded by the readiness-board aggregate over the same records, so no second count basis is shown.
            No classified markings, targeting, enemy imagery, or official insignia are rendered; guidon letters and ranks come only from records.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnCls} disabled={busy} onClick={() => void exportBoard()}><Download className="h-4 w-4" aria-hidden /> Export readiness JSON</button>
            <button type="button" className={btnCls} disabled={busy} onClick={() => importRef.current?.click()}><Upload className="h-4 w-4" aria-hidden /> Import readiness JSON</button>
            <input ref={importRef} type="file" accept="application/json" className="hidden" aria-label="Import readiness export file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          </div>
        </footer>
      </div>
    </div>
  );
}
