'use client';

/**
 * JobWork — one job after the customer said yes: what to cut and build, sizes
 * measured on site, and changes to agree with the customer. Kay runs the same
 * actions (server/lib/trades-job-flow.js).
 */

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { designSays, tradesAct, usd } from '@/lib/trades/act';
import css from './table.module.css';
import type { ChangeOrder, Job, Line, Table } from './work';

interface Dimension { id: string; part: string; what: string; now: string }
interface Sheet { design: { headline: string; ready: boolean }; parts: { names: string[]; qty: number; stock?: string; size?: string; material?: string }[]; stock: { material: string | null; section: string; stockLength: string; buy: number; bars: { cuts: { name: string; length: string }[]; left: string }[] }[]; steps: { text: string }[] }
const solid = `${css.button} ${css.solid}`;

export function JobWork({ job, table }: { job: Job; table: Table }) {
  const { busy, run } = table;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [sizes, setSizes] = useState<Dimension[] | null>(null);
  const open = !job.invoiceId && job.status !== 'cancelled';
  const orders = job.changeOrders ?? [];
  const drafted = orders.some((o) => o.status === 'draft' && o.design);
  const measured = (job.siteChanges ?? []).filter((c) => c.status === 'proposed');

  return (
    <div className="grid gap-3">
      {job.design ? <p className={`${css.note} ${job.design.ready ? '' : css.warn}`}>{designSays(job.design.headline)}</p> : null}

      <div className={css.bar}>
        {job.design ? <button type="button" disabled={busy} className={css.button} aria-expanded={!!sheet} onClick={() => (sheet ? setSheet(null) : void run(async () => { setSheet(await tradesAct<Sheet>('job-build-sheet', { jobId: job.id })); }))}>{sheet ? 'Hide build sheet' : 'Build sheet'}</button> : null}
        {job.design && open ? <button type="button" disabled={busy} className={css.button} aria-expanded={!!sizes} onClick={() => (sizes ? setSizes(null) : void run(async () => { setSizes((await tradesAct<{ dimensions: Dimension[] }>('site-measure', { jobId: job.id })).dimensions); }))}>Measured on site</button> : null}
        {job.design && open && !drafted ? <button type="button" disabled={busy} className={css.button} onClick={() => void run(async () => ((await tradesAct<{ changed: boolean }>('change-order-from-design', { jobId: job.id })).changed ? undefined : 'The design is the same as the one the customer agreed to.'))}>Check for design changes</button> : null}
      </div>

      {sizes ? <MeasureForm sizes={sizes} busy={busy} onMeasure={(dimension, value) => void run(async () => {
        const r = await tradesAct<{ matches?: boolean }>('site-measure', { jobId: job.id, dimension, value });
        if (r.matches) return 'That matches the design.';
        setSizes(null);
      })} /> : null}
      {open ? measured.map((c) => (
        <section key={c.id} className={css.soft}>
          <p className="font-medium">{c.part} {c.what}: {c.to} measured, {c.from} in the design.</p>
          <p className={`mt-2 ${css.note} ${c.verdict === 'passes_checked' ? '' : css.warn}`}>At that size: {designSays(c.headline)}</p>
          {c.failing.length ? <p className={`mt-1 ${css.note} ${css.warn}`}>{c.failing.join('; ')}</p> : null}
          <div className={`mt-2 ${css.bar}`}>
            <button type="button" disabled={busy} className={solid} onClick={() => void run(async () => { await tradesAct('site-change-apply', { jobId: job.id, changeId: c.id }); setSheet(null); })}>Update the design</button>
            <button type="button" disabled={busy} className={css.button} onClick={() => void run(async () => { await tradesAct('site-change-dismiss', { jobId: job.id, changeId: c.id }); })}>Leave it</button>
          </div>
        </section>
      )) : null}

      {orders.map((o) => (o.status === 'draft' && open
        ? <DraftChange key={`${o.id}:${o.lineItems.map((l) => l.desc).join('|')}`} order={o} busy={busy}
          onSave={(lineItems) => run(async () => { await tradesAct('change-order-update', { jobId: job.id, changeOrderId: o.id, lineItems }); })}
          onAgree={(lineItems) => run(async () => {
            await tradesAct('change-order-update', { jobId: job.id, changeOrderId: o.id, lineItems });
            await tradesAct('change-order-approve', { jobId: job.id, changeOrderId: o.id });
            setSheet(null);
          })}
          onDecline={() => run(async () => { await tradesAct('change-order-decline', { jobId: job.id, changeOrderId: o.id }); return !o.design ? 'Kept to the original agreement.' : 'Kept to the original agreement. The ConKay design still has the change, so put it back there if you are building the original.'; })} />
        : <p key={o.id} className={css.muted}>Change {o.number}: {o.status === 'approved' ? `agreed, ${usd(o.total)}` : o.status === 'declined' ? 'the customer said no' : 'not settled'}</p>))}

      {open && job.quoteId ? <ExtraWork job={job} table={table} /> : null}
      {sheet ? <BuildSheet sheet={sheet} /> : null}
    </div>
  );
}

