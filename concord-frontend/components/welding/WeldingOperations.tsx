'use client';

/**
 * WeldingOperations — field-service operations console for the welding lens.
 *
 * Wires the welding-domain operational macros into one purpose-built
 * surface (Jobber / ServiceTitan parity):
 *
 *  - Schedule   → welding.calendar / job-schedule / job-update
 *  - Quotes     → welding.estimate-create / estimate-list / estimate-send
 *                 / estimate-to-job
 *  - Invoices   → welding.invoice-from-job / invoice-list / invoice-payment
 *  - WPS        → welding.wps-create / wps-list / wps-approve
 *  - Certs      → welding.cert-add / cert-status / cert-renew
 *  - Photos     → welding.photo-attach / photo-list / photo-remove
 *  - Codes      → welding.code-search
 *
 * Every value rendered comes from a real macro call. No mock data.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { formatCalendarDate } from '@/lib/calendar-date';
import {
  CalendarDays, FileText, Receipt, BookOpen, Award, Camera,
  Search, Loader2, Plus, Trash2, Send, ArrowRightCircle,
  DollarSign, CheckCircle2, AlertTriangle, ShieldCheck, RefreshCw,
  Check, Link2,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { ChartKit } from '@/components/viz';

type OpsTab = 'schedule' | 'quotes' | 'invoices' | 'wps' | 'certs' | 'photos' | 'codes';

const TABS: { id: OpsTab; label: string; icon: typeof CalendarDays }[] = [
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'quotes', label: 'Quotes', icon: FileText },
  { id: 'invoices', label: 'Invoices', icon: Receipt },
  { id: 'wps', label: 'WPS', icon: BookOpen },
  { id: 'certs', label: 'Certs', icon: Award },
  { id: 'photos', label: 'Photos', icon: Camera },
  { id: 'codes', label: 'Codes', icon: BookOpen },
];

// ── shared shapes ───────────────────────────────────────────────────
interface Job {
  id: string; title: string; client?: string; address?: string;
  crew?: string[]; scheduledDate?: string; durationDays?: number;
  status?: string; estimateId?: string | null; invoiceId?: string;
  contractValue?: number; notes?: string;
}
interface CalendarDay { date: string; jobs: { id: string; title: string; client?: string; status?: string; crew?: string[] }[] }
interface LineItem { description: string; quantity: number; unitPrice: number; kind: string }
interface Estimate {
  id: string; title: string; client?: string; address?: string;
  lineItems: LineItem[]; subtotal: number; taxRate: number; tax: number;
  total: number; status: string; jobId?: string | null; portalToken?: string;
}
interface Payment { id: string; amount: number; method: string; reference?: string; recordedAt: string }
interface Invoice {
  id: string; invoiceNumber: string; jobId: string; client?: string; title?: string;
  lineItems?: LineItem[];
  amount: number; amountPaid: number; balance: number; status: string;
  issuedDate: string; dueDate: string; payments: Payment[]; portalToken?: string;
  overdue?: boolean;
}
interface Wps {
  id: string; wpsNumber: string; jobId?: string | null; process: string;
  baseMetal: string; jointDesign: string; positions: string[];
  fillerMetal?: string; amperageRange?: string; voltageRange?: string;
  thicknessRange?: string; preheat?: string; code: string; revision: string;
  status: string; approvedBy?: string;
}
interface Cert {
  id: string; welder: string; certType: string; certNumber?: string;
  process?: string; position?: string; issuedBy?: string;
  issuedDate?: string; expiryDate?: string; lastContinuityDate?: string;
  daysToExpiry?: number | null; daysSinceContinuity?: number | null;
  standing?: string;
}
interface CertAlert { certId: string; welder: string; certType: string; standing: string; message: string }
interface WeldPhoto { id: string; url: string; stage: string; caption?: string; weldId?: string; addedAt: string }
interface CodeEntry { id: string; code: string; clause: string; title: string; body: string; keywords: string[]; relevance?: number }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function run<T = any>(action: string, input: Record<string, unknown> = {}): Promise<T | null> {
  const r = await lensRun<T>('welding', action, input);
  if (!r.data.ok) return null;
  return r.data.result;
}

// Tabs bump this after any mutation so the header stats (ops-summary) are
// refetched in the same view — the header used to refresh only on tab
// switches, so its figures lagged every view's own numbers (F8).
const OpsRefreshCtx = createContext<() => void>(() => {});

const fmt = (n: number | undefined) => `$${(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const inputCls = 'rounded border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-xs text-white';
const btnCls = 'inline-flex items-center gap-1 rounded bg-orange-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-400 disabled:opacity-40';
const ghostBtn = 'inline-flex items-center gap-1 rounded border border-zinc-800 px-2 py-1 text-[11px] text-zinc-300 hover:border-orange-500/40';

// Renders the real, working `/welding-portal/:token` link a customer with
// no Concord account uses to view/approve an estimate or view an invoice
// (server.js `/api/welding/portal/:token*`, concord-frontend
// `app/welding-portal/[token]/page.tsx`). Before this, the token was minted
// server-side but only ever shown as a raw string with no URL and no way to
// copy it — a welder had to hand-assemble the link themselves to actually
// use the feature the backend already supports.
function PortalLinkBanner({ token, label }: { token: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const url = typeof window !== 'undefined'
    ? `${window.location.origin}/welding-portal/${token}`
    : `/welding-portal/${token}`;

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const input = document.createElement('input');
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      input.remove();
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, [url]);

  return (
    <div className="flex items-center gap-2 rounded border border-cyan-500/30 bg-cyan-500/5 px-3 py-2 text-[11px] text-cyan-200">
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-cyan-300">{url}</span>
      <button
        type="button"
        onClick={copy}
        className="inline-flex shrink-0 items-center gap-1 rounded border border-cyan-500/30 px-1.5 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-500/10"
      >
        {copied ? <Check className="h-3 w-3" /> : <Link2 className="h-3 w-3" />}
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
}

// Two-step delete: the first click arms, the second deletes — the fleet's
// confirm pattern for destructive controls (no native dialogs).
function DeleteButton({ onDelete, label = 'Delete' }: { onDelete: () => void | Promise<void>; label?: string }) {
  const [arm, setArm] = useState(false);
  if (!arm) {
    return <button type="button" className={ghostBtn} onClick={() => setArm(true)}><Trash2 className="h-3 w-3" /> {label}</button>;
  }
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" className="inline-flex items-center gap-1 rounded bg-rose-600/80 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-400" onClick={() => { void onDelete(); }}>Confirm delete</button>
      <button type="button" className={ghostBtn} onClick={() => setArm(false)}>Keep</button>
    </span>
  );
}

interface Pqr {
  id: string; pqrNumber: string; wpsNumber?: string; process: string;
  baseMetal: string; couponThickness?: string; welder?: string;
  testDate?: string; tensileResult?: string; bendResult?: string;
  qualifiedRange?: string; code: string;
}

function StandingBadge({ standing }: { standing?: string }) {
  const map: Record<string, string> = {
    valid: 'bg-emerald-500/20 text-emerald-200',
    expiring_soon: 'bg-amber-500/20 text-amber-200',
    expired: 'bg-rose-500/20 text-rose-200',
    continuity_lapsed: 'bg-rose-500/20 text-rose-200',
  };
  return <span className={`rounded px-1.5 py-0.5 text-[10px] ${map[standing || ''] || 'bg-zinc-700 text-zinc-300'}`}>{(standing || 'unknown').replace(/_/g, ' ')}</span>;
}

// ── Schedule tab ────────────────────────────────────────────────────
function ScheduleTab() {
  const [cal, setCal] = useState<{ days: CalendarDay[]; unscheduled: { id: string; title: string; client?: string }[]; crewLoad: Record<string, number>; scheduledCount: number } | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const bumpOps = useContext(OpsRefreshCtx);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [client, setClient] = useState('');
  const [date, setDate] = useState('');
  const [crew, setCrew] = useState('');
  const [duration, setDuration] = useState('1');

  const reload = useCallback(async () => {
    setBusy(true);
    const [c, jl] = await Promise.all([run('calendar', { rangeDays: 30 }), run<{ jobs: Job[] }>('job-list')]);
    setCal(c);
    setJobs(jl?.jobs || []);
    setBusy(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    await run('job-schedule', {
      title, client, scheduledDate: date, durationDays: Number(duration) || 1,
      crew: crew.split(',').map((c) => c.trim()).filter(Boolean),
    });
    setTitle(''); setClient(''); setDate(''); setCrew(''); setDuration('1');
    await reload();
    bumpOps();
  };

  const crewLoad = cal ? Object.entries(cal.crewLoad).map(([name, days]) => ({ name, days })) : [];

  return (
    <div className="space-y-3">
      <div className="grid gap-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 sm:grid-cols-6">
        <input className={`${inputCls} sm:col-span-2`} placeholder="Job title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <input className={inputCls} placeholder="Client" value={client} onChange={(e) => setClient(e.target.value)} />
        <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
        <input type="number" min={1} className={inputCls} placeholder="Days" value={duration} onChange={(e) => setDuration(e.target.value)} />
        <button type="button" className={btnCls} onClick={create} disabled={busy || !title.trim()}><Plus className="h-3.5 w-3.5" /> Schedule</button>
        <input className={`${inputCls} sm:col-span-6`} placeholder="Crew (comma-separated welder names)" value={crew} onChange={(e) => setCrew(e.target.value)} />
      </div>

      {busy && !cal && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading calendar…</div>}

      {cal && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Scheduled jobs</div><div className="font-mono text-lg text-orange-300">{cal.scheduledCount}</div></div>
            <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Unscheduled</div><div className="font-mono text-lg text-amber-300">{cal.unscheduled.length}</div></div>
            <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Crew on roster</div><div className="font-mono text-lg text-cyan-300">{Object.keys(cal.crewLoad).length}</div></div>
          </div>

          {crewLoad.length > 0 && (
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
              <div className="mb-2 text-[10px] uppercase tracking-wider text-zinc-400">Crew load (job-days assigned)</div>
              <ChartKit kind="bar" data={crewLoad} xKey="name" series={[{ key: 'days', label: 'Job-days', color: '#f59e0b' }]} height={180} showLegend={false} />
            </div>
          )}

          <div className="grid grid-cols-7 gap-1">
            {cal.days.map((d) => {
              return (
                <div key={d.date} className={`min-h-[64px] rounded border p-1 ${d.jobs.length ? 'border-orange-500/30 bg-orange-500/5' : 'border-zinc-800 bg-zinc-950/40'}`}>
                  <div className="text-[9px] text-zinc-400">{formatCalendarDate(d.date, { year: false }) || d.date}</div>
                  {d.jobs.map((j) => (
                    <button key={j.id} type="button" onClick={() => setSelectedId(j.id)} className="mt-0.5 block w-full truncate rounded bg-orange-500/20 px-1 py-0.5 text-left text-[9px] text-orange-100 hover:bg-orange-500/30" title={`${j.title}${j.client ? ` · ${j.client}` : ''} — open job`}>{j.title}</button>
                  ))}
                </div>
              );
            })}
          </div>

          {cal.unscheduled.length > 0 && (
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
              <div className="mb-1.5 text-[10px] uppercase tracking-wider text-amber-300">Needs a date</div>
              {cal.unscheduled.map((u) => (
                <UnscheduledRow key={u.id} job={u} onAssigned={reload} />
              ))}
            </div>
          )}
        </>
      )}

      {/* The job's own surface (F5): every job, openable and operable here —
          the calendar above is a projection, not the only door. */}
      <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
        <div className="mb-2 text-[10px] uppercase tracking-wider text-zinc-400">Jobs ({jobs.length})</div>
        {jobs.length === 0 && <div className="text-[11px] text-zinc-400">No jobs yet — schedule one above, or convert an estimate in Quotes.</div>}
        <div className="space-y-1">
          {jobs.map((j) => (
            <button key={j.id} type="button" onClick={() => setSelectedId(j.id === selectedId ? null : j.id)} className={`flex w-full items-center justify-between rounded border px-2 py-1.5 text-left text-[11px] ${j.id === selectedId ? 'border-orange-500/40 bg-orange-500/10 text-orange-100' : 'border-zinc-800 bg-zinc-950/40 text-zinc-200 hover:border-orange-500/30'}`}>
              <span className="min-w-0 truncate">{j.title}{j.client ? ` · ${j.client}` : ''}</span>
              <span className="ml-2 shrink-0 text-[10px] text-zinc-400">{j.scheduledDate || 'unscheduled'} · {j.status || 'scheduled'}</span>
            </button>
          ))}
        </div>
        {(() => {
          const sel = jobs.find((j) => j.id === selectedId);
          return sel ? <JobDetail key={sel.id} job={sel} onChanged={reload} onClose={() => setSelectedId(null)} /> : null;
        })()}
      </div>
    </div>
  );
}

