'use client';
/**
 * Lab Bench tools — ⌘K command bar over real records, CSV/JSON export of
 * recorded data, witness panel, safety-interlocks checklist, embedded
 * chem/bio calculators, sample-lineage graph. Data integrity: every
 * value shown is a recorded record or computed from inputs typed here;
 * checklist prompts are confirmations the runner records, not sensor
 * data; empty states say so. Nothing is pre-filled.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Download, Check, X, Lock, Stamp, ShieldCheck, FlaskConical, Dna, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { chip, chipAmber, chipStone, card, input, btn, primary, eyebrow } from './bench-shared';

/* ── Export ──────────────────────────────────────────────────────────── */

const stamp = () => new Date().toISOString().slice(0, 10);
function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV of recorded rows, with a provenance header naming source + date. */
export function exportCSV(kind: string, rows: Record<string, unknown>[]) {
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const lines = [
    `# Concord Lab export — ${kind} — exported ${new Date().toISOString()} — ${rows.length} record(s), as recorded`,
    cols.join(','),
    ...rows.map(r => cols.map(c => csvCell(r[c])).join(',')),
  ];
  download(`lab-${kind}-${stamp()}.csv`, lines.join('\n'), 'text/csv');
}
/** JSON of recorded rows, wrapped in a provenance envelope. */
export function exportJSON(kind: string, records: unknown[]) {
  download(`lab-${kind}-${stamp()}.json`, JSON.stringify({
    provenance: {
      source: 'Concord Lab — your recorded records, exported as stored',
      kind, exportedAt: new Date().toISOString(), count: records.length,
    },
    records,
  }, null, 2), 'application/json');
}
export function ExportButtons({ kind, rows, records }: {
  kind: string; rows: Record<string, unknown>[]; records: unknown[];
}) {
  const empty = records.length === 0;
  return (
    <span className="inline-flex gap-1.5" aria-label={`Export ${kind}`}>
      <button className={`${btn} min-h-[32px] px-2 text-xs`} disabled={empty}
        title={empty ? `No ${kind} recorded yet — nothing to export` : `Download ${kind} as CSV`}
        onClick={() => exportCSV(kind, rows)}>
        <Download className="mr-1 inline h-3.5 w-3.5" />CSV
      </button>
      <button className={`${btn} min-h-[32px] px-2 text-xs`} disabled={empty}
        title={empty ? `No ${kind} recorded yet — nothing to export` : `Download ${kind} as JSON`}
        onClick={() => exportJSON(kind, records)}>
        <Download className="mr-1 inline h-3.5 w-3.5" />JSON
      </button>
    </span>
  );
}

/* ── ⌘K command bar ──────────────────────────────────────────────────── */

export interface CmdItem { id: string; label: string; sub: string; group: string; run: () => void }

