'use client';

/**
 * Public Safety — The Dispatch Board.
 * Calm light CAD-style coordination board. Incidents/units are records
 * in the selected scope (personal or one agency); positions are
 * operator-entered — a unit marker moves only when its position record
 * is updated, and status words change only on confirmed transitions
 * through the server lifecycle. Nearest-unit is a recommendation
 * (kind-fit first, straight-line distance, ETA estimate at 50 km/h);
 * dispatching records an assignment in Concord and sends no page,
 * radio call, or 911-console message. Not an official emergency
 * service — in an emergency call 911.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity, CalendarPlus, Download, MapPin, Plus, Radio, Search,
  ShieldAlert, Siren, Trash2, Upload, Users, Waves,
} from 'lucide-react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { EmergencyServicesTools } from './EmergencyServicesTools';
import './dispatchboard.css';

/** How long something has waited, in words a dispatcher reads at a glance. */
export function waitWords(min: number): string {
  const m = Math.max(0, Math.round(Number(min) || 0));
  if (m < 60) return `${m} min`;
  if (m < 1440) { const h = Math.floor(m / 60), r = m % 60; return r ? `${h} h ${r} min` : `${h} h`; }
  const d = Math.floor(m / 1440);
  return `${d} ${d === 1 ? 'day' : 'days'}`;
}

export const ROOMS = [
  ['board', 'Board'], ['incidents', 'Incidents'], ['units', 'Units'],
  ['triage', 'Triage'], ['timeline', 'Timeline'], ['readiness', 'Readiness'],
  ['quakes', 'Quakes'],
  ['tools', 'Analysis'],
] as const;
export type Room = (typeof ROOMS)[number][0];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = Record<string, any>;
interface Board {
  scope: string; orgId: string | null; tier: string | null;
  basis: string; safety: string; counts: Rec;
  incidents: Rec[]; units: Rec[]; queue: Rec[]; queueRule: string;
  readiness: Rec; alerts: Rec[]; recentEvents: Rec[];
  invalidRecords?: Rec; invalidNote?: string;
}

const BLUE = '#1d5fd6';
const inputCls = 'min-h-11 w-full min-w-0 rounded-lg border border-[color:var(--ps-line-2)] bg-[color:var(--ps-card)] px-3 py-2 text-sm text-[color:var(--ps-ink)] placeholder:text-[color:var(--ps-faint)] focus:border-[color:var(--ps-blue)] focus:outline-none';
const btnCls = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[color:var(--ps-line-2)] bg-[color:var(--ps-card)] px-3 py-2 text-sm font-medium text-[color:var(--ps-ink-2)] hover:bg-[color:var(--ps-well)] disabled:opacity-50';
const cardCls = 'min-w-0 rounded-xl border border-[color:var(--ps-line)] bg-[color:var(--ps-card)] p-4 shadow-[0_1px_2px_rgba(15,40,80,0.06)]';

const KIND_LABEL: Record<string, string> = {
  ambulance: 'Ambulance (EMS)', fire_engine: 'Fire engine', ladder: 'Ladder',
  patrol: 'Patrol', rescue: 'Rescue', command: 'Command', hazmat: 'Hazmat',
};
const KIND_GROUP: Record<string, string> = {
  ambulance: 'EMS', fire_engine: 'Fire', ladder: 'Fire', patrol: 'Patrol',
  rescue: 'Support', command: 'Support', hazmat: 'Support',
};
const STATUS_NEXT_LABEL: Record<string, string> = {
  dispatched: 'Mark dispatched', en_route: 'Confirm en route', on_scene: 'Confirm on scene',
  transporting: 'Confirm transporting', clear: 'Confirm clear', available: 'Stand down to available',
  out_of_service: 'Mark out of service',
};

