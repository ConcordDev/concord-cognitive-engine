'use client';

/** Invoices (what people owe you) and bills (what you owe). Every step posts to the book. */
import { useEffect, useRef, useState } from 'react';
import { ThreadLine } from '@/components/threads/ThreadLine';
import { AccountPick, Ask, day, Field, run, Sheet, Sum, today, type Bill, type Invoice, type PageProps, type Settings } from './kit';
import css from './book.module.css';

const late = (due: string) => Math.max(0, Math.floor((Date.parse(today()) - Date.parse(due)) / 86_400_000));
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA');
const When = ({ due }: { due: string }) => (late(due) ? <span className={css.stamp} data-tone="bad">{late(due)} {late(due) === 1 ? 'day' : 'days'} late</span> : <span className={css.note}>due {day(due)}</span>);

/** `first` is an invoice to open straight away, and `firstBill` a bill, when a link from another app names one. */
export default function OwedPage(p: PageProps & { first?: string | null; firstBill?: string | null; refresh?: () => void }) {
  const [form, setForm] = useState<'invoice' | 'bill' | null>(null);
  const [paperId, setPaperId] = useState(p.first ?? null);
  const { ov, fmt } = p;
  const paper = ov.invoices.find((i) => i.id === paperId);
  const owing = ov.invoices.filter((i) => i.status === 'open');
  const bands: [string, number, number][] = [['Not due yet', -1, 0], ['1 to 30 days late', 0, 30], ['31 to 60 days', 30, 60], ['61 to 90 days', 60, 90], ['Over 90 days', 90, Infinity]];
  return (
    <>
      {form === 'invoice' && <NewInvoice {...p} close={() => setForm(null)} />}
      {form === 'bill' && <NewBill {...p} close={() => setForm(null)} />}
      <div className={css.halves}>
        <Invoices {...p} show={(i) => setPaperId(i.id)} add={form ? undefined : () => setForm('invoice')} />
        <Bills {...p} first={p.firstBill} add={form ? undefined : () => setForm('bill')} />
      </div>
      {owing.length > 0 && (
        <Sheet title="How late is the money you are owed?">
          <dl className={css.age}>{bands.map(([name, over, upTo]) => <div key={name}><dt>{name}</dt><dd><Sum>{fmt(owing.filter((i) => late(i.dueAt) > over && late(i.dueAt) <= upTo).reduce((n, i) => n + i.due, 0))}</Sum></dd></div>)}</dl>
        </Sheet>
      )}
      {paper && <Paper invoice={paper} settings={p.ov.settings} fmt={p.fmt} close={() => setPaperId(null)} refresh={p.refresh} />}
    </>
  );
}

function useOpenFirst<T extends { status: string; dueAt: string; issuedAt: string }>(all: T[]) {
  const [chosen, setEvery] = useState<boolean | null>(null);
  const every = chosen ?? all.length <= 12;
  const open = all.filter((x) => x.status === 'open').sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const rows = every ? [...open, ...all.filter((x) => x.status !== 'open')] : open;
  const toggle = all.length > open.length && <button type="button" className={css.link} aria-pressed={every} onClick={() => setEvery(!every)}>{every ? 'Hide finished' : `Show ${all.length - open.length} finished`}</button>;
  return { rows, toggle };
}

