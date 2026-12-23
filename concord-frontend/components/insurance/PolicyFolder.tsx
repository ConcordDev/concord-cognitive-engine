'use client';

/**
 * Insurance — The Policy Folder (approved look, Ramaj 2026-12-22).
 *
 * Money is OFF and advice is off. This folder shows what the user has
 * recorded: policies with recorded periods, document records, claim
 * records with a user-marked checklist, and renewal dates. Concord does
 * not sell insurance, quote prices, recommend cover, determine whether
 * an event is covered, file claims, or predict payouts. Empty fields
 * stay unrecorded; status derives from recorded dates; a hatched
 * timeline segment means "No cover recorded here — check your
 * documents", never a coverage determination.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Shield, Car, Home, HeartPulse, Plane, PawPrint, Briefcase, Umbrella,
  KeyRound, FileQuestion, FolderOpen, ClipboardList, Paperclip,
  CalendarClock, Search, Plus, X, Download, Bell, CalendarDays, Wallet,
  BookOpen, Check, Trash2, Loader2, AlertTriangle, ChevronLeft,
  ChevronRight, FileText, Users, Receipt,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';

type Room = 'cover' | 'policies' | 'claims' | 'documents' | 'renewals';
const ROOMS: { id: Room; label: string; icon: typeof Shield }[] = [
  { id: 'policies', label: 'Policies', icon: FileText },
  { id: 'cover', label: 'Cover', icon: Shield },
  { id: 'claims', label: 'Claims', icon: ClipboardList },
  { id: 'documents', label: 'Documents', icon: Paperclip },
  { id: 'renewals', label: 'Renewals', icon: CalendarClock },
];

const TEAL = '#0f5e63';
const TEAL_DARK = '#0a4449';
const INK = '#173a3d';
const CREAM = '#f7f1e1';
const PAPER = '#fffdf6';
const MANILA = '#e9d9ae';
const MANILA_DARK = '#d9c48c';
const AMBER = '#e8a33d';
const MUTED = '#6d6a58';

type Rec = Record<string, any>;

const KIND_META: Record<string, { label: string; icon: typeof Shield }> = {
  auto: { label: 'Auto', icon: Car },
  home: { label: 'Home', icon: Home },
  health: { label: 'Health', icon: HeartPulse },
  life: { label: 'Life', icon: Shield },
  umbrella: { label: 'Umbrella', icon: Umbrella },
  renters: { label: 'Renters', icon: KeyRound },
  pet: { label: 'Pet', icon: PawPrint },
  travel: { label: 'Travel', icon: Plane },
  business: { label: 'Business', icon: Briefcase },
};
const kindLabel = (k: unknown) => (k && KIND_META[String(k)] ? KIND_META[String(k)].label : 'Type not recorded');
const KindIcon = ({ kind, size = 18 }: { kind: unknown; size?: number }) => {
  const Icon = (kind && KIND_META[String(kind)]?.icon) || FileQuestion;
  return <Icon size={size} aria-hidden />;
};

const STATUS_META: Record<string, { label: string; bg: string; fg: string }> = {
  active: { label: 'Active recorded', bg: '#dcefe4', fg: '#14532d' },
  expired: { label: 'Recorded period ended', bg: '#f6e3e0', fg: '#8c2f26' },
  not_yet_started: { label: 'Not yet started', bg: '#e3e9f6', fg: '#274690' },
  dates_unrecorded: { label: 'Dates not recorded', bg: '#efe8d2', fg: '#6d5a1e' },
  lapsed: { label: 'Lapsed (you recorded)', bg: '#f6e3e0', fg: '#8c2f26' },
  cancelled: { label: 'Cancelled (you recorded)', bg: '#e8e4da', fg: '#57534a' },
  pending: { label: 'Pending (you recorded)', bg: '#efe8d2', fg: '#6d5a1e' },
};
function StatusChip({ status }: { status: unknown }) {
  const m = STATUS_META[String(status)] || STATUS_META.dates_unrecorded;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={{ background: m.bg, color: m.fg }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: m.fg }} aria-hidden />
      {m.label}
    </span>
  );
}

const SOURCE_LABEL: Record<string, string> = {
  recorded_here: 'Recorded here',
  on_your_computer: 'On your computer',
  linked: 'Linked record',
  uploaded_record: 'Uploaded record',
};

const fmtDate = (d: unknown) => {
  if (!d || typeof d !== 'string') return 'not recorded';
  const dt = new Date(`${d}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const money = (n: unknown) => (n == null || n === ''
  ? 'not recorded'
  : `$${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
function daysLabel(days: number | null | undefined, verb = 'Renews') {
  if (days == null) return 'Renewal date not recorded';
  if (days === 0) return `${verb} today`;
  if (days === 1) return `${verb} tomorrow`;
  if (days > 1) return `${verb} in ${days} days`;
  if (days === -1) return 'Renewal date passed yesterday';
  return `Renewal date passed ${Math.abs(days)} days ago`;
}

async function run<T = any>(action: string, input: Rec = {}, domain = 'insurance'): Promise<T> {
  const res = await lensRun<T>(domain, action, input);
  const d = res.data as any;
  if (!d?.ok) throw new Error(d?.message || d?.error || `${action} failed`);
  return d.result as T;
}

const inputCls = 'w-full min-w-0 rounded-lg border border-[#d8cba3] bg-white px-3 py-2 text-sm text-[#173a3d] outline-none transition-shadow focus:border-[#0f5e63] focus:ring-2 focus:ring-[#0f5e63]/20';
const btnTeal = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnAmber = 'inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-bold text-[#3d2c05] shadow-sm transition hover:brightness-105 active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnGhost = 'inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border border-[#d8cba3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#173a3d] transition hover:bg-[#f7f1e1] active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>{label}</span>
      {children}
    </label>
  );
}
function Card({ title, sub, children, right }: { title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl border border-[#e2d5ae] p-4 shadow-[0_1px_2px_rgba(23,58,61,0.06),0_10px_30px_-18px_rgba(23,58,61,0.35)]" style={{ background: PAPER }}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold" style={{ color: INK }}>{title}</h2>
          {sub && <p className="mt-0.5 text-xs" style={{ color: MUTED }}>{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-[#d8cba3] bg-[#f7f1e1] px-3 py-4 text-sm" style={{ color: MUTED }}>{children}</p>;
}

/* ── Cover timeline ───────────────────────────────────────────────────
   One row per policy type. Solid = a recorded period (effective →
   renewal) clipped to the shown year. Hatched = no recorded period
   there ("No cover recorded here — check your documents"). A future
   first start is pale "not yet started", never a gap. Diamond =
   recorded renewal date. Today line uses the server's today, and the
   countdown beside it is computed from that same date. */
