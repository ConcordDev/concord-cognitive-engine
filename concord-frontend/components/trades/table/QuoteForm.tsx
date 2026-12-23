'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { tradesAct, usd } from '@/lib/trades/act';
import css from './table.module.css';
import type { Quote, Table } from './work';

const SOURCES = ['Price book', 'Marketplace', 'ConKay design', 'Supplier list', 'You set this'];
interface Draft { key: number; desc: string; qty: string; price: string; source: string }
let keys = 0;
const line = (l: Partial<Omit<Draft, 'key'>> = {}): Draft => ({ key: ++keys, desc: '', qty: '1', price: '', source: 'You set this', ...l });

/** Write a quote, or change a draft. What the customer already has is never rewritten. */
export function QuoteForm({ table, quote, onDone }: { table: Table; quote: Quote | null; onDone: (id: string | null) => void }) {
  const { customers, priceBook, busy, run } = table;
  const [customerId, setCustomerId] = useState(quote?.customerId ?? (customers.length ? '' : 'new'));
  const [name, setName] = useState('');
  const [title, setTitle] = useState(quote?.title ?? '');
  const [tax, setTax] = useState(String(quote?.taxRate ?? 0));
  const [lines, setLines] = useState<Draft[]>(() => quote?.lineItems.map((l) => line({ desc: l.desc, qty: String(l.qty), price: l.needsPrice && !(l.unitPrice > 0) ? '' : String(l.unitPrice), source: l.source ?? 'You set this' })) ?? [line()]);
  const set = (key: number, patch: Partial<Draft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const written = lines.filter((l) => l.desc.trim());
  const subtotal = written.reduce((n, l) => n + (Number(l.qty) || 0) * (Number(l.price) || 0), 0), rate = Math.max(0, Math.min(50, Number(tax) || 0));
  const missing = !title.trim() ? 'Give the quote a title.' : customerId === 'new' && !name.trim() ? 'Enter the customer’s name.' : !customerId ? 'Pick a customer.' : !written.length ? 'Add at least one line.'
    : written.some((l) => !(Number(l.qty) > 0)) ? 'Each line needs a quantity above zero.' : written.some((l) => Number(l.price) < 0) ? 'Prices can’t be negative.' : '';

  const save = async () => {
    if (missing) { table.setNote({ text: missing, bad: true }); return; }
    let id: string | null = null;
    const ok = await run(async () => {
      let customer = customerId;
      if (customer === 'new') {
        customer = (await tradesAct<{ customer: { id: string } }>('customer-upsert', { name: name.trim() })).customer.id;
        setCustomerId(customer); // kept, so a second try doesn't add them twice
      }
      const input = { customerId: customer, title: title.trim(), taxRate: rate, description: quote?.description ?? '', lineItems: written.map((l) => ({ desc: l.desc.trim(), qty: Number(l.qty), unitPrice: Number(l.price) || 0, source: l.source, ...(l.price.trim() ? {} : { needsPrice: true }) })) };
      id = (await tradesAct<{ quote: Quote }>(quote ? 'quotes-update' : 'quotes-create', quote ? { id: quote.id, ...input } : input)).quote.id;
      return 'Saved as a draft. Nobody has seen it yet.';
    });
    if (ok) onDone(id);
  };

  return (
    <form aria-label={quote ? 'Change this quote' : 'New quote'} className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label className={css.label}>Title<input className={css.field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Kitchen refresh" maxLength={200} /></label>
      <div className="grid gap-3 sm:grid-cols-[1fr_100px]">
        <label className={css.label}>Customer
          <select className={css.field} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Pick a customer</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="new">New customer…</option>
          </select>
        </label>
        <label className={css.label}>Tax %<input className={css.field} type="number" min={0} max={50} step="any" value={tax} onChange={(e) => setTax(e.target.value)} /></label>
      </div>
      {customerId === 'new' ? <label className={css.label}>Customer name<input className={css.field} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} /></label> : null}

      <ol className="grid gap-3">
        {lines.map((l, i) => (
          <li key={l.key} className={css.soft}>
            <div className="flex items-end gap-2">
              <span className={css.number} aria-hidden style={{ marginBottom: 8 }}>{i + 1}</span>
              <label className={`${css.label} min-w-0 flex-1`}>What<input className={css.field} value={l.desc} onChange={(e) => set(l.key, { desc: e.target.value })} aria-label={`Line ${i + 1}`} maxLength={500} /></label>
              {lines.length > 1 ? <button type="button" className={css.link} aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><X className="h-4 w-4" aria-hidden /></button> : null}
            </div>
            <div className="mt-2 grid grid-cols-[72px_1fr_1.3fr] gap-2">
              <label className={css.label}>Qty<input className={css.field} type="number" min={0} step="any" value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} aria-label={`Line ${i + 1} quantity`} /></label>
              <label className={css.label}>Price each<input className={css.field} type="number" min={0} step="0.01" value={l.price} placeholder="Not set" onChange={(e) => set(l.key, { price: e.target.value })} aria-label={`Line ${i + 1} price`} /></label>
              <label className={css.label}>From<select className={css.field} value={l.source} onChange={(e) => set(l.key, { source: e.target.value })} aria-label={`Line ${i + 1} source`}>{[...new Set([l.source, ...SOURCES])].map((s) => <option key={s}>{s}</option>)}</select></label>
            </div>
          </li>
        ))}
      </ol>
      <div className={css.bar}>
        <button type="button" className={css.button} onClick={() => setLines((ls) => [...ls, line()])}><Plus className="h-4 w-4" aria-hidden />Add line</button>
        {priceBook.length ? (
          <select className={css.field} style={{ width: 'auto', maxWidth: '100%' }} aria-label="Add from your price book" value="" onChange={(e) => { const p = priceBook.find((x) => x.id === e.target.value); if (p) setLines((ls) => [...ls.filter((x) => x.desc.trim()), line({ desc: p.name, price: String(p.price), source: 'Price book' })]); }}>
            <option value="">Add from price book</option>
            {priceBook.map((p) => <option key={p.id} value={p.id}>{p.name}, {usd(p.price)}</option>)}
          </select>
        ) : null}
      </div>
      <p>Total <b className={css.money}>{usd(subtotal * (1 + rate / 100))}</b>{rate ? <span className={css.muted}> with {usd((subtotal * rate) / 100)} tax</span> : null}</p>
      <div className={css.bar}>
        <button type="submit" disabled={busy} className={`${css.button} ${css.solid}`}>Save draft</button>
        <button type="button" disabled={busy} className={css.button} onClick={() => onDone(null)}>Cancel</button>
      </div>
    </form>
  );
}
