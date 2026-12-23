'use client';
/**
 * Lab Samples room — stock (add/consume/restock/remove/label), plate
 * designer 96/384 (paint/save/view), construct registry (register/list/
 * analyze), generated labels. All records are the user's persisted lab
 * data; label payloads are the server's deterministic scanner strings.
 */
import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { chip, chipAmber, chipStone, card, input, btn, primary, ComputedChip, type Act } from './bench-shared';
import { ExportButtons } from './bench-tools';

export interface Item { id: string; name: string; quantity: number; unit: string; location: string; expiry?: string | null; expiryStatus?: string; daysToExpiry?: number | null; lowStock?: boolean; lowThreshold?: number; lot?: string; catalogNumber?: string; vendor?: string; hazard?: string }
type Sub = 'stock' | 'plates' | 'constructs' | 'labels';
const ROLE_STYLE: Record<string, string> = {
  sample: 'bg-emerald-500 text-white border-emerald-600',
  standard: 'bg-violet-500 text-white border-violet-600',
  blank: 'bg-stone-300 text-stone-700 border-stone-400',
  control: 'bg-sky-500 text-white border-sky-600',
};

export default function SamplesRoom({ act, busy, items, sub, setSub }: {
  act: Act; busy: boolean; items: Item[]; sub: Sub; setSub: (s: Sub) => void;
}) {
  const [plates, setPlates] = useState<any[]>([]);
  const [constructs, setConstructs] = useState<any[]>([]);
  const [labels, setLabels] = useState<any[]>([]);
  const [lastLabel, setLastLabel] = useState<any>(null);
  const [itemForm, setItemForm] = useState({ name: '', quantity: '1', unit: 'units', location: '', lot: '', expiry: '', lowThreshold: '' });
  const [delta, setDelta] = useState<Record<string, string>>({});
  // plates
  const [plateName, setPlateName] = useState(''); const [format, setFormat] = useState<96 | 384>(96);
  const [role, setRole] = useState('sample'); const [brush, setBrush] = useState('');
  const [draft, setDraft] = useState<Record<string, { sample: string; role: string }>>({});
  const [viewPlate, setViewPlate] = useState<any>(null);
  // constructs
  const [cForm, setCForm] = useState({ name: '', type: 'plasmid', sequence: '', resistance: '', backbone: '' });
  const [motif, setMotif] = useState(''); const [analysis, setAnalysis] = useState<any>(null); const [selConstruct, setSelConstruct] = useState('');

  const refresh = useCallback(async () => {
    const [pl, co, la] = await Promise.all([
      lensRun('lab', 'plate-list', {}), lensRun('lab', 'construct-list', {}), lensRun('lab', 'label-list', {}),
    ]);
    setPlates(pl.data?.result?.plates || []);
    setConstructs(co.data?.result?.constructs || []);
    setLabels(la.data?.result?.labels || []);
  }, []);
  useEffect(() => { refresh().catch(() => {}); }, [refresh]);
  const doAct: Act = async (a, p, m) => { const r = await act(a, p, m); await refresh().catch(() => {}); return r; };

  const rows = viewPlate ? viewPlate.rows : format === 384 ? 16 : 8;
  const cols = viewPlate ? viewPlate.cols : format === 384 ? 24 : 12;
  const rowLabels = Array.from({ length: rows }, (_, i) => String.fromCharCode(65 + i));
  const construct = constructs.find(c => c.id === selConstruct) || constructs[0] || null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Samples views">
        {([['stock', `Stock · ${items.length}`], ['plates', `Plates · ${plates.length}`], ['constructs', `Constructs · ${constructs.length}`], ['labels', `Labels · ${labels.length}`]] as [Sub, string][]).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={sub === id} onClick={() => setSub(id)}
            className={`min-h-[40px] rounded-full px-4 text-sm font-medium ${sub === id ? 'bg-gradient-to-b from-[#3a6b47] to-[#2f5d3a] text-white shadow-[0_4px_12px_-4px_rgba(47,93,58,0.7)]' : 'border border-[#d8d0bf] bg-[#fffdf8] text-stone-700 hover:bg-[#f3efe4]'}`}>{label}</button>
        ))}
      </div>

      {sub === 'stock' && (
        <section className={`${card} p-5`} aria-label="Samples and inventory">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Samples &amp; reagents</h2>
            <ExportButtons kind="stock" records={items} rows={items.map(i => ({
              id: i.id, name: i.name, quantity: i.quantity, unit: i.unit, location: i.location,
              lot: i.lot || '', expiry: i.expiry || '', lowStock: i.lowStock ? 'yes' : 'no',
            }))} />
          </div>
          <p className="mt-1 text-sm text-stone-500">Quantities are your recorded stock — nothing is estimated. Expiry and low-stock flags are computed from the dates/thresholds you record.</p>
          {items.length === 0 && <p className="py-10 text-center text-sm text-stone-500">No stock recorded yet.</p>}
          <ul className="mt-2 divide-y divide-stone-100">{items.map(i => (
            <li key={i.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
              <span className="font-medium">{i.name}</span>
              <span className="font-mono">{i.quantity} {i.unit}</span>
              <span className="text-stone-500">{i.location}{i.lot ? ` · lot ${i.lot}` : ''}{i.catalogNumber ? ` · cat ${i.catalogNumber}` : ''}{i.vendor ? ` · ${i.vendor}` : ''}</span>
              {i.lowStock && <span className={chipAmber}>low stock (≤ {i.lowThreshold})</span>}
              {i.expiryStatus && i.expiryStatus !== 'ok' && <span className="rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] text-red-800">{i.expiryStatus}{i.daysToExpiry != null ? ` · ${i.daysToExpiry}d` : ''}</span>}
              {i.hazard && i.hazard !== 'none' && <span className={chipStone}>hazard: {i.hazard}</span>}
              <span className="ml-auto flex flex-wrap items-center gap-1.5">
                <input aria-label={`Amount for ${i.name}`} className={`${input} w-20`} type="number" step="any" min="0"
                  value={delta[i.id] ?? '1'} onChange={e => setDelta({ ...delta, [i.id]: e.target.value })} />
                <button className={btn} disabled={busy} onClick={() => doAct('inventory-consume', { id: i.id, delta: -Math.abs(Number(delta[i.id] ?? 1) || 0) }, 'Usage recorded.')}>Use</button>
                <button className={btn} disabled={busy} onClick={() => doAct('inventory-consume', { id: i.id, delta: Math.abs(Number(delta[i.id] ?? 1) || 0) }, 'Restock recorded.')}>Restock</button>
                <button className={btn} disabled={busy} onClick={async () => { const r = await doAct('label-generate', { recordType: 'reagent', id: i.id }, 'Label generated.'); if (r?.label) setLastLabel(r.label); }}>Label</button>
                <button className={btn} disabled={busy} onClick={() => doAct('inventory-remove', { id: i.id }, 'Stock record removed.')}>Remove</button>
              </span>
            </li>
          ))}</ul>
          {lastLabel && (
            <div className="mt-3 rounded-xl border border-dashed border-stone-400 bg-stone-50 p-4" aria-label="Generated label">
              <p className="font-medium">{lastLabel.name} <span className={chipStone}>{lastLabel.symbology} payload</span></p>
              <p className="mt-1 break-all font-mono text-lg tracking-wide">{lastLabel.payload}</p>
              <p className="mt-1 text-xs text-stone-500">Deterministic scanner payload for this exact record{lastLabel.lot ? ` · lot ${lastLabel.lot}` : ''}{lastLabel.location ? ` · ${lastLabel.location}` : ''} · generated {new Date(lastLabel.generatedAt).toLocaleString()}. Print it with any Code128/QR label tool — Concord stores the payload, it does not claim a printer.</p>
            </div>
          )}
          <form className="mt-5 flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault();
            const r = await doAct('inventory-add', {
              name: itemForm.name, quantity: Number(itemForm.quantity), unit: itemForm.unit, location: itemForm.location,
              lot: itemForm.lot, expiry: itemForm.expiry || undefined,
              lowThreshold: itemForm.lowThreshold === '' ? undefined : Number(itemForm.lowThreshold),
            }, 'Stock recorded.');
            if (r) setItemForm({ name: '', quantity: '1', unit: 'units', location: '', lot: '', expiry: '', lowThreshold: '' }); }}>
            <input aria-label="Reagent name" className={`${input} min-w-44 flex-1`} required value={itemForm.name} onChange={e => setItemForm({ ...itemForm, name: e.target.value })} placeholder="Reagent / sample name" />
            <input aria-label="Quantity" className={`${input} w-24`} type="number" min="0" step="any" value={itemForm.quantity} onChange={e => setItemForm({ ...itemForm, quantity: e.target.value })} />
            <input aria-label="Unit" className={`${input} w-24`} value={itemForm.unit} onChange={e => setItemForm({ ...itemForm, unit: e.target.value })} />
            <input aria-label="Location" className={`${input} w-36`} value={itemForm.location} onChange={e => setItemForm({ ...itemForm, location: e.target.value })} placeholder="Location" />
            <input aria-label="Lot" className={`${input} w-28`} value={itemForm.lot} onChange={e => setItemForm({ ...itemForm, lot: e.target.value })} placeholder="Lot" />
            <input aria-label="Expiry date" className={`${input} w-40`} type="date" value={itemForm.expiry} onChange={e => setItemForm({ ...itemForm, expiry: e.target.value })} />
            <input aria-label="Low-stock threshold" className={`${input} w-36`} type="number" min="0" step="any" value={itemForm.lowThreshold} onChange={e => setItemForm({ ...itemForm, lowThreshold: e.target.value })} placeholder="Low ≤" />
            <button className={primary} disabled={busy}>Record stock</button>
          </form>
        </section>
      )}

      {sub === 'plates' && (
        <section className={`${card} p-5`} aria-label="Plate designer">
          <h2 className="text-xl font-semibold">Plate designer</h2>
          <p className="mt-1 text-sm text-stone-500">Paint wells with a role and sample name, then save the layout. Saved plates list below — viewing one shows exactly what was saved.</p>
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <input aria-label="Plate name" className={`${input} min-w-44`} value={plateName} onChange={e => setPlateName(e.target.value)} placeholder="Plate name" />
            <select aria-label="Plate format" className={input} value={format} onChange={e => { setFormat(Number(e.target.value) as 96 | 384); setDraft({}); setViewPlate(null); }}>
              <option value={96}>96-well (8×12)</option><option value={384}>384-well (16×24)</option>
            </select>
            <select aria-label="Paint role" className={input} value={role} onChange={e => setRole(e.target.value)}>
              <option value="sample">sample</option><option value="standard">standard</option><option value="blank">blank</option><option value="control">control</option>
            </select>
            <input aria-label="Sample name brush" className={`${input} min-w-36`} value={brush} onChange={e => setBrush(e.target.value)} placeholder="Sample name (brush)" />
            <button className={primary} disabled={busy || Object.keys(draft).length === 0}
              onClick={async () => {
                const wells = Object.entries(draft).map(([well, w]) => ({ well, role: w.role, sample: w.sample || well }));
                const r = await doAct('plate-design', { name: plateName || `Plate ${format}`, format, wells }, 'Plate layout saved.');
                if (r?.plate) { setViewPlate(r.plate); setDraft({}); setPlateName(''); }
              }}>{busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : <Plus className="inline h-4 w-4" />} Save layout ({Object.keys(draft).length} wells)</button>
            {viewPlate && <button className={btn} onClick={() => setViewPlate(null)}>Back to designer</button>}
            {Object.keys(draft).length > 0 && !viewPlate && <button className={btn} onClick={() => setDraft({})}>Clear paint</button>}
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {Object.keys(ROLE_STYLE).map(r => <span key={r} className={`rounded-full border px-2 py-0.5 ${ROLE_STYLE[r]}`}>{r}</span>)}
            <span className="text-stone-500">{viewPlate ? `Viewing saved plate “${viewPlate.name}” · ${viewPlate.assignedWells}/${viewPlate.totalWells} wells assigned` : 'Click a well to paint it; click again to clear it.'}</span>
          </div>
          <div className="mt-3 overflow-x-auto pb-1">
            <div className="grid w-full gap-1" style={{ gridTemplateColumns: `28px repeat(${cols}, minmax(0, 1fr))` }}>
              <div />{Array.from({ length: cols }, (_, c) => <div key={c} className="text-center text-[10px] text-stone-400">{c + 1}</div>)}
              {rowLabels.map(row => [
                <div key={`${row}-label`} className="flex items-center justify-center text-[10px] font-medium text-stone-400">{row}</div>,
                ...Array.from({ length: cols }, (_, c) => {
                  const well = `${row}${c + 1}`;
                  const cell = viewPlate ? viewPlate.grid?.[well] : draft[well];
                  return (
                    <button key={well} aria-label={`Well ${well}${cell ? ` ${cell.role} ${cell.sample}` : ''}`} disabled={!!viewPlate}
                      title={cell ? `${well} · ${cell.role} · ${cell.sample}` : well}
                      onClick={() => setDraft(d => { const n = { ...d }; if (n[well]?.role === role) delete n[well]; else n[well] = { sample: brush, role }; return n; })}
                      className={`flex aspect-square min-h-8 items-center justify-center rounded-full border text-[10px] font-semibold ${cell ? ROLE_STYLE[cell.role] || ROLE_STYLE.sample : 'border-stone-200 bg-stone-50 text-stone-300 hover:border-emerald-400'}`}>
                      {cell ? well : ''}
                    </button>
                  );
                }),
              ])}
            </div>
          </div>
          <h3 className="mt-5 font-semibold">Saved plates</h3>
          {plates.length === 0 && <p className="mt-1 text-sm text-stone-500">None saved yet.</p>}
          <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{plates.map(p => (
            <li key={p.id}><button onClick={() => setViewPlate(p)} className={`w-full rounded-xl border p-3 text-left text-sm ${viewPlate?.id === p.id ? 'border-emerald-300 bg-emerald-50' : 'border-stone-200 hover:bg-stone-50'}`}>
              <span className="font-medium">{p.name}</span>
              <span className="block text-stone-500">{p.format}-well · {p.assignedWells} assigned · {Object.entries(p.roleCounts || {}).map(([r, n]) => `${r} ${n}`).join(' · ') || 'no roles'}</span>
              <span className="block text-xs text-stone-400">saved {new Date(p.createdAt).toLocaleString()}</span>
            </button></li>
          ))}</ul>
        </section>
      )}

      {sub === 'constructs' && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          <section className={`${card} p-5`} aria-label="Register construct">
            <h2 className="text-xl font-semibold">Construct registry</h2>
            <p className="mt-1 text-sm text-stone-500">Register a plasmid/gene/primer with its sequence. Length and GC% are computed from the sequence you paste (non-ACGTUN characters are stripped by the server).</p>
            <form className="mt-4 space-y-2" onSubmit={async e => { e.preventDefault();
              const r = await doAct('construct-register', cForm, 'Construct registered.');
              if (r?.construct) { setSelConstruct(r.construct.id); setCForm({ name: '', type: 'plasmid', sequence: '', resistance: '', backbone: '' }); } }}>
              <input aria-label="Construct name" className={`${input} w-full`} required value={cForm.name} onChange={e => setCForm({ ...cForm, name: e.target.value })} placeholder="Construct name" />
              <div className="flex gap-2">
                <select aria-label="Construct type" className={input} value={cForm.type} onChange={e => setCForm({ ...cForm, type: e.target.value })}>
                  <option value="plasmid">plasmid</option><option value="gene">gene</option><option value="primer">primer</option><option value="linear">linear</option>
                </select>
                <input aria-label="Resistance" className={`${input} min-w-0 flex-1`} value={cForm.resistance} onChange={e => setCForm({ ...cForm, resistance: e.target.value })} placeholder="Resistance (e.g. AmpR)" />
                <input aria-label="Backbone" className={`${input} min-w-0 flex-1`} value={cForm.backbone} onChange={e => setCForm({ ...cForm, backbone: e.target.value })} placeholder="Backbone" />
              </div>
              <textarea aria-label="Sequence" className={`${input} w-full py-2 font-mono text-xs`} rows={5} value={cForm.sequence} onChange={e => setCForm({ ...cForm, sequence: e.target.value })} placeholder="Paste sequence (ACGT…)" />
              <button className={`${primary} w-full`} disabled={busy}>Register construct</button>
            </form>
            {constructs.length === 0 && <p className="mt-4 text-sm text-stone-500">No constructs registered yet.</p>}
            <ul className="mt-3 space-y-1">{constructs.map(c => (
              <li key={c.id}><button onClick={() => { setSelConstruct(c.id); setAnalysis(null); }} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${construct?.id === c.id ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'hover:bg-stone-50'}`}>
                {c.name} <span className="text-stone-400">· {c.type} · {c.length} bp · GC {c.gcContent}%{c.resistance ? ` · ${c.resistance}` : ''}</span></button></li>
            ))}</ul>
          </section>
          <section className={`${card} p-5`} aria-label="Construct analysis">
            {!construct && <p className="py-14 text-center text-sm text-stone-500">Select or register a construct to analyze its sequence.</p>}
            {construct && (
              <>
                <h3 className="text-lg font-semibold">{construct.name}</h3>
                <p className="mt-1 flex flex-wrap gap-2 text-xs"><span className={chip}>{construct.type}</span>
                  <span className={chip}>{construct.length} bp</span><span className={chip}>GC {construct.gcContent}%</span>
                  {construct.backbone && <span className={chipStone}>backbone {construct.backbone}</span>}
                  {construct.resistance && <span className={chipStone}>{construct.resistance}</span>}</p>
                <p className="mt-3 max-h-24 overflow-auto break-all rounded-lg bg-stone-50 p-3 font-mono text-xs leading-5">{construct.sequence || 'No sequence recorded.'}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <input aria-label="Motif to search" className={`${input} w-44 font-mono`} value={motif} onChange={e => setMotif(e.target.value)} placeholder="Motif (e.g. GAATTC)" />
                  <button className={primary} disabled={busy || !construct.sequence}
                    onClick={async () => { const r = await doAct('construct-analyze', { id: construct.id, motif: motif || undefined }); if (r) setAnalysis(r); }}>
                    Analyze sequence</button>
                  <button className={btn} disabled={busy} onClick={async () => { const r = await doAct('label-generate', { recordType: 'sample', id: construct.id }, 'Tube label generated.'); if (r?.label) setLastLabel(r.label); }}>Tube label</button>
                </div>
                {lastLabel?.recordType === 'sample' && <p className="mt-2 break-all font-mono text-sm">{lastLabel.payload} <span className={chipStone}>{lastLabel.symbology} payload</span></p>}
                {analysis && (
                  <div className="mt-4">
                    <p className="flex flex-wrap gap-2"><ComputedChip from={`${analysis.length} bp registered sequence`} />
                      <span className={chip}>GC {analysis.gcContent}%</span><span className={chip}>Tm {analysis.meltingTempC} °C</span>
                      <span className={chip}>{analysis.orfCount} ORF(s) ≥90 bp</span>
                      {analysis.motif && <span className={chip}>{analysis.motif}: {analysis.motifHitCount} hit(s)</span>}</p>
                    <p className="mt-2 text-xs text-stone-500">Tm by Wallace rule (&lt;14 nt) or the GC% formula for longer sequences; ORF scan is forward-strand ATG→stop. Motif positions are 0-based offsets in the registered sequence.</p>
                    {analysis.orfs.length > 0 && <ul className="mt-2 space-y-1 font-mono text-xs">{analysis.orfs.slice(0, 10).map((o: any, i: number) => <li key={i}>frame {o.frame} · {o.start}–{o.end} · {o.lengthBp} bp</li>)}</ul>}
                    {analysis.motif && <p className="mt-2 font-mono text-xs">{analysis.motifPositions.length ? `positions: ${analysis.motifPositions.join(', ')}` : 'motif not found in this sequence'}</p>}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {sub === 'labels' && (
        <section className={`${card} p-5`} aria-label="Generated labels">
          <h2 className="text-xl font-semibold">Generated labels</h2>
          <p className="mt-1 text-sm text-stone-500">Every label generated for your stock and constructs, newest first. Payloads round-trip to the exact record.</p>
          {labels.length === 0 && <p className="py-10 text-center text-sm text-stone-500">No labels generated yet — use Label on a stock item or Tube label on a construct.</p>}
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">{labels.map(l => (
            <li key={l.id} className="rounded-xl border border-dashed border-stone-400 bg-stone-50 p-4">
              <p className="font-medium">{l.name} <span className={chipStone}>{l.recordType} · {l.symbology}</span></p>
              <p className="mt-1 break-all font-mono">{l.payload}</p>
              <p className="mt-1 text-xs text-stone-500">{l.lot ? `lot ${l.lot} · ` : ''}{l.location ? `${l.location} · ` : ''}{l.lengthBp != null ? `${l.lengthBp} bp · ` : ''}generated {new Date(l.generatedAt).toLocaleString()}</p>
            </li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}
