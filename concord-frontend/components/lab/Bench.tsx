'use client';
/**
 * Lab — The Bench (approved look v2, Ramaj 2026-12-22; refinement
 * 2026-12-23: Analysis room, plate/construct/label surfaces, protocol
 * validate/revise/CSV import, bench membership, instrument-grade
 * density). Rooms Notebook · Protocols · Samples · Analysis · Benches ·
 * Safety. Flame-orange sole action colour, witness seal only after
 * server-confirmed signing by a different account, PubChem GHS only
 * with source + retrieved date, source chips on results.
 * Data integrity: no invented instruments/readings/streaming — counts,
 * charts and lineage derive from recorded records; empty rooms say so.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  NotebookPen, FlaskConical, TestTubes, LayoutGrid, ShieldAlert, ChartScatter,
  Check, Plus, Loader2, Lock, Stamp, TriangleAlert, Search, Copy, X,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { chip, chipAmber, chipStone, card, input, btn, primary, eyebrow, selectedRow, ScatterChart, type Act } from './bench-shared';
import AnalysisRoom from './AnalysisRoom';
import SamplesRoom, { type Item } from './SamplesRoom';
import {
  CommandBar, ExportButtons, WitnessPanel, SafetyInterlocks, Calculators, LineageGraph,
  exportCSV, type CmdItem, type SafetyRecord,
} from './bench-tools';

export type Room = 'notebook' | 'protocols' | 'samples' | 'analysis' | 'benches' | 'safety';
const ROOMS: { id: Room; label: string; icon: typeof NotebookPen }[] = [
  { id: 'notebook', label: 'Notebook', icon: NotebookPen },
  { id: 'protocols', label: 'Protocols', icon: FlaskConical },
  { id: 'samples', label: 'Samples', icon: TestTubes },
  { id: 'analysis', label: 'Analysis', icon: ChartScatter },
  { id: 'benches', label: 'Benches', icon: LayoutGrid },
  { id: 'safety', label: 'Safety', icon: ShieldAlert },
];

interface Entry { id: string; title: string; body: string; status: string; project?: string; tags?: string[]; revisions?: unknown[]; author?: string; signedBy?: string | null; witnessedBy?: string | null; signedAt?: string | null; witnessedAt?: string | null; witnessRequestedAt?: string | null; witnessRequestedBy?: string | null; witnessRequestedNote?: string | null; contentHash?: string; warnings?: string[]; sourceLink?: { product: string; id: string; version: number } | null; createdAt?: string; updatedAt?: string }
interface Step { order: number; text: string; durationMinutes?: number; critical?: boolean; done?: boolean; skipped?: boolean; skipReason?: string; reading?: string; at?: string }
interface Protocol { id: string; name: string; category: string; description?: string; version: number; steps: Step[]; stepCount?: number; totalMinutes?: number; history?: unknown[]; warnings?: string[]; sourceLink?: { product: string; id: string; version: number } | null }
interface Run { id: string; kind?: string; name: string; protocolId?: string; protocolName?: string; protocolVersion?: number; steps: Step[]; currentStep: number; status?: string; sourceLink?: { product: string; id: string; version: number } | null; warnings?: string[]; instrument?: string; headers?: string[]; records?: Record<string, unknown>[]; recordCount?: number; numericColumns?: string[]; summary?: Record<string, { n: number; min: number; max: number; mean: number }>; importedAt?: string; safetyChecks?: SafetyRecord | null }
interface Safety { found: boolean; compound: string; cid?: number; pictograms: string[]; signalWord: string | null; hazardStatements: string[]; source: string; retrievedAt: string; url?: string; note?: string }
interface Org { orgId: string; name: string; tier: string; memberCount?: number; description?: string }

export default function Bench() {
  const [room, setRoom] = useState<Room>('protocols');
  const [sampleSub, setSampleSub] = useState<'stock' | 'plates' | 'constructs' | 'labels'>('stock');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [protocols, setProtocols] = useState<Protocol[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [selEntry, setSelEntry] = useState('');
  const [selProto, setSelProto] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const [safety, setSafety] = useState<Safety | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [entryForm, setEntryForm] = useState({ title: '', body: '' });
  const [editForm, setEditForm] = useState<{ title: string; body: string } | null>(null);
  const [protoForm, setProtoForm] = useState({ name: '', steps: '' });
  const [reviseForm, setReviseForm] = useState<string | null>(null);
  const [validation, setValidation] = useState<any>(null);
  const [importForm, setImportForm] = useState({ name: '', instrument: '', csv: '' });
  const [selImport, setSelImport] = useState('');
  const [orgName, setOrgName] = useState(''); const [joinId, setJoinId] = useState('');
  const [members, setMembers] = useState<Record<string, any>>({});
  const [roleForm, setRoleForm] = useState({ userId: '', tier: 'tech' });
  const [compound, setCompound] = useState('');
  const [reading, setReading] = useState('');
  const [skipReason, setSkipReason] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [protoQuery, setProtoQuery] = useState('');
  const [entryQuery, setEntryQuery] = useState('');

  const load = useCallback(async () => {
    const [nb, pr, rn, inv, og] = await Promise.all([
      lensRun('lab', 'notebook-list', {}), lensRun('lab', 'protocol-list', {}),
      lensRun('lab', 'run-list', {}), lensRun('lab', 'inventory-list', {}),
      lensRun('lab', 'org-list-mine', {}),
    ]);
    setEntries(nb.data?.result?.entries || []);
    setProtocols(pr.data?.result?.protocols || []);
    const allRuns = (rn.data?.result?.runs || []) as Run[];
    setRuns(allRuns);
    setItems(inv.data?.result?.items || []);
    setOrgs(og.data?.result?.labs || og.data?.result?.orgs || []);
    setRun(prev => prev ? (allRuns.find(r => r.id === prev.id) || prev) : (allRuns.find(r => r.kind === 'protocol' && r.status !== 'completed') || null));
  }, []);
  useEffect(() => {
    const r = new URLSearchParams(window.location.search).get('room') as Room | null;
    if (r && ROOMS.some(x => x.id === r)) setRoom(r);
    load().catch(() => setError('Unable to reach the local Concord API.'));
  }, [load]);
  const go = (r: Room) => { setRoom(r); const u = new URL(window.location.href); u.searchParams.set('room', r); window.history.replaceState(null, '', u); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        // Capture phase + stop: the shell's global lens palette also binds
        // ⌘K — inside the Bench, ⌘K searches bench records instead.
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        setCmdOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const act: Act = async (action, params, okMsg) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await lensRun('lab', action, params);
      if (!r.data?.ok) { setError(r.data?.error || 'Action refused.'); return null; }
      if (okMsg) setNotice(okMsg);
      await load();
      return r.data.result;
    } catch { setError('Unable to reach the local Concord API.'); return null; }
    finally { setBusy(false); }
  };

  const entry = entries.find(e => e.id === selEntry) || entries[0] || null;
  const proto = protocols.find(p => p.id === selProto) || protocols[0] || null;
  const step = run && run.status !== 'completed' ? run.steps[(run.currentStep || 1) - 1] : null;
  const doneCount = run ? run.steps.filter(s => s.done || s.skipped).length : 0;
  const protocolRuns = runs.filter(r => r.kind === 'protocol');
  const importedRuns = runs.filter(r => r.kind !== 'protocol');
  const importRun = importedRuns.find(r => r.id === selImport) || importedRuns[0] || null;
  const alerts = items.filter(i => i.lowStock || (i.expiryStatus && i.expiryStatus !== 'ok'));
  const activeRun = protocolRuns.find(r => r.status !== 'completed') || null;
  const counts: Record<Room, number | null> = {
    notebook: entries.length, protocols: protocols.length, samples: items.length,
    analysis: null, benches: orgs.length, safety: null,
  };
  // Recorded numeric readings only — leading number of each verbatim reading.
  const readingPts = (run?.steps || []).flatMap(s => {
    const m = s.reading?.match(/-?\d+(?:\.\d+)?/);
    return m ? [{ x: s.order, y: Number(m[0]), label: s.reading as string }] : [];
  });
  const filteredProtos = protocols.filter(p =>
    `${p.name} ${p.category} ${p.description || ''}`.toLowerCase().includes(protoQuery.trim().toLowerCase()));
  const filteredEntries = entries.filter(e =>
    `${e.title} ${e.status} ${e.project || ''} ${(e.tags || []).join(' ')}`.toLowerCase().includes(entryQuery.trim().toLowerCase()));
  const notebookRows = entries.map(e => ({
    id: e.id, title: e.title, status: e.status, project: e.project || '', body: e.body,
    signedBy: e.signedBy || '', signedAt: e.signedAt || '', witnessedBy: e.witnessedBy || '',
    witnessedAt: e.witnessedAt || '', witnessRequestedAt: e.witnessRequestedAt || '',
    contentHash: e.contentHash || '', createdAt: e.createdAt || '', updatedAt: e.updatedAt || '',
  }));
  const protocolRows = protocols.map(p => ({
    id: p.id, name: p.name, category: p.category, version: p.version,
    description: p.description || '', steps: p.steps.map(st => `${st.order}. ${st.text}`).join(' | '),
  }));
  const runRows = runs.map(r => ({
    id: r.id, kind: r.kind || 'imported', name: r.protocolName || r.name, status: r.status || '',
    protocolVersion: r.protocolVersion ?? '', stepsRecorded: r.kind === 'protocol' ? r.steps.filter(st => st.done || st.skipped).length : '',
    readings: r.kind === 'protocol' ? r.steps.filter(st => st.reading).map(st => `step ${st.order}: ${st.reading}`).join(' | ') : '',
    recordCount: r.recordCount ?? r.records?.length ?? '', importedAt: r.importedAt || '',
    safetyAllConfirmed: r.safetyChecks ? String(r.safetyChecks.allConfirmed) : '',
    safetyRecordedBy: r.safetyChecks?.confirmedBy || '', safetyRecordedAt: r.safetyChecks?.at || '',
  }));
  const stockRows = items.map(i => ({
    id: i.id, name: i.name, quantity: i.quantity, unit: i.unit, location: i.location,
    lot: i.lot || '', expiry: i.expiry || '', lowStock: i.lowStock ? 'yes' : 'no',
  }));
  const duplicateProtocol = async (p: Protocol) => {
    const r = await act('protocol-create', {
      name: `${p.name} copy`, category: p.category, description: p.description || '',
      steps: p.steps.map(st => ({ text: st.text, durationMinutes: st.durationMinutes || 0, critical: !!st.critical })),
    }, `Duplicated as “${p.name} copy” — steps copied verbatim.`);
    if (r?.protocol) { setSelProto(r.protocol.id); setRun(null); }
  };
  const cmdItems: CmdItem[] = [
    ...ROOMS.map(r => ({
      id: `room-${r.id}`, label: `Go to ${r.label}`, sub: counts[r.id] != null ? `${counts[r.id]} recorded` : 'room',
      group: 'Rooms', run: () => go(r.id),
    })),
    { id: 'act-new-protocol', label: 'New protocol', sub: 'action', group: 'Actions',
      run: () => { go('protocols'); setShowNew(true); } },
    { id: 'act-new-entry', label: 'New notebook entry', sub: 'action', group: 'Actions',
      run: () => { go('notebook'); setShowNew(true); } },
    { id: 'act-export-notebook', label: 'Export notebook (CSV)', sub: `${entries.length} entries`, group: 'Actions',
      run: () => exportCSV('notebook', notebookRows) },
    { id: 'act-export-protocols', label: 'Export protocols (CSV)', sub: `${protocols.length} protocols`, group: 'Actions',
      run: () => exportCSV('protocols', protocolRows) },
    { id: 'act-export-runs', label: 'Export runs (CSV)', sub: `${runs.length} runs`, group: 'Actions',
      run: () => exportCSV('runs', runRows) },
    { id: 'act-export-stock', label: 'Export stock (CSV)', sub: `${items.length} records`, group: 'Actions',
      run: () => exportCSV('stock', stockRows) },
    ...entries.map(e => ({
      id: `entry-${e.id}`, label: e.title, sub: `notebook · ${e.status}`, group: 'Notebook entries',
      run: () => { go('notebook'); setSelEntry(e.id); setEditForm(null); },
    })),
    ...protocols.map(p => ({
      id: `proto-${p.id}`, label: p.name, sub: `protocol · v${p.version} · ${p.steps.length} steps`, group: 'Protocols',
      run: () => { go('protocols'); setSelProto(p.id); setRun(null); },
    })),
    ...runs.map(r => ({
      id: `run-${r.id}`, label: r.protocolName || r.name,
      sub: r.kind === 'protocol' ? `run · ${r.status || 'running'}` : `imported run · ${r.recordCount ?? r.records?.length ?? 0} records`,
      group: 'Runs',
      run: () => { go('protocols'); if (r.kind === 'protocol') setRun(r); else setSelImport(r.id); },
    })),
    ...items.map(i => ({
      id: `stock-${i.id}`, label: i.name, sub: `stock · ${i.quantity} ${i.unit} · ${i.location}`, group: 'Stock',
      run: () => { go('samples'); setSampleSub('stock'); },
    })),
    ...orgs.map(o => ({
      id: `bench-${o.orgId}`, label: o.name, sub: `bench · your role ${o.tier}`, group: 'Benches',
      run: () => go('benches'),
    })),
  ];
  const importCol = importRun?.numericColumns?.[0];
  const importPts = importRun && importCol
    ? (importRun.records || []).map((r, i) => ({ x: i + 1, y: Number(r[importCol]) })).filter(p => Number.isFinite(p.y)) : [];

  return (
    <div className="flex min-h-full text-stone-900 [background:linear-gradient(#efe9da_1px,transparent_1px),linear-gradient(90deg,#efe9da_1px,transparent_1px),#f7f3ea] [background-size:28px_28px,28px_28px,auto]">
      <style>{`
        @keyframes bench-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
        @keyframes bench-pop { from { opacity: 0; transform: translateY(-6px) scale(0.99); } to { opacity: 1; transform: none; } }
        .bench-room { animation: bench-in 0.25s ease both; }
        .bench-pop { animation: bench-pop 0.18s ease both; }
        @media (prefers-reduced-motion: reduce) { .bench-room, .bench-pop { animation: none; } }
      `}</style>
      <CommandBar open={cmdOpen} onClose={() => setCmdOpen(false)} items={cmdItems} />
      {/* room rail with real counts */}
      <nav aria-label="Lab rooms" className="sticky top-0 hidden h-screen w-[172px] shrink-0 flex-col border-r border-[#e3ddd0] bg-[#fbf8f1]/95 px-2.5 py-3 sm:flex">
        <div className="mb-4 flex items-center gap-2.5 px-1.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-gradient-to-b from-[#f97316] to-[#ea580c] text-white shadow-[0_6px_14px_-6px_rgba(234,88,12,0.8)]"><FlaskConical className="h-5 w-5" /></span>
          <span><span className="block text-[15px] font-bold leading-tight tracking-tight">The Bench</span>
          <span className="block text-[11px] text-[#8a8271]">your lab records</span></span>
        </div>
        <p className={`${eyebrow} px-1.5 pb-1.5`}>Work</p>
        {ROOMS.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => go(id)} aria-current={room === id}
            className={`relative mb-0.5 flex min-h-[42px] items-center gap-2.5 rounded-lg px-2.5 text-sm ${room === id ? 'bg-[#eef4ec] font-semibold text-[#24402c] ring-1 ring-[#cfe0cb] before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-full before:bg-[#ea580c]' : 'font-medium text-stone-600 hover:bg-[#f3efe4]'}`}>
            <Icon className={`h-[18px] w-[18px] ${room === id ? 'text-[#2f5d3a]' : 'text-[#8a8271]'}`} />{label}
            {counts[id] != null && <span className="ml-auto rounded-full bg-[#efe9da] px-1.5 py-px font-mono text-[11px] text-[#6b6557]">{counts[id]}</span>}
            {id === 'protocols' && activeRun && <span className="h-2 w-2 rounded-full bg-[#ea580c]" aria-label="run in progress" />}
          </button>
        ))}
        <div className="mt-auto rounded-xl border border-[#e3ddd0] bg-[#fffdf8] p-3 text-xs leading-5">
          {alerts.length > 0
            ? <button className="font-semibold text-[#7c5410]" onClick={() => go('samples')}>{alerts.length} stock alert{alerts.length === 1 ? '' : 's'} — review</button>
            : <span className="text-[#2f5d3a]">● No stock alerts</span>}
          <span className="block text-[#8a8271]">Records are yours. Computed results show their inputs.</span>
        </div>
      </nav>

      <div className="min-w-0 flex-1 px-3 pb-44 pt-3 sm:px-5 sm:pb-8">
        {/* top strip — real counts/status only, instrument readout style */}
        <div className={`${card} mb-3 overflow-hidden`}>
          <div className="flex items-center gap-2 border-b border-[#ece5d5] px-3 py-2">
            <button onClick={() => setCmdOpen(true)} aria-label="Search or run a command"
              className="flex min-h-[40px] min-w-0 flex-1 items-center gap-2 rounded-lg border border-[#d8d0bf] bg-white px-3 text-left text-sm text-stone-500 shadow-[inset_0_1px_2px_rgba(80,66,40,0.06)] transition hover:border-[#7d9b84] sm:max-w-md">
              <Search className="h-4 w-4 shrink-0 text-[#8a8271]" />
              <span className="min-w-0 flex-1 truncate">Search records or run a command</span>
              <kbd className="hidden shrink-0 rounded border border-[#e3ddd0] bg-[#f7f3ea] px-1.5 py-0.5 font-mono text-[11px] text-[#8a8271] sm:block">⌘K</kbd>
            </button>
            {alerts.length > 0
              ? <button className={chipAmber} onClick={() => go('samples')}>{alerts.length} stock alert{alerts.length === 1 ? '' : 's'}</button>
              : <span className={`${chip} max-sm:hidden`}>● bench clear</span>}
          </div>
          <div className="grid grid-cols-2 divide-[#ece5d5] max-lg:gap-y-2 max-lg:p-2 lg:grid-cols-4 lg:divide-x">
          {[
            [`${entries.length}`, `notebook ${entries.length === 1 ? 'entry' : 'entries'} · ${entries.filter(e => e.status !== 'draft').length} signed`],
            [`${protocols.length}`, 'protocols'],
            [activeRun ? `step ${activeRun.currentStep}/${activeRun.steps.length}` : '—', activeRun ? `run in progress: ${activeRun.protocolName || activeRun.name}` : 'no run in progress'],
            [`${items.length}`, 'stock records'],
          ].map(([n, label]) => (
            <div key={label} className="px-4 py-2">
              <p className="font-mono text-[22px] font-semibold leading-none tracking-tight">{n}</p>
              <p className={`${eyebrow} mt-1.5 normal-case tracking-normal`}>{label}</p>
            </div>
          ))}
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-800">
            <span className="min-w-0 flex-1">{error}</span>
            <button aria-label="Dismiss error" className="shrink-0 rounded p-1 hover:bg-red-100" onClick={() => setError('')}><X className="h-4 w-4" /></button>
          </div>
        )}
        {notice && (
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-[#cfe0cb] bg-[#eef4ec] px-3 py-1.5 text-sm font-medium text-[#24402c]">
            <Check className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1">{notice}</span>
            <button aria-label="Dismiss notice" className="shrink-0 rounded p-1 hover:bg-[#dcead8]" onClick={() => setNotice('')}><X className="h-4 w-4" /></button>
          </div>
        )}
        <div key={room} className="bench-room">

        {room === 'protocols' && (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-4">
              <section className={`${card} p-5`} aria-label="Protocol step runner">
                <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
                  <span className={eyebrow}>Protocol step runner</span>
                  {proto && <span className={chip}>{proto.name} · v{proto.version}</span>}
                  {proto?.sourceLink && <span className={chip}>ConKay design {proto.sourceLink.id} v{proto.sourceLink.version}</span>}
                  {run && <span className="ml-auto font-mono">{doneCount} of {run.steps.length} steps recorded</span>}
                </div>
                {run && (
                  <div className="mt-3 flex gap-1" aria-label={`Progress ${doneCount} of ${run.steps.length}`}>
                    {run.steps.map(s => (
                      <span key={s.order} className={`h-2 flex-1 rounded-full ${s.done ? 'bg-[#2f5d3a]' : s.skipped ? 'bg-stone-300' : step?.order === s.order ? 'bg-orange-500' : 'bg-stone-200'}`} />
                    ))}
                  </div>
                )}
                {(proto?.warnings || run?.warnings || []).map(w => (
                  <p key={w} className="mt-3 flex gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900"><TriangleAlert className="h-4 w-4 shrink-0" />{w}</p>
                ))}
                {!proto && !run && (
                  <div className="py-14 text-center">
                    <FlaskConical className="mx-auto h-10 w-10 text-stone-300" />
                    <p className="mt-3 font-medium">No protocols yet.</p>
                    <p className="mx-auto mt-1 max-w-sm text-sm text-stone-500">Write your first protocol, or send a test plan here from a ConKay design. Nothing is pre-filled.</p>
                    <button className={`${primary} mt-4`} onClick={() => setShowNew(true)}>Write a protocol</button>
                  </div>
                )}
                {proto && !run && (
                  <div className="py-6">
                    <h2 className="text-2xl font-semibold tracking-tight">{proto.name}</h2>
                    <p className="mt-1 flex flex-wrap gap-2 text-xs"><span className={chipStone}>{proto.category}</span>
                      <span className={chipStone}>{proto.steps.length} steps{proto.totalMinutes ? ` · ~${proto.totalMinutes} min recorded durations` : ''}</span>
                      {(proto.history?.length || 0) > 0 && <span className={chipStone}>{proto.history?.length} prior version(s) archived</span>}</p>
                    {proto.description && <p className="mt-2 text-sm text-stone-600">{proto.description}</p>}
                    <ol className="mt-4 space-y-2">{proto.steps.map(s => (
                      <li key={s.order} className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono text-stone-400">{s.order}</span>{s.text}
                        {s.critical && <span className={chipAmber}>critical</span>}
                        {s.durationMinutes ? <span className={chipStone}>{s.durationMinutes} min</span> : null}
                      </li>))}</ol>
                    <div className="mt-6 flex flex-wrap gap-2">
                      <button className={primary} disabled={busy || proto.steps.length === 0}
                        onClick={async () => { const r = await act('protocol-run', { id: proto.id }, 'Run started — steps record as you complete them.'); if (r?.run) setRun(r.run); }}>
                        Start run
                      </button>
                      <button className={btn} disabled={busy}
                        onClick={async () => { const r = await act('validate-protocol', { id: proto.id }); if (r) setValidation(r); }}>
                        Validate protocol</button>
                      <button className={btn} onClick={() => setReviseForm(reviseForm == null ? proto.steps.map(s => s.text).join('\n') : null)}>
                        Revise (new version)</button>
                      <button className={btn} disabled={busy} onClick={() => duplicateProtocol(proto)}>
                        <Copy className="mr-1 inline h-4 w-4" /> Duplicate</button>
                    </div>
                    {validation && validation.protocolId === proto.id && (
                      <div className="mt-4 rounded-xl border border-stone-200 bg-stone-50 p-4 text-sm" aria-label="Validation result">
                        <p className="flex flex-wrap gap-2 font-medium">{validation.valid ? 'Valid — no errors' : 'Not valid — errors below'}
                          <span className={chip}>checked against the stored protocol v{validation.version}</span>
                          <span className={chipStone}>{validation.stepCount} steps · {validation.totalMinutes} min total</span></p>
                        {validation.issues.length === 0
                          ? <p className="mt-1 text-stone-500">No issues found: every step has text, critical steps carry durations.</p>
                          : <ul className="mt-2 space-y-1">{validation.issues.map((i: any, k: number) => (
                              <li key={k}><span className={i.severity === 'error' ? chipAmber : chipStone}>{i.severity}</span> <span className="ml-1">{i.message}</span></li>))}</ul>}
                      </div>
                    )}
                    {reviseForm != null && (
                      <form className="mt-4 space-y-2" onSubmit={async e => { e.preventDefault();
                        const steps = reviseForm.split('\n').map(s => s.trim()).filter(Boolean).map(text => ({ text }));
                        const r = await act('protocol-revise', { id: proto.id, steps }, `Protocol revised to v${proto.version + 1} — prior version archived.`);
                        if (r) { setReviseForm(null); setValidation(null); } }}>
                        <label className="text-sm font-medium" htmlFor="revise-steps">Steps for v{proto.version + 1}, one per line</label>
                        <textarea id="revise-steps" className={`${input} w-full py-2`} rows={6} required value={reviseForm} onChange={e => setReviseForm(e.target.value)} />
                        <div className="flex gap-2"><button className={primary} disabled={busy}>Publish v{proto.version + 1}</button>
                          <button type="button" className={btn} onClick={() => setReviseForm(null)}>Cancel</button></div>
                      </form>
                    )}
                  </div>
                )}
                {run && (
                  <div>
                    <p className="mt-3 text-sm text-stone-500">{run.status === 'completed' ? 'Run complete' : `Step ${run.currentStep} of ${run.steps.length} —`}</p>
                    <h2 className="mt-1 text-[28px] font-semibold leading-tight tracking-tight sm:text-[34px]">{step ? step.text : `${run.protocolName || run.name} — all steps recorded`}</h2>
                    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Run readouts from recorded steps">
                      {[
                        [`${doneCount}/${run.steps.length}`, 'steps recorded'],
                        [`${run.steps.filter(x => x.reading).length}`, 'readings recorded'],
                        [run.steps.filter(x => x.reading).slice(-1)[0]?.reading || '—', 'last reading'],
                        [run.status === 'completed' ? 'complete' : 'running', 'run status'],
                      ].map(([n, label]) => (
                        <div key={label} className="rounded-lg border border-[#ece5d5] bg-[#fbf8f1] px-3 py-2.5">
                          <p className="truncate font-mono text-lg font-semibold leading-none">{n}</p>
                          <p className={`${eyebrow} mt-1.5`}>{label}</p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-4 grid gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
                      <ol className="space-y-1.5">
                        {run.steps.map(s => (
                          <li key={s.order} className={`flex items-start gap-2 rounded-lg px-2 py-1.5 text-sm ${step?.order === s.order ? 'bg-[#fdf3e3] shadow-[inset_3px_0_0_#ea580c]' : ''}`}>
                            <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${s.done ? 'bg-[#2f5d3a] text-white' : s.skipped ? 'bg-stone-300 text-stone-700' : 'bg-stone-100 text-stone-500'}`}>{s.done ? <Check className="h-3 w-3" /> : s.order}</span>
                            <span>{s.text}{s.reading && <span className="block font-mono text-xs text-stone-500">reading: {s.reading}</span>}{s.skipped && <span className="block text-xs text-stone-500">skipped — {s.skipReason}</span>}</span>
                          </li>
                        ))}
                      </ol>
                      <div>
                        {step ? (
                          <>
                            <label className="text-sm font-medium" htmlFor="reading">Reading (optional, recorded verbatim)</label>
                            <input id="reading" className={`${input} mt-1 w-full`} value={reading} onChange={e => setReading(e.target.value)} placeholder="e.g. 19.72 mL" />
                            <button className={`${primary} mt-3 w-full`} disabled={busy}
                              onClick={async () => { const r = await act('protocol-run-step', { runId: run.id, action: 'complete', reading }, 'Step recorded.'); if (r?.run) { setRun(r.run); setReading(''); } }}>
                              {busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null} Record step done
                            </button>
                            <div className="mt-3 flex gap-2">
                              <input aria-label="Skip reason" className={`${input} min-w-0 flex-1`} value={skipReason} onChange={e => setSkipReason(e.target.value)} placeholder="Skip reason (required)" />
                              <button className={btn} disabled={busy || !skipReason.trim()}
                                onClick={async () => { const r = await act('protocol-run-step', { runId: run.id, action: 'skip', reason: skipReason }, 'Step skipped with reason recorded.'); if (r?.run) { setRun(r.run); setSkipReason(''); } }}>
                                Skip with reason
                              </button>
                            </div>
                            <p data-testid="lab-compute-disclosure" className="mt-3 text-xs text-stone-500">Readings are entered by you and not executed on any instrument — no GPU, no cost. They are stored with the run — no instrument is connected, so nothing streams here.</p>
                          </>
                        ) : (
                          <div>
                            <p className="text-sm text-stone-600">Every step is recorded. {run.sourceLink ? 'Send the results back to the linked ConKay design.' : 'Sign the notebook page to lock this work.'}</p>
                            {run.sourceLink && (
                              <button className={`${primary} mt-4`} disabled={busy}
                                onClick={async () => { await act('test-results-to-design', { runId: run.id }, 'Results recorded in the notebook, linked to the design version.'); }}>
                                Send results to design
                              </button>
                            )}
                            <button className={`${btn} mt-4 ml-2`} onClick={() => setRun(null)}>Back to protocols</button>
                          </div>
                        )}
                        {readingPts.length >= 2 && (
                          <div className="mt-4 rounded-xl border border-stone-200 p-3">
                            <p className="flex flex-wrap gap-2 text-sm font-medium">Recorded readings <span className={chip}>{readingPts.length} numeric readings from this run</span></p>
                            <ScatterChart points={readingPts} height={190} xLabel="step" yLabel="reading (leading number, your units)" />
                            <p className="font-mono text-xs text-stone-500">{readingPts.map(p => `step ${p.x}: ${p.label}`).join(' · ')}</p>
                          </div>
                        )}
                        {readingPts.length === 1 && <p className="mt-4 text-xs text-stone-500">One numeric reading recorded ({readingPts[0].label}) — a chart appears once two or more steps carry numeric readings.</p>}
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* sample lineage graph from real records */}
              <section className={`${card} p-5`} aria-label="Sample lineage">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[15px] font-semibold tracking-tight">Sample lineage</h3>
                  <span className={chip}>{items.length} stock · {runs.length} runs · {entries.length} notebook</span>
                </div>
                <div className="mt-2 overflow-x-auto">
                  <div className="min-w-[560px]">
                    <LineageGraph
                      stock={items.map(i => ({ id: i.id, label: i.name, sub: `${i.quantity} ${i.unit} · ${i.location}` }))}
                      runs={runs.map(r => ({ id: r.id, label: r.protocolName || r.name,
                        sub: r.kind === 'protocol' ? `${r.status || 'running'} · ${r.steps.filter(st => st.done || st.skipped).length}/${r.steps.length} steps` : `${r.recordCount ?? r.records?.length ?? 0} imported records` }))}
                      notebook={entries.map(e => ({ id: e.id, label: e.title,
                        sub: `${e.status}${e.contentHash ? ` · sha256 ${e.contentHash.slice(0, 8)}…` : ''}` }))}
                      onPick={(stage, id) => {
                        if (stage === 'stock') { go('samples'); setSampleSub('stock'); }
                        else if (stage === 'notebook') { go('notebook'); setSelEntry(id); }
                        else { const r = runs.find(x => x.id === id); if (r?.kind === 'protocol') setRun(r); else if (r) setSelImport(r.id); }
                      }} />
                  </div>
                </div>
              </section>

              {/* CSV run import */}
              <section className={`${card} p-5`} aria-label="Import run data">
                <h3 className="text-[15px] font-semibold tracking-tight">Import run data (CSV)</h3>
                <p className="mt-1 text-sm text-stone-500">Paste an instrument export — header row first. Numeric columns are summarised from the imported records; the chart plots the first numeric column exactly as imported.</p>
                <form className="mt-3 space-y-2" onSubmit={async e => { e.preventDefault();
                  const r = await act('run-import', importForm, 'Run imported and summarised.');
                  if (r?.run) { setSelImport(r.run.id); setImportForm({ name: '', instrument: '', csv: '' }); } }}>
                  <div className="flex flex-wrap gap-2">
                    <input aria-label="Imported run name" className={`${input} min-w-44 flex-1`} value={importForm.name} onChange={e => setImportForm({ ...importForm, name: e.target.value })} placeholder="Run name" />
                    <input aria-label="Instrument" className={`${input} min-w-36`} value={importForm.instrument} onChange={e => setImportForm({ ...importForm, instrument: e.target.value })} placeholder="Instrument (your label)" />
                    <label className={`${btn} inline-flex cursor-pointer items-center`}>Load .csv file
                      <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" aria-label="Load CSV file"
                        onChange={async e => { const f = e.target.files?.[0]; if (f) setImportForm(prev => ({ ...prev, csv: '' })); if (f) { const text = await f.text(); setImportForm(prev => ({ ...prev, csv: text, name: prev.name || f.name.replace(/\.csv$/i, '') })); } }} />
                    </label>
                  </div>
                  <textarea aria-label="CSV data" className={`${input} w-full py-2 font-mono text-xs`} rows={5} required value={importForm.csv}
                    onChange={e => setImportForm({ ...importForm, csv: e.target.value })} placeholder={'well,absorbance\nA1,0.412\nA2,0.398'} />
                  <button className={primary} disabled={busy || !importForm.csv.trim()}>Import CSV</button>
                </form>
                {importedRuns.length === 0 && <p className="mt-3 text-sm text-stone-500">No imported runs yet.</p>}
                {importedRuns.length > 0 && (
                  <div className="mt-4 grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
                    <ul className="space-y-1">{importedRuns.slice(0, 8).map(r => (
                      <li key={r.id}><button onClick={() => setSelImport(r.id)} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${importRun?.id === r.id ? 'bg-[#eef4ec] ring-1 ring-[#cfe0cb]' : 'hover:bg-stone-50'}`}>
                        {r.name} <span className="text-stone-400">· {r.recordCount ?? r.records?.length ?? 0} records{r.instrument ? ` · ${r.instrument}` : ''}</span></button></li>
                    ))}</ul>
                    {importRun && (
                      <div>
                        <p className="flex flex-wrap gap-2 text-sm font-medium">{importRun.name}
                          <span className={chip}>{importRun.recordCount ?? importRun.records?.length ?? 0} imported records</span>
                          {importRun.instrument && <span className={chipStone}>instrument label: {importRun.instrument}</span>}</p>
                        {importRun.summary && Object.keys(importRun.summary).length > 0 && (
                          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {Object.entries(importRun.summary).map(([col, s]) => (
                              <div key={col} className="rounded-lg border border-[#ece5d5] bg-[#fbf8f1] px-3 py-2 text-sm">
                                <p className="font-medium">{col}</p>
                                <p className="font-mono text-xs text-stone-600">n {s.n} · mean {s.mean} · min {s.min} · max {s.max}</p>
                              </div>))}
                          </div>
                        )}
                        {importPts.length >= 2 && importCol && (
                          <ScatterChart points={importPts} xLabel="record order as imported" yLabel={importCol} />
                        )}
                        {importPts.length < 2 && <p className="mt-2 text-sm text-stone-500">No numeric column with 2+ values to chart in this import.</p>}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>

            <aside className="space-y-4">
              <section className={`${card} p-4`} aria-label="Protocols">
                <div className="flex items-center justify-between gap-2"><h3 className="text-[15px] font-semibold tracking-tight">Protocols</h3>
                  <ExportButtons kind="protocols" rows={protocolRows} records={protocols} />
                  <button className={btn} onClick={() => setShowNew(v => !v)}><Plus className="inline h-4 w-4" /> New</button></div>
                {protocols.length > 0 && (
                  <div className="mt-2.5">
                    <input aria-label="Search protocols" className={`${input} w-full`} value={protoQuery}
                      onChange={e => setProtoQuery(e.target.value)} placeholder="Search protocols…" />
                    <p className="mt-1 font-mono text-[11px] text-stone-400">{filteredProtos.length} of {protocols.length} protocols</p>
                  </div>
                )}
                {protocols.length === 0 && <p className="mt-2 text-sm text-stone-500">None yet — honest empty state.</p>}
                {protocols.length > 0 && filteredProtos.length === 0 && (
                  <p className="mt-2 text-sm text-stone-500">No protocol matches “{protoQuery}”.</p>
                )}
                <ul className="mt-2 space-y-1">{filteredProtos.map(p => (
                  <li key={p.id}><button onClick={() => { setSelProto(p.id); setRun(null); setValidation(null); setReviseForm(null); }} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${proto?.id === p.id ? 'bg-[#eef4ec] ring-1 ring-[#cfe0cb]' : 'hover:bg-stone-50'}`}>
                    {p.name} <span className="text-stone-400">· v{p.version} · {p.stepCount ?? p.steps.length} steps</span></button></li>
                ))}</ul>
                {proto && (
                  <button className={`${btn} mt-2 w-full`} disabled={busy} onClick={() => duplicateProtocol(proto)}>
                    <Copy className="mr-1 inline h-4 w-4" /> Duplicate “{proto.name}”
                  </button>
                )}
                {showNew && (
                  <form className="mt-3 space-y-2" onSubmit={async e => { e.preventDefault();
                    const steps = protoForm.steps.split('\n').map(s => s.trim()).filter(Boolean).map(text => ({ text }));
                    const r = await act('protocol-create', { name: protoForm.name, steps }, 'Protocol saved.');
                    if (r?.protocol) { setSelProto(r.protocol.id); setProtoForm({ name: '', steps: '' }); setShowNew(false); } }}>
                    <input aria-label="Protocol name" className={`${input} w-full`} required value={protoForm.name} onChange={e => setProtoForm({ ...protoForm, name: e.target.value })} placeholder="Protocol name" />
                    <textarea aria-label="Steps, one per line" className={`${input} w-full py-2`} rows={5} required value={protoForm.steps} onChange={e => setProtoForm({ ...protoForm, steps: e.target.value })} placeholder={'One step per line'} />
                    <button className={`${primary} w-full`} disabled={busy}>Save protocol</button>
                  </form>
                )}
              </section>
              <section className={`${card} p-4`} aria-label="Runs">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[15px] font-semibold tracking-tight">Protocol runs</h3>
                  <ExportButtons kind="runs" rows={runRows} records={runs} />
                </div>
                {protocolRuns.length === 0 && <p className="mt-2 text-sm text-stone-500">No runs recorded yet.</p>}
                <ul className="mt-2 space-y-1 text-sm">{protocolRuns.slice(0, 8).map(r => (
                  <li key={r.id}><button className="w-full rounded-lg px-3 py-2 text-left hover:bg-stone-50" onClick={() => setRun(r)}>
                    {r.protocolName || r.name} <span className="text-stone-400">· {r.status || 'running'} · {r.steps.filter(s => s.done || s.skipped).length}/{r.steps.length}</span></button></li>
                ))}</ul>
              </section>
              <SafetyInterlocks key={run?.id || 'none'}
                runId={run?.id || null}
                runLabel={run ? `${run.protocolName || run.name} (${run.status || 'running'})` : ''}
                record={run?.safetyChecks || null} busy={busy}
                onRecord={async checks => {
                  if (!run) return;
                  const r = await act('run-safety', { runId: run.id, checks },
                    checks.every(c => c.confirmed) ? 'Safety confirmations recorded — all confirmed.' : 'Safety record saved — not all items confirmed.');
                  if (r?.run) setRun(r.run);
                }} />
              <Calculators />
              <section className={`${card} p-4`} aria-label="Safety panel">
                <h3 className="text-[15px] font-semibold tracking-tight">Safety</h3>
                {safety?.found
                  ? <p className="mt-2 text-sm">{safety.compound} {safety.signalWord && <span className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-xs font-semibold text-red-800">{safety.signalWord}</span>}
                      <span className="block text-xs text-stone-500">{safety.source} · retrieved {new Date(safety.retrievedAt).toLocaleString()}</span></p>
                  : <p className="mt-2 text-sm text-stone-500">No compound looked up this session. GHS data comes from PubChem only — never guessed from a name.</p>}
                <button className={`${btn} mt-3 w-full`} onClick={() => go('safety')}>Open Safety — PubChem GHS lookup</button>
              </section>
              <section className={`${card} p-4`} aria-label="Connected tools">
                <h3 className="text-[15px] font-semibold tracking-tight">Connected lab tools</h3>
                <p className="mt-1 text-xs text-stone-500">Real Concord lenses — each opens its own workspace.</p>
                <div className="mt-2 grid gap-2 text-sm">
                  <Link className="rounded-lg border border-stone-200 px-3 py-2 hover:bg-stone-50" href="/lenses/conkay">ConKay — send a test plan from a design</Link>
                  <Link className="rounded-lg border border-stone-200 px-3 py-2 hover:bg-stone-50" href="/lenses/chem">Chemistry — solution chemistry, spectroscopy, structures</Link>
                  <Link className="rounded-lg border border-stone-200 px-3 py-2 hover:bg-stone-50" href="/lenses/bio">Biology — sequence, primer &amp; CRISPR design</Link>
                  <button className="rounded-lg border border-stone-200 px-3 py-2 text-left hover:bg-stone-50" onClick={() => go('analysis')}>Analysis — calibration, QC, design, custody</button>
                </div>
              </section>
            </aside>
          </div>
        )}

        {room === 'notebook' && (
          <div className="grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)_320px]">
            <section className={`${card} p-4`} aria-label="Notebook entries">
              <div className="flex items-center justify-between gap-2"><h3 className="text-[15px] font-semibold tracking-tight">Notebook</h3>
                <ExportButtons kind="notebook" rows={notebookRows} records={entries} />
                <button className={btn} onClick={() => setShowNew(v => !v)}><Plus className="inline h-4 w-4" /> New</button></div>
              {entries.length > 0 && (
                <div className="mt-2.5">
                  <input aria-label="Search notebook entries" className={`${input} w-full`} value={entryQuery}
                    onChange={e => setEntryQuery(e.target.value)} placeholder="Search entries…" />
                  <p className="mt-1 font-mono text-[11px] text-stone-400">{filteredEntries.length} of {entries.length} entries</p>
                </div>
              )}
              {entries.length === 0 && <p className="mt-2 text-sm text-stone-500">No entries yet. Write the first page.</p>}
              {entries.length > 0 && filteredEntries.length === 0 && (
                <p className="mt-2 text-sm text-stone-500">No entry matches “{entryQuery}”.</p>
              )}
              <ul className="mt-2 space-y-1">{filteredEntries.map(e => (
                <li key={e.id}><button onClick={() => { setSelEntry(e.id); setEditForm(null); }} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${entry?.id === e.id ? 'bg-[#eef4ec] ring-1 ring-[#cfe0cb]' : 'hover:bg-stone-50'}`}>
                  {e.title} <span className="text-stone-400">· {e.status}</span>
                  {e.witnessRequestedAt && e.status === 'signed' && <span className="block text-xs text-[#2f5d3a]">witness requested {new Date(e.witnessRequestedAt).toLocaleString()}</span>}
                </button></li>
              ))}</ul>
              {showNew && (
                <form className="mt-3 space-y-2" onSubmit={async ev => { ev.preventDefault();
                  const r = await act('notebook-create', entryForm, 'Entry saved as draft.');
                  if (r?.entry) { setSelEntry(r.entry.id); setEntryForm({ title: '', body: '' }); setShowNew(false); } }}>
                  <input aria-label="Entry title" className={`${input} w-full`} required maxLength={200} value={entryForm.title} onChange={e => setEntryForm({ ...entryForm, title: e.target.value })} placeholder="Entry title" />
                  <textarea aria-label="Entry body" className={`${input} w-full py-2`} rows={6} value={entryForm.body} onChange={e => setEntryForm({ ...entryForm, body: e.target.value })} placeholder="What you did, what you measured" />
                  <button className={`${primary} w-full`} disabled={busy}>Save draft</button>
                </form>
              )}
            </section>
            <section className={`${card} relative p-6 [background-image:linear-gradient(#f3efe4_1px,transparent_1px)] [background-size:100%_28px] [background-position:0_96px]`} aria-label="Notebook page">
              {!entry && <p className="py-14 text-center text-sm text-stone-500">Select or write an entry. Signed pages lock and carry a witness seal.</p>}
              {entry && editForm == null && (
                <>
                  <h2 className="text-2xl font-semibold tracking-tight">{entry.title}</h2>
                  <p className="mt-1 flex flex-wrap gap-2 text-xs text-stone-500">
                    <span className={chip}>{entry.status}</span>
                    {entry.project && <span className={chipStone}>{entry.project}</span>}
                    {(entry.tags || []).map(t => <span key={t} className={chipStone}>{t}</span>)}
                    {entry.sourceLink && <span className={chip}>ConKay design {entry.sourceLink.id} v{entry.sourceLink.version}</span>}
                    {(entry.revisions?.length || 0) > 0 && <span className={chipStone}>{entry.revisions?.length} revision(s) kept</span>}
                    {entry.contentHash && <span className="font-mono">sha256 {entry.contentHash.slice(0, 12)}…</span>}
                  </p>
                  {(entry.warnings || []).map(w => <p key={w} className="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900">{w}</p>)}
                  <pre className="mt-4 whitespace-pre-wrap font-sans text-sm leading-6 text-stone-800">{entry.body || 'No body recorded.'}</pre>
                  {(entry.status === 'signed' || entry.status === 'witnessed') && (
                    <div className="mt-6 flex items-center gap-3" aria-label="Witness seal">
                      <span className="flex h-14 w-14 rotate-[-6deg] items-center justify-center rounded-full border-2 border-orange-600 text-orange-700"><Stamp className="h-6 w-6" /></span>
                      <p className="text-sm text-stone-600">Signed by {entry.signedBy || 'author'}{entry.signedAt ? ` · ${new Date(entry.signedAt).toLocaleString()}` : ''}
                        {entry.witnessedBy ? <><br />Witnessed by {entry.witnessedBy}{entry.witnessedAt ? ` · ${new Date(entry.witnessedAt).toLocaleString()}` : ''}</> : <><br />Awaiting a witness — a different account must countersign.</>}</p>
                    </div>
                  )}
                  <div className="mt-6 flex flex-wrap gap-2">
                    {entry.status === 'draft' && (
                      <>
                        <button className={primary} disabled={busy} onClick={() => act('notebook-sign', { id: entry.id, role: 'author' }, 'Page signed and locked.')}>
                          <Lock className="mr-1 inline h-4 w-4" /> Sign &amp; lock page
                        </button>
                        <button className={btn} disabled={busy} onClick={() => setEditForm({ title: entry.title, body: entry.body })}>Edit draft</button>
                        <button className={btn} disabled={busy} onClick={() => act('notebook-delete', { id: entry.id }, 'Draft deleted.')}>Delete draft</button>
                      </>
                    )}
                    {entry.status === 'signed' && (
                      <span className="text-sm text-stone-500">Request a witness or countersign from the Witness panel →</span>
                    )}
                  </div>
                  <p className="mt-3 text-xs text-stone-500">Identity comes from your signed-in account — there is no name to type. Signer and witness must differ, enforced on the server. Draft edits keep a revision snapshot; signed pages are immutable.</p>
                </>
              )}
              {entry && editForm != null && (
                <form className="space-y-2" onSubmit={async e => { e.preventDefault();
                  const r = await act('notebook-update', { id: entry.id, title: editForm.title, body: editForm.body }, 'Draft updated — prior revision kept.');
                  if (r) setEditForm(null); }}>
                  <label className="block text-sm font-medium">Title
                    <input aria-label="Edit entry title" className={`${input} mt-1 w-full`} required maxLength={200} value={editForm.title} onChange={e => setEditForm({ ...editForm, title: e.target.value })} /></label>
                  <label className="block text-sm font-medium">Body
                    <textarea aria-label="Edit entry body" className={`${input} mt-1 w-full py-2`} rows={10} value={editForm.body} onChange={e => setEditForm({ ...editForm, body: e.target.value })} /></label>
                  <div className="flex gap-2"><button className={primary} disabled={busy}>Save revision</button>
                    <button type="button" className={btn} onClick={() => setEditForm(null)}>Cancel</button></div>
                </form>
              )}
            </section>
            <WitnessPanel entry={entry} busy={busy}
              onRequest={async note => {
                if (!entry) return;
                const was = !!entry.witnessRequestedAt;
                await act('notebook-witness-request', { id: entry.id, note },
                  was ? 'Witness request updated — new time recorded.' : 'Witness requested — a different account must countersign.');
              }}
              onWitness={async () => { if (entry) await act('notebook-sign', { id: entry.id, role: 'witness' }, 'Witness seal recorded.'); }} />
          </div>
        )}

        {room === 'samples' && <SamplesRoom act={act} busy={busy} items={items} sub={sampleSub} setSub={setSampleSub} />}
        {room === 'analysis' && <AnalysisRoom act={act} busy={busy} />}

        {room === 'benches' && (
          <section className={`${card} p-5`} aria-label="Benches">
            <h2 className="text-xl font-semibold tracking-tight">Benches</h2>
            <p className="mt-1 max-w-2xl text-sm text-stone-500">A bench is a shared lab workspace with roles — PI (full edit + member management), tech (notebook + stock), guest (read-only). Joining always enters as guest; only a PI can promote. Witnessing a signed page happens by a different account. No instruments are connected — this page never invents a live reading.</p>
            {orgs.length === 0 && <p className="py-8 text-center text-sm text-stone-500">You are not in a shared bench yet. Your personal notebook, protocols and stock still work.</p>}
            <ul className="mt-4 grid gap-3 lg:grid-cols-2">{orgs.map(o => (
              <li key={o.orgId} className="rounded-xl border border-stone-200 p-4">
                <p className="flex flex-wrap items-center gap-2 font-medium">{o.name}
                  <span className={chip}>your role: {o.tier}</span>
                  {o.memberCount != null && <span className={chipStone}>{o.memberCount} member(s)</span>}</p>
                <p className="mt-1 break-all font-mono text-xs text-stone-400">bench id {o.orgId} — share this id so a colleague can join as guest</p>
                {o.description && <p className="mt-1 text-sm text-stone-500">{o.description}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button className={btn} disabled={busy} onClick={async () => {
                    const r = await act('org-members', { orgId: o.orgId });
                    if (r) setMembers(prev => ({ ...prev, [o.orgId]: r })); }}>View members</button>
                  <button className={btn} disabled={busy} onClick={async () => {
                    const r = await act('org-leave', { orgId: o.orgId }, 'You left the bench.');
                    if (r) setMembers(prev => { const n = { ...prev }; delete n[o.orgId]; return n; }); }}>Leave bench</button>
                </div>
                {members[o.orgId] && (
                  <div className="mt-3 rounded-lg bg-stone-50 p-3 text-sm">
                    <p className="font-medium">Members ({members[o.orgId].total})</p>
                    <ul className="mt-1 space-y-1">{members[o.orgId].members.map((m: any, i: number) => (
                      <li key={i} className="flex flex-wrap gap-2">{m.userId} <span className={chipStone}>{m.tier}</span></li>))}</ul>
                    {members[o.orgId].canManageMembers ? (
                      <form className="mt-3 flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault();
                        const r = await act('org-set-role', { orgId: o.orgId, userId: roleForm.userId, tier: roleForm.tier }, 'Member role updated.');
                        if (r) { const m = await act('org-members', { orgId: o.orgId }); if (m) setMembers(prev => ({ ...prev, [o.orgId]: m })); } }}>
                        <input aria-label="Member user id" className={`${input} min-w-44 flex-1`} required value={roleForm.userId}
                          onChange={e => setRoleForm({ ...roleForm, userId: e.target.value })} placeholder="Member user id (from their account)" />
                        <select aria-label="New role" className={input} value={roleForm.tier} onChange={e => setRoleForm({ ...roleForm, tier: e.target.value })}>
                          <option value="pi">PI</option><option value="tech">tech</option><option value="guest">guest</option>
                        </select>
                        <button className={primary} disabled={busy}>Set role</button>
                      </form>
                    ) : <p className="mt-2 text-xs text-stone-500">Only a PI can change roles — your role here is {members[o.orgId].callerTier}.</p>}
                  </div>
                )}
              </li>
            ))}</ul>
            <div className="mt-5 grid gap-3 md:grid-cols-2">
              <form className="flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault();
                const r = await act('org-create', { name: orgName }, 'Bench created — you are its PI.');
                if (r) setOrgName(''); }}>
                <input aria-label="Bench name" className={`${input} min-w-52 flex-1`} required value={orgName} onChange={e => setOrgName(e.target.value)} placeholder="New bench name" />
                <button className={primary} disabled={busy}>Create bench</button>
              </form>
              <form className="flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault();
                const r = await act('org-join', { orgId: joinId.trim() }, 'Joined as guest — a PI can promote you.');
                if (r) setJoinId(''); }}>
                <input aria-label="Bench id to join" className={`${input} min-w-52 flex-1`} required value={joinId} onChange={e => setJoinId(e.target.value)} placeholder="Bench id to join (as guest)" />
                <button className={btn} disabled={busy}>Join bench</button>
              </form>
            </div>
            <div className="mt-6 grid gap-3 text-sm sm:grid-cols-4">
              {[[entries.length, 'notebook entries recorded'], [protocols.length, 'protocols recorded'],
                [protocolRuns.filter(r => r.status === 'completed').length, 'protocol runs completed'],
                [importedRuns.length, 'CSV runs imported']].map(([n, label]) => (
                <div key={label as string} className="rounded-xl border border-[#ece5d5] bg-[#fbf8f1] p-4"><p className="font-mono text-2xl">{n}</p><p className="text-stone-500">{label}</p></div>
              ))}
            </div>
          </section>
        )}

        {room === 'safety' && (
          <section className={`${card} p-5`} aria-label="Safety lookup">
            <h2 className="text-xl font-semibold tracking-tight">Safety — PubChem GHS</h2>
            <p className="mt-1 max-w-xl text-sm text-stone-500">Hazard data comes from PubChem&apos;s GHS record with its retrieval date. Not found shows nothing — no class is ever guessed from a name. Not for safety decisions: check the SDS and your lab&apos;s chemical hygiene plan.</p>
            <form className="mt-4 flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault(); setSafety(null);
              const r = await act('safety-lookup', { name: compound }); if (r) setSafety(r as Safety); }}>
              <input aria-label="Compound name" className={`${input} min-w-52 flex-1`} required value={compound} onChange={e => setCompound(e.target.value)} placeholder="Compound name, e.g. sodium hydroxide" />
              <button className={primary} disabled={busy}>{busy ? 'Looking up…' : 'Look up GHS'}</button>
            </form>
            {items.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-stone-500">From your stock:</span>
                {items.slice(0, 8).map(i => (
                  <button key={i.id} className={chipStone} onClick={() => setCompound(i.name)}>{i.name}</button>
                ))}
              </div>
            )}
            {safety && !safety.found && (
              <p className="mt-5 rounded-xl bg-stone-50 p-4 text-sm">“{safety.compound}” was not found in PubChem on {new Date(safety.retrievedAt).toLocaleString()}. No hazard data is shown — check the manufacturer SDS.</p>
            )}
            {safety?.found && (
              <div className="mt-5 rounded-xl border border-stone-200 p-4">
                <p className="flex flex-wrap items-center gap-2 font-medium">{safety.compound}
                  {safety.signalWord && <span className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-xs font-semibold text-red-800">{safety.signalWord}</span>}
                  {safety.pictograms.map(p => <span key={p} className="rounded border border-red-300 px-1.5 py-0.5 font-mono text-xs text-red-700">{p}</span>)}
                </p>
                <ul className="mt-3 space-y-1 text-sm">{safety.hazardStatements.map(h => <li key={h}>{h}</li>)}</ul>
                {safety.hazardStatements.length === 0 && <p className="mt-3 text-sm text-stone-500">PubChem returned no GHS hazard statements for this compound.</p>}
                <p className="mt-4 flex flex-wrap gap-2 text-xs text-stone-500">
                  <span className={chip}>{safety.source}</span>
                  <span>Retrieved {new Date(safety.retrievedAt).toLocaleString()}</span>
                  {safety.url && <a className="underline" href={safety.url} target="_blank" rel="noreferrer">PubChem record</a>}
                </p>
              </div>
            )}
          </section>
        )}
        </div>
        {/* keyboard hint strip — desktop only */}
        <div className="sticky bottom-0 z-30 mt-4 hidden items-center gap-4 rounded-t-xl border border-[#e3ddd0] bg-[#fbf8f1]/95 px-4 py-2 font-mono text-[11px] text-[#8a8271] backdrop-blur sm:flex" aria-label="Keyboard shortcuts">
          <span><kbd className="rounded border border-[#e3ddd0] bg-white px-1.5 py-0.5">⌘K</kbd> command</span>
          <span><kbd className="rounded border border-[#e3ddd0] bg-white px-1.5 py-0.5">↑↓</kbd> navigate</span>
          <span><kbd className="rounded border border-[#e3ddd0] bg-white px-1.5 py-0.5">↵</kbd> open record</span>
          <span><kbd className="rounded border border-[#e3ddd0] bg-white px-1.5 py-0.5">esc</kbd> close</span>
          <span className="ml-auto">{entries.length + protocols.length + runs.length + items.length} records on this bench</span>
        </div>
      </div>

      {/* phone room bar */}
      <nav aria-label="Lab rooms" className="fixed inset-x-0 bottom-[68px] z-40 flex justify-around pr-14 border-t border-stone-200 bg-[#fffdf8]/95 py-1 shadow-[0_-2px_10px_rgba(80,66,40,0.12)] backdrop-blur sm:hidden">
        {ROOMS.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => go(id)} className={`flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center px-0 text-[9px] font-medium ${room === id ? 'text-[#c2410c]' : 'text-stone-500'}`}>
            <Icon className="h-5 w-5" />{label}
          </button>
        ))}
      </nav>
    </div>
  );
}
