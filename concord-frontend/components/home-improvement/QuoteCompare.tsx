'use client';

/**
 * Quotes for one project, side by side, cheapest first. "Pick this quote" sets the
 * project's budget to that amount and marks the others declined. Reads the one
 * contractor list; nothing is invented here.
 */
import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { DOMAIN, HI_CHANGED_EVENT } from './hi-shared';
import { formatMoney } from '@/components/household/household-math';

interface Quote { id: string; proId: string; proName: string; trade: string; amount: number; scope: string; validUntil: string; status: string }

export function QuoteCompare({ projectId, onPicked }: { projectId: string; onPicked?: () => void }) {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await lensRun<{ quotes: Quote[] }>(DOMAIN, 'project-quotes', { projectId });
    if (data.ok && data.result) setQuotes(data.result.quotes || []);
    setLoaded(true);
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  const pick = async (quoteId: string) => {
    setBusy(quoteId); setError(null);
    const { data } = await lensRun(DOMAIN, 'quote-pick', { projectId, quoteId });
    if (data.ok) { await load(); window.dispatchEvent(new Event(HI_CHANGED_EVENT)); onPicked?.(); }
    else setError(data.error || 'Could not pick that quote');
    setBusy(null);
  };

  if (!loaded) return null;
  return (
    <section aria-label="Quotes" className="space-y-1.5">
      <h4 className="text-xs font-semibold text-gray-300">Quotes ({quotes.length})</h4>
      {quotes.length === 0 ? (
        <p className="text-xs text-gray-400">No quotes yet. Add one from a contractor in the Contractors tab and choose this project.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {quotes.map((q, i) => (
            <div key={q.id} className={`panel p-2 space-y-1 ${q.status === 'accepted' ? 'border-emerald-400/50' : ''} ${q.status === 'declined' ? 'opacity-60' : ''}`}>
              <p className="text-sm font-medium text-white">{q.proName}</p>
              <p className="text-lg font-semibold text-neon-green">{formatMoney(q.amount)}{i === 0 && quotes.length > 1 && <span className="ml-2 text-[10px] text-gray-400">lowest</span>}</p>
              {q.scope && <p className="text-xs text-gray-400">{q.scope}</p>}
              {q.validUntil && <p className="text-xs text-gray-400">Good until {q.validUntil}</p>}
              {q.status === 'accepted'
                ? <p className="text-xs text-emerald-300">Picked. This is the project budget.</p>
                : <button onClick={() => pick(q.id)} disabled={busy !== null} className="btn-neon text-xs w-full disabled:opacity-50" aria-label={`Pick the quote from ${q.proName}`}>{busy === q.id ? 'Saving...' : 'Pick this quote'}</button>}
            </div>
          ))}
        </div>
      )}
      {error && <p className="text-xs text-red-400">{error}</p>}
    </section>
  );
}
