'use client';
/** Samples: stock and its hazards, where each result came from, plate layouts, constructs and labels. */
import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import css from './bench.module.css';
import { chip, chipStone, card, input, btn, primary, ComputedChip, type Act } from './bench-shared';
import { Stock } from './Stock';
import type { BenchState } from './useBench';

export type Sub = 'stock' | 'plates' | 'constructs' | 'labels';
const ROLE_STYLE: Record<string, string> = {
  sample: 'bg-[color:var(--glass)] text-white border-[color:var(--glass)]',
  standard: 'bg-[#8fc0b1] text-[color:var(--ink)] border-[color:var(--glass)]',
  blank: 'bg-white text-[color:var(--muted)] border-[color:var(--edge)]',
  control: 'bg-[#33423d] text-white border-[#33423d]',
};

export default function SamplesRoom({ bench, sub, setSub, openRun, openPage }: { bench: BenchState; sub: Sub; setSub: (s: Sub) => void; openRun: (id: string) => void; openPage: (id: string) => void }) {
  const { act, busy } = bench;
  const [adding, setAdding] = useState(false);
  const [plates, setPlates] = useState<any[]>([]);
  const [constructs, setConstructs] = useState<any[]>([]);
  const [labels, setLabels] = useState<any[]>([]);
  const [lastLabel, setLastLabel] = useState<any>(null);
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
    <>
      <div className={css.bar}><div className={css.tabs} role="tablist" aria-label="Samples views">
        {([['stock', 'Stock'], ['plates', 'Plates'], ['constructs', 'Constructs'], ['labels', 'Labels']] as [Sub, string][]).map(([id, label]) => <button key={id} role="tab" aria-selected={sub === id} onClick={() => setSub(id)} className={css.tab}>{label}</button>)}
      </div></div>
      {sub === 'stock' && <Stock bench={bench} act={doAct} adding={adding} setAdding={setAdding} onLabelled={() => setSub('labels')} openRun={openRun} openPage={openPage} />}
      {sub !== 'stock' && <div className={css.full}>

      {sub === 'plates' && (
        <section className={card} aria-label="Plate designer">
          <h2>Plate designer</h2>
          <p className="mt-1 text-sm text-[color:var(--muted)]">Choose what a well holds, then click wells to paint them. Click again to clear.</p>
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
              }}>{busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : <Plus className="inline h-4 w-4" />} Save layout</button>
            {viewPlate && <button className={btn} onClick={() => setViewPlate(null)}>Back to designer</button>}
            {Object.keys(draft).length > 0 && !viewPlate && <button className={btn} onClick={() => setDraft({})}>Clear paint</button>}
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {Object.keys(ROLE_STYLE).map(r => <span key={r} className={`rounded-full border px-2 py-0.5 ${ROLE_STYLE[r]}`}>{r}</span>)}
            <span className="text-[color:var(--muted)]">{viewPlate ? `${viewPlate.name}, ${viewPlate.assignedWells} of ${viewPlate.totalWells} wells` : `${Object.keys(draft).length} wells painted`}</span>
          </div>
          <div className="mt-3 overflow-x-auto pb-1">
            <div className="grid w-full gap-1" style={{ gridTemplateColumns: `28px repeat(${cols}, minmax(${cols === 24 ? 24 : 30}px, 1fr))` }}>
              <div />{Array.from({ length: cols }, (_, c) => <div key={c} className="text-center text-[11px] text-[color:var(--faint)]">{c + 1}</div>)}
              {rowLabels.map(row => [
                <div key={`${row}-label`} className="flex items-center justify-center text-[11px] font-medium text-[color:var(--faint)]">{row}</div>,
                ...Array.from({ length: cols }, (_, c) => {
                  const well = `${row}${c + 1}`;
                  const cell = viewPlate ? viewPlate.grid?.[well] : draft[well];
                  return (
                    <button key={well} aria-label={`Well ${well}${cell ? ` ${cell.role} ${cell.sample}` : ''}`} disabled={!!viewPlate}
                      title={cell ? `${well} · ${cell.role} · ${cell.sample}` : well}
                      onClick={() => setDraft(d => { const n = { ...d }; if (n[well]?.role === role) delete n[well]; else n[well] = { sample: brush, role }; return n; })}
                      className={`flex aspect-square min-h-0 items-center justify-center rounded-full border text-[11px] font-semibold ${cell ? ROLE_STYLE[cell.role] || ROLE_STYLE.sample : 'border-[color:var(--line)] bg-[color:var(--wash)] text-[color:var(--faint)] hover:border-[color:var(--glass)]'}`}>
                      
                    </button>
                  );
                }),
              ])}
            </div>
          </div>
          <h3 className="mt-5 font-semibold">Saved plates</h3>
          {plates.length === 0 && <p className="mt-1 text-sm text-[color:var(--muted)]">Your saved layouts show here.</p>}
          <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{plates.map(p => (
            <li key={p.id}><button onClick={() => setViewPlate(p)} className={`w-full rounded-xl border p-3 text-left text-sm min-h-[44px] ${viewPlate?.id === p.id ? 'border-[color:var(--glass)] bg-[color:var(--glass-wash)]' : 'border-[color:var(--line)] hover:bg-[color:var(--wash)]'}`}>
              <span className="font-medium">{p.name}</span>
              <span className="block text-[color:var(--muted)]">{p.format}-well · {p.assignedWells} assigned · {Object.entries(p.roleCounts || {}).map(([r, n]) => `${r} ${n}`).join(' · ') || 'no roles'}</span>
              <span className="block text-xs text-[color:var(--faint)]">saved {new Date(p.createdAt).toLocaleString()}</span>
            </button></li>
          ))}</ul>
        </section>
      )}

      {sub === 'constructs' && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          <section className={card} aria-label="Register construct">
            <h2>Construct registry</h2>
            <p className="mt-1 text-sm text-[color:var(--muted)]">Keep plasmids, genes and primers with their sequence. Letters other than A, C, G, T, U and N are dropped.</p>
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
              <textarea aria-label="Sequence" className={`${input} w-full py-2 ${css.num} text-xs`} rows={5} value={cForm.sequence} onChange={e => setCForm({ ...cForm, sequence: e.target.value })} placeholder="Paste sequence (ACGT…)" />
              <button className={`${primary} w-full`} disabled={busy}>Register construct</button>
            </form>
            {constructs.length === 0 && <p className="mt-4 text-sm text-[color:var(--muted)]">No constructs registered yet.</p>}
            <ul className="mt-3 space-y-1">{constructs.map(c => (
              <li key={c.id}><button onClick={() => { setSelConstruct(c.id); setAnalysis(null); }} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${construct?.id === c.id ? 'bg-[color:var(--glass-wash)]' : 'hover:bg-[color:var(--wash)]'}`}>
                {c.name} <span className="text-[color:var(--faint)]">· {c.type} · {c.length} bp · GC {c.gcContent}%{c.resistance ? ` · ${c.resistance}` : ''}</span></button></li>
            ))}</ul>
          </section>
          <section className={card} aria-label="Construct analysis">
            {!construct && <p className="py-14 text-center text-sm text-[color:var(--muted)]">Select or register a construct to analyze its sequence.</p>}
            {construct && (
              <>
                <h3>{construct.name}</h3>
                <p className="mt-1 flex flex-wrap gap-2 text-xs"><span className={chip}>{construct.type}</span>
                  <span className={chip}>{construct.length} bp</span><span className={chip}>GC {construct.gcContent}%</span>
                  {construct.backbone && <span className={chipStone}>backbone {construct.backbone}</span>}
                  {construct.resistance && <span className={chipStone}>{construct.resistance}</span>}</p>
                <p className={`${css.num} mt-3 max-h-24 overflow-auto break-all rounded-lg bg-[color:var(--wash)] p-3 text-xs leading-5`}>{construct.sequence || 'No sequence recorded.'}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <input aria-label="Motif to search" className={`${input} w-44 ${css.num}`} value={motif} onChange={e => setMotif(e.target.value)} placeholder="Motif (e.g. GAATTC)" />
                  <button className={primary} disabled={busy || !construct.sequence}
                    onClick={async () => { const r = await doAct('construct-analyze', { id: construct.id, motif: motif || undefined }); if (r) setAnalysis(r); }}>
                    Analyze sequence</button>
                  <button className={btn} disabled={busy} onClick={async () => { const r = await doAct('label-generate', { recordType: 'sample', id: construct.id }, 'Tube label generated.'); if (r?.label) setLastLabel(r.label); }}>Tube label</button>
                </div>
                {lastLabel?.recordType === 'sample' && <p className={`${css.num} mt-2 break-all text-sm`}>{lastLabel.payload} <span className={chipStone}>{lastLabel.symbology} payload</span></p>}
                {analysis && (
                  <div className="mt-4">
                    <p className="flex flex-wrap gap-2"><ComputedChip from={`${analysis.length} bp registered sequence`} />
                      <span className={chip}>GC {analysis.gcContent}%</span><span className={chip}>Tm {analysis.meltingTempC} °C</span>
                      <span className={chip}>{analysis.orfCount} ORF(s) ≥90 bp</span>
                      {analysis.motif && <span className={chip}>{analysis.motif}: {analysis.motifHitCount} hit(s)</span>}</p>
                    <p className="mt-2 text-xs text-[color:var(--muted)]">Melting temperature uses the Wallace rule under 14 bases and the GC formula above that. Reading frames run from ATG to a stop on the forward strand only. Positions count from 0.</p>
                    {analysis.orfs.length > 0 && <ul className={`${css.num} mt-2 space-y-1 text-xs`}>{analysis.orfs.slice(0, 10).map((o: any, i: number) => <li key={i}>frame {o.frame} · {o.start}–{o.end} · {o.lengthBp} bp</li>)}</ul>}
                    {analysis.motif && <p className={`${css.num} mt-2 text-xs`}>{analysis.motifPositions.length ? `positions: ${analysis.motifPositions.join(', ')}` : 'motif not found in this sequence'}</p>}
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {sub === 'labels' && (
        <section className={card} aria-label="Generated labels">
          <h2>Labels</h2>
          <p className="mt-1 text-sm text-[color:var(--muted)]">The code on each label leads back to its exact record. Print it with any Code 128 or QR label tool.</p>
          {labels.length === 0 && <p className="py-10 text-center text-sm text-[color:var(--muted)]">Press Label on a stock item, or Tube label on a construct.</p>}
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">{labels.map(l => (
            <li key={l.id} className="rounded-xl border border-dashed border-[color:var(--edge)] bg-[color:var(--wash)] p-4">
              <p className="font-medium">{l.name} <span className={chipStone}>{l.recordType}, {l.symbology}</span></p>
              <p className={`${css.num} mt-1 break-all`}>{l.payload}</p>
              <p className="mt-1 text-xs text-[color:var(--muted)]">{l.lot ? `lot ${l.lot} · ` : ''}{l.location ? `${l.location} · ` : ''}{l.lengthBp != null ? `${l.lengthBp} bp · ` : ''}generated {new Date(l.generatedAt).toLocaleString()}</p>
            </li>
          ))}</ul>
        </section>
      )}
      </div>}
    </>
  );
}
