'use client';

/**
 * QuotedJobsPanel — a job after the customer said yes: what to cut and build,
 * sizes measured on site, changes to agree with the customer, and the one
 * invoice at the end. Kay runs the same actions (server/lib/trades-job-flow.js).
 */

import { useCallback, useEffect, useState } from 'react';
import { HardHat, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { designSays, tradesAct, usd } from '@/lib/trades/act';

interface Line { desc: string; qty: number; unitPrice: number; credit?: boolean; needsPrice?: boolean; noCharge?: boolean }
interface ChangeOrder { id: string; number: number; status: 'draft' | 'approved' | 'declined'; reason: string; lineItems: Line[]; total: number; taxRate: number }
interface SiteChange { id: string; part: string; what: string; from: string; to: string; headline: string; verdict: string; failing: string[]; status: string }
interface Job {
  id: string; number: string; customerName: string; description: string; status: string; quoteId?: string; quotedTotal?: number; invoiceId?: string;
  design?: { id: string; name: string; ready: boolean; headline: string };
  siteChanges?: SiteChange[]; changeOrders?: ChangeOrder[];
}
interface Dimension { id: string; part: string; what: string; now: string }
interface Sheet { design: { headline: string; ready: boolean }; parts: { names: string[]; qty: number; stock?: string; size?: string; material?: string }[]; stock: { material: string | null; section: string; stockLength: string; buy: number; bars: { cuts: { name: string; length: string }[]; left: string }[] }[]; steps: { text: string }[] }

const card = 'rounded-xl border border-white/10 bg-[#111] p-4';
const primary = 'inline-flex min-h-10 items-center gap-1.5 rounded-full bg-teal-400 px-4 text-[13px] font-medium text-black hover:bg-teal-300 disabled:opacity-50';
const quiet = 'inline-flex min-h-10 items-center rounded-full border border-white/15 px-4 text-[13px] text-zinc-200 hover:bg-white/5 disabled:opacity-50';
const field = 'min-h-10 rounded-md border border-white/15 bg-black/40 px-2 text-[13px] text-zinc-100';
const STATUS: Record<string, string> = { unassigned: 'Not started', dispatched: 'Sent out', 'en-route': 'On the way', 'on-site': 'On site', completed: 'Finished', invoiced: 'Invoiced', cancelled: 'Cancelled' };

export default function QuotedJobsPanel() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setJobs((await tradesAct<{ jobs: Job[] }>('job-list')).jobs.filter((j) => j.quoteId)); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Your jobs did not load.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error && !jobs) return <div className={card}><p role="alert" className="text-sm text-rose-300">{error}</p><button type="button" className={cn(quiet, 'mt-3')} onClick={() => void load()}>Try again</button></div>;
  if (!jobs) return <div className={cn(card, 'flex items-center gap-2 text-sm text-zinc-400')}><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading jobs</div>;
  if (!jobs.length) return <div className={cn(card, 'py-10 text-center text-sm text-zinc-400')}><HardHat className="mx-auto mb-2 h-6 w-6 opacity-40" aria-hidden />When a customer accepts a quote, its job shows up here.</div>;
  return <div className="space-y-4"><h2 className="text-lg font-medium text-zinc-50">Quoted jobs</h2>{jobs.map((j) => <QuotedJob key={j.id} job={j} reload={load} />)}</div>;
}