function Invoices({ ov, fmt, act, busy, show, add }: PageProps & { show: (i: Invoice) => void; add?: () => void }) {
  const { rows, toggle } = useOpenFirst(ov.invoices);
  return (
    <Sheet title="Owed to you" aside={<>{toggle}{add && <button type="button" className={css.main} onClick={add}>New invoice</button>}</>}>
      {rows.length === 0 ? <p className={css.empty}>{ov.invoices.length ? 'Every invoice is settled.' : 'No invoices yet. Make one and it goes straight into the book.'}</p> : (
        <ul className={css.lines}>
          {rows.map((i) => (
            <li key={i.id}>
              <div className={css.row}>
                <b style={{ flex: 1, minWidth: '9rem' }}>{i.customerName}</b>
                {i.status === 'open' ? <When due={i.dueAt} /> : <span className={css.stamp} data-tone={i.status === 'paid' ? 'good' : undefined}>{{ paid: `Paid ${i.paidAt ? day(i.paidAt) : ''}`, void: 'Void', credited: 'Credited' }[i.status]}</span>}
                <Sum><b>{fmt(i.status === 'open' ? i.due : i.total)}</b></Sum>
              </div>
              <div className={css.row}>
                <span className={css.note}>{i.number}, {day(i.issuedAt)}{i.status === 'open' && i.amountPaid ? `, ${fmt(i.amountPaid)} of ${fmt(i.total)} received` : ''}</span>
                <span style={{ flex: 1 }} />
                <button type="button" className={css.link} onClick={() => show(i)} aria-label={`Open ${i.number}`}>Open</button>
                {i.status === 'open' && (
                  <Ask open="Money received" label={`Amount, or blank for ${fmt(i.due)}`} confirm="Record it" busy={busy} onDone={(amount) => act(async () => {
                    const r = await run<{ invoice: Invoice }>('invoice-mark-paid', { id: i.id, paidAt: today(), ...(amount ? { amount: amount.replace(/[^\d.]/g, '') || -1 } : {}) });
                    return r.invoice.status === 'paid' ? `${i.number} is paid in full.` : `Part payment on ${i.number} is in the book.`;
                  })} />
                )}
                {i.status === 'open' && !i.amountPaid && <Ask open="Void" label="Why? (optional)" confirm="Void invoice" busy={busy} onDone={(reason) => act(async () => { await run('invoice-void', { id: i.id, reason }); return `${i.number} is void, and undone in the book.`; })} />}
                {i.status === 'paid' && <Ask open="Credit" label={`Amount, or blank for ${fmt(i.total)}`} confirm="Credit customer" busy={busy} onDone={(amount) => act(async () => { await run('invoice-credit-note', { id: i.id, ...(amount ? { amount: amount.replace(/[^\d.]/g, '') || -1 } : {}) }); return `Credit note for ${i.number} is in the book. You owe the customer that amount until you refund it.`; })} />}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function Bills({ ov, fmt, act, busy, add, first, refresh }: PageProps & { add?: () => void; first?: string | null; refresh?: () => void }) {
  const [openId, setOpen] = useState(first ?? null);
  const linked = useRef<HTMLLIElement>(null);
  useEffect(() => { linked.current?.scrollIntoView?.({ block: 'center' }); }, []);
  const { rows, toggle } = useOpenFirst(ov.bills);
  return (
    <Sheet title="You owe" aside={<>{toggle}{add && <button type="button" className={css.main} onClick={add}>New bill</button>}</>}>
      {rows.length === 0 ? <p className={css.empty}>{ov.bills.length ? 'Every bill is paid.' : 'No bills yet. Write one down when it arrives and you will see it before it is late.'}</p> : (
        <ul className={css.lines}>
          {rows.map((b) => (
            <li key={b.id} ref={b.id === first ? linked : undefined}>
              <div className={css.row}>
                <b style={{ flex: 1, minWidth: '9rem' }}>{b.vendorName}</b>
                {b.status === 'open' ? <When due={b.dueAt} /> : <span className={css.stamp} data-tone="good">Paid {b.paidAt ? day(b.paidAt) : ''}</span>}
                <Sum><b>{fmt(b.total)}</b></Sum>
              </div>
              <div className={css.row}>
                <span className={css.note}>{b.number}, {day(b.issuedAt)}{b.memo ? `, ${b.memo}` : ''}</span>
                <span style={{ flex: 1 }} />
                <button type="button" className={css.link} aria-expanded={openId === b.id} aria-label={`Send ${b.number} to another app`} onClick={() => setOpen(openId === b.id ? null : b.id)}>Send to…</button>
                {b.status === 'open' && <button type="button" className={css.link} disabled={busy} onClick={() => act(async () => { await run('bills-pay', { id: b.id, paidAt: today() }); return `${b.number} is marked paid from Cash. Concord records it; you make the payment yourself.`; })}>Mark paid</button>}
                <Ask open="Remove" label="Type yes to remove" confirm="Remove bill" required busy={busy} onDone={(t) => act(async () => { if (t.toLowerCase() !== 'yes') throw new Error('Nothing was removed.'); await run('bills-delete', { id: b.id }); return `${b.number} is removed. What it posted is undone, and both stay in the book.`; })} />
              </div>
              {openId === b.id && <ThreadLine on={`accounting.bill:${b.id}`} inline="strip" stamp={b.status} onChange={refresh} />}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

interface Item { description: string; qty: string; unitPrice: string }
const ITEM: Item = { description: '', qty: '1', unitPrice: '' };
const r2 = (n: number) => Math.round(n * 100) / 100;

function NewInvoice({ ov, fmt, act, busy, close }: PageProps & { close: () => void }) {
  const [who, setWho] = useState('');
  const [issuedAt, setIssued] = useState(today());
  const [dueAt, setDue] = useState(inDays(30));
  const [items, setItems] = useState<Item[]>([ITEM]);
  const [taxCodeId, setTax] = useState('');
  const [notes, setNotes] = useState('');
  const code = ov.taxCodes.find((t) => t.id === taxCodeId);
  const subtotal = r2(items.reduce((n, l) => n + r2((Number(l.qty) || 0) * (Number(l.unitPrice) || 0)), 0)), tax = code ? r2(subtotal * code.rate / 100) : 0;
  const set = (i: number, patch: Partial<Item>) => setItems(items.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <Sheet title="New invoice" aside={<button type="button" className={css.link} onClick={close}>Close</button>}>
      <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => {
        const r = await run<{ invoice: Invoice }>('invoice-create', { customerName: who, issuedAt, dueAt, taxCodeId: taxCodeId || undefined, notes, lines: items.map((l) => ({ description: l.description, qty: Number(l.qty), unitPrice: Number(l.unitPrice) })) });
        close();
        return `${r.invoice.number} for ${fmt(r.invoice.total)} is in the book. Open it to print or save it as a PDF.`;
      }); }}>
        <div className={css.halves}>
          <Field label="Customer"><input required maxLength={120} list="book-customers" value={who} onChange={(e) => setWho(e.target.value)} /></Field>
          <div className={css.two}>
            <Field label="Invoice date"><input type="date" required value={issuedAt} onChange={(e) => setIssued(e.target.value)} /></Field>
            <Field label="Due"><input type="date" required min={issuedAt} value={dueAt} onChange={(e) => setDue(e.target.value)} /></Field>
          </div>
        </div>
        <datalist id="book-customers">{[...new Set([...(ov.customers || []).map((c) => c.name), ...ov.invoices.map((i) => i.customerName)])].map((n) => <option key={n} value={n} />)}</datalist>
        {items.map((l, i) => (
          <div key={i} className={css.row} style={{ alignItems: 'end' }}>
            <div style={{ flex: '3 1 14rem' }}><Field label={`Item ${i + 1}`}><input required maxLength={200} value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></Field></div>
            <div style={{ flex: '1 1 4.5rem' }}><Field label={`Quantity ${i + 1}`}><input type="number" required min="0.001" step="any" value={l.qty} onChange={(e) => set(i, { qty: e.target.value })} /></Field></div>
            <div style={{ flex: '1 1 6.5rem' }}><Field label={`Price each ${i + 1}`}><input type="number" required min="0" step="any" inputMode="decimal" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value })} /></Field></div>
            {items.length > 1 && <button type="button" className={css.link} onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}>Remove</button>}
          </div>
        ))}
        <div className={css.halves}>
          <Field label="Note on the invoice (optional)"><input maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="How to pay you" /></Field>
          <Field label="Tax"><select value={taxCodeId} onChange={(e) => setTax(e.target.value)}><option value="">{ov.taxCodes.length ? 'No tax' : 'No tax. Add your rates on the Tax pack page'}</option>{ov.taxCodes.map((t) => <option key={t.id} value={t.id}>{t.name} {t.rate}%</option>)}</select></Field>
        </div>
        <div className={css.row}>
          <button type="button" className={css.btn} onClick={() => setItems([...items, ITEM])}>Add an item</button>
          <span style={{ flex: 1 }} />
          <span role="status">{tax ? <span className={css.note}>{fmt(subtotal)} and {fmt(tax)} {code?.name}, </span> : null}<Sum><b>{fmt(subtotal + tax)}</b></Sum></span>
          <button type="submit" className={css.main} disabled={busy || subtotal <= 0}>Make invoice</button>
        </div>
      </form>
    </Sheet>
  );
}

function NewBill({ ov, fmt, act, busy, close }: PageProps & { close: () => void }) {
  const [f, setF] = useState({ vendorName: '', total: '', expenseAccountId: '', issuedAt: today(), dueAt: inDays(30), memo: '' });
  return (
    <Sheet title="New bill" aside={<button type="button" className={css.link} onClick={close}>Close</button>}>
      <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => {
        const r = await run<{ bill: Bill }>('bills-create', { ...f, total: Number(f.total) });
        close();
        return `${r.bill.number} for ${fmt(r.bill.total)} is in the book, due ${day(r.bill.dueAt)}.`;
      }); }}>
        <div className={css.halves}>
          <Field label="Who is it from?"><input required maxLength={120} list="book-vendors" value={f.vendorName} onChange={(e) => setF({ ...f, vendorName: e.target.value })} /></Field>
          <AccountPick label="What is it for?" accounts={ov.accounts} value={f.expenseAccountId} onChange={(expenseAccountId) => setF({ ...f, expenseAccountId })} only={['expense', 'cogs', 'asset']} />
        </div>
        <datalist id="book-vendors">{(ov.vendors || []).map((v) => <option key={v.id} value={v.name} />)}</datalist>
        <div className={css.halves}>
          <Field label="Amount"><input type="number" required min="0.01" step="0.01" inputMode="decimal" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} /></Field>
          <div className={css.two}>
            <Field label="Bill date"><input type="date" required value={f.issuedAt} onChange={(e) => setF({ ...f, issuedAt: e.target.value })} /></Field>
            <Field label="Due"><input type="date" required value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></Field>
          </div>
        </div>
        <div className={css.row} style={{ alignItems: 'end' }}>
          <div style={{ flex: 1, minWidth: '12rem' }}><Field label="Note (optional)"><input maxLength={200} value={f.memo} onChange={(e) => setF({ ...f, memo: e.target.value })} /></Field></div>
          <button type="submit" className={css.main} disabled={busy || !f.expenseAccountId}>Add bill</button>
        </div>
      </form>
    </Sheet>
  );
}

function Paper({ invoice: i, settings, fmt, close, refresh }: { invoice: Invoice; settings: Settings; fmt: (n: number) => string; close: () => void; refresh?: () => void }) {
  const lines = i.lines?.length ? i.lines : [{ description: 'Work done', qty: 1, unitPrice: i.subtotal ?? i.total, amount: i.subtotal ?? i.total }];
  return (
    <div className={css.veil} role="dialog" aria-modal="true" aria-label={`Invoice ${i.number}`} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <style>{'@media print { body * { visibility: hidden; } #invoice-paper, #invoice-paper * { visibility: visible; } #invoice-paper { position: fixed; inset: 0; max-width: none; } }'}</style>
      <div className={css.row} style={{ maxWidth: '46rem', margin: '0 auto 0.8rem', justifyContent: 'flex-end' }}>
        <button type="button" autoFocus className={css.main} onClick={() => window.print()}>Print or save as PDF</button>
        <button type="button" className={css.btn} style={{ background: '#fff' }} onClick={close}>Close</button>
      </div>
      <div style={{ maxWidth: '46rem', margin: '0 auto 0.8rem' }}><ThreadLine on={`accounting.invoice:${i.id}`} inline="strip" stamp={`${i.status}${i.amountPaid}`} onChange={refresh} /></div>
      <article id="invoice-paper" className={css.invoice}>
        <div className={css.row} style={{ alignItems: 'start', marginBottom: '1.5rem' }}>
          <div style={{ flex: 1, minWidth: '12rem' }}><h2>{settings.bookName || 'Invoice'}</h2>{settings.details || (settings.bookName ? '' : 'Add your business name and address on the Books page.')}</div>
          <div style={{ textAlign: 'right' }}><h2>{i.number}</h2>{`Dated ${day(i.issuedAt)}\nDue ${day(i.dueAt)}`}</div>
        </div>
        <p style={{ marginBottom: '1.2rem' }}>To <b>{i.customerName}</b></p>
        <table className={css.ledger}>
          <thead><tr><th>Item</th><th className={css.num}>Qty</th><th className={css.num}>Each</th><th className={css.num}>Amount</th></tr></thead>
          <tbody>
            {lines.map((l, n) => <tr key={n}><td>{l.description}</td><td className={css.num}>{l.qty}</td><td className={css.num}><Sum>{fmt(l.unitPrice)}</Sum></td><td className={css.num}><Sum>{fmt(l.amount)}</Sum></td></tr>)}
            {!!i.tax && <tr><td colSpan={3}>{i.taxName} {i.taxRate}% on {fmt(i.subtotal || 0)}</td><td className={css.num}><Sum>{fmt(i.tax)}</Sum></td></tr>}
            {!!i.amountPaid && i.status === 'open' && <tr><td colSpan={3}>Received, thank you</td><td className={css.num}><Sum>{fmt(-i.amountPaid)}</Sum></td></tr>}
            <tr className={css.sum}><td colSpan={3}>{{ open: 'To pay', paid: 'Paid in full', void: 'Void', credited: 'Credited' }[i.status]}</td><td className={css.num}><Sum>{fmt(i.status === 'open' ? i.due : i.total)}</Sum></td></tr>
          </tbody>
        </table>
        {i.notes && <p style={{ marginTop: '1.2rem' }}>{i.notes}</p>}
      </article>
    </div>
  );
}
