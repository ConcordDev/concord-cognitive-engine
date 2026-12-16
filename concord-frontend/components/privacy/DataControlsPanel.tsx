'use client';

/**
 * DataControlsPanel — the user-exercisable side of the privacy lens.
 *
 * Mounts seven OneTrust/Apple-Privacy parity surfaces, every one wired to a
 * real privacy-domain macro (no mock data anywhere):
 *   - DSAR handler          → dsarSubmit / dsarList / dsarAdvance
 *   - Per-lens sharing grid  → lensSharingGet / lensSharingSet
 *   - Privacy activity log   → accessLog / recordAccess
 *   - Download my data       → GET /api/account/export (own DTUs, chats, settings)
 *   - Cookie banner config   → cookieConfigGet / cookieConfigSet
 *   - Retention policy editor→ retentionGet / retentionSet
 *   - Data-flow map          → flowMap / flowRegister / flowToggle
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, lensRun } from '@/lib/api/client';
import { BOUNDS } from '@/lib/bounds';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { TimelineView, TreeDiagram } from '@/components/viz';
import type { TimelineEvent, TreeNode } from '@/components/viz';
import {
  FileSearch,
  SlidersHorizontal,
  ScrollText,
  Download,
  Cookie,
  Timer,
  Network,
  Loader2,
  Plus,
  RefreshCw,
  CheckCircle2,
  X,
  AlertTriangle,
  Trash2,
  Undo2,
} from 'lucide-react';

// Extracts the real backend error message from an axios rejection — same
// idiom as components/settings/AccountSecurityPanel.tsx#pickMessage.
function pickMessage(e: unknown): string {
  const ax = e as { response?: { data?: { error?: string; detail?: string } }; message?: string };
  return ax?.response?.data?.detail ?? ax?.response?.data?.error ?? ax?.message ?? 'request failed';
}

// ── Wire types ────────────────────────────────────────────────────────────

interface DsarRequest {
  id: string;
  kind: string;
  note: string;
  status: string;
  submittedAt: number;
  dueAt: number;
  resolvedAt: number | null;
  history: { status: string; at: number }[];
}
interface DsarListResult {
  requests: DsarRequest[];
  totalRequests: number;
  openCount: number;
  overdueCount: number;
}
interface LensShare { lensId: string; read: boolean; share: boolean }
interface LensSharingResult {
  lenses: LensShare[];
  readEnabled: number;
  shareEnabled: number;
}
interface AccessEvent {
  id: string;
  at: number;
  actor: string;
  actorKind: string;
  lensId: string;
  dataCategory: string;
  operation: string;
  // 'lens-action' = auto-recorded at macro dispatch (the common case now);
  // 'manual' = an explicit privacy.recordAccess call from another subsystem.
  source?: string;
  macro?: string;
}
interface AccessLogResult {
  events: AccessEvent[];
  totalEvents: number;
  byActor: Record<string, number>;
  byOperation: Record<string, number>;
}

export interface CollapsedAccessEvent extends AccessEvent {
  count: number;
}

/** Group repeated actor · operation · lens rows so a flood of "system · read" is one line. */
export function collapseAccessEvents(events: AccessEvent[]): CollapsedAccessEvent[] {
  const groups = new Map<string, CollapsedAccessEvent>();
  for (const e of events) {
    const key = `${e.actor}\0${e.operation}\0${e.lensId || ''}`;
    const prev = groups.get(key);
    if (!prev) {
      groups.set(key, { ...e, count: 1 });
    } else {
      prev.count += 1;
      if (e.at >= prev.at) {
        prev.at = e.at;
        prev.id = e.id;
        prev.dataCategory = e.dataCategory;
      }
    }
  }
  return [...groups.values()].sort((a, b) => b.at - a.at);
}
interface CookieCategory { enabled: boolean; locked: boolean }
interface CookieConfig {
  bannerEnabled: boolean;
  position: string;
  defaultState: string;
  categories: Record<string, CookieCategory>;
  consentString: string | null;
  updatedAt: number | null;
}
interface RetentionPolicy {
  category: string;
  windowDays: number;
  action: string;
  isDefault: boolean;
}
interface DataFlow {
  id: string;
  destination: string;
  destinationKind: string;
  dataCategory: string;
  direction: string;
  purpose: string;
  active: boolean;
}
interface FlowMapResult {
  flows: DataFlow[];
  graph: { nodes: { id: string; label: string; kind: string }[]; edges: unknown[] };
  outboundCount: number;
  inboundCount: number;
}