function QuotedJob({ job, reload }: { job: Job; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [sizes, setSizes] = useState<Dimension[] | null>(null);
  const [billing, setBilling] = useState(false);
  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setNote(null);
    try { const said = await fn(); if (said) setNote({ text: said }); await reload(); }
    catch (e) { setNote({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true }); }
    setBusy(false);
  };
  const open = !job.invoiceId && job.status !== 'cancelled';
  const waiting = job.changeOrders?.find((o) => o.status === 'draft');
  const agreed = (job.changeOrders ?? []).filter((o) => o.status === 'approved');
  const total = (job.quotedTotal ?? 0) + agreed.reduce((n, o) => n + o.total, 0);
  const measured = (job.siteChanges ?? []).filter((c) => c.status === 'proposed');

  return (
    <article className={card} aria-label={job.description} data-testid="quoted-job">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[15px] font-medium text-zinc-50">{job.description}</h3>
        <span className="text-[13px] text-zinc-400">{job.customerName} · {STATUS[job.status] ?? job.status}</span>
        <span className="ml-auto text-[15px] tabular-nums text-teal-300">{usd(total)}</span>
      </header>
      {job.design ? <p className={cn('mt-1 text-[13px]', job.design.ready ? 'text-zinc-400' : 'text-amber-300')}>{designSays(job.design.headline)}</p> : null}

      <div className="mt-3 flex flex-wrap gap-2">
        {job.design ? <button type="button" disabled={busy} className={quiet} aria-expanded={!!sheet} onClick={() => (sheet ? setSheet(null) : void run(async () => { setSheet(await tradesAct<Sheet>('job-build-sheet', { jobId: job.id })); }))}>{sheet ? 'Hide build sheet' : 'Build sheet'}</button> : null}
        {job.design && open ? <button type="button" disabled={busy} className={quiet} aria-expanded={!!sizes} onClick={() => (sizes ? setSizes(null) : void run(async () => { setSizes((await tradesAct<{ dimensions: Dimension[] }>('site-measure', { jobId: job.id })).dimensions); }))}>Measured on site</button> : null}
        {job.design && open && !waiting ? <button type="button" disabled={busy} className={quiet} onClick={() => void run(async () => ((await tradesAct<{ changed: boolean }>('change-order-from-design', { jobId: job.id })).changed ? undefined : 'The design is the same as the one the customer agreed to.'))}>Check for design changes</button> : null}
        {open && job.status !== 'completed' ? <button type="button" disabled={busy} className={quiet} onClick={() => void run(async () => { await tradesAct('job-update-status', { id: job.id, status: 'completed' }); })}>Mark finished</button> : null}
        {open && job.status === 'completed' && !billing ? <button type="button" disabled={busy || !!waiting} className={primary} onClick={() => setBilling(true)}>Invoice this job</button> : null}
      </div>

      {billing && open ? <InvoiceForm total={total} busy={busy} onCancel={() => setBilling(false)} onMake={(dueDate) => void run(async () => {
        const r = await tradesAct<{ invoice: { number: string; total: number }; loggedHours: number }>('invoice-from-job', { jobId: job.id, ...(dueDate ? { dueDate } : {}) });
        setBilling(false);
        return `${r.invoice.number} made for ${usd(r.invoice.total)}.${r.loggedHours ? ` You logged ${r.loggedHours} hours; the quote already covers labour, so they weren't added.` : ''}`;
      })} /> : null}
      {note ? <p role={note.bad ? 'alert' : 'status'} className={cn('mt-3 text-[13px]', note.bad ? 'text-rose-300' : 'text-zinc-300')}>{note.text}</p> : null}

      {sizes ? <MeasureForm sizes={sizes} busy={busy} onMeasure={(dimension, value) => void run(async () => {
        const r = await tradesAct<{ matches?: boolean }>('site-measure', { jobId: job.id, dimension, value });
        if (r.matches) return 'That matches the design.';
        setSizes(null);
      })} /> : null}
      {open ? measured.map((c) => (
        <section key={c.id} className="mt-3 rounded-lg border border-white/10 p-3 text-[13px] text-zinc-300">
          <p className="text-zinc-100">{c.part} {c.what}: {c.to} measured, {c.from} in the design.</p>
          <p className={cn('mt-1', c.verdict === 'passes_checked' ? 'text-emerald-300' : 'text-amber-300')}>At that size: {designSays(c.headline)}</p>
          {c.failing.length ? <p className="mt-1 text-amber-300">{c.failing.join('; ')}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={primary} onClick={() => void run(async () => { await tradesAct('site-change-apply', { jobId: job.id, changeId: c.id }); setSheet(null); })}>Update the design</button>
            <button type="button" disabled={busy} className={quiet} onClick={() => void run(async () => { await tradesAct('site-change-dismiss', { jobId: job.id, changeId: c.id }); })}>Leave it</button>
          </div>
        </section>
      )) : null}

      {(job.changeOrders ?? []).map((o) => (o.status === 'draft' && open
        ? <DraftChange key={`${o.id}:${o.lineItems.map((l) => l.desc).join('|')}`} order={o} busy={busy}
          onSave={(lineItems) => run(async () => { await tradesAct('change-order-update', { jobId: job.id, changeOrderId: o.id, lineItems }); })}
          onAgree={(lineItems) => run(async () => {
            await tradesAct('change-order-update', { jobId: job.id, changeOrderId: o.id, lineItems });
            await tradesAct('change-order-approve', { jobId: job.id, changeOrderId: o.id });
            setSheet(null);
          })}
          onDecline={() => run(async () => { await tradesAct('change-order-decline', { jobId: job.id, changeOrderId: o.id }); return 'Kept to the original agreement. The ConKay design still has the change, so put it back there if you are building the original.'; })} />
        : <p key={o.id} className="mt-2 text-[13px] text-zinc-400">Change {o.number}: {o.status === 'approved' ? `agreed, ${usd(o.total)}` : o.status === 'declined' ? 'the customer said no' : 'not settled'}</p>))}

      {sheet ? <BuildSheet sheet={sheet} /> : null}
    </article>
  );
}

function InvoiceForm({ total, busy, onMake, onCancel }: { total: number; busy: boolean; onMake: (due: string) => void; onCancel: () => void }) {
  const [due, setDue] = useState('');
  return (
    <form className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-white/10 p-3" onSubmit={(e) => { e.preventDefault(); onMake(due); }}>
      <label className="text-[13px] text-zinc-300">Due date (optional)<input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={cn(field, 'mt-1 block')} /></label>
      <button type="submit" disabled={busy} className={primary}>Make invoice for {usd(total)}</button>
      <button type="button" disabled={busy} className={quiet} onClick={onCancel}>Cancel</button>
    </form>
  );
}

function MeasureForm({ sizes, busy, onMeasure }: { sizes: Dimension[]; busy: boolean; onMeasure: (dimension: string, value: string) => void }) {
  const [dim, setDim] = useState(sizes[0]?.id ?? '');
  const [value, setValue] = useState('');
  if (!sizes.length) return <p className="mt-3 text-[13px] text-zinc-400">This design has no sizes to measure.</p>;
  return (
    <form className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-white/10 p-3" onSubmit={(e) => { e.preventDefault(); onMeasure(dim, value); }}>
      <label className="min-w-0 text-[13px] text-zinc-300">What you measured
        <select value={dim} onChange={(e) => setDim(e.target.value)} className={cn(field, 'mt-1 block max-w-full')}>{sizes.map((d) => <option key={d.id} value={d.id}>{d.part} {d.what} ({d.now})</option>)}</select>
      </label>
      <label className="text-[13px] text-zinc-300">Size and unit<input value={value} onChange={(e) => setValue(e.target.value)} placeholder="24 1/4 in" className={cn(field, 'mt-1 block w-32')} /></label>
      <button type="submit" disabled={busy || !value.trim()} className={primary}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}Check the design</button>
    </form>
  );
}

