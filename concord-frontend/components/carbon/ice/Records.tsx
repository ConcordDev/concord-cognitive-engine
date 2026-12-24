'use client';
/** Every record in one table, with import from a spreadsheet and export back to one. */
import { useMemo, useRef, useState } from 'react';
import { IMPORT_COLUMNS, SCOPES, ask, counted, csv, day, download, num, sheetToRows, sum, today, tonnes, yearOf } from './data';
import { EntryTools, Working, mark, review } from './Entry';
import type { useIce } from './useIce';
import s from './ice.module.css';

const PAGE = 60;
export function Records({ ice, year, onShow }: { ice: ReturnType<typeof useIce>; year: string; onShow: (id: string) => void }) {
  const [q, setQ] = useState(''), [scope, setScope] = useState(0), [all, setAll] = useState(false), [open, setOpen] = useState<string | null>(null), [shown, setShown] = useState(PAGE);
  const rows = useMemo(() => {
    const need = q.trim().toLowerCase();
    return ice.activities.filter((a) => (all || yearOf(a) === year) && (!scope || a.scope === scope) && (!need || `${a.label ?? ''} ${a.factorKey} ${a.facility ?? ''} ${a.evidenceSource ?? ''} ${a.importBatch ?? ''} ${a.date}`.toLowerCase().includes(need)))
      .sort((a, b) => b.date.localeCompare(a.date) || String(b.loggedAt).localeCompare(String(a.loggedAt)));
  }, [ice.activities, q, scope, all, year]);
  const live = rows.filter(counted);
  const save = () => download(`carbon-records-${all ? 'all' : year}.csv`, csv([
    ['factor', 'amount', 'unit', 'date', 'name', 'site', 'evidence', 'scope', 'kg CO2e per unit', 'tonnes CO2e', 'factor source', 'factor edition', 'status', 'review'],
    ...rows.map((a) => [a.factorKey, a.amount, a.unit, a.date, a.label, a.facility, a.evidenceSource, a.scope, a.factor?.co2ePerUnit, a.co2eTonnes, a.factor?.source ?? a.source, a.factor?.edition, a.status ?? 'active', review(a)]),
  ]), 'text/csv');

  return (
    <div className={s.split}>
      <div className={s.main}>
        <div className={s.bar}>
          <input type="search" aria-label="Search records" placeholder="Name, site, source or import" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} />
          <select aria-label="Scope" value={scope} onChange={(e) => setScope(Number(e.target.value))}><option value={0}>All scopes</option>{SCOPES.map((x) => <option key={x.n} value={x.n}>{x.name}</option>)}</select>
          <label className={s.check}><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Every year</label>
          <span className={s.push}><b>{tonnes(sum(live, (a) => a.co2eTonnes))}</b> in {live.length} {live.length === 1 ? 'record' : 'records'}</span>
          <button type="button" className={s.quiet} disabled={!rows.length} onClick={save}>Save as CSV</button>
        </div>
        {rows.length === 0 ? <p className={s.none}>{ice.activities.length ? 'Nothing matches. Clear the search, or tick “Every year”.' : 'No records yet. Import a spreadsheet here, or add the first one from Inventory.'}</p> : (
          <div className={s.scroll}>
            <table className={`${s.table} ${s.records}`}>
              <thead><tr><th>Date</th><th>Record</th><th>Amount</th><th>Scope</th><th>t CO₂e</th><th>Review</th></tr></thead>
              <tbody>{rows.slice(0, shown).map((a) => (
                <RecordRow key={a.id} open={open === a.id} toggle={() => setOpen(open === a.id ? null : a.id)} a={a} ice={ice} onShow={onShow} />
              ))}</tbody>
            </table>
            {rows.length > shown && <button type="button" className={s.quiet} onClick={() => setShown(shown + PAGE)}>Show more ({rows.length - shown} left)</button>}
          </div>
        )}
      </div>
      <aside className={s.side}><Import ice={ice} /></aside>
    </div>
  );
}

