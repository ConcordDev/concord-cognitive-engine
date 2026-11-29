'use client';

/**
 * Finance — your accounts and what they add up to.
 *
 * Built on the lens kit: every number goes through sourced(); each request shows
 * loading, error (the server's words), empty (why) or ready; the body holds at 390px.
 * Names live in finance.constants.ts until the identity is approved.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensAsync, LensBody, LensDialog, LensField, LensForm, LensTabStrip, SourcedNumber, lensCall, lensPrimary, lensQuiet, sourced, statusOf, useLensAction } from '@/components/lens-kit';
import { FINANCE as F } from './finance.constants';
import './finance.css';

type Account = { id: string; institution: string; name: string; kind: string; balance: number; mask?: string };
type ListResult = { accounts: Account[]; totalAssets: number; totalLiabilities: number; netWorth: number };

const KEY = [F.domain, F.actions.list];
const entered = (v: number, label: string) => sourced({ value: v, style: 'money', label, source: { kind: 'user', note: 'the balance you entered' }, uncertainty: { kind: 'unknown', reason: 'typed in by you, not synced with the bank' } });
const summed = (v: number, label: string) => sourced({ value: v, style: 'money', label, source: { kind: 'computed', from: `the balances you entered (${F.domain}.${F.actions.list})` }, uncertainty: { kind: 'unknown', reason: 'a sum of balances you typed in, as sure as they are' } });

export function FinanceApp() {
  const [room, setRoom] = useState<string>(F.rooms[0].id);
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const r = await lensCall<ListResult>(F.domain, F.actions.list);
      if (!r.ok) throw new Error(r.error || 'refused');
      return r.result as ListResult;
    },
  });
  const remove = useLensAction(F.domain, F.actions.remove, [KEY]);
  const accounts = q.data?.accounts ?? [];
  return (
    <div className="lk-finance min-h-full">
      <LensBody label={F.name}>
        <header className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h1 className="min-w-0 break-words text-xl font-semibold">{F.name}</h1>
          <button type="button" className={lensPrimary} onClick={() => setAdding(true)}>{F.copy.add}</button>
        </header>
        <LensTabStrip label={`${F.name} rooms`} tabs={[...F.rooms]} active={room} onSelect={setRoom} />
        <main className="mt-3 min-w-0">
          <LensAsync status={statusOf(q, () => accounts.length === 0)} error={q.error} onRetry={() => q.refetch()}
            empty={{ title: F.copy.emptyTitle, why: F.copy.emptyWhy, action: { label: F.copy.add, onClick: () => setAdding(true) } }}>
            <dl className="mb-3 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3" data-testid="finance-totals">
              {[[F.copy.netWorth, q.data?.netWorth], [F.copy.assets, q.data?.totalAssets], [F.copy.liabilities, q.data?.totalLiabilities]].map(([label, v]) => (
                <div key={label as string} className="min-w-0 rounded-md border border-[color:var(--lk-line)] p-3">
                  <dt className="text-sm text-[color:var(--lk-text-muted)]">{label as string}</dt>
                  <dd className="text-lg font-semibold"><SourcedNumber n={summed(Number(v), label as string)} /></dd>
                </div>
              ))}
            </dl>
            <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
              {accounts.map((a) => (
                <li key={a.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{a.name}</p>
                    <p className="break-words text-sm text-[color:var(--lk-text-muted)]">{a.institution} · {a.kind}{a.mask ? ` · ••${a.mask}` : ''}</p>
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <SourcedNumber n={entered(a.balance, `${a.name} balance`)} />
                    <button type="button" className={lensQuiet} disabled={remove.pending} onClick={() => remove.run({ id: a.id })} aria-label={`${F.copy.remove} ${a.name}`}>{F.copy.remove}</button>
                  </div>
                </li>
              ))}
            </ul>
            {remove.error ? <p role="alert" className="mt-2 text-sm text-[color:var(--lk-danger)]">{remove.error}</p> : null}
          </LensAsync>
        </main>
      </LensBody>
      <AddAccount open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function AddAccount({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ institution: '', name: '', kind: 'checking', balance: '' });
  const add = useLensAction(F.domain, F.actions.add, [KEY]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const submit = async () => {
    const r = await add.run({ ...f, balance: f.balance === '' ? 0 : Number(f.balance) });
    if (r.ok) { setF({ institution: '', name: '', kind: 'checking', balance: '' }); onClose(); }
  };
  return (
    <LensDialog open={open} onClose={() => { add.reset(); onClose(); }} title={F.copy.addTitle}
      footer={<button type="submit" form="finance-add" className={lensPrimary} disabled={add.pending}>{F.copy.save}</button>}>
      <LensForm id="finance-add" onSubmit={submit} error={add.error}>
        <LensField label="Institution" value={f.institution} onChange={set('institution')} required />
        <LensField label="Account name" value={f.name} onChange={set('name')} required />
        <LensField label="Kind" value={f.kind} onChange={set('kind')} options={F.kinds} />
        <LensField label="Balance (USD)" type="number" value={f.balance} onChange={set('balance')} hint={F.copy.balanceHint} />
      </LensForm>
    </LensDialog>
  );
}
