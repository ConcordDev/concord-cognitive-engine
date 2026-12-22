'use client';

import { useCallback, useEffect, useState } from 'react';
import { Layers, Loader2, Plus, Trash2, Upload } from 'lucide-react';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';

// Saved bills of materials: a table that saves as a new version each time,
// with scrap %, sub-assemblies (a component that has its own BOM) and a cost
// roll-up. Every figure on screen is the server's roll-up, none is computed here
// except margin, which is price minus that roll-up.

interface Line { component: string; quantity: string; unit: string; scrapPct: string; unitCost: string }
interface CostRow { component: string; quantityWithScrap: number; unitCost: number; costSource: 'stock' | 'typed' | 'sub-assembly' | 'none'; lineCost: number; subAssembly: boolean }
interface Costing { version: number; unitCost: number; lines: CostRow[]; missingCost: string[] }
interface Summary { id: string; product: string; name: string; currentVersion: number; versionCount: number; unitCost: number | null; problem: string | null }
interface VersionInfo { version: number; createdAt: string; note: string; lineCount: number }

const blank = (): Line => ({ component: '', quantity: '1', unit: 'ea', scrapPct: '0', unitCost: '' });
const fieldCls = 'w-full px-2 py-1.5 text-xs bg-[#0a0e17] border border-white/10 rounded text-white placeholder:text-gray-500';

async function run<T>(action: string, input: Record<string, unknown>): Promise<{ ok: boolean; error?: string; result?: T }> {
  try {
    const r = await api.post('/api/lens/run', { domain: 'manufacturing', action, input });
    const d = r.data as { ok?: boolean; error?: string; message?: string; result?: T };
    return d?.ok === false ? { ok: false, error: d.error || d.message || 'That did not work.' } : { ok: true, result: d?.result };
  } catch (e) {
    const err = e as { response?: { data?: { error?: string } }; message?: string };
    return { ok: false, error: err?.response?.data?.error || err?.message || 'That did not work.' };
  }
}

const money = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD' });