// The job detail editor: status, date, duration, crew and notes ride the
// registered job-update verb; delete rides job-delete (F3/F5).
function JobDetail({ job, onChanged, onClose }: { job: Job; onChanged: () => void; onClose: () => void }) {
  // FIX-welding-005: the Share modal and the Export menu close on
  // Escape through the shared shell handlers; this editor had only its
  // Close button. Escape closes it too, in the LensToolbar idiom.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const [status, setStatus] = useState(job.status || 'scheduled');
  const [date, setDate] = useState(job.scheduledDate || '');
  const [duration, setDuration] = useState(String(job.durationDays || 1));
  const [crew, setCrew] = useState((job.crew || []).join(', '));
  const [notes, setNotes] = useState(job.notes || '');
  const [busy, setBusy] = useState(false);
  const bumpOps = useContext(OpsRefreshCtx);

  const save = async () => {
    setBusy(true);
    await run('job-update', {
      jobId: job.id, status, scheduledDate: date,
      durationDays: Number(duration) || 1,
      crew: crew.split(',').map((c) => c.trim()).filter(Boolean), notes,
    });
    setBusy(false);
    bumpOps();
    onChanged();
  };
  const del = async () => {
    await run('job-delete', { jobId: job.id });
    bumpOps();
    onChanged();
    onClose();
  };

  return (
    <div className="mt-2 rounded-lg border border-orange-500/25 bg-zinc-950/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-white">{job.title}</div>
          <div className="text-[10px] text-zinc-400">
            {job.client || 'no client'}{job.address ? ` · ${job.address}` : ''}
            {job.contractValue != null ? ` · contract ${fmt(job.contractValue)}` : ''}
            {job.estimateId ? ' · from estimate' : ''}{job.invoiceId ? ' · invoiced' : ''}
          </div>
        </div>
        <button type="button" className={ghostBtn} onClick={onClose}>Close</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Job status">
          {['scheduled', 'in_progress', 'completed', 'cancelled'].map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
        <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Scheduled date" />
        <input type="number" min={1} className={inputCls} value={duration} onChange={(e) => setDuration(e.target.value)} aria-label="Duration (days)" />
        <input className={inputCls} placeholder="Crew (comma-separated)" value={crew} onChange={(e) => setCrew(e.target.value)} />
      </div>
      <textarea className={`${inputCls} mt-2 w-full`} rows={2} placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="mt-2 flex items-center gap-1.5">
        <button type="button" className={btnCls} onClick={save} disabled={busy}>Save changes</button>
        <DeleteButton onDelete={del} label="Delete job" />
      </div>
    </div>
  );
}

function UnscheduledRow({ job, onAssigned }: { job: { id: string; title: string; client?: string }; onAssigned: () => void }) {
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const bumpOps = useContext(OpsRefreshCtx);
  const assign = async () => {
    if (!date) return;
    setBusy(true);
    await run('job-update', { jobId: job.id, scheduledDate: date });
    setBusy(false);
    bumpOps();
    onAssigned();
  };
  return (
    <div className="flex items-center gap-2 py-0.5 text-[11px]">
      <span className="flex-1 truncate text-zinc-200">{job.title}{job.client ? ` · ${job.client}` : ''}</span>
      <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
      <button type="button" className={ghostBtn} onClick={assign} disabled={busy || !date}>Assign</button>
    </div>
  );
}

// ── Quotes tab ──────────────────────────────────────────────────────
function QuotesTab() {
  const [data, setData] = useState<{ estimates: Estimate[]; pipelineValue: number; wonValue: number } | null>(null);
  const bumpOps = useContext(OpsRefreshCtx);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [client, setClient] = useState('');
  const [taxRate, setTaxRate] = useState('0');
  const [items, setItems] = useState<{ description: string; quantity: string; unitPrice: string; kind: string }[]>([{ description: '', quantity: '1', unitPrice: '0', kind: 'labor' }]);
  const [portal, setPortal] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setBusy(true);
    setData(await run('estimate-list'));
    setBusy(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    await run('estimate-create', {
      title, client, taxRate: Number(taxRate) || 0,
      lineItems: items.filter((i) => i.description.trim()).map((i) => ({
        description: i.description, quantity: Number(i.quantity) || 0, unitPrice: Number(i.unitPrice) || 0, kind: i.kind,
      })),
    });
    setTitle(''); setClient(''); setTaxRate('0');
    setItems([{ description: '', quantity: '1', unitPrice: '0', kind: 'labor' }]);
    await reload();
    bumpOps();
  };
  const send = async (id: string) => {
    const r = await run<{ portalToken: string }>('estimate-send', { estimateId: id });
    if (r?.portalToken) setPortal(r.portalToken);
    await reload();
    bumpOps();
  };
  const convert = async (id: string) => {
    await run('estimate-to-job', { estimateId: id });
    await reload();
    bumpOps();
  };
  const del = async (id: string) => {
    await run('estimate-delete', { estimateId: id });
    await reload();
    bumpOps();
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 space-y-2">
        <div className="grid gap-2 sm:grid-cols-4">
          <input className={`${inputCls} sm:col-span-2`} placeholder="Estimate title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input className={inputCls} placeholder="Client" value={client} onChange={(e) => setClient(e.target.value)} />
          <input type="number" step="0.01" min={0} max={0.25} className={inputCls} placeholder="Tax rate (0–0.25)" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} />
        </div>
        {items.map((it, i) => (
          <div key={i} className="grid grid-cols-[1fr_70px_80px_90px_30px] gap-1.5">
            <input className={inputCls} placeholder="Line item description" value={it.description} onChange={(e) => setItems((xs) => xs.map((x, idx) => idx === i ? { ...x, description: e.target.value } : x))} />
            <input type="number" min={0} className={inputCls} placeholder="Qty" value={it.quantity} onChange={(e) => setItems((xs) => xs.map((x, idx) => idx === i ? { ...x, quantity: e.target.value } : x))} />
            <input type="number" min={0} className={inputCls} placeholder="Unit $" value={it.unitPrice} onChange={(e) => setItems((xs) => xs.map((x, idx) => idx === i ? { ...x, unitPrice: e.target.value } : x))} />
            <select className={inputCls} value={it.kind} onChange={(e) => setItems((xs) => xs.map((x, idx) => idx === i ? { ...x, kind: e.target.value } : x))}>
              <option value="labor">labor</option><option value="material">material</option><option value="equipment">equipment</option>
            </select>
            <button type="button" className="rounded border border-zinc-800 text-zinc-400 hover:text-rose-300" onClick={() => setItems((xs) => xs.filter((_, idx) => idx !== i))} aria-label="Remove line"><Trash2 className="mx-auto h-3 w-3" /></button>
          </div>
        ))}
        <div className="flex items-center gap-2">
          <button type="button" className={ghostBtn} onClick={() => setItems((xs) => [...xs, { description: '', quantity: '1', unitPrice: '0', kind: 'material' }])}><Plus className="h-3 w-3" /> Line item</button>
          <button type="button" className={btnCls} onClick={create} disabled={busy || !title.trim()}><Plus className="h-3.5 w-3.5" /> Create estimate</button>
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Pipeline (draft+sent)</div><div className="font-mono text-lg text-amber-300">{fmt(data.pipelineValue)}</div></div>
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Won (accepted)</div><div className="font-mono text-lg text-emerald-300">{fmt(data.wonValue)}</div></div>
        </div>
      )}

      {portal && <PortalLinkBanner token={portal} label="Send to client:" />}

      <div className="space-y-1.5">
        {busy && !data && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
        {data?.estimates.map((e) => (
          <div key={e.id} className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-2.5">
            <div className="flex items-center justify-between">
              <div className="min-w-0">
                <div className="truncate text-[12px] font-medium text-white">{e.title}</div>
                <div className="text-[10px] text-zinc-400">{e.client || 'no client'} · {e.lineItems.length} line items</div>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm text-emerald-300">{fmt(e.total)}</span>
                <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">{e.status}</span>
              </div>
            </div>
            {/* The estimate prints its own arithmetic (F6): subtotal and tax
                stand beside the total they compose. */}
            <div className="mt-1 text-[10px] text-zinc-400">
              Subtotal <span className="font-mono text-zinc-200">{fmt(e.subtotal)}</span>
              {' · '}Tax ({Math.round((e.taxRate || 0) * 1000) / 10}%) <span className="font-mono text-zinc-200">{fmt(e.tax)}</span>
              {' · '}Total <span className="font-mono text-emerald-300">{fmt(e.total)}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5">
              {e.status === 'draft' && <button type="button" className={ghostBtn} onClick={() => send(e.id)}><Send className="h-3 w-3" /> Send to client</button>}
              {/* Conversion is not behind the send door (F6): the verb accepts
                  a draft and marks it accepted itself. */}
              {(e.status === 'draft' || e.status === 'sent' || e.status === 'accepted') && !e.jobId && <button type="button" className={ghostBtn} onClick={() => convert(e.id)}><ArrowRightCircle className="h-3 w-3" /> Convert to job</button>}
              {e.jobId && <span className="text-[10px] text-emerald-400">linked to job</span>}
              <span className="ml-auto"><DeleteButton onDelete={() => del(e.id)} label="Delete" /></span>
            </div>
          </div>
        ))}
        {data && data.estimates.length === 0 && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No estimates yet.</div>}
      </div>
    </div>
  );
}

