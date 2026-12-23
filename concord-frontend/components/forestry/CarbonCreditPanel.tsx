'use client';

/**
 * CarbonCreditPanel — record-only carbon credits.
 *
 * Concord is not a registry: it does not issue credits, does not
 * verify them, and never generates a serial number. A credit here is
 * a record typed by the user from their registry account —
 * "recorded by you, not checked" — with the registry serial exactly
 * as entered. Wires forestry.carbon-credit-record /
 * carbon-credit-self-review / carbon-credit-retire /
 * carbon-credit-list. (The old issue → verify flow was removed
 * 2026-12-23; those macros now refuse.)
 */

import { useCallback, useEffect, useState } from 'react';
import { Leaf, Loader2, Plus, BadgeCheck, Archive } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface Credit {
  id: string;
  projectName: string;
  registry: string;
  vintageYear: number;
  tonsCO2: number;
  pricePerTon: number | null;
  methodology: string;
  status: 'recorded' | 'retired';
  checkedByConcord?: boolean;
  provenance?: string;
  selfReviewedAt: string | null;
  serialNumber: string;
  retiredBy: string | null;
  retiredDate: string | null;
  estimatedValue: number | null;
}
interface CreditList {
  credits: Credit[];
  count: number;
  totalTons: number;
  recordedTons: number;
  retiredTons: number;
  selfReviewedTons: number;
  totalValue: number | null;
  note?: string;
}