/** Work agreed on site that isn't in any design: priced here, billed only once the customer says yes. */
function ExtraWork({ job, table: { busy, run } }: { job: Job; table: Table }) {
  const [desc, setDesc] = useState('');
  const [amount, setAmount] = useState('');
  return (
    <form className={`${css.soft} flex flex-wrap items-end gap-2`} onSubmit={(e) => {
      e.preventDefault();
      void run(async () => { await tradesAct('change-order-create', { jobId: job.id, desc, amount: Number(amount) }); setDesc(''); setAmount(''); });
    }}>
      <label className={css.label} style={{ flex: '1 1 200px' }}>Extra work<input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Add an outlet by the window" maxLength={500} className={css.field} /></label>
      <label className={css.label}>Price before tax<input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={css.field} style={{ width: 130 }} /></label>
      <button type="submit" disabled={busy || !desc.trim() || !Number(amount)} className={css.button}>Add change</button>
    </form>
  );
}

function MeasureForm({ sizes, busy, onMeasure }: { sizes: Dimension[]; busy: boolean; onMeasure: (dimension: string, value: string) => void }) {
  const [dim, setDim] = useState(sizes[0]?.id ?? '');
  const [value, setValue] = useState('');
  if (!sizes.length) return <p className={css.muted}>This design has no sizes to measure.</p>;
  return (
    <form className={`${css.soft} flex flex-wrap items-end gap-2`} onSubmit={(e) => { e.preventDefault(); onMeasure(dim, value); }}>
      <label className={css.label} style={{ minWidth: 0 }}>What you measured
        <select value={dim} onChange={(e) => setDim(e.target.value)} className={css.field}>{sizes.map((d) => <option key={d.id} value={d.id}>{d.part} {d.what} ({d.now})</option>)}</select>
      </label>
      <label className={css.label}>Size and unit<input value={value} onChange={(e) => setValue(e.target.value)} placeholder="24 1/4 in" className={css.field} /></label>
      <button type="submit" disabled={busy || !value.trim()} className={solid}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}Check the design</button>
    </form>
  );
}

function DraftChange({ order, busy, onSave, onAgree, onDecline }: { order: ChangeOrder; busy: boolean; onSave: (l: Line[]) => void; onAgree: (l: Line[]) => void; onDecline: () => void }) {
  const [lines, setLines] = useState(order.lineItems);
  const sum = lines.reduce((n, l) => n + (l.credit ? -1 : 1) * l.qty * (l.unitPrice || 0), 0);
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const unready = lines.some((l) => l.needsPrice && !(l.unitPrice > 0) && !l.noCharge);
  return (
    <section className={css.soft} aria-label={`Change ${order.number}`}>
      <p className="font-medium">Change {order.number}: to agree with the customer</p>
      {order.reason ? <p className="mt-0.5">{order.reason}</p> : null}
      <ul className="mt-2 space-y-2">
        {lines.map((l, i) => (
          <li key={l.desc} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 basis-48">{l.desc}{l.qty !== 1 ? ` × ${l.qty}` : ''}</span>
            {l.needsPrice ? <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!l.noCharge} onChange={(e) => set(i, { noCharge: e.target.checked, ...(e.target.checked ? { unitPrice: 0 } : {}) })} />No charge</label> : null}
            <label className="flex items-center gap-1">{l.credit ? '−$' : '$'}<input type="number" min={0} step="0.01" aria-label={`Price: ${l.desc}`} disabled={!!l.noCharge} value={l.unitPrice || ''} onChange={(e) => set(i, { unitPrice: Number(e.target.value) })} className={css.field} style={{ width: 110 }} /></label>
          </li>
        ))}
      </ul>
      <p className="mt-2 font-medium tabular-nums">{sum < 0 ? 'Takes off' : 'Adds'} {usd(Math.abs(sum * (1 + order.taxRate / 100)))}{order.taxRate ? ' with tax' : ''}</p>
      <div className={`mt-2 ${css.bar}`}>
        <button type="button" disabled={busy || unready} className={solid} onClick={() => onAgree(lines)}>Customer agreed</button>
        <button type="button" disabled={busy} className={css.button} onClick={() => onSave(lines)}>Save prices</button>
        <button type="button" disabled={busy} className={css.button} onClick={onDecline}>Customer said no</button>
      </div>
    </section>
  );
}

function BuildSheet({ sheet }: { sheet: Sheet }) {
  return (
    <section className={css.soft} aria-label="Build sheet">
      {!sheet.design.ready ? <p className={`mb-2 ${css.note} ${css.warn}`}>{designSays(sheet.design.headline)}</p> : null}
      <h4 className="font-medium">Parts</h4>
      <ul className="mt-1 space-y-1">{sheet.parts.map((p, i) => <li key={i}>{p.qty} × {p.names.join(', ')}{[p.stock, p.size, p.material].filter(Boolean).length ? `: ${[p.stock, p.size, p.material].filter(Boolean).join(', ')}` : ''}</li>)}</ul>
      {sheet.stock.length ? <><h4 className="mt-3 font-medium">Buy and cut</h4><ul className="mt-1 space-y-1">{sheet.stock.map((b, i) => <li key={i}>{b.buy} × {[b.section, b.material].filter(Boolean).join(', ')}, {b.stockLength} long{b.bars.map((bar, k) => <span key={k} className="block pl-4">Bar {k + 1}: {bar.cuts.map((c) => `${c.name} ${c.length}`).join(', ')}; {bar.left} left over</span>)}</li>)}</ul></> : null}
      {sheet.steps.length ? <><h4 className="mt-3 font-medium">Order of work</h4><ol className="mt-1 list-decimal space-y-1 pl-5">{sheet.steps.map((s, i) => <li key={i}>{s.text}</li>)}</ol></> : null}
    </section>
  );
}