// ── Small shared bits ─────────────────────────────────────────────────────

function fmt(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

function SectionCard({
  icon: Icon,
  title,
  subtitle,
  children,
  action,
}: {
  icon: typeof FileSearch;
  title: string;
  subtitle: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="p-1.5 rounded-lg bg-neon-blue/15 border border-neon-blue/25">
            <Icon className="w-4 h-4 text-neon-blue" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">{title}</h3>
            <p className="text-xs text-gray-400">{subtitle}</p>
          </div>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

const STATUS_TONE: Record<string, string> = {
  received: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  in_review: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  rejected: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

// ── DSAR section ──────────────────────────────────────────────────────────

function DsarSection() {
  const [list, setList] = useState<DsarListResult | null>(null);
  const [kind, setKind] = useState('access');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const r = await lensRun<DsarListResult>('privacy', 'dsarList', {});
    if (r.data.ok && r.data.result) setList(r.data.result);
    else setError(r.data.error || 'failed to load requests');
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const submit = useCallback(async () => {
    if (!note.trim()) {
      setError('note required');
      return;
    }
    setBusy(true);
    setError(null);
    const r = await lensRun<{ totalRequests: number }>('privacy', 'dsarSubmit', { kind, note: note.trim() });
    if (r.data.ok) { setNote(''); await reload(); }
    else setError(r.data.error || 'submit failed');
    setBusy(false);
  }, [kind, note, reload]);

  const advance = useCallback(async (dsarId: string, status: string) => {
    const r = await lensRun('privacy', 'dsarAdvance', { dsarId, status });
    if (r.data.ok) await reload();
    else setError(r.data.error || 'advance failed');
  }, [reload]);

  // FIX-privacy-004: a filed request can now be removed (owner-scoped
  // server-side), behind the platform two-step confirm.
  const remove = useCallback(async (dsarId: string) => {
    const r = await lensRun('privacy', 'dsarDelete', { dsarId });
    if (r.data.ok) await reload();
    else setError(r.data.error || 'delete failed');
  }, [reload]);

  return (
    <SectionCard
      icon={FileSearch}
      title="Data Subject Requests (DSAR)"
      subtitle="Submit and track access, export, deletion and rectification requests."
      action={
        list ? (
          <div className="text-right text-xs">
            <span className="text-gray-400">{list.openCount} open</span>
            {list.overdueCount > 0 && (
              <span className="ml-2 text-rose-400">{list.overdueCount} overdue</span>
            )}
          </div>
        ) : null
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          className="bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white"
        >
          <option value="access">Access my data</option>
          <option value="export">Export my data</option>
          <option value="deletion">Delete my data</option>
          <option value="rectification">Rectify my data</option>
        </select>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Describe the request…"
          maxLength={BOUNDS.NOTE}
          className="flex-1 min-w-[180px] bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-gray-400"
        />
        <button
          onClick={submit}
          disabled={busy || !note.trim()}
          className="px-3 py-1.5 text-xs bg-neon-blue/15 border border-neon-blue/30 rounded-lg hover:bg-neon-blue/25 disabled:opacity-50 flex items-center gap-1.5 text-neon-blue"
        >
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
          Submit Request
        </button>
      </div>
      {error && <p className="text-xs text-rose-400">{error}</p>}
      {!note.trim() && !error && (
        <p className="text-[11px] text-gray-400">Add a note to submit your request. Notes are capped at 1000 characters.</p>
      )}
      <div className="space-y-1.5">
        {list?.requests.length === 0 && (
          <p className="text-xs text-gray-400">No requests yet.</p>
        )}
        {list?.requests.map((r) => (
          <div
            key={r.id}
            className="flex items-center justify-between gap-3 rounded-lg border border-white/5 bg-black/30 px-3 py-2"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-white capitalize">{r.kind}</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] border ${STATUS_TONE[r.status] || 'bg-gray-500/15 text-gray-300 border-gray-500/30'}`}
                >
                  {r.status.replace('_', ' ')}
                </span>
              </div>
              <p className="text-[10px] text-gray-400 truncate">
                Filed {fmt(r.submittedAt)} · due {fmt(r.dueAt)}
                {r.note ? ` · ${r.note}` : ''}
              </p>
            </div>
            <div className="flex gap-1 shrink-0 items-center">
              {r.status !== 'completed' && r.status !== 'rejected' && (
                <>
                  {r.status === 'received' && (
                    <button
                      onClick={() => advance(r.id, 'in_review')}
                      className="px-2 py-1 text-[10px] rounded bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                    >
                      Start review
                    </button>
                  )}
                  <button
                    onClick={() => advance(r.id, 'completed')}
                    className="px-2 py-1 text-[10px] rounded bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                  >
                    Complete
                  </button>
                  <button
                    onClick={() => advance(r.id, 'rejected')}
                    className="px-2 py-1 text-[10px] rounded bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                  >
                    Reject
                  </button>
                </>
              )}
              <StickyDeleteConfirm
                onConfirm={() => remove(r.id)}
                armAriaLabel={`Delete request ${r.id}`}
                confirmAriaLabel={`Confirm delete request ${r.id}`}
                armLabel="Delete"
                className="rounded px-2 py-1 text-[10px] text-slate-400 hover:bg-red-600/20 hover:text-red-300 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

// ── Per-lens sharing grid ─────────────────────────────────────────────────

function LensSharingSection() {
  const [data, setData] = useState<LensSharingResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const r = await lensRun<LensSharingResult>('privacy', 'lensSharingGet', {});
    if (r.data.ok && r.data.result) setData(r.data.result);
    else setError(r.data.error || 'failed to load sharing settings');
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const set = useCallback(
    async (lensId: string, patch: { read?: boolean; share?: boolean }) => {
      const r = await lensRun('privacy', 'lensSharingSet', { lensId, ...patch });
      if (r.data.ok) await reload();
      else setError(r.data.error || 'update failed');
    },
    [reload],
  );

  return (
    <SectionCard
      icon={SlidersHorizontal}
      title="Per-Lens Data Sharing"
      subtitle="Granular control of which lenses may read your data and share it onward."
      action={
        data ? (
          <p className="text-xs text-gray-400">
            {data.readEnabled} read · {data.shareEnabled} share
          </p>
        ) : null
      }
    >
      {error && <p className="text-xs text-rose-400">{error}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {data?.lenses.map((l) => (
          <div
            key={l.lensId}
            className="flex items-center justify-between gap-3 rounded-lg border border-white/5 bg-black/30 px-3 py-2"
          >
            <span className="text-xs font-medium text-white capitalize">{l.lensId}</span>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1 text-[10px] text-gray-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={l.read}
                  onChange={(e) => set(l.lensId, { read: e.target.checked })}
                  className="accent-neon-blue"
                />
                read
              </label>
              <label className="flex items-center gap-1 text-[10px] text-gray-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={l.share}
                  onChange={(e) => set(l.lensId, { share: e.target.checked })}
                  className="accent-neon-purple"
                />
                share
              </label>
            </div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

// ── Privacy activity log ──────────────────────────────────────────────────

const OP_TONE: Record<string, TimelineEvent['tone']> = {
  read: 'info',
  write: 'warn',
  share: 'bad',
  delete: 'bad',
};

function AccessLogSection() {
  const [data, setData] = useState<AccessLogResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const r = await lensRun<AccessLogResult>('privacy', 'accessLog', { limit: 100 });
    if (r.data.ok && r.data.result) setData(r.data.result);
    else setError(r.data.error || 'failed to load access log');
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const collapsed = useMemo(() => collapseAccessEvents(data?.events || []), [data]);

  const events: TimelineEvent[] = useMemo(
    () =>
      collapsed.map((e) => ({
        id: e.id,
        time: e.at,
        label: e.count > 1 ? `${e.actor} · ${e.operation} × ${e.count}` : `${e.actor} · ${e.operation}`,
        detail: `${e.dataCategory}${e.lensId ? ` (${e.lensId})` : ''}`,
        tone: OP_TONE[e.operation] || 'default',
      })),
    [collapsed],
  );

  return (
    <SectionCard
      icon={ScrollText}
      title="Privacy Activity Log"
      subtitle="Repeated reads are grouped. This is a lens-action log, not every backend data touch."
      action={
        <button
          onClick={reload}
          className="px-2 py-1 text-[10px] rounded bg-white/5 text-gray-400 hover:bg-white/10 flex items-center gap-1"
        >
          <RefreshCw className="w-3 h-3" /> Refresh
        </button>
      }
    >
      {error && <p className="text-xs text-rose-400">{error}</p>}
      {data && data.totalEvents === 0 ? (
        <p className="text-xs text-gray-400">No lens-action access recorded yet.</p>
      ) : (
        <>
          <TimelineView events={events} height={110} />
          <div className="flex flex-wrap gap-1.5 pt-1">
            {Object.entries(data?.byOperation || {}).map(([op, n]) => (
              <span
                key={op}
                className="px-1.5 py-0.5 rounded text-[10px] bg-white/5 text-gray-400"
              >
                {op}: {n}
              </span>
            ))}
          </div>
        </>
      )}
    </SectionCard>
  );
}

// ── Data export ───────────────────────────────────────────────────────────

interface AccountExportFile {
  dtus?: unknown[];
  chats?: unknown;
  sessions?: unknown;
  settings?: unknown;
  privacy?: unknown;
  user?: { id?: string; username?: string };
}

function DataExportSection() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const download = useCallback(async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const r = await api.get<AccountExportFile>('/api/account/export');
      const payload = r.data;
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.dtus)) {
        setError('Export did not include your DTUs.');
        return;
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `concord-data-export-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      const n = payload.dtus.length;
      setSaved(n === 1 ? '1 DTU' : `${n} DTUs`);
    } catch (e) {
      setError(pickMessage(e));
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <section className="rounded-xl border border-white/10 bg-white/[0.02] p-6">
      <p className="max-w-xl text-sm text-zinc-400">
        Your DTUs, chats, sessions, settings, and privacy choices. Nothing owned by the system or by someone else.
      </p>
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className="mt-5 inline-flex items-center gap-2 rounded-full bg-teal-400 px-5 py-2.5 text-sm font-medium text-black hover:bg-teal-300 disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
        Download my data
      </button>
      {error && <p className="mt-3 text-xs text-rose-400">{error}</p>}
      {saved && <p className="mt-3 text-xs text-zinc-400">Saved {saved}.</p>}
    </section>
  );
}

// ── Cookie / tracker banner config ────────────────────────────────────────

const COOKIE_CATS = ['essential', 'functional', 'analytics', 'advertising'] as const;

function CookieConfigSection() {
  const [cfg, setCfg] = useState<CookieConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const r = await lensRun<{ config: CookieConfig }>('privacy', 'cookieConfigGet', {});
      if (r.data.ok && r.data.result) setCfg(r.data.result.config);
      else setError(r.data.error || 'failed to load cookie config');
    })();
  }, []);

  const save = useCallback(async () => {
    if (!cfg) return;
    setBusy(true);
    setError(null);
    const r = await lensRun<{ config: CookieConfig }>('privacy', 'cookieConfigSet', {
      config: cfg,
    });
    if (r.data.ok && r.data.result) {
      setCfg(r.data.result.config);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } else setError(r.data.error || 'save failed');
    setBusy(false);
  }, [cfg]);

  if (!cfg) {
    return (
      <SectionCard
        icon={Cookie}
        title="Cookie & Tracker Consent Banner"
        subtitle="Configure the consent surface shown to visitors."
      >
        <p className="text-xs text-gray-400">{error || 'Loading…'}</p>
      </SectionCard>
    );
  }

  return (
    <SectionCard
      icon={Cookie}
      title="Cookie & Tracker Consent Banner"
      subtitle="Configure the consent surface shown to visitors."
      action={
        <button
          onClick={save}
          disabled={busy}
          className="px-3 py-1.5 text-xs bg-neon-blue/15 border border-neon-blue/30 rounded-lg hover:bg-neon-blue/25 disabled:opacity-50 flex items-center gap-1.5 text-neon-blue"
        >
          {busy ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : saved ? (
            <CheckCircle2 className="w-3 h-3" />
          ) : null}
          {saved ? 'Saved' : 'Save Banner'}
        </button>
      }
    >
      {error && <p className="text-xs text-rose-400">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <label className="flex items-center gap-1.5 text-xs text-gray-300">
          <input
            type="checkbox"
            checked={cfg.bannerEnabled}
            onChange={(e) => setCfg({ ...cfg, bannerEnabled: e.target.checked })}
            className="accent-neon-blue"
          />
          Banner enabled
        </label>
        <select
          value={cfg.position}
          onChange={(e) => setCfg({ ...cfg, position: e.target.value })}
          className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white"
        >
          <option value="top">Top</option>
          <option value="bottom">Bottom</option>
          <option value="modal">Modal</option>
        </select>
        <select
          value={cfg.defaultState}
          onChange={(e) => setCfg({ ...cfg, defaultState: e.target.value })}
          className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white"
        >
          <option value="opt_in">Opt-in default</option>
          <option value="opt_out">Opt-out default</option>
        </select>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {COOKIE_CATS.map((c) => {
          const cat = cfg.categories[c];
          return (
            <label
              key={c}
              className={`flex items-center justify-between gap-2 rounded-lg border border-white/5 bg-black/30 px-3 py-2 text-xs ${cat.locked ? 'opacity-70' : 'cursor-pointer'}`}
            >
              <span className="capitalize text-white">{c}</span>
              <input
                type="checkbox"
                checked={cat.enabled}
                disabled={cat.locked}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    categories: {
                      ...cfg.categories,
                      [c]: { ...cat, enabled: e.target.checked },
                    },
                  })
                }
                className="accent-neon-blue"
              />
            </label>
          );
        })}
      </div>
      {cfg.consentString && (
        <p className="text-[10px] text-gray-400 font-mono">
          consent string: {cfg.consentString}
        </p>
      )}
    </SectionCard>
  );
}

// ── Retention policy editor ───────────────────────────────────────────────

// FIX-privacy-002: the days field is a draft, not a per-keystroke wire to
// the server. Text edits stay local; a value commits only when it is a
// whole number inside 0–3650. Out-of-range text is never sent (the old
// path sent it and the server silently clamped it to the max, so a
// typed value could land as 3650 with no sign) — it shows the range
// inline instead, and leaving the field restores the saved value.
function RetentionDaysInput({
  policy,
  onCommit,
}: {
  policy: RetentionPolicy;
  onCommit: (days: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const shown = text ?? String(policy.windowDays);
  return (
    <span className="flex flex-col">
      <input
        type="number"
        min={0}
        max={3650}
        aria-label={`${policy.category} window days`}
        value={shown}
        onChange={(e) => {
          const v = e.target.value;
          setText(v);
          if (v.trim() === '') { setInvalid(false); return; }
          const n = Number(v);
          if (Number.isInteger(n) && n >= 0 && n <= 3650) {
            setInvalid(false);
            if (n !== policy.windowDays) onCommit(n);
          } else {
            setInvalid(true);
          }
        }}
        onBlur={() => {
          if (text !== null && (text.trim() === '' || invalid)) {
            setText(null);
            setInvalid(false);
          }
        }}
        className="w-16 bg-black/40 border border-white/10 rounded px-1.5 py-1 text-xs text-white"
      />
      {invalid && (
        <span className="text-[9px] text-rose-400">enter 0–3650 days</span>
      )}
    </span>
  );
}

function RetentionSection() {
  const [policies, setPolicies] = useState<RetentionPolicy[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const r = await lensRun<{ policies: RetentionPolicy[] }>('privacy', 'retentionGet', {});
    if (r.data.ok && r.data.result) setPolicies(r.data.result.policies);
    else setError(r.data.error || 'failed to load retention policies');
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const update = useCallback(
    async (category: string, patch: { windowDays?: number; action?: string }) => {
      const cur = policies.find((p) => p.category === category);
      const r = await lensRun('privacy', 'retentionSet', {
        category,
        windowDays: patch.windowDays ?? cur?.windowDays ?? 0,
        action: patch.action ?? cur?.action ?? 'delete',
      });
      if (r.data.ok) {
        // FIX-privacy-002: apply the saved policy locally instead of
        // reloading the whole list — the reload used to land mid-typing
        // and overwrite the field with a stale value.
        const saved = (r.data.result || {}) as { windowDays?: number; action?: string };
        setPolicies((prev) =>
          prev.map((p) =>
            p.category === category
              ? { ...p, windowDays: saved.windowDays ?? patch.windowDays ?? p.windowDays, action: saved.action ?? patch.action ?? p.action, isDefault: false }
              : p,
          ),
        );
        setError(null);
      } else setError(r.data.error || 'update failed');
    },
    [policies],
  );

  return (
    <SectionCard
      icon={Timer}
      title="Retention Policy Editor"
      subtitle="Auto-expire data categories after a chosen window."
    >
      {error && <p className="text-xs text-rose-400">{error}</p>}
      <div className="space-y-1.5">
        {policies.map((p) => (
          <div
            key={p.category}
            className="flex items-center justify-between gap-3 rounded-lg border border-white/5 bg-black/30 px-3 py-2"
          >
            <span className="text-xs text-white">
              {p.category.replace(/_/g, ' ')}
              {p.isDefault && (
                <span className="ml-1.5 text-[9px] text-gray-400">(default)</span>
              )}
            </span>
            <div className="flex items-center gap-2">
              <RetentionDaysInput policy={p} onCommit={(days) => update(p.category, { windowDays: days })} />
              <span className="text-[10px] text-gray-400">days</span>
              <select
                aria-label={`${p.category} action`}
                value={p.action}
                onChange={(e) => update(p.category, { action: e.target.value })}
                className="bg-black/40 border border-white/10 rounded px-1.5 py-1 text-xs text-white"
              >
                <option value="delete">delete</option>
                <option value="anonymize">anonymize</option>
                <option value="archive">archive</option>
              </select>
            </div>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-gray-400">0 days = keep forever.</p>
    </SectionCard>
  );
}

// ── Third-party data-flow map ─────────────────────────────────────────────

function FlowMapSection() {
  const [data, setData] = useState<FlowMapResult | null>(null);
  const [destination, setDestination] = useState('');
  const [direction, setDirection] = useState('outbound');
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const r = await lensRun<FlowMapResult>('privacy', 'flowMap', {});
    if (r.data.ok && r.data.result) setData(r.data.result);
    else setError(r.data.error || 'failed to load flow map');
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const register = useCallback(async () => {
    if (!destination.trim()) return;
    const r = await lensRun('privacy', 'flowRegister', { destination, direction });
    if (r.data.ok) { setDestination(''); await reload(); }
    else setError(r.data.error || 'register failed');
  }, [destination, direction, reload]);

  // FIX-privacy-004: a registered flow can now be removed (owner-scoped
  // server-side), behind the platform two-step confirm.
  const remove = useCallback(async (flowId: string) => {
    const r = await lensRun('privacy', 'flowDelete', { flowId });
    if (r.data.ok) await reload();
    else setError(r.data.error || 'delete failed');
  }, [reload]);

  const toggle = useCallback(
    async (flowId: string, active: boolean) => {
      const r = await lensRun('privacy', 'flowToggle', { flowId, active });
      if (r.data.ok) await reload();
      else setError(r.data.error || 'toggle failed');
    },
    [reload],
  );

  const tree: TreeNode[] = useMemo(() => {
    if (!data) return [];
    const outbound = data.flows.filter((f) => f.direction === 'outbound');
    const inbound = data.flows.filter((f) => f.direction === 'inbound');
    // FIX-strategic-adds-003: the header counts ACTIVE flows (the server
    // counts f.active) while the branches counted every flow, so the text
    // and the visual disagreed about how many items exist. Branch labels
    // now carry the same active count as the header, and paused flows in
    // the tree say so.
    const branch = (label: string, flows: DataFlow[]): TreeNode => ({
      id: label,
      label: `${label} (${flows.filter((f) => f.active).length} active${flows.some((f) => !f.active) ? ` · ${flows.length} total` : ''})`,
      tone: 'info',
      children: flows.map((f) => ({
        id: f.id,
        label: f.destination,
        detail: `${f.dataCategory} · ${f.purpose}${f.active ? '' : ' · paused'}`,
        tone: f.active ? 'warn' : 'default',
      })),
    });
    return [
      {
        id: 'you',
        label: 'Your data',
        tone: 'good',
        children: [branch('Outbound', outbound), branch('Inbound', inbound)],
      },
    ];
  }, [data]);

  return (
    <SectionCard
      icon={Network}
      title="Third-Party Data-Flow Map"
      subtitle="Visualize where your data leaves the platform via federation."
      action={
        data ? (
          <p className="text-xs text-gray-400">
            {data.outboundCount} out · {data.inboundCount} in
          </p>
        ) : null
      }
    >
      {error && <p className="text-xs text-rose-400">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          placeholder="Federation peer / destination…"
          maxLength={96}
          className="flex-1 min-w-[160px] bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-gray-400"
        />
        <select
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
          className="bg-black/40 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white"
        >
          <option value="outbound">Outbound</option>
          <option value="inbound">Inbound</option>
        </select>
        <button
          onClick={register}
          className="px-3 py-1.5 text-xs bg-neon-blue/15 border border-neon-blue/30 rounded-lg hover:bg-neon-blue/25 flex items-center gap-1.5 text-neon-blue"
        >
          <Plus className="w-3 h-3" /> Register Flow
        </button>
      </div>
      {!data && !error ? (
        // FIX-strategic-adds-003: before the first answer arrives the tree
        // used to announce "No tree to display yet" — an empty claim made
        // while the data was still loading. Say it is loading instead.
        <p className="text-xs text-gray-400">Loading your data flows…</p>
      ) : data && data.flows.length === 0 ? (
        <p className="text-xs text-gray-400">No data flows registered yet.</p>
      ) : (
        <>
          <TreeDiagram root={tree} />
          <p className="text-[10px] text-gray-400">These flows live in your account&rsquo;s Data Controls and are shared across lenses — a flow registered from another lens appears here too.</p>
          <div className="space-y-1 pt-1">
            {data?.flows.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-white/5 bg-black/30 px-3 py-1.5"
              >
                <span className="text-[11px] text-gray-300 truncate">
                  {f.direction === 'outbound' ? '→ ' : '← '}
                  {f.destination}
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => toggle(f.id, !f.active)}
                    className={`px-2 py-0.5 rounded text-[10px] flex items-center gap-1 ${f.active ? 'bg-amber-500/15 text-amber-300' : 'bg-gray-500/15 text-gray-400'}`}
                  >
                    {f.active ? <CheckCircle2 className="w-3 h-3" /> : <X className="w-3 h-3" />}
                    {f.active ? 'active' : 'paused'}
                  </button>
                  <StickyDeleteConfirm
                    onConfirm={() => remove(f.id)}
                    armAriaLabel={`Delete flow to ${f.destination}`}
                    confirmAriaLabel={`Confirm delete flow to ${f.destination}`}
                    armLabel="Delete"
                    className="rounded px-2 py-0.5 text-[10px] text-slate-400 hover:bg-red-600/20 hover:text-red-300 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </SectionCard>
  );
}

// ── Real account deletion ────────────────────────────────────────────────
//
// The DSAR "deletion" request above (DsarSection, kind:'deletion') is a
// pure status-tracker — advancing it to "completed" does not touch any real
// user data (see docs/PRIVACY_DSAR_DELETION_INVESTIGATION.md). The REAL,
// executable deletion pipeline is a separate system: `POST /api/account/delete`
// → server/lib/account-lifecycle.js#requestAccountDeletion. This section is
// the "start real account deletion" link the investigation recommended
// (Option 4) instead of silently auto-triggering it from a DSAR status
// change: the requester explicitly comes here, types the exact confirmation
// phrase the real route requires, and sees the REAL response — including the
// honest 90-day balance-forfeit warning verbatim — never a fabricated
// "deleted" message.
const DELETE_CONFIRM_PHRASE = 'DELETE_MY_ACCOUNT';

interface DeletionResult {
  ok: boolean;
  scheduled?: boolean;
  deletedImmediately?: boolean;
  balance?: number;
  forfeitDate?: string;
  graceDays?: number;
  detail?: string;
  error?: string;
}

function AccountDeletionSection() {
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState<'delete' | 'cancel' | null>(null);
  const [result, setResult] = useState<DeletionResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await api.get<{ ok?: boolean; scheduled?: boolean; balance?: number; forfeitDate?: string }>('/api/account/deletion');
        if (cancelled || !r.data?.scheduled) return;
        setResult({
          ok: true,
          scheduled: true,
          balance: r.data.balance,
          forfeitDate: r.data.forfeitDate,
          detail: 'Deletion is scheduled. You can cancel until it runs.',
        });
      } catch {
        /* no pending deletion, or the status route is unreachable */
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const canDelete = confirmText === DELETE_CONFIRM_PHRASE;

  const startDeletion = useCallback(async () => {
    if (!canDelete) return;
    setBusy('delete');
    setError(null);
    setResult(null);
    try {
      const r = await api.post<DeletionResult>('/api/account/delete', {
        confirm: DELETE_CONFIRM_PHRASE,
      });
      setResult(r.data);
      if (r.data.ok) setConfirmText('');
    } catch (e) {
      setError(pickMessage(e));
    } finally {
      setBusy(null);
    }
  }, [canDelete]);

  const cancelDeletion = useCallback(async () => {
    setBusy('cancel');
    setError(null);
    try {
      const r = await api.post<{ ok: boolean; cancelled?: boolean; error?: string }>(
        '/api/account/cancel-deletion',
        {},
      );
      if (r.data.ok) {
        setResult(null);
      } else {
        setError(r.data.error || 'no pending deletion to cancel');
      }
    } catch (e) {
      setError(pickMessage(e));
    } finally {
      setBusy(null);
    }
  }, []);

  return (
    <SectionCard
      icon={AlertTriangle}
      title="Account Deletion"
      subtitle="Scheduled, then cancellable. Not applied the moment you confirm."
    >
      {error && <p className="text-xs text-rose-400">{error}</p>}

      {!result?.scheduled && !result?.deletedImmediately && (
        <div className="space-y-2">
          <p className="text-[11px] text-gray-400">
            Confirming schedules deletion. You have 7 days to cancel. A wallet balance
            extends that to 90 days so you can withdraw first. Cited content and financial
            records are anonymized where the law requires them to be kept. Nothing is
            removed until the window ends.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={`Type ${DELETE_CONFIRM_PHRASE} to confirm`}
              className="flex-1 min-w-[220px] bg-black/40 border border-rose-500/30 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-gray-400 font-mono"
            />
            <button
              onClick={startDeletion}
              disabled={!canDelete || busy !== null}
              className="px-3 py-1.5 text-xs bg-rose-500/15 border border-rose-500/30 rounded-lg hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:hover:bg-rose-500/15 flex items-center gap-1.5 text-rose-300"
            >
              {busy === 'delete' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
              Schedule account deletion
            </button>
          </div>
        </div>
      )}

      {result && result.ok && result.scheduled && (
        <div className="space-y-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
          {result.scheduled && (
            <>
              <p className="text-xs text-amber-300 font-medium">Deletion scheduled — not deleted yet.</p>
              <p className="text-[11px] text-gray-300">{result.detail}</p>
              <p className="text-[10px] text-gray-400">
                {result.graceDays ? `${result.graceDays} days` : 'Grace window'}
                {typeof result.balance === 'number' ? ` · balance ${result.balance} CC` : ''}
                {' · runs '}
                {fmt(result.forfeitDate ? Date.parse(result.forfeitDate.replace(' ', 'T')) : null)}
              </p>
              <button
                onClick={cancelDeletion}
                disabled={busy !== null}
                className="px-3 py-1.5 text-xs bg-white/5 border border-white/10 rounded-lg hover:bg-white/10 disabled:opacity-40 flex items-center gap-1.5 text-gray-300"
              >
                {busy === 'cancel' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Undo2 className="w-3 h-3" />}
                Cancel Scheduled Deletion
              </button>
            </>
          )}
          {result.deletedImmediately && (
            <p className="text-xs text-emerald-300 font-medium">
              Account deleted. This cannot be undone.
            </p>
          )}
        </div>
      )}

      {result && !result.ok && (
        <p className="text-xs text-rose-400">{result.detail || result.error || 'deletion request failed'}</p>
      )}
    </SectionCard>
  );
}

// ── Panel ─────────────────────────────────────────────────────────────────

type ControlTab = 'data' | 'requests' | 'sharing' | 'flows';

const CONTROL_TABS: { id: ControlTab; label: string }[] = [
  { id: 'data', label: 'Your data' },
  { id: 'requests', label: 'Requests' },
  { id: 'sharing', label: 'Sharing' },
  { id: 'flows', label: 'Flows' },
];

export function DataControlsPanel() {
  const [tab, setTab] = useState<ControlTab>('data');

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Data controls" className="flex gap-1 border-b border-white/10">
        {CONTROL_TABS.map((t) => {
          const selected = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setTab(t.id)}
              className={`px-3 py-2 text-sm ${selected ? 'border-b-2 border-teal-400 text-white' : 'text-zinc-400 hover:text-zinc-300'}`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'data' && (
        <div className="space-y-6">
          <DataExportSection />
          <AccountDeletionSection />
          <details className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3">
            <summary className="cursor-pointer text-sm text-zinc-300">Activity log</summary>
            <div className="pt-3">
              <AccessLogSection />
            </div>
          </details>
        </div>
      )}

      {tab === 'requests' && <DsarSection />}
      {tab === 'sharing' && <LensSharingSection />}
      {tab === 'flows' && (
        <div className="space-y-4">
          <FlowMapSection />
          <CookieConfigSection />
          <RetentionSection />
        </div>
      )}
    </div>
  );
}