// ── Invoices tab ────────────────────────────────────────────────────
function InvoicesTab() {
  const [data, setData] = useState<{ invoices: Invoice[]; outstanding: number; collected: number; overdueCount: number } | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const bumpOps = useContext(OpsRefreshCtx);
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState('');
  const [amount, setAmount] = useState('');
  const [portal, setPortal] = useState<string | null>(null);
  const [invoiceErr, setInvoiceErr] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setBusy(true);
    const [inv, cal] = await Promise.all([
      run('invoice-list'),
      run<{ days: CalendarDay[] }>('calendar', { rangeDays: 30 }),
    ]);
    setData(inv);
    // Surface jobs eligible to invoice from the calendar (any with a job id).
    const seen = new Map<string, Job>();
    (cal?.days || []).forEach((d) => d.jobs.forEach((j) => { if (!seen.has(j.id)) seen.set(j.id, { id: j.id, title: j.title, status: j.status }); }));
    setJobs([...seen.values()]);
    setBusy(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const createInvoice = async () => {
    if (!jobId) return;
    setBusy(true);
    setInvoiceErr(null);
    const payload: Record<string, unknown> = { jobId };
    if (amount.trim() !== '') payload.amount = Number(amount);
    const r = await lensRun<{ invoice: Invoice }>('welding', 'invoice-from-job', payload);
    if (!r.data?.ok || !r.data.result?.invoice) {
      setInvoiceErr(r.data?.error || 'Could not generate an invoice. Enter an amount when the job has no estimate.');
      setBusy(false);
      return;
    }
    if (r.data.result.invoice.portalToken) setPortal(r.data.result.invoice.portalToken);
    setJobId(''); setAmount('');
    await reload();
    bumpOps();
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 sm:grid-cols-4">
        <select className={`${inputCls} sm:col-span-2`} value={jobId} onChange={(e) => setJobId(e.target.value)}>
          <option value="">Select a job to invoice…</option>
          {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
        </select>
        <input type="number" min={0} className={inputCls} placeholder="Amount (if no estimate)" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button type="button" className={btnCls} onClick={createInvoice} disabled={busy || !jobId}><Receipt className="h-3.5 w-3.5" /> Generate invoice</button>
      </div>
      {invoiceErr && <p className="text-xs text-rose-400">{invoiceErr}</p>}

      {portal && <PortalLinkBanner token={portal} label="Send to client:" />}

      {data && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Outstanding</div><div className="font-mono text-lg text-amber-300">{fmt(data.outstanding)}</div></div>
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Collected</div><div className="font-mono text-lg text-emerald-300">{fmt(data.collected)}</div></div>
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Overdue</div><div className="font-mono text-lg text-rose-300">{data.overdueCount}</div></div>
        </div>
      )}

      <div className="space-y-1.5">
        {busy && !data && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
        {data?.invoices.map((inv) => <InvoiceRow key={inv.id} invoice={inv} onPaid={reload} />)}
        {data && data.invoices.length === 0 && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No invoices yet — generate one from a completed job.</div>}
      </div>
    </div>
  );
}

function InvoiceRow({ invoice, onPaid }: { invoice: Invoice; onPaid: () => void }) {
  const [amt, setAmt] = useState('');
  const [method, setMethod] = useState('card');
  const [due, setDue] = useState(invoice.dueDate || '');
  const [dueErr, setDueErr] = useState<string | null>(null);
  const [lines, setLines] = useState(invoice.lineItems || []);
  const [linesErr, setLinesErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // FIX-welding-011: keep the editable lines in sync with the reloaded invoice.
  useEffect(() => { setLines(invoice.lineItems || []); }, [invoice.id, invoice.amount]);
  const bumpOps = useContext(OpsRefreshCtx);
  const pay = async () => {
    const n = Number(amt);
    if (!n || n <= 0) return;
    setBusy(true);
    await run('invoice-payment', { invoiceId: invoice.id, amount: n, method });
    setAmt('');
    setBusy(false);
    bumpOps();
    onPaid();
  };
  const del = async () => {
    await run('invoice-delete', { invoiceId: invoice.id });
    bumpOps();
    onPaid();
  };
  const linesChanged = JSON.stringify(lines) !== JSON.stringify(invoice.lineItems || []);
  const saveLines = async () => {
    setBusy(true);
    setLinesErr(null);
    const r = await lensRun('welding', 'invoice-update', { invoiceId: invoice.id, lineItems: lines.map((li) => ({ description: li.description, quantity: Number(li.quantity) || 0, unitPrice: Number(li.unitPrice) || 0, kind: li.kind })) });
    if (!r.data?.ok) setLinesErr(r.data?.error || 'Could not save the invoice lines.');
    setBusy(false);
    if (r.data?.ok) onPaid();
  };
  const saveDue = async () => {
    setBusy(true);
    setDueErr(null);
    const r = await lensRun('welding', 'invoice-update', { invoiceId: invoice.id, dueDate: due });
    if (!r.data?.ok) setDueErr(r.data?.error || 'Could not save the due date.');
    setBusy(false);
    onPaid();
  };
  return (
    <div className={`rounded-lg border p-2.5 ${invoice.overdue ? 'border-rose-500/30 bg-rose-500/5' : 'border-zinc-800 bg-zinc-950/40'}`}>
      <div className="flex items-center justify-between">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-white">{invoice.invoiceNumber} · {invoice.title || invoice.client}</div>
          <div className="text-[10px] text-zinc-400">due {invoice.dueDate}{invoice.overdue ? ' · OVERDUE' : ''}</div>
          {invoice.status === 'paid' && invoice.lineItems && invoice.lineItems.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-[10px] text-zinc-400">
              {invoice.lineItems.map((li, i) => (
                <li key={i}>{li.description} · {li.quantity} × {fmt(li.unitPrice)}</li>
              ))}
            </ul>
          )}
          {invoice.status !== 'paid' && (
            <div className="mt-1.5 space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-zinc-400">Invoice lines</div>
              {lines.map((li, i) => (
                <div key={i} className="grid grid-cols-[1fr_64px_80px_28px] gap-1">
                  <input aria-label={`Line ${i + 1} description`} value={li.description} onChange={(e) => setLines((ls) => ls.map((x, idx) => idx === i ? { ...x, description: e.target.value } : x))} className={`${inputCls}`} />
                  <input aria-label={`Line ${i + 1} quantity`} type="number" min={0} value={li.quantity} onChange={(e) => setLines((ls) => ls.map((x, idx) => idx === i ? { ...x, quantity: Number(e.target.value) || 0 } : x))} className={`${inputCls} font-mono`} />
                  <input aria-label={`Line ${i + 1} unit price`} type="number" min={0} step="0.01" value={li.unitPrice} onChange={(e) => setLines((ls) => ls.map((x, idx) => idx === i ? { ...x, unitPrice: Number(e.target.value) || 0 } : x))} className={`${inputCls} font-mono`} />
                  <button aria-label={`Remove line ${i + 1}`} type="button" onClick={() => setLines((ls) => ls.filter((_, idx) => idx !== i))} className="rounded border border-zinc-800 text-zinc-400 hover:text-rose-300"><Trash2 className="mx-auto h-3 w-3" /></button>
                </div>
              ))}
              <div className="flex items-center gap-1.5">
                <button type="button" className={ghostBtn} onClick={() => setLines((ls) => [...ls, { description: '', quantity: 1, unitPrice: 0, kind: 'material' }])}>Add line</button>
                <button type="button" className={ghostBtn} onClick={saveLines} disabled={busy || !linesChanged}>Save lines</button>
                {linesErr && <span className="text-[10px] text-rose-400">{linesErr}</span>}
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-zinc-400">{fmt(invoice.amountPaid)} / {fmt(invoice.amount)}</span>
          <span className={`rounded px-1.5 py-0.5 text-[10px] ${invoice.status === 'paid' ? 'bg-emerald-500/20 text-emerald-200' : invoice.status === 'partial' ? 'bg-amber-500/20 text-amber-200' : 'bg-zinc-700 text-zinc-300'}`}>{invoice.status}</span>
        </div>
      </div>
      {invoice.status !== 'paid' && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <input type="date" className={inputCls} aria-label="Due date" value={due} onChange={(e) => setDue(e.target.value)} />
          <button type="button" className={ghostBtn} onClick={saveDue} disabled={busy || due === invoice.dueDate}>Save due date</button>
          {dueErr && <span className="text-[10px] text-rose-400">{dueErr}</span>}
        </div>
      )}
      {invoice.status !== 'paid' && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <input type="number" min={0} className={`${inputCls} w-28`} placeholder={`Balance ${fmt(invoice.balance)}`} value={amt} onChange={(e) => setAmt(e.target.value)} />
          <select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="card">card</option><option value="ach">ach</option><option value="cash">cash</option><option value="check">check</option>
          </select>
          <button type="button" className={ghostBtn} onClick={pay} disabled={busy || !amt}><DollarSign className="h-3 w-3" /> Record payment</button>
        </div>
      )}
      {invoice.payments.length > 0 && (
        <div className="mt-1 text-[10px] text-zinc-400">{invoice.payments.length} payment(s): {invoice.payments.map((p) => `${fmt(p.amount)} ${p.method}`).join(', ')}</div>
      )}
      <div className="mt-1.5 flex justify-end"><DeleteButton onDelete={del} label="Delete invoice" /></div>
    </div>
  );
}

// ── WPS tab ─────────────────────────────────────────────────────────
function WpsTab() {
  const [list, setList] = useState<Wps[]>([]);
  const [wpsQuery, setWpsQuery] = useState('');
  const bumpOps = useContext(OpsRefreshCtx);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    wpsNumber: '', process: 'SMAW', baseMetal: 'mild-steel', baseMetalSpec: '',
    thicknessRange: '', jointDesign: 'fillet', fillerMetal: '', shieldingGas: '',
    amperageRange: '', voltageRange: '', travelSpeed: '', preheat: '',
    interpassTemp: '', code: 'AWS D1.1', positions: 'flat',
  });

  const reload = useCallback(async () => {
    setBusy(true);
    const r = await run<{ wps: Wps[] }>('wps-list');
    setList(r?.wps || []);
    setBusy(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const rangeNegative = [form.amperageRange, form.voltageRange, form.travelSpeed, form.thicknessRange, form.preheat].some((v) => /(?:^|[^\d])-\d/.test(v));
  const wpsError = !form.fillerMetal.trim() || !form.amperageRange.trim() || !form.thicknessRange.trim()
    ? 'Filler metal, amperage range, and thickness range are required.'
    : rangeNegative ? 'Ranges and temperatures cannot be negative.' : null;

  const create = async () => {
    if (wpsError) return;
    setBusy(true);
    const r = await run('wps-create', { ...form, positions: form.positions.split(',').map((p) => p.trim()).filter(Boolean) });
    if (!r) { setBusy(false); return; }
    setForm((f) => ({ ...f, wpsNumber: '', fillerMetal: '', amperageRange: '', voltageRange: '', thicknessRange: '', preheat: '' }));
    await reload();
    bumpOps();
  };
  const approve = async (id: string) => {
    const r = await lensRun('welding', 'wps-approve', { wpsId: id });
    if (!r.data.ok) {
      // result.missing carries the incomplete-field list
      alert(r.data.error === 'incomplete_wps' ? 'WPS incomplete — fill filler metal, amperage range and thickness range.' : (r.data.error || 'approve failed'));
    }
    await reload();
    bumpOps();
  };
  const del = async (id: string) => {
    await run('wps-delete', { wpsId: id });
    await reload();
    bumpOps();
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const wpsNeedle = wpsQuery.trim().toLowerCase();
  const visibleWps = list.filter((w) =>
    !wpsNeedle
    || `${w.wpsNumber} ${w.process} ${w.baseMetal} ${w.code} ${w.status}`.toLowerCase().includes(wpsNeedle));

  return (
    <div className="space-y-3">
      <div className="grid gap-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 sm:grid-cols-4">
        <input className={inputCls} placeholder="WPS number (auto)" value={form.wpsNumber} onChange={set('wpsNumber')} />
        <select className={inputCls} value={form.process} onChange={set('process')}>{['SMAW', 'GMAW', 'GTAW', 'FCAW', 'SAW'].map((p) => <option key={p}>{p}</option>)}</select>
        <input className={inputCls} placeholder="Base metal" value={form.baseMetal} onChange={set('baseMetal')} />
        <input className={inputCls} placeholder="Base metal spec" value={form.baseMetalSpec} onChange={set('baseMetalSpec')} />
        <input className={inputCls} placeholder="Thickness range (req.)" value={form.thicknessRange} onChange={set('thicknessRange')} />
        <input className={inputCls} placeholder="Joint design" value={form.jointDesign} onChange={set('jointDesign')} />
        <input className={inputCls} placeholder="Positions (csv)" value={form.positions} onChange={set('positions')} />
        <input className={inputCls} placeholder="Filler metal (req.)" value={form.fillerMetal} onChange={set('fillerMetal')} />
        <input className={inputCls} placeholder="Shielding gas" value={form.shieldingGas} onChange={set('shieldingGas')} />
        <input className={inputCls} placeholder="Amperage range (req.)" value={form.amperageRange} onChange={set('amperageRange')} />
        <input className={inputCls} placeholder="Voltage range" value={form.voltageRange} onChange={set('voltageRange')} />
        <input className={inputCls} placeholder="Travel speed" value={form.travelSpeed} onChange={set('travelSpeed')} />
        <input className={inputCls} placeholder="Preheat" value={form.preheat} onChange={set('preheat')} />
        <input className={inputCls} placeholder="Interpass temp" value={form.interpassTemp} onChange={set('interpassTemp')} />
        <select className={inputCls} value={form.code} onChange={set('code')}>{['AWS D1.1', 'AWS D1.6', 'ASME IX', 'API 1104'].map((c) => <option key={c}>{c}</option>)}</select>
        <button type="button" className={btnCls} onClick={create} disabled={busy || !!wpsError}><Plus className="h-3.5 w-3.5" /> Create WPS</button>
        {wpsError && <p role="alert" className="sm:col-span-4 text-[11px] text-rose-300">{wpsError}</p>}
      </div>

      {list.length > 0 && (
        <input
          className={`${inputCls} w-full min-h-[40px]`}
          placeholder="Search WPS records by number, process, metal, or code…"
          aria-label="Search WPS records"
          value={wpsQuery}
          onChange={(e) => setWpsQuery(e.target.value)}
        />
      )}

      <div className="space-y-1.5">
        {busy && list.length === 0 && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
        {visibleWps.map((w) => (
          <div key={w.id} className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-2.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12px] font-medium text-white">{w.wpsNumber} <span className="font-normal text-zinc-400">· {w.process} · {w.code} rev {w.revision}</span></div>
                <div className="text-[10px] text-zinc-400">{w.baseMetal} · {w.jointDesign} · {w.positions.join(', ')}{w.fillerMetal ? ` · ${w.fillerMetal}` : ''}{w.amperageRange ? ` · ${w.amperageRange}` : ''}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded px-1.5 py-0.5 text-[10px] ${w.status === 'approved' ? 'bg-emerald-500/20 text-emerald-200' : 'bg-zinc-700 text-zinc-300'}`}>{w.status}</span>
                {w.status !== 'approved' && <button type="button" className={ghostBtn} onClick={() => approve(w.id)}><ShieldCheck className="h-3 w-3" /> Approve</button>}
                <DeleteButton onDelete={() => del(w.id)} label="Delete" />
              </div>
            </div>
            {w.approvedBy && <div className="mt-1 text-[10px] text-emerald-400">approved by {w.approvedBy}</div>}
          </div>
        ))}
        {!busy && list.length === 0 && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No WPS documents yet.</div>}
        {!busy && list.length > 0 && visibleWps.length === 0 && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No WPS records match your search.</div>}
      </div>

      <PqrSection />
    </div>
  );
}

// ── PQR records — the qualification evidence a WPS stands on ────────
function PqrSection() {
  const [list, setList] = useState<Pqr[]>([]);
  const [pqrQuery, setPqrQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    pqrNumber: '', wpsNumber: '', process: 'SMAW', baseMetal: '', couponThickness: '',
    welder: '', testDate: '', tensileResult: 'not_recorded', bendResult: 'not_recorded', qualifiedRange: '',
  });
  // GB-1831: seed the auto number into the field itself, once — an
  // untouched field tracks the list, a touched one stays as typed.
  const pqrNumberTouched = useRef(false);

  const reload = useCallback(async () => {
    setBusy(true);
    const r = await run<{ pqr: Pqr[] }>('pqr-list');
    setList(r?.pqr || []);
    setBusy(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const pqrError = !form.welder.trim() || !form.wpsNumber.trim()
    ? 'Welder and the WPS number this record supports are required.'
    : (/(?:^|[^\d])-\d/.test(form.couponThickness) || /(?:^|[^\d])-\d/.test(form.qualifiedRange))
      ? 'Coupon thickness and qualified range cannot be negative.'
      : null;

  const create = async () => {
    if (pqrError) return;
    setBusy(true);
    const r = await run('pqr-create', { ...form });
    if (!r) { setBusy(false); return; }
    pqrNumberTouched.current = false;
    setForm({ pqrNumber: '', wpsNumber: '', process: 'SMAW', baseMetal: '', couponThickness: '', welder: '', testDate: '', tensileResult: 'not_recorded', bendResult: 'not_recorded', qualifiedRange: '' });
    await reload();
  };
  const del = async (id: string) => {
    await run('pqr-delete', { pqrId: id });
    await reload();
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const outcomeCls = (v?: string) => v === 'pass' ? 'bg-emerald-500/20 text-emerald-200' : v === 'fail' ? 'bg-rose-500/20 text-rose-200' : 'bg-zinc-700 text-zinc-300';

  // The number the server assigns when the field is left blank — shown in
  // the field so "(auto)" is a visible value, not an empty promise.
  const nextAutoPqrNumber = `PQR-${String(list.length + 1).padStart(3, '0')}`;
  useEffect(() => {
    if (!pqrNumberTouched.current && form.pqrNumber !== nextAutoPqrNumber) {
      setForm((f) => ({ ...f, pqrNumber: nextAutoPqrNumber }));
    }
  }, [nextAutoPqrNumber, form.pqrNumber]);

  const pqrNeedle = pqrQuery.trim().toLowerCase();
  const visiblePqr = list.filter((p) =>
    !pqrNeedle
    || `${p.pqrNumber} ${p.wpsNumber ?? ''} ${p.process} ${p.baseMetal} ${p.welder ?? ''} ${p.code}`.toLowerCase().includes(pqrNeedle));

  return (
    <div className="space-y-3 border-t border-zinc-800 pt-3">
      <div className="text-[10px] uppercase tracking-wider text-zinc-400">Procedure Qualification Records (PQR)</div>
      <div className="grid gap-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 sm:grid-cols-4">
        <input className={inputCls} placeholder="PQR number (auto)" aria-label="PQR number" value={form.pqrNumber} onChange={(e) => { pqrNumberTouched.current = true; set('pqrNumber')(e); }} />
        <input className={inputCls} placeholder="Supports WPS #" value={form.wpsNumber} onChange={set('wpsNumber')} />
        <select className={inputCls} value={form.process} onChange={set('process')}>{['SMAW', 'GMAW', 'GTAW', 'FCAW', 'SAW'].map((p) => <option key={p}>{p}</option>)}</select>
        <input className={inputCls} placeholder="Base metal" value={form.baseMetal} onChange={set('baseMetal')} />
        <input className={inputCls} placeholder="Coupon thickness" value={form.couponThickness} onChange={set('couponThickness')} />
        <input className={inputCls} placeholder="Welder" value={form.welder} onChange={set('welder')} />
        <label className="text-[10px] text-zinc-400">Test date<input type="date" className={`${inputCls} mt-0.5 w-full`} value={form.testDate} onChange={set('testDate')} /></label>
        <input className={inputCls} placeholder="Qualified range" value={form.qualifiedRange} onChange={set('qualifiedRange')} />
        <label className="text-[10px] text-zinc-400">Tensile test
          <select className={`${inputCls} mt-0.5 w-full`} value={form.tensileResult} onChange={set('tensileResult')}>
            <option value="not_recorded">not recorded</option><option value="pass">pass</option><option value="fail">fail</option>
          </select>
        </label>
        <label className="text-[10px] text-zinc-400">Bend test
          <select className={`${inputCls} mt-0.5 w-full`} value={form.bendResult} onChange={set('bendResult')}>
            <option value="not_recorded">not recorded</option><option value="pass">pass</option><option value="fail">fail</option>
          </select>
        </label>
        <button type="button" className={`${btnCls} sm:col-span-2`} onClick={create} disabled={busy || !!pqrError}><Plus className="h-3.5 w-3.5" /> Record PQR</button>
        {pqrError && <p role="alert" className="sm:col-span-4 text-[11px] text-rose-300">{pqrError}</p>}
      </div>

      {list.length > 0 && (
        <input
          className={`${inputCls} w-full min-h-[40px]`}
          placeholder="Search PQR records by number, process, metal, or welder…"
          aria-label="Search PQR records"
          value={pqrQuery}
          onChange={(e) => setPqrQuery(e.target.value)}
        />
      )}

      <div className="space-y-1.5">
        {visiblePqr.map((p) => (
          <div key={p.id} className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/40 p-2.5">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-white">{p.pqrNumber} <span className="font-normal text-zinc-400">· {p.process} · {p.code}</span></div>
              <div className="truncate text-[10px] text-zinc-400">
                {p.wpsNumber ? `supports ${p.wpsNumber} · ` : ''}{p.baseMetal}{p.couponThickness ? ` · coupon ${p.couponThickness}` : ''}{p.welder ? ` · ${p.welder}` : ''}{p.testDate ? ` · ${p.testDate}` : ''}{p.qualifiedRange ? ` · qualified ${p.qualifiedRange}` : ''}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className={`rounded px-1.5 py-0.5 text-[10px] ${outcomeCls(p.tensileResult)}`}>tensile {p.tensileResult === 'not_recorded' ? '—' : p.tensileResult}</span>
              <span className={`rounded px-1.5 py-0.5 text-[10px] ${outcomeCls(p.bendResult)}`}>bend {p.bendResult === 'not_recorded' ? '—' : p.bendResult}</span>
              <DeleteButton onDelete={() => del(p.id)} label="Delete" />
            </div>
          </div>
        ))}
        {!busy && list.length === 0 && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No PQRs recorded yet — a WPS stands on the PQR that qualified it.</div>}
        {!busy && list.length > 0 && visiblePqr.length === 0 && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No PQR records match your search.</div>}
      </div>
    </div>
  );
}

// ── Certs tab ───────────────────────────────────────────────────────
function CertsTab() {
  const [data, setData] = useState<{ certs: Cert[]; alerts: CertAlert[]; validCount: number; atRiskCount: number } | null>(null);
  const bumpOps = useContext(OpsRefreshCtx);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ welder: '', certType: 'AWS D1.1 Structural', certNumber: '', process: '', position: '', issuedBy: '', issuedDate: '', expiryDate: '' });

  const reload = useCallback(async () => {
    setBusy(true);
    setData(await run('cert-status', { warnDays: 60 }));
    setBusy(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  // FIX-welding-002: reversed cert dates (expiry before issued) were
  // accepted with no message and Add stayed enabled.
  const datesReversed = Boolean(form.issuedDate && form.expiryDate && form.expiryDate < form.issuedDate);
  // FIX-welding-002 (name half): the dates half was refused on both
  // sides, but the welder name was validated nowhere — "{bad" saved and
  // counted as a valid cert. A person's name carries letters, spaces,
  // hyphens, apostrophes and periods; anything else is refused here
  // and again in cert-add.
  const nameMalformed = Boolean(form.welder.trim() && /[^\p{L}\p{M} .'-]/u.test(form.welder.trim()));
  const add = async () => {
    if (!form.welder.trim() || datesReversed || nameMalformed) return;
    setBusy(true);
    await run('cert-add', { ...form });
    setForm({ welder: '', certType: 'AWS D1.1 Structural', certNumber: '', process: '', position: '', issuedBy: '', issuedDate: '', expiryDate: '' });
    await reload();
    bumpOps();
  };
  const renew = async (id: string, expiry: string) => {
    await run('cert-renew', { certId: id, expiryDate: expiry });
    await reload();
    bumpOps();
  };
  const del = async (id: string) => {
    await run('cert-delete', { certId: id });
    await reload();
    bumpOps();
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-3">
      <div className="grid gap-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 sm:grid-cols-4">
        <input className={inputCls} placeholder="Welder name" value={form.welder} onChange={set('welder')} />
        <select className={inputCls} value={form.certType} onChange={set('certType')}>
          {['AWS D1.1 Structural', 'AWS CWI', 'ASME Section IX', 'API 1104', '6G Pipe Certification'].map((c) => <option key={c}>{c}</option>)}
        </select>
        <input className={inputCls} placeholder="Cert number" value={form.certNumber} onChange={set('certNumber')} />
        <input className={inputCls} placeholder="Process" value={form.process} onChange={set('process')} />
        <input className={inputCls} placeholder="Position" value={form.position} onChange={set('position')} />
        <input className={inputCls} placeholder="Issued by" value={form.issuedBy} onChange={set('issuedBy')} />
        <label className="text-[10px] text-zinc-400">Issued<input type="date" className={`${inputCls} mt-0.5 w-full`} value={form.issuedDate} onChange={set('issuedDate')} /></label>
        <label className="text-[10px] text-zinc-400">Expires<input type="date" className={`${inputCls} mt-0.5 w-full`} value={form.expiryDate} onChange={set('expiryDate')} /></label>
        <button type="button" className={`${btnCls} sm:col-span-4`} onClick={add} disabled={busy || !form.welder.trim() || datesReversed || nameMalformed}><Plus className="h-3.5 w-3.5" /> Add certification</button>
        {datesReversed && (
          <p role="alert" className="text-[11px] text-rose-300 sm:col-span-4">Expiry date is before the issued date — a certification can&rsquo;t expire before it was issued.</p>
        )}
        {nameMalformed && (
          <p role="alert" className="text-[11px] text-rose-300 sm:col-span-4">Welder name contains characters that can&rsquo;t appear in a name — letters, spaces, hyphens, apostrophes and periods only.</p>
        )}
      </div>

      {data && (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Valid</div><div className="font-mono text-lg text-emerald-300">{data.validCount}</div></div>
          <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">At risk</div><div className="font-mono text-lg text-rose-300">{data.atRiskCount}</div></div>
        </div>
      )}

      {data && data.alerts.length > 0 && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
          <div className="mb-1 flex items-center gap-1 text-[10px] uppercase tracking-wider text-rose-300"><AlertTriangle className="h-3 w-3" /> Expiry &amp; continuity alerts</div>
          {data.alerts.map((a) => (
            <div key={a.certId} className="py-0.5 text-[11px] text-rose-200">{a.message}</div>
          ))}
        </div>
      )}

      <div className="space-y-1.5">
        {busy && !data && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
        {data?.certs.map((c) => <CertRow key={c.id} cert={c} onRenew={renew} onDelete={del} />)}
        {data && data.certs.length === 0 && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No certifications tracked.</div>}
      </div>
    </div>
  );
}

function CertRow({ cert, onRenew, onDelete }: { cert: Cert; onRenew: (id: string, expiry: string) => void; onDelete: (id: string) => void }) {
  const [expiry, setExpiry] = useState('');
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-2.5">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[12px] font-medium text-white">{cert.welder} <span className="font-normal text-zinc-400">· {cert.certType}</span></div>
          <div className="text-[10px] text-zinc-400">
            {cert.certNumber ? `#${cert.certNumber} · ` : ''}
            {cert.daysToExpiry != null ? (cert.daysToExpiry < 0 ? `expired ${Math.abs(cert.daysToExpiry)}d ago` : `expires in ${cert.daysToExpiry}d`) : 'no expiry'}
            {cert.daysSinceContinuity != null ? ` · ${cert.daysSinceContinuity}d since last use` : ''}
          </div>
        </div>
        <StandingBadge standing={cert.standing} />
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <input type="date" className={inputCls} value={expiry} onChange={(e) => setExpiry(e.target.value)} />
        <button type="button" className={ghostBtn} onClick={() => onRenew(cert.id, expiry)} disabled={!expiry}><RefreshCw className="h-3 w-3" /> Renew / log continuity</button>
        <span className="ml-auto"><DeleteButton onDelete={() => onDelete(cert.id)} label="Delete" /></span>
      </div>
    </div>
  );
}

// ── Photos tab ──────────────────────────────────────────────────────
/* eslint-disable @next/next/no-img-element */
function PhotosTab() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobId, setJobId] = useState('');
  const [photos, setPhotos] = useState<{ photos: WeldPhoto[]; byStage: Record<string, number> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [stage, setStage] = useState('after');
  const [caption, setCaption] = useState('');
  const [weldId, setWeldId] = useState('');
  // FIX-welding-012: camera/file upload for field photos.
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadJobs = useCallback(async () => {
    const cal = await run<{ days: CalendarDay[] }>('calendar', { rangeDays: 60 });
    const seen = new Map<string, Job>();
    (cal?.days || []).forEach((d) => d.jobs.forEach((j) => { if (!seen.has(j.id)) seen.set(j.id, { id: j.id, title: j.title }); }));
    setJobs([...seen.values()]);
  }, []);
  useEffect(() => { void loadJobs(); }, [loadJobs]);

  const loadPhotos = useCallback(async (id: string) => {
    if (!id) { setPhotos(null); return; }
    setBusy(true);
    setPhotos(await run('photo-list', { jobId: id }));
    setBusy(false);
  }, []);
  useEffect(() => { void loadPhotos(jobId); }, [jobId, loadPhotos]);

  const urlProblem = (() => {
    const t = url.trim();
    if (!t) return '';
    try {
      const u = new URL(t);
      if (u.protocol === 'http:' || u.protocol === 'https:') return '';
    } catch { /* not a url */ }
    return 'Photo address must start with http:// or https://';
  })();
  const attach = async () => {
    if (!jobId || !url.trim() || urlProblem) return;
    setBusy(true);
    await run('photo-attach', { jobId, url: url.trim(), stage, caption, weldId });
    setUrl(''); setCaption(''); setWeldId('');
    await loadPhotos(jobId);
  };
  const remove = async (photoId: string) => {
    await run('photo-remove', { jobId, photoId });
    await loadPhotos(jobId);
  };
  const uploadPhoto = async (file: File) => {
    if (!jobId || !file) return;
    setUploading(true);
    setUploadErr(null);
    try {
      // Existing upload path: raw file bytes, one DTU per file.
      const res = await fetch('/api/artifact/upload', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-Filename': encodeURIComponent(file.name),
          'X-Title': encodeURIComponent(file.name),
          'X-Domain': 'welding',
        },
        body: file,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.dtuId) throw new Error(data?.error || `Upload failed (${res.status})`);
      // The stored DTU streams back over http(s), which photo-attach accepts.
      const streamUrl = `${window.location.origin}/api/artifact/${data.dtuId}/stream`;
      await run('photo-attach', { jobId, url: streamUrl, stage, caption, weldId });
      setCaption(''); setWeldId('');
      await loadPhotos(jobId);
    } catch (e) {
      setUploadErr(String((e as Error)?.message || e));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-3">
      <select className={`${inputCls} w-full`} value={jobId} onChange={(e) => setJobId(e.target.value)}>
        <option value="">Select a job to document…</option>
        {jobs.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
      </select>

      {jobId && (
        <div className="grid gap-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 sm:grid-cols-4">
          <input className={`${inputCls} sm:col-span-2`} placeholder="Photo URL" aria-label="Photo URL" value={url} onChange={(e) => setUrl(e.target.value)} />
          <select className={inputCls} value={stage} onChange={(e) => setStage(e.target.value)}>
            {['before', 'fit-up', 'root-pass', 'fill', 'cap', 'after', 'ndt'].map((s) => <option key={s}>{s}</option>)}
          </select>
          <input className={inputCls} placeholder="Weld ID" value={weldId} onChange={(e) => setWeldId(e.target.value)} />
          <input className={`${inputCls} sm:col-span-3`} placeholder="Caption" value={caption} onChange={(e) => setCaption(e.target.value)} />
          <button type="button" className={btnCls} onClick={attach} disabled={busy || !url.trim() || !!urlProblem}><Camera className="h-3.5 w-3.5" /> Attach photo</button>
          {urlProblem && <p className="sm:col-span-4 text-[11px] text-rose-300">{urlProblem}</p>}
          <label className={`${ghostBtn} sm:col-span-4 justify-center`}>
            <Camera className="h-3 w-3" /> {uploading ? 'Uploading…' : 'Upload a field photo'}
            <input type="file" accept="image/*" capture="environment" aria-label="Upload a field photo" className="hidden" disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadPhoto(f); e.target.value = ''; }} />
          </label>
          {uploadErr && <p className="sm:col-span-4 text-[11px] text-rose-300">{uploadErr}</p>}
        </div>
      )}

      {photos && Object.keys(photos.byStage).length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(photos.byStage).map(([s, n]) => (
            <span key={s} className="rounded bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300">{s}: {n}</span>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {busy && !photos && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
        {photos?.photos.map((p) => (
          <div key={p.id} className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/40">
            <img src={p.url} alt={p.caption || p.stage} className="h-28 w-full object-cover" />
            <div className="p-1.5">
              <div className="flex items-center justify-between">
                <span className="rounded bg-orange-500/20 px-1.5 py-0.5 text-[9px] text-orange-200">{p.stage}</span>
                <DeleteButton onDelete={() => remove(p.id)} label="Remove" />
              </div>
              {p.caption && <div className="mt-0.5 line-clamp-2 text-[10px] text-zinc-400">{p.caption}</div>}
              {p.weldId && <div className="text-[9px] text-zinc-400">weld {p.weldId}</div>}
            </div>
          </div>
        ))}
      </div>
      {jobId && photos && photos.photos.length === 0 && !busy && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No photos for this job yet.</div>}
    </div>
  );
}
/* eslint-enable @next/next/no-img-element */

// ── Codes tab ───────────────────────────────────────────────────────
function CodesTab() {
  const [query, setQuery] = useState('');
  const [codeFilter, setCodeFilter] = useState('');
  const [results, setResults] = useState<CodeEntry[]>([]);
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const search = useCallback(async () => {
    setBusy(true);
    const r = await run<{ results: CodeEntry[]; codes: string[] }>('code-search', { query, code: codeFilter });
    setResults(r?.results || []);
    if (r?.codes) setCodes(r.codes);
    setBusy(false);
  }, [query, codeFilter]);
  useEffect(() => { void search(); }, [search]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input className={`${inputCls} w-full pl-8`} placeholder="Search AWS D1.1 / ASME IX / API 1104 clauses…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className={inputCls} value={codeFilter} onChange={(e) => setCodeFilter(e.target.value)}>
          <option value="">All codes</option>
          {codes.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {busy && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Searching…</div>}

      <div className="space-y-1.5">
        {results.map((c) => (
          <div key={c.id} className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
            <div className="flex items-center gap-2">
              <span className="rounded bg-orange-500/20 px-1.5 py-0.5 font-mono text-[10px] text-orange-200">{c.code} {c.clause}</span>
              <span className="text-[12px] font-medium text-white">{c.title}</span>
              {c.relevance != null && <span className="ml-auto text-[9px] text-zinc-400">relevance {c.relevance}</span>}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">{c.body}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {c.keywords.map((k) => <span key={k} className="rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] text-zinc-400">{k}</span>)}
            </div>
          </div>
        ))}
        {!busy && results.length === 0 && <div className="rounded border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-400">No matching clauses.</div>}
      </div>
    </div>
  );
}

// ── shell ───────────────────────────────────────────────────────────
export function WeldingOperations() {
  const [tab, setTab] = useState<OpsTab>('schedule');
  const [ops, setOps] = useState<{ activeJobs: number; completedJobs: number; pipelineValue: number; outstanding: number; collected: number; overdueInvoices: number; certAtRisk: number } | null>(null);
  // F8: the header refetches when a tab reports a mutation (opsTick), not
  // only when the tab changes — its figures used to lag every view's own
  // numbers until a tab switch remounted the read.
  const [opsTick, setOpsTick] = useState(0);
  const bumpOps = useCallback(() => setOpsTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    run<typeof ops>('ops-summary').then((r) => { if (alive) setOps(r); });
    return () => { alive = false; };
  }, [tab, opsTick]);

  const stats = useMemo(() => ops ? [
    { label: 'Active jobs', value: String(ops.activeJobs), tone: 'text-orange-300' },
    { label: 'Completed', value: String(ops.completedJobs), tone: 'text-emerald-300' },
    { label: 'Pipeline', value: fmt(ops.pipelineValue), tone: 'text-amber-300' },
    { label: 'Outstanding', value: fmt(ops.outstanding), tone: 'text-rose-300' },
    { label: 'Collected', value: fmt(ops.collected), tone: 'text-emerald-300' },
    { label: 'Overdue inv.', value: String(ops.overdueInvoices), tone: 'text-rose-300' },
    { label: 'Certs at risk', value: String(ops.certAtRisk), tone: 'text-amber-300' },
  ] : [], [ops]);

  return (
    <OpsRefreshCtx.Provider value={bumpOps}>
    <div className="space-y-3">
      <header className="flex items-center gap-2 border-b border-orange-500/15 pb-2">
        <CheckCircle2 className="h-4 w-4 text-orange-400" />
        <h2 className="text-sm font-semibold text-white">Field-service operations</h2>
      </header>

      {stats.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {stats.map((s) => (
            <div key={s.label} className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
              <div className="text-[9px] uppercase tracking-wider text-zinc-400">{s.label}</div>
              <div className={`font-mono text-base ${s.tone}`}>{s.value}</div>
            </div>
          ))}
        </div>
      )}

      <nav className="flex flex-wrap items-center gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs transition-colors ${tab === t.id ? 'bg-orange-500/20 text-orange-200' : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'}`}
          >
            <t.icon className="h-3.5 w-3.5" />{t.label}
          </button>
        ))}
      </nav>

      {tab === 'schedule' && <ScheduleTab />}
      {tab === 'quotes' && <QuotesTab />}
      {tab === 'invoices' && <InvoicesTab />}
      {tab === 'wps' && <WpsTab />}
      {tab === 'certs' && <CertsTab />}
      {tab === 'photos' && <PhotosTab />}
      {tab === 'codes' && <CodesTab />}
    </div>
    </OpsRefreshCtx.Provider>
  );
}