function DraftChange({ order, busy, onSave, onAgree, onDecline }: { order: ChangeOrder; busy: boolean; onSave: (l: Line[]) => void; onAgree: (l: Line[]) => void; onDecline: () => void }) {
  const [lines, setLines] = useState(order.lineItems);
  const sum = lines.reduce((n, l) => n + (l.credit ? -1 : 1) * l.qty * (l.unitPrice || 0), 0);
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const unready = lines.some((l) => l.needsPrice && !(l.unitPrice > 0) && !l.noCharge);
  return (
    <section className="mt-3 rounded-lg border border-amber-400/30 p-3 text-[13px] text-zinc-300" aria-label={`Change ${order.number}`}>
      <p className="font-medium text-zinc-100">Change {order.number}: to agree with the customer</p>
      {order.reason ? <p className="mt-0.5">{order.reason}</p> : null}
      <ul className="mt-2 space-y-2">
        {lines.map((l, i) => (
          <li key={l.desc} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 basis-48">{l.desc}{l.qty !== 1 ? ` × ${l.qty}` : ''}</span>
            {l.needsPrice ? <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!l.noCharge} onChange={(e) => set(i, { noCharge: e.target.checked, ...(e.target.checked ? { unitPrice: 0 } : {}) })} />No charge</label> : null}
            <label className="flex items-center gap-1">{l.credit ? '−$' : '$'}<input type="number" min={0} step="0.01" aria-label={`Price: ${l.desc}`} disabled={!!l.noCharge} value={l.unitPrice || ''} onChange={(e) => set(i, { unitPrice: Number(e.target.value) })} className={cn(field, 'w-24 tabular-nums')} /></label>
          </li>
        ))}
      </ul>
      <p className="mt-2 tabular-nums text-zinc-100">{sum < 0 ? 'Takes off' : 'Adds'} {usd(Math.abs(sum * (1 + order.taxRate / 100)))}{order.taxRate ? ' with tax' : ''}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy || unready} className={primary} onClick={() => onAgree(lines)}>Customer agreed</button>
        <button type="button" disabled={busy} className={quiet} onClick={() => onSave(lines)}>Save prices</button>
        <button type="button" disabled={busy} className={quiet} onClick={onDecline}>Customer said no</button>
      </div>
    </section>
  );
}

function BuildSheet({ sheet }: { sheet: Sheet }) {
  return (
    <section className="mt-3 rounded-lg border border-white/10 p-3 text-[13px] text-zinc-300" aria-label="Build sheet">
      {!sheet.design.ready ? <p className="mb-2 text-amber-300">{designSays(sheet.design.headline)}</p> : null}
      <h4 className="font-medium text-zinc-100">Parts</h4>
      <ul className="mt-1 space-y-1">{sheet.parts.map((p, i) => <li key={i}>{p.qty} × {p.names.join(', ')}{[p.stock, p.size, p.material].filter(Boolean).length ? `: ${[p.stock, p.size, p.material].filter(Boolean).join(', ')}` : ''}</li>)}</ul>
      {sheet.stock.length ? <><h4 className="mt-3 font-medium text-zinc-100">Buy and cut</h4><ul className="mt-1 space-y-1">{sheet.stock.map((b, i) => <li key={i}>{b.buy} × {[b.section, b.material].filter(Boolean).join(', ')}, {b.stockLength} long{b.bars.map((bar, k) => <span key={k} className="block pl-4 text-zinc-400">Bar {k + 1}: {bar.cuts.map((c) => `${c.name} ${c.length}`).join(', ')}; {bar.left} left over</span>)}</li>)}</ul></> : null}
      {sheet.steps.length ? <><h4 className="mt-3 font-medium text-zinc-100">Order of work</h4><ol className="mt-1 list-decimal space-y-1 pl-5">{sheet.steps.map((s, i) => <li key={i}>{s.text}</li>)}</ol></> : null}
    </section>
  );
}
