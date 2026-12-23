'use client';
/** Tools the rooms share: search, export and print, safety checks, calculators, and the trace from bottle to page. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, Loader2, Search } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import css from './bench.module.css';
import { KeepAsPage } from './KeepAsPage';
import { FormulaCalcs } from './FormulaCalcs';
import { card, chip, chipAmber, chipStone, input, primary, type Act } from './bench-shared';
import { plainError, when, type Entry, type Run, type SafetyRecord } from './useBench';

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
  // a cell starting with = + - @ runs as a formula in a spreadsheet; numbers are left alone
  const raw = v == null ? '' : String(v), s = /^[=+\-@\t]/.test(raw) && !Number.isFinite(Number(raw)) ? `'${raw}` : raw;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV of recorded rows. The first line is the column names, so it opens cleanly anywhere. */
export function exportCSV(kind: string, rows: Record<string, unknown>[]) {
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const lines = [
    cols.join(','),
    ...rows.map(r => cols.map(c => csvCell(r[c])).join(',')),
  ];
  download(`lab-${kind}-${stamp()}.csv`, lines.join('\n'), 'text/csv');
}
/** JSON of recorded rows, wrapped in a provenance envelope. */
export function exportJSON(kind: string, records: unknown[]) {
  download(`lab-${kind}-${stamp()}.json`, JSON.stringify({
    provenance: {
      source: 'Concord Lab, your records as stored',
      kind, exportedAt: new Date().toISOString(), count: records.length,
    },
    records,
  }, null, 2), 'application/json');
}
export function ExportButtons({ kind, rows, records }: { kind: string; rows: Record<string, unknown>[]; records: unknown[] }) {
  if (!records.length) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-3" aria-label={`Download ${kind}`}>
      <button className={css.link} style={{ fontSize: 13 }} onClick={() => exportCSV(kind, rows)}><Download className="h-3.5 w-3.5" />CSV<span className="sr-only"> of {kind}</span></button>
      <button className={css.link} style={{ fontSize: 13 }} onClick={() => exportJSON(kind, records)}>JSON<span className="sr-only"> of {kind}</span></button>
    </span>
  );
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** The page as a document of its own: what was written, who signed it, and the seal to check it against. */
export function pageHtml(e: Entry) {
  const line = (k: string, v?: string | null) => (v ? `<tr><th>${k}</th><td>${esc(v)}</td></tr>` : '');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(e.title)}</title><style>body{font:14px/1.6 Inter,system-ui,sans-serif;color:#17211f;max-width:720px;margin:32px auto;padding:0 24px}h1{font-size:24px;margin:0 0 12px}table{border-block:1px solid #ccd6d3;width:100%;margin-bottom:20px;font-size:12px}th{text-align:left;font-weight:600;width:110px;vertical-align:top}td{overflow-wrap:anywhere}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}aside{border-left:3px solid #b9d1c8;padding-left:12px;margin-top:16px}</style><h1>${esc(e.title)}</h1><table>${line('Status', e.status)}${line('Author', e.author)}${line('Written', when(e.createdAt))}${line('Project', e.project)}${e.signedAt ? line('Signed', `${e.signedBy}, ${e.signedAt}`) : ''}${e.witnessedAt ? line('Witnessed', `${e.witnessedBy}, ${e.witnessedAt}`) : ''}${line('SHA-256', e.contentHash)}${e.sealHolds === false ? line('Warning', 'The words below are not the ones that were signed.') : ''}</table><pre>${esc(e.body || '')}</pre>${(e.addenda || []).map((a) => `<aside><small>Added by ${esc(a.by)}, ${esc(a.at)}</small><pre>${esc(a.text)}</pre></aside>`).join('')}</html>`;
}
export function printPage(e: Entry) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  frame.setAttribute('aria-hidden', 'true');
  frame.srcdoc = pageHtml(e);
  frame.onload = () => { const w = frame.contentWindow; if (!w) return; w.onafterprint = () => frame.remove(); w.focus(); w.print(); };
  document.body.appendChild(frame);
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
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hits = items.filter((i) => { const t = `${i.label} ${i.sub} ${i.group}`.toLowerCase(); return words.every((w) => t.includes(w)); });
    return hits.slice(0, 40);
  }, [items, query]);
  useEffect(() => { if (open) { setQuery(''); setActive(0); setTimeout(() => inputRef.current?.focus(), 30); } }, [open]);
  useEffect(() => { setActive(a => Math.min(a, Math.max(0, filtered.length - 1))); }, [filtered.length]);
  if (!open) return null;
  const choose = (i: CmdItem) => { onClose(); i.run(); };
  return (
    <div className={css.shade} role="dialog" aria-modal="true" aria-label="Search the Lab">
      <button type="button" className={css.shadeClose} aria-label="Close search" tabIndex={-1} onClick={onClose} />
      <div className={css.palette}>
        <div className="flex items-center gap-2 px-4" style={{ borderBottom: '1px solid var(--rule)' }}>
          <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--faint)' }} />
          <input ref={inputRef} aria-label="Search your records or do something" value={query} placeholder="Search your records or do something"
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((x) => Math.min(x + 1, filtered.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((x) => Math.max(x - 1, 0)); }
              else if (e.key === 'Enter' && filtered[active]) { e.preventDefault(); choose(filtered[active]); }
            }} />
          <button className={css.link} onClick={onClose}>Close</button>
        </div>
        <ul role="listbox" aria-label="Results" className="max-h-[56vh] overflow-y-auto p-1.5">
          {!filtered.length && <li className={`${css.muted} px-3 py-8 text-center`}>Nothing on this bench matches “{query}”.</li>}
          {filtered.map((item, i) => {
            const first = i === 0 || filtered[i - 1].group !== item.group;
            return (
              <li key={item.id}>
                {first && <p className={`${css.small} px-3 pb-1 pt-2.5`} style={{ fontWeight: 600 }}>{item.group}</p>}
                <button role="option" aria-selected={i === active} aria-pressed={i === active} onMouseEnter={() => setActive(i)} onClick={() => choose(item)} className={`${css.row} flex items-baseline gap-2`}>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span><span className={`${css.small} shrink-0`} style={{ fontWeight: 400 }}>{item.sub}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/* ── Safety checks before a run ──────────────────────────────────────── */

const PROMPTS = ['Fume hood on', 'Gloves on', 'Eye protection on', 'Waste container ready'];
/** What the person confirms before and during a run. Nothing here is measured, so nothing is ticked for them. */
export function SafetyInterlocks({ record, busy, locked, onRecord }: { record: SafetyRecord | null; busy: boolean; locked?: boolean; onRecord: (checks: { label: string; confirmed: boolean }[]) => void }) {
  const [checks, setChecks] = useState(() => record?.checks || PROMPTS.map((label) => ({ label, confirmed: false })));
  const [own, setOwn] = useState('');
  const saved = !!record && JSON.stringify(record.checks) === JSON.stringify(checks);
  const add = own.trim();
  return (
    <section className={css.card} aria-label="Safety checks">
      <div className={css.head}><h3>Safety checks</h3>{record && <span className={`${record.allConfirmed ? chip : chipAmber} ${css.push}`}>{record.allConfirmed ? 'All confirmed' : 'Not all confirmed'}</span>}</div>
      <fieldset className="mt-1" disabled={locked}>
        <legend className="sr-only">Confirm each one yourself</legend>
        {checks.map((c, i) => <label key={c.label} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-[14px]"><input type="checkbox" className="h-[18px] w-[18px]" checked={c.confirmed} onChange={(e) => setChecks((l) => l.map((x, k) => (k === i ? { ...x, confirmed: e.target.checked } : x)))} />{c.label}</label>)}
      </fieldset>
      {!locked && checks.length < 12 && <form className="mt-1 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (add && !checks.some((c) => c.label === add)) setChecks((l) => [...l, { label: add, confirmed: false }]); setOwn(''); }}><input aria-label="Add your own check" className={`${css.field} flex-1`} value={own} onChange={(e) => setOwn(e.target.value)} placeholder="Add your own" maxLength={120} /><button className={css.button} disabled={!add}>Add</button></form>}
      {!locked && <button className={`${css.button} mt-2 w-full`} disabled={busy || saved} onClick={() => onRecord(checks)}>{saved ? <><Check />Recorded</> : 'Record these checks'}</button>}
      {record && <p className={`${css.small} mt-2`}>Recorded by {record.confirmedBy}, {when(record.at)}</p>}
    </section>
  );
}

/* ── Embedded calculators (chem + bio, computed here) ────────────────── */

type CalcTab = 'ph' | 'dilute' | 'sequence';

const CALC: Record<CalcTab, string> = { ph: 'Solution pH', dilute: 'Dilution', sequence: 'Sequence' };
export const Calculators = (p: { act: Act; busy: boolean }) => <div className={css.trio}>{(Object.keys(CALC) as CalcTab[]).map((tab) => <Calculator key={tab} tab={tab} {...p} />)}<FormulaCalcs {...p} /></div>;

function Calculator({ tab, act, busy: saving }: { tab: CalcTab; act: Act; busy: boolean }) {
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
      if (!r.data?.ok) { setError(plainError(r.data)); return; }
      setResult(r.data.result);
    } catch { setError('Concord could not be reached. Try again.'); }
    finally { setBusy(false); }
  };
  const num = (v: string) => v.trim() === '' ? undefined : Number(v);

  return (
    <section className={card} aria-label={CALC[tab]}>
      <h2>{CALC[tab]}</h2>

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
            <input aria-label="Concentration in mol per litre" className={`${input} ${css.num} mt-1 w-full`} inputMode="decimal"
              value={conc} onChange={e => setConc(e.target.value)} placeholder="e.g. 0.01" /></label>
          {solType === 'weak-acid' && (
            <label className="block text-sm font-medium">pKa
              <input aria-label="pKa" className={`${input} ${css.num} mt-1 w-full`} inputMode="decimal"
                value={pKa} onChange={e => setPKa(e.target.value)} placeholder="e.g. 4.76" /></label>
          )}
          {solType === 'weak-base' && (
            <label className="block text-sm font-medium">pKb
              <input aria-label="pKb" className={`${input} ${css.num} mt-1 w-full`} inputMode="decimal"
                value={pKb} onChange={e => setPKb(e.target.value)} placeholder="e.g. 4.75" /></label>
          )}
          <button className={`${primary} w-full`} disabled={busy}>
            {busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null} Compute pH
          </button>
          <p className="text-xs text-[color:var(--muted)]">A strong acid or base is taken as fully split. Weak ones use the pKa or pKb you give.</p>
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
              <input aria-label="Stock concentration in mol per litre" className={`${input} ${css.num} mt-1 w-full`} inputMode="decimal"
                value={dConc} onChange={e => setDConc(e.target.value)} placeholder="e.g. 1" /></label>
            <label className="block text-sm font-medium">Stock volume (L)
              <input aria-label="Stock volume in litres" className={`${input} ${css.num} mt-1 w-full`} inputMode="decimal"
                value={dVol} onChange={e => setDVol(e.target.value)} placeholder="e.g. 0.05" /></label>
            <label className="block text-sm font-medium">Target conc. (mol/L)
              <input aria-label="Target concentration in mol per litre" className={`${input} ${css.num} mt-1 w-full`} inputMode="decimal"
                value={dTargetConc} onChange={e => setDTargetConc(e.target.value)} placeholder="or target volume →" /></label>
            <label className="block text-sm font-medium">Target volume (L)
              <input aria-label="Target volume in litres" className={`${input} ${css.num} mt-1 w-full`} inputMode="decimal"
                value={dTargetVol} onChange={e => setDTargetVol(e.target.value)} placeholder="e.g. 0.5" /></label>
          </div>
          <button className={`${primary} w-full`} disabled={busy}>
            {busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null} Compute dilution
          </button>
          <p className="text-xs text-[color:var(--muted)]">C₁V₁ = C₂V₂. Give a target concentration or a target volume, not both.</p>
        </form>
      )}

      {tab === 'sequence' && (
        <form className="mt-3 space-y-2" onSubmit={e => { e.preventDefault();
          run('bio', 'sequence-analyze', { sequence: seq.trim(), kind }); }}>
          <label className="block text-sm font-medium">
            <span className="flex items-center gap-1.5">Sequence</span>
            <textarea aria-label="Sequence to analyze" className={`${input} ${css.num} mt-1 w-full py-2 text-xs`} rows={4}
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

      {error && <p role="alert" className={`${css.note} ${css.bad} mt-3`}>{error}</p>}
      {result && tab === 'ph' && (
        <div className={`${css.well} mt-3`} aria-label="pH result">
          <p className={`${css.num} text-2xl font-semibold`}>pH {result.pH} <span className="text-sm font-normal text-[color:var(--muted)]">{result.nature}</span></p>
          <p className={`${css.num} mt-1 text-xs text-[color:var(--muted)]`}>
            pOH {result.pOH} · [H⁺] {result.hydrogenIonConc} mol/L · {result.type} at {result.concentration} mol/L
          </p>
          <p className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className={chipStone}>{result.formula}</span></p>
          <div className="mt-3"><KeepAsPage act={act} busy={saving} title={`pH of a ${result.type} solution`} body={`pH ${result.pH} (${result.nature})\n${result.type} at ${result.concentration} mol/L\npOH ${result.pOH}, [H+] ${result.hydrogenIonConc} mol/L\n${result.formula}`} /></div>
        </div>
      )}
      {result && tab === 'dilute' && (
        <div className={`${css.well} mt-3`} aria-label="Dilution result">
          <p className={`${css.num} text-lg font-semibold`}>
            {result.initialConcentration} mol/L × {result.initialVolume} L → {result.finalConcentration} mol/L × {result.finalVolume} L
          </p>
          <p className={`${css.num} mt-1 text-xs text-[color:var(--muted)]`}>
            solvent to add {result.solventToAdd} L · dilution factor {result.dilutionFactor}×
          </p>
          <p className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className={chipStone}>{result.formula}</span></p>
          <div className="mt-3"><KeepAsPage act={act} busy={saving} title="Dilution" body={`${result.initialConcentration} mol/L x ${result.initialVolume} L to ${result.finalConcentration} mol/L x ${result.finalVolume} L\nSolvent to add ${result.solventToAdd} L, dilution factor ${result.dilutionFactor}`} /></div>
        </div>
      )}
      {result && tab === 'sequence' && (
        <div className={`${css.well} mt-3`} aria-label="Sequence result">
          <p className={`${css.num} text-lg font-semibold`}>
            {result.length} {result.kind === 'protein' ? 'aa' : 'nt'}
            {result.gcPercent != null && <> · GC {result.gcPercent}%</>}
            {result.tm != null && <> · Tm {result.tm} °C</>}
            {result.molecularWeight != null && <> · MW {result.molecularWeight} Da</>}
          </p>
          {result.tmModel && <p className="mt-1 text-xs text-[color:var(--muted)]">Tm model: {result.tmModel}</p>}
          {Array.isArray(result.orfs) && <p className="mt-1 text-xs text-[color:var(--muted)]">{result.orfs.length} ORF(s) found in the entered sequence.</p>}
          <p className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className={chipStone}>from the sequence you entered</span></p>
          <div className="mt-3"><KeepAsPage act={act} busy={saving} title={`Sequence, ${result.length} ${result.kind === 'protein' ? 'aa' : 'nt'}`} body={`${seq.trim()}\n\nLength ${result.length}${result.gcPercent != null ? `, GC ${result.gcPercent}%` : ''}${result.tm != null ? `, Tm ${result.tm} °C` : ''}${result.molecularWeight != null ? `, MW ${result.molecularWeight} Da` : ''}`} /></div>
        </div>
      )}
    </section>
  );
}

/* ── From bottle to page ─────────────────────────────────────────────── */

/** Each run between the stock it used and the page it became. Only recorded links are drawn. */
export function Trace({ runs, entries, onRun, onPage }: { runs: Run[]; entries: Entry[]; onRun: (id: string) => void; onPage: (id: string) => void }) {
  const rows = runs.filter((r) => r.kind === 'protocol');
  if (!rows.length) return <p className={css.muted}>Take stock during a run, then write the run up. Each result can then be traced back to its bottle here.</p>;
  return (
    <ul className={css.lines}>{rows.map((r) => {
      const page = entries.find((e) => e.id === r.pageId);
      return (
        <li key={r.id} className={css.trace}>
          <div className={css.well}>{r.used?.length ? r.used.map((u, i) => <p key={i} className="text-[14px]"><span className={css.num}>{u.amount} {u.unit}</span> {u.name}{u.lot && <span className={css.small}> lot {u.lot}</span>}</p>) : <p className={css.muted}>No stock recorded</p>}</div>
          <i data-none={!r.used?.length || undefined} />
          <button className={`${css.well} ${css.row}`} onClick={() => onRun(r.id)}>{r.protocolName || r.name}<small>{r.status === 'completed' ? `Finished ${when(r.completedAt)}` : `At step ${r.currentStep} of ${r.steps.length}`}</small></button>
          <i data-none={!r.pageId || undefined} />
          {page ? <button className={`${css.well} ${css.row}`} onClick={() => onPage(page.id)}>{page.title}<small>{page.status}</small></button> : <div className={css.well}><p className={css.muted}>{r.pageId ? 'Written up on another bench' : 'Not written up'}</p></div>}
        </li>
      );
    })}</ul>
  );
}
