'use client';

/**
 * DisputePanel — the dispute part of a matter of type "dispute" (Legal dossier step 13):
 * the other side, a mediator, the offers and counter-offers, and the settlement record.
 * These are records of what was offered and agreed. No money moves here and nothing is held.
 */
import { useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { formatMoney } from '@/lib/legal-money';

export interface DisputeOffer { id: string; from: 'us' | 'them'; amount: number | null; terms: string; status: string; at: string }
export interface DisputeState {
  mediator: string;
  offers: DisputeOffer[];
  settlement: { amount: number | null; terms: string; date: string; moneyMoved: boolean } | null;
}

export function DisputePanel({ matterId, adverseParties, dispute, onChanged }: {
  matterId: string;
  adverseParties: string[];
  dispute: DisputeState | undefined;
  onChanged: () => void | Promise<void>;
}) {
  const d: DisputeState = dispute || { mediator: '', offers: [], settlement: null };
  const [mediator, setMediator] = useState(d.mediator);
  const [from, setFrom] = useState<'us' | 'them'>('us');
  const [amount, setAmount] = useState('');
  const [terms, setTerms] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [settleTerms, setSettleTerms] = useState('');
  const settled = !!d.settlement;

  async function run(action: string, input: Record<string, unknown>) {
    setError(null);
    const r = await lensRun({ domain: 'legal', action, input: { matterId, ...input } });
    if (r.data?.ok === false) { setError(r.data.message || r.data.error || 'That did not work.'); return false; }
    await onChanged();
    return true;
  }

  return (
    <section aria-label="Dispute" className="space-y-3 rounded border border-amber-500/20 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">Dispute</h3>
      <p className="text-[11px] text-gray-300">
        Other side: {adverseParties.length > 0 ? adverseParties.join(', ') : 'none named yet (add adverse parties by editing the matter)'}
      </p>
      <div className="flex items-center gap-2 text-xs">
        <label className="text-gray-400" htmlFor={`mediator-${matterId}`}>Mediator</label>
        <input id={`mediator-${matterId}`} value={mediator} onChange={(e) => setMediator(e.target.value)}
          onBlur={() => { if (mediator !== d.mediator) void run('dispute-mediator-set', { mediator }); }}
          placeholder="Name of the mediator, if any" className="flex-1 rounded border border-lattice-border bg-lattice-deep px-2 py-1 text-white" />
      </div>

      <div>
        <h4 className="text-[10px] uppercase tracking-wider text-gray-400">Offers</h4>
        {d.offers.length === 0 ? (
          <p className="py-2 text-[11px] text-gray-400">No offers yet. Record the first offer from either side below.</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {d.offers.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2 py-1.5 text-xs text-gray-200">
                <span className="w-16 shrink-0 font-semibold">{o.from === 'us' ? 'Our offer' : 'Their offer'}</span>
                <span>{o.amount != null ? formatMoney(o.amount) : 'terms only'}</span>
                {o.terms && <span className="text-gray-400">· {o.terms}</span>}
                <span className="ml-auto rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase">{o.status}</span>
                {o.status === 'open' && !settled && (
                  <>
                    <button onClick={() => run('dispute-offer-respond', { offerId: o.id, response: 'accepted' })} className="rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-200">Accept</button>
                    <button onClick={() => run('dispute-offer-respond', { offerId: o.id, response: 'rejected' })} className="rounded bg-rose-500/20 px-2 py-0.5 text-rose-200">Reject</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {!settled && (
          <div className="mt-2 grid grid-cols-12 gap-2 text-xs">
            <select aria-label="Who made the offer" value={from} onChange={(e) => setFrom(e.target.value as 'us' | 'them')} className="col-span-3 rounded border border-lattice-border bg-lattice-deep px-2 py-1 text-white">
              <option value="us">Our offer</option>
              <option value="them">Their offer</option>
            </select>
            <input aria-label="Offer amount" type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" className="col-span-3 rounded border border-lattice-border bg-lattice-deep px-2 py-1 text-white" />
            <input aria-label="Offer terms" value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="Terms" className="col-span-4 rounded border border-lattice-border bg-lattice-deep px-2 py-1 text-white" />
            <button onClick={async () => { if (await run('dispute-offer-add', { from, amount, terms })) { setAmount(''); setTerms(''); } }}
              className="col-span-2 rounded bg-amber-500 px-2 py-1 font-semibold text-black hover:bg-amber-400">Record</button>
          </div>
        )}
      </div>

      <div>
        <h4 className="text-[10px] uppercase tracking-wider text-gray-400">Settlement</h4>
        {d.settlement ? (
          <p className="text-xs text-emerald-200">
            Settled {d.settlement.date}: {d.settlement.amount != null ? formatMoney(d.settlement.amount) : 'terms only'}
            {d.settlement.terms ? `. ${d.settlement.terms}` : ''}. This is a record only; no money moved through Chambers.
          </p>
        ) : (
          <div className="flex items-center gap-2 text-xs">
            <input aria-label="Settlement terms" value={settleTerms} onChange={(e) => setSettleTerms(e.target.value)} placeholder="Settlement terms (uses the accepted offer's amount)" className="flex-1 rounded border border-lattice-border bg-lattice-deep px-2 py-1 text-white" />
            <button onClick={() => run('dispute-settle', { terms: settleTerms })} className="rounded bg-emerald-500 px-3 py-1 font-semibold text-black hover:bg-emerald-400">Record settlement</button>
          </div>
        )}
      </div>
      {error && <p role="alert" className="text-[11px] text-rose-300">{error}</p>}
    </section>
  );
}
