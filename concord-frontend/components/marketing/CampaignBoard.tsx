'use client';

/**
 * Marketing — The Campaign Board (approved look, Ramaj 2026-12-22).
 *
 * Money is OFF and dark patterns are refused: no ad spend, prices,
 * buy/boost, money budgets or ROI-as-fact. Budget is planned effort
 * hours only. Nothing is sent or published here — scheduling is a
 * record, Calendar-confirmed only when Calendar returns an event id,
 * and even then not sent/not published. Audience is aggregate opted-in
 * counts with consent source+date; opt-outs honoured immediately.
 * Results exist only from a recorded run (or labelled prior campaign)
 * with a named source and stated denominators. Email/social send,
 * lead scoring, SEO, workflows and ROI macros are deliberately not
 * surfaced on this board.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  LayoutGrid, Users, FileText, BarChart3, Clock3, Search, Plus,
  Download, Upload, Trash2, Check, X, Loader2, AlertTriangle,
  CalendarDays, Store, PenTool, FolderOpen, LineChart, Pencil,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';

type Room = 'campaigns' | 'audience' | 'content' | 'results' | 'budget';
const ROOMS: { id: Room; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'campaigns', label: 'Campaigns', icon: LayoutGrid },
  { id: 'audience', label: 'Audience', icon: Users },
  { id: 'content', label: 'Content', icon: FileText },
  { id: 'results', label: 'Results', icon: BarChart3 },
  { id: 'budget', label: 'Budget', icon: Clock3 },
];
const STAGES = [
  { id: 'draft', label: 'Draft' },
  { id: 'in_review', label: 'In review' },
  { id: 'approved', label: 'Approved' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'run_recorded', label: 'Run recorded' },
];

const PAPER = '#faf7ef';
const CARD = '#fffdf6';
const INK = '#1c2430';
const COBALT = '#1d4ed8';
const COBALT_DARK = '#1e3a8a';
const MUTED = '#5d6672';
const LINE = '#ddd5c2';

type Rec = Record<string, any>;

async function run<T = any>(action: string, input: Rec = {}): Promise<T> {
  const res = await lensRun<T>('marketing', action, input);
  const d = res.data as any;
  if (!d?.ok) throw new Error(d?.message || d?.error || `${action} failed`);
  return d.result as T;
}

const fmtDate = (iso?: string | null) => {
  if (!iso) return 'not recorded';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(iso)
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};
const todayStr = () => new Date().toISOString().slice(0, 10);
const dayPlus = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const inputCls = 'w-full min-w-0 rounded-lg border border-[#cfc6ad] bg-white px-3 py-2 text-sm text-[#1c2430] outline-none transition-shadow focus:border-[#1d4ed8] focus:ring-2 focus:ring-[#1d4ed8]/25';
const btnCobalt = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#1e3a8a] active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnOutline = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[#1d4ed8] bg-white px-3.5 py-2 text-sm font-semibold text-[#1d4ed8] transition hover:bg-[#eff4ff] active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnGhost = 'inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border border-[#ddd5c2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#1c2430] transition hover:bg-[#faf7ef] active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>{label}</span>
      {children}
    </label>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-[#cfc6ad] bg-[#faf7ef] px-3 py-4 text-sm" style={{ color: MUTED }}>{children}</p>;
}
function Chip({ tone, children }: { tone: 'cobalt' | 'amber' | 'grey' | 'green'; children: React.ReactNode }) {
  const styles = {
    cobalt: 'bg-[#dbe7ff] text-[#1e3a8a]',
    amber: 'bg-[#f7e3b8] text-[#7a5410]',
    grey: 'bg-[#e8e6df] text-[#4b5563]',
    green: 'bg-[#dcecdf] text-[#14532d]',
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${styles}`}>{children}</span>;
}
/** Proof-sheet card with registration-mark ticks in the corners. */
function ProofCard({ children, selected, onClick, label }: {
  children: React.ReactNode; selected?: boolean; onClick?: () => void; label?: string;
}) {
  const ticks = 'pointer-events-none absolute h-2.5 w-2.5 border-[#1d4ed8]/50';
  const inner = (
    <>
      <span className={`${ticks} left-1 top-1 border-l-2 border-t-2`} />
      <span className={`${ticks} right-1 top-1 border-r-2 border-t-2`} />
      <span className={`${ticks} bottom-1 left-1 border-b-2 border-l-2`} />
      <span className={`${ticks} bottom-1 right-1 border-b-2 border-r-2`} />
      {children}
    </>
  );
  const cls = `relative w-full rounded-md border bg-[#fffdf6] p-3 text-left shadow-[0_1px_0_rgba(28,36,48,0.06)] transition motion-reduce:transition-none ${selected ? 'border-[#1d4ed8] ring-2 ring-[#1d4ed8]/25' : 'border-[#ddd5c2]'} ${onClick ? 'hover:border-[#1d4ed8]/60 focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]/40' : ''}`;
  return onClick
    ? <button type="button" aria-label={label} aria-pressed={selected} onClick={onClick} className={cls}>{inner}</button>
    : <div className={cls}>{inner}</div>;
}

