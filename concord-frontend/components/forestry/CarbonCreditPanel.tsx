'use client';

/**
 * CarbonCreditPanel — credits logged as bought/retired at an external registry. Concord never issues or verifies credits and never generates a serial; the serial is the external registry's own, typed by the user. Wires forestry.carbon-credit-log / -retire / -list.
 */

import { useCallback, useEffect, useState } from 'react';
import { Leaf, Loader2, Plus, Archive } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface Credit {
  id: string;
  projectName: string;
  registry: string;
  vintageYear: number;
  tonsCO2: number;
  pricePerTon: number;
  methodology: string;
  status: 'bought' | 'retired' | string;
  verifier: string | null;
  verifiedDate: string | null;
  serialNumber: string | null;
  retiredBy: string | null;
  retiredDate: string | null;
  estimatedValue: number | null; serialSource?: string;
}
interface CreditList {
  credits: Credit[];
  count: number;
  totalTons: number;
  verifiedTons: number; boughtTons?: number; note?: string;
  retiredTons: number;
  totalValue: number;
}

const STATUS_STYLE: Record<string, string> = {
  bought: 'text-teal-300',
  retired: 'text-zinc-400',
};

export function CarbonCreditPanel() {
  const [list, setList] = useState<CreditList | null>(null);
  const [projectName, setProjectName] = useState('');
  const [tons, setTons] = useState('');
  const [vintage, setVintage] = useState(String(new Date().getFullYear()));
  const [price, setPrice] = useState('');
  const [externalSerial, setExternalSerial] = useState('');
  const [creditStatus, setCreditStatus] = useState<'bought'|'retired'>('bought');
  const [registry, setRegistry] = useState('');
  const [methodology, setMethodology] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [retireBy, setRetireBy] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const r = await lensRun<CreditList>('forestry', 'carbon-credit-list', {});
    if (r.data?.ok && r.data.result) setList(r.data.result);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const issue = useCallback(async () => {
    if (!projectName.trim()) { setErr('Project name required.'); return; }
    const t = Number(tons);
    if (!Number.isFinite(t) || t <= 0) { setErr('Tons CO2 must be greater than 0.'); return; }
    setBusy(true); setErr(null);
    const r = await lensRun('forestry', 'carbon-credit-log', {
      projectName: projectName.trim(), tonsCO2: t, status: creditStatus,
      vintageYear: Number(vintage) || new Date().getFullYear(),
      pricePerTon: price === '' ? undefined : Number(price),
      registry: registry.trim() || undefined,
      externalSerial: externalSerial.trim() || undefined,
      methodology: methodology.trim() || undefined,
    });
    if (r.data?.ok) { setProjectName(''); setTons(''); setMethodology(''); await load(); }
    else setErr(r.data?.error || 'Log failed.');
    setBusy(false);
  }, [projectName, tons, vintage, price, registry, methodology, externalSerial, creditStatus, load]);

  const retire = useCallback(async (id: string) => {
    const r = await lensRun('forestry', 'carbon-credit-retire', {
      id, retiredBy: (retireBy[id] || '').trim() || undefined,
    });
    if (r.data?.ok) { setRetireBy((m) => ({ ...m, [id]: '' })); await load(); }
    else setErr(r.data?.error || 'Retire failed.');
  }, [retireBy, load]);

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex items-center gap-2 mb-3">
        <Leaf className="w-4 h-4 text-teal-400" />
        <h3 className="text-sm font-bold text-zinc-100">Carbon credits — bought / retired log</h3><p className="text-[11px] text-zinc-400 w-full">Concord does not issue or verify credits. Log credits bought or retired at an external registry, with that registry's serial typed in.</p>
      </div>

      {list && list.count > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-3">
          {([
            ['Total tons', list.totalTons.toLocaleString()],
            ['Bought', (list.boughtTons ?? 0).toLocaleString()],
            ['Retired', list.retiredTons.toLocaleString()],
            ['Est. value', `$${list.totalValue.toLocaleString()}`],
          ] as const).map(([l, v]) => (
            <div key={l} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-2 py-1.5 text-center">
              <p className="text-sm font-bold text-teal-300">{v}</p>
              <p className="text-[9px] text-zinc-400 uppercase tracking-wide">{l}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-1.5 mb-2">
        <input value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Project name"
          className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
        <div className="flex gap-1.5">
          <input value={tons} onChange={(e) => setTons(e.target.value.replace(/[^\d.]/g, ''))} placeholder="tons CO2"
            className="w-24 bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
          <input value={vintage} onChange={(e) => setVintage(e.target.value.replace(/\D/g, ''))} placeholder="vintage yr"
            className="w-24 bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
          <input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} placeholder="$/ton you paid (optional)"
            className="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
        </div>
        <input value={registry} onChange={(e) => setRegistry(e.target.value)} placeholder="Registry (e.g. Verra, Gold Standard)"
          className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
        <input value={methodology} onChange={(e) => setMethodology(e.target.value)} placeholder="Methodology (optional)"
          className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
        <input value={externalSerial} onChange={(e) => setExternalSerial(e.target.value)} placeholder="External registry serial (typed by you — never generated here)"
          className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
        <select aria-label="Credit status" value={creditStatus} onChange={(e) => setCreditStatus(e.target.value as 'bought'|'retired')}
          className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200">
          <option value="bought">Bought</option><option value="retired">Retired</option>
        </select>
      </div>
      <button onClick={issue} disabled={busy}
        className="px-3 py-1.5 text-xs rounded bg-teal-700 hover:bg-teal-500 text-white font-semibold disabled:opacity-40 inline-flex items-center gap-1.5">
        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />} Log credit
      </button>
      {err && <p className="text-xs text-rose-400 mt-2">{err}</p>}

      <div className="mt-3 space-y-2">
        {list?.credits.map((c) => (
          <div key={c.id} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-2.5 py-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-zinc-100">{c.projectName}</span>
              <span className="text-[10px] text-zinc-400">vintage {c.vintageYear}</span>
              <span className="text-[10px] text-zinc-400">{c.tonsCO2.toLocaleString()} t{c.estimatedValue != null ? ` · $${c.estimatedValue.toLocaleString()} at your entered price` : ''}</span>
              <span className="text-[10px] text-zinc-400">{c.registry}</span>
              <span className={`ml-auto text-[10px] font-semibold ${STATUS_STYLE[c.status]}`}>
                {c.status.replace(/_/g, ' ')}
              </span>
            </div>
            {c.serialNumber && (
              <p className="text-[10px] text-zinc-400 font-mono mt-0.5">
                External serial (you typed) {c.serialNumber}
              </p>
            )}
            {c.retiredBy && (
              <p className="text-[10px] text-zinc-400 mt-0.5">Retired by {c.retiredBy} on {c.retiredDate}</p>
            )}
            {c.status === 'bought' && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                <input value={retireBy[c.id] || ''} onChange={(e) => setRetireBy((m) => ({ ...m, [c.id]: e.target.value }))}
                  placeholder="retired by (offset claimant)"
                  className="flex-1 min-w-[140px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200" />
                <button onClick={() => retire(c.id)}
                  className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 inline-flex items-center gap-1">
                  <Archive className="w-3 h-3" /> Retire
                </button>
              </div>
            )}
          </div>
        ))}
        {(!list || list.count === 0) && <p className="text-xs text-zinc-400 italic">No carbon credits logged yet. Log one bought or retired at an external registry.</p>}
      </div>
    </div>
  );
}
