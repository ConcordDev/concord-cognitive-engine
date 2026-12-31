'use client';

/**
 * Mine — The Long Section (approved look 2026-12-22 08:56 ET).
 * Geological long-section hero: pit benches + strata, angled drill
 * traces banded by recorded grade, monotonic depth ruler, legend
 * "Estimate — hatched, not drilled". Rooms once: Sites · Sections ·
 * Drilling · Production · Safety/Permits. Drafting-linen, sepia,
 * graphite, malachite sole action. Trace extends only by saved
 * interval; selection derived once server-side so section and
 * panel agree. Metric units stated.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './longsection.css';
import { MshaLookup } from '@/components/mining/MshaLookup';

const TABS = ['Sites', 'Sections', 'Drilling', 'Production', 'Safety/Permits'] as const;
type Tab = (typeof TABS)[number];
const MALACHITE = 'var(--ls-malachite)';
const STRATA = ['#E9E2D0', '#DFD3B8', '#D3C2A3', '#C4AE8C', '#B39A76', '#A18664'];
const gradeColor = (g: number) => (g >= 3 ? '#8A3B12' : g >= 1.5 ? '#B4622A' : g >= 0.5 ? '#C99A4A' : '#9AA3A8');

function humaniseSectionError(raw: unknown): string {
  const msg = String((raw as any)?.message || raw || 'That did not work.');
  if (/^[a-z][a-z0-9_]*$/.test(msg)) return 'That did not work — nothing was saved. Check the form and try again.';
  return msg;
}
async function run(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'mining', action, input, inlineError: true });
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(humaniseSectionError(d?.message || d?.error));
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(humaniseSectionError(payload.message || payload.error));
  return payload;
}

function SectionSvg({ board, onSelectHole }: { board: any; onSelectHole: (id: string) => void }) {
  const W = 920, H = 460, L = 64, R = 24, T = 46, B = 34;
  const minDepth = board.ruler.minDepth ?? 0;
  const maxDepth = board.ruler.maxDepth;
  const datumZ = board.ruler.datumZ
    ?? Math.max(0, ...board.holes.map((h: any) => h.collarZ || 0));
  const oreByCell = new Map<string, any>();
  for (const b of (board.estimate?.blocks || []).filter((x: any) => x.isOre)) {
    const k = `${b.ix}-${b.iz}`;
    if (!oreByCell.has(k) || b.grade > oreByCell.get(k).grade) oreByCell.set(k, b);
  }
  const oreBlocks = [...oreByCell.values()];
  // East-west section plane (collar X): a trace point projects by
  // azimuth (90° = +X) and its elevation is collar RL + d·sin(dip),
  // so traces and estimate share the datum-RL depth scale.
  const traceX = (h: any, d: number) => h.collarX
    + d * Math.cos((h.dip ?? -90) * Math.PI / 180) * Math.sin((h.azimuth ?? 0) * Math.PI / 180);
  const traceDepth = (h: any, d: number) => datumZ
    - ((h.collarZ || 0) + d * Math.sin((h.dip ?? -90) * Math.PI / 180));
  const blockHalf = (board.estimate?.blockSize || 15) / 2;
  const allX: number[] = [];
  for (const h of board.holes) {
    const extent = Math.max(h.totalDepth || 0, h.loggedDepth || 0);
    allX.push(traceX(h, 0), traceX(h, extent));
    for (const iv of h.intervals) allX.push(traceX(h, iv.from), traceX(h, iv.to));
  }
  for (const b of oreBlocks) allX.push(b.cx - blockHalf, b.cx + blockHalf);
  const spanX = allX.length ? Math.max(...allX) - Math.min(...allX) : 0;
  const padX = Math.max(30, spanX * 0.04);
  const minX = allX.length ? Math.min(...allX) - padX : -30;
  const maxX = allX.length ? Math.max(...allX) + padX : 130;
  const X = (x: number) => L + ((x - minX) / (maxX - minX)) * (W - L - R);
  const Y = (depth: number) => T + ((depth - minDepth) / (maxDepth - minDepth)) * (H - T - B);
  const pt = (h: any, d: number) => [X(traceX(h, d)), Y(traceDepth(h, d))] as const;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" className="w-full"
      aria-label={`Long section: ${board.holes.length} drill traces, depth ruler ${minDepth} to ${maxDepth} metres below datum RL ${datumZ}m${board.estimate ? ', hatched estimate blocks' : ''}`}>
      <defs>
        <pattern id="estimate-hatch" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
          <rect width="7" height="7" fill="var(--ls-hatch)" />
          <line x1="0" y1="0" x2="0" y2="7" stroke="var(--ls-rust)" strokeWidth="1.6" />
        </pattern>
        <clipPath id="section-plot"><rect x={L} y={T} width={W - L - R} height={H - T - B} /></clipPath>
      </defs>
      <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="var(--ls-chart-bg)" stroke="var(--ls-line)" />
      <g clipPath="url(#section-plot)">
      {STRATA.map((c, i) => {
        const y0 = T + (i * (H - T - B)) / STRATA.length;
        const y1 = T + ((i + 1) * (H - T - B)) / STRATA.length;
        const dipPx = 26;
        return <polygon key={c} points={`${L},${y0} ${W - R},${y0 + dipPx} ${W - R},${y1 + dipPx} ${L},${y1}`}
          fill={c} opacity={0.55} stroke="var(--ls-strata-edge)" strokeWidth="0.7" />;
      })}
      {/* pit benches */}
      <path d={`M ${L + 30} ${Y(0)} h 90 l 26 26 h 70 l 26 26 h ${W - L - R - 330} l 26 -26 h 70 l 26 -26 h 40`}
        fill="none" stroke="var(--ls-ink-2)" strokeWidth="2.5" />
      </g>
      <text x={L + 34} y={T - 26} fontSize="13" fontWeight="800" fill="var(--ls-chart-ink)">
        {board.selectedSite ? `${board.selectedSite.name} — long section` : 'No site selected'}
      </text>
      <text x={W - R} y={T - 26} fontSize="12" textAnchor="end" fill="var(--ls-chart-ink)">east–west section · metres · datum RL {datumZ}m (highest collar)</text>
      {/* depth ruler, monotonic ticks from server */}
      {board.ruler.ticks.map((d: number) => (
        <g key={d}>
          <line x1={L - 8} y1={Y(d)} x2={L} y2={Y(d)} stroke="var(--ls-ink-2)" strokeWidth="1.5" />
          <line x1={L} y1={Y(d)} x2={W - R} y2={Y(d)} stroke="var(--ls-depth-rule)" strokeDasharray="3 5" />
          <text x={L - 12} y={Y(d) + 4} fontSize="11.5" textAnchor="end" fontFamily="monospace" fill="var(--ls-chart-ink)">{d}m</text>
        </g>
      ))}
      <g clipPath="url(#section-plot)">
      {/* hatched estimate blocks — never solid, never a trace */}
      {oreBlocks.map((b: any, i: number) => {
        const depth = datumZ - b.cz;
        const bw = Math.max(10, ((board.estimate.blockSize) / (maxX - minX)) * (W - L - R));
        const bh = Math.max(8, (board.estimate.blockSize / (maxDepth - minDepth)) * (H - T - B));
        const x = Math.min(Math.max(X(b.cx) - bw / 2, L), W - R - bw);
        const y = Math.min(Math.max(Y(depth) - bh / 2, T), H - B - bh);
        return <rect key={i} x={x} y={y} width={bw} height={bh}
          fill="url(#estimate-hatch)" fillOpacity={0.5} stroke="var(--ls-rust)" strokeOpacity={0.55} strokeDasharray="4 3" />;
      })}
      {board.estimate && (
        <text x={W - R - 6} y={H - B - 8} fontSize="12.5" fontWeight="800" textAnchor="end" fill="var(--ls-rust)">
          Estimate — hatched, not drilled
        </text>
      )}
      {/* drill traces: bands only for saved intervals */}
      {board.holes.map((h: any) => {
        const selected = board.selectedHole?.id === h.id;
        const [cx, cy] = pt(h, 0);
        const [tx, ty] = pt(h, h.totalDepth || h.loggedDepth);
        return (
          <g key={h.id}>
            <line x1={cx} y1={cy} x2={tx} y2={ty} stroke="var(--ls-steel)" strokeWidth={selected ? 2 : 1.2} strokeDasharray="2 5" />
            {h.intervals.map((iv: any) => {
              const [x1, y1] = pt(h, iv.from); const [x2, y2] = pt(h, iv.to);
              return <line key={iv.id} x1={x1} y1={y1} x2={x2} y2={y2}
                stroke={gradeColor(iv.assayGrade)} strokeWidth={selected ? 9 : 6} strokeLinecap="round" opacity={0.92} />;
            })}
            <circle cx={cx} cy={cy} r={selected ? 6 : 4} fill={selected ? MALACHITE : 'var(--ls-ink-2)'} />
            <text x={cx + 8} y={cy - 8} fontSize="12.5" fontWeight={selected ? '900' : '700'}
              fill={selected ? MALACHITE : 'var(--ls-chart-ink)'} stroke="var(--ls-chart-bg)" strokeWidth="3.5" paintOrder="stroke"
              style={{ cursor: 'pointer' }}
              onClick={() => onSelectHole(h.id)}>
              {h.name}{selected ? ' ● selected' : ''}
            </text>
          </g>
        );
      })}
      </g>
      {board.holes.length === 0 && (
        <text x={W / 2} y={H / 2} fontSize="15" fontWeight="700" textAnchor="middle" fill="var(--ls-chart-ink)">
          No drill traces yet — log a saved interval in Drilling and the trace extends by that interval.
        </text>
      )}
    </svg>
  );
}

