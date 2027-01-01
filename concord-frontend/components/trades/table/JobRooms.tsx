'use client';

import { useState } from 'react';
import { Clock } from 'lucide-react';
import { tradesAct, usd } from '@/lib/trades/act';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { JobWork } from './JobWork';
import css from './table.module.css';
import { agreedTotal, billStatus, jobStatus, statusOf, today, when, type Invoice, type Job, type Table, type Work } from './work';

const solid = `${css.button} ${css.solid}`;

export function JobsRoom({ table, onOpen }: { table: Table; onOpen: (w: Work) => void }) {
  const { workList, work } = table;
  return (
    <section className={css.card} aria-label="Jobs">
      <h2>Jobs</h2>
      {!workList.length ? <p className={`mt-1 ${css.muted}`}>Write a quote and it shows up here. When the customer says yes, it becomes a job.</p> : (
        <ul className={`mt-3 ${css.jobs}`}>
          {workList.map((w) => {
            const total = w.invoice?.total ?? (w.job?.quoteId ? agreedTotal(w.job) : w.quote?.total);
            return (
              <li key={w.id}>
                <button type="button" className={css.job} aria-pressed={work?.id === w.id} onClick={() => onOpen(w)}>
                  <span className="flex items-baseline justify-between gap-2"><b className="min-w-0 break-words">{w.quote?.title ?? w.job?.description}</b>{total !== undefined ? <span className={css.money}>{usd(total)}</span> : null}</span>
                  <span className={`mt-1 block ${css.muted}`}>{w.job?.customerName ?? table.customers.find((c) => c.id === w.quote?.customerId)?.name}{w.job ? `, ${w.job.number}` : ''}</span>
                  <span className="mt-2 flex flex-wrap items-center gap-2"><span className={css.tag}>{statusOf(w)}</span>{w.job?.scheduledFor ? <span className={css.muted}>{when(w.job.scheduledFor)}</span> : null}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Pick one of the shop's people, or add the first one here. */
function People({ table, label, value, onChange, by }: { table: Table; label: string; value: string; onChange: (v: string) => void; by: 'id' | 'name' }) {
  const [name, setName] = useState<string | null>(null);
  if (name !== null) {
    return (
      <span className="flex items-end gap-2">
        <label className={css.label}>Name<input className={css.field} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
        <button type="button" className={css.button} disabled={table.busy || !name.trim()} onClick={() => void table.run(async () => { const t = (await tradesAct<{ technician: { id: string; name: string } }>('technicians-add', { name: name.trim() })).technician; onChange(t[by]); setName(null); })}>Add</button>
      </span>
    );
  }
  return (
    <label className={css.label}>{label}
      <select className={css.field} value={value} onChange={(e) => (e.target.value === '+' ? setName('') : onChange(e.target.value))}>
        <option value="">{by === 'id' ? 'Pick a person' : 'Nobody yet'}</option>
        {table.techs.map((t) => <option key={t.id} value={t[by]}>{t.name}</option>)}
        <option value="+">Add a person…</option>
      </select>
    </label>
  );
}

const hour = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });

export function ScheduleRoom({ table, onOpen }: { table: Table; onOpen: (w: Work) => void }) {
  const { work, workList } = table, job = work?.job ?? null;
  const booked = workList.filter((w) => w.job?.scheduledFor && !['invoiced', 'cancelled', 'completed'].includes(w.job.status)).sort((a, b) => a.job!.scheduledFor!.localeCompare(b.job!.scheduledFor!));
  return (
    <section className={css.card} aria-label="Schedule">
      <h2>{job ? job.description : 'Schedule'}</h2>
      {job ? <><BookForm key={`${job.id}:${job.scheduledFor}`} job={job} table={table} /><EndJob job={job} table={table} /></> : <p className={`mt-1 ${css.muted}`}>{work?.quote ? 'This quote becomes a job to book once the customer says yes.' : 'Accepted quotes are booked here.'}</p>}
      <h3 className="mt-5">Coming up</h3>
      {booked.length ? (
        <ul className={css.rows}>
          {booked.map((w) => <li key={w.id}><button type="button" className={css.quoted} onClick={() => onOpen(w)}><span className="min-w-0 flex-1"><b className="block break-words font-medium">{w.job!.description}</b><span className={css.muted}>{w.job!.customerName}{w.job!.assignedTech ? `, ${w.job!.assignedTech}` : ''}</span></span><span>{when(w.job!.scheduledFor!)}</span></button></li>)}
        </ul>
      ) : <p className={css.muted}>Nothing booked.</p>}
    </section>
  );
}

/** Call off a job that will not go ahead. Its quote and history stay on the record. */
function EndJob({ job, table }: { job: Job; table: Table }) {
  if (job.invoiceId || ['cancelled', 'completed', 'invoiced'].includes(job.status)) return null;
  return (
    <p className="mt-3">
      <StickyDeleteConfirm disabled={table.busy} armLabel="Cancel this job" armAriaLabel={`Cancel ${job.description}`}
        confirmLabel="Cancel the job? Its quote stays on the record." confirmAriaLabel="Yes, cancel the job" className={css.link}
        onConfirm={() => void table.run(async () => { await tradesAct('job-update-status', { id: job.id, status: 'cancelled' }); return 'Job cancelled. It is off the schedule.'; })} />
    </p>
  );
}

function BookForm({ job, table }: { job: Job; table: Table }) {
  const [date, setDate] = useState(job.scheduledFor?.slice(0, 10) ?? today());
  const [slot, setSlot] = useState(Number(job.scheduledFor?.slice(11, 13) ?? 9));
  const [tech, setTech] = useState(job.assignedTech ?? '');
  return (
    <>
      <p className={css.muted}>{job.scheduledFor ? `Booked for ${when(job.scheduledFor)}` : 'Not booked yet'}</p>
      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void table.run(async () => { await tradesAct('schedule-set', { jobId: job.id, date, slot, tech }); return `Booked for ${when(`${date}T${String(slot).padStart(2, '0')}:00`)}.`; }); }}>
        <label className={css.label}>Day<input className={css.field} type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className={css.label}>Start<select className={css.field} value={slot} onChange={(e) => setSlot(Number(e.target.value))}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hour(h)}</option>)}</select></label>
        <People table={table} label="Who" value={tech} onChange={setTech} by="name" />
        <button type="submit" disabled={table.busy} className={solid}>{job.scheduledFor ? 'Change booking' : 'Book it'}</button>
      </form>
    </>
  );
}

export function OnSiteRoom({ table }: { table: Table }) {
  const { work, busy, run } = table, job = work?.job ?? null;
  const [who, setWho] = useState('');
  if (!job) return <section className={css.card} aria-label="On site"><h2>On site</h2><p className={`mt-1 ${css.muted}`}>Once a customer says yes, the job’s hours, measurements and changes live here.</p></section>;
  const live = !job.invoiceId && job.status !== 'cancelled';
  return (
    <section className={`${css.card} grid gap-4`} aria-label="On site">
      <div><h2>{job.description}</h2><p className={css.muted}>{job.customerName}, {jobStatus(job).toLowerCase()}{job.quoteId ? `, ${usd(agreedTotal(job))} agreed` : ''}</p></div>
      {live ? (
        <div className="flex flex-wrap items-end gap-2">
          <People table={table} label="Hours for" value={who} onChange={setWho} by="id" />
          <button type="button" disabled={busy || !who} className={css.button} onClick={() => void run(async () => { await tradesAct('timesheets-clock-in', { technicianId: who, jobId: job.id }); return 'Clocked in on this job.'; })}><Clock className="h-4 w-4" aria-hidden />Clock in</button>
          <button type="button" disabled={busy || !who} className={css.button} onClick={() => void run(async () => { await tradesAct('timesheets-clock-out', { technicianId: who }); return 'Clocked out.'; })}>Clock out</button>
        </div>
      ) : null}
      <JobWork key={job.id} job={job} table={table} />
      {!job.quoteId ? <p className={css.muted}>This job was written without a quote, so there is no agreed price to change.</p> : null}
    </section>
  );
}

export function InvoiceRoom({ table }: { table: Table }) {
  const { work, invoices, busy, run } = table, job = work?.job ?? null, invoice = work?.invoice ?? null;
  const [due, setDue] = useState('');
  const waiting = job?.changeOrders?.find((o) => o.status === 'draft');
  const others = invoices.filter((i) => i.id !== invoice?.id);
  return (
    <>
      <section className={css.card} aria-label="Invoice">
        {invoice ? <Bill invoice={invoice} table={table} /> : job?.status === 'completed' && job.quoteId ? (
          <>
            <h2>{job.description}</h2>
            {waiting ? <p className={`mt-2 ${css.note} ${css.warn}`}>Change {waiting.number} is still waiting. Record the customer’s yes or no in On site first.</p> : (
              <form className="mt-2 flex flex-wrap items-end gap-3" onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const r = await tradesAct<{ invoice: { number: string; total: number }; loggedHours: number }>('invoice-from-job', { jobId: job.id, ...(due ? { dueDate: due } : {}) });
                  return `${r.invoice.number} made for ${usd(r.invoice.total)}.${r.loggedHours ? ` You logged ${r.loggedHours} hours; the quote already covers labour, so they weren't added.` : ''}`;
                });
              }}>
                <p className="w-full">What you quoted plus the changes the customer agreed to.</p>
                <label className={css.label}>Due date (optional)<input className={css.field} type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
                <button type="submit" disabled={busy} className={solid}>Make invoice for {usd(agreedTotal(job))}</button>
              </form>
            )}
          </>
        ) : (
          <><h2>Invoice</h2><p className={`mt-1 ${css.muted}`}>{job?.status === 'cancelled' ? 'This job was cancelled.' : job && !job.quoteId ? 'This job has no quote to bill from. Use Write an invoice below.' : 'When a job is finished, its invoice is made here from the quote.'}</p></>
        )}
      </section>
      {others.length ? (
        <section className={css.card} aria-label="Other invoices">
          <h2>Other invoices</h2>
          <ul className={css.rows}>
            {others.map((i) => <li key={i.id}><button type="button" className={css.quoted} disabled={!i.jobId} onClick={() => table.open(i.jobId!)}><span className="min-w-0 flex-1"><b className="block break-words font-medium">{i.customerName}</b><span className={css.muted}>{i.number}, {billStatus(i).toLowerCase()}</span></span><span className={css.money}>{usd(i.total)}</span></button></li>)}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function Bill({ invoice, table: { busy, run } }: { invoice: Invoice; table: Table }) {
  const owed = Math.round((invoice.total - invoice.amountPaid) * 100) / 100;
  const [amount, setAmount] = useState(String(owed));
  const [method, setMethod] = useState('cash');
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2>{invoice.number}</h2><span className={css.tag}>{billStatus(invoice)}</span></div>
      <p className={css.muted}>{invoice.customerName}{invoice.dueDate ? `, due ${new Date(`${invoice.dueDate}T00:00`).toLocaleDateString()}` : ''}</p>
      <ul className={`mt-2 ${css.rows}`}>
        {invoice.lineItems.map((l, i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 break-words">{l.description ?? l.desc}{l.qty !== 1 ? ` × ${l.qty}` : ''}</span><span className={css.money}>{usd(l.qty * l.unitPrice)}</span></li>)}
      </ul>
      <dl className={`mt-2 ${css.soft} ${css.sum}`}>
        {invoice.taxRate ? <><dt>Subtotal</dt><dd className={css.money}>{usd(invoice.subtotal)}</dd><dt>Tax {invoice.taxRate}%</dt><dd className={css.money}>{usd(invoice.tax)}</dd></> : null}
        <dt className="font-bold">Total</dt><dd className={`${css.money} font-bold`}>{usd(invoice.total)}</dd>
        {invoice.amountPaid > 0 ? <><dt>Paid</dt><dd className={css.money}>{usd(invoice.amountPaid)}</dd><dt>Still owed</dt><dd className={css.money}>{usd(owed)}</dd></> : null}
      </dl>
      {owed > 0 ? (
        <form key={owed} className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await tradesAct('invoices-record-payment', { id: invoice.id, amount: Number(amount), method }); setAmount(''); return `Recorded ${usd(Number(amount))}.`; }); }}>
          <p className={`w-full ${css.muted}`}>Concord doesn’t collect the money. Record what the customer paid you.</p>
          <label className={css.label}>Amount<input className={css.field} type="number" min={0.01} max={owed} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 140 }} /></label>
          <label className={css.label}>Paid by<select className={css.field} value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Cash</option><option value="check">Check</option><option value="ach">Bank transfer</option><option value="card">Card</option></select></label>
          <button type="submit" disabled={busy} className={css.button}>Record payment</button>
        </form>
      ) : null}
    </>
  );
}
