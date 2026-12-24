'use client';
/** An instrument's own CSV: kept as it came, summarised column by column, and drawn. */
import { useState } from 'react';
import css from './bench.module.css';
import { ScatterChart } from './bench-shared';
import { when, type BenchState } from './useBench';

export function InstrumentData({ bench }: { bench: BenchState }) {
  const { act, busy } = bench;
  const files = bench.runs.filter((r) => r.kind !== 'protocol');
  const [form, setForm] = useState({ name: '', instrument: '', csv: '' });
  const [picked, setPicked] = useState(''), [xCol, setX] = useState(''), [yCol, setY] = useState('');
  const file = files.find((r) => r.id === picked) || files[0];
  const cols = file?.numericColumns || [];
  const y = cols.includes(yCol) ? yCol : cols[cols.length > 1 ? 1 : 0], x = cols.includes(xCol) ? xCol : cols.length > 1 ? cols[0] : '';
  const points = y ? (file?.records || []).map((r, i) => ({ x: x ? Number(r[x]) : i + 1, y: Number(r[y]) })) : [];
  return (
    <div className={css.half}>
      <section className={css.card} aria-label="Import an instrument file">
        <h2>Instrument file</h2>
        <form className="mt-3 grid gap-2.5" onSubmit={async (e) => { e.preventDefault(); const r = await act('run-import', form, 'Imported.'); if (r?.run) { setPicked(r.run.id); setForm({ name: '', instrument: '', csv: '' }); } }}>
          <label className={css.label}>CSV file<input className={css.field} style={{ paddingTop: 9 }} type="file" accept=".csv,text/csv,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const csv = await f.text(); setForm((p) => ({ ...p, csv, name: p.name || f.name.replace(/\.csv$/i, '') })); }} /></label>
          <label className={css.label}>Or paste it, column names first<textarea className={`${css.field} ${css.num}`} rows={5} required value={form.csv} onChange={(e) => setForm({ ...form, csv: e.target.value })} placeholder={'time_s,temperature_C\n0,21.4\n10,23.1'} /></label>
          <label className={css.label}>Name<input className={css.field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className={css.label}>Instrument<input className={css.field} value={form.instrument} onChange={(e) => setForm({ ...form, instrument: e.target.value })} /></label>
          <button className={css.act} disabled={busy || !form.csv.trim()}>Import</button>
        </form>
        {files.length > 1 && <ul className={`${css.list} mt-4`}>{files.slice(0, 20).map((r) => <li key={r.id}><button className={css.row} aria-pressed={file?.id === r.id} onClick={() => setPicked(r.id)}>{r.name}<small>{r.recordCount} rows, {when(r.importedAt)}</small></button></li>)}</ul>}
      </section>
      {!file ? <section className={css.card} aria-label="Preview"><h2>What you get</h2><p className={`${css.muted} mt-1`}>Any CSV with column names on the first line works. The file is kept exactly as it came.</p><ScatterChart points={[]} xLabel="your first number column" yLabel="any other" /><dl className={`${css.guide} mt-3`}><dt>Summary</dt><dd>Rows, mean, lowest and highest for every number column</dd><dt>Graph</dt><dd>Any column against any other</dd><dt>Not read directly</dt><dd>Sealed instrument formats. Export a CSV from the instrument&apos;s own software first.</dd></dl></section> : (
        <section className={css.card} aria-label={file.name}>
          <h2>{file.name}</h2>
          <p className={css.muted}>{[file.instrument !== 'Unknown' && file.instrument, `${file.recordCount} rows`, when(file.importedAt)].filter(Boolean).join(', ')}</p>
          {cols.length > 1 && <div className={`${css.form} mt-3`}><label className={css.label}>Across<select className={css.field} value={x} onChange={(e) => setX(e.target.value)}>{cols.map((c) => <option key={c}>{c}</option>)}</select></label><label className={css.label}>Up<select className={css.field} value={y} onChange={(e) => setY(e.target.value)}>{cols.map((c) => <option key={c}>{c}</option>)}</select></label></div>}
          {points.length > 1 ? <ScatterChart points={points} xLabel={x || 'row'} yLabel={y} /> : <p className={`${css.muted} mt-2`}>No column is all numbers, so there is nothing to draw.</p>}
          <div className="mt-3 overflow-x-auto"><table className="w-full text-[14px]"><thead><tr className={css.small}>{['Column', 'Rows', 'Mean', 'Lowest', 'Highest'].map((h) => <th key={h} className="py-1 pr-3 text-left">{h}</th>)}</tr></thead><tbody>{Object.entries(file.summary || {}).map(([c, v]) => <tr key={c} style={{ borderTop: '1px solid var(--rule)' }}><td className="py-1.5 pr-3 font-semibold">{c}</td>{[v.n, v.mean, v.min, v.max].map((n, i) => <td key={i} className={`${css.num} pr-3`}>{n}</td>)}</tr>)}</tbody></table></div>
        </section>
      )}
    </div>
  );
}