export function LongSection() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('Sections');
  const [busy, setBusy] = useState(false);
  const [confirmKey, setConfirmKey] = useState('');
  const [renewSent, setRenewSent] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [siteForm, setSiteForm] = useState({ name: '', kind: 'surface', commodity: '', productionTonnes: '0' });
  const [holeForm, setHoleForm] = useState({ name: '', collarX: '0', collarZ: '100', azimuth: '90', dip: '-60', totalDepth: '100' });
  const [ivForm, setIvForm] = useState({ from: '0', to: '10', lithology: 'oxide', assayGrade: '1.2', recovery: '95' });
  const [schedForm, setSchedForm] = useState({ name: '', targetTonnage: '10000', truckCount: '4', truckCapacityTonnes: '50', haulCycleMinutes: '20', days: '30' });
  const [equipForm, setEquipForm] = useState({ name: '', kind: 'haul_truck', engineHours: '0', nextServiceHours: '500' });
  const [incForm, setIncForm] = useState({ severity: 'near_miss', description: '', date: '' });
  const [compForm, setCompForm] = useState({ category: 'water_discharge_permit', status: 'compliant', permitNumber: '', expiryDate: '' });
  const [reclForm, setReclForm] = useState({ phase: 'not_started', acresDisturbed: '0', acresReclaimed: '0', bondStatus: 'not_posted' });
  const [calDate, setCalDate] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const reclSeededFor = useRef<string | null>(null);
  const savedRecl = board?.selectedSite?.reclamation || null;
  const reclSeed = {
    phase: savedRecl?.phase || 'not_started',
    acresDisturbed: String(savedRecl?.acresDisturbed ?? 0),
    acresReclaimed: String(savedRecl?.acresReclaimed ?? 0),
    bondStatus: savedRecl?.bondStatus || 'not_posted',
  };
  // Seed the reclamation form from the selected site whenever the
  // selection changes, so a phase-only edit can never wipe saved
  // acres/bond with form defaults.
  useEffect(() => {
    const siteId = board?.selectedSite?.id || null;
    if (reclSeededFor.current === siteId) return;
    reclSeededFor.current = siteId;
    setReclForm(reclSeed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board?.selectedSite?.id]);
  const dirty = Boolean(
    siteForm.name || siteForm.commodity || siteForm.kind !== 'surface' || siteForm.productionTonnes !== '0'
    || holeForm.name || holeForm.collarX !== '0' || holeForm.collarZ !== '100'
    || holeForm.azimuth !== '90' || holeForm.dip !== '-60' || holeForm.totalDepth !== '100'
    || ivForm.from !== '0' || ivForm.to !== '10' || ivForm.lithology !== 'oxide'
    || ivForm.assayGrade !== '1.2' || ivForm.recovery !== '95'
    || schedForm.name || schedForm.targetTonnage !== '10000' || schedForm.truckCount !== '4'
    || schedForm.truckCapacityTonnes !== '50' || schedForm.haulCycleMinutes !== '20' || schedForm.days !== '30'
    || equipForm.name || equipForm.kind !== 'haul_truck' || equipForm.engineHours !== '0'
    || equipForm.nextServiceHours !== '500'
    || incForm.severity !== 'near_miss' || incForm.description || incForm.date
    || compForm.category !== 'water_discharge_permit' || compForm.status !== 'compliant'
    || compForm.permitNumber || compForm.expiryDate
    || reclForm.phase !== reclSeed.phase || reclForm.acresDisturbed !== reclSeed.acresDisturbed
    || reclForm.acresReclaimed !== reclSeed.acresReclaimed || reclForm.bondStatus !== reclSeed.bondStatus
    || calDate);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const load = useCallback(async (siteId?: string, holeId?: string) => {
    try {
      const b = await run('section-board', { ...(siteId ? { siteId } : {}), ...(holeId ? { holeId } : {}) });
      setBoard(b); return b;
    } catch (e: any) { setLoadError(String(e.message || e)); return null; }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const site = board?.selectedSite || null;
  const hole = board?.selectedHole || null;

  const act = async (fn: () => Promise<any>, note?: string) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note); else if (note) setNotice(note);
      if (r?.board) setBoard(r.board);
      else await load(site?.id, hole?.id);
      return r;
    } catch (e: any) { setError(String(e.message || e)); return null; }
    finally { setBusy(false); }
  };

  if (!board) return <p role={loadError ? 'alert' : 'status'} className="p-4 text-sm">{loadError || 'Drafting the long section…'}</p>;

  const panel = 'rounded-2xl border border-[color:color-mix(in_srgb,var(--ls-line)_30%,transparent)] bg-[color:var(--ls-card)] p-4 shadow-[var(--ls-shadow)]';
  const input = 'w-full min-h-11 rounded-xl border border-[color:color-mix(in_srgb,var(--ls-line)_40%,transparent)] bg-[color:var(--ls-field)] px-3 py-2 text-sm text-[color:var(--ls-ink)] placeholder:text-[color:color-mix(in_srgb,var(--ls-ink)_40%,transparent)]';
  const primary = 'min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-[color:var(--ls-on-malachite)] disabled:opacity-50';
  const ghost = 'min-h-11 rounded-full border-2 border-[color:color-mix(in_srgb,var(--ls-line)_45%,transparent)] bg-transparent px-4 py-2 text-sm font-extrabold text-[color:var(--ls-ink)] disabled:opacity-50';
  const hero = (
    <div className="overflow-hidden rounded-2xl border border-[color:color-mix(in_srgb,var(--ls-line)_35%,transparent)] bg-[color:var(--ls-on-ink)]">
      <SectionSvg board={board} onSelectHole={(id) => void load(site?.id, id)} />
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-[color:color-mix(in_srgb,var(--ls-line)_25%,transparent)] px-4 py-2.5 text-[12.5px] font-semibold">
        <span>━ saved interval, banded by recorded grade</span>
        <span>┄ unlogged tail to total depth</span>
        <span style={{ color: 'var(--ls-rust)' }}>▨ Estimate — hatched, not drilled</span>
        <span className="ml-auto">{board.ruler.unit} · ruler {board.ruler.minDepth ?? 0}–{board.ruler.maxDepth}m · traces projected by azimuth onto east–west plane</span>
      </div>
    </div>
  );

  /** Cross-app: a permit with an expiry becomes a Productivity to-do due
   *  that day, labelled from-mine so Productivity can show its origin. */
  const sendRenewal = async (r: any) => {
    setBusy(true); setError('');
    try {
      const label = `${String(r.category).replace(/_/g, ' ')}${r.permitNumber ? ` ${r.permitNumber}` : ''}`;
      const res: any = await lensRun({
        domain: 'productivity', action: 'task-add', inlineError: true,
        input: { content: `Renew ${label} permit${site ? ` for ${site.name}` : ''}`, dueDate: r.expiryDate, labels: ['from-mine'] },
      });
      const macro = res?.data?.result ?? res?.data;
      if (res?.data?.ok === false || macro?.ok === false) {
        setError('Could not add the renewal to-do — nothing was saved in Productivity. Try again in a moment.');
        return;
      }
      setRenewSent((m) => ({ ...m, [r.id]: true }));
    } catch {
      setError('Could not add the renewal to-do — nothing was saved in Productivity. Try again in a moment.');
    } finally { setBusy(false); }
  };

  return (
    <section aria-label="Mine The Long Section" className="ls-root rounded-[24px] bg-[color:var(--ls-bg)] p-3 text-[color:var(--ls-ink)] sm:p-5"
      style={{ backgroundImage: 'repeating-linear-gradient(0deg, var(--ls-grid) 0 1px, transparent 1px 22px), repeating-linear-gradient(90deg, var(--ls-grid) 0 1px, transparent 1px 22px)' }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Long section rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-[14.5px] font-extrabold transition-colors ${tab === t ? 'text-[color:var(--ls-on-ink)]' : 'text-[color:var(--ls-ink)] opacity-75 hover:opacity-100'}`}>
              {/* An ink core tray slides under the chosen room. */}
              {tab === t && (
                <motion.span layoutId="ls-room-pill" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--ls-ink)]"
                  transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
              )}
              <span className="relative">{t}</span>
            </button>
          ))}
        </nav>
        <span className="ml-auto text-[13px] font-bold opacity-80">
          {board.totalSites} site{board.totalSites === 1 ? '' : 's'} · {board.totalHoles} drill hole{board.totalHoles === 1 ? '' : 's'}
          {site ? ` · open: ${site.name}` : ''}{hole ? ` · ${hole.name} selected` : ''}
        </span>
      </div>
      {board.legacyIssues?.length > 0 && (
        <p role="status" className="mt-3 rounded-xl border border-[color:color-mix(in_srgb,var(--ls-line)_30%,transparent)] bg-[color:var(--ls-card)] px-4 py-2.5 text-sm font-semibold">
          Some older records could not be read and are not shown: {board.legacyIssues.join('; ')}. They are preserved, not deleted.
        </p>
      )}
      {notice && !error && <p role="status" className="mt-3 rounded-xl border border-[color:color-mix(in_srgb,var(--ls-line)_30%,transparent)] bg-[color:var(--ls-card)] px-4 py-2.5 text-sm font-semibold">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl border-2 border-[color:color-mix(in_srgb,var(--ls-line)_50%,transparent)] bg-[color:var(--ls-card)] px-4 py-2.5 text-sm font-semibold">{error}</p>}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {tab === 'Sites' && (
        <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className={panel}>
            <h2 className="text-[21px] font-black">Sites</h2>
            <p className="text-[13px] opacity-70">{board.totalSites} recorded · {board.unassignedHoles} unassigned drill holes. Production tonnes are operator-recorded on the site record, not weighed here.</p>
            {board.totalSites === 0 && <p className="mt-3 text-sm opacity-75">No sites yet. Record one on the right — no site is invented for the section.</p>}
            <ul className="mt-3 space-y-2">
              {board.sites.map((x: any) => (
                <li key={x.id} className="rounded-xl border border-[color:color-mix(in_srgb,var(--ls-line)_25%,transparent)] bg-[color:var(--ls-row)] px-3 py-2.5">
                  <p className="flex flex-wrap items-center gap-2">
                    <strong className="text-[15.5px]">{x.name}</strong>
                    <span className="rounded-full bg-[color:var(--ls-chip)] px-2.5 py-0.5 text-[11.5px] font-extrabold capitalize">{x.kind} · {x.commodity} · {x.status}</span>
                    <span className="text-[12.5px] opacity-70">{x.holeCount} holes · {x.incidentCount} incidents · {x.productionTonnes} t recorded</span>
                    <span className="ml-auto flex gap-1.5">
                      <button type="button" disabled={busy} className={ghost}
                        style={site?.id === x.id ? { backgroundColor: 'var(--ls-ink)', color: 'var(--ls-on-ink)' } : undefined}
                        onClick={async () => { await load(x.id); setTab('Sections'); }}>
                        {site?.id === x.id ? 'Open section' : 'Open'}
                      </button>
                      {confirmKey === `site:${x.id}` ? (
                        <span role="alertdialog" aria-label={`Delete site ${x.name}?`} className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
                          Delete “{x.name}”? Its drill holes stay, unassigned.
                          <button type="button" disabled={busy} className={ghost}
                            onClick={() => { setConfirmKey(''); void act(() => run('site-delete', { id: x.id }), `Site “${x.name}” deleted.`); }}>
                            Delete site
                          </button>
                          <button type="button" className="min-h-11 px-2 text-[12.5px] font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                        </span>
                      ) : (
                        <button type="button" disabled={busy} className={ghost} onClick={() => setConfirmKey(`site:${x.id}`)}>
                          Delete
                        </button>
                      )}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
            <div className="mt-5 border-t border-[color:color-mix(in_srgb,var(--ls-line)_20%,transparent)] pt-4">
              <h3 className="text-[16px] font-black">Export / import the section</h3>
              <p className="text-[12.5px] opacity-70">Sites, drill traces from saved intervals, schedules, equipment. Estimates recompute hatched — they never travel as drilled.</p>
              <p className="mt-2 flex gap-2">
                <button type="button" disabled={busy} className={ghost}
                  onClick={async () => {
                    const r = await act(() => run('section-export', {}));
                    if (r) {
                      const blob = new Blob([r.content], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
                      URL.revokeObjectURL(url);
                    }
                  }}>
                  Export section JSON
                </button>
                <button type="button" disabled={busy} className={ghost} onClick={() => fileRef.current?.click()}>Import section JSON</button>
                <input ref={fileRef} type="file" accept="application/json" aria-label="Import section JSON file" className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]; if (!file) return;
                    await act(async () => run('section-import', { content: await file.text() }));
                    e.target.value = '';
                  }} />
              </p>
            </div>
          </div>
          <form className={panel} onSubmit={async (e) => {
            e.preventDefault();
            const r = await act(async () => {
              const res = await run('site-add', { name: siteForm.name, kind: siteForm.kind, commodity: siteForm.commodity, productionTonnes: Number(siteForm.productionTonnes) || 0 });
              return { ...res, note: res.deduped ? res.note : `Site “${res.site.name}” recorded. Drill holes logged against it draw its long section.` };
            });
            if (r?.site) { await load(r.site.id); setSiteForm({ name: '', kind: 'surface', commodity: '', productionTonnes: '0' }); }
          }}>
            <h3 className="text-[18px] font-black">Record a site</h3>
            <div className="mt-3 space-y-2">
              <input aria-label="Site name" required className={input} value={siteForm.name} onChange={(e) => setSiteForm({ ...siteForm, name: e.target.value })} placeholder="Site name" />
              <select aria-label="Site kind" className={input} value={siteForm.kind} onChange={(e) => setSiteForm({ ...siteForm, kind: e.target.value })}>
                {['surface', 'underground', 'placer', 'quarry', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <input aria-label="Commodity" className={input} value={siteForm.commodity} onChange={(e) => setSiteForm({ ...siteForm, commodity: e.target.value })} placeholder="Commodity, e.g. copper" />
              <label className="block text-sm font-extrabold">Recorded production (tonnes)
                <input aria-label="Production tonnes" type="number" min="0" className={`${input} mt-1`} value={siteForm.productionTonnes} onChange={(e) => setSiteForm({ ...siteForm, productionTonnes: e.target.value })} />
              </label>
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: MALACHITE }}>Record site</button>
            </div>
          </form>
        </div>
      )}

      {tab === 'Sections' && (
        <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          {hero}
          <div className={panel}>
            <h3 className="text-[18px] font-black">{hole ? hole.name : 'No drill hole selected'}</h3>
            {hole ? (
              <>
                <p className="text-[13px] opacity-75">
                  Collar X {hole.collarX}m · RL {hole.collarZ}m · azimuth {hole.azimuth}° · dip {hole.dip}° · total depth {hole.totalDepth}m
                </p>
                <p className="mt-2 font-mono text-[14px] font-bold">
                  Logged to {hole.loggedDepth}m · {hole.intervalCount} intervals
                  {hole.weightedGrade != null ? ` · ${hole.weightedGrade}% weighted grade` : ''}
                </p>
                <p className="text-[12px] opacity-65">{hole.gradeBasis}. Grade unit as recorded on intervals.</p>
                {hole.warnings.map((w: string) => <p key={w} className="mt-1 text-[12.5px] font-bold" style={{ color: 'var(--ls-rust)' }}>⚠ {w}</p>)}
                <ul className="mt-3 space-y-1.5">
                  {hole.intervals.map((iv: any) => (
                    <li key={iv.id} className="flex items-center gap-2 rounded-lg bg-[color:var(--ls-row)] px-2.5 py-1.5 font-mono text-[12.5px]">
                      <span className="h-3.5 w-3.5 shrink-0 rounded-sm" style={{ backgroundColor: gradeColor(iv.assayGrade) }} />
                      {iv.from}–{iv.to}m · {iv.lithology.replace(/_/g, ' ')} · {iv.assayGrade}% · recovery {iv.recovery}%
                    </li>
                  ))}
                </ul>
                {hole.intervals.length === 0 && <p className="mt-2 text-sm opacity-75">No saved intervals — the dashed line is planned depth only, nothing drilled is drawn.</p>}
              </>
            ) : <p className="mt-2 text-sm opacity-75">Record a site, then add a drill hole in Drilling.</p>}
            <div className="mt-4 border-t border-[color:color-mix(in_srgb,var(--ls-line)_20%,transparent)] pt-3">
              <p className="text-sm font-extrabold" style={{ color: 'var(--ls-rust)' }}>Estimate — hatched, not drilled</p>
              {board.estimate ? (
                <p className="mt-1 text-[13px] opacity-80">
                  {board.estimate.method}. {board.estimate.oreBlocks} of {board.estimate.totalBlocks} blocks at/above {board.estimate.cutoffGrade}% cutoff,
                  average ore-block grade {board.estimate.avgOreGrade}%, from {board.estimate.composites} saved interval composites, {board.estimate.blockSize}m blocks.
                  Hatched blocks are interpolation between traces — never a drilled interval.
                </p>
              ) : <p className="mt-1 text-[13px] opacity-75">No estimate yet — it appears hatched only after positive-grade intervals are saved.</p>}
            </div>
            {board.holes.length > 1 && (
              <p className="mt-4 flex flex-wrap gap-1.5">
                {board.holes.map((h: any) => (
                  <button key={h.id} type="button" disabled={busy} className={ghost}
                    style={hole?.id === h.id ? { backgroundColor: 'var(--ls-ink)', color: 'var(--ls-on-ink)' } : undefined}
                    onClick={() => void load(site?.id, h.id)}>
                    {h.name}
                  </button>
                ))}
              </p>
            )}
          </div>
        </div>
      )}

      {tab === 'Drilling' && (
        <div className="mt-4 space-y-4">
          {hero}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              if (!site) { setError('Record a site first.'); return; }
              const r = await act(async () => {
                const res = await run('drillhole-add', {
                  name: holeForm.name, siteId: site.id,
                  collarX: Number(holeForm.collarX) || 0, collarY: 0, collarZ: Number(holeForm.collarZ) || 0,
                  azimuth: Number(holeForm.azimuth) || 0, dip: Number(holeForm.dip),
                  totalDepth: Number(holeForm.totalDepth) || 0,
                });
                return { ...res, note: res.deduped ? res.note : `Drill hole “${res.hole.name}” collared at ${site.name}. Its trace extends only when you save an interval.` };
              });
              if (r?.hole) { await load(site.id, r.hole.id); setHoleForm({ ...holeForm, name: '' }); }
            }}>
              <h3 className="text-[18px] font-black">Collar a drill hole{site ? ` — ${site.name}` : ''}</h3>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <input aria-label="Drill hole name" required className={`${input} col-span-2`} value={holeForm.name} onChange={(e) => setHoleForm({ ...holeForm, name: e.target.value })} placeholder="Hole name, e.g. DH-01" />
                <label className="text-[13px] font-extrabold">Collar X (m)<input aria-label="Collar X" type="number" className={`${input} mt-1`} value={holeForm.collarX} onChange={(e) => setHoleForm({ ...holeForm, collarX: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Collar RL (m)<input aria-label="Collar RL" type="number" className={`${input} mt-1`} value={holeForm.collarZ} onChange={(e) => setHoleForm({ ...holeForm, collarZ: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Azimuth (°)<input aria-label="Azimuth" type="number" className={`${input} mt-1`} value={holeForm.azimuth} onChange={(e) => setHoleForm({ ...holeForm, azimuth: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Dip (°)<input aria-label="Dip" type="number" className={`${input} mt-1`} value={holeForm.dip} onChange={(e) => setHoleForm({ ...holeForm, dip: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold col-span-2">Total depth (m)<input aria-label="Total depth" type="number" min="0" className={`${input} mt-1`} value={holeForm.totalDepth} onChange={(e) => setHoleForm({ ...holeForm, totalDepth: e.target.value })} /></label>
              </div>
              <button type="submit" disabled={busy || !site} className={`${ghost} mt-3`}>Collar hole</button>
            </form>
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              if (!hole) { setError('Collar a drill hole first.'); return; }
              const r = await act(async () => {
                const res = await run('drillhole-log-interval', {
                  holeId: hole.id, from: Number(ivForm.from), to: Number(ivForm.to),
                  lithology: ivForm.lithology, assayGrade: Number(ivForm.assayGrade), recovery: Number(ivForm.recovery),
                });
                return { ...res, note: res.deduped ? res.note : `Interval ${res.interval.from}–${res.interval.to}m saved on ${hole.name} — trace extended by exactly that interval, banded ${res.interval.assayGrade}%.` };
              });
              if (r) setIvForm({ ...ivForm, from: ivForm.to, to: String(Number(ivForm.to) + 10) });
            }}>
              <h3 className="text-[18px] font-black">Log interval{hole ? ` — ${hole.name}` : ''}</h3>
              <p className="text-[12.5px] opacity-70">The trace extends by this interval only when saved. Gaps and overlaps are named on the hole, never smoothed over.</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="text-[13px] font-extrabold">From (m)<input aria-label="Interval from" type="number" min="0" step="any" required className={`${input} mt-1`} value={ivForm.from} onChange={(e) => setIvForm({ ...ivForm, from: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">To (m)<input aria-label="Interval to" type="number" min="0" step="any" required className={`${input} mt-1`} value={ivForm.to} onChange={(e) => setIvForm({ ...ivForm, to: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Lithology
                  <select aria-label="Lithology" className={`${input} mt-1`} value={ivForm.lithology} onChange={(e) => setIvForm({ ...ivForm, lithology: e.target.value })}>
                    {['overburden', 'oxide', 'transition', 'fresh_ore', 'waste', 'fault', 'vein', 'host_rock'].map((l) => <option key={l} value={l}>{l.replace(/_/g, ' ')}</option>)}
                  </select>
                </label>
                <label className="text-[13px] font-extrabold">Assay grade (%)<input aria-label="Assay grade" type="number" min="0" step="any" required className={`${input} mt-1`} value={ivForm.assayGrade} onChange={(e) => setIvForm({ ...ivForm, assayGrade: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Recovery (%)<input aria-label="Recovery" type="number" min="0" max="100" step="any" className={`${input} mt-1`} value={ivForm.recovery} onChange={(e) => setIvForm({ ...ivForm, recovery: e.target.value })} /></label>
              </div>
              <button type="submit" disabled={busy || !hole} className={`${primary} mt-3`} style={{ backgroundColor: MALACHITE }}>Save interval</button>
              {hole && hole.intervals.length > 0 && (
                <ul className="mt-3 space-y-1">
                  {hole.intervals.map((iv: any) => (
                    <li key={iv.id} className="flex items-center gap-2 font-mono text-[12.5px]">
                      <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: gradeColor(iv.assayGrade) }} />
                      {iv.from}–{iv.to}m {iv.lithology.replace(/_/g, ' ')} {iv.assayGrade}%
                      {confirmKey === `iv:${iv.id}` ? (
                        <span role="alertdialog" aria-label={`Remove interval ${iv.from}–${iv.to}m?`} className="ml-auto flex items-center gap-1 font-sans text-[12.5px] font-semibold">
                          Remove {iv.from}–{iv.to}m?
                          <button type="button" disabled={busy} className="min-h-11 px-2 font-extrabold underline"
                            onClick={() => { setConfirmKey(''); void act(() => run('drillhole-delete-interval', { holeId: hole.id, intervalId: iv.id }), `Interval ${iv.from}–${iv.to}m removed — trace shortened to saved intervals only.`); }}>
                            Remove
                          </button>
                          <button type="button" className="min-h-11 px-2 font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                        </span>
                      ) : (
                        <button type="button" disabled={busy} className="ml-auto min-h-11 px-2 font-sans text-[12.5px] font-extrabold underline"
                          onClick={() => setConfirmKey(`iv:${iv.id}`)}>
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </form>
          </div>
        </div>
      )}

      {tab === 'Production' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Production{site ? ` — ${site.name}` : ''}</h3>
            <p className="mt-1 font-mono text-[15px] font-bold">{board.production.recordedTonnes} t recorded</p>
            <p className="text-[12.5px] opacity-70">{board.production.recordedBasis}.</p>
            <h4 className="mt-4 text-[15px] font-extrabold">Schedules ({board.production.schedules.length})</h4>
            {board.production.schedules.length === 0 && <p className="text-sm opacity-75">No production schedule saved yet. Capacity below is arithmetic on your entered trucks/cycle/efficiency — a plan, not moved tonnes.</p>}
            {board.production.schedules.map((sc: any) => (
              <p key={sc.id} className="mt-2 rounded-xl bg-[color:var(--ls-row)] px-3 py-2 text-[13.5px]">
                <strong>{sc.name}</strong> · target {sc.targetTonnage}t · capacity {sc.dailyCapacity}t/day · plan {sc.dailyTarget}t/day ·
                {' '}{sc.daysToTarget} days to target · {sc.feasible ? 'feasible in window' : 'not feasible in window'}
              </p>
            ))}
            <h4 className="mt-4 text-[15px] font-extrabold">Equipment ({board.production.equipment.length} · {board.production.equipmentOperating} operating · {board.production.serviceDueCount} service due)</h4>
            {board.production.equipment.map((u: any) => (
              <p key={u.id} className="mt-2 rounded-xl bg-[color:var(--ls-row)] px-3 py-2 text-[13.5px]">
                <strong>{u.name}</strong> · {u.kind.replace(/_/g, ' ')} · {u.status} · {u.engineHours}h · utilization {u.utilization}%
                {u.serviceDue ? ' · ⚠ service due' : ` · ${u.hoursToService}h to service`}
              </p>
            ))}
            {((board.production.unassignedSchedules?.length || 0) > 0
              || (board.production.unassignedEquipment?.length || 0) > 0) && (
              <div className="mt-4 rounded-xl border border-dashed border-[color:color-mix(in_srgb,var(--ls-line)_45%,transparent)] px-3 py-2.5">
                <h4 className="text-[15px] font-extrabold">Unassigned — not attributed to {site ? site.name : 'any site'}</h4>
                <p className="text-[12.5px] opacity-70">These records have no site (for example after a site delete). They are not counted in the production above.</p>
                {(board.production.unassignedSchedules || []).map((sc: any) => (
                  <p key={sc.id} className="mt-2 rounded-xl bg-[color:var(--ls-row)] px-3 py-2 text-[13.5px]">
                    <strong>{sc.name}</strong> · unassigned schedule · target {sc.targetTonnage}t · capacity {sc.dailyCapacity}t/day
                  </p>
                ))}
                {(board.production.unassignedEquipment || []).map((u: any) => (
                  <p key={u.id} className="mt-2 rounded-xl bg-[color:var(--ls-row)] px-3 py-2 text-[13.5px]">
                    <strong>{u.name}</strong> · unassigned equipment · {u.kind.replace(/_/g, ' ')} · {u.status} · {u.engineHours}h
                  </p>
                ))}
              </div>
            )}
            <div className="mt-5 flex flex-wrap items-end gap-2 border-t border-[color:color-mix(in_srgb,var(--ls-line)_20%,transparent)] pt-4">
              <label className="text-sm font-extrabold">Calendar shift plan
                <input aria-label="Shift plan date" type="date" className={`${input} mt-1`} value={calDate} onChange={(e) => setCalDate(e.target.value)} />
              </label>
              <button type="button" disabled={busy || !site || !calDate} className={ghost}
                onClick={() => void act(() => run('section-calendar', { siteId: site.id, date: calDate }))}>
                Add Calendar shift plan
              </button>
            </div>
          </div>
          <div className="space-y-4">
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              if (!site) { setError('Record a site first.'); return; }
              const r = await act(async () => {
                const res = await run('production-schedule', {
                  name: schedForm.name || `Shift plan — ${site.name}`, siteId: site.id,
                  targetTonnage: Number(schedForm.targetTonnage), truckCount: Number(schedForm.truckCount),
                  truckCapacityTonnes: Number(schedForm.truckCapacityTonnes), haulCycleMinutes: Number(schedForm.haulCycleMinutes),
                  shiftHours: 12, shiftsPerDay: 2, efficiency: 0.8, days: Number(schedForm.days), save: true,
                });
                return { ...res, note: res.deduped ? res.note : `Schedule saved: ${res.schedule.dailyCapacity}t/day capacity from your entered fleet, ${res.schedule.daysToTarget} days to ${res.schedule.targetTonnage}t — plan arithmetic, not moved tonnes.` };
              });
              if (r) setSchedForm({ ...schedForm, name: '' });
            }}>
              <h3 className="text-[17px] font-black">Plan production</h3>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <input aria-label="Schedule name" className={`${input} col-span-2`} value={schedForm.name} onChange={(e) => setSchedForm({ ...schedForm, name: e.target.value })} placeholder="Schedule name" />
                <label className="text-[13px] font-extrabold">Target (t)<input aria-label="Target tonnes" type="number" min="0" className={`${input} mt-1`} value={schedForm.targetTonnage} onChange={(e) => setSchedForm({ ...schedForm, targetTonnage: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Trucks<input aria-label="Truck count" type="number" min="1" className={`${input} mt-1`} value={schedForm.truckCount} onChange={(e) => setSchedForm({ ...schedForm, truckCount: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Truck capacity (t)<input aria-label="Truck capacity" type="number" min="1" className={`${input} mt-1`} value={schedForm.truckCapacityTonnes} onChange={(e) => setSchedForm({ ...schedForm, truckCapacityTonnes: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Cycle (min)<input aria-label="Haul cycle minutes" type="number" min="1" className={`${input} mt-1`} value={schedForm.haulCycleMinutes} onChange={(e) => setSchedForm({ ...schedForm, haulCycleMinutes: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Window (days)<input aria-label="Schedule days" type="number" min="1" className={`${input} mt-1`} value={schedForm.days} onChange={(e) => setSchedForm({ ...schedForm, days: e.target.value })} /></label>
              </div>
              <p className="mt-2 text-[12px] opacity-65">Assumes 12h shifts × 2/day × 80% efficiency — stated here, change inputs to test the plan.</p>
              <button type="submit" disabled={busy || !site} className={`${primary} mt-3`} style={{ backgroundColor: MALACHITE }}>Save schedule</button>
            </form>
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              if (!site) { setError('Record a site first.'); return; }
              const r = await act(async () => {
                const res = await run('equipment-add', {
                  name: equipForm.name, kind: equipForm.kind, siteId: site.id, status: 'operating',
                  engineHours: Number(equipForm.engineHours) || 0, scheduledHours: 800,
                  nextServiceHours: Number(equipForm.nextServiceHours) || 500,
                });
                return { ...res, note: res.deduped ? res.note : `Equipment “${res.unit.name}” recorded at ${site.name}.` };
              });
              if (r) setEquipForm({ ...equipForm, name: '' });
            }}>
              <h3 className="text-[17px] font-black">Record equipment</h3>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <input aria-label="Equipment name" required className={`${input} col-span-2`} value={equipForm.name} onChange={(e) => setEquipForm({ ...equipForm, name: e.target.value })} placeholder="Equipment name" />
                <select aria-label="Equipment kind" className={input} value={equipForm.kind} onChange={(e) => setEquipForm({ ...equipForm, kind: e.target.value })}>
                  {['haul_truck', 'excavator', 'loader', 'drill_rig', 'dozer', 'grader', 'water_cart', 'other'].map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
                </select>
                <label className="text-[13px] font-extrabold">Engine hours<input aria-label="Engine hours" type="number" min="0" className={`${input} mt-1`} value={equipForm.engineHours} onChange={(e) => setEquipForm({ ...equipForm, engineHours: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Next service (h)<input aria-label="Next service hours" type="number" min="0" className={`${input} mt-1`} value={equipForm.nextServiceHours} onChange={(e) => setEquipForm({ ...equipForm, nextServiceHours: e.target.value })} /></label>
              </div>
              <button type="submit" disabled={busy || !site} className={`${ghost} mt-3`}>Record equipment</button>
            </form>
          </div>
        </div>
      )}

      {tab === 'Safety/Permits' && (
        <div className="mt-4 space-y-4">
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Safety{site ? ` — ${site.name}` : ''}</h3>
              <p className="text-[13.5px]">{board.safety.incidentCount} incidents recorded · {board.safety.seriousCount} serious/fatal · {board.safety.violationCount} permit violations · {board.safety.overdueCount} permits overdue</p>
              <p className="text-[12.5px] opacity-70">Counts from your records only — no safety rating is computed without hours worked and a sourced benchmark.</p>
              {board.safety.incidents.map((i: any) => (
                <p key={i.id} className="mt-2 rounded-xl bg-[color:var(--ls-row)] px-3 py-2 text-[13.5px]">
                  <strong className="capitalize">{i.severity.replace(/_/g, ' ')}</strong> · {i.date} · {i.description}
                </p>
              ))}
              <form className="mt-4 border-t border-[color:color-mix(in_srgb,var(--ls-line)_20%,transparent)] pt-3" onSubmit={async (e) => {
                e.preventDefault();
                if (!site) { setError('Record a site first.'); return; }
                const r = await act(async () => {
                  const res = await run('incident-log', { siteId: site.id, severity: incForm.severity, description: incForm.description, date: incForm.date || undefined });
                  return { ...res, note: res.deduped ? res.note : `Incident recorded at ${site.name} (${res.incident.severity.replace(/_/g, ' ')}). Recording it here reports it to nobody — statutory reporting stays yours.` };
                });
                if (r) setIncForm({ severity: 'near_miss', description: '', date: '' });
              }}>
                <div className="grid grid-cols-2 gap-2">
                  <select aria-label="Incident severity" className={input} value={incForm.severity} onChange={(e) => setIncForm({ ...incForm, severity: e.target.value })}>
                    {['near_miss', 'minor', 'serious', 'fatal'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
                  </select>
                  <input aria-label="Incident date" type="date" className={input} value={incForm.date} onChange={(e) => setIncForm({ ...incForm, date: e.target.value })} />
                  <input aria-label="Incident description" required className={`${input} col-span-2`} value={incForm.description} onChange={(e) => setIncForm({ ...incForm, description: e.target.value })} placeholder="What happened" />
                </div>
                <button type="submit" disabled={busy || !site} className={`${primary} mt-3`} style={{ backgroundColor: MALACHITE }}>Record incident</button>
              </form>
              <div className="mt-5 border-t border-[color:color-mix(in_srgb,var(--ls-line)_20%,transparent)] pt-3">
                <h4 className="text-[15px] font-extrabold">Reclamation</h4>
                {site?.reclamation ? (
                  <p className="mt-1 text-[13.5px]">
                    {site.reclamation.phase.replace(/_/g, ' ')} · {site.reclamation.acresReclaimed} of {site.reclamation.acresDisturbed} acres reclaimed
                    {site.reclamationPercent != null ? ` (${site.reclamationPercent}%)` : ''} · bond {site.reclamation.bondStatus.replace(/_/g, ' ')}
                  </p>
                ) : <p className="mt-1 text-[13.5px] opacity-75">No reclamation record for this site yet.</p>}
                <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
                  e.preventDefault();
                  if (!site) return;
                  await act(async () => {
                    // Only changed fields travel; saved acres/bond are
                    // preserved server-side on a phase-only edit.
                    const patch: Record<string, unknown> = { siteId: site.id };
                    if (reclForm.phase !== reclSeed.phase) patch.phase = reclForm.phase;
                    if (reclForm.acresDisturbed !== reclSeed.acresDisturbed) patch.acresDisturbed = Number(reclForm.acresDisturbed) || 0;
                    if (reclForm.acresReclaimed !== reclSeed.acresReclaimed) patch.acresReclaimed = Number(reclForm.acresReclaimed) || 0;
                    if (reclForm.bondStatus !== reclSeed.bondStatus) patch.bondStatus = reclForm.bondStatus;
                    const res = await run('reclamation-update', patch);
                    return { ...res, note: `Reclamation updated: ${res.reclamation.acresReclaimed} of ${res.reclamation.acresDisturbed} acres (reclaimed never exceeds disturbed).` };
                  });
                }}>
                  <select aria-label="Reclamation phase" className={input} value={reclForm.phase} onChange={(e) => setReclForm({ ...reclForm, phase: e.target.value })}>
                    {['not_started', 'planning', 'in_progress', 'completed'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
                  </select>
                  <select aria-label="Bond status" className={input} value={reclForm.bondStatus} onChange={(e) => setReclForm({ ...reclForm, bondStatus: e.target.value })}>
                    {['not_posted', 'posted', 'released', 'forfeited'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
                  </select>
                  <label className="text-[13px] font-extrabold">Acres disturbed<input aria-label="Acres disturbed" type="number" min="0" step="any" className={`${input} mt-1`} value={reclForm.acresDisturbed} onChange={(e) => setReclForm({ ...reclForm, acresDisturbed: e.target.value })} /></label>
                  <label className="text-[13px] font-extrabold">Acres reclaimed<input aria-label="Acres reclaimed" type="number" min="0" step="any" className={`${input} mt-1`} value={reclForm.acresReclaimed} onChange={(e) => setReclForm({ ...reclForm, acresReclaimed: e.target.value })} /></label>
                  <button type="submit" disabled={busy || !site} className={`${ghost} col-span-2`}>Update reclamation</button>
                </form>
              </div>
            </div>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Permits & compliance</h3>
              <p className="text-[12.5px] opacity-70">Your permit records with expiry counted from today. A record here is not a permit — the issuing agency's document governs.</p>
              {board.safety.compliance.length === 0 && <p className="mt-2 text-sm opacity-75">No compliance records for this site yet.</p>}
              {board.safety.compliance.map((r: any) => (
                <p key={r.id} className="mt-2 rounded-xl bg-[color:var(--ls-row)] px-3 py-2 text-[13.5px]">
                  <strong>{r.category.replace(/_/g, ' ')}</strong> · {r.status.replace(/_/g, ' ')}
                  {r.permitNumber ? ` · ${r.permitNumber}` : ''}
                  {r.expiryDate ? ` · expires ${r.expiryDate}${r.isOverdue ? ` · ⚠ overdue ${Math.abs(r.daysUntilExpiry)}d` : ` · ${r.daysUntilExpiry}d left`}` : ' · no expiry recorded'}
                  {r.expiryDate && (renewSent[r.id] ? (
                    <Link href="/lenses/productivity" className="ml-2 text-[12.5px] font-extrabold underline" style={{ color: MALACHITE }}>
                      Renewal to-do in Productivity
                    </Link>
                  ) : (
                    <button type="button" disabled={busy} className="ml-2 min-h-11 px-1 text-[12.5px] font-extrabold underline"
                      aria-label={`Add a renewal to-do for ${String(r.category).replace(/_/g, ' ')} to Productivity, due ${r.expiryDate}`}
                      onClick={() => void sendRenewal(r)}>
                      Add renewal to-do
                    </button>
                  ))}
                </p>
              ))}
              <form className="mt-4 border-t border-[color:color-mix(in_srgb,var(--ls-line)_20%,transparent)] pt-3" onSubmit={async (e) => {
                e.preventDefault();
                if (!site) { setError('Record a site first.'); return; }
                const r = await act(async () => {
                  const res = await run('compliance-log', {
                    siteId: site.id, category: compForm.category, status: compForm.status,
                    permitNumber: compForm.permitNumber || undefined, expiryDate: compForm.expiryDate || undefined,
                  });
                  return { ...res, note: res.deduped ? res.note : `Compliance record saved (${res.record.category.replace(/_/g, ' ')}, ${res.record.status.replace(/_/g, ' ')}).` };
                });
                if (r) setCompForm({ ...compForm, permitNumber: '', expiryDate: '' });
              }}>
                <div className="grid grid-cols-2 gap-2">
                  <select aria-label="Compliance category" className={input} value={compForm.category} onChange={(e) => setCompForm({ ...compForm, category: e.target.value })}>
                    {['air_quality_permit', 'water_discharge_permit', 'tailings_management', 'land_disturbance_permit', 'blasting_permit', 'reclamation_bond', 'other'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
                  </select>
                  <select aria-label="Compliance status" className={input} value={compForm.status} onChange={(e) => setCompForm({ ...compForm, status: e.target.value })}>
                    {['compliant', 'violation', 'pending_review'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
                  </select>
                  <input aria-label="Permit number" className={input} value={compForm.permitNumber} onChange={(e) => setCompForm({ ...compForm, permitNumber: e.target.value })} placeholder="Permit number" />
                  <label className="text-[13px] font-extrabold">Expiry<input aria-label="Permit expiry" type="date" className={`${input} mt-1`} value={compForm.expiryDate} onChange={(e) => setCompForm({ ...compForm, expiryDate: e.target.value })} /></label>
                </div>
                <button type="submit" disabled={busy || !site} className={`${ghost} mt-3`}>Record compliance</button>
              </form>
            </div>
          </div>
          <div className="rounded-2xl border border-[color:color-mix(in_srgb,var(--ls-line)_30%,transparent)] bg-[color:var(--ls-card)] p-4">
            <h3 className="text-[17px] font-black">MSHA registry lookup (external source)</h3>
            <p className="mb-3 text-[12.5px] opacity-70">Real US Mine Safety and Health Administration open data by Mine ID — sourced externally, shown as returned, unavailable plainly if the registry cannot be reached.</p>
            <MshaLookup />
          </div>
        </div>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-[color:color-mix(in_srgb,var(--ls-line)_30%,transparent)] pt-3 text-[12.5px] font-semibold opacity-85">
        <span>Calendar shift plan in Production · Files via section export in Sites · ConKay/Marketplace/Local link-only, not counted</span>
        <span>{board.note}</span>
      </footer>
      <p className="mt-1 text-[12px] opacity-65">
        Not here, named: pit optimisation / pit design / grade-tonnage / reserve practice-estimate / GIS map /
        quick calculators (old workbenches unmounted, records preserved — reserve arithmetic is a practice
        estimate, never a JORC or NI 43-101 statement); blast design needs a qualified blaster, not a form;
        manifest label held for the Home pass.
      </p>
    </section>
  );
}