function RecordRow({ a, open, toggle, ice, onShow }: { a: ReturnType<typeof useIce>['activities'][number]; open: boolean; toggle: () => void; ice: ReturnType<typeof useIce>; onShow: (id: string) => void }) {
  return (
    <>
      <tr data-off={!counted(a) || undefined} data-open={open || undefined}>
        <td className={s.nowrap}>{day(a.date)}</td>
        <th scope="row"><button type="button" aria-expanded={open} onClick={toggle}>{a.label || a.factorKey}</button><span className={s.hint}>{[a.facility, a.evidenceSource, mark(a)].filter(Boolean).join(', ')}</span></th>
        <td className={s.mono}>{num(a.amount)} {a.unit}</td><td><span className={s.scopeTag}><i data-scope={a.scope} aria-hidden />{a.scope}</span></td><td className={s.mono}><b>{tonnes(a.co2eTonnes).replace(/ t$/, '')}</b></td><td className={s.hint}>{review(a)}</td>
      </tr>
      {open && <tr className={s.detail}><td colSpan={6}><Working a={a} /><EntryTools key={a.id} a={a} act={ice.act} /><button type="button" className={s.link} onClick={() => onShow(a.id)}>Show it in the core</button></td></tr>}
    </>
  );
}

function Import({ ice }: { ice: ReturnType<typeof useIce> }) {
  const file = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(''), [name, setName] = useState(''), [busy, setBusy] = useState(false), [again, setAgain] = useState(false);
  const [result, setResult] = useState<{ n: number; t: number; errors: { row: number; error: string; duplicate?: boolean }[] } | null>(null);
  let rows: Record<string, unknown>[] = [], trouble = '';
  if (text.trim()) try { rows = sheetToRows(text, ice.factors); if (!rows.length) trouble = 'There are column names but no rows under them.'; } catch (e) { trouble = (e as Error).message; }
  const send = async () => {
    setBusy(true); setResult(null);
    await ice.act(async () => {
      const r = { n: 0, t: 0, errors: [] as { row: number; error: string; duplicate?: boolean }[] };
      for (let i = 0; i < rows.length; i += 1000) {
        const part = await ask<{ importedCount: number; totalTonnesImported: number; errors: typeof r.errors }>('activities-import', { rows: rows.slice(i, i + 1000), batchLabel: name || `Pasted ${today()}`, allowDuplicates: again });
        r.n += part.importedCount; r.t += part.totalTonnesImported; r.errors.push(...part.errors.map((e) => ({ ...e, row: e.row + i })));
        setResult({ ...r });
      }
      if (r.n) { setText(''); setName(''); }
      return r.n ? `${r.n} ${r.n === 1 ? 'record' : 'records'} imported, ${tonnes(r.t)}.` : 'Nothing was imported. The reasons are beside the file.';
    });
    setBusy(false);
  };
  return (
    <section aria-label="Import a spreadsheet">
      <h2>Import a spreadsheet</h2>
      <p className={s.hint}>One row per bill or trip, saved as CSV. Use a factor’s name or its key.</p>
      <div className={s.row}>
        <button type="button" className={s.go} onClick={() => file.current?.click()}>Choose a file</button>
        <button type="button" className={s.quiet} onClick={() => download('carbon-template.csv', csv([IMPORT_COLUMNS, ['electricity_kwh_us_avg', 4200, '', '2026-01-01', '2026-01-31', 'Office electricity', 'Main office', 'Invoice', 'INV-1001'], ['diesel_gallon', 120, '2026-02-15', '', '', 'Delivery van', '', 'Receipt', '']]), 'text/csv')}>Get the template</button>
        <input ref={file} type="file" hidden accept=".csv,.tsv,.txt,text/csv" aria-label="Spreadsheet file" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setResult(null); setName(f.name); setText(await f.text()); }} />
      </div>
      <label>Or paste the rows<textarea rows={6} spellCheck={false} className={s.mono} value={text} onChange={(e) => { setText(e.target.value); setName(''); }} placeholder={'factor,amount,date,name\ndiesel_gallon,120,2026-02-15,Delivery van'} /></label>
      {trouble && <p className={s.bad}>{trouble}</p>}
      {rows.length > 0 && <>
        <p>{name ? <b>{name}: </b> : null}{rows.length} {rows.length === 1 ? 'row' : 'rows'} ready.</p>
        <label className={s.check}><input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} />Import rows I already have too</label>
        <button type="button" className={s.go} disabled={busy} onClick={() => void send()}>{busy ? 'Importing…' : `Import ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`}</button>
      </>}
      {result && result.errors.length > 0 && <div className={s.inset} role="status"><b>{result.errors.length} not imported</b><ul>{result.errors.slice(0, 30).map((e) => <li key={e.row}>Row {e.row + 1}: {e.error}</li>)}</ul>{result.errors.length > 30 && <p className={s.hint}>and {result.errors.length - 30} more</p>}</div>}
    </section>
  );
}
