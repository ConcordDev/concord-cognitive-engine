'use client';

/**
 * Crypto — what you hold, what you paid, and what it is worth when a price can be read.
 *
 * Built on the lens kit: every number goes through sourced(); each request shows
 * loading, error (the server's words), empty (why) or ready; the body holds at 390px.
 * A holding with no live price shows "no live price" and why, never a guessed value.
 * Names live in crypto.constants.ts until the identity is approved.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensAsync, LensBody, LensDialog, LensField, LensForm, LensTabStrip, SourcedNumber, lensCall, lensPrimary, sourced, statusOf, useLensAction } from '@/components/lens-kit';
import { CRYPTO as C } from './crypto.constants';
import './crypto.css';

type Holding = { symbol: string; ticker: string; qty: number; totalCostUsd: number; priceUsd: number | null; marketValueUsd: number | null; lotCount: number };
type ListResult = { holdings: Holding[]; priceSource: string; readAt: string };

const KEY = [C.domain, C.actions.list];

export function CryptoApp() {
  const [room, setRoom] = useState<string>(C.rooms[0].id);
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const r = await lensCall<{ holdings?: Holding[]; priceSource?: string }>(C.domain, C.actions.list);
      if (!r.ok) throw new Error(r.error || 'refused');
      return { holdings: r.result?.holdings ?? [], priceSource: r.result?.priceSource ?? 'unavailable', readAt: new Date().toISOString() } as ListResult;
    },
  });
  const holdings = q.data?.holdings ?? [];
  const priced = holdings.filter((h) => h.marketValueUsd !== null);
  const feed = { kind: 'feed' as const, name: C.priceFeed, at: q.data?.readAt ?? '' };
  return (
    <div className="lk-crypto min-h-full">
      <LensBody label={C.name}>
        <header className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h1 className="min-w-0 break-words text-xl font-semibold">{C.name}</h1>
          <button type="button" className={lensPrimary} onClick={() => setAdding(true)}>{C.copy.add}</button>
        </header>
        <LensTabStrip label={`${C.name} rooms`} tabs={[...C.rooms]} active={room} onSelect={setRoom} />
        <main className="mt-3 min-w-0">
          <LensAsync status={statusOf(q, () => holdings.length === 0)} error={q.error} onRetry={() => q.refetch()}
            empty={{ title: C.copy.emptyTitle, why: C.copy.emptyWhy, action: { label: C.copy.add, onClick: () => setAdding(true) } }}>
            <p className="mb-3 text-sm text-[color:var(--lk-text-muted)]" data-testid="crypto-total">
              {C.copy.marketValue}:{' '}
              {priced.length === holdings.length
                ? <SourcedNumber n={sourced({ value: priced.reduce((s, h) => s + (h.marketValueUsd as number), 0), style: 'money', label: C.copy.marketValue, source: feed, uncertainty: { kind: 'unknown', reason: 'spot prices at the moment they were read' } })} />
                : <span>{C.copy.noPrice} — {C.copy.noPriceWhy}</span>}
            </p>
            <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
              {holdings.map((h) => (
                <li key={h.symbol} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{h.ticker}</p>
                    <p className="break-words text-sm text-[color:var(--lk-text-muted)]">
                      <SourcedNumber n={sourced({ value: h.qty, unit: h.ticker, label: 'quantity', source: { kind: 'user', note: 'the lots you entered' }, uncertainty: { kind: 'exact', why: 'the quantities you entered' }, digits: 8 })} />
                      {' · '}{C.copy.cost} <SourcedNumber n={sourced({ value: h.totalCostUsd, style: 'money', label: 'cost', source: { kind: 'user', note: 'what you paid' }, uncertainty: { kind: 'exact', why: 'the cost you entered' } })} />
                    </p>
                  </div>
                  {h.marketValueUsd !== null
                    ? <SourcedNumber n={sourced({ value: h.marketValueUsd, style: 'money', label: `${h.ticker} value`, source: feed, uncertainty: { kind: 'unknown', reason: 'a spot price at the moment it was read' } })} />
                    : <span className="text-sm text-[color:var(--lk-text-muted)]" title={C.copy.noPriceWhy}>{C.copy.noPrice}</span>}
                </li>
              ))}
            </ul>
          </LensAsync>
        </main>
      </LensBody>
      <AddHolding open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

const BLANK = { symbol: '', qty: '', costBasisUsd: '', acquiredAt: '' };

function AddHolding({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [f, setF] = useState(BLANK);
  const add = useLensAction(C.domain, C.actions.add, [KEY]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const submit = async () => {
    const input: Record<string, unknown> = { symbol: f.symbol, qty: f.qty === '' ? undefined : Number(f.qty), costBasisUsd: f.costBasisUsd === '' ? undefined : Number(f.costBasisUsd) };
    if (f.acquiredAt) input.acquiredAt = f.acquiredAt;
    const r = await add.run(input);
    if (r.ok) { setF(BLANK); onClose(); }
  };
  return (
    <LensDialog open={open} onClose={() => { add.reset(); onClose(); }} title={C.copy.addTitle}
      footer={<button type="submit" form="crypto-add" className={lensPrimary} disabled={add.pending}>{C.copy.save}</button>}>
      <LensForm id="crypto-add" onSubmit={submit} error={add.error}>
        <LensField label="Coin" value={f.symbol} onChange={set('symbol')} required hint={C.copy.symbolHint} />
        <LensField label="Quantity" type="number" value={f.qty} onChange={set('qty')} required />
        <LensField label="Total paid (USD)" type="number" value={f.costBasisUsd} onChange={set('costBasisUsd')} required />
        <LensField label="Bought on" type="date" value={f.acquiredAt} onChange={set('acquiredAt')} />
      </LensForm>
    </LensDialog>
  );
}