export function CommandBar({ open, onClose, items }: {
  open: boolean; onClose: () => void; items: CmdItem[];
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hits = q ? items.filter(i => `${i.label} ${i.sub} ${i.group}`.toLowerCase().includes(q)) : items;
    return hits.slice(0, 40);
  }, [items, query]);
  useEffect(() => { if (open) { setQuery(''); setActive(0); setTimeout(() => inputRef.current?.focus(), 30); } }, [open ]);
  useEffect(() => { setActive(a => Math.min(a, Math.max(0, filtered.length - 1))); }, [filtered.length]);
  if (!open) return null;
  const choose = (i: CmdItem) => { onClose(); i.run(); };
  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-stone-900/40 px-3 pt-[10vh] backdrop-blur-[2px]"
      role="dialog" aria-modal="true" aria-label="Command bar" onClick={onClose}>
      <div className="bench-pop w-full max-w-xl overflow-hidden rounded-2xl border border-[#e3ddd0] bg-[#fffdf8] shadow-[0_24px_60px_-12px_rgba(60,45,20,0.45)]"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-[#ece5d5] px-4">
          <Search className="h-4 w-4 shrink-0 text-[#8a8271]" />
          <input ref={inputRef} aria-label="Search records or run a command" value={query}
            onChange={e => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={e => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, filtered.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
              else if (e.key === 'Enter' && filtered[active]) { e.preventDefault(); choose(filtered[active]); }
            }}
            className="min-h-[52px] w-full bg-transparent text-[15px] outline-none placeholder:text-stone-400"
            style={{ outline: 'none', boxShadow: 'none' }}
            placeholder="Search your records, jump to a room, run an action…" />
          <kbd className="hidden shrink-0 rounded border border-[#e3ddd0] bg-[#f7f3ea] px-1.5 py-0.5 font-mono text-[11px] text-[#8a8271] sm:block">esc</kbd>
        </div>
        <ul role="listbox" aria-label="Command results" className="max-h-[52vh] overflow-y-auto p-1.5">
          {filtered.length === 0 && (
            <li className="px-3 py-8 text-center text-sm text-stone-500">
              No record or command matches “{query}”. Only your recorded notebook entries, protocols, runs, stock and benches are searched.
            </li>
          )}
          {filtered.map((item, i) => {
            const head = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <li key={item.id}>
                {head && <p className={`${eyebrow} px-3 pb-1 pt-2.5`}>{head}</p>}
                <button role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)}
                  onClick={() => choose(item)}
                  className={`flex w-full items-baseline gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${i === active ? 'bg-[#eef4ec] ring-1 ring-[#cfe0cb]' : ''}`}>
                  <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                  <span className="shrink-0 font-mono text-xs text-stone-400">{item.sub}</span>
                  {i === active && <kbd className="shrink-0 rounded border border-[#cfe0cb] bg-white px-1 font-mono text-[10px] text-[#2f5d3a]">↵</kbd>}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="hidden border-t border-[#ece5d5] px-4 py-2 font-mono text-[11px] text-[#8a8271] sm:block">
          ↑↓ navigate · ↵ open · esc close — searches recorded records only
        </p>
      </div>
    </div>
  );
}

/* ── Witness panel ───────────────────────────────────────────────────── */

export interface WitnessEntry {
  id: string; status: string; signedBy?: string | null; signedAt?: string | null;
  witnessedBy?: string | null; witnessedAt?: string | null;
  witnessRequestedAt?: string | null; witnessRequestedBy?: string | null; witnessRequestedNote?: string | null;
}
const when = (iso?: string | null) => iso ? new Date(iso).toLocaleString() : '';