function cleanError(raw: unknown): string {
  const s = String(raw || 'Something went wrong — nothing was recorded.');
  const friendly: Record<string, string> = {
    incident_has_active_unit: 'This incident still has an active unit — clear or stand the unit down before deleting the incident.',
    unit_is_assigned: 'This unit is committed to an incident — clear it before deleting the roster record.',
    org_not_found: 'That agency was not found.',
    not_a_member: 'You are not a member of that agency, so its board is not shown.',
    insufficient_role: 'Your agency role is read-only for this action (trainee seat).',
    agency_not_open: 'That agency is not open to join — its chief must open the listing first.',
    target_agency_not_accepting_mutual_aid: 'That agency has not consented to receive mutual-aid shares.',
    already_shared: 'That incident is already shared with that agency.',
    cannot_share_with_own_agency: 'An agency cannot share an incident with itself.',
    leader_cannot_leave: 'The agency chief cannot leave — delete the agency or hand over leadership through Concord organizations first.',
  };
  if (friendly[s]) return friendly[s];
  if (/[A-Z_]{3,}(_KEY|_SECRET|_TOKEN)\b|https?:\/\//i.test(s)) return 'That source is unavailable right now — no data was loaded.';
  return s.slice(0, 300);
}
function fmtWhen(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? 'time not recorded' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function distWords(km: unknown): string {
  const n = Number(km);
  return Number.isFinite(n) ? `${n} km (${(n * 0.621371).toFixed(1)} mi)` : 'distance unknown';
}
function ageWords(v: unknown): string {
  if (!v) return '';
  const mins = Math.round((Date.now() - new Date(String(v)).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 0) return '';
  if (mins < 90) return `${Math.max(0, mins)} min old`;
  const hrs = Math.round(mins / 60);
  return hrs < 48 ? `${hrs} h old` : `${Math.round(hrs / 24)} days old`;
}
async function externalRun(action: string, input: Rec) {
  try {
    return await lensRun({ domain: 'emergency-services', action, input, inlineError: true, signal: AbortSignal.timeout(25000) });
  } catch {
    return { data: { ok: false, result: null, error: 'source timed out' } };
  }
}
function Lbl({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[color:var(--ps-muted)]">{label}</span>
      {children}
    </label>
  );
}
function Section({ title, sub, children, action }: { title: string; sub?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className={cardCls} aria-label={title}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[color:var(--ps-ink)]">{title}</h3>
          {sub ? <p className="mt-0.5 text-sm text-[color:var(--ps-muted)]">{sub}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-[color:var(--ps-well)] px-3 py-3 text-sm text-[color:var(--ps-muted-2)]">{children}</p>;
}
function ArmDelete({ label, consequence, onConfirm }: { label: string; consequence: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button type="button" aria-label={label} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-[color:var(--ps-red-ink)] hover:bg-[color:var(--ps-red-wash)]" onClick={() => setArmed(true)}>
        <Trash2 className="h-4 w-4" aria-hidden /> Delete
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-sm text-[color:var(--ps-red-ink)]">{consequence}</span>
      <button type="button" aria-label={`Confirm ${label}`} className="min-h-11 rounded-lg bg-red-700 px-3 py-2 text-sm font-medium text-white" onClick={onConfirm}>Confirm delete</button>
      <button type="button" className={btnCls} onClick={() => setArmed(false)}>Keep</button>
    </span>
  );
}

/** Schematic board map: positioned records only, recommendation dashed. */
function BoardMap({ board, selected, nearest, onSelect }: {
  board: Board; selected: Rec | null; nearest: Rec | null; onSelect: (id: string) => void;
}) {
  const incPins = board.incidents.filter((i) => i.hasPosition && i.status !== 'resolved' && i.status !== 'cancelled');
  const unitPins = board.units.filter((u) => u.hasPosition);
  const W = 720; const H = 360; const PAD = 54;
  const pts = [...incPins, ...unitPins];
  let bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number } | null = null;
  if (pts.length) {
    const lats = pts.map((p) => Number(p.lat)); const lngs = pts.map((p) => Number(p.lng));
    const latPad = Math.max(0.008, (Math.max(...lats) - Math.min(...lats)) * 0.25);
    const lngPad = Math.max(0.012, (Math.max(...lngs) - Math.min(...lngs)) * 0.25);
    bounds = { minLat: Math.min(...lats) - latPad, maxLat: Math.max(...lats) + latPad, minLng: Math.min(...lngs) - lngPad, maxLng: Math.max(...lngs) + lngPad };
  }
  const x = (lng: number) => bounds ? PAD + ((lng - bounds.minLng) / (bounds.maxLng - bounds.minLng)) * (W - PAD * 2) : 0;
  const y = (lat: number) => bounds ? H - PAD - ((lat - bounds.minLat) / (bounds.maxLat - bounds.minLat)) * (H - PAD * 2) : 0;
  const recUnit = nearest?.recommended ? unitPins.find((u) => u.id === nearest.recommended.id) : null;
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-[color:var(--ps-line-2)] bg-[#eef3f8]" aria-label="Dispatch board map">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img"
        aria-label={pts.length ? `Schematic map with ${incPins.length} positioned open incidents and ${unitPins.length} positioned units` : 'Schematic map with no positioned records'}>
        <defs>
          <pattern id="db-grid" width="36" height="36" patternUnits="userSpaceOnUse">
            <path d="M36 0H0V36" fill="none" stroke="#d7e2ee" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill="#eef3f8" />
        <rect width={W} height={H} fill="url(#db-grid)" />
        {bounds ? [0, 0.25, 0.5, 0.75, 1].map((t) => {
          const lat = bounds!.minLat + t * (bounds!.maxLat - bounds!.minLat);
          const lng = bounds!.minLng + t * (bounds!.maxLng - bounds!.minLng);
          return (
            <g key={t} fontSize="11" fill="#64748b">
              <line x1={PAD} x2={W - PAD} y1={y(lat)} y2={y(lat)} stroke="#c3d2e4" strokeDasharray="3 5" />
              <line x1={x(lng)} x2={x(lng)} y1={PAD} y2={H - PAD} stroke="#c3d2e4" strokeDasharray="3 5" />
              <text x={8} y={y(lat) + 4}>{lat.toFixed(3)}°</text>
              <text x={x(lng) - 20} y={H - 14}>{lng.toFixed(3)}°</text>
            </g>
          );
        }) : null}
        {selected?.hasPosition && recUnit ? (
          <g>
            <line x1={x(Number(recUnit.lng))} y1={y(Number(recUnit.lat))} x2={x(Number(selected.lng))} y2={y(Number(selected.lat))}
              stroke={BLUE} strokeWidth="2.5" strokeDasharray="7 6" strokeLinecap="round" />
            <text x={Math.max(190, Math.min(x(Number(recUnit.lng)), x(Number(selected.lng))) - 34)} y={(y(Number(recUnit.lat)) + y(Number(selected.lat))) / 2 - 26}
              textAnchor="end" fontSize="12" fontWeight="600" fill={BLUE} stroke="#eef3f8" strokeWidth="4" paintOrder="stroke">
              <tspan x={Math.max(190, Math.min(x(Number(recUnit.lng)), x(Number(selected.lng))) - 34)} dy="0">Recommended</tspan>
              <tspan x={Math.max(190, Math.min(x(Number(recUnit.lng)), x(Number(selected.lng))) - 34)} dy="15">estimate {distWords(nearest?.recommended?.distanceKm)} · ~{nearest?.recommended?.etaMinutes} min</tspan>
            </text>
          </g>
        ) : null}
        {unitPins.map((u) => (
          <g key={u.id}>
            <rect x={x(Number(u.lng)) - 13} y={y(Number(u.lat)) - 11} width="26" height="22" rx="6"
              fill={u.status === 'available' ? '#ffffff' : '#dbeafe'} stroke={BLUE} strokeWidth="1.6" />
            <text x={x(Number(u.lng))} y={y(Number(u.lat)) + 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="#1e3a5f">
              {KIND_GROUP[u.kind] === 'EMS' ? 'EMS' : KIND_GROUP[u.kind] === 'Fire' ? 'FIR' : KIND_GROUP[u.kind] === 'Patrol' ? 'PAT' : 'SUP'}
            </text>
            <text x={x(Number(u.lng)) > W - 190 ? x(Number(u.lng)) - 17 : x(Number(u.lng)) + 17} y={y(Number(u.lat)) - 2} textAnchor={x(Number(u.lng)) > W - 190 ? 'end' : 'start'} fontSize="12" fontWeight="600" fill="#1e3a5f" stroke="#eef3f8" strokeWidth="3" paintOrder="stroke">{u.name}</text>
            <text x={x(Number(u.lng)) > W - 190 ? x(Number(u.lng)) - 17 : x(Number(u.lng)) + 17} y={y(Number(u.lat)) + 12} textAnchor={x(Number(u.lng)) > W - 190 ? 'end' : 'start'} fontSize="10" fill="#64748b" stroke="#eef3f8" strokeWidth="3" paintOrder="stroke">{u.statusWords}</text>
          </g>
        ))}
        {incPins.map((i) => (
          <g key={i.id} style={{ cursor: 'pointer' }} onClick={() => onSelect(i.id)}>
            <circle cx={x(Number(i.lng))} cy={y(Number(i.lat))} r={selected?.id === i.id ? 15 : 12}
              fill={i.priority <= 2 ? '#fee2e2' : i.priority === 3 ? '#fef3c7' : '#e2e8f0'}
              stroke={selected?.id === i.id ? BLUE : '#475569'} strokeWidth={selected?.id === i.id ? 2.6 : 1.6} />
            <text x={x(Number(i.lng))} y={y(Number(i.lat)) + 4} textAnchor="middle" fontSize="11" fontWeight="800" fill="#334155">P{i.priority}</text>
            <text x={x(Number(i.lng)) > W - 230 ? x(Number(i.lng)) - 18 : x(Number(i.lng)) + 18} y={y(Number(i.lat)) - 2} textAnchor={x(Number(i.lng)) > W - 230 ? 'end' : 'start'} fontSize="12" fontWeight="600" fill="#1e293b" stroke="#eef3f8" strokeWidth="3" paintOrder="stroke">{i.summary.slice(0, 34)}</text>
            <text x={x(Number(i.lng)) > W - 230 ? x(Number(i.lng)) - 18 : x(Number(i.lng)) + 18} y={y(Number(i.lat)) + 12} textAnchor={x(Number(i.lng)) > W - 230 ? 'end' : 'start'} fontSize="10" fill="#64748b" stroke="#eef3f8" strokeWidth="3" paintOrder="stroke">{i.statusWords} · waiting {waitWords(i.ageMinutes)}</text>
            <title>{`Select incident ${i.summary}`}</title>
          </g>
        ))}
        {!pts.length ? (
          <g textAnchor="middle">
            <text x={W / 2} y={H / 2 - 12} fontSize="19" fontWeight="600" fill="#33506e">No positioned records on this board</text>
            <text x={W / 2} y={H / 2 + 16} fontSize="13" fill="#64748b">
              Incidents and units appear here only when a position is recorded for them — nothing is placed by guess.
            </text>
          </g>
        ) : null}
        <g fontSize="11" fill="#33506e">
          <rect x={14} y={14} width="286" height="64" rx="8" fill="#ffffff" stroke="#c3d2e4" />
          <line x1={26} x2={62} y1={36} y2={36} stroke={BLUE} strokeWidth="2.5" strokeDasharray="7 6" />
          <text x={70} y={40}>Recommended route (estimate, not dispatched)</text>
          <circle cx={44} cy={60} r="8" fill="#fee2e2" stroke="#475569" />
          <text x={70} y={64}>Incident pin at recorded position</text>
        </g>
        <text x={W - 14} y={28} textAnchor="end" fontSize="11" fill="#64748b">SCHEMATIC — recorded positions only, no live GPS</text>
      </svg>
      <figcaption className="border-t border-[color:var(--ps-line)] bg-[color:var(--ps-card)] px-4 py-2.5 text-sm text-[color:var(--ps-ink-3)]">
        A unit moves only when its status is confirmed — nothing moves on a guess.
        {' '}{board.counts.positionedIncidents} of {board.counts.openIncidents} open incidents and {board.counts.positionedUnits} of {board.counts.units} units have recorded positions
        {board.counts.unpositionedOpenIncidents + board.counts.unpositionedUnits > 0
          ? `; ${board.counts.unpositionedOpenIncidents} open incident(s) and ${board.counts.unpositionedUnits} unit(s) are unpositioned and listed, not pinned.`
          : '.'}
      </figcaption>
    </figure>
  );
}

export default function DispatchBoard({ room, onRoomChange }: { room: Room; onRoomChange: (r: Room) => void }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [orgId, setOrgId] = useState<string | null>(null);
  const [agencies, setAgencies] = useState<Rec[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [nearest, setNearest] = useState<Rec | null>(null);
  const [confirmDispatch, setConfirmDispatch] = useState(false);
  const [queueSearch, setQueueSearch] = useState('');
  const [showAllQueue, setShowAllQueue] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const [incForm, setIncForm] = useState({ summary: '', kind: 'medical', priority: '2', location: '', lat: '', lng: '' });
  const [unitForm, setUnitForm] = useState({ name: '', kind: 'ambulance', station: '', lat: '', lng: '' });
  const [posForm, setPosForm] = useState<Record<string, { lat: string; lng: string }>>({});
  const [manualUnit, setManualUnit] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [triageForm, setTriageForm] = useState({ severity: '', breathing: 'yes', conscious: 'yes', pulse: '' });
  const [triageResult, setTriageResult] = useState<Rec | null>(null);
  const [agencyForm, setAgencyForm] = useState({ name: '', visibility: 'private', joinOrgId: '', targetOrgId: '', shareNote: '' });
  const [mutualAid, setMutualAid] = useState<Rec | null>(null);
  const [commitUnitId, setCommitUnitId] = useState('');
  const [quakes, setQuakes] = useState<Rec | string | null>(null);
  const [feedResult, setFeedResult] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<Rec | null>(null);
  const [editForm, setEditForm] = useState<Record<string, { name: string; kind: string; station: string }>>({});
  const [browseAgencies, setBrowseAgencies] = useState<Rec[] | null>(null);
  const [members, setMembers] = useState<Rec[] | null>(null);
  const [roleForm, setRoleForm] = useState<Record<string, string>>({});

  const scoped = useCallback((input: Rec = {}) => (orgId ? { ...input, orgId } : input), [orgId]);

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const r = await lensRun({ domain: 'emergency-services', action: 'dispatch-board', input: orgId ? { orgId } : {}, inlineError: true });
    if (seq !== loadSeq.current) return; // a newer scope load superseded this one
    if (r.data?.ok && r.data.result) { setBoard(r.data.result as Board); setLoadError(null); }
    else setLoadError(cleanError(r.data?.error));
    const a = await lensRun({ domain: 'emergency-services', action: 'agency-mine', input: {}, inlineError: true });
    if (seq === loadSeq.current && a.data?.ok) setAgencies(a.data.result?.organizations || []);
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  const run = useCallback(async (action: string, input: Rec, successNote?: string, useScope = true) => {
    setBusy(true);
    try {
      const r = await lensRun({ domain: 'emergency-services', action, input: useScope ? scoped(input) : input, inlineError: true });
      if (!r.data?.ok) { setNotice(cleanError(r.data?.error || r.data?.message)); return null; }
      if (successNote) setNotice(successNote);
      else if (r.data.result?.note) setNotice(String(r.data.result.note));
      await load();
      return (r.data.result ?? {}) as Rec;
    } finally { setBusy(false); }
  }, [load, scoped]);

  const selected = useMemo(
    () => board?.incidents.find((i) => i.id === selectedId)
      || board?.incidents.find((i) => i.id === board.queue[0]?.id)
      || board?.incidents[0] || null,
    [board, selectedId],
  );

  useEffect(() => {
    setConfirmDispatch(false);
    if (!selected) { setNearest(null); return; }
    let live = true;
    void lensRun({ domain: 'emergency-services', action: 'nearest-unit', input: scoped({ incidentId: selected.id }), inlineError: true })
      .then((r) => { if (live) setNearest(r.data?.ok ? r.data.result : null); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.status, selected?.assignedUnitId, board?.counts.units, board?.counts.openIncidents, board?.counts.events, orgId]);

  useEffect(() => {
    if (room !== 'timeline' || !selected) { setTimeline(null); return; }
    let live = true;
    void lensRun({ domain: 'emergency-services', action: 'incident-timeline', input: scoped({ incidentId: selected.id }), inlineError: true })
      .then((r) => { if (live) setTimeline(r.data?.ok ? r.data.result : { events: [], eventCount: 0, durationMinutes: null, error: cleanError(r.data?.error) }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, selected?.id, board?.counts.events, orgId]);

  if (!board) {
    return (
      <div className="ps-root min-w-0 bg-[color:var(--ps-bg)] p-4 sm:p-6">
        <p className="rounded-xl border border-[color:var(--ps-line)] bg-[color:var(--ps-card)] p-4 text-sm text-[color:var(--ps-ink-3)]" role="status">
          {loadError ? `Dispatch board could not load: ${loadError}` : 'Loading the dispatch board…'}
        </p>
      </div>
    );
  }
  const c = board.counts;
  // Coverage names include mutual-aid units committed from another
  // agency (assignedUnits), not only this roster.
  const unitName = (id: string | null) => board.units.find((u) => u.id === id)?.name
    || board.incidents.flatMap((i) => i.assignedUnits || []).find((u: Rec) => u.id === id)?.name
    || board.queue.flatMap((q) => q.assignedUnits || []).find((u: Rec) => u.id === id)?.name
    || null;
  const filteredQueue = queueSearch.trim()
    ? board.queue.filter((q) => `${q.summary} ${q.kind} ${q.priorityLabel} ${q.band}`.toLowerCase().includes(queueSearch.trim().toLowerCase()))
    : board.queue;
  const queueShown = showAllQueue ? filteredQueue : filteredQueue.slice(0, 6);
  const rec = nearest?.recommended || null;
  const canDispatchNearest = Boolean(selected && rec && selected.status !== 'resolved' && selected.status !== 'cancelled' && !selected.assignedUnitId);

  async function createIncident() {
    if ((incForm.lat.trim() === '') !== (incForm.lng.trim() === '')) {
      setNotice('Latitude and longitude must be entered together — one coordinate alone is not a position. Nothing was recorded.');
      return;
    }
    const res = await run('incident-create-geo', {
      summary: incForm.summary, kind: incForm.kind, priority: Number(incForm.priority),
      location: incForm.location,
      lat: incForm.lat.trim() === '' ? undefined : Number(incForm.lat),
      lng: incForm.lng.trim() === '' ? undefined : Number(incForm.lng),
    });
    if (res?.incident) {
      setSelectedId(res.incident.id);
      setNotice(`Incident recorded: ${res.incident.summary} (${res.incident.kind}, P${res.incident.priority}). ${res.incident.lat == null ? 'No position recorded — it is listed in triage but not pinned, and nearest-unit will not guess.' : 'Pinned at its recorded position.'} This records coordination only; it does not alert any real service.`);
      setIncForm({ summary: '', kind: 'medical', priority: '2', location: '', lat: '', lng: '' });
    }
  }
  async function createUnit() {
    if ((unitForm.lat.trim() === '') !== (unitForm.lng.trim() === '')) {
      setNotice('Latitude and longitude must be entered together — one coordinate alone is not a position. Nothing was recorded.');
      return;
    }
    const res = await run('unit-add', { name: unitForm.name, kind: unitForm.kind, station: unitForm.station });
    if (res?.unit) {
      let positionNote = ' No position recorded — it will not pin or rank for nearest until one is entered.';
      if (unitForm.lat.trim() !== '' && unitForm.lng.trim() !== '') {
        const pos = await run('unit-position', { id: res.unit.id, lat: Number(unitForm.lat), lng: Number(unitForm.lng) });
        positionNote = pos?.unit
          ? ' Position recorded as entered — not live GPS.'
          : ' The unit is on the roster, but its position was refused (see the error above) — it is unpinned until a valid position is recorded.';
      }
      setNotice(`Unit ${res.unit.name} (${KIND_LABEL[res.unit.kind]}) on the roster as Available.${positionNote}`);
      setUnitForm({ name: '', kind: 'ambulance', station: '', lat: '', lng: '' });
    }
  }
  async function dispatch(unitId: string, unitLabel: string) {
    if (!selected) return;
    const res = await run('dispatch-unit', { incidentId: selected.id, unitId });
    if (res?.unit) {
      setConfirmDispatch(false);
      setNotice(`Dispatch recorded: ${unitLabel} assigned to “${selected.summary}”${res.distanceKm != null ? ` (${distWords(res.distanceKm)} straight-line from recorded positions)` : ' (distance unknown — a position is unrecorded)'}. Status is Dispatched (record confirmed). No page, radio call, or 911 message was sent — confirm with the crew through your real channel.`);
    }
  }
  async function exportBoard() {
    const r = await lensRun({ domain: 'emergency-services', action: 'dispatch-export', input: scoped({}), inlineError: true });
    if (!r.data?.ok || !r.data.result?.export) { setNotice(cleanError(r.data?.error)); return; }
    const blob = new Blob([JSON.stringify(r.data.result.export, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'public-safety-dispatch-export.json'; a.click();
    URL.revokeObjectURL(url);
    setNotice('Export downloaded — incident/unit/event records in this scope, positions labelled operator-entered. Importing back dedupes by record id.');
  }
  async function importFile(file: File) {
    try {
      const parsed = JSON.parse(await file.text());
      await run('dispatch-import', { export: parsed });
    } catch { setNotice('That file is not a readable Dispatch Board export — nothing was imported.'); }
  }

  const incidentCard = (i: Rec) => (
    <li key={i.id} className={`rounded-lg border p-3 ${selected?.id === i.id ? 'border-[color:var(--ps-blue)] bg-[color:var(--ps-blue-wash)]' : 'border-[color:var(--ps-line)] bg-[color:var(--ps-card)]'}`}>
      <button type="button" className="min-h-11 w-full text-left" aria-label={`Select incident ${i.summary}`} onClick={() => setSelectedId(i.id)}>
        <span className="font-semibold">{i.summary}</span>
        <span className="ml-2 text-sm text-[color:var(--ps-muted-2)]">{i.priorityLabel} · {i.band} · {i.kind}</span>
        <span className="block text-sm text-[color:var(--ps-muted-2)]">
          {i.statusWords} · waiting {waitWords(i.ageMinutes)}
          {i.assignedUnitId ? ` · unit ${unitName(i.assignedUnitId) || 'record removed'}` : ' · unassigned'}
          {i.hasPosition ? ` · pinned ${Number(i.lat).toFixed(3)}, ${Number(i.lng).toFixed(3)}` : ' · no position recorded'}
        </span>
        {i.location ? <span className="block text-sm text-[color:var(--ps-muted-2)]">Location as recorded: {i.location}</span> : null}
      </button>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <button type="button" className={btnCls} onClick={() => { setSelectedId(i.id); onRoomChange('timeline'); }}>Timeline</button>
        {i.status !== 'resolved' && i.status !== 'cancelled' ? (
          <button type="button" className={btnCls} disabled={busy} aria-label={`Cancel incident ${i.summary}`}
            onClick={() => void run('incident-status', { id: i.id, status: 'cancelled' }, `Incident “${i.summary}” cancelled on the board record. Any assigned unit keeps its own status until confirmed clear or stood down.`)}>Cancel incident</button>
        ) : null}
        <ArmDelete label={`Delete incident ${i.summary}`} consequence="Delete this incident record? The server refuses while a unit is active on it; timeline events naming it remain in the log."
          onConfirm={() => void run('incident-delete', { id: i.id }, `Incident “${i.summary}” deleted.`)} />
      </div>
    </li>
  );

  return (
    <div className="ps-root min-w-0 overflow-x-clip bg-[color:var(--ps-bg)] text-[color:var(--ps-ink)]">
      <div className="mx-auto min-w-0 max-w-[1500px] px-3 py-4 sm:px-5">
        <nav aria-label="Public Safety rooms" className="mb-3 flex flex-wrap items-center gap-1.5">
          <div className="no-scrollbar flex max-w-full flex-nowrap gap-1.5 overflow-x-auto">
          {ROOMS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={room === id} onClick={() => onRoomChange(id)}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-colors ${room === id ? 'text-[color:var(--ps-on-navy)]' : 'border border-[color:var(--ps-line-2)] bg-[color:var(--ps-card)] text-[color:var(--ps-ink-3)] hover:bg-[color:var(--ps-well)]'}`}>
              {/* The navy status light moves to the open room. */}
              {room === id && (
                <motion.span layoutId="ps-room-light" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--ps-navy)]"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
              )}
              <span className="relative">{label}</span>
            </button>
          ))}
          </div>
          <span className="ml-auto flex items-center gap-2">
            <label className="text-sm text-[color:var(--ps-muted-2)]" htmlFor="ps-scope">Board scope</label>
            <select id="ps-scope" aria-label="Board scope" className="min-h-11 rounded-lg border border-[color:var(--ps-line-2)] bg-[color:var(--ps-card)] px-3 py-2 text-sm"
              value={orgId || ''} onChange={(e) => { setOrgId(e.target.value || null); setSelectedId(null); setMutualAid(null); setMembers(null); }}>
              <option value="">Personal board</option>
              {agencies.map((a) => <option key={a.id} value={a.id}>{a.name} (agency)</option>)}
            </select>
          </span>
        </nav>

        <p className="mb-3 flex items-start gap-2 rounded-xl border border-[color:var(--ps-red-line)] bg-[color:var(--ps-red-wash)] px-4 py-3 text-sm font-medium text-[color:var(--ps-red-ink)]" role="note">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>Planning and coordination board — not an official emergency service. In an emergency call 911. Dispatching here records an assignment in Concord; it sends no page, radio call, or 911-console message.</span>
        </p>
        {notice ? <p className="mb-3 rounded-xl border border-[color:var(--ps-line-2)] bg-[color:var(--ps-card)] px-4 py-3 text-sm text-[color:var(--ps-ink-2)]" role="status">{notice}</p> : null}
        {loadError ? (
          <p className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-[color:var(--ps-amber-line)] bg-[color:var(--ps-amber-wash)] px-4 py-3 text-sm text-[color:var(--ps-amber-ink)]" role="alert">
            <span>Board reload failed ({loadError}) — showing the last loaded board, which may be stale.</span>
            <button type="button" className={btnCls} onClick={() => void load()}>Retry load</button>
          </p>
        ) : null}
        {board.invalidNote ? <p className="mb-3 rounded-xl border border-[color:var(--ps-amber-line)] bg-[color:var(--ps-amber-wash)] px-4 py-3 text-sm text-[color:var(--ps-amber-ink)]" role="note">{board.invalidNote}</p> : null}
        {board.alerts.length ? (
          <p className="mb-3 flex items-start gap-2 rounded-xl border border-[color:var(--ps-amber-line)] bg-[color:var(--ps-amber-wash)] px-4 py-3 text-sm text-[color:var(--ps-amber-ink)]" role="alert">
            <Siren className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{board.alerts.length} high-priority incident(s) unassigned: {board.alerts.map((a) => `${a.summary} (${a.level}, waiting ${waitWords(a.ageMinutes)}${a.boardRuleBreach ? ', board-rule breach: P1/P2 unassigned over 5 min' : ''})`).join('; ')}. Board rule, not an official SLA.</span>
          </p>
        ) : null}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'board' ? (
          <div className="grid min-w-0 gap-4 xl:grid-cols-[300px_minmax(0,1fr)_320px]">
            <Section title="Triage queue" sub={`${c.openIncidents} open = ${c.bands.High} High + ${c.bands.Medium} Medium + ${c.bands.Low} Low · ${c.unassignedOpen} unassigned`}>
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-[color:var(--ps-faint)]" aria-hidden />
                <input aria-label="Search triage queue" className={`${inputCls} pl-9`} placeholder="Search queue (medical, High…)" value={queueSearch} onChange={(e) => setQueueSearch(e.target.value)} />
              </div>
              {queueShown.length ? (
                <ol className="space-y-2">
                  {queueShown.map((q, idx) => (
                    <li key={q.id}>
                      <button type="button" aria-label={`Select queued incident ${q.summary}`} onClick={() => setSelectedId(q.id)}
                        className={`min-h-11 w-full rounded-lg border p-3 text-left ${selected?.id === q.id ? 'border-[color:var(--ps-blue)] bg-[color:var(--ps-blue-wash)]' : 'border-[color:var(--ps-line)] bg-[color:var(--ps-card)]'}`}>
                        <span className="font-semibold">#{idx + 1} {q.summary}</span>
                        <span className="block text-sm text-[color:var(--ps-muted-2)]">{q.priorityLabel} · {q.band} · {q.kind} · waiting {waitWords(q.ageMinutes)} · score {q.dispatchScore}</span>
                        <span className="block text-sm text-[color:var(--ps-muted-2)]">{q.statusWords}{q.waitingUnassigned ? ' · unassigned' : ` · unit ${unitName(q.assignedUnitId) || 'assigned'}`}{q.boardRuleBreach ? ' · board-rule breach (P1/P2 unassigned > 5 min)' : ''}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : <Empty>{board.queue.length ? 'No queued incidents match that search.' : 'Queue is empty — no open incidents on this board. That says nothing about the real world; record an incident in the Incidents room.'}</Empty>}
              {filteredQueue.length > queueShown.length ? (
                <button type="button" className={`${btnCls} mt-2 w-full`} onClick={() => setShowAllQueue(true)}>
                  +{filteredQueue.length - queueShown.length} more — show all, or search to narrow
                </button>
              ) : null}
              <p className="mt-2 text-xs text-[color:var(--ps-muted)]">{board.queueRule}</p>
            </Section>

            <div className="min-w-0 space-y-4">
              <BoardMap board={board} selected={selected} nearest={nearest} onSelect={setSelectedId} />
              {selected ? (
                <Section title={`Selected: ${selected.summary}`} sub={`${selected.priorityLabel} · ${selected.kind} · ${selected.statusWords} · waiting ${waitWords(selected.ageMinutes)}`}>
                  <div className="text-sm text-[color:var(--ps-ink-3)]">
                    {selected.location ? <p>Location as recorded: {selected.location}</p> : <p>No location text recorded.</p>}
                    <p>{selected.hasPosition ? `Position recorded: ${Number(selected.lat).toFixed(4)}, ${Number(selected.lng).toFixed(4)} (operator-entered, not live GPS).` : 'No position recorded — nearest-unit cannot rank and no pin is guessed. Add coordinates when the incident is created, or dispatch manually from the Incidents room.'}</p>
                    {nearest?.noPosition ? <p className="mt-1 font-medium text-[color:var(--ps-amber-ink)]">Nearest unit: not computed — incident has no recorded position.</p> : null}
                    {nearest && !nearest.noPosition ? (
                      rec ? (
                        <p className="mt-1">Recommended: <strong>{rec.name}</strong> ({KIND_LABEL[rec.kind]}) — estimate {distWords(rec.distanceKm)} straight-line, ~{rec.etaMinutes} min at an assumed 50 km/h. Recommendation only until you confirm dispatch; the unit marker does not move on a recommendation.</p>
                      ) : (
                        <p className="mt-1 font-medium text-[color:var(--ps-amber-ink)]">
                          No kind-matching available unit with a recorded position to recommend
                          {nearest.wantedUnpositioned?.length ? ` — ${nearest.wantedUnpositioned.map((u: Rec) => u.name).join(', ')} match${nearest.wantedUnpositioned.length === 1 ? 'es' : ''} the kind but ha${nearest.wantedUnpositioned.length === 1 ? 's' : 've'} no recorded position` : ''}
                          {nearest.ranked?.length ? `. Positioned available units of other kinds: ${nearest.ranked.map((u: Rec) => `${u.name} (${KIND_LABEL[u.kind]}, est. ${distWords(u.distanceKm)})`).join('; ')} — dispatch manually only if that is the right call.` : '.'}
                        </p>
                      )
                    ) : null}
                    {selected.assignedUnitId ? <p className="mt-1">Assigned unit record: <strong>{unitName(selected.assignedUnitId) || 'record removed'}</strong>. Advance its confirmed status in the Units room.</p> : null}
                  </div>
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <Lbl label="Calendar follow-up date/time">
                      <input aria-label="Calendar follow-up date and time" type="datetime-local" className={inputCls} value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)} />
                    </Lbl>
                    <button type="button" className={btnCls} disabled={busy || !followUpAt}
                      onClick={() => void run('dispatch-calendar-incident', { incidentId: selected.id, at: new Date(followUpAt).toISOString() })}>
                      <CalendarPlus className="h-4 w-4" aria-hidden /> Send follow-up to Calendar
                    </button>
                    <button type="button" className={btnCls} onClick={() => onRoomChange('timeline')}>Incident timeline</button>
                  </div>
                </Section>
              ) : (
                <Section title="Selected incident" sub="Nothing selected">
                  <Empty>No incidents on this board yet. Record one in the Incidents room — with coordinates if you want it pinned and ranked for nearest unit.</Empty>
                  <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('incidents')}><Plus className="h-4 w-4" aria-hidden /> Record an incident</button>
                </Section>
              )}
            </div>

            <div className="min-w-0 space-y-4">
              <Section title="Units" sub={`${c.units} on roster = ${Object.entries(c.unitByStatus).map(([k, v]) => `${v} ${k.replaceAll('_', ' ')}`).join(' + ') || 'none'}`}>
                {['EMS', 'Fire', 'Patrol', 'Support'].map((group) => {
                  const groupUnits = board.units.filter((u) => KIND_GROUP[u.kind] === group);
                  if (!groupUnits.length) return null;
                  return (
                    <div key={group} className="mb-2">
                      <h4 className="text-sm font-semibold text-[color:var(--ps-ink-3)]">{group} — {groupUnits.filter((u) => u.status === 'available').length} available of {groupUnits.length}</h4>
                      <ul className="mt-1 space-y-1 text-sm">
                        {groupUnits.map((u) => (
                          <li key={u.id} className="rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                            <span className="font-semibold">{u.name}</span> · {KIND_LABEL[u.kind]}
                            <span className="block text-[color:var(--ps-muted-2)]">{u.statusWords}{u.station ? ` · ${u.station}` : ''}{u.hasPosition ? ' · position recorded' : ' · no position recorded'}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
                {!board.units.length ? <Empty>No units on the roster. Add units in the Units room — readiness and nearest-unit stay honestly empty until then.</Empty> : null}
                {confirmDispatch && rec && selected ? (
                  <div className="mt-3 rounded-lg border border-[color:var(--ps-blue-line)] bg-[color:var(--ps-blue-wash)] p-3 text-sm" role="alertdialog" aria-label="Confirm dispatch">
                    <p className="font-semibold">Confirm dispatch record</p>
                    <p>Assign <strong>{rec.name}</strong> ({KIND_LABEL[rec.kind]}) to “{selected.summary}”? Estimate {distWords(rec.distanceKm)} straight-line, ~{rec.etaMinutes} min at 50 km/h — not a road route or arrival promise. This records the assignment in Concord only; no page or radio call is sent.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" disabled={busy} onClick={() => void dispatch(rec.id, rec.name)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" style={{ backgroundColor: BLUE }}>
                        <Radio className="h-4 w-4" aria-hidden /> Confirm dispatch
                      </button>
                      <button type="button" className={btnCls} onClick={() => setConfirmDispatch(false)}>Not yet</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" disabled={busy || !canDispatchNearest} onClick={() => setConfirmDispatch(true)}
                    className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" style={{ backgroundColor: BLUE }}>
                    <Radio className="h-4 w-4" aria-hidden /> Dispatch nearest unit
                  </button>
                )}
                {!canDispatchNearest ? (
                  <p className="mt-1 text-xs text-[color:var(--ps-muted)]">
                    {!selected ? 'Select an incident first.'
                      : selected.assignedUnitId ? 'Selected incident already has an assigned unit record.'
                      : selected.status === 'resolved' || selected.status === 'cancelled' ? 'Selected incident is closed.'
                      : 'No kind-matching available positioned unit to recommend — see the selected incident for why, or dispatch manually in Incidents.'}
                  </p>
                ) : null}
              </Section>
              <Section title="Readiness" sub="Available ÷ roster · Ready ≥60% · Stretched 30–59% · full rule in Readiness room">
                <p className="text-sm"><strong>{board.readiness.statusWords}</strong>{board.readiness.readinessPct != null ? ` · ${board.readiness.readinessPct}% available (${c.availableUnits} of ${c.units})` : ''}</p>
                {board.readiness.kindCoverageGaps?.length ? (
                  <p className="mt-1 text-sm text-[color:var(--ps-amber-ink)]">Coverage gaps for live demand: {board.readiness.kindCoverageGaps.map((k: string) => KIND_LABEL[k]).join(', ')}. Gap = live incident wants that kind, none available.</p>
                ) : <p className="mt-1 text-sm text-[color:var(--ps-muted-2)]">No kind coverage gaps for current live demand.</p>}
                <button type="button" className={`${btnCls} mt-2`} onClick={() => onRoomChange('readiness')}><Activity className="h-4 w-4" aria-hidden /> Readiness & agencies</button>
              </Section>
              <Section title="Recent timeline" sub="Confirmed record events only — received, dispatched, status changes">
                {board.recentEvents.length ? (
                  <ol className="space-y-1.5 text-sm">
                    {board.recentEvents.slice(0, 6).map((e) => (
                      <li key={e.id} className="rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                        <span className="font-medium">{e.kind.replaceAll('_', ' ')}</span> · {e.detail}
                        <span className="block text-[color:var(--ps-muted)]">{fmtWhen(e.at)} · {ageWords(e.at)}</span>
                      </li>
                    ))}
                  </ol>
                ) : <Empty>No timeline events yet. Events appear when incidents are created and unit statuses are confirmed.</Empty>}
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'incidents' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Incidents" sub={`${c.openIncidents} open (${c.bands.High} High + ${c.bands.Medium} Medium + ${c.bands.Low} Low) · ${c.resolvedIncidents} resolved · ${c.cancelledIncidents} cancelled`}>
              {board.incidents.length ? <ul className="space-y-2">{board.incidents.map(incidentCard)}</ul>
                : <Empty>No incident records. Recording one here does not alert any real service — in an emergency call 911 first.</Empty>}
            </Section>
            <div className="min-w-0 space-y-4">
              <Section title="Record an incident" sub="Coordinates optional — without them the incident lists in triage but never pins and nearest-unit will not guess">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Lbl label="Summary"><input aria-label="Incident summary" className={inputCls} placeholder="e.g. Kitchen fire, smoke showing" value={incForm.summary} onChange={(e) => setIncForm({ ...incForm, summary: e.target.value })} /></Lbl>
                  <Lbl label="Kind">
                    <select aria-label="Incident kind" className={inputCls} value={incForm.kind} onChange={(e) => setIncForm({ ...incForm, kind: e.target.value })}>
                      {['medical', 'fire', 'police', 'rescue', 'hazmat', 'traffic', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </Lbl>
                  <Lbl label="Priority">
                    <select aria-label="Incident priority" className={inputCls} value={incForm.priority} onChange={(e) => setIncForm({ ...incForm, priority: e.target.value })}>
                      <option value="1">P1 — Critical (High)</option>
                      <option value="2">P2 — Emergency (High)</option>
                      <option value="3">P3 — Urgent (Medium)</option>
                      <option value="4">P4 — Routine (Low)</option>
                      <option value="5">P5 — Non-urgent (Low)</option>
                    </select>
                  </Lbl>
                  <Lbl label="Location as reported"><input aria-label="Incident location" className={inputCls} placeholder="e.g. corner of Main and 1st" value={incForm.location} onChange={(e) => setIncForm({ ...incForm, location: e.target.value })} /></Lbl>
                  <Lbl label="Latitude (optional)"><input aria-label="Incident latitude" type="number" step="any" className={inputCls} placeholder="e.g. 41.700" value={incForm.lat} onChange={(e) => setIncForm({ ...incForm, lat: e.target.value })} /></Lbl>
                  <Lbl label="Longitude (optional)"><input aria-label="Incident longitude" type="number" step="any" className={inputCls} placeholder="e.g. -73.900" value={incForm.lng} onChange={(e) => setIncForm({ ...incForm, lng: e.target.value })} /></Lbl>
                </div>
                <button type="button" className={`${btnCls} mt-3`} disabled={busy || !incForm.summary.trim()} onClick={() => void createIncident()}>
                  <Plus className="h-4 w-4" aria-hidden /> Record incident
                </button>
              </Section>
              <Section title="Manual dispatch" sub="For when nearest-unit cannot recommend (no position, wrong kind only) — your call, recorded the same way, still no page sent">
                {selected ? (
                  <>
                    <p className="text-sm">Selected: <strong>{selected.summary}</strong> · {selected.statusWords}{selected.assignedUnitId ? ` · already assigned to ${unitName(selected.assignedUnitId) || 'a unit'} — stand that unit down before a manual re-dispatch here` : ''}</p>
                    {nearest?.ranked?.length ? (
                      <ul className="mt-2 space-y-1 text-sm">
                        {nearest.ranked.map((u: Rec) => (
                          <li key={u.id} className="rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                            {u.name} ({KIND_LABEL[u.kind]}) — estimate {distWords(u.distanceKm)} · ~{u.etaMinutes} min{u.kindMatch ? ' · kind match' : ' · different kind than this incident usually wants'}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <Lbl label="Available unit">
                        <select aria-label="Manual dispatch unit" className={inputCls} value={manualUnit} onChange={(e) => setManualUnit(e.target.value)}>
                          <option value="">Choose an available unit</option>
                          {board.units.filter((u) => u.status === 'available').map((u) => (
                            <option key={u.id} value={u.id}>{u.name} — {KIND_LABEL[u.kind]}{u.hasPosition ? '' : ' (no position recorded)'}</option>
                          ))}
                        </select>
                      </Lbl>
                      <button type="button" className={btnCls} disabled={busy || !manualUnit || Boolean(selected.assignedUnitId)}
                        onClick={() => void dispatch(manualUnit, unitName(manualUnit) || 'unit')}>
                        <Radio className="h-4 w-4" aria-hidden /> Dispatch selected unit
                      </button>
                    </div>
                    {!board.units.some((u) => u.status === 'available') ? <p className="mt-2 text-sm text-[color:var(--ps-amber-ink)]">No available units on the roster — manual dispatch has nothing to assign. That is the board's record; real mutual aid runs through your official channels.</p> : null}
                  </>
                ) : <Empty>Select or record an incident first.</Empty>}
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'units' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Unit roster" sub={`${c.units} units · status changes only through confirmed lifecycle transitions; illegal jumps are refused by the server`}>
              {board.units.length ? (
                <ul className="space-y-2">
                  {board.units.map((u) => (
                    <li key={u.id} className="rounded-lg border border-[color:var(--ps-line)] bg-[color:var(--ps-card)] p-3 text-sm">
                      <p><span className="font-semibold">{u.name}</span> · {KIND_LABEL[u.kind]} · {KIND_GROUP[u.kind]}{u.station ? ` · ${u.station}` : ''}</p>
                      <p className="text-[color:var(--ps-muted-2)]">
                        {u.statusWords}
                        {u.assignedIncidentId ? ` · on incident “${board.incidents.find((i) => i.id === u.assignedIncidentId)?.summary || 'record' }”` : ''}
                        {u.hasPosition ? ` · position recorded ${Number(u.lat).toFixed(4)}, ${Number(u.lng).toFixed(4)} (operator-entered)` : ' · no position recorded — not pinned, cannot rank for nearest'}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {(u.allowedNext || []).filter((n: string) => n !== 'dispatched').map((next: string) => (
                          <button key={next} type="button" className={btnCls} disabled={busy} aria-label={`${STATUS_NEXT_LABEL[next] || next} for ${u.name}`}
                            onClick={async () => {
                              const res = await run('unit-status-advance', { id: u.id, status: next });
                              if (res?.unit) setNotice(`${u.name}: ${res.transition.from.replaceAll('_', ' ')} → ${res.unit.status.replaceAll('_', ' ')} (record confirmed).${next === 'clear' ? ' Incident resolved on the board.' : ''}${next === 'available' && res.incident?.status === 'open' ? ' Incident is back to open, awaiting a unit.' : ''} The marker moves only when a new position is recorded.`);
                            }}>
                            {STATUS_NEXT_LABEL[next] || next}
                          </button>
                        ))}
                        <ArmDelete label={`Delete unit ${u.name}`} consequence="Delete this roster record? The server refuses while the unit is committed to an incident."
                          onConfirm={() => void run('unit-delete', { id: u.id }, `Unit ${u.name} removed from the roster.`)} />
                      </div>
                      <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                        <Lbl label={`Latitude for ${u.name}`}>
                          <input aria-label={`Latitude for ${u.name}`} type="number" step="any" className={inputCls} placeholder="e.g. 41.710"
                            value={posForm[u.id]?.lat || ''} onChange={(e) => setPosForm({ ...posForm, [u.id]: { lat: e.target.value, lng: posForm[u.id]?.lng || '' } })} />
                        </Lbl>
                        <Lbl label={`Longitude for ${u.name}`}>
                          <input aria-label={`Longitude for ${u.name}`} type="number" step="any" className={inputCls} placeholder="e.g. -73.910"
                            value={posForm[u.id]?.lng || ''} onChange={(e) => setPosForm({ ...posForm, [u.id]: { lat: posForm[u.id]?.lat || '', lng: e.target.value } })} />
                        </Lbl>
                        <button type="button" className={`${btnCls} self-end`} disabled={busy || !posForm[u.id]?.lat || !posForm[u.id]?.lng}
                          aria-label={`Record position for ${u.name}`}
                          onClick={() => void run('unit-position', { id: u.id, lat: Number(posForm[u.id].lat), lng: Number(posForm[u.id].lng) }, `Position recorded for ${u.name} as entered — the marker moves to the recorded coordinates. This is not live GPS.`)}>
                          <MapPin className="h-4 w-4" aria-hidden /> Record position
                        </button>
                      </div>
                      <details className="mt-2 rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                        <summary className="min-h-11 cursor-pointer py-2 font-medium">Edit unit record</summary>
                        <div className="grid gap-2 sm:grid-cols-3">
                          <Lbl label={`Edit name for ${u.name}`}>
                            <input aria-label={`Edit name for ${u.name}`} className={inputCls}
                              value={editForm[u.id]?.name ?? u.name}
                              onChange={(e) => setEditForm({ ...editForm, [u.id]: { name: e.target.value, kind: editForm[u.id]?.kind ?? u.kind, station: editForm[u.id]?.station ?? (u.station || '') } })} />
                          </Lbl>
                          <Lbl label={`Edit kind for ${u.name}`}>
                            <select aria-label={`Edit kind for ${u.name}`} className={inputCls}
                              value={editForm[u.id]?.kind ?? u.kind}
                              onChange={(e) => setEditForm({ ...editForm, [u.id]: { name: editForm[u.id]?.name ?? u.name, kind: e.target.value, station: editForm[u.id]?.station ?? (u.station || '') } })}>
                              {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                          </Lbl>
                          <Lbl label={`Edit station for ${u.name}`}>
                            <input aria-label={`Edit station for ${u.name}`} className={inputCls}
                              value={editForm[u.id]?.station ?? (u.station || '')}
                              onChange={(e) => setEditForm({ ...editForm, [u.id]: { name: editForm[u.id]?.name ?? u.name, kind: editForm[u.id]?.kind ?? u.kind, station: e.target.value } })} />
                          </Lbl>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button type="button" className={btnCls} disabled={busy} aria-label={`Save unit record ${u.name}`}
                            onClick={() => void run('unit-update', {
                              id: u.id,
                              name: editForm[u.id]?.name ?? u.name,
                              kind: editForm[u.id]?.kind ?? u.kind,
                              station: editForm[u.id]?.station ?? (u.station || ''),
                            }, `Unit record updated: ${editForm[u.id]?.name ?? u.name}. Kind changes affect nearest-unit fitness from now on; past timeline events keep their original words.`)}>
                            Save unit record
                          </button>
                          {u.hasPosition ? (
                            <button type="button" className={btnCls} disabled={busy} aria-label={`Clear recorded position for ${u.name}`}
                              onClick={() => void run('unit-update', { id: u.id, lat: null, lng: null }, `Recorded position cleared for ${u.name} — it is unpinned and cannot rank for nearest until a position is recorded again.`)}>
                              Clear recorded position
                            </button>
                          ) : null}
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
              ) : <Empty>No units on the roster yet.</Empty>}
            </Section>
            <Section title="Add a unit" sub="Kind drives nearest-unit fitness: medical→ambulance, fire→engine/ladder, police/traffic→patrol, rescue→rescue, hazmat→hazmat">
              <div className="grid gap-3 sm:grid-cols-2">
                <Lbl label="Unit name / call sign"><input aria-label="Unit name" className={inputCls} placeholder="e.g. Amb 1" value={unitForm.name} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })} /></Lbl>
                <Lbl label="Kind">
                  <select aria-label="Unit kind" className={inputCls} value={unitForm.kind} onChange={(e) => setUnitForm({ ...unitForm, kind: e.target.value })}>
                    {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Lbl>
                <Lbl label="Station"><input aria-label="Unit station" className={inputCls} placeholder="e.g. Station 1" value={unitForm.station} onChange={(e) => setUnitForm({ ...unitForm, station: e.target.value })} /></Lbl>
                <Lbl label="Latitude (optional)"><input aria-label="Unit latitude" type="number" step="any" className={inputCls} placeholder="e.g. 41.710" value={unitForm.lat} onChange={(e) => setUnitForm({ ...unitForm, lat: e.target.value })} /></Lbl>
                <Lbl label="Longitude (optional)"><input aria-label="Unit longitude" type="number" step="any" className={inputCls} placeholder="e.g. -73.910" value={unitForm.lng} onChange={(e) => setUnitForm({ ...unitForm, lng: e.target.value })} /></Lbl>
              </div>
              <button type="button" className={`${btnCls} mt-3`} disabled={busy || !unitForm.name.trim()} onClick={() => void createUnit()}>
                <Plus className="h-4 w-4" aria-hidden /> Add unit to roster
              </button>
              <p className="mt-2 text-sm text-[color:var(--ps-muted-2)]">New units start Available. A unit becomes Dispatched only through a confirmed dispatch assignment — there is no button to fake a status the lifecycle does not allow.</p>
            </Section>
          </div>
        ) : null}

        {room === 'triage' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Triage queue" sub={board.queueRule}>
              {board.queue.length ? (
                <ol className="space-y-2">
                  {board.queue.map((q, idx) => (
                    <li key={q.id} className="rounded-lg border border-[color:var(--ps-line)] bg-[color:var(--ps-card)] p-3 text-sm">
                      <button type="button" className="min-h-11 w-full text-left" aria-label={`Select triage incident ${q.summary}`} onClick={() => { setSelectedId(q.id); onRoomChange('board'); }}>
                        <span className="font-semibold">#{idx + 1} {q.summary}</span>
                        <span className="block text-[color:var(--ps-muted-2)]">{q.priorityLabel} · {q.band} · {q.kind} · waiting {waitWords(q.ageMinutes)} · dispatch score {q.dispatchScore} = (6−{q.priority})×20 + min(40, {q.ageMinutes}) + {q.waitingUnassigned ? 25 : 0}</span>
                        <span className="block text-[color:var(--ps-muted-2)]">{q.statusWords}{q.boardRuleBreach ? ' · board-rule breach: P1/P2 unassigned over 5 minutes (board rule, not an official SLA)' : ''}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : <Empty>Queue empty — no open incidents. Waiting times and scores appear from real created-at records, never invented.</Empty>}
              <p className="mt-2 text-sm text-[color:var(--ps-muted-2)]">Open split: {c.openIncidents} = {c.bands.High} High (P1–P2) + {c.bands.Medium} Medium (P3) + {c.bands.Low} Low (P4–P5). {c.unassignedOpen} unassigned.</p>
            </Section>
            <Section title="Patient triage training calculator" sub="Training/planning aid only — it does not direct care, diagnose, or replace protocols. In a real emergency call 911 and follow dispatcher and local protocol direction">
              <div className="grid gap-3 sm:grid-cols-2">
                <Lbl label="Reported severity 1–5 (1 most severe)"><input aria-label="Triage severity" type="number" min="1" max="5" className={inputCls} value={triageForm.severity} onChange={(e) => setTriageForm({ ...triageForm, severity: e.target.value })} /></Lbl>
                <Lbl label="Pulse bpm"><input aria-label="Triage pulse" type="number" className={inputCls} value={triageForm.pulse} onChange={(e) => setTriageForm({ ...triageForm, pulse: e.target.value })} /></Lbl>
                <Lbl label="Breathing">
                  <select aria-label="Triage breathing" className={inputCls} value={triageForm.breathing} onChange={(e) => setTriageForm({ ...triageForm, breathing: e.target.value })}>
                    <option value="yes">Breathing</option><option value="no">Not breathing</option>
                  </select>
                </Lbl>
                <Lbl label="Conscious">
                  <select aria-label="Triage conscious" className={inputCls} value={triageForm.conscious} onChange={(e) => setTriageForm({ ...triageForm, conscious: e.target.value })}>
                    <option value="yes">Conscious</option><option value="no">Unconscious</option>
                  </select>
                </Lbl>
              </div>
              <button type="button" className={`${btnCls} mt-3`} disabled={busy || !triageForm.severity || !triageForm.pulse} onClick={async () => {
                const input = {
                  severity: Number(triageForm.severity), pulse: Number(triageForm.pulse),
                  breathing: triageForm.breathing === 'yes', conscious: triageForm.conscious === 'yes',
                };
                const r = await lensRun({ domain: 'emergency-services', action: 'triageAssess', input: { ...input, vitals: { breathing: input.breathing, conscious: input.conscious, pulse: input.pulse } }, inlineError: true });
                setTriageResult(r.data?.ok ? r.data.result : { error: cleanError(r.data?.error) });
              }}>Run training calculation</button>
              {triageResult ? (
                triageResult.error ? <p className="mt-2 text-sm text-[color:var(--ps-amber-ink)]">{triageResult.error}</p> : (
                  <div className="mt-3 rounded-lg bg-[color:var(--ps-well)] p-3 text-sm">
                    <p><strong>Training category: {triageResult.triageColor}</strong> (level {triageResult.triageLevel}) from severity {triageResult.reportedSeverity}, breathing {triageResult.breathing ? 'yes' : 'no'}, conscious {triageResult.conscious ? 'yes' : 'no'}, pulse {triageResult.pulse}.</p>
                    <p className="text-[color:var(--ps-muted-2)]">Calculator response band: {triageResult.responseTime} — a category label from the training model, not an arrival promise.</p>
                    <p className="mt-1 text-[color:var(--ps-muted-2)]">{triageResult.basis}</p>
                    <p className="mt-1 text-[color:var(--ps-muted-2)]">General training actions the model lists: {(triageResult.actions || []).join('; ')}. Follow dispatcher/local protocol direction for any real patient.</p>
                  </div>
                )
              ) : <p className="mt-2 text-sm text-[color:var(--ps-muted-2)]">All four inputs are required — the server refuses missing or invalid vitals instead of inventing defaults.</p>}
            </Section>
          </div>
        ) : null}

        {room === 'timeline' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title={selected ? `Timeline: ${selected.summary}` : 'Incident timeline'} sub="Chronological confirmed events for the selected incident">
              {board.incidents.length ? (
                <div className="mb-3 flex flex-wrap gap-1">
                  {board.incidents.slice(0, 12).map((i) => (
                    <button key={i.id} type="button" aria-pressed={selected?.id === i.id} onClick={() => setSelectedId(i.id)}
                      className={`min-h-11 rounded-full px-3 py-2 text-sm ${selected?.id === i.id ? 'bg-[color:var(--ps-navy)] text-[color:var(--ps-on-navy)]' : 'border border-[color:var(--ps-line-2)] bg-[color:var(--ps-card)]'}`}>
                      {i.summary.slice(0, 28)}
                    </button>
                  ))}
                </div>
              ) : null}
              {selected ? (
                <>
                  <ol className="space-y-2 text-sm">
                    {(timeline?.events || []).map((e: Rec) => (
                      <li key={e.id} className="rounded-lg border border-[color:var(--ps-line)] bg-[color:var(--ps-card)] p-3">
                        <span className="font-semibold">{e.kind.replaceAll('_', ' ')}</span> · {e.detail}
                        <span className="block text-[color:var(--ps-muted)]">{fmtWhen(e.at)} · {ageWords(e.at)}</span>
                      </li>
                    ))}
                  </ol>
                  {timeline && !timeline.events?.length ? (
                    <Empty>{timeline.error ? `Timeline could not load: ${timeline.error}` : `No timeline events for this incident. Incidents created without the geo path may have no created event — the incident record itself (created ${fmtWhen(selected.createdAt)}) is the start of its history here.`}</Empty>
                  ) : null}
                  {timeline?.eventCount ? <p className="mt-2 text-sm text-[color:var(--ps-muted-2)]">{timeline.eventCount} confirmed event(s){timeline.durationMinutes != null ? ` spanning ${timeline.durationMinutes} min from first to last event` : ''}. Stages are shown only when a real event recorded them.</p> : null}
                  <p className="mt-2 text-sm text-[color:var(--ps-muted-2)]">Current record: {selected.statusWords} · created {fmtWhen(selected.createdAt)}{selected.closedAt ? ` · closed ${fmtWhen(selected.closedAt)}` : ''}.</p>
                </>
              ) : <Empty>No incident selected — record one in the Incidents room.</Empty>}
            </Section>
            <Section title="Board event log" sub={`${c.events} confirmed events in this scope, newest first (recent 40 shown)`}>
              {board.recentEvents.length ? (
                <ol className="space-y-1.5 text-sm">
                  {board.recentEvents.map((e) => {
                    const inc = board.incidents.find((i) => i.id === e.incidentId);
                    return (
                      <li key={e.id} className="rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                        <span className="font-medium">{e.kind.replaceAll('_', ' ')}</span> · {e.detail}
                        <span className="block text-[color:var(--ps-muted)]">{inc ? `${inc.summary} · ` : ''}{fmtWhen(e.at)} · {ageWords(e.at)}</span>
                      </li>
                    );
                  })}
                </ol>
              ) : <Empty>No events yet. The log records confirmed actions only — nothing is backfilled or simulated.</Empty>}
            </Section>
          </div>
        ) : null}

        {room === 'readiness' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <Section title="Readiness rollup" sub={board.readiness.rule}>
                <p className="text-lg font-semibold">{board.readiness.statusWords}</p>
                <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                  <div><dt className="text-[color:var(--ps-muted)]">Roster total</dt><dd className="font-semibold">{c.units}</dd></div>
                  <div><dt className="text-[color:var(--ps-muted)]">Available</dt><dd className="font-semibold">{c.availableUnits}{board.readiness.readinessPct != null ? ` (${board.readiness.readinessPct}%)` : ''}</dd></div>
                  {Object.entries(c.unitByStatus).map(([k, v]) => (
                    <div key={k}><dt className="text-[color:var(--ps-muted)]">{k.replaceAll('_', ' ')}</dt><dd>{String(v)}</dd></div>
                  ))}
                </dl>
                <h4 className="mt-3 text-sm font-semibold">By kind (sums to roster)</h4>
                <ul className="mt-1 space-y-1 text-sm">
                  {Object.entries(c.unitByKind).map(([k, v]) => (
                    <li key={k} className="flex justify-between rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                      <span>{KIND_LABEL[k] || k} · {KIND_GROUP[k] || ''}</span>
                      <span>{board.units.filter((u) => u.kind === k && u.status === 'available').length} available of {String(v)}</span>
                    </li>
                  ))}
                  {!c.units ? <li className="text-[color:var(--ps-muted-2)]">No roster — readiness cannot be derived, and no percentage is invented.</li> : null}
                </ul>
                {board.readiness.kindCoverageGaps?.length ? (
                  <p className="mt-2 rounded-lg bg-[color:var(--ps-amber-wash)] px-3 py-2 text-sm text-[color:var(--ps-amber-ink)]">
                    Coverage gaps for live demand: {board.readiness.kindCoverageGaps.map((k: string) => KIND_LABEL[k]).join(', ')}. {board.readiness.gapRule}
                  </p>
                ) : <p className="mt-2 text-sm text-[color:var(--ps-muted-2)]">No kind coverage gaps for current live demand. {board.readiness.gapRule}</p>}
                <p className="mt-2 text-sm text-[color:var(--ps-muted-2)]">Crew, equipment, fuel, and station state are not recorded on this board, so readiness here means roster availability only — never "all systems normal".</p>
              </Section>
              <Section title="Alerts" sub="High-priority (P1/P2) unassigned incidents from the triage queue">
                {board.alerts.length ? (
                  <ul className="space-y-2 text-sm">
                    {board.alerts.map((a) => (
                      <li key={a.incidentId} className="rounded-lg border border-[color:var(--ps-amber-line)] bg-[color:var(--ps-amber-wash)] p-3">
                        <strong>{a.level}:</strong> {a.summary} · waiting {waitWords(a.ageMinutes)}
                        {a.boardRuleBreach ? ' · board-rule breach (P1/P2 unassigned over 5 minutes — this board\u2019s rule, not an official SLA)' : ''}
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No high-priority unassigned incidents on this board. That is a statement about these records only — not an all-clear for the real world.</Empty>}
              </Section>
            </div>

            <div className="min-w-0 space-y-4">
              <Section title="Agencies" sub="An agency is a shared board scope with roles (chief / supervisor / responder / trainee read-only). Personal board stays the default">
                <p className="text-sm text-[color:var(--ps-ink-3)]">Current scope: <strong>{orgId ? (agencies.find((a) => a.id === orgId)?.name || orgId) : 'Personal board'}</strong>{board.tier ? ` · your role ${board.tier}` : ''}</p>
                {agencies.length ? (
                  <ul className="mt-2 space-y-1 text-sm">
                    {agencies.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                        <span><strong>{a.name}</strong> <span className="text-[color:var(--ps-muted)]">id {a.id}</span></span>
                        <button type="button" className={btnCls} aria-label={`Open agency board ${a.name}`} onClick={() => { setOrgId(a.id); setSelectedId(null); setMembers(null); setMutualAid(null); }}>Open board</button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-sm text-[color:var(--ps-muted-2)]">You belong to no agencies yet. Create one to share a board with a crew, or join an open agency by id.</p>}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Lbl label="New agency name"><input aria-label="New agency name" className={inputCls} placeholder="e.g. Volunteer Fire Co" value={agencyForm.name} onChange={(e) => setAgencyForm({ ...agencyForm, name: e.target.value })} /></Lbl>
                  <Lbl label="New agency listing">
                    <select aria-label="New agency listing" className={inputCls} value={agencyForm.visibility} onChange={(e) => setAgencyForm({ ...agencyForm, visibility: e.target.value })}>
                      <option value="private">Private — join by invitation only (join-by-id refused)</option>
                      <option value="open">Open — crew can join by agency id</option>
                    </select>
                  </Lbl>
                  <Lbl label="Join open agency by id"><input aria-label="Join agency id" className={inputCls} placeholder="Agency id from its chief" value={agencyForm.joinOrgId} onChange={(e) => setAgencyForm({ ...agencyForm, joinOrgId: e.target.value })} /></Lbl>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={btnCls} disabled={busy || !agencyForm.name.trim()} onClick={async () => {
                    const res = await run('agency-create', { name: agencyForm.name, visibility: agencyForm.visibility }, undefined, false);
                    if (res?.organization) {
                      setNotice(`Agency “${res.organization.name}” created — you are its chief. Its board starts empty; personal-board records are not copied over. ${agencyForm.visibility === 'open' ? `Crew can join with agency id ${res.organization.id}.` : 'It is private: join-by-id is refused until a chief opens the listing.'}`);
                      setAgencyForm({ ...agencyForm, name: '' });
                    }
                  }}><Users className="h-4 w-4" aria-hidden /> Create agency</button>
                  <button type="button" className={btnCls} disabled={busy || !agencyForm.joinOrgId.trim()} onClick={async () => {
                    const res = await run('agency-join', { orgId: agencyForm.joinOrgId.trim() }, undefined, false);
                    if (res) setNotice(`Joined agency as ${res.emsRole || res.role}. Open its board from the scope selector.`);
                  }}>Join agency</button>
                  {orgId ? (
                    <>
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const res = await run('agency-mutual-aid-consent', { orgId, enabled: true }, undefined, false);
                        if (res) setNotice('This agency now consents to receive mutual-aid incident shares from other agencies. Consent can be withdrawn by a chief/supervisor.');
                      }}>Consent to receive mutual aid</button>
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const res = await run('agency-mutual-aid-consent', { orgId, enabled: false }, undefined, false);
                        if (res) setNotice('Mutual-aid consent withdrawn — other agencies can no longer share incidents to this agency.');
                      }}>Withdraw consent</button>
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const res = await run('agency-set-visibility', { orgId, visibility: 'open' }, undefined, false);
                        if (res) setNotice('Agency listing opened — crew who have the agency id can join as responder. Chiefs can close it again.');
                      }}>Open agency listing</button>
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const res = await run('agency-set-visibility', { orgId, visibility: 'private' }, undefined, false);
                        if (res) setNotice('Agency listing closed — join-by-id is refused; existing members keep access.');
                      }}>Close agency listing</button>
                    </>
                  ) : null}
                  <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                    const r = await lensRun({ domain: 'emergency-services', action: 'agency-list', input: { limit: 25 }, inlineError: true });
                    if (r.data?.ok) setBrowseAgencies(r.data.result.organizations || []);
                    else setNotice(cleanError(r.data?.error));
                  }}>Browse open agencies</button>
                  {orgId ? (
                    <>
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const r = await lensRun({ domain: 'emergency-services', action: 'agency-members', input: { orgId }, inlineError: true });
                        if (r.data?.ok) setMembers(r.data.result.members || []);
                        else setNotice(cleanError(r.data?.error));
                      }}>List agency members</button>
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const res = await run('agency-leave', { orgId }, undefined, false);
                        if (res) { setOrgId(null); setMembers(null); setMutualAid(null); setNotice('You left the agency. Its board is no longer shown to you; the agency and its records remain for its members.'); }
                      }}>Leave agency</button>
                      <ArmDelete label="Delete this agency" consequence="Delete this agency? Memberships dissolve and its board scope becomes unreachable; export first if records must be kept."
                        onConfirm={async () => {
                          const res = await run('agency-delete', { orgId }, undefined, false);
                          if (res) { setOrgId(null); setMembers(null); setMutualAid(null); setNotice('Agency deleted. You are back on your personal board.'); }
                        }} />
                    </>
                  ) : null}
                </div>
                {browseAgencies ? (
                  <div className="mt-3 text-sm">
                    <h4 className="font-semibold">Open agencies ({browseAgencies.length})</h4>
                    {browseAgencies.length ? (
                      <ul className="mt-1 space-y-1">
                        {browseAgencies.map((a) => (
                          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                            <span><strong>{a.name}</strong> <span className="text-[color:var(--ps-muted)]">id {a.id} · {a.recruitCriteria === 'open' ? 'open listing' : 'private (member view)'}</span></span>
                            {agencies.some((m) => m.id === a.id)
                              ? <span className="text-[color:var(--ps-muted-2)]">You are a member</span>
                              : <button type="button" className={btnCls} disabled={busy} aria-label={`Join agency ${a.name}`} onClick={async () => {
                                  const res = await run('agency-join', { orgId: a.id }, undefined, false);
                                  if (res) setNotice(`Joined ${a.name} as ${res.emsRole || res.role}. Open its board from the scope selector.`);
                                }}>Join</button>}
                          </li>
                        ))}
                      </ul>
                    ) : <p className="text-[color:var(--ps-muted-2)]">No open agencies listed. Private agencies are visible only to their members.</p>}
                  </div>
                ) : null}
                {members && orgId ? (
                  <div className="mt-3 text-sm">
                    <h4 className="font-semibold">Agency members ({members.length})</h4>
                    <p className="text-[color:var(--ps-muted-2)]">Roles: chief (full command) · supervisor (write + consent) · responder (write) · trainee (read-only). Member ids are shown shortened; names are not part of this roster record.</p>
                    <ul className="mt-1 space-y-1">
                      {members.map((m) => (
                        <li key={m.userId} className="flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                          <span>Member {String(m.userId).slice(0, 8)}… · <strong>{m.emsRole}</strong></span>
                          {m.emsRole !== 'chief' ? (
                            <>
                              <select aria-label={`Role for member ${String(m.userId).slice(0, 8)}`} className="min-h-11 rounded-lg border border-[color:var(--ps-line-2)] bg-[color:var(--ps-card)] px-2 py-2"
                                value={roleForm[m.userId] || m.emsRole}
                                onChange={(e) => setRoleForm({ ...roleForm, [m.userId]: e.target.value })}>
                                <option value="supervisor">supervisor</option>
                                <option value="responder">responder</option>
                                <option value="trainee">trainee</option>
                              </select>
                              <button type="button" className={btnCls} disabled={busy} aria-label={`Set role for member ${String(m.userId).slice(0, 8)}`}
                                onClick={() => void run('agency-set-role', { orgId, targetUserId: m.userId, role: roleForm[m.userId] || m.emsRole }, `Member role set to ${roleForm[m.userId] || m.emsRole}. A second chief cannot be minted by role change.`, false)}>
                                Set role
                              </button>
                            </>
                          ) : <span className="text-[color:var(--ps-muted-2)]">Chief role cannot be changed here.</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </Section>

              <Section title="Mutual aid" sub="Share one of this agency's real incidents with a consenting agency; they may commit one of their real available units. In-Concord records only — no page or radio call is sent">
                {!orgId ? <Empty>Open an agency board (scope selector above) to share incidents or answer shares. Personal-board incidents cannot be shared.</Empty> : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Lbl label="Target agency id"><input aria-label="Mutual aid target agency id" className={inputCls} placeholder="Consenting agency id" value={agencyForm.targetOrgId} onChange={(e) => setAgencyForm({ ...agencyForm, targetOrgId: e.target.value })} /></Lbl>
                      <Lbl label="Share note"><input aria-label="Mutual aid share note" className={inputCls} placeholder="e.g. request: one engine" value={agencyForm.shareNote} onChange={(e) => setAgencyForm({ ...agencyForm, shareNote: e.target.value })} /></Lbl>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className={btnCls} disabled={busy || !selected || !agencyForm.targetOrgId.trim()} onClick={async () => {
                        const res = await run('mutual-aid-share', { sourceOrgId: orgId, targetOrgId: agencyForm.targetOrgId.trim(), incidentId: selected!.id, note: agencyForm.shareNote }, undefined, false);
                        if (res?.share) setNotice(`Incident “${selected!.summary}” shared with ${res.share.targetOrgName || 'the target agency'} as a mutual-aid record. They see it on their board; nothing was paged or radioed.`);
                      }}>Share selected incident</button>
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const r = await lensRun({ domain: 'emergency-services', action: 'mutual-aid-list', input: { orgId }, inlineError: true });
                        if (r.data?.ok) setMutualAid(r.data.result);
                        else setNotice(cleanError(r.data?.error));
                      }}>List mutual-aid shares</button>
                    </div>
                    {selected ? <p className="mt-1 text-sm text-[color:var(--ps-muted-2)]">Selected incident: {selected.summary}. Sharing requires the target agency's consent and your responder-or-above role here.</p> : <p className="mt-1 text-sm text-[color:var(--ps-muted-2)]">Select an incident on the Board first.</p>}
                    {mutualAid ? (
                      <div className="mt-3 space-y-3 text-sm">
                        <p>Mutual aid consent for this agency: <strong>{mutualAid.mutualAidEnabled ? 'consenting to receive shares' : 'not consenting'}</strong>.</p>
                        <div>
                          <h4 className="font-semibold">Shared by us ({mutualAid.sharedByUs?.length || 0})</h4>
                          {(mutualAid.sharedByUs || []).map((sh: Rec) => (
                            <div key={sh.id} className="mt-1 rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                              {sh.incident?.summary || sh.incidentId} → {sh.targetOrgName} · {sh.status}
                              {sh.committedUnits?.length ? ` · committed: ${sh.committedUnits.map((u: Rec) => u.unitName).join(', ')}` : ' · no unit committed yet'}
                              {sh.status === 'active' ? (
                                <button type="button" className={`${btnCls} ml-2`} disabled={busy} aria-label={`Recall share ${sh.id}`}
                                  onClick={() => void run('mutual-aid-recall', { shareId: sh.id }, 'Share recalled. No unit was committed under it at recall.', false)}>
                                  Recall share
                                </button>
                              ) : null}
                            </div>
                          ))}
                          {!mutualAid.sharedByUs?.length ? <p className="text-[color:var(--ps-muted-2)]">Nothing shared by this agency.</p> : null}
                        </div>
                        <div>
                          <h4 className="font-semibold">Shared with us ({mutualAid.sharedWithUs?.length || 0})</h4>
                          {(mutualAid.sharedWithUs || []).map((sh: Rec) => (
                            <div key={sh.id} className="mt-1 rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                              {sh.incident?.summary || sh.incidentId} ← {sh.sourceOrgName} · {sh.status}
                              {sh.note ? ` · note: ${sh.note}` : ''}
                              {sh.committedUnits?.length ? ` · committed: ${sh.committedUnits.map((u: Rec) => u.unitName).join(', ')}` : ''}
                              {sh.status === 'active' ? (
                                <span className="mt-2 flex flex-wrap items-end gap-2">
                                  <Lbl label="Commit our available unit">
                                    <select aria-label="Mutual aid commit unit" className={inputCls} value={commitUnitId} onChange={(e) => setCommitUnitId(e.target.value)}>
                                      <option value="">Choose available unit</option>
                                      {board.units.filter((u) => u.status === 'available').map((u) => <option key={u.id} value={u.id}>{u.name} — {KIND_LABEL[u.kind]}</option>)}
                                    </select>
                                  </Lbl>
                                  <button type="button" className={btnCls} disabled={busy || !commitUnitId} aria-label={`Commit unit to share ${sh.id}`}
                                    onClick={() => void run('mutual-aid-commit-unit', { shareId: sh.id, unitId: commitUnitId }, 'Unit committed on the record — its status is now Dispatched. Confirm with the crew through your real channel; no page was sent.', false)}>
                                    Commit unit
                                  </button>
                                </span>
                              ) : null}
                            </div>
                          ))}
                          {!mutualAid.sharedWithUs?.length ? <p className="text-[color:var(--ps-muted-2)]">No shares received. Shares arrive only from agencies you have consented to hear from.</p> : null}
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </Section>
            </div>
          </div>
        ) : null}

        {room === 'tools' && <EmergencyServicesTools />}
        {room === 'quakes' ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <Section title="Earthquake feed" sub="USGS Earthquake Hazards Program, magnitude 2.5+ past day — read live with source and fetch time, or plainly unavailable">
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                  setQuakes(null);
                  const r = await externalRun('quakes-list', { limit: 20 });
                  if (r.data?.ok) setQuakes(r.data.result);
                  else setQuakes('USGS feed unavailable right now — no earthquake data was loaded. That says nothing about seismic activity; check earthquake.usgs.gov and official local guidance.');
                }}><Waves className="h-4 w-4" aria-hidden /> Fetch USGS quakes</button>
                <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                  const r = await externalRun('feed', { limit: 5 });
                  if (r.data?.ok) setFeedResult(`USGS sample ingested as public feed records: ${r.data.result.ingested} new, ${r.data.result.skipped} already seen. Source: ${r.data.result.source}.`);
                  else setFeedResult('USGS ingest unavailable right now — nothing was ingested.');
                }}>Ingest USGS sample as feed records</button>
              </div>
              {feedResult ? <p className="mt-2 text-sm text-[color:var(--ps-ink-3)]">{feedResult}</p> : null}
              {typeof quakes === 'string' ? <p className="mt-3 rounded-lg bg-[color:var(--ps-amber-wash)] px-3 py-2 text-sm text-[color:var(--ps-amber-ink)]">{quakes}</p> : null}
              {quakes && typeof quakes !== 'string' ? (
                <div className="mt-3 text-sm">
                  <p className="text-[color:var(--ps-muted-2)]">
                    {quakes.count} of {quakes.totalInFeed} feed events shown · source {quakes.source} · fetched {fmtWhen(quakes.fetchedAt)}
                    {quakes.feedGeneratedAt ? ` · feed generated ${fmtWhen(quakes.feedGeneratedAt)} (${ageWords(quakes.feedGeneratedAt)})` : ''}.
                  </p>
                  <p className="mt-1 text-[color:var(--ps-muted-2)]">{quakes.note}</p>
                  {quakes.quakes?.length ? (
                    <ul className="mt-2 space-y-1.5">
                      {quakes.quakes.map((q: Rec) => (
                        <li key={q.id} className="rounded-lg bg-[color:var(--ps-well)] px-3 py-2">
                          <strong>M{q.magnitude ?? '—'}</strong> — {q.place}
                          <span className="block text-[color:var(--ps-muted-2)]">
                            {q.time ? `${fmtWhen(q.time)} · ${ageWords(q.time)}` : 'time not reported'}
                            {q.depthKm != null ? ` · depth ${q.depthKm} km` : ''}
                            {q.tsunamiFlag === true ? ' · USGS tsunami flag set — follow official tsunami guidance' : q.tsunamiFlag === false ? ' · no USGS tsunami flag' : ' · tsunami flag not reported by source'}
                            {q.url ? <> · <a className="underline" href={q.url} target="_blank" rel="noreferrer">USGS event page</a></> : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : <Empty>The feed returned no 2.5+ events in the past day. That is the feed window talking — not a safety guarantee.</Empty>}
                </div>
              ) : null}
              {!quakes ? <p className="mt-3 text-sm text-[color:var(--ps-muted-2)]">No quake data loaded yet. Fetching reads USGS directly; nothing is cached and presented as current.</p> : null}
            </Section>
            <Section title="What this board is not" sub="Boundaries printed, not buried">
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-[color:var(--ps-ink-3)]">
                <li>Not an official emergency service, CAD system, or 911 console. In an emergency call 911.</li>
                <li>Dispatch, mutual aid, and status changes are Concord records. No SMS page, radio call, or console message is sent — confirm with crews through real channels.</li>
                <li>Positions are operator-entered records, not live GPS/AVL. A marker moves only when a position record is updated.</li>
                <li>Nearest-unit distance is straight-line from recorded coordinates; ETA assumes 50 km/h. Neither is a road route or arrival promise.</li>
                <li>Readiness is roster availability only. Triage score and board-rule breaches are this board's sorting rules, not clinical or official standards.</li>
                <li>Earthquake data is USGS-reported with fetch time; a quiet feed is not an all-clear.</li>
              </ul>
            </Section>
          </div>
        ) : null}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-4 rounded-xl border border-[color:var(--ps-line)] bg-[color:var(--ps-card)] p-4 text-sm text-[color:var(--ps-muted-2)]">
          <p>{board.basis}</p>
          <p className="mt-1">
            Ecosystem: Calendar follow-up is the counted connection — a populated incident record sent at a time you choose, verified on Calendar, deduped on same-time resend, provenance and 911 boundary in the event text.
            {' '}<Link className="font-medium text-[color:var(--ps-ink-2)] underline" href="/lenses/atlas">Atlas</Link> sites and{' '}
            <Link className="font-medium text-[color:var(--ps-ink-2)] underline" href="/lenses/calendar">Calendar</Link> shifts are link-only beyond that transfer; Messages to units is not wired — no message is claimed sent.
            Agency mutual aid is a real in-Concord share/commit record between consenting agencies.
          </p>
          <p className="mt-1">The patient triage calculator is for training only.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnCls} disabled={busy} onClick={() => void exportBoard()}><Download className="h-4 w-4" aria-hidden /> Export dispatch JSON</button>
            <button type="button" className={btnCls} disabled={busy} onClick={() => importRef.current?.click()}><Upload className="h-4 w-4" aria-hidden /> Import dispatch JSON</button>
            <input ref={importRef} type="file" accept="application/json" className="hidden" aria-label="Import dispatch export file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          </div>
        </footer>
      </div>
    </div>
  );
}
