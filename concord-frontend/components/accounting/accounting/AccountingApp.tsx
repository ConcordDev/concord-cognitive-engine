'use client';

/**
 * Accounting — invoices, and the receivable each one posts to your books.
 *
 * Built on the lens kit: every number goes through sourced(); each request shows
 * loading, error (the server's words), empty (why) or ready; the body holds at 390px.
 * Names live in accounting.constants.ts until the identity is approved.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensAsync, LensBody, LensDialog, LensField, LensForm, LensTabStrip, SourcedNumber, lensCall, lensPrimary, lensQuiet, sourced, statusOf, useLensAction } from '@/components/lens-kit';
import { ACCOUNTING as A } from './accounting.constants';
import './accounting.css';

type Invoice = { id: string; number: string; customerName: string; total: number; status: string; issuedAt?: string; dueAt?: string; journalEntryId?: string };

const KEY = [A.domain, A.actions.list];
// An invoice's total is on the books once its journal entry posted; before that it is the amount you entered.
const amount = (inv: Invoice) => sourced({ value: inv.total, style: 'money', label: `${inv.number} total`,
  source: inv.journalEntryId ? { kind: 'ledger', id: inv.journalEntryId } : { kind: 'user', note: 'the invoice total you entered' },
  uncertainty: { kind: 'exact', why: inv.journalEntryId ? 'ledger' : 'the amount on the invoice' } });

export function AccountingApp() {
  const [room, setRoom] = useState<string>(A.rooms[0].id);
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const r = await lensCall<{ invoices?: Invoice[] }>(A.domain, A.actions.list);
      if (!r.ok) throw new Error(r.error || 'refused');
      return r.result?.invoices ?? [];
    },
  });
  const pay = useLensAction(A.domain, A.actions.markPaid, [KEY]);
  const invoices = q.data ?? [];
  const open = invoices.filter((i) => i.status === 'open').reduce((s, i) => s + (Number(i.total) || 0), 0);
  return (
    <div className="lk-accounting min-h-full">
      <LensBody label={A.name}>
        <header className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h1 className="min-w-0 break-words text-xl font-semibold">{A.name}</h1>
          <button type="button" className={lensPrimary} onClick={() => setAdding(true)}>{A.copy.add}</button>
        </header>
        <LensTabStrip label={`${A.name} rooms`} tabs={[...A.rooms]} active={room} onSelect={setRoom} />
        <main className="mt-3 min-w-0">
          <LensAsync status={statusOf(q, () => invoices.length === 0)} error={q.error} onRetry={() => q.refetch()}
            empty={{ title: A.copy.emptyTitle, why: A.copy.emptyWhy, action: { label: A.copy.add, onClick: () => setAdding(true) } }}>
            <p className="mb-3 text-sm text-[color:var(--lk-text-muted)]" data-testid="accounting-open">
              {A.copy.openTotal}: <SourcedNumber n={sourced({ value: open, style: 'money', label: A.copy.openTotal, source: { kind: 'computed', from: 'the open invoices listed' }, uncertainty: { kind: 'exact', why: 'a sum of invoice totals' } })} />
            </p>
            <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
              {invoices.map((inv) => (
                <li key={inv.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{inv.number} · {inv.customerName}</p>
                    <p className="break-words text-sm text-[color:var(--lk-text-muted)]">{inv.status}{inv.dueAt ? ` · ${A.copy.due} ${inv.dueAt}` : ''}</p>
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <SourcedNumber n={amount(inv)} />
                    {inv.status === 'open' ? (
                      <button type="button" className={lensQuiet} disabled={pay.pending} onClick={() => pay.run({ id: inv.id })} aria-label={`${A.copy.markPaid} ${inv.number}`}>{A.copy.markPaid}</button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            {pay.error ? <p role="alert" className="mt-2 text-sm text-[color:var(--lk-danger)]">{pay.error}</p> : null}
          </LensAsync>
        </main>
      </LensBody>
      <NewInvoice open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

const BLANK = { customerName: '', total: '', dueAt: '' };

function NewInvoice({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [f, setF] = useState(BLANK);
  const add = useLensAction(A.domain, A.actions.add, [KEY]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const submit = async () => {
    const input: Record<string, unknown> = { customerName: f.customerName, total: f.total === '' ? undefined : Number(f.total) };
    if (f.dueAt) input.dueAt = f.dueAt;
    const r = await add.run(input);
    if (r.ok) { setF(BLANK); onClose(); }
  };
  return (
    <LensDialog open={open} onClose={() => { add.reset(); onClose(); }} title={A.copy.addTitle}
      footer={<button type="submit" form="accounting-add" className={lensPrimary} disabled={add.pending}>{A.copy.save}</button>}>
      <LensForm id="accounting-add" onSubmit={submit} error={add.error}>
        <LensField label="Customer" value={f.customerName} onChange={set('customerName')} required />
        <LensField label="Total (USD)" type="number" value={f.total} onChange={set('total')} required />
        <LensField label="Due date" type="date" value={f.dueAt} onChange={set('dueAt')} hint="Leave empty for due on issue." />
      </LensForm>
    </LensDialog>
  );
}