export function BomEditor() {
  const [boms, setBoms] = useState<Summary[]>([]);
  const [loading, setLoading] = useState(true);
  const [product, setProduct] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [versions, setVersions] = useState<VersionInfo[]>([]);
  const [viewing, setViewing] = useState<number | null>(null);
  const [costing, setCosting] = useState<Costing | null>(null);
  const [price, setPrice] = useState('');
  const [csv, setCsv] = useState('');
  const [showCsv, setShowCsv] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const r = await run<{ boms: Summary[] }>('bom-list', {});
    if (r.ok) setBoms(r.result?.boms ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function open(p: string, version?: number, keepMessage = false) {
    setError(null); if (!keepMessage) setSaved(null);
    const r = await run<{ bom: Summary; versions: VersionInfo[]; costing: Costing; lines: Array<{ component: string; quantity: number; unit: string; scrapPct: number; unitCost: number | null }> }>('bom-get', { product: p, ...(version ? { version } : {}) });
    if (!r.ok || !r.result) { setError(r.error || 'Could not open that BOM.'); return; }
    setProduct(p);
    setVersions(r.result.versions);
    setViewing(r.result.costing.version);
    setCosting(r.result.costing);
    setLines(r.result.lines.map(l => ({ component: l.component, quantity: String(l.quantity), unit: l.unit, scrapPct: String(l.scrapPct), unitCost: l.unitCost == null ? '' : String(l.unitCost) })));
  }

  function startNew() {
    setProduct(''); setLines([blank()]); setVersions([]); setViewing(null); setCosting(null); setNote(''); setError(null); setSaved(null);
  }

  async function save() {
    setBusy(true); setError(null); setSaved(null);
    const r = await run<{ bom: Summary; costing: Costing }>('bom-save', { product: product.trim(), note, lines: lines.map(l => ({ ...l })) });
    setBusy(false);
    if (!r.ok || !r.result) { setError(r.error || 'Could not save.'); return; }
    setSaved(`Saved ${r.result.bom.product} as version ${r.result.bom.currentVersion}.`);
    setNote('');
    await refresh();
    await open(r.result.bom.product, undefined, true);
  }

  async function importCsv() {
    setBusy(true); setError(null); setSaved(null);
    const r = await run<{ bom: Summary }>('bom-import-csv', { product: product.trim(), note: 'CSV import', csv });
    setBusy(false);
    if (!r.ok || !r.result) { setError(r.error || 'Could not import.'); return; }
    setCsv(''); setShowCsv(false);
    setSaved(`Imported ${r.result.bom.product} as version ${r.result.bom.currentVersion}.`);
    await refresh();
    await open(r.result.bom.product, undefined, true);
  }

  async function remove() {
    if (!product) return;
    const r = await run('bom-delete', { product });
    if (!r.ok) { setError(r.error || 'Could not delete.'); return; }
    startNew();
    await refresh();
  }

  const set = (i: number, k: keyof Line, v: string) => setLines(prev => prev.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const cost = costing?.unitCost ?? null;
  const priceN = Number(price);
  const margin = cost != null && price !== '' && Number.isFinite(priceN) && priceN > 0 ? priceN - cost : null;
  const isOld = viewing != null && versions.length > 0 && viewing !== versions[versions.length - 1].version;

  return (
    <div className="rounded-lg border border-amber-500/20 bg-zinc-950/60 p-3 space-y-3">
      <header className="flex flex-wrap items-center gap-2 border-b border-amber-500/10 pb-2">
        <Layers className="h-4 w-4 text-amber-400" />
        <h3 className="text-sm font-semibold text-white">Bills of materials</h3>
        <button type="button" onClick={startNew} className="ml-auto inline-flex items-center gap-1 rounded bg-amber-500/20 px-2 py-1 text-xs text-amber-200 hover:bg-amber-500/30"><Plus className="h-3 w-3" /> New BOM</button>
      </header>

      <div className="grid gap-3 md:grid-cols-[220px_1fr]">
        <div>
          {loading ? <Loader2 className="h-4 w-4 animate-spin text-gray-400" /> : boms.length === 0 ? (
            <p className="text-xs text-gray-400">No BOMs yet. Name a product, list what goes into one, and save it.</p>
          ) : (
            <ul className="space-y-1" aria-label="Saved BOMs">
              {boms.map(b => (
                <li key={b.id}>
                  <button type="button" onClick={() => void open(b.product)} className={cn('w-full rounded border px-2 py-1.5 text-left text-xs', b.product === product ? 'border-amber-400/60 bg-amber-500/10 text-white' : 'border-white/10 text-gray-300 hover:bg-white/5')}>
                    <span className="block font-mono">{b.product}</span>
                    <span className="block text-[10px] text-gray-400">v{b.currentVersion} · {b.problem ? 'needs attention' : b.unitCost == null ? 'no cost' : money(b.unitCost)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex-1 min-w-[10rem] text-[10px] uppercase tracking-wider text-gray-400">Product (SKU)
              <input aria-label="Product" value={product} onChange={e => setProduct(e.target.value)} placeholder="Product SKU" className={cn(fieldCls, 'mt-0.5 normal-case')} />
            </label>
            {versions.length > 0 && (
              <label className="text-[10px] uppercase tracking-wider text-gray-400">Version
                <select aria-label="Version" value={viewing ?? ''} onChange={e => void open(product, Number(e.target.value))} className={cn(fieldCls, 'mt-0.5 normal-case')}>
                  {versions.map(v => <option key={v.version} value={v.version}>v{v.version}{v.note ? ` · ${v.note}` : ''}</option>)}
                </select>
              </label>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-gray-400">
                <th className="py-1 pr-2">Component</th><th className="py-1 pr-2 w-20">Qty</th><th className="py-1 pr-2 w-16">Unit</th><th className="py-1 pr-2 w-20">Scrap %</th><th className="py-1 pr-2 w-24">Unit cost</th><th className="py-1 pr-2 text-right w-24">Line cost</th><th className="w-8"><span className="sr-only">Remove</span></th>
              </tr></thead>
              <tbody>
                {lines.map((l, i) => {
                  const row = costing?.lines.find(r => r.component === l.component);
                  return (
                    <tr key={i} className="align-top">
                      <td className="py-1 pr-2"><input aria-label={`Component ${i + 1}`} value={l.component} onChange={e => set(i, 'component', e.target.value)} className={fieldCls} placeholder="Part or sub-assembly SKU" />
                        {row?.subAssembly && <span className="text-[10px] text-amber-300">sub-assembly</span>}</td>
                      <td className="py-1 pr-2"><input aria-label={`Quantity ${i + 1}`} type="number" min="0" step="any" value={l.quantity} onChange={e => set(i, 'quantity', e.target.value)} className={fieldCls} /></td>
                      <td className="py-1 pr-2"><input aria-label={`Unit ${i + 1}`} value={l.unit} onChange={e => set(i, 'unit', e.target.value)} className={fieldCls} /></td>
                      <td className="py-1 pr-2"><input aria-label={`Scrap % ${i + 1}`} type="number" min="0" max="90" step="any" value={l.scrapPct} onChange={e => set(i, 'scrapPct', e.target.value)} className={fieldCls} /></td>
                      <td className="py-1 pr-2"><input aria-label={`Unit cost ${i + 1}`} type="number" min="0" step="any" value={l.unitCost} onChange={e => set(i, 'unitCost', e.target.value)} className={fieldCls} placeholder={row && row.costSource !== 'typed' && row.costSource !== 'none' ? `${row.unitCost} (${row.costSource})` : ''} /></td>
                      <td className="py-1 pr-2 text-right font-mono tabular-nums text-gray-200">{row ? money(row.lineCost) : '—'}</td>
                      <td className="py-1"><button type="button" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(prev => prev.length > 1 ? prev.filter((_, j) => j !== i) : prev)} className="p-1 text-gray-400 hover:text-rose-400"><Trash2 className="h-3 w-3" /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={() => setLines(prev => [...prev, blank()])} className="inline-flex items-center gap-1 text-xs text-amber-300 hover:text-amber-200"><Plus className="h-3 w-3" /> Add line</button>

          {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
          {saved && <p role="status" className="text-xs text-emerald-300">{saved}</p>}
          {costing && costing.missingCost.length > 0 && <p className="text-[11px] text-amber-300">No cost for {costing.missingCost.join(', ')}; its line counts as $0.</p>}

          <div className="flex flex-wrap items-end gap-2">
            <label className="flex-1 min-w-[10rem] text-[10px] uppercase tracking-wider text-gray-400">What changed
              <input aria-label="What changed" value={note} onChange={e => setNote(e.target.value)} className={cn(fieldCls, 'mt-0.5 normal-case')} placeholder="Optional note for this version" />
            </label>
            <button type="button" disabled={busy || !product.trim()} onClick={() => void save()} className="rounded bg-amber-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-amber-400 disabled:opacity-40">{versions.length ? 'Save as new version' : 'Save BOM'}</button>
            <button type="button" onClick={() => setShowCsv(v => !v)} className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-1.5 text-xs text-gray-300 hover:bg-white/5"><Upload className="h-3 w-3" /> Import CSV</button>
            {product && versions.length > 0 && <button type="button" onClick={() => void remove()} className="text-xs text-rose-300 underline">Delete {product}</button>}
          </div>
          {isOld && <p className="text-[11px] text-gray-400">You are looking at version {viewing}. Saving makes a new version from these lines; the older ones stay readable.</p>}

          {showCsv && (
            <div className="space-y-1">
              <textarea aria-label="BOM CSV" value={csv} onChange={e => setCsv(e.target.value)} rows={5} className={cn(fieldCls, 'font-mono')} placeholder={'Component,Qty,Scrap %,Unit cost\nOAK-LEG,4,10,3.50'} />
              <button type="button" disabled={busy || !product.trim() || !csv.trim()} onClick={() => void importCsv()} className="rounded bg-amber-500 px-3 py-1.5 text-xs font-bold text-black disabled:opacity-40">Import as new version</button>
            </div>
          )}

          {cost != null && (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2.5 flex flex-wrap items-end gap-4">
              <div><div className="text-[10px] uppercase tracking-wider text-amber-300">Cost to make one</div><div className="text-2xl font-bold text-amber-300 tabular-nums">{money(cost)}</div></div>
              <label className="text-[10px] uppercase tracking-wider text-gray-400">Selling price
                <input aria-label="Selling price" type="number" min="0" step="any" value={price} onChange={e => setPrice(e.target.value)} className={cn(fieldCls, 'mt-0.5 w-28')} />
              </label>
              {margin != null && <div><div className="text-[10px] uppercase tracking-wider text-gray-400">Margin</div><div className={cn('text-lg font-bold tabular-nums', margin < 0 ? 'text-rose-300' : 'text-emerald-300')}>{money(margin)} ({Math.round((margin / priceN) * 100)}%)</div></div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
export default BomEditor;