export default function CampaignBoard() {
  const [room, setRoom] = useState<Room>('campaigns');
  const [data, setData] = useState<Rec | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [sort, setSort] = useState('oldest_review');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmMove, setConfirmMove] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [schedDate, setSchedDate] = useState(dayPlus(3));
  const [schedTime, setSchedTime] = useState('10:00');
  const [campaignForm, setCampaignForm] = useState<Rec | null>(null);
  const [contentForm, setContentForm] = useState<Rec | null>(null);
  const [audienceForm, setAudienceForm] = useState<Rec | null>(null);
  const [optOut, setOptOut] = useState<Rec>({});
  const [resultsForm, setResultsForm] = useState<Rec>({ source: 'analytics', date: todayStr() });
  const [effortForm, setEffortForm] = useState<Rec>({ date: todayStr() });
  const [importForm, setImportForm] = useState<Rec | null>(null);
  const [abForm, setAbForm] = useState<Rec | null>(null);
  const [abRecord, setAbRecord] = useState<Rec>({});

  const load = useCallback(async () => {
    try {
      const d = await run('board-list');
      setData(d);
      setSelectedId((prev) => (prev && d.campaigns.some((c: Rec) => c.id === prev) ? prev : (d.nextStep?.campaignId || d.campaigns[0]?.id || null)));
    } catch (e: any) {
      setError(e?.message || 'Could not load the campaign board.');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (key: string, fn: () => Promise<string>) => {
    setBusy(key); setError('');
    try { const msg = await fn(); await load(); if (msg) setNotice(msg); }
    catch (e: any) { setError(e?.message || 'That did not save. Nothing was changed.'); }
    finally { setBusy(''); }
  };

  const campaigns: Rec[] = data?.campaigns || [];
  const groups: Rec[] = data?.audienceGroups || [];
  const selected = campaigns.find((c) => c.id === selectedId) || null;
  const selectedGroup = selected?.audienceGroupId ? groups.find((g) => g.id === selected.audienceGroupId) : null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = campaigns.filter((c) =>
      (stageFilter === 'all' || c.stage === stageFilter) &&
      (!q || [c.name, c.goal, c.contentType, c.channel, c.audienceName].join(' ').toLowerCase().includes(q)));
    list = [...list].sort((a, b) => {
      if (sort === 'name') return String(a.name).localeCompare(String(b.name));
      if (sort === 'newest') return String(b.createdAt).localeCompare(String(a.createdAt));
      return String(a.stageEnteredAt).localeCompare(String(b.stageEnteredAt)); // oldest in stage first
    });
    return list;
  }, [campaigns, query, stageFilter, sort]);

  const moveStage = (c: Rec, to: string) => act(`move-${c.id}-${to}`, async () => {
    const r = await run('board-stage-move', {
      id: c.id, to,
      ...(to === 'scheduled' ? { scheduleDate: schedDate, scheduleTime: schedTime } : {}),
    });
    setConfirmMove(null);
    return r.note || `“${c.name}” moved to ${STAGES.find((s) => s.id === to)?.label}. One campaign, one state.`;
  });

  const download = (name: string, text: string, type: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] p-6" style={{ background: PAPER }} aria-busy="true">
        <p className="flex items-center gap-2 text-sm" style={{ color: MUTED }}>
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Loading your campaign board…
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">{[0, 1, 2].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-md border motion-reduce:animate-none" style={{ borderColor: LINE, background: CARD }} />
        ))}</div>
      </div>
    );
  }

  const laneEquation = (data?.lanes || []).map((l: Rec) => `${l.label} ${l.count}`).join(' + ');

  const stageActions = (c: Rec) => {
    const next: { to: string; label: string; primary?: boolean }[] = {
      draft: [{ to: 'in_review', label: 'Move to review' }],
      in_review: [{ to: 'approved', label: 'Approve' }, { to: 'draft', label: 'Back to draft' }],
      approved: [{ to: 'scheduled', label: 'Approve for scheduling', primary: true }, { to: 'in_review', label: 'Back to review' }],
      scheduled: [{ to: 'approved', label: 'Unschedule (back to approved)' }],
      run_recorded: [],
    }[c.stage as string] || [];
    return (
      <div className="space-y-2">
        {c.stage === 'approved' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Schedule date"><input type="date" className={inputCls} value={schedDate} onChange={(e) => setSchedDate(e.target.value)} /></Field>
            <Field label="Schedule time"><input type="time" className={inputCls} value={schedTime} onChange={(e) => setSchedTime(e.target.value)} /></Field>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {next.map((n) => confirmMove === `${c.id}-${n.to}` ? (
            <span key={n.to} className="inline-flex flex-wrap items-center gap-2 text-sm">
              Move “{c.name}” to {STAGES.find((s) => s.id === n.to)?.label}?
              <button type="button" className={n.primary ? btnCobalt : btnOutline} disabled={!!busy} onClick={() => moveStage(c, n.to)}>
                <Check className="h-4 w-4" /> Confirm
              </button>
              <button type="button" className={btnGhost} onClick={() => setConfirmMove(null)}><X className="h-4 w-4" /> Cancel</button>
            </span>
          ) : (
            <button key={n.to} type="button" className={n.primary ? btnCobalt : btnOutline}
              disabled={!!busy} onClick={() => setConfirmMove(`${c.id}-${n.to}`)}>
              {n.label}
            </button>
          ))}
          {c.stage === 'run_recorded' && <p className="text-sm" style={{ color: MUTED }}>Run recorded — results below carry their source. Record a new campaign for the next run.</p>}
        </div>
        {c.stage === 'approved' && (
          <p className="text-xs" style={{ color: MUTED }}>
            Approving for scheduling records the date and asks Calendar for an event. Nothing is sent or published, and no ad spend happens.
          </p>
        )}
      </div>
    );
  };

  const rail = selected && (
    <aside aria-label={`Selected campaign ${selected.name}`} className="space-y-3">
      <ProofCard selected>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-base font-bold" style={{ color: INK }}>{selected.name}</h3>
            <p className="text-sm" style={{ color: MUTED }}>{selected.goal || 'Goal not recorded'}</p>
          </div>
          <Chip tone="cobalt">{selected.statusLine}</Chip>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {selected.contentType && <Chip tone="grey">{selected.contentType}</Chip>}
          {selected.channel && <Chip tone="grey">{selected.channel}</Chip>}
          {selected.audienceName && <Chip tone="grey">{selected.audienceName}</Chip>}
          <Chip tone="grey">{selected.provenance?.sourceLabel || 'Recorded by you'}</Chip>
        </div>
        <div className="mt-3 space-y-3 text-sm" style={{ color: INK }}>
          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: COBALT_DARK }}>Content</h4>
            {selected.content ? (
              <>
                <p className="font-semibold">{selected.content.title || 'Untitled content'}</p>
                <p className="whitespace-pre-wrap" style={{ color: MUTED }}>{selected.content.body || 'No body recorded.'}</p>
                <p className="mt-1 text-xs" style={{ color: MUTED }}>
                  {selected.content.originLabel}
                  {selected.content.origin === 'generated_draft' && (selected.content.humanApproved ? ' · human approved' : ' · not human-approved yet')}
                </p>
              </>
            ) : <p style={{ color: MUTED }}>No content recorded yet — review needs actual words to review.</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={btnGhost} onClick={() => {
                setContentForm({
                  campaignId: selected.id, title: selected.content?.title || '', body: selected.content?.body || '',
                  origin: selected.content?.origin || 'human', humanApproved: !!selected.content?.humanApproved,
                  contentType: selected.contentType || '',
                }); setRoom('content');
              }}><Pencil className="h-3.5 w-3.5" /> Edit content here</button>
              <Link href="/lenses/studio" className={btnGhost}><PenTool className="h-3.5 w-3.5" /> Edit in Studio</Link>
            </div>
          </section>
          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: COBALT_DARK }}>Audience</h4>
            {selectedGroup ? (
              <p>
                <strong>{selectedGroup.name}</strong> — {selectedGroup.optedInCount.toLocaleString()} opted in
                {selectedGroup.optOutCount > 0 && <>, {selectedGroup.optOutCount.toLocaleString()} opted out (honoured immediately)</>}.
                <span className="block text-xs" style={{ color: MUTED }}>
                  Consent: {selectedGroup.consentSource}, {fmtDate(selectedGroup.consentDate)}. Counts only — no per-person targeting.
                </span>
              </p>
            ) : <p style={{ color: MUTED }}>No audience group recorded for this campaign.</p>}
          </section>
          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: COBALT_DARK }}>Results</h4>
            {selected.results?.length ? selected.results.slice(-1).map((r: Rec) => (
              <div key={r.id}>
                <div className="flex flex-wrap gap-1.5">
                  <Chip tone="green">Source: {r.sourceLabel}</Chip>
                  {r.priorCampaignName && <Chip tone="amber">Prior campaign: {r.priorCampaignName}</Chip>}
                </div>
                <p className="mt-1">
                  {r.views != null && <>{r.views.toLocaleString()} views </>}
                  {r.saves != null && <>· {r.saves.toLocaleString()} saves </>}
                  {r.clicks != null && <>· {r.clicks.toLocaleString()} clicks </>}
                  {r.conversions != null && <>· {r.conversions.toLocaleString()} conversions</>}
                </p>
                <p className="text-xs" style={{ color: MUTED }}>Run {fmtDate(r.date)} · recorded {fmtDate(r.recordedAt)}. {r.rates?.basis}</p>
              </div>
            )) : <p style={{ color: MUTED }}>No results yet — results appear only after a recorded run, or labelled as a prior campaign’s.</p>}
          </section>
          <section>
            <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: COBALT_DARK }}>Budget — planned effort only</h4>
            <p>
              {selected.effortPlannedHours != null ? `${selected.effortPlannedHours}h planned` : 'No planned effort recorded'}
              {' · '}{selected.effortRecordedHours}h recorded. No money budget or spend is tracked.
            </p>
            {selected.schedule && (
              <p className="mt-1 text-xs" style={{ color: MUTED }}>
                Schedule: {fmtDate(selected.schedule.date)} {selected.schedule.time} — {selected.schedule.label}
              </p>
            )}
          </section>
        </div>
        <div className="mt-3 border-t pt-3" style={{ borderColor: LINE }}>{stageActions(selected)}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={() => setCampaignForm({ ...selected, effortPlannedHours: selected.effortPlannedHours ?? '' })}>
            <Pencil className="h-3.5 w-3.5" /> Edit campaign
          </button>
          {confirmDelete === selected.id ? (
            <span className="inline-flex items-center gap-2 text-sm">
              Delete “{selected.name}” and its board records?
              <button type="button" className={btnOutline} disabled={!!busy} onClick={() => act('delete', async () => {
                await run('board-campaign-delete', { id: selected.id }); setConfirmDelete(null); setSelectedId(null);
                return `Deleted “${selected.name}”.`;
              })}>Confirm delete</button>
              <button type="button" className={btnGhost} onClick={() => setConfirmDelete(null)}>Cancel</button>
            </span>
          ) : (
            <button type="button" className={btnGhost} onClick={() => setConfirmDelete(selected.id)}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          )}
        </div>
      </ProofCard>
    </aside>
  );

  return (
    <div className="min-h-full" style={{
      background: `${PAPER} repeating-linear-gradient(0deg, transparent, transparent 27px, rgba(29,78,216,0.05) 28px), repeating-linear-gradient(90deg, transparent, transparent 27px, rgba(29,78,216,0.05) 28px)`,
      color: INK,
    }}>
      <div className="mx-auto max-w-[1500px] space-y-4 p-3 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone="amber">No ad spend — nothing is bought here</Chip>
          <Chip tone="grey">Nothing is sent or published from this board</Chip>
          <span className="text-sm" style={{ color: MUTED }}>
            {data?.total ?? 0} campaign{(data?.total ?? 0) === 1 ? '' : 's'} recorded
            {laneEquation && <> — {laneEquation} = {data?.total}</>}
          </span>
          <span className="ml-auto flex flex-wrap gap-2">
            <button type="button" className={btnOutline} onClick={() => setCampaignForm({ name: '', goal: '', contentType: '', channel: '', audienceGroupId: '', effortPlannedHours: '' })}>
              <Plus className="h-4 w-4" /> New campaign
            </button>
            <button type="button" className={btnGhost} onClick={() => setImportForm({ sourceName: '', rows: '' })}>
              <Upload className="h-3.5 w-3.5" /> Import
            </button>
            <button type="button" className={btnGhost} disabled={!!busy} onClick={() => act('export', async () => {
              const r = await run('board-export');
              download('campaign-board.json', JSON.stringify(r.export, null, 2), 'application/json');
              download('campaign-board.csv', r.csv, 'text/csv');
              return 'Exported JSON + CSV with provenance. No money fields exist to export.';
            })}><Download className="h-3.5 w-3.5" /> Export board</button>
          </span>
        </div>

        <p className="rounded-lg border px-3 py-2 text-sm font-medium" style={{ borderColor: LINE, background: CARD }} aria-live="polite">
          {data?.nextStep?.label}
          {data?.nextStep?.campaignId && (
            <button type="button" className="ml-2 font-semibold underline" style={{ color: COBALT }}
              onClick={() => { setSelectedId(data.nextStep.campaignId); setRoom('campaigns'); }}>
              Open the oldest
            </button>
          )}
        </p>
        {notice && <p role="status" className="rounded-lg bg-[#dcecdf] px-3 py-2 text-sm text-[#14532d]">{notice}</p>}
        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-[#fde3da] px-3 py-2 text-sm text-[#9a3412]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
        )}
        {busy && <p className="text-xs" style={{ color: MUTED }}>Saving… nothing is shown as saved until the server confirms.</p>}

        <nav aria-label="Marketing rooms" className="flex gap-1 overflow-x-auto border-b" style={{ borderColor: LINE }}>
          {ROOMS.map((r) => {
            const Icon = r.icon;
            const active = room === r.id;
            return (
              <button key={r.id} type="button" aria-pressed={active} onClick={() => setRoom(r.id)}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-semibold transition motion-reduce:transition-none focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]/40 ${active ? 'border-[#1d4ed8] text-[#1e3a8a]' : 'border-transparent text-[#5d6672] hover:text-[#1c2430]'}`}>
                <Icon className="h-4 w-4" /> {r.label}
              </button>
            );
          })}
        </nav>

        {campaignForm && (
          <form className="grid gap-3 rounded-md border bg-[#fffdf6] p-4 sm:grid-cols-2" style={{ borderColor: LINE }}
            onSubmit={(e) => { e.preventDefault(); act('campaign-save', async () => {
              const payload = { ...campaignForm, audienceGroupId: campaignForm.audienceGroupId || null };
              if (campaignForm.id) { await run('board-campaign-update', payload); }
              else { const r = await run('board-campaign-create', payload); setSelectedId(r.campaign.id); }
              setCampaignForm(null);
              return campaignForm.id ? 'Campaign record saved.' : 'Campaign recorded in Draft. No ad spend — nothing is bought here.';
            }); }}>
            <h3 className="text-base font-bold sm:col-span-2">{campaignForm.id ? 'Edit campaign record' : 'New campaign record'}</h3>
            <Field label="Campaign name"><input required className={inputCls} value={campaignForm.name || ''} onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })} placeholder="Name it plainly" /></Field>
            <Field label="Plain goal"><input required className={inputCls} value={campaignForm.goal || ''} onChange={(e) => setCampaignForm({ ...campaignForm, goal: e.target.value })} placeholder="What should this do, in plain words?" /></Field>
            <Field label="Content type"><input className={inputCls} value={campaignForm.contentType || ''} onChange={(e) => setCampaignForm({ ...campaignForm, contentType: e.target.value })} placeholder="post, email draft, page…" /></Field>
            <Field label="Channel (record only)"><input className={inputCls} value={campaignForm.channel || ''} onChange={(e) => setCampaignForm({ ...campaignForm, channel: e.target.value })} placeholder="Where it would go — nothing is sent here" /></Field>
            <Field label="Audience group">
              <select className={inputCls} value={campaignForm.audienceGroupId || ''} onChange={(e) => setCampaignForm({ ...campaignForm, audienceGroupId: e.target.value })}>
                <option value="">No group recorded</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name} — {g.optedInCount.toLocaleString()} opted in</option>)}
              </select>
            </Field>
            <Field label="Planned effort (hours)"><input type="number" min="0" step="0.5" className={inputCls} value={campaignForm.effortPlannedHours ?? ''} onChange={(e) => setCampaignForm({ ...campaignForm, effortPlannedHours: e.target.value })} placeholder="Effort only — no money budget" /></Field>
            <div className="flex gap-2 sm:col-span-2">
              <button type="submit" className={btnOutline} disabled={!!busy}><Check className="h-4 w-4" /> Save campaign record</button>
              <button type="button" className={btnGhost} onClick={() => setCampaignForm(null)}>Cancel</button>
            </div>
          </form>
        )}

        {importForm && (
          <form className="grid gap-3 rounded-md border bg-[#fffdf6] p-4" style={{ borderColor: LINE }}
            onSubmit={(e) => { e.preventDefault(); act('import', async () => {
              let rows: any;
              try { rows = JSON.parse(importForm.rows || '[]'); } catch { throw new Error('Rows must be a JSON array of {name, goal, contentType, channel, sourceRef}.'); }
              const r = await run('board-import', { sourceName: importForm.sourceName, rows });
              setImportForm(null);
              return `Import from ${r.sourceName}: ${r.added} added to Draft, ${r.deduped} deduped, ${r.rejected.length} rejected${r.rejected.length ? ` (${r.rejected.map((x: Rec) => `row ${x.row}: ${x.reason}`).join('; ')})` : ''}. Money fields in rows are not stored.`;
            }); }}>
            <h3 className="text-base font-bold">Import campaign records</h3>
            <Field label="Source name (provenance)"><input required className={inputCls} value={importForm.sourceName} onChange={(e) => setImportForm({ ...importForm, sourceName: e.target.value })} placeholder="e.g. Planning sheet, March" /></Field>
            <Field label="Rows (JSON array)">
              <textarea required rows={5} className={inputCls} value={importForm.rows} onChange={(e) => setImportForm({ ...importForm, rows: e.target.value })}
                placeholder='[{"name":"…","goal":"…","contentType":"post","sourceRef":"row-1"}]' />
            </Field>
            <div className="flex gap-2">
              <button type="submit" className={btnOutline} disabled={!!busy}><Upload className="h-4 w-4" /> Import to Draft</button>
              <button type="button" className={btnGhost} onClick={() => setImportForm(null)}>Cancel</button>
            </div>
          </form>
        )}

        {room === 'campaigns' && (
          <section aria-label="Campaign stage lanes" className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-3 h-4 w-4" style={{ color: MUTED }} />
                <input aria-label="Search campaigns" className={`${inputCls} pl-9`} value={query} onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search campaigns, goals, audiences…" />
              </div>
              <Field label="Stage">
                <select className={inputCls} value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}>
                  <option value="all">All stages</option>
                  {STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </Field>
              <Field label="Sort">
                <select className={inputCls} value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="oldest_review">Oldest in stage first</option>
                  <option value="newest">Newest first</option>
                  <option value="name">Name</option>
                </select>
              </Field>
              <p className="pb-2 text-sm" style={{ color: MUTED }}>Showing {filtered.length} of {campaigns.length} recorded</p>
            </div>
            {campaigns.length === 0 ? (
              <Empty>No campaigns recorded yet. Record one with a name and a plain goal — it lands in Draft, nothing is sent, published or bought.</Empty>
            ) : (
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 min-[1750px]:grid-cols-5">
                  {STAGES.map((stage) => {
                    const laneAll = campaigns.filter((c) => c.stage === stage.id);
                    const lane = filtered.filter((c) => c.stage === stage.id);
                    const shownCards = lane.slice(0, 3);
                    const more = lane.length - shownCards.length;
                    return (
                      <section key={stage.id} aria-label={`${stage.label} lane`} className="space-y-2">
                        <h3 className="flex items-baseline justify-between border-b-2 pb-1 text-sm font-bold uppercase tracking-wide" style={{ borderColor: COBALT, color: COBALT_DARK }}>
                          {stage.label} <span>{laneAll.length}</span>
                        </h3>
                        {shownCards.map((c) => (
                          <ProofCard key={c.id} selected={c.id === selectedId} label={`Select campaign ${c.name}`} onClick={() => setSelectedId(c.id)}>
                            <p className="font-bold leading-snug">{c.name}</p>
                            <p className="mt-0.5 line-clamp-2 text-sm" style={{ color: MUTED }}>{c.goal || 'Goal not recorded'}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {c.contentType && <Chip tone="grey">{c.contentType}</Chip>}
                              {c.audienceName && <Chip tone="grey">{c.audienceName}</Chip>}
                              <Chip tone="grey">{c.provenance?.sourceLabel || 'Recorded by you'}</Chip>
                              {!c.content && <Chip tone="amber">No content yet</Chip>}
                            </div>
                            <p className="mt-2 text-xs font-medium" style={{ color: MUTED }}>{c.statusLine}</p>
                          </ProofCard>
                        ))}
                        {lane.length === 0 && <p className="text-sm" style={{ color: MUTED }}>None{query || stageFilter !== 'all' ? ' match' : ''}.</p>}
                        {more > 0 && <p className="text-xs font-medium" style={{ color: MUTED }}>+{more} more — search to narrow</p>}
                      </section>
                    );
                  })}
                </div>
                {rail || <Empty>Select a campaign card to see its content, audience, results and effort.</Empty>}
              </div>
            )}
          </section>
        )}

        {room === 'audience' && (
          <section aria-label="Audience groups" className="space-y-3">
            <p className="text-sm" style={{ color: MUTED }}>{data?.audienceNote}</p>
            <button type="button" className={btnOutline} onClick={() => setAudienceForm({ name: '', optedInCount: '', consentSource: '', consentDate: '', criteria: '' })}>
              <Plus className="h-4 w-4" /> Record audience group
            </button>
            {audienceForm && (
              <form className="grid gap-3 rounded-md border bg-[#fffdf6] p-4 sm:grid-cols-2" style={{ borderColor: LINE }}
                onSubmit={(e) => { e.preventDefault(); act('audience-save', async () => {
                  await run('board-audience-create', audienceForm); setAudienceForm(null);
                  return 'Audience group recorded with its consent source and date.';
                }); }}>
                <Field label="Group name"><input required className={inputCls} value={audienceForm.name} onChange={(e) => setAudienceForm({ ...audienceForm, name: e.target.value })} placeholder="e.g. Newsletter subscribers" /></Field>
                <Field label="Opted-in count (aggregate)"><input required type="number" min="0" className={inputCls} value={audienceForm.optedInCount} onChange={(e) => setAudienceForm({ ...audienceForm, optedInCount: e.target.value })} /></Field>
                <Field label="Consent source"><input required className={inputCls} value={audienceForm.consentSource} onChange={(e) => setAudienceForm({ ...audienceForm, consentSource: e.target.value })} placeholder="Where they opted in — purchased/scraped lists are refused" /></Field>
                <Field label="Consent date"><input required type="date" className={inputCls} value={audienceForm.consentDate} onChange={(e) => setAudienceForm({ ...audienceForm, consentDate: e.target.value })} /></Field>
                <Field label="Criteria (optional, no sensitive targeting)"><input className={inputCls} value={audienceForm.criteria} onChange={(e) => setAudienceForm({ ...audienceForm, criteria: e.target.value })} placeholder="e.g. asked for product news" /></Field>
                <div className="flex items-end gap-2">
                  <button type="submit" className={btnOutline} disabled={!!busy}><Check className="h-4 w-4" /> Record group</button>
                  <button type="button" className={btnGhost} onClick={() => setAudienceForm(null)}>Cancel</button>
                </div>
              </form>
            )}
            {groups.length === 0 ? (
              <Empty>No audience groups recorded yet. A group needs an aggregate opted-in count plus where and when they consented — no per-person records live on this board.</Empty>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {groups.map((g) => {
                  const max = Math.max(...groups.map((x) => x.optedInCount), 1);
                  const usedBy = campaigns.filter((c) => c.audienceGroupId === g.id);
                  return (
                    <ProofCard key={g.id} selected={selectedGroup?.id === g.id}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="font-bold">{g.name}</h3>
                        {selectedGroup?.id === g.id && <Chip tone="cobalt">Selected campaign’s group</Chip>}
                      </div>
                      <div className="mt-2 h-3 overflow-hidden rounded bg-[#e8e6df]" role="img"
                        aria-label={`${g.optedInCount.toLocaleString()} opted in, bar proportional to the largest group`}>
                        <div className="h-full rounded" style={{ width: `${Math.max(2, (g.optedInCount / max) * 100)}%`, background: COBALT }} />
                      </div>
                      <p className="mt-1.5 text-sm">
                        <strong>{g.optedInCount.toLocaleString()}</strong> opted in
                        {g.optOutCount > 0 && <> · {g.optOutCount.toLocaleString()} opted out, honoured immediately</>}
                      </p>
                      <p className="text-xs" style={{ color: MUTED }}>
                        Consent: {g.consentSource}, {fmtDate(g.consentDate)}
                        {g.criteria && <> · Criteria: {g.criteria}</>}
                        {g.lastOptOutAt && <> · Last opt-out recorded {fmtDate(g.lastOptOutAt)}</>}
                      </p>
                      <p className="mt-1 text-xs" style={{ color: MUTED }}>
                        {usedBy.length ? `Used by: ${usedBy.map((c) => c.name).join(', ')}` : 'Not attached to a campaign yet.'}
                        {' '}Groups may overlap — never summed into unique people.
                      </p>
                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        <Field label={`Opt-outs to record for ${g.name}`}>
                          <input type="number" min="1" className={`${inputCls} w-28`} value={optOut[g.id] ?? ''}
                            onChange={(e) => setOptOut({ ...optOut, [g.id]: e.target.value })} placeholder="Count" />
                        </Field>
                        <button type="button" className={btnGhost} disabled={!!busy || !optOut[g.id]} onClick={() => act(`optout-${g.id}`, async () => {
                          const r = await run('board-audience-optout', { id: g.id, count: Number(optOut[g.id]) });
                          setOptOut({ ...optOut, [g.id]: '' });
                          return r.note;
                        })}>Record opt-outs</button>
                        <button type="button" className={btnGhost} disabled={!!busy} onClick={() => act(`aud-del-${g.id}`, async () => {
                          await run('board-audience-delete', { id: g.id });
                          return `Deleted audience group “${g.name}”. Campaigns keep their other records.`;
                        })}><Trash2 className="h-3.5 w-3.5" /> Delete group</button>
                      </div>
                    </ProofCard>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {room === 'content' && (
          <section aria-label="Campaign content" className="grid items-start gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <h3 className="text-sm font-bold uppercase tracking-wide" style={{ color: COBALT_DARK }}>Content by campaign</h3>
              {campaigns.length === 0 && <Empty>No campaigns yet — content attaches to a campaign record.</Empty>}
              {campaigns.map((c) => (
                <ProofCard key={c.id} selected={c.id === selectedId} label={`Edit content for ${c.name}`}
                  onClick={() => { setSelectedId(c.id); setContentForm({
                    campaignId: c.id, title: c.content?.title || '', body: c.content?.body || '',
                    origin: c.content?.origin || 'human', humanApproved: !!c.content?.humanApproved,
                    contentType: c.contentType || '',
                  }); }}>
                  <p className="font-bold">{c.name} <span className="text-xs font-medium" style={{ color: MUTED }}>· {c.statusLine}</span></p>
                  {c.content ? (
                    <>
                      <p className="mt-1 font-semibold">{c.content.title || 'Untitled'}</p>
                      <p className="line-clamp-3 whitespace-pre-wrap text-sm" style={{ color: MUTED }}>{c.content.body}</p>
                      <p className="mt-1 text-xs" style={{ color: MUTED }}>
                        {c.content.originLabel}
                        {c.content.origin === 'generated_draft' && (c.content.humanApproved ? ' · human approved' : ' · awaiting human approval')}
                        {' '}· saved {fmtDate(c.content.savedAt)}
                      </p>
                    </>
                  ) : <p className="mt-1 text-sm" style={{ color: MUTED }}>No content recorded yet.</p>}
                </ProofCard>
              ))}
              <p className="text-sm" style={{ color: MUTED }}>
                Longer creative work lives in <Link href="/lenses/studio" className="font-semibold underline" style={{ color: COBALT }}>Studio</Link>;
                briefs in <Link href="/lenses/docs" className="font-semibold underline" style={{ color: COBALT }}>Docs</Link>.
                The board keeps the exact words under review. Dark-pattern copy (fake urgency, scarcity, social proof) is refused by the server.
              </p>
            </div>
            {contentForm ? (
              <form className="grid gap-3 rounded-md border bg-[#fffdf6] p-4" style={{ borderColor: LINE }}
                onSubmit={(e) => { e.preventDefault(); act('content-save', async () => {
                  await run('board-content-save', contentForm);
                  return 'Content saved as a draft record. Nothing is sent or published.';
                }); }}>
                <h3 className="text-base font-bold">Content for {campaigns.find((c) => c.id === contentForm.campaignId)?.name || 'campaign'}</h3>
                <Field label="Content title"><input className={inputCls} value={contentForm.title} onChange={(e) => setContentForm({ ...contentForm, title: e.target.value })} /></Field>
                <Field label="Content body">
                  <textarea rows={7} className={inputCls} value={contentForm.body} onChange={(e) => setContentForm({ ...contentForm, body: e.target.value })}
                    placeholder="The actual words. Plain facts — no fake urgency or scarcity." />
                </Field>
                <Field label="Content type"><input className={inputCls} value={contentForm.contentType} onChange={(e) => setContentForm({ ...contentForm, contentType: e.target.value })} placeholder="post, email draft, page…" /></Field>
                <Field label="Origin">
                  <select className={inputCls} value={contentForm.origin} onChange={(e) => setContentForm({ ...contentForm, origin: e.target.value, humanApproved: e.target.value === 'human' ? true : contentForm.humanApproved })}>
                    <option value="human">Written by a human</option>
                    <option value="generated_draft">Generated draft (labelled, needs human approval)</option>
                  </select>
                </Field>
                {contentForm.origin === 'generated_draft' && (
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" className="h-4 w-4" checked={!!contentForm.humanApproved}
                      onChange={(e) => setContentForm({ ...contentForm, humanApproved: e.target.checked })} />
                    A human read and approved these exact words
                  </label>
                )}
                <div className="flex gap-2">
                  <button type="submit" className={btnOutline} disabled={!!busy}><Check className="h-4 w-4" /> Save content draft</button>
                  <button type="button" className={btnGhost} onClick={() => setContentForm(null)}>Close</button>
                </div>
              </form>
            ) : <Empty>Pick a campaign on the left to write or check its content. Generated copy stays a labelled draft until a human approves the exact words.</Empty>}
          </section>
        )}

        {room === 'results' && (
          <section aria-label="Recorded results" className="space-y-4">
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <h3 className="text-sm font-bold uppercase tracking-wide" style={{ color: COBALT_DARK }}>Results by campaign</h3>
                {campaigns.every((c) => !c.results?.length) && (
                  <Empty>No results recorded yet. Results appear only after a recorded run — or labelled as a prior campaign’s — with a named source. Nothing here is estimated or derived by a factor.</Empty>
                )}
                {campaigns.filter((c) => c.results?.length).map((c) => {
                  const maxViews = Math.max(...c.results.map((r: Rec) => r.views || 0), 1);
                  return (
                    <ProofCard key={c.id}>
                      <p className="font-bold">{c.name} <span className="text-xs font-medium" style={{ color: MUTED }}>· {c.statusLine}</span></p>
                      {c.results.map((r: Rec) => (
                        <div key={r.id} className="mt-2 border-t pt-2" style={{ borderColor: LINE }}>
                          <div className="flex flex-wrap gap-1.5">
                            <Chip tone="green">Source: {r.sourceLabel}</Chip>
                            {r.priorCampaignName && <Chip tone="amber">Prior campaign: {r.priorCampaignName}</Chip>}
                            <Chip tone="grey">Run {fmtDate(r.date)}</Chip>
                          </div>
                          {r.views != null && (
                            <div className="mt-1.5 h-3 overflow-hidden rounded bg-[#e8e6df]" role="img" aria-label={`${r.views.toLocaleString()} recorded views on ${fmtDate(r.date)}`}>
                              <div className="h-full" style={{ width: `${Math.max(2, (r.views / maxViews) * 100)}%`, background: COBALT }} />
                            </div>
                          )}
                          <p className="mt-1 text-sm">
                            {r.views != null && <>{r.views.toLocaleString()} views </>}
                            {r.saves != null && <>· {r.saves.toLocaleString()} saves{r.rates?.saveRatePct != null && <> ({r.rates.saveRatePct}% of views)</>} </>}
                            {r.clicks != null && <>· {r.clicks.toLocaleString()} clicks{r.rates?.clickRatePct != null && <> ({r.rates.clickRatePct}% of views)</>} </>}
                            {r.conversions != null && <>· {r.conversions.toLocaleString()} conversions{r.rates?.conversionRatePct != null && <> ({r.rates.conversionRatePct}% of clicks)</>}</>}
                          </p>
                          <p className="text-xs" style={{ color: MUTED }}>{r.rates?.basis} Recorded {fmtDate(r.recordedAt)}.</p>
                        </div>
                      ))}
                    </ProofCard>
                  );
                })}
                <p className="text-sm" style={{ color: MUTED }}>
                  Attribution, where shown elsewhere, is a labelled model (last recorded campaign on a won lead), not proof a campaign caused a deal.
                  Deeper measurement lives in <Link href="/lenses/analytics" className="font-semibold underline" style={{ color: COBALT }}>Analytics</Link>.
                </p>
              </div>
              <form className="grid gap-3 rounded-md border bg-[#fffdf6] p-4" style={{ borderColor: LINE }}
                onSubmit={(e) => { e.preventDefault(); act('results-save', async () => {
                  const payload: Rec = { ...resultsForm, campaignId: resultsForm.campaignId || selected?.id };
                  for (const k of ['views', 'saves', 'clicks', 'conversions']) if (payload[k] === '') delete payload[k];
                  if (!payload.priorCampaignName) delete payload.priorCampaignName;
                  const r = await run('board-results-record', payload);
                  setResultsForm({ source: 'analytics', date: todayStr(), campaignId: payload.campaignId });
                  return r.result.priorCampaignName
                    ? `Recorded as prior campaign “${r.result.priorCampaignName}” results, source ${r.result.sourceLabel}.`
                    : `Run recorded with source ${r.result.sourceLabel}. ${r.result.rates.basis}`;
                }); }}>
                <h3 className="text-base font-bold">Record results from a run</h3>
                <Field label="Campaign">
                  <select required className={inputCls} value={resultsForm.campaignId || selected?.id || ''}
                    onChange={(e) => setResultsForm({ ...resultsForm, campaignId: e.target.value })}>
                    <option value="">Choose a campaign</option>
                    {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.stageLabel}</option>)}
                  </select>
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Run date"><input required type="date" max={todayStr()} className={inputCls} value={resultsForm.date} onChange={(e) => setResultsForm({ ...resultsForm, date: e.target.value })} /></Field>
                  <Field label="Source">
                    <select className={inputCls} value={resultsForm.source} onChange={(e) => setResultsForm({ ...resultsForm, source: e.target.value })}>
                      <option value="analytics">Analytics</option>
                      <option value="manual_import">Manual import</option>
                      <option value="recorded_run">Recorded run</option>
                      <option value="other">Other (name it)</option>
                    </select>
                  </Field>
                </div>
                {resultsForm.source === 'other' && (
                  <Field label="Source name"><input required className={inputCls} value={resultsForm.sourceLabel || ''} onChange={(e) => setResultsForm({ ...resultsForm, sourceLabel: e.target.value })} /></Field>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {(['views', 'saves', 'clicks', 'conversions'] as const).map((k) => (
                    <Field key={k} label={`${k[0].toUpperCase()}${k.slice(1)} (recorded count)`}>
                      <input type="number" min="0" className={inputCls} value={resultsForm[k] ?? ''}
                        onChange={(e) => setResultsForm({ ...resultsForm, [k]: e.target.value })} placeholder="Leave blank if not recorded" />
                    </Field>
                  ))}
                </div>
                <Field label="Prior campaign name (only if these are not this campaign’s run)">
                  <input className={inputCls} value={resultsForm.priorCampaignName || ''}
                    onChange={(e) => setResultsForm({ ...resultsForm, priorCampaignName: e.target.value })}
                    placeholder="Labels the numbers as a prior campaign’s" />
                </Field>
                <button type="submit" className={btnOutline} disabled={!!busy || campaigns.length === 0}>
                  <Check className="h-4 w-4" /> Record results
                </button>
                <p className="text-xs" style={{ color: MUTED }}>
                  A campaign must be Scheduled before its own run can be recorded; earlier numbers must be labelled as a prior campaign’s.
                </p>
              </form>
            </div>

            <section aria-label="A/B tests" className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold uppercase tracking-wide" style={{ color: COBALT_DARK }}>A/B tests</h3>
                <button type="button" className={btnGhost} onClick={() => setAbForm({ name: '', variantA: '', variantB: '' })}>
                  <Plus className="h-3.5 w-3.5" /> New A/B test record
                </button>
              </div>
              {abForm && (
                <form className="grid gap-3 rounded-md border bg-[#fffdf6] p-4 sm:grid-cols-3" style={{ borderColor: LINE }}
                  onSubmit={(e) => { e.preventDefault(); act('ab-create', async () => {
                    await run('abtest-create', abForm); setAbForm(null);
                    return 'A/B test recorded with zero counts — add recorded visitors/conversions as they happen.';
                  }); }}>
                  <Field label="Test name"><input required className={inputCls} value={abForm.name} onChange={(e) => setAbForm({ ...abForm, name: e.target.value })} /></Field>
                  <Field label="Variant A label"><input className={inputCls} value={abForm.variantA} onChange={(e) => setAbForm({ ...abForm, variantA: e.target.value })} placeholder="Variant A" /></Field>
                  <Field label="Variant B label"><input className={inputCls} value={abForm.variantB} onChange={(e) => setAbForm({ ...abForm, variantB: e.target.value })} placeholder="Variant B" /></Field>
                  <div className="flex gap-2 sm:col-span-3">
                    <button type="submit" className={btnOutline} disabled={!!busy}>Record test</button>
                    <button type="button" className={btnGhost} onClick={() => setAbForm(null)}>Cancel</button>
                  </div>
                </form>
              )}
              {(data?.abtests || []).length === 0 && !abForm && <Empty>No A/B tests recorded. A winner is called only by a real two-proportion z-test at p &lt; 0.05 — otherwise the board says not enough data.</Empty>}
              <div className="grid gap-3 md:grid-cols-2">
                {(data?.abtests || []).map((t: Rec) => (
                  <ProofCard key={t.id}>
                    <p className="font-bold">{t.name}</p>
                    <p className="mt-1 text-sm">
                      {t.variantA.label}: {t.variantA.conversions}/{t.variantA.visitors} ({t.variantA.conversionRate}%) ·
                      {' '}{t.variantB.label}: {t.variantB.conversions}/{t.variantB.visitors} ({t.variantB.conversionRate}%)
                    </p>
                    <p className="mt-1 text-sm font-semibold" style={{ color: t.verdict === 'significant' ? '#14532d' : MUTED }}>
                      {t.verdict === 'significant'
                        ? `Significant difference (p=${t.pValue}) — leading variant ${t.winner === 'a' ? t.variantA.label : t.variantB.label}, lift ${t.liftPct}%. A human decides.`
                        : `Not enough data to call a winner (p=${t.pValue}). Leading so far is not a proven winner.`}
                    </p>
                    <p className="text-xs" style={{ color: MUTED }}>Method: {t.method}.</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      {(['a', 'b'] as const).map((v) => (
                        <div key={v} className="space-y-1">
                          <Field label={`Add ${v === 'a' ? t.variantA.label : t.variantB.label} visitors`}>
                            <input type="number" min="0" className={inputCls} value={abRecord[`${t.id}-${v}-visitors`] ?? ''}
                              onChange={(e) => setAbRecord({ ...abRecord, [`${t.id}-${v}-visitors`]: e.target.value })} />
                          </Field>
                          <Field label={`Add ${v === 'a' ? t.variantA.label : t.variantB.label} conversions`}>
                            <input type="number" min="0" className={inputCls} value={abRecord[`${t.id}-${v}-conversions`] ?? ''}
                              onChange={(e) => setAbRecord({ ...abRecord, [`${t.id}-${v}-conversions`]: e.target.value })} />
                          </Field>
                          <button type="button" className={btnGhost} disabled={!!busy} onClick={() => act(`ab-${t.id}-${v}`, async () => {
                            await run('abtest-record', {
                              id: t.id, variant: v,
                              visitors: Number(abRecord[`${t.id}-${v}-visitors`] || 0),
                              conversions: Number(abRecord[`${t.id}-${v}-conversions`] || 0),
                            });
                            return 'Recorded counts added. Verdict recomputed by the z-test.';
                          })}>Add recorded counts</button>
                        </div>
                      ))}
                    </div>
                    <button type="button" className={`${btnGhost} mt-2`} disabled={!!busy} onClick={() => act(`ab-del-${t.id}`, async () => {
                      await run('abtest-delete', { id: t.id }); return `Deleted A/B test “${t.name}”.`;
                    })}><Trash2 className="h-3.5 w-3.5" /> Delete test</button>
                  </ProofCard>
                ))}
              </div>
            </section>
          </section>
        )}

        {room === 'budget' && (
          <section aria-label="Planned effort" className="space-y-3">
            <p className="rounded-lg border px-3 py-2 text-sm font-medium" style={{ borderColor: LINE, background: CARD }}>
              Budget not open yet — planned effort only. {data?.effort?.plannedHours ?? 0}h planned · {data?.effort?.recordedHours ?? 0}h recorded across {campaigns.length} campaign{campaigns.length === 1 ? '' : 's'}.
              No money budget, spend or ROI is tracked here, and nothing can be bought.
            </p>
            {campaigns.length === 0 ? <Empty>No campaigns yet — effort attaches to a campaign record.</Empty> : (
              <div className="grid items-start gap-4 lg:grid-cols-2">
                <div className="space-y-2">
                  {campaigns.map((c) => {
                    const planned = c.effortPlannedHours || 0;
                    const pct = planned > 0 ? Math.min(100, (c.effortRecordedHours / planned) * 100) : 0;
                    return (
                      <ProofCard key={c.id} selected={c.id === selectedId} label={`Select ${c.name} for effort`} onClick={() => setSelectedId(c.id)}>
                        <p className="font-bold">{c.name} <span className="text-xs font-medium" style={{ color: MUTED }}>· {c.statusLine}</span></p>
                        <div className="mt-1.5 h-3 overflow-hidden rounded bg-[#e8e6df]" role="img"
                          aria-label={`${c.effortRecordedHours} hours recorded of ${planned || 'no'} planned`}>
                          <div className="h-full" style={{ width: `${pct}%`, background: COBALT }} />
                        </div>
                        <p className="mt-1 text-sm">
                          {c.effortRecordedHours}h recorded
                          {c.effortPlannedHours != null ? <> of {c.effortPlannedHours}h planned</> : <> · no planned effort recorded</>}
                        </p>
                        {c.effortEntries?.length > 0 && (
                          <ul className="mt-1 space-y-0.5 text-xs" style={{ color: MUTED }}>
                            {c.effortEntries.slice(-4).map((e: Rec) => (
                              <li key={e.id}>{fmtDate(e.date)} — {e.hours}h{e.note ? ` · ${e.note}` : ''}</li>
                            ))}
                          </ul>
                        )}
                      </ProofCard>
                    );
                  })}
                </div>
                <form className="grid gap-3 rounded-md border bg-[#fffdf6] p-4" style={{ borderColor: LINE }}
                  onSubmit={(e) => { e.preventDefault(); act('effort-save', async () => {
                    const r = await run('board-effort-record', { ...effortForm, campaignId: effortForm.campaignId || selected?.id, hours: Number(effortForm.hours) });
                    return `Recorded ${r.entry.hours}h of effort on ${fmtDate(r.entry.date)}. Effort only — no money moved.`;
                  }); }}>
                  <h3 className="text-base font-bold">Record effort hours</h3>
                  <Field label="Campaign">
                    <select required className={inputCls} value={effortForm.campaignId || selected?.id || ''}
                      onChange={(e) => setEffortForm({ ...effortForm, campaignId: e.target.value })}>
                      <option value="">Choose a campaign</option>
                      {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Hours worked"><input required type="number" min="0.25" max="24" step="0.25" className={inputCls} value={effortForm.hours ?? ''} onChange={(e) => setEffortForm({ ...effortForm, hours: e.target.value })} /></Field>
                    <Field label="Date worked"><input required type="date" max={todayStr()} className={inputCls} value={effortForm.date} onChange={(e) => setEffortForm({ ...effortForm, date: e.target.value })} /></Field>
                  </div>
                  <Field label="Note (optional)"><input className={inputCls} value={effortForm.note || ''} onChange={(e) => setEffortForm({ ...effortForm, note: e.target.value })} placeholder="What the time went on" /></Field>
                  <button type="submit" className={btnOutline} disabled={!!busy}><Check className="h-4 w-4" /> Record effort</button>
                  <p className="text-xs" style={{ color: MUTED }}>Planned hours are edited on the campaign record. Hours are your records — the board never converts them to money or ROI.</p>
                </form>
              </div>
            )}
          </section>
        )}

        <footer className="space-y-2 border-t pt-3" style={{ borderColor: LINE }}>
          <nav aria-label="Connected places" className="flex flex-wrap gap-2 text-sm">
            <Link href="/lenses/marketplace" className={btnGhost}><Store className="h-3.5 w-3.5" /> Marketplace listings</Link>
            <Link href="/lenses/calendar" className={btnGhost}><CalendarDays className="h-3.5 w-3.5" /> Calendar schedule</Link>
            <Link href="/lenses/studio" className={btnGhost}><PenTool className="h-3.5 w-3.5" /> Studio content</Link>
            <Link href="/lenses/docs" className={btnGhost}><FolderOpen className="h-3.5 w-3.5" /> Docs briefs</Link>
            <Link href="/lenses/analytics" className={btnGhost}><LineChart className="h-3.5 w-3.5" /> Analytics results</Link>
          </nav>
          <p className="text-xs" style={{ color: MUTED }}>
            Not on this board, by design: email/social sending, lead scoring, SEO audits, automation workflows and ROI/budget-pacing
            calculators stay unsurfaced here — nothing is sent, published or bought from the Campaign Board, and no per-person targeting exists.
            Scheduling asks Calendar for an event and says plainly when it is only a record.
          </p>
        </footer>
      </div>
    </div>
  );
}