export function WitnessPanel({ entry, busy, onRequest, onWitness }: {
  entry: WitnessEntry | null; busy: boolean;
  onRequest: (note: string) => void; onWitness: () => void;
}) {
  const [note, setNote] = useState('');
  const stage = !entry ? 0 : entry.status === 'witnessed' ? 3 : entry.status === 'signed' ? 2 : 1;
  const nodes: [string, string][] = [
    ['Signer', entry?.signedBy ? `${entry.signedBy}${entry.signedAt ? ` · ${when(entry.signedAt)}` : ''}` : 'not signed yet'],
    ['Page locked', stage >= 2 ? 'signed pages are immutable' : 'locks when signed'],
    ['Witness', entry?.witnessedBy ? `${entry.witnessedBy}${entry.witnessedAt ? ` · ${when(entry.witnessedAt)}` : ''}` : 'a different account countersigns'],
  ];
  return (
    <section className={`${card} p-4`} aria-label="Witness panel">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
        <Stamp className="h-4 w-4 text-[#ea580c]" /> Witness
      </h3>
      {!entry && <p className="mt-2 text-sm text-stone-500">Select or write a notebook entry — its signing state shows here.</p>}
      {entry && (
        <>
          <ol className="mt-3 space-y-0">
            {nodes.map(([label, sub], i) => {
              const done = stage > i + (i === 0 ? 0 : 0) && (i === 0 ? stage >= 2 : i === 1 ? stage >= 2 : stage >= 3);
              return (
                <li key={label} className="relative flex gap-3 pb-4 last:pb-0">
                  {i < nodes.length - 1 && <span className={`absolute left-[11px] top-6 h-[calc(100%-20px)] w-px ${done ? 'bg-[#2f5d3a]' : 'bg-[#e3ddd0]'}`} />}
                  <span className={`z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold ${done ? 'border-[#2f5d3a] bg-[#2f5d3a] text-white' : 'border-[#d8d0bf] bg-white text-stone-400'}`}>
                    {done ? <Check className="h-3.5 w-3.5" /> : i === 1 ? <Lock className="h-3 w-3" /> : i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block truncate text-xs text-stone-500">{sub}</span>
                  </span>
                </li>
              );
            })}
          </ol>
          {entry.status === 'draft' && (
            <>
              <button className={`${btn} mt-2 w-full`} disabled aria-disabled="true">
                <Lock className="mr-1 inline h-4 w-4" /> Request witness
              </button>
              <p className="mt-2 text-xs leading-5 text-stone-500">
                Available once you sign and lock this page. A witness countersigns the locked
                page — signer and witness must be different accounts, enforced on the server.
              </p>
            </>
          )}
          {entry.status === 'signed' && (
            <div className="mt-2 space-y-2">
              {entry.witnessRequestedAt ? (
                <p className="rounded-lg border border-[#cfe0cb] bg-[#eef4ec] px-3 py-2 text-sm text-[#24402c]">
                  Witness requested {when(entry.witnessRequestedAt)}
                  {entry.witnessRequestedBy ? ` by ${entry.witnessRequestedBy}` : ''}
                  {entry.witnessRequestedNote ? <span className="block text-xs">“{entry.witnessRequestedNote}”</span> : null}
                  <span className="block text-xs text-stone-500">No countersignature yet — a different account must witness this page.</span>
                </p>
              ) : (
                <p className="text-xs leading-5 text-stone-500">Signed and locked. Request a witness so a colleague knows this page is ready to countersign.</p>
              )}
              <input aria-label="Witness request note" className={`${input} w-full`} value={note}
                onChange={e => setNote(e.target.value)} placeholder="Note for the witness (optional)" maxLength={500} />
              <button className={`${primary} w-full`} disabled={busy}
                onClick={() => { onRequest(note); setNote(''); }}>
                {entry.witnessRequestedAt ? 'Request witness again' : 'Request witness'}
              </button>
              <button className={`${btn} w-full`} disabled={busy} onClick={onWitness}>
                Witness this page (different account)
              </button>
            </div>
          )}
          {entry.status === 'witnessed' && (
            <p className="mt-2 rounded-lg border border-[#cfe0cb] bg-[#eef4ec] px-3 py-2 text-sm text-[#24402c]">
              Witnessed{entry.witnessedBy ? ` by ${entry.witnessedBy}` : ''}{entry.witnessedAt ? ` · ${when(entry.witnessedAt)}` : ''}. This page is sealed.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/* ── Safety interlocks ───────────────────────────────────────────────── */

export interface SafetyRecord {
  checks: { label: string; confirmed: boolean }[];
  allConfirmed: boolean; confirmedBy: string; at: string;
}
const PROMPTS = ['Fume hood on — airflow checked', 'Gloves on', 'Eye protection on', 'Waste container ready'];

export function SafetyInterlocks({ runId, runLabel, record, busy, onRecord }: {
  runId: string | null; runLabel: string; record: SafetyRecord | null; busy: boolean;
  onRecord: (checks: { label: string; confirmed: boolean }[]) => void;
}) {
  const [labels, setLabels] = useState<string[]>(PROMPTS);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [custom, setCustom] = useState('');
  return (
    <section className={`${card} p-4`} aria-label="Safety interlocks">
      <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold tracking-tight">
        <ShieldCheck className="h-4 w-4 text-[#2f5d3a]" /> Safety interlocks
        {record && (record.allConfirmed
          ? <span className={chip}>all confirmed</span>
          : <span className={chipAmber}>not all confirmed</span>)}
      </h3>
      {!runId && (
        <p className="mt-2 text-sm text-stone-500">
          No protocol run selected. Start or open a run and its safety confirmations record here —
          nothing is confirmed until you record it.
        </p>
      )}
      {runId && (
        <>
          <p className="mt-1 text-xs text-stone-500">
            For {runLabel}. These are confirmations you record — no sensor is connected, so nothing here is measured for you.
          </p>
          {record ? (
            <div className="mt-3 rounded-lg border border-[#ece5d5] bg-[#fbf8f1] p-3 text-sm">
              <ul className="space-y-1.5">
                {record.checks.map(c => (
                  <li key={c.label} className="flex items-center gap-2">
                    {c.confirmed
                      ? <Check className="h-4 w-4 shrink-0 text-[#2f5d3a]" />
                      : <X className="h-4 w-4 shrink-0 text-[#b45309]" />}
                    <span className={c.confirmed ? '' : 'text-stone-500'}>{c.label}</span>
                    <span className="ml-auto font-mono text-[11px] text-stone-400">{c.confirmed ? 'confirmed' : 'not confirmed'}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 border-t border-[#ece5d5] pt-2 text-xs text-stone-500">
                Recorded by {record.confirmedBy} · {when(record.at)}
              </p>
            </div>
          ) : (
            <p className="mt-3 rounded-lg bg-[#fdf3e3] px-3 py-2 text-sm text-[#7c5410]">
              Not recorded for this run yet.
            </p>
          )}
          <fieldset className="mt-3 space-y-1.5">
            <legend className="text-xs font-medium text-stone-500">{record ? 'Record again' : 'Confirm before you start'}</legend>
            {labels.map(label => (
              <label key={label} className="flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-lg border border-[#ece5d5] px-3 text-sm transition hover:bg-[#fbf8f1]">
                <input type="checkbox" className="h-4 w-4 accent-[#2f5d3a]" checked={!!checked[label]}
                  onChange={e => setChecked(prev => ({ ...prev, [label]: e.target.checked }))} />
                {label}
              </label>
            ))}
          </fieldset>
          {labels.length < 12 && (
            <div className="mt-2 flex gap-2">
              <input aria-label="Add your own safety check" className={`${input} min-w-0 flex-1`} value={custom}
                onChange={e => setCustom(e.target.value)} placeholder="Add your own check…" maxLength={120} />
              <button className={btn} disabled={!custom.trim() || labels.includes(custom.trim())}
                onClick={() => { setLabels([...labels, custom.trim()]); setCustom(''); }}>Add</button>
            </div>
          )}
          <button className={`${primary} mt-3 w-full`} disabled={busy}
            onClick={() => onRecord(labels.map(label => ({ label, confirmed: !!checked[label] })))}>
            Record safety confirmations
          </button>
          <p className="mt-2 text-xs text-stone-500">
            Unchecked items record as “not confirmed” — the record shows exactly what you confirmed, and who recorded it.
          </p>
        </>
      )}
    </section>
  );
}

/* ── Embedded calculators (chem + bio, computed here) ────────────────── */

type CalcTab = 'ph' | 'dilute' | 'sequence';

export function Calculators() {
  const [tab, setTab] = useState<CalcTab>('ph');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<any>(null);
  // pH — nothing pre-filled
  const [solType, setSolType] = useState('');
  const [conc, setConc] = useState('');
  const [pKa, setPKa] = useState('');
  const [pKb, setPKb] = useState('');
  // dilute
  const [dConc, setDConc] = useState('');
  const [dVol, setDVol] = useState('');
  const [dTargetConc, setDTargetConc] = useState('');
  const [dTargetVol, setDTargetVol] = useState('');
  // sequence
  const [seq, setSeq] = useState('');
  const [kind, setKind] = useState('dna');

  const run = async (domain: string, action: string, params: Record<string, unknown>) => {
    setBusy(true); setError(''); setResult(null);
    try {
      const r = await lensRun(domain, action, params);
      if (!r.data?.ok) { setError(r.data?.error || 'Calculation refused.'); return; }
      setResult({ ...r.data.result, _action: `${domain}.${action}` });
    } catch { setError('Unable to reach the local Concord API.'); }
    finally { setBusy(false); }
  };
  const num = (v: string) => v.trim() === '' ? undefined : Number(v);
  const switchTab = (t: CalcTab) => { setTab(t); setResult(null); setError(''); };

  return (
    <section className={`${card} p-4`} aria-label="Calculators">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
        <FlaskConical className="h-4 w-4 text-[#2f5d3a]" /> Calculators
        <span className={`${chip} ml-auto`}>computed here</span>
      </h3>
      <div className="mt-3 flex gap-1.5" role="tablist" aria-label="Calculator">
        {([['ph', 'Solution pH'], ['dilute', 'Dilution'], ['sequence', 'Sequence']] as [CalcTab, string][]).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => switchTab(id)}
            className={`min-h-[36px] flex-1 rounded-lg px-2 text-[13px] font-medium transition ${tab === id ? 'bg-[#2f5d3a] text-white' : 'border border-[#d8d0bf] bg-white text-stone-700 hover:bg-[#f3efe4]'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'ph' && (
        <form className="mt-3 space-y-2" onSubmit={e => { e.preventDefault();
          const solution: Record<string, unknown> = { type: solType || undefined, concentration: num(conc) };
          if (solType === 'weak-acid') solution.pKa = num(pKa);
          if (solType === 'weak-base') solution.pKb = num(pKb);
          run('chem', 'solutionChemistry', { operation: 'pH', solution }); }}>
          <label className="block text-sm font-medium">Solution type
            <select aria-label="Solution type" className={`${input} mt-1 w-full`} value={solType} onChange={e => setSolType(e.target.value)}>
              <option value="">Select type…</option>
              <option value="strong-acid">Strong acid</option>
              <option value="strong-base">Strong base</option>
              <option value="weak-acid">Weak acid</option>
              <option value="weak-base">Weak base</option>
            </select></label>
          <label className="block text-sm font-medium">Concentration (mol/L)
            <input aria-label="Concentration in mol per litre" className={`${input} mt-1 w-full font-mono`} inputMode="decimal"
              value={conc} onChange={e => setConc(e.target.value)} placeholder="e.g. 0.01" /></label>
          {solType === 'weak-acid' && (
            <label className="block text-sm font-medium">pKa
              <input aria-label="pKa" className={`${input} mt-1 w-full font-mono`} inputMode="decimal"
                value={pKa} onChange={e => setPKa(e.target.value)} placeholder="e.g. 4.76" /></label>
          )}
          {solType === 'weak-base' && (
            <label className="block text-sm font-medium">pKb
              <input aria-label="pKb" className={`${input} mt-1 w-full font-mono`} inputMode="decimal"
                value={pKb} onChange={e => setPKb(e.target.value)} placeholder="e.g. 4.75" /></label>
          )}
          <button className={`${primary} w-full`} disabled={busy}>
            {busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null} Compute pH
          </button>
          <p className="text-xs text-stone-500">Type and concentration are required — nothing is assumed for you.</p>
        </form>
      )}

      {tab === 'dilute' && (
        <form className="mt-3 space-y-2" onSubmit={e => { e.preventDefault();
          const params: Record<string, unknown> = {
            operation: 'dilute',
            solution: { concentration: num(dConc), volume: num(dVol) },
          };
          if (dTargetConc.trim()) params.targetConcentration = num(dTargetConc);
          else if (dTargetVol.trim()) params.targetVolume = num(dTargetVol);
          run('chem', 'solutionChemistry', params); }}>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-sm font-medium">Stock conc. (mol/L)
              <input aria-label="Stock concentration in mol per litre" className={`${input} mt-1 w-full font-mono`} inputMode="decimal"
                value={dConc} onChange={e => setDConc(e.target.value)} placeholder="e.g. 1" /></label>
            <label className="block text-sm font-medium">Stock volume (L)
              <input aria-label="Stock volume in litres" className={`${input} mt-1 w-full font-mono`} inputMode="decimal"
                value={dVol} onChange={e => setDVol(e.target.value)} placeholder="e.g. 0.05" /></label>
            <label className="block text-sm font-medium">Target conc. (mol/L)
              <input aria-label="Target concentration in mol per litre" className={`${input} mt-1 w-full font-mono`} inputMode="decimal"
                value={dTargetConc} onChange={e => setDTargetConc(e.target.value)} placeholder="or target volume →" /></label>
            <label className="block text-sm font-medium">Target volume (L)
              <input aria-label="Target volume in litres" className={`${input} mt-1 w-full font-mono`} inputMode="decimal"
                value={dTargetVol} onChange={e => setDTargetVol(e.target.value)} placeholder="e.g. 0.5" /></label>
          </div>
          <button className={`${primary} w-full`} disabled={busy}>
            {busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null} Compute dilution
          </button>
          <p className="text-xs text-stone-500">C₁·V₁ = C₂·V₂ from your entered values — give a target concentration or a target volume.</p>
        </form>
      )}

      {tab === 'sequence' && (
        <form className="mt-3 space-y-2" onSubmit={e => { e.preventDefault();
          run('bio', 'sequence-analyze', { sequence: seq.trim(), kind }); }}>
          <label className="block text-sm font-medium">
            <span className="flex items-center gap-1.5"><Dna className="h-4 w-4 text-[#2f5d3a]" /> Sequence</span>
            <textarea aria-label="Sequence to analyze" className={`${input} mt-1 w-full py-2 font-mono text-xs`} rows={4}
              value={seq} onChange={e => setSeq(e.target.value)} placeholder="Paste a DNA, RNA or protein sequence" /></label>
          <div className="flex gap-2">
            <select aria-label="Sequence kind" className={input} value={kind} onChange={e => setKind(e.target.value)}>
              <option value="dna">DNA</option><option value="rna">RNA</option><option value="protein">Protein</option>
            </select>
            <button className={`${primary} flex-1`} disabled={busy}>
              {busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null} Analyze sequence
            </button>
          </div>
        </form>
      )}

      {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {result && tab === 'ph' && (
        <div className="mt-3 rounded-lg border border-[#ece5d5] bg-[#fbf8f1] p-3" aria-label="pH result">
          <p className="font-mono text-2xl font-semibold">pH {result.pH} <span className="text-sm font-normal text-stone-500">{result.nature}</span></p>
          <p className="mt-1 font-mono text-xs text-stone-600">
            pOH {result.pOH} · [H⁺] {result.hydrogenIonConc} mol/L · {result.type} at {result.concentration} mol/L
          </p>
          <p className="mt-2 flex flex-wrap gap-2 text-xs"><span className={chip}>computed here · {result._action}</span>
            <span className={chipStone}>{result.formula}</span></p>
        </div>
      )}
      {result && tab === 'dilute' && (
        <div className="mt-3 rounded-lg border border-[#ece5d5] bg-[#fbf8f1] p-3" aria-label="Dilution result">
          <p className="font-mono text-lg font-semibold">
            {result.initialConcentration} mol/L × {result.initialVolume} L → {result.finalConcentration} mol/L × {result.finalVolume} L
          </p>
          <p className="mt-1 font-mono text-xs text-stone-600">
            solvent to add {result.solventToAdd} L · dilution factor {result.dilutionFactor}×
          </p>
          <p className="mt-2 flex flex-wrap gap-2 text-xs"><span className={chip}>computed here · {result._action}</span>
            <span className={chipStone}>{result.formula}</span></p>
        </div>
      )}
      {result && tab === 'sequence' && (
        <div className="mt-3 rounded-lg border border-[#ece5d5] bg-[#fbf8f1] p-3" aria-label="Sequence result">
          <p className="font-mono text-lg font-semibold">
            {result.length} {result.kind === 'protein' ? 'aa' : 'nt'}
            {result.gcPercent != null && <> · GC {result.gcPercent}%</>}
            {result.tm != null && <> · Tm {result.tm} °C</>}
            {result.molecularWeight != null && <> · MW {result.molecularWeight} Da</>}
          </p>
          {result.tmModel && <p className="mt-1 text-xs text-stone-600">Tm model: {result.tmModel}</p>}
          {Array.isArray(result.orfs) && <p className="mt-1 text-xs text-stone-600">{result.orfs.length} ORF(s) found in the entered sequence.</p>}
          <p className="mt-2 flex flex-wrap gap-2 text-xs"><span className={chip}>computed here · {result._action}</span>
            <span className={chipStone}>from the sequence you entered</span></p>
        </div>
      )}
    </section>
  );
}

/* ── Sample lineage graph (SVG, real records) ────────────────────────── */

export interface LineageNode { id: string; label: string; sub: string }
export function LineageGraph({ stock, runs, notebook, onPick }: {
  stock: LineageNode[]; runs: LineageNode[]; notebook: LineageNode[];
  onPick: (stage: 'stock' | 'runs' | 'notebook', id: string) => void;
}) {
  const cols: { stage: 'stock' | 'runs' | 'notebook'; title: string; nodes: LineageNode[]; empty: string }[] = [
    { stage: 'stock', title: 'Stock', nodes: stock, empty: 'No stock recorded' },
    { stage: 'runs', title: 'Runs', nodes: runs, empty: 'No runs recorded' },
    { stage: 'notebook', title: 'Notebook', nodes: notebook, empty: 'No entries recorded' },
  ];
  const W = 740, colW = 208, gap = 58, nodeH = 46, nodeGap = 10, top = 30;
  const shown = cols.map(c => c.nodes.slice(0, 4));
  const rows = Math.max(1, ...cols.map((c, i) => shown[i].length + (c.nodes.length > 4 ? 1 : 0)));
  const H = top + rows * (nodeH + nodeGap) + 6;
  const x = (ci: number) => 6 + ci * (colW + gap);
  const y = (ri: number) => top + ri * (nodeH + nodeGap);
  const trunc = (s: string, n: number) => s.length > n ? `${s.slice(0, n - 1)}…` : s;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img"
        aria-label={`Sample lineage graph: ${stock.length} stock record(s), ${runs.length} run(s), ${notebook.length} notebook entr${notebook.length === 1 ? 'y' : 'ies'}`}>
        {cols.map((col, ci) => (
          <g key={col.stage}>
            <text x={x(ci)} y={16} fontSize="11" fontWeight="600" letterSpacing="0.12em" fill="#8a8271">
              {col.title.toUpperCase()} · {col.nodes.length}
            </text>
            {shown[ci].length === 0 && (
              <g>
                <rect x={x(ci)} y={y(0)} width={colW} height={nodeH} rx="10" fill="#fbf8f1" stroke="#d8d0bf" strokeDasharray="4 3" />
                <text x={x(ci) + 12} y={y(0) + 28} fontSize="12.5" fill="#8a8271">{col.empty}</text>
              </g>
            )}
            {shown[ci].map((node, ri) => (
              <g key={node.id} onClick={() => onPick(col.stage, node.id)} style={{ cursor: 'pointer' }}
                role="button" aria-label={`${col.title}: ${node.label}`}>
                <rect x={x(ci)} y={y(ri)} width={colW} height={nodeH} rx="10"
                  fill={ci === 1 ? '#fdf3e3' : '#ffffff'} stroke={ci === 1 ? '#f0dcb4' : '#e3ddd0'} />
                <circle cx={x(ci) + 16} cy={y(ri) + nodeH / 2} r="4" fill={ci === 1 ? '#ea580c' : '#2f5d3a'} />
                <text x={x(ci) + 28} y={y(ri) + 20} fontSize="13" fontWeight="600" fill="#292524">{trunc(node.label, 24)}</text>
                <text x={x(ci) + 28} y={y(ri) + 36} fontSize="11" fill="#78716c" fontFamily="ui-monospace,monospace">{trunc(node.sub, 30)}</text>
              </g>
            ))}
            {col.nodes.length > 4 && (
              <text x={x(ci) + 4} y={y(4) + 16} fontSize="11.5" fill="#8a8271">+ {col.nodes.length - 4} more recorded</text>
            )}
            {ci < 2 && shown[ci].length > 0 && shown[ci + 1].length > 0 && shown[ci].map((_, ri) => (
              <path key={ri} d={`M ${x(ci) + colW} ${y(ri) + nodeH / 2} C ${x(ci) + colW + gap / 2} ${y(ri) + nodeH / 2}, ${x(ci + 1) - gap / 2} ${y(Math.min(ri, shown[ci + 1].length - 1)) + nodeH / 2}, ${x(ci + 1)} ${y(Math.min(ri, shown[ci + 1].length - 1)) + nodeH / 2}`}
                fill="none" stroke="#c9bfa5" strokeWidth="1.5" strokeDasharray="3 3" />
            ))}
          </g>
        ))}
      </svg>
      <p className="text-xs text-stone-500">
        Nodes are your recorded stock, runs and notebook pages — click one to open it. Dashed links show
        the bench flow (stock → runs → notebook); no per-item link is recorded, so none is claimed.
      </p>
    </div>
  );
}
