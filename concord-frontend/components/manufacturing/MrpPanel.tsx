'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, ShoppingCart } from 'lucide-react';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';

// What to buy for the work orders you have. Every figure is the server's MRP
// run (open orders x saved BOMs, less stock and open POs); nothing is forecast.

interface Suggestion {
  sku: string; gross: number; onHand: number; onOrder: number; quantity: number; forOrders: string[];
  supplier: string | null; unitCost: number; leadTimeDays: number; leadTimeSource: string;
  needBy: string | null; orderBy: string | null; late: boolean;
}
interface Mrp {
  openOrders: number; suggestions: Suggestion[]; covered: { sku: string; gross: number; onHand: number; onOrder: number }[];
  skipped: { order: string; product: string; reason: string }[]; method: string;
}

async function call<T>(domain: string, action: string, input: Record<string, unknown> = {}): Promise<{ ok: boolean; error?: string; result?: T }> {
  try {
    const r = await api.post('/api/lens/run', { domain, action, input });
    const d = r.data as { ok?: boolean; error?: string; message?: string; result?: T };
    return d?.ok === false ? { ok: false, error: d.message || d.error || 'That did not work.' } : { ok: true, result: d?.result };
  } catch (e) {
    return { ok: false, error: (e as Error)?.message || 'That did not work.' };
  }
}

export function MrpPanel() {
  const [data, setData] = useState<Mrp | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await call<Mrp>('manufacturing', 'mrp-run');
    if (r.ok && r.result) setData(r.result); else setMsg({ kind: 'err', text: r.error || 'Could not run the plan.' });
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function order(s: Suggestion) {
    setMsg(null);
    const r = await call('supplychain', 'workOrderCreate', {
      item: s.sku, sku: s.sku, supplier: s.supplier || '', quantity: s.quantity, unitCost: s.unitCost, leadTimeDays: s.leadTimeDays,
    });
    if (!r.ok) { setMsg({ kind: 'err', text: r.error || 'Could not draft that order.' }); return; }
    setMsg({ kind: 'ok', text: `Requisition drafted for ${s.quantity} ${s.sku}. Approve it in Supply Chain, PO workflow.` });
    await load();
  }

  if (loading && !data) return <div className="flex items-center gap-2 py-6 text-xs text-gray-400"><Loader2 className="w-4 h-4 animate-spin" /> Planning…</div>;
  return (
    <div className="space-y-3">
      <p className="text-[11px] text-gray-400">{data?.method}</p>
      {msg && <p role={msg.kind === 'err' ? 'alert' : 'status'} className={cn('text-xs', msg.kind === 'err' ? 'text-rose-300' : 'text-emerald-300')}>{msg.text}</p>}
      {data && data.openOrders === 0 && <p className="text-xs text-gray-400">No open work orders, so there is nothing to plan for. Add one on the Work Orders tab.</p>}
      {data && data.skipped.length > 0 && (
        <ul className="text-xs text-amber-300 space-y-0.5" aria-label="Orders that could not be planned">
          {data.skipped.map((s) => <li key={s.order}>{s.order} ({s.product}) was left out: {s.reason}.</li>)}
        </ul>
      )}
      {data && data.openOrders > 0 && data.suggestions.length === 0 && <p className="text-xs text-emerald-300">Stock and open purchase orders cover every open work order.</p>}
      {data && data.suggestions.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-gray-200">
            <thead className="text-[10px] uppercase tracking-wider text-gray-400">
              <tr><th className="text-left py-1">Part</th><th className="text-right">Need</th><th className="text-right">On hand</th><th className="text-right">On order</th><th className="text-right">Buy</th><th className="text-left pl-3">Order by</th><th /></tr>
            </thead>
            <tbody>
              {data.suggestions.map((s) => (
                <tr key={s.sku} className="border-t border-white/5">
                  <td className="py-1.5 font-mono">{s.sku}<div className="text-[9px] text-gray-400 font-sans">for {s.forOrders.join(', ')}</div></td>
                  <td className="text-right">{s.gross}</td><td className="text-right">{s.onHand}</td><td className="text-right">{s.onOrder}</td>
                  <td className="text-right font-bold text-cyan-300">{s.quantity}</td>
                  <td className="pl-3">
                    <span className={s.late ? 'text-rose-300' : ''}>{s.orderBy ?? 'no due date'}{s.late ? ' (late)' : ''}</span>
                    <div className="text-[9px] text-gray-400">{s.leadTimeDays} days, {s.leadTimeSource}{s.supplier ? ` · ${s.supplier}` : ''}</div>
                  </td>
                  <td className="text-right"><button type="button" onClick={() => void order(s)} aria-label={`Order ${s.quantity} ${s.sku}`} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-cyan-500 text-black font-bold text-[10px] min-h-8"><ShoppingCart className="w-3 h-3" /> Draft PO</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default MrpPanel;
