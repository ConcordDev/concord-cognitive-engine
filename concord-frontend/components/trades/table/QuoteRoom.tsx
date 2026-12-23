'use client';

import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { designSays, tradesAct, usd } from '@/lib/trades/act';
import { BlueprintSheet } from './BlueprintSheet';
import { QuoteForm } from './QuoteForm';
import css from './table.module.css';
import { statusOf, unpriced, type Table } from './work';

interface Diff { changed: boolean; added: { desc: string; qty: number }[]; removed: { desc: string; qty: number }[]; quantity: { desc: string; from: number; to: number }[]; materialUsd: { from: number; to: number }; check: { to: string } }

export function QuoteRoom({ table, editing, setEditing }: { table: Table; editing: 'new' | 'draft' | null; setEditing: (e: 'new' | 'draft' | null) => void }) {
  const { work, customers, busy, run, open } = table;
  const quote = work?.quote ?? null;
  const [pin, setPin] = useState<{ quote: string; at: number } | null>(null);
  const [diff, setDiff] = useState<{ quote: string; diff: Diff } | null>(null);
  const at = pin && pin.quote === quote?.id ? pin.at : null, seen = diff && diff.quote === quote?.id ? diff.diff : null;
  const pick = (n: number | null) => setPin(quote && n !== null ? { quote: quote.id, at: n } : null);
  const quotes = table.workList.filter((w) => w.quote);
  const toPrice = quote ? unpriced(quote.lineItems) : [];

  return (
    <div className={css.quote}>
      <BlueprintSheet quote={editing === 'new' ? null : quote} pin={at} onPin={pick} />
      <section className={css.card} aria-label="Quote">
        {editing ? <QuoteForm key={editing === 'new' ? 'new' : quote?.id} table={table} quote={editing === 'draft' ? quote : null} onDone={(id) => { if (id) open(id); setEditing(null); }} /> : (
          <>
            <div className={css.bar}>
              {quotes.length ? (
                <select className={css.field} style={{ flex: '1 1 160px', width: 'auto' }} aria-label="Quote on the table" value={quote?.id ?? ''} onChange={(e) => open(e.target.value)}>
                  {quote ? null : <option value="">Pick a quote</option>}
                  {quotes.map((w) => <option key={w.id} value={w.id}>{w.quote!.title}, {statusOf(w).toLowerCase()}</option>)}
                </select>
              ) : <h2 className="flex-1">Quote</h2>}
              <button type="button" className={css.button} onClick={() => setEditing('new')}><Plus className="h-4 w-4" aria-hidden />New quote</button>
            </div>
            {!quote ? <p className={`mt-3 ${css.muted}`}>{quotes.length ? 'This job was written without a quote.' : 'Price the work line by line, or open a design in ConKay and choose “Quote this job”.'}</p> : (
              <>
                <p className={`mt-3 ${css.muted}`}>For {customers.find((c) => c.id === quote.customerId)?.name ?? 'a customer you removed'}</p>
                {quote.design ? <p className={`mt-2 ${css.note} ${quote.design.ready ? '' : css.warn}`}>From your ConKay design. {designSays(quote.design.headline)}</p> : null}
                <ol className={`mt-2 ${css.rows}`}>
                  {quote.lineItems.map((l, i) => (
                    <li key={i}>
                      <button type="button" className={css.quoted} aria-pressed={at === i} onClick={() => pick(at === i ? null : i)}>
                        <span className={css.number}>{i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-medium">{l.desc}</span>
                          <span className={css.muted}>{l.qty} × {l.needsPrice && !(l.unitPrice > 0) ? 'no price yet' : usd(l.unitPrice)}</span>{l.source ? <span className={`ml-2 ${css.tag}`}>{l.source}</span> : null}
                        </span>
                        <span className={css.money}>{l.needsPrice && !(l.unitPrice > 0) ? '—' : usd(l.qty * l.unitPrice)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                <dl className={`mt-3 ${css.soft} ${css.sum}`}>
                  {quote.taxRate ? <><dt>Subtotal</dt><dd className={css.money}>{usd(quote.subtotal)}</dd><dt>Tax {quote.taxRate}%</dt><dd className={css.money}>{usd(quote.tax)}</dd></> : null}
                  <dt className="font-bold">{toPrice.length ? 'Total so far' : 'Total'}</dt><dd className={`${css.money} font-bold`}>{usd(quote.total)}</dd>
                </dl>
                <div className={`mt-3 ${css.bar}`}>
                  {quote.status === 'draft' ? <button type="button" disabled={busy} className={css.button} onClick={() => setEditing('draft')}><Pencil className="h-4 w-4" aria-hidden />Change it</button> : null}
                  {quote.status === 'sent' ? <button type="button" disabled={busy} className={css.button} onClick={() => void run(async () => { await tradesAct('quotes-reject', { id: quote.id }); return 'Marked as turned down.'; })}>Customer said no</button> : null}
                  {quote.design ? <button type="button" disabled={busy} className={css.button} onClick={() => void run(async () => { setDiff({ quote: quote.id, diff: await tradesAct<Diff>('quote-design-diff', { quoteId: quote.id }) }); })}>Check the design for changes</button> : null}
                  {quote.status !== 'accepted' ? <StickyDeleteConfirm disabled={busy} onConfirm={() => void run(async () => { await tradesAct('quotes-delete', { id: quote.id }); return 'Quote deleted.'; })} armLabel="Delete" armAriaLabel="Delete this quote" confirmLabel="Delete this quote?" className={css.link} /> : null}
                </div>
                {seen ? (
                  <div className={`mt-3 ${css.note}`} role="status">
                    {!seen.changed ? 'The design is the same as the one you quoted.' : (
                      <>
                        <p className="font-medium">The design has changed. This quote still says what you wrote{quote.status === 'draft' ? '.' : '; the customer’s copy is never rewritten.'}</p>
                        <ul className="mt-1 list-disc pl-5">
                          {seen.added.map((l) => <li key={`+${l.desc}`}>New: {l.desc} × {l.qty}</li>)}
                          {seen.removed.map((l) => <li key={`-${l.desc}`}>Gone: {l.desc} × {l.qty}</li>)}
                          {seen.quantity.map((l) => <li key={`=${l.desc}`}>{l.desc}: {l.from} is now {l.to}</li>)}
                          <li>Material: {usd(seen.materialUsd.from)} is now {usd(seen.materialUsd.to)}. {designSays(seen.check.to)}</li>
                        </ul>
                        {quote.jobId ? <p className="mt-1">Open On site to turn this into a change for the customer to agree to.</p> : null}
                      </>
                    )}
                  </div>
                ) : null}
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
