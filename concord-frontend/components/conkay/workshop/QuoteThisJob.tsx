'use client';

/**
 * QuoteThisJob — hand this design to Trades as a draft quote. Same server
 * action an agent calls (trades.quote-from-design); pressing it again for the
 * same customer opens the same draft. Nothing is sent to anyone.
 */

import { useState } from 'react';
import Link from 'next/link';
import { FileText, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface Customer { id: string; name: string }
interface Drafted { quote: { total: number; title: string }; existing: boolean; designChanged: boolean; toPrice: string[] }
const NEW = 'new';
const field = 'rounded border border-[color:var(--ws-line-strong)] bg-transparent px-1.5 py-1 text-[11px] text-[color:var(--ws-text)]';
const button = 'flex w-fit items-center gap-1.5 rounded-md border border-[color:var(--ws-arc)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40';

async function trades<T>(action: string, input: Record<string, unknown>): Promise<T> {
  const { data } = await lensRun({ domain: 'trades', action, input });
  if (!data?.ok || !data.result) throw new Error((data as { message?: string })?.message || 'That did not work. Try again.');
  return data.result as T;
}

export function QuoteThisJob({ buildId, ready }: { buildId: string; ready: boolean }) {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [customer, setCustomer] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drafted, setDrafted] = useState<Drafted | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'That did not work. Try again.'); }
    setBusy(false);
  };
  const open = () => run(async () => {
    const list = (await trades<{ customers: Customer[] }>('customer-list', {})).customers;
    setCustomers(list);
    setCustomer(list[0]?.id ?? NEW);
  });
  const draft = () => run(async () => {
    let customerId = customer;
    if (customer === NEW) {
      const made = (await trades<{ customer: Customer }>('customer-upsert', { name: name.trim() })).customer;
      customerId = made.id;
      // kept, so a retry uses this customer instead of adding another
      setCustomers((list) => [...(list ?? []), made]);
      setCustomer(made.id);
    }
    setDrafted(await trades<Drafted>('quote-from-design', { buildId, customerId }));
  });

  if (drafted) {
    return (
      <div className="mt-2 rounded-md border border-[color:var(--ws-line)] p-2" role="status" data-testid="quote-drafted">
        <p className="text-[color:var(--ws-text)]">{drafted.existing ? 'You already have a draft for this customer.' : 'Draft quote ready in Trades.'}</p>
        {drafted.designChanged ? <p className="mt-0.5 text-[color:var(--ws-amber)]">The design has changed since that draft. Its lines were not updated.</p> : null}
        {drafted.toPrice.length ? <p className="mt-0.5">Still needs a price: {drafted.toPrice.join(', ')}.</p> : null}
        <Link href="/lenses/trades" className="mt-1 inline-block text-[color:var(--ws-arc)] underline underline-offset-2">Open Trades</Link>
      </div>
    );
  }
  if (!customers) {
    return (
      <div className="mt-2">
        <button type="button" onClick={() => void open()} disabled={busy} className={button} data-testid="quote-this-job">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <FileText className="h-3.5 w-3.5" aria-hidden />}Quote this job
        </button>
        {error ? <p role="alert" className="mt-1 text-[color:var(--ws-amber)]">{error}</p> : null}
      </div>
    );
  }
  return (
    <form className="mt-2 space-y-1.5 rounded-md border border-[color:var(--ws-line)] p-2" onSubmit={(e) => { e.preventDefault(); void draft(); }}>
      <p>Makes a draft in Trades with the parts and rough material cost. You add labour and your markup.</p>
      {!ready ? <p className="text-[color:var(--ws-amber)]">The quote will say this design has not passed its checks.</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Customer" value={customer} onChange={(e) => setCustomer(e.target.value)} className={field}>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          <option value={NEW}>New customer</option>
        </select>
        {customer === NEW ? <input aria-label="New customer's name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className={field} /> : null}
        <button type="submit" disabled={busy || (customer === NEW && !name.trim())} className={button}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}Make draft</button>
      </div>
      {error ? <p role="alert" className="text-[color:var(--ws-amber)]">{error}</p> : null}
    </form>
  );
}