export function CarbonCreditPanel() {
  const [list, setList] = useState<CreditList | null>(null);
  const [projectName, setProjectName] = useState('');
  const [tons, setTons] = useState('');
  const [vintage, setVintage] = useState(String(new Date().getFullYear() - 1));
  const [price, setPrice] = useState('');
  const [registry, setRegistry] = useState('');
  const [serial, setSerial] = useState('');
  const [methodology, setMethodology] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [retireBy, setRetireBy] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const r = await lensRun<CreditList>('forestry', 'carbon-credit-list', {});
    if (r.data?.ok && r.data.result) setList(r.data.result);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const record = useCallback(async () => {
    if (!projectName.trim()) { setErr('Project name required.'); return; }
    if (!registry.trim()) { setErr('Registry required — name the registry that issued this credit.'); return; }
    if (!serial.trim()) { setErr('Registry serial required — type it from your registry record. Concord does not issue credits or generate serials.'); return; }
    const t = Number(tons);
    if (!Number.isFinite(t) || t <= 0) { setErr('Tons CO2 must be greater than 0.'); return; }
    setBusy(true); setErr(null);
    const r = await lensRun('forestry', 'carbon-credit-record', {
      projectName: projectName.trim(), tonsCO2: t,
      vintageYear: Number(vintage) || new Date().getFullYear() - 1,
      pricePerTon: price ? Number(price) : undefined,
      registry: registry.trim(),
      serialNumber: serial.trim(),
      methodology: methodology.trim() || undefined,
    });
    if (r.data?.ok) { setProjectName(''); setTons(''); setSerial(''); setMethodology(''); await load(); }
    else setErr(r.data?.error || 'Record failed.');
    setBusy(false);
  }, [projectName, tons, vintage, price, registry, serial, methodology, load]);

  const selfReview = useCallback(async (id: string) => {
    setErr(null);
    const r = await lensRun('forestry', 'carbon-credit-self-review', { id, note: 'reviewed my registry record' });
    if (r.data?.ok) await load();
    else setErr(r.data?.error || 'Self-review failed.');
  }, [load]);

  const retire = useCallback(async (id: string) => {
    const r = await lensRun('forestry', 'carbon-credit-retire', {
      id, retiredBy: (retireBy[id] || '').trim() || undefined,
    });
    if (r.data?.ok) { setRetireBy((m) => ({ ...m, [id]: '' })); await load(); }
    else setErr(r.data?.error || 'Retire failed.');
  }, [retireBy, load]);

  const inputCls = 'min-h-[40px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200';

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex items-center gap-2 mb-1">
        <Leaf className="w-4 h-4 text-teal-400" />
        <h3 className="text-sm font-bold text-zinc-100">Carbon credits — recorded by you, not checked</h3>
      </div>
      <p className="text-[11px] text-zinc-400 mb-3">
        Concord does not issue or verify credits and never generates a serial. Record a credit issued
        by a real registry, with the serial exactly as it appears on your registry record. Credits are
        reported separately and never subtracted from gross emissions.
      </p>

      {list && list.count > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
          {([
            ['Total tons recorded', list.totalTons.toLocaleString()],
            ['Self-reviewed by you', list.selfReviewedTons.toLocaleString()],
            ['Retired (recorded)', list.retiredTons.toLocaleString()],
            ['Value at your prices', list.totalValue == null ? '—' : `$${list.totalValue.toLocaleString()}`],
          ] as const).map(([l, v]) => (
            <div key={l} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-2 py-1.5 text-center">
              <p className="text-sm font-bold text-teal-300">{v}</p>
              <p className="text-[9px] text-zinc-400 uppercase tracking-wide">{l}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-1.5 mb-2">
        <input aria-label="Project name" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Project name (as on registry record)" className={inputCls} />
        <div className="flex gap-1.5">
          <input aria-label="Tons CO2" value={tons} onChange={(e) => setTons(e.target.value.replace(/[^\d.]/g, ''))} placeholder="tons CO2" className={`${inputCls} w-24`} />
          <input aria-label="Vintage year" value={vintage} onChange={(e) => setVintage(e.target.value.replace(/\D/g, ''))} placeholder="vintage yr" className={`${inputCls} w-24`} />
          <input aria-label="Price per ton you paid (optional)" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} placeholder="$/ton (optional)" className={`${inputCls} w-28`} />
        </div>
        <input aria-label="Registry" value={registry} onChange={(e) => setRegistry(e.target.value)} placeholder="Registry (e.g. Verra, Gold Standard)" className={inputCls} />
        <input aria-label="Registry serial, typed by you" value={serial} onChange={(e) => setSerial(e.target.value)} placeholder="Registry serial (typed by you)" className={`${inputCls} font-mono`} />
        <input aria-label="Methodology (optional)" value={methodology} onChange={(e) => setMethodology(e.target.value)} placeholder="Methodology (optional)" className={inputCls} />
      </div>
      <button onClick={record} disabled={busy}
        className="min-h-[40px] px-3 py-1.5 text-xs rounded bg-teal-700 hover:bg-teal-500 text-white font-semibold disabled:opacity-40 inline-flex items-center gap-1.5">
        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />} Record credit
      </button>
      {err && <p role="alert" className="text-xs text-rose-400 mt-2">{err}</p>}

      <div className="mt-3 space-y-2">
        {list?.credits.map((c) => (
          <div key={c.id} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-2.5 py-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-zinc-100">{c.projectName}</span>
              <span className="text-[10px] text-zinc-400">vintage {c.vintageYear}</span>
              <span className="text-[10px] text-zinc-400">
                {c.tonsCO2.toLocaleString()} t{c.estimatedValue != null ? ` · $${c.estimatedValue.toLocaleString()} at your price` : ''}
              </span>
              <span className="text-[10px] text-zinc-400">{c.registry}</span>
              <span className="ml-auto text-[10px] font-semibold text-zinc-300">
                {c.status === 'retired' ? 'retired (recorded)' : 'recorded by you, not checked'}
                {c.selfReviewedAt ? ' · self-reviewed' : ''}
              </span>
            </div>
            <p className="text-[10px] text-zinc-400 font-mono mt-0.5">Serial {c.serialNumber} (as typed by you)</p>
            {c.retiredBy && (
              <p className="text-[10px] text-zinc-400 mt-0.5">Retired by {c.retiredBy} on {c.retiredDate} — recorded by you, not checked</p>
            )}
            {c.status === 'recorded' && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {!c.selfReviewedAt && (
                  <button onClick={() => selfReview(c.id)}
                    className="min-h-[36px] px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 inline-flex items-center gap-1">
                    <BadgeCheck className="w-3 h-3" /> Mark self-reviewed
                  </button>
                )}
                <input value={retireBy[c.id] || ''} onChange={(e) => setRetireBy((m) => ({ ...m, [c.id]: e.target.value }))}
                  placeholder="retired by (claimant)"
                  className="flex-1 min-w-[140px] min-h-[36px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200" />
                <button onClick={() => retire(c.id)}
                  className="min-h-[36px] px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 inline-flex items-center gap-1">
                  <Archive className="w-3 h-3" /> Record retirement
                </button>
              </div>
            )}
          </div>
        ))}
        {(!list || list.count === 0) && <p className="text-xs text-zinc-400 italic">No carbon credits recorded yet.</p>}
      </div>
    </div>
  );
}