function CoverTimeline({ policies, year, today }: { policies: Rec[]; year: number; today: string }) {
  const start = Date.parse(`${year}-01-01T00:00:00Z`);
  const end = Date.parse(`${year + 1}-01-01T00:00:00Z`);
  const span = end - start;
  const pct = (t: number) => Math.min(100, Math.max(0, ((t - start) / span) * 100));
  const todayT = Date.parse(`${today}T00:00:00Z`);
  const groups = useMemo(() => {
    const m = new Map<string, Rec[]>();
    for (const p of policies) {
      const k = p.kind || 'not_recorded';
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(p);
    }
    return [...m.entries()].sort((a, b) => kindLabel(a[0]).localeCompare(kindLabel(b[0])));
  }, [policies]);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  if (!policies.length) {
    return <Empty>No policies recorded yet. Add a policy record with its recorded dates and it will appear here as a solid bar. Nothing is pulled from an insurer.</Empty>;
  }
  return (
    <div className="min-w-0">
      <div className="relative ml-[118px] hidden h-5 sm:block" aria-hidden>
        {months.map((m, i) => (
          <span key={m} className="absolute -translate-x-1/2 text-[11px]" style={{ left: `${pct(Date.parse(`${year}-${String(i + 1).padStart(2, '0')}-15T00:00:00Z`))}%`, color: MUTED }}>{m}</span>
        ))}
      </div>
      <div className="space-y-3">
        {groups.map(([kind, rows]) => {
          const intervals = rows
            .filter((p) => p.effectiveDate && p.renewalDate)
            .map((p) => ({
              from: Math.max(start, Date.parse(`${p.effectiveDate}T00:00:00Z`)),
              to: Math.min(end, Date.parse(`${p.renewalDate}T00:00:00Z`)),
              rawFrom: Date.parse(`${p.effectiveDate}T00:00:00Z`),
              rawTo: Date.parse(`${p.renewalDate}T00:00:00Z`),
              p,
            }))
            .filter((i) => i.to > i.from)
            .sort((a, b) => a.from - b.from);
          const merged: { from: number; to: number }[] = [];
          for (const i of intervals) {
            const last = merged[merged.length - 1];
            if (last && i.from <= last.to) last.to = Math.max(last.to, i.to);
            else merged.push({ from: i.from, to: i.to });
          }
          const gaps: { from: number; to: number; future: boolean }[] = [];
          if (merged.length) {
            if (merged[0].from > start) {
              gaps.push({ from: start, to: merged[0].from, future: merged[0].from > todayT });
            }
            for (let i = 1; i < merged.length; i++) {
              if (merged[i].from > merged[i - 1].to) gaps.push({ from: merged[i - 1].to, to: merged[i].from, future: false });
            }
            if (merged[merged.length - 1].to < end) {
              gaps.push({ from: merged[merged.length - 1].to, to: end, future: false });
            }
          }
          const undated = rows.filter((p) => !p.effectiveDate || !p.renewalDate);
          const rawIntervals = rows
            .filter((p) => p.effectiveDate && p.renewalDate)
            .map((p) => ({ from: Date.parse(`${p.effectiveDate}T00:00:00Z`), to: Date.parse(`${p.renewalDate}T00:00:00Z`), p }));
          const outside = merged.length === 0 && rawIntervals.length > 0
            ? (Math.min(...rawIntervals.map((i) => i.from)) >= end
              ? { future: true, label: `Not yet started — recorded start ${fmtDate(rawIntervals.sort((a, b) => a.from - b.from)[0].p.effectiveDate)}` }
              : { future: false, label: 'No cover recorded here — check your documents' })
            : null;
          return (
            <div key={kind} className="flex min-w-0 items-start gap-2">
              <div className="flex w-[110px] shrink-0 items-center gap-1.5 pt-1 text-sm font-semibold" style={{ color: INK }}>
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={{ background: '#e6efec', color: TEAL }}>
                  <KindIcon kind={kind === 'not_recorded' ? null : kind} size={16} />
                </span>
                <span className="min-w-0 leading-tight">{kindLabel(kind === 'not_recorded' ? null : kind)}</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="relative h-9 overflow-hidden rounded-lg border border-[#e2d5ae] bg-[#fbf6e7]"
                  role="img"
                  aria-label={`${kindLabel(kind === 'not_recorded' ? null : kind)}: ${rows.map((p) => `${p.carrier} ${p.policyNumber}, recorded ${fmtDate(p.effectiveDate)} to ${fmtDate(p.renewalDate)}`).join('; ')}`}>
                  {months.map((m, i) => (
                    <span key={m} aria-hidden className="absolute top-0 h-full w-px bg-[#e8dcba]"
                      style={{ left: `${pct(Date.parse(`${year}-${String(i + 1).padStart(2, '0')}-01T00:00:00Z`))}%` }} />
                  ))}
                  {outside && (
                    <div className="absolute top-1 right-0 bottom-1 left-0 rounded-md"
                      style={{
                        background: outside.future
                          ? 'repeating-linear-gradient(45deg,#e3e9f6 0 5px,#f2f5fc 5px 10px)'
                          : 'repeating-linear-gradient(45deg,#f0dfae 0 5px,#faf0d2 5px 10px)',
                        border: `1px solid ${outside.future ? '#b9c6e4' : MANILA_DARK}`,
                      }}
                      title={outside.label}>
                      <span className="flex h-full items-center justify-center px-1 text-center text-[10px] leading-tight font-medium"
                        style={{ color: outside.future ? '#274690' : '#6d5a1e' }}>{outside.label}</span>
                    </div>
                  )}
                  {gaps.map((g, i) => (
                    <div key={`g${i}`} className="absolute top-1 bottom-1 rounded-md"
                      style={{
                        left: `${pct(g.from)}%`, width: `${Math.max(0.5, pct(g.to) - pct(g.from))}%`,
                        background: g.future
                          ? 'repeating-linear-gradient(45deg,#e3e9f6 0 5px,#f2f5fc 5px 10px)'
                          : 'repeating-linear-gradient(45deg,#f0dfae 0 5px,#faf0d2 5px 10px)',
                        border: `1px solid ${g.future ? '#b9c6e4' : MANILA_DARK}`,
                      }}
                      title={g.future ? 'Not yet started — recorded start is in the future' : 'No cover recorded here — check your documents'}>
                      {pct(g.to) - pct(g.from) > 22 && (
                        <span className="flex h-full items-center justify-center px-1 text-center text-[10px] leading-tight font-medium" style={{ color: g.future ? '#274690' : '#6d5a1e' }}>
                          {g.future ? 'Not yet started' : 'No cover recorded here — check your documents'}
                        </span>
                      )}
                    </div>
                  ))}
                  {merged.map((seg, i) => (
                    <div key={`s${i}`} className="absolute top-1 bottom-1 rounded-md"
                      style={{ left: `${pct(seg.from)}%`, width: `${Math.max(0.5, pct(seg.to) - pct(seg.from))}%`, background: `linear-gradient(180deg, ${TEAL}, ${TEAL_DARK})` }}
                      title="Cover recorded for this period" />
                  ))}
                  {rows.filter((p) => p.renewalDate).map((p) => {
                    const t = Date.parse(`${p.renewalDate}T00:00:00Z`);
                    if (t < start || t > end) return null;
                    return (
                      <span key={p.id} aria-hidden className="absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 bg-white"
                        style={{ left: `${pct(t)}%`, borderColor: TEAL }}
                        title={`Renewal date recorded: ${fmtDate(p.renewalDate)} (${p.carrier} ${p.policyNumber})`} />
                    );
                  })}
                  {todayT >= start && todayT <= end && (
                    <span aria-hidden className="absolute top-0 z-10 h-full border-l-2 border-dashed border-[#c2543a]"
                      style={{ left: `${pct(todayT)}%` }} />
                  )}
                </div>
                {undated.length > 0 && (
                  <p className="mt-1 text-[11px]" style={{ color: MUTED }}>
                    {undated.map((p) => `${p.carrier} ${p.policyNumber}`).join(', ')}: dates not recorded — add the recorded start and renewal dates to place {undated.length === 1 ? 'it' : 'them'} on the timeline. No bar is invented.
                  </p>
                )}
                {gaps.some((g) => !g.future && pct(g.to) - pct(g.from) <= 22) && (
                  <p className="mt-1 text-[11px]" style={{ color: '#6d5a1e' }}>Hatched: no cover recorded here — check your documents.</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: MUTED }}>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm" style={{ background: TEAL }} /> Solid = cover recorded</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-5 rounded-sm border" style={{ background: 'repeating-linear-gradient(45deg,#f0dfae 0 4px,#faf0d2 4px 8px)', borderColor: MANILA_DARK }} /> Hatched = gap in your records</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rotate-45 border-2 bg-white" style={{ borderColor: TEAL }} /> Diamond = renewal date</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 border-l-2 border-dashed border-[#c2543a]" /> Today, {fmtDate(today)}</span>
      </p>
    </div>
  );
}

const CHECKLIST_STEPS: { key: string; label: string; hint: string }[] = [
  { key: 'incidentRecorded', label: 'Incident recorded', hint: 'Date and description in this folder' },
  { key: 'documentsGathered', label: 'Documents gathered', hint: 'Photos, estimates, letters you hold' },
  { key: 'sentToInsurer', label: 'Sent to insurer', hint: 'You mark this — Concord sends nothing' },
  { key: 'decisionRecorded', label: 'Decision recorded', hint: 'You record what the insurer told you' },
];

export default function PolicyFolder() {
  const [room, setRoom] = useState<Room>('cover');
  const [summary, setSummary] = useState<Rec | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState('all');
  const [year, setYear] = useState(() => new Date().getUTCFullYear());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Rec | null>(null);
  const [beneficiaries, setBeneficiaries] = useState<Rec | null>(null);
  const [showPolicyForm, setShowPolicyForm] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState(false);
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [expandedClaim, setExpandedClaim] = useState<string | null>(null);
  const [claimDocs, setClaimDocs] = useState<Record<string, Rec[]>>({});
  const [calendarAdded, setCalendarAdded] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await run('folder-summary');
    setSummary(r);
    return r;
  }, []);

  useEffect(() => {
    let live = true;
    load()
      .catch((e) => { if (live) setError(e.message || 'Could not load your policy folder'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [load]);

  const act = useCallback(async (fn: () => Promise<string>) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const msg = await fn();
      await load();
      if (msg) setNotice(msg);
    } catch (e: any) {
      setError(e?.message || 'That did not save. Nothing was changed.');
    } finally { setBusy(false); }
  }, [load]);

  const policies: Rec[] = summary?.policies || [];
  const documents: Rec[] = summary?.documents || [];
  const missingDocuments: Rec[] = summary?.missingDocuments || [];
  const claims: Rec[] = summary?.claims || [];
  const reminders: Rec[] = summary?.reminders || [];
  const renewals: Rec[] = summary?.renewals || [];
  const nextRenewal: Rec | null = summary?.nextRenewal || null;
  const today: string = summary?.today || new Date().toISOString().slice(0, 10);
  const counts: Rec = summary?.counts || {};

  const q = search.trim().toLowerCase();
  const matchPolicy = (p: Rec) => !q
    || [p.carrier, p.policyNumber, kindLabel(p.kind), p.insuredName].join(' ').toLowerCase().includes(q);
  const visiblePolicies = policies.filter(matchPolicy)
    .filter((p) => statusFilter === 'all' || p.status === statusFilter)
    .filter((p) => kindFilter === 'all' || (p.kind || 'not_recorded') === kindFilter);
  const visibleClaims = claims.filter((c) => !q
    || [c.carrier, c.description, c.policyNumber, c.status].join(' ').toLowerCase().includes(q));
  const visibleDocs = documents.filter((d) => !q
    || [d.title, d.carrier, d.policyNumber, d.kind].join(' ').toLowerCase().includes(q));
  const visibleRenewals = renewals.filter((r) => !q
    || [r.carrier, r.policyNumber, kindLabel(r.kind)].join(' ').toLowerCase().includes(q));

  const byType = useMemo(() => {
    const m = new Map<string, Rec[]>();
    for (const p of policies.filter(matchPolicy)) {
      const k = p.kind || 'not_recorded';
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(p);
    }
    return [...m.entries()].sort((a, b) => kindLabel(a[0]).localeCompare(kindLabel(b[0])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [policies, q]);

  const selected = policies.find((p) => p.id === selectedId) || null;

  const openPolicy = useCallback(async (id: string) => {
    setSelectedId(id); setEditingPolicy(false); setDetail(null); setBeneficiaries(null); setConfirmDelete(null);
    try {
      const [d, b] = await Promise.all([
        run('policy-detail', { id }),
        run('beneficiary-list', { policyId: id }).catch(() => null),
      ]);
      setDetail(d); setBeneficiaries(b);
    } catch (e: any) { setError(e?.message || 'Could not open that policy'); }
  }, []);

  const refreshDrawer = useCallback(async (id: string) => {
    const [d, b] = await Promise.all([
      run('policy-detail', { id }),
      run('beneficiary-list', { policyId: id }).catch(() => null),
    ]);
    setDetail(d); setBeneficiaries(b);
  }, []);

  const addRenewalReminder = (r: Rec) => act(async () => {
    await run('reminder-create', {
      title: `Insurance renewal — ${r.carrier} ${kindLabel(r.kind)} (${r.policyNumber})`,
      kind: 'renewal', policyId: r.policyId, dueDate: r.renewalDate,
    });
    return `Renewal reminder recorded for ${fmtDate(r.renewalDate)} — server confirmed. It lives in this folder's Renewals room.`;
  });

  const addToCalendar = (r: Rec) => act(async () => {
    await run('events-create', {
      title: `Insurance renewal — ${r.carrier} ${kindLabel(r.kind)} (${r.policyNumber})`,
      description: `Recorded renewal date from your Policy Folder. This shows what you have recorded; it is not advice.`,
      start: `${r.renewalDate}T14:00:00.000Z`,
      end: `${r.renewalDate}T15:00:00.000Z`,
      reminders: [10080, 1440],
    }, 'calendar');
    setCalendarAdded((prev) => new Set(prev).add(r.policyId));
    return `Added to your Calendar for ${fmtDate(r.renewalDate)} — server confirmed.`;
  });

  const exportRecords = (format: 'json' | 'csv') => {
    const provenance = {
      exportedAt: new Date().toISOString(),
      source: 'Your recorded policies, documents, claims and reminders in the Policy Folder. Not advice; no insurer data was pulled.',
      today,
    };
    let blob: Blob; let name: string;
    if (format === 'json') {
      blob = new Blob([JSON.stringify({ provenance, policies, documents, claims, reminders, renewals }, null, 2)], { type: 'application/json' });
      name = 'policy-folder-records.json';
    } else {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [
        `# Policy Folder export,${esc(provenance.exportedAt)},${esc(provenance.source)}`,
        'carrier,policyNumber,type,status,effectiveDate,renewalDate,recordedAnnualPremium,recordedDeductible,insuredName',
        ...policies.map((p) => [p.carrier, p.policyNumber, p.kind || '', p.status, p.effectiveDate || '', p.renewalDate || '', p.annualPremium ?? '', p.deductible ?? '', p.insuredName || ''].map(esc).join(',')),
      ];
      blob = new Blob([lines.join('\n')], { type: 'text/csv' });
      name = 'policy-folder-policies.csv';
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
    setNotice(`Exported ${name} from your records.`);
  };

  /* ── forms ─────────────────────────────────────────────────────── */
  const policyForm = (initial: Rec, onSave: (v: Rec) => void, saveLabel: string) => (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const v: Rec = {};
      for (const [k, val] of fd.entries()) v[k] = String(val).trim();
      onSave(v);
    }}>
      <Field label="Carrier"><input name="carrier" required maxLength={120} defaultValue={initial.carrier || ''} className={inputCls} placeholder="As printed on your documents" /></Field>
      <Field label="Policy number"><input name="policyNumber" required maxLength={64} defaultValue={initial.policyNumber || ''} className={inputCls} /></Field>
      <Field label="Type">
        <select name="kind" defaultValue={initial.kind || ''} className={inputCls}>
          <option value="">Not recorded</option>
          {Object.entries(KIND_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
        </select>
      </Field>
      <Field label="Insured name (optional)"><input name="insuredName" maxLength={120} defaultValue={initial.insuredName || ''} className={inputCls} /></Field>
      <Field label="Recorded start date (optional)"><input name="effectiveDate" type="date" defaultValue={initial.effectiveDate || ''} className={inputCls} /></Field>
      <Field label="Recorded renewal date (optional)"><input name="renewalDate" type="date" defaultValue={initial.renewalDate || ''} className={inputCls} /></Field>
      <Field label="Recorded annual premium (optional)"><input name="annualPremium" type="number" min="0" step="0.01" defaultValue={initial.annualPremium ?? ''} className={inputCls} placeholder="Your record only" /></Field>
      <Field label="Recorded deductible (optional)"><input name="deductible" type="number" min="0" step="0.01" defaultValue={initial.deductible ?? ''} className={inputCls} placeholder="Your record only" /></Field>
      <p className="text-xs sm:col-span-2" style={{ color: MUTED }}>
        Leave anything you do not know blank — blank stays “not recorded”. Nothing here is a quote, an offer, or advice, and no money moves.
      </p>
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} {saveLabel}
        </button>
      </div>
    </form>
  );

  const saveNewPolicy = (v: Rec) => act(async () => {
    const r = await run('policy-add', v);
    setShowPolicyForm(false);
    return `Policy record saved for ${r.policy.carrier} ${r.policy.policyNumber} — status ${STATUS_META[r.policy.status]?.label || r.policy.status}, derived from the dates you recorded.`;
  });

  const nextStep = (() => {
    const soon = renewals.filter((r) => r.daysUntil != null && r.daysUntil >= 0 && r.daysUntil <= 30);
    const parts: string[] = [];
    if (soon.length) parts.push(`${soon.length} renewal${soon.length === 1 ? '' : 's'} within 30 days`);
    if (missingDocuments.length) parts.push(`${missingDocuments.length} ${missingDocuments.length === 1 ? 'policy has' : 'policies have'} no document recorded`);
    if (!policies.length) return { text: 'Next: add your first policy record — carrier and policy number are enough to start; dates can stay unrecorded until you check your documents.', room: 'policies' as Room, label: 'Add a policy record' };
    if (!parts.length) return { text: 'Next: nothing is due in the next 30 days on your records, and every policy has a document recorded.', room: 'renewals' as Room, label: 'Review renewals' };
    return {
      text: `Next: ${parts.join(' and ')}.`,
      room: (soon.length ? 'renewals' : 'documents') as Room,
      label: soon.length ? 'Review renewals' : 'Review documents',
    };
  })();

  return (
    <div className="min-h-full w-full" style={{ background: `linear-gradient(180deg, ${CREAM}, #f3ead2)` }}>
      <div className="mx-auto w-full max-w-[1500px] px-3 py-3 sm:px-4">
        {/* Manila folder tabs — rooms live here once */}
        <div className="flex flex-wrap items-end gap-2">
          <nav aria-label="Policy Folder rooms" className="flex min-w-0 flex-wrap items-end gap-1">
            {ROOMS.map((r) => {
              const Icon = r.icon;
              const active = room === r.id;
              return (
                <button key={r.id} type="button" onClick={() => setRoom(r.id)} aria-current={active ? 'page' : undefined}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-t-xl border border-b-0 px-3.5 py-2 text-sm font-semibold transition active:scale-[0.99] motion-reduce:transition-none"
                  style={active
                    ? { background: PAPER, color: TEAL_DARK, borderColor: MANILA_DARK, boxShadow: 'inset 0 3px 0 ' + TEAL }
                    : { background: MANILA, color: '#5c4d22', borderColor: MANILA_DARK }}>
                  <Icon size={16} aria-hidden /> {r.label}
                </button>
              );
            })}
          </nav>
          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2 pb-1">
            <label className="relative min-w-0">
              <Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2" style={{ color: MUTED }} aria-hidden />
              <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search policies, documents, claims and renewals"
                placeholder="Search to narrow…" className={`${inputCls} w-52 pl-8`} />
            </label>
            <button type="button" className={btnTeal} style={{ background: TEAL }} onClick={() => { setShowPolicyForm((v) => !v); setRoom('policies'); }}>
              <Plus size={16} /> Add policy record
            </button>
            <button type="button" className={btnGhost} onClick={() => exportRecords('json')}><Download size={14} /> Export JSON</button>
            <button type="button" className={btnGhost} onClick={() => exportRecords('csv')}><Download size={14} /> Export CSV</button>
          </div>
        </div>

        <div className="rounded-b-2xl rounded-tr-2xl border p-3 shadow-sm sm:p-4" style={{ background: PAPER, borderColor: MANILA_DARK }}>
          <p className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-[#cfe0da] bg-[#eef5f1] px-3 py-2 text-[13px]" style={{ color: INK }}>
            <Shield size={15} style={{ color: TEAL }} aria-hidden />
            <span><strong>This shows what you have recorded. It is not advice.</strong> Concord does not sell insurance, quote prices, determine coverage, or file claims — records only, money off. Hatched means no cover recorded here; check your documents.</span>
          </p>

          {error && (
            <p role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-[#e5b8b2] bg-[#fdf0ee] px-3 py-2 text-sm text-[#8c2f26]">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden /> {error}
            </p>
          )}
          {notice && (
            <p role="status" aria-live="polite" className="mb-3 flex items-start gap-2 rounded-xl border border-[#bcd8c6] bg-[#eef7f0] px-3 py-2 text-sm text-[#14532d]">
              <Check size={16} className="mt-0.5 shrink-0" aria-hidden /> {notice}
            </p>
          )}
          {busy && <p className="mb-3 text-xs" style={{ color: MUTED }}>Saving… nothing is shown as saved until the server confirms.</p>}

          {loading ? (
            <div className="grid gap-3 lg:grid-cols-3" aria-label="Loading your policy folder">
              {[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-[#efe6cc] motion-reduce:animate-none" />)}
            </div>
          ) : (
            <div key={room} className="transition-opacity duration-200 motion-reduce:transition-none">
              {showPolicyForm && room === 'policies' && (
                <div className="mb-4">
                  <Card title="Add a policy record" sub="From your own documents. Blank fields stay unrecorded."
                    right={<button type="button" className={btnGhost} onClick={() => setShowPolicyForm(false)}><X size={14} /> Close</button>}>
                    {policyForm({}, saveNewPolicy, 'Save policy record')}
                  </Card>
                </div>
              )}

              {room === 'cover' && (
                <div className="grid items-start gap-4 xl:grid-cols-[290px_minmax(0,1fr)_330px]">
                  <Card title="Policies" sub={summary?.basis}
                    right={<span className="rounded-full border border-[#d8cba3] px-2 py-0.5 text-[11px] font-semibold" style={{ color: MUTED }}>
                      {counts.policies ?? 0} recorded · {counts.types ?? 0} types
                    </span>}>
                    {byType.length === 0 ? (
                      <Empty>{policies.length ? 'No policies match your search.' : 'No policy records yet. Add one from your documents — carrier and policy number are enough to start.'}</Empty>
                    ) : (
                      <ul className="space-y-2">
                        {byType.map(([kind, rows]) => {
                          const worst = rows.find((p) => p.status === 'expired')
                            || rows.find((p) => p.status === 'dates_unrecorded')
                            || rows.find((p) => p.status === 'not_yet_started')
                            || rows[0];
                          const missing = rows.some((p) => missingDocuments.some((m) => m.policyId === p.id));
                          return (
                            <li key={kind}>
                              <button type="button" onClick={() => { setKindFilter(kind); setRoom('policies'); }}
                                className="flex w-full min-w-0 items-center gap-2.5 rounded-xl border border-[#e2d5ae] bg-white px-3 py-2.5 text-left transition hover:bg-[#fbf6e7] focus-visible:ring-2 focus-visible:ring-[#0f5e63]/40 focus-visible:outline-none">
                                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ background: '#e6efec', color: TEAL }}>
                                  <KindIcon kind={kind === 'not_recorded' ? null : kind} />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block text-sm leading-tight font-bold" style={{ color: INK }}>{kindLabel(kind === 'not_recorded' ? null : kind)}</span>
                                  <span className="block text-xs" style={{ color: MUTED }}>{rows.length} {rows.length === 1 ? 'policy' : 'policies'} recorded</span>
                                </span>
                                {missing
                                  ? <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: '#fbeed3', color: '#7a5410' }}>Documents missing</span>
                                  : <StatusChip status={worst.status} />}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <p className="mt-3 text-[11px]" style={{ color: MUTED }}>Grouped by type. Open a row to see its policy records and documents.</p>
                  </Card>

                  <Card title="Cover timeline" sub={`Jan to Dec ${year} · one row per policy type · recorded periods only`}
                    right={
                      <span className="inline-flex items-center gap-1">
                        <button type="button" className={btnGhost} aria-label="Previous year" onClick={() => setYear((y) => y - 1)}><ChevronLeft size={14} /></button>
                        <span className="px-1 text-sm font-bold" style={{ color: INK }}>{year}</span>
                        <button type="button" className={btnGhost} aria-label="Next year" onClick={() => setYear((y) => y + 1)}><ChevronRight size={14} /></button>
                      </span>
                    }>
                    <CoverTimeline policies={policies.filter(matchPolicy)} year={year} today={today} />
                    <p className="mt-3 border-t border-[#e2d5ae] pt-2 text-xs" style={{ color: MUTED }}>
                      This shows what you have recorded. It is not advice, and a solid bar is not a promise that any event is covered — your policy documents govern.
                    </p>
                  </Card>

                  <div className="space-y-4">
                    <Card title="Next renewal" sub="From recorded renewal dates">
                      {nextRenewal ? (
                        <div>
                          <div className="flex items-start gap-2.5">
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: '#fbeed3', color: '#7a5410' }}>
                              <KindIcon kind={nextRenewal.kind} size={20} />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold" style={{ color: INK }}>
                                {kindLabel(nextRenewal.kind)} · {nextRenewal.carrier}
                              </p>
                              <p className="text-lg leading-tight font-extrabold" style={{ color: TEAL_DARK }}>
                                {daysLabel(nextRenewal.daysUntil)}
                              </p>
                              <p className="text-xs" style={{ color: MUTED }}>
                                {fmtDate(nextRenewal.renewalDate)} · policy {nextRenewal.policyNumber}
                                {documents.some((d) => d.policyId === nextRenewal.policyId)
                                  ? ' · policy document on file'
                                  : ` · no document recorded for policy ${nextRenewal.policyNumber}`}
                              </p>
                            </div>
                          </div>
                          <div className="mt-3 space-y-2">
                            {nextRenewal.reminderRecorded ? (
                              <p className="flex items-center gap-1.5 rounded-lg bg-[#eef7f0] px-3 py-2 text-sm font-semibold text-[#14532d]">
                                <Check size={16} aria-hidden /> Renewal reminder recorded for {fmtDate(nextRenewal.renewalDate)}
                              </p>
                            ) : (
                              <button type="button" disabled={busy} className={btnAmber} style={{ background: AMBER }}
                                onClick={() => addRenewalReminder(nextRenewal)}>
                                <Bell size={16} aria-hidden /> Add renewal reminder
                              </button>
                            )}
                            {calendarAdded.has(nextRenewal.policyId) ? (
                              <p className="flex items-center gap-1.5 rounded-lg bg-[#eef7f0] px-3 py-2 text-sm font-semibold text-[#14532d]">
                                <Check size={16} aria-hidden /> On your Calendar for {fmtDate(nextRenewal.renewalDate)}
                              </p>
                            ) : (
                              <button type="button" disabled={busy} className={`${btnGhost} w-full`} onClick={() => addToCalendar(nextRenewal)}>
                                <CalendarDays size={15} aria-hidden /> Add to Calendar
                              </button>
                            )}
                            <Link prefetch={false} href="/lenses/calendar" className={`${btnGhost} w-full`}>
                              <CalendarDays size={15} aria-hidden /> Open in Calendar
                            </Link>
                          </div>
                        </div>
                      ) : (
                        <Empty>{renewals.length
                          ? 'Every recorded renewal date has passed. Record a new period when you renew, from your documents.'
                          : 'No renewal dates recorded yet. Add a recorded renewal date to a policy and it will count down here — date and countdown from the same record.'}</Empty>
                      )}
                    </Card>

                    <Card title="Claims" sub="Steps recorded by you"
                      right={<button type="button" className={btnGhost} onClick={() => setRoom('claims')}>Open claims</button>}>
                      {claims.length === 0 ? (
                        <Empty>No claim records. Recording one here does not file anything with an insurer.</Empty>
                      ) : (
                        <div>
                          <p className="mb-2 truncate text-sm font-semibold" style={{ color: INK }}>
                            Latest: {claims[0].description}
                          </p>
                          <ol className="space-y-1.5">
                            {CHECKLIST_STEPS.map((s, i) => {
                              const done = Boolean(claims[0].checklist?.[s.key]);
                              return (
                                <li key={s.key} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm"
                                  style={done ? { background: '#e6efec', color: TEAL_DARK } : { color: MUTED }}>
                                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[11px] font-bold"
                                    style={done ? { background: TEAL, borderColor: TEAL, color: '#fff' } : { borderColor: '#cbbd8f' }}>
                                    {done ? <Check size={12} aria-hidden /> : i + 1}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">{s.label}</span>
                                  <span className="text-[11px]">{done ? 'Recorded' : 'Not recorded'}</span>
                                </li>
                              );
                            })}
                          </ol>
                          <p className="mt-2 text-[11px]" style={{ color: MUTED }}>{counts.claims} claim record{counts.claims === 1 ? '' : 's'} in this folder. Concord never predicts an outcome.</p>
                        </div>
                      )}
                    </Card>

                    <Card title="Documents" sub="Gathered and missing, by named policy"
                      right={<span className="rounded-full border border-[#d8cba3] px-2 py-0.5 text-[11px] font-semibold" style={{ color: MUTED }}>{counts.documents ?? 0} gathered</span>}>
                      {documents.length === 0 && missingDocuments.length === 0 ? (
                        <Empty>No document records yet.</Empty>
                      ) : (
                        <ul className="space-y-1.5 text-sm">
                          {documents.slice(0, 4).map((d) => (
                            <li key={d.id} className="flex min-w-0 items-center gap-2">
                              <FileText size={15} style={{ color: TEAL }} aria-hidden />
                              <span className="min-w-0 flex-1 truncate" style={{ color: INK }}>{d.title}</span>
                              <span className="shrink-0 rounded-full bg-[#e6efec] px-2 py-0.5 text-[11px] font-medium" style={{ color: TEAL_DARK }}>
                                {SOURCE_LABEL[d.source] || 'Recorded here'}
                              </span>
                              <Check size={14} className="shrink-0 text-[#14532d]" aria-hidden />
                            </li>
                          ))}
                          {missingDocuments.slice(0, 3).map((m) => (
                            <li key={m.policyId} className="flex min-w-0 items-center gap-2">
                              <AlertTriangle size={15} className="shrink-0 text-[#7a5410]" aria-hidden />
                              <span className="min-w-0 flex-1 text-[13px] leading-snug" style={{ color: INK }}>{m.label}</span>
                              <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: '#fbeed3', color: '#7a5410' }}>Missing</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <button type="button" className="mt-3 text-sm font-semibold underline-offset-2 hover:underline" style={{ color: TEAL }}
                        onClick={() => setRoom('documents')}>
                        View all documents →
                      </button>
                    </Card>
                  </div>
                </div>
              )}

              {room === 'policies' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Field label="Status">
                      <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={inputCls}>
                        <option value="all">All recorded statuses</option>
                        {Object.entries(STATUS_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Type">
                      <select aria-label="Filter by type" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} className={inputCls}>
                        <option value="all">All types</option>
                        {Object.entries(KIND_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
                        <option value="not_recorded">Type not recorded</option>
                      </select>
                    </Field>
                    <p className="pt-5 text-sm" style={{ color: MUTED }}>
                      Showing {visiblePolicies.length} of {policies.length} recorded policies
                      {q ? ` matching “${search.trim()}”` : ''}. Status derives from recorded dates.
                    </p>
                  </div>
                  {visiblePolicies.length === 0 ? (
                    <Empty>{policies.length
                      ? 'No policy records match these filters. Clear the search or filters to see the whole folder.'
                      : 'No policy records yet. Add one from your documents — carrier and policy number are enough; dates and amounts can stay unrecorded until you check.'}</Empty>
                  ) : (
                    [...new Map(visiblePolicies.map((p) => [p.kind || 'not_recorded', visiblePolicies.filter((x) => (x.kind || 'not_recorded') === (p.kind || 'not_recorded'))])).entries()]
                      .sort((a, b) => kindLabel(a[0]).localeCompare(kindLabel(b[0])))
                      .map(([kind, rows]) => (
                        <Card key={kind} title={kindLabel(kind === 'not_recorded' ? null : kind)}
                          sub={`${rows.length} ${rows.length === 1 ? 'policy' : 'policies'} recorded`}>
                          <ul className="divide-y divide-[#efe6cc]">
                            {rows.map((p) => (
                              <li key={p.id}>
                                <button type="button" onClick={() => openPolicy(p.id)}
                                  className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-3 text-left transition hover:bg-[#fbf6e7] focus-visible:ring-2 focus-visible:ring-[#0f5e63]/40 focus-visible:outline-none">
                                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: '#e6efec', color: TEAL }}>
                                    <KindIcon kind={p.kind} size={20} />
                                  </span>
                                  <span className="min-w-0 flex-1 basis-48">
                                    <span className="block truncate font-bold" style={{ color: INK }}>{p.carrier} · {p.policyNumber}</span>
                                    <span className="block text-xs" style={{ color: MUTED }}>
                                      Recorded {fmtDate(p.effectiveDate)} → {fmtDate(p.renewalDate)}
                                      {p.insuredName ? ` · ${p.insuredName}` : ''}
                                    </span>
                                  </span>
                                  <span className="text-xs" style={{ color: MUTED }}>
                                    {p.annualPremium != null
                                      ? <>Recorded premium <strong style={{ color: INK }}>{money(p.annualPremium)}</strong>/yr</>
                                      : 'Premium not recorded'}
                                    {' · '}{(documents.filter((d) => d.policyId === p.id).length)} document{documents.filter((d) => d.policyId === p.id).length === 1 ? '' : 's'}
                                  </span>
                                  <StatusChip status={p.status} />
                                </button>
                              </li>
                            ))}
                          </ul>
                        </Card>
                      ))
                  )}
                </div>
              )}

              {room === 'claims' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="flex-1 text-sm" style={{ color: MUTED }}>
                      {claims.length} claim record{claims.length === 1 ? '' : 's'}. Recording a claim here does not file anything with an insurer, and no outcome is predicted — each step is marked by you.
                    </p>
                    <button type="button" className={btnTeal} style={{ background: TEAL }} onClick={() => setShowClaimForm((v) => !v)}>
                      <Plus size={16} /> Record a claim
                    </button>
                  </div>
                  {showClaimForm && (
                    <Card title="Record a claim" sub="Your record of an incident. Blank stays unrecorded."
                      right={<button type="button" className={btnGhost} onClick={() => setShowClaimForm(false)}><X size={14} /> Close</button>}>
                      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        const v: Rec = {};
                        for (const [k, val] of fd.entries()) { const t = String(val).trim(); if (t) v[k] = t; }
                        act(async () => {
                          const policy = policies.find((p) => p.id === v.policyId);
                          const r = await run('claim-file', { ...v, carrier: policy?.carrier || v.carrier });
                          setShowClaimForm(false);
                          return `Claim record saved (${r.claim.status}). Nothing was sent to an insurer.`;
                        });
                      }}>
                        <Field label="Policy (optional)">
                          <select name="policyId" className={inputCls} defaultValue="">
                            <option value="">No policy linked</option>
                            {policies.map((p) => <option key={p.id} value={p.id}>{p.carrier} · {p.policyNumber} ({kindLabel(p.kind)})</option>)}
                          </select>
                        </Field>
                        <Field label="Carrier (if no policy linked)"><input name="carrier" maxLength={120} className={inputCls} /></Field>
                        <Field label="What happened"><input name="description" required maxLength={500} className={inputCls} placeholder="In your words" /></Field>
                        <Field label="Incident date (optional)"><input name="incidentDate" type="date" className={inputCls} /></Field>
                        <Field label="Amount you recorded (optional)"><input name="claimAmount" type="number" min="0" step="0.01" className={inputCls} placeholder="Your figure, not an estimate" /></Field>
                        <Field label="Claim type (optional)">
                          <select name="kind" className={inputCls} defaultValue="">
                            <option value="">Not recorded</option>
                            {['collision', 'comprehensive', 'property', 'health', 'life', 'liability', 'other'].map((k) => (
                              <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>
                            ))}
                          </select>
                        </Field>
                        <div className="sm:col-span-2">
                          <button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}>
                            <Check size={16} /> Save claim record
                          </button>
                        </div>
                      </form>
                    </Card>
                  )}
                  {visibleClaims.length === 0 ? (
                    <Empty>{claims.length ? 'No claim records match your search.' : 'No claim records yet. When something happens, record it here and mark each step yourself as it happens.'}</Empty>
                  ) : visibleClaims.map((c) => (
                    <Card key={c.id} title={c.description}
                      sub={`${c.carrier}${c.policyNumber ? ` · policy ${c.policyNumber}` : ' · no policy linked'} · incident ${fmtDate(c.incidentDate)} · amount recorded ${money(c.claimAmount)}`}
                      right={<span className="rounded-full bg-[#e6efec] px-2 py-0.5 text-[11px] font-semibold" style={{ color: TEAL_DARK }}>
                        Status you recorded: {String(c.status).replace(/_/g, ' ')}
                      </span>}>
                      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                        {CHECKLIST_STEPS.map((s, i) => {
                          const done = Boolean(c.checklist?.[s.key]);
                          return (
                            <li key={s.key}>
                              <div className="flex min-h-11 items-start gap-2 rounded-xl border px-3 py-2 transition"
                                style={done ? { background: '#e6efec', borderColor: '#bcd8c6' } : { background: '#fff', borderColor: '#e2d5ae' }}>
                                <input id={`claim-${c.id}-${s.key}`} type="checkbox" checked={done} disabled={busy} className="mt-0.5 h-4 w-4 shrink-0 accent-[#0f5e63]"
                                  aria-label={`${s.label} for claim ${c.description}`}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    act(async () => {
                                      await run('claim-update', { id: c.id, checklist: { [s.key]: checked } });
                                      return checked ? `Marked “${s.label}” as recorded by you.` : `Unmarked “${s.label}”.`;
                                    });
                                  }} />
                                <label htmlFor={`claim-${c.id}-${s.key}`} className="min-w-0 flex-1 cursor-pointer">
                                  <span className="block text-sm font-semibold" style={{ color: INK }}>{i + 1}. {s.label}</span>
                                  <span className="block text-[11px]" style={{ color: MUTED }}>{done ? 'Recorded by you' : s.hint}</span>
                                </label>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                      <form className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        const v: Rec = { id: c.id };
                        for (const k of ['status', 'submittedDate', 'payoutAmount', 'outcomeNote']) {
                          v[k] = String(fd.get(k) ?? '').trim();
                        }
                        act(async () => {
                          await run('claim-update', v);
                          return 'Claim record updated from what you entered. No outcome was predicted.';
                        });
                      }}>
                        <Field label="Status you recorded">
                          <select name="status" defaultValue={c.status} className={inputCls}>
                            <option value="recorded">Recorded here only</option>
                            <option value="submitted">Sent to insurer (you record)</option>
                            <option value="under_review">Under review (you record)</option>
                            <option value="approved">Insurer approved (you record)</option>
                            <option value="denied">Insurer denied (you record)</option>
                            <option value="paid">Insurer paid (you record)</option>
                            <option value="closed">Closed (you record)</option>
                          </select>
                        </Field>
                        <Field label="Date sent to insurer (optional)"><input name="submittedDate" type="date" defaultValue={c.submittedDate || ''} className={inputCls} /></Field>
                        <Field label="Payout you recorded (optional)"><input name="payoutAmount" type="number" min="0" step="0.01" defaultValue={c.payoutAmount ?? ''} className={inputCls} placeholder="Only what was actually paid" /></Field>
                        <Field label="Outcome note (optional)"><input name="outcomeNote" maxLength={500} defaultValue={c.outcomeNote || ''} className={inputCls} placeholder="What the insurer told you" /></Field>
                        <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-4">
                          <button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}><Check size={15} /> Save claim record</button>
                          <button type="button" className={btnGhost} onClick={async () => {
                            const open = expandedClaim !== c.id;
                            setExpandedClaim(open ? c.id : null);
                            if (open && !claimDocs[c.id]) {
                              try {
                                const r = await run('claim-document-list', { claimId: c.id });
                                setClaimDocs((prev) => ({ ...prev, [c.id]: r.documents || [] }));
                              } catch (e: any) { setError(e?.message || 'Could not load claim documents'); }
                            }
                          }}>
                            <Paperclip size={14} /> {expandedClaim === c.id ? 'Hide claim documents' : 'Claim documents'}
                          </button>
                          {confirmDelete === c.id ? (
                            <>
                              <button type="button" disabled={busy} className={btnGhost} style={{ borderColor: '#e5b8b2', color: '#8c2f26' }}
                                onClick={() => act(async () => { await run('claim-delete', { id: c.id }); setConfirmDelete(null); return 'Claim record deleted.'; })}>
                                Confirm delete claim record
                              </button>
                              <button type="button" className={btnGhost} onClick={() => setConfirmDelete(null)}>Keep it</button>
                            </>
                          ) : (
                            <button type="button" className={btnGhost} onClick={() => setConfirmDelete(c.id)}><Trash2 size={14} /> Delete record</button>
                          )}
                        </div>
                      </form>
                      {expandedClaim === c.id && (
                        <div className="mt-3 rounded-xl border border-[#e2d5ae] bg-[#fbf6e7] p-3">
                          {(claimDocs[c.id] || []).length === 0
                            ? <p className="text-sm" style={{ color: MUTED }}>No document records for this claim yet. Add titles/links for photos, estimates or letters you hold.</p>
                            : (
                              <ul className="mb-2 space-y-1.5 text-sm">
                                {(claimDocs[c.id] || []).map((d) => (
                                  <li key={d.id} className="flex min-w-0 items-center gap-2">
                                    <FileText size={15} style={{ color: TEAL }} aria-hidden />
                                    <span className="min-w-0 flex-1 truncate" style={{ color: INK }}>
                                      {d.url ? <a className="underline-offset-2 hover:underline" href={d.url} target="_blank" rel="noreferrer">{d.title}</a> : d.title}
                                    </span>
                                    <span className="rounded-full bg-[#e6efec] px-2 py-0.5 text-[11px]" style={{ color: TEAL_DARK }}>{SOURCE_LABEL[d.source] || 'Recorded here'}</span>
                                    <button type="button" className={btnGhost} aria-label={`Remove document record ${d.title}`}
                                      onClick={() => act(async () => {
                                        await run('claim-document-delete', { claimId: c.id, id: d.id });
                                        const r = await run('claim-document-list', { claimId: c.id });
                                        setClaimDocs((prev) => ({ ...prev, [c.id]: r.documents || [] }));
                                        return `Removed document record “${d.title}”.`;
                                      })}><Trash2 size={13} /></button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto]" onSubmit={(e) => {
                            e.preventDefault();
                            const fd = new FormData(e.currentTarget);
                            act(async () => {
                              await run('claim-document-add', {
                                claimId: c.id,
                                title: String(fd.get('title') || '').trim(),
                                url: String(fd.get('url') || '').trim() || undefined,
                                source: String(fd.get('source') || 'recorded_here'),
                                kind: 'photo',
                              });
                              const r = await run('claim-document-list', { claimId: c.id });
                              setClaimDocs((prev) => ({ ...prev, [c.id]: r.documents || [] }));
                              return 'Claim document record added.';
                            });
                            e.currentTarget.reset();
                          }}>
                            <Field label="Document title"><input name="title" required maxLength={120} className={inputCls} placeholder="e.g. Photos of damage" /></Field>
                            <Field label="Link (optional)"><input name="url" type="url" maxLength={500} className={inputCls} placeholder="https://…" /></Field>
                            <Field label="Source">
                              <select name="source" className={inputCls} defaultValue="recorded_here">
                                {Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                              </select>
                            </Field>
                            <div className="flex items-end"><button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}><Plus size={15} /> Add</button></div>
                          </form>
                        </div>
                      )}
                    </Card>
                  ))}
                </div>
              )}

              {room === 'documents' && (
                <div className="grid items-start gap-4 xl:grid-cols-2">
                  <Card title="Gathered" sub={`${documents.length} document record${documents.length === 1 ? '' : 's'} — presence comes only from records you added`}>
                    {visibleDocs.length === 0 ? (
                      <Empty>{documents.length ? 'No document records match your search.' : 'No document records yet. Add a title or link for each policy document you hold; the source tag says where it lives.'}</Empty>
                    ) : (
                      <ul className="divide-y divide-[#efe6cc]">
                        {visibleDocs.map((d) => (
                          <li key={d.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2.5">
                            <FileText size={17} style={{ color: TEAL }} aria-hidden />
                            <span className="min-w-0 flex-1 basis-44">
                              <span className="block truncate text-sm font-semibold" style={{ color: INK }}>
                                {d.url ? <a className="underline-offset-2 hover:underline" href={d.url} target="_blank" rel="noreferrer">{d.title}</a> : d.title}
                              </span>
                              <span className="block text-xs" style={{ color: MUTED }}>{d.carrier} · policy {d.policyNumber} ({kindLabel(d.kind)})</span>
                            </span>
                            <span className="rounded-full bg-[#e6efec] px-2 py-0.5 text-[11px] font-medium" style={{ color: TEAL_DARK }}>{SOURCE_LABEL[d.source] || 'Recorded here'}</span>
                            <button type="button" className={btnGhost} aria-label={`Remove document record ${d.title}`}
                              onClick={() => act(async () => {
                                await run('policy-document-delete', { policyId: d.policyId, id: d.id });
                                return `Removed document record “${d.title}” from policy ${d.policyNumber}.`;
                              })}><Trash2 size={13} /> Remove</button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                  <div className="space-y-4">
                    <Card title="Missing" sub="Policies with no document record — each one named">
                      {missingDocuments.length === 0 ? (
                        <Empty>{policies.length ? 'Every recorded policy has at least one document record.' : 'No policies recorded yet, so nothing is missing.'}</Empty>
                      ) : (
                        <ul className="space-y-2">
                          {missingDocuments.map((m) => (
                            <li key={m.policyId} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-[#ecd9a8] bg-[#fdf6df] px-3 py-2.5">
                              <AlertTriangle size={16} className="shrink-0 text-[#7a5410]" aria-hidden />
                              <span className="min-w-0 flex-1 text-sm" style={{ color: INK }}>{m.label}</span>
                              <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: '#fbeed3', color: '#7a5410' }}>Missing</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                    <Card title="Add a document record" sub="A title/link record — Concord does not fetch it from an insurer">
                      {policies.length === 0 ? (
                        <Empty>Add a policy record first, then attach its documents here.</Empty>
                      ) : (
                        <form className="grid gap-3" onSubmit={(e) => {
                          e.preventDefault();
                          const fd = new FormData(e.currentTarget);
                          act(async () => {
                            const policyId = String(fd.get('policyId') || '');
                            await run('policy-document-add', {
                              policyId,
                              title: String(fd.get('title') || '').trim(),
                              kind: String(fd.get('kind') || 'other'),
                              url: String(fd.get('url') || '').trim() || undefined,
                              source: String(fd.get('source') || 'recorded_here'),
                            });
                            const p = policies.find((x) => x.id === policyId);
                            return `Document record added to ${p?.carrier || ''} policy ${p?.policyNumber || ''}.`;
                          });
                          e.currentTarget.reset();
                        }}>
                          <Field label="Policy">
                            <select name="policyId" required className={inputCls} defaultValue={missingDocuments[0]?.policyId || policies[0]?.id}>
                              {policies.map((p) => <option key={p.id} value={p.id}>{p.carrier} · {p.policyNumber} ({kindLabel(p.kind)})</option>)}
                            </select>
                          </Field>
                          <Field label="Document title"><input name="title" required maxLength={120} className={inputCls} placeholder="e.g. Policy document" /></Field>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="Kind">
                              <select name="kind" className={inputCls} defaultValue="declaration">
                                <option value="declaration">Declarations page</option>
                                <option value="policy">Policy document</option>
                                <option value="id_card">ID card</option>
                                <option value="letter">Insurer letter</option>
                                <option value="photo">Photo</option>
                                <option value="other">Other</option>
                              </select>
                            </Field>
                            <Field label="Source">
                              <select name="source" className={inputCls} defaultValue="on_your_computer">
                                {Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                              </select>
                            </Field>
                          </div>
                          <Field label="Link (optional)"><input name="url" type="url" maxLength={500} className={inputCls} placeholder="https://…" /></Field>
                          <div><button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}><Plus size={15} /> Add document record</button></div>
                        </form>
                      )}
                    </Card>
                  </div>
                </div>
              )}

              {room === 'renewals' && (
                <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
                  <Card title="Renewals" sub="Sorted by recorded renewal date · countdown and date come from the same record · due soon means within 30 days">
                    {visibleRenewals.length === 0 ? (
                      <Empty>{renewals.length
                        ? 'No renewals match your search.'
                        : policies.length
                          ? 'No renewal dates recorded yet. Edit a policy record to add the renewal date from your documents.'
                          : 'No policy records yet, so no renewals to count down.'}</Empty>
                    ) : (
                      <ul className="divide-y divide-[#efe6cc]">
                        {visibleRenewals.map((r) => (
                          <li key={r.policyId} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-3">
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: '#fbeed3', color: '#7a5410' }}>
                              <KindIcon kind={r.kind} size={20} />
                            </span>
                            <span className="min-w-0 flex-1 basis-52">
                              <span className="block truncate font-bold" style={{ color: INK }}>{r.carrier} · {r.policyNumber}</span>
                              <span className="block text-xs" style={{ color: MUTED }}>{kindLabel(r.kind)} · renewal date recorded {fmtDate(r.renewalDate)}</span>
                            </span>
                            <span className="text-sm font-extrabold" style={{ color: r.daysUntil < 0 ? '#8c2f26' : r.daysUntil <= 30 ? '#7a5410' : TEAL_DARK }}>
                              {daysLabel(r.daysUntil)}
                            </span>
                            {r.reminderRecorded ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#eef7f0] px-2 py-1 text-[11px] font-semibold text-[#14532d]">
                                <Check size={12} aria-hidden /> Reminder recorded
                              </span>
                            ) : r.daysUntil >= 0 ? (
                              <button type="button" disabled={busy} className={btnGhost} onClick={() => addRenewalReminder(r)}>
                                <Bell size={14} aria-hidden /> Add renewal reminder
                              </button>
                            ) : null}
                            {r.daysUntil >= 0 && (calendarAdded.has(r.policyId) ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#eef7f0] px-2 py-1 text-[11px] font-semibold text-[#14532d]">
                                <Check size={12} aria-hidden /> On Calendar
                              </span>
                            ) : (
                              <button type="button" disabled={busy} className={btnGhost} onClick={() => addToCalendar(r)}>
                                <CalendarDays size={14} aria-hidden /> Add to Calendar
                              </button>
                            ))}
                          </li>
                        ))}
                      </ul>
                    )}
                    {policies.some((p) => !p.renewalDate) && (
                      <p className="mt-3 text-xs" style={{ color: MUTED }}>
                        Not listed: {policies.filter((p) => !p.renewalDate).map((p) => `${p.carrier} ${p.policyNumber}`).join(', ')} — renewal date not recorded, so no countdown is invented.
                      </p>
                    )}
                  </Card>
                  <Card title="Reminders" sub="Recorded in this folder; Calendar holds the ones you add there">
                    {reminders.length === 0 ? (
                      <Empty>No reminders recorded. Add one from a renewal above, or record your own below.</Empty>
                    ) : (
                      <ul className="space-y-2">
                        {reminders.map((r) => (
                          <li key={r.id} className="flex min-w-0 items-start gap-2 rounded-xl border border-[#e2d5ae] bg-white px-3 py-2.5">
                            <input type="checkbox" checked={Boolean(r.done)} disabled={busy} className="mt-1 h-4 w-4 shrink-0 accent-[#0f5e63]"
                              aria-label={`Mark reminder done: ${r.title}`}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                act(async () => {
                                  await run('reminder-complete', { id: r.id, reopen: !checked });
                                  return checked ? 'Reminder marked done.' : 'Reminder reopened.';
                                });
                              }} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold" style={{ color: INK, textDecoration: r.done ? 'line-through' : 'none' }}>{r.title}</span>
                              <span className="block text-xs" style={{ color: MUTED }}>
                                {r.dueDate ? `${fmtDate(r.dueDate)} · ${daysLabel(r.daysUntil, 'Due')}` : 'No due date recorded'}
                                {r.status === 'overdue' && !r.done ? ' · overdue' : r.status === 'due_soon' && !r.done ? ' · due soon (within 30 days)' : ''}
                              </span>
                            </span>
                            <button type="button" className={btnGhost} aria-label={`Delete reminder ${r.title}`}
                              onClick={() => act(async () => { await run('reminder-delete', { id: r.id }); return 'Reminder deleted.'; })}>
                              <Trash2 size={13} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <form className="mt-3 grid gap-2" onSubmit={(e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      act(async () => {
                        await run('reminder-create', {
                          title: String(fd.get('title') || '').trim(),
                          kind: 'general',
                          dueDate: String(fd.get('dueDate') || '') || undefined,
                        });
                        return 'Reminder recorded — server confirmed.';
                      });
                      e.currentTarget.reset();
                    }}>
                      <Field label="Reminder title"><input name="title" required maxLength={120} className={inputCls} placeholder="e.g. Check policy documents" /></Field>
                      <Field label="Due date (optional)"><input name="dueDate" type="date" className={inputCls} /></Field>
                      <div><button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}><Plus size={15} /> Record reminder</button></div>
                    </form>
                    <Link prefetch={false} href="/lenses/calendar" className={`${btnGhost} mt-3 w-full`}>
                      <CalendarDays size={15} aria-hidden /> Open in Calendar
                    </Link>
                  </Card>
                </div>
              )}
            </div>
          )}

          {/* Next-step bar — computed from records, points at another room */}
          {!loading && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-[#cfe0da] bg-[#eef5f1] px-4 py-3">
              <p className="min-w-0 flex-1 text-sm font-medium" style={{ color: INK }}>{nextStep.text}</p>
              {nextStep.room !== room && (
                <button type="button" className="shrink-0 text-sm font-bold underline-offset-2 hover:underline" style={{ color: TEAL }}
                  onClick={() => { setRoom(nextStep.room); if (!policies.length) setShowPolicyForm(true); }}>
                  {nextStep.label} →
                </button>
              )}
            </div>
          )}

          {/* Ecosystem footer — real routes only */}
          <footer className="mt-4 grid gap-2 border-t border-[#e2d5ae] pt-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <Link prefetch={false} href="/lenses/docs" className="flex items-start gap-2 rounded-xl px-2 py-2 transition hover:bg-[#fbf6e7]">
              <FolderOpen size={18} style={{ color: TEAL }} aria-hidden />
              <span><span className="block font-semibold" style={{ color: INK }}>Documents on your computer</span>
              <span className="block text-xs" style={{ color: MUTED }}>Stored locally, linked here by your records</span></span>
            </Link>
            <Link prefetch={false} href="/lenses/calendar" className="flex items-start gap-2 rounded-xl px-2 py-2 transition hover:bg-[#fbf6e7]">
              <CalendarDays size={18} style={{ color: TEAL }} aria-hidden />
              <span><span className="block font-semibold" style={{ color: INK }}>Renewals in Calendar</span>
              <span className="block text-xs" style={{ color: MUTED }}>Only the dates you choose to add</span></span>
            </Link>
            <Link prefetch={false} href="/lenses/wallet" className="flex items-start gap-2 rounded-xl px-2 py-2 transition hover:bg-[#fbf6e7]">
              <Wallet size={18} style={{ color: TEAL }} aria-hidden />
              <span><span className="block font-semibold" style={{ color: INK }}>Wallet payments not open yet</span>
              <span className="block text-xs" style={{ color: MUTED }}>No premium is paid from this folder</span></span>
            </Link>
            <Link prefetch={false} href="/lenses/accounting" className="flex items-start gap-2 rounded-xl px-2 py-2 transition hover:bg-[#fbf6e7]">
              <BookOpen size={18} style={{ color: TEAL }} aria-hidden />
              <span><span className="block font-semibold" style={{ color: INK }}>Accounting records</span>
              <span className="block text-xs" style={{ color: MUTED }}>Kept separate from cover records</span></span>
            </Link>
          </footer>
        </div>
      </div>

      {/* Policy detail drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/35" role="dialog" aria-modal="true"
          aria-label={`${selected.carrier} policy ${selected.policyNumber}`}
          onClick={() => setSelectedId(null)}>
          <div className="h-full w-full max-w-[520px] overflow-y-auto p-4 shadow-2xl" style={{ background: PAPER }}
            onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl" style={{ background: '#e6efec', color: TEAL }}>
                <KindIcon kind={selected.kind} size={22} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-lg font-extrabold" style={{ color: INK }}>{selected.carrier} · {selected.policyNumber}</h2>
                <p className="text-xs" style={{ color: MUTED }}>
                  {kindLabel(selected.kind)}{selected.insuredName ? ` · ${selected.insuredName}` : ''} · status derived from recorded dates, not a coverage determination
                </p>
              </div>
              <StatusChip status={selected.status} />
              <button type="button" className={btnGhost} aria-label="Close policy detail" onClick={() => setSelectedId(null)}><X size={15} /></button>
            </div>

            <dl className="grid grid-cols-2 gap-2 text-sm">
              {[
                ['Recorded start', fmtDate(selected.effectiveDate)],
                ['Recorded renewal', fmtDate(selected.renewalDate)],
                ['Countdown', selected.renewalDate ? daysLabel(selected.daysUntilRenewal) : 'Renewal date not recorded'],
                ['Recorded annual premium', selected.annualPremium != null ? `${money(selected.annualPremium)} (your record)` : 'not recorded'],
                ['Recorded deductible', selected.deductible != null ? `${money(selected.deductible)} (your record)` : 'not recorded'],
                ['Recorded liability limit', selected.liabilityLimit != null ? `${money(selected.liabilityLimit)} (your record)` : 'not recorded'],
              ].map(([k, v]) => (
                <div key={k} className="rounded-xl border border-[#e2d5ae] bg-[#fbf6e7] px-3 py-2">
                  <dt className="text-[11px] font-semibold tracking-wide uppercase" style={{ color: MUTED }}>{k}</dt>
                  <dd className="font-semibold" style={{ color: INK }}>{v}</dd>
                </div>
              ))}
            </dl>

            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={btnTeal} style={{ background: TEAL }} onClick={() => setEditingPolicy((v) => !v)}>
                {editingPolicy ? 'Close edit' : 'Edit policy record'}
              </button>
              {selected.renewalDate && selected.daysUntilRenewal >= 0 && !renewals.find((r) => r.policyId === selected.id)?.reminderRecorded && (
                <button type="button" disabled={busy} className={btnGhost}
                  onClick={() => addRenewalReminder({ policyId: selected.id, carrier: selected.carrier, kind: selected.kind, policyNumber: selected.policyNumber, renewalDate: selected.renewalDate })}>
                  <Bell size={14} aria-hidden /> Add renewal reminder
                </button>
              )}
              {confirmDelete === selected.id ? (
                <>
                  <button type="button" disabled={busy} className={btnGhost} style={{ borderColor: '#e5b8b2', color: '#8c2f26' }}
                    onClick={() => act(async () => {
                      await run('policy-delete', { id: selected.id });
                      setSelectedId(null); setConfirmDelete(null);
                      return `Deleted policy record ${selected.carrier} ${selected.policyNumber} and its document/payment records.`;
                    })}>Confirm delete policy record</button>
                  <button type="button" className={btnGhost} onClick={() => setConfirmDelete(null)}>Keep it</button>
                </>
              ) : (
                <button type="button" className={btnGhost} onClick={() => setConfirmDelete(selected.id)}><Trash2 size={14} /> Delete record</button>
              )}
            </div>

            {editingPolicy && (
              <div className="mt-4 rounded-2xl border border-[#e2d5ae] p-3">
                <h3 className="mb-2 text-sm font-bold" style={{ color: INK }}>Edit from your documents</h3>
                {policyForm(selected, (v) => act(async () => {
                  const r = await run('policy-update', { id: selected.id, ...v });
                  setEditingPolicy(false);
                  await refreshDrawer(selected.id);
                  return `Policy record updated — status ${STATUS_META[r.policy.status]?.label || r.policy.status} from the recorded dates.`;
                }), 'Save changes')}
                <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  act(async () => {
                    await run('policy-update', { id: selected.id, status: String(fd.get('userStatus') || '') });
                    await refreshDrawer(selected.id);
                    return 'Recorded state updated. Active/expired still derive from the recorded dates.';
                  });
                }}>
                  <Field label="State you record (optional)">
                    <select name="userStatus" className={inputCls} defaultValue={selected.userStatus || ''}>
                      <option value="">None — derive from dates</option>
                      <option value="pending">Pending (you record)</option>
                      <option value="lapsed">Lapsed (you record)</option>
                      <option value="cancelled">Cancelled (you record)</option>
                    </select>
                  </Field>
                  <button type="submit" disabled={busy} className={btnGhost}>Save recorded state</button>
                </form>
              </div>
            )}

            <section className="mt-5">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold" style={{ color: INK }}>
                <Paperclip size={15} style={{ color: TEAL }} aria-hidden /> Documents for policy {selected.policyNumber}
              </h3>
              {(detail?.documents || []).length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#d8cba3] bg-[#f7f1e1] px-3 py-3 text-sm" style={{ color: MUTED }}>
                  No document recorded for {selected.carrier} policy {selected.policyNumber} — missing, named here and in Documents.
                </p>
              ) : (
                <ul className="space-y-1.5 text-sm">
                  {(detail?.documents || []).map((d: Rec) => (
                    <li key={d.id} className="flex min-w-0 items-center gap-2">
                      <FileText size={15} style={{ color: TEAL }} aria-hidden />
                      <span className="min-w-0 flex-1 truncate" style={{ color: INK }}>
                        {d.url ? <a className="underline-offset-2 hover:underline" href={d.url} target="_blank" rel="noreferrer">{d.title}</a> : d.title}
                      </span>
                      <span className="rounded-full bg-[#e6efec] px-2 py-0.5 text-[11px]" style={{ color: TEAL_DARK }}>{SOURCE_LABEL[d.source] || 'Recorded here'}</span>
                      <button type="button" className={btnGhost} aria-label={`Remove document record ${d.title}`}
                        onClick={() => act(async () => {
                          await run('policy-document-delete', { policyId: selected.id, id: d.id });
                          await refreshDrawer(selected.id);
                          return `Removed document record “${d.title}”.`;
                        })}><Trash2 size={13} /></button>
                    </li>
                  ))}
                </ul>
              )}
              <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto_auto]" onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                act(async () => {
                  await run('policy-document-add', {
                    policyId: selected.id,
                    title: String(fd.get('title') || '').trim(),
                    url: String(fd.get('url') || '').trim() || undefined,
                    source: String(fd.get('source') || 'on_your_computer'),
                    kind: 'policy',
                  });
                  await refreshDrawer(selected.id);
                  return `Document record added to policy ${selected.policyNumber}.`;
                });
                e.currentTarget.reset();
              }}>
                <Field label="Document title"><input name="title" required maxLength={120} className={inputCls} placeholder="e.g. Policy document" /></Field>
                <Field label="Source">
                  <select name="source" className={inputCls} defaultValue="on_your_computer">
                    {Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Field>
                <div className="flex items-end"><button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}><Plus size={15} /> Add</button></div>
                <div className="sm:col-span-3"><Field label="Link (optional)"><input name="url" type="url" maxLength={500} className={inputCls} placeholder="https://…" /></Field></div>
              </form>
            </section>

            <section className="mt-5">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold" style={{ color: INK }}>
                <Receipt size={15} style={{ color: TEAL }} aria-hidden /> Recorded payments
              </h3>
              <p className="mb-2 text-xs" style={{ color: MUTED }}>
                Payments you already made elsewhere, recorded here. Concord does not pay premiums.
                {detail?.payments?.length ? ` Total recorded: ${money(detail.paidToDate)} across ${detail.payments.length} payment record${detail.payments.length === 1 ? '' : 's'}.` : ''}
              </p>
              {(detail?.payments || []).length > 0 && (
                <ul className="mb-2 space-y-1 text-sm">
                  {(detail?.payments || []).map((pay: Rec) => (
                    <li key={pay.id} className="flex items-center gap-2">
                      <span className="flex-1" style={{ color: INK }}>{fmtDate(pay.date)}{pay.method ? ` · ${pay.method}` : ''}</span>
                      <span className="text-[11px]" style={{ color: MUTED }}>{pay.dateSource === 'user_stated' ? 'date you stated' : 'recorded that day'}</span>
                      <strong style={{ color: INK }}>{money(pay.amount)}</strong>
                    </li>
                  ))}
                </ul>
              )}
              <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                act(async () => {
                  await run('payment-log', {
                    policyId: selected.id,
                    amount: Number(fd.get('amount')),
                    date: String(fd.get('date') || '') || undefined,
                    method: String(fd.get('method') || '').trim() || undefined,
                  });
                  await refreshDrawer(selected.id);
                  return 'Payment record saved. No money moved here.';
                });
                e.currentTarget.reset();
              }}>
                <Field label="Amount you paid"><input name="amount" type="number" min="0.01" step="0.01" required className={inputCls} /></Field>
                <Field label="Date you paid (optional)"><input name="date" type="date" className={inputCls} /></Field>
                <div className="flex items-end"><button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}><Plus size={15} /> Record payment</button></div>
                <div className="sm:col-span-3"><Field label="Method (optional)"><input name="method" maxLength={40} className={inputCls} placeholder="e.g. bank draft" /></Field></div>
              </form>
            </section>

            <section className="mt-5">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold" style={{ color: INK }}>
                <Users size={15} style={{ color: TEAL }} aria-hidden /> Beneficiaries you recorded
              </h3>
              {(beneficiaries?.beneficiaries || []).length === 0 ? (
                <p className="text-sm" style={{ color: MUTED }}>None recorded for this policy. This record does not change anything with the insurer — your policy documents govern.</p>
              ) : (
                <>
                  <ul className="mb-2 space-y-1 text-sm">
                    {(beneficiaries?.beneficiaries || []).map((b: Rec) => (
                      <li key={b.id} className="flex items-center gap-2">
                        <span className="flex-1" style={{ color: INK }}>{b.name}{b.relationship ? ` · ${b.relationship}` : ''}</span>
                        <span style={{ color: MUTED }}>{b.sharePct == null ? 'share not recorded' : `${b.sharePct}% recorded share`}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mb-2 text-xs" style={{ color: MUTED }}>
                    Recorded shares total {beneficiaries?.totalShare ?? 0}% across {beneficiaries?.sharesRecorded ?? 0} recorded share{(beneficiaries?.sharesRecorded ?? 0) === 1 ? '' : 's'}
                    {beneficiaries?.balanced ? ' — adds to 100%.' : ' — does not add to 100% on these records; check your documents.'}
                  </p>
                </>
              )}
              <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const share = String(fd.get('sharePct') || '').trim();
                act(async () => {
                  await run('beneficiary-add', {
                    policyId: selected.id,
                    name: String(fd.get('name') || '').trim(),
                    relationship: String(fd.get('relationship') || '').trim() || undefined,
                    sharePct: share ? Number(share) : undefined,
                  });
                  await refreshDrawer(selected.id);
                  return 'Beneficiary record saved. It does not change anything with the insurer.';
                });
                e.currentTarget.reset();
              }}>
                <Field label="Beneficiary name"><input name="name" required maxLength={120} className={inputCls} /></Field>
                <Field label="Share % (optional)"><input name="sharePct" type="number" min="0" max="100" step="1" className={inputCls} placeholder="Blank = not recorded" /></Field>
                <div className="flex items-end"><button type="submit" disabled={busy} className={btnTeal} style={{ background: TEAL }}><Plus size={15} /> Add</button></div>
                <div className="sm:col-span-3"><Field label="Relationship (optional)"><input name="relationship" maxLength={60} className={inputCls} /></Field></div>
              </form>
            </section>

            {(detail?.claims || []).length > 0 && (
              <section className="mt-5">
                <h3 className="mb-2 text-sm font-bold" style={{ color: INK }}>Claim records on this policy</h3>
                <ul className="space-y-1.5 text-sm">
                  {(detail?.claims || []).map((c: Rec) => (
                    <li key={c.id}>
                      <button type="button" className="w-full rounded-xl border border-[#e2d5ae] bg-white px-3 py-2 text-left transition hover:bg-[#fbf6e7]"
                        onClick={() => { setSelectedId(null); setRoom('claims'); setExpandedClaim(c.id); }}>
                        <span className="block truncate font-semibold" style={{ color: INK }}>{c.description}</span>
                        <span className="block text-xs" style={{ color: MUTED }}>
                          Incident {fmtDate(c.incidentDate)} · status you recorded: {String(c.status).replace(/_/g, ' ')}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
