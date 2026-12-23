'use client';

/** Several sources side by side: one row each, one column for each thing you want to compare. */

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { shortAuthors, call, when, type Source } from './data';

interface Row { paperIndex: number; referenceId?: string | null; title: string; year: number | null; hasAbstract?: boolean; cells: Record<string, string> }
interface Review { id: string; title: string; dimensions: string[]; paperCount: number; matrix: Row[]; summary: string | null; mode: string; createdAt: string }
type Saved = Omit<Review, 'matrix' | 'summary'>;

const START = ['method', 'finding', 'sample', 'limitation'];
const MOST = 30;
const REVIEWS = ['research', 'reviews'] as const;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function CompareSources({ references, onOpen }: { references: Source[]; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<string[]>([]);
  const [columns, setColumns] = useState(START);
  const [typed, setTyped] = useState('');
  const [title, setTitle] = useState('');
  const [table, setTable] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const saved = useQuery({ queryKey: REVIEWS, queryFn: async () => { const r = await call<{ reviews: Saved[] }>('literature-reviews-list'); if (!r.ok) throw new Error(r.error); return r.result?.reviews || []; } });

  const flip = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const addColumn = () => { const c = typed.trim().toLowerCase(); if (c && !columns.includes(c) && columns.length < 8) setColumns([...columns, c]); setTyped(''); };
  const build = async () => {
    setBusy(true); setError(null);
    const r = await call<{ review: Review }>('literature-review', { referenceIds: picked, dimensions: columns, title: title.trim() || `${references.find((r) => r.id === picked[0])?.title} and ${picked.length - 1} more`, save: true });
    setBusy(false);
    if (!r.ok || !r.result) { setError(r.error || 'The table wasn\u2019t made.'); return; }
    setTable(r.result.review);
    await qc.cancelQueries({ queryKey: REVIEWS }); // a first load still on its way would leave the new one out
    await qc.invalidateQueries({ queryKey: REVIEWS });
  };
  const open = async (id: string) => { setError(null); const r = await call<{ review: Review }>('literature-review-get', { id }); if (r.ok && r.result) setTable(r.result.review); else setError(r.error || 'That table couldn\u2019t be opened.'); };
  const remove = async (id: string) => {
    if (sure !== id) { setSure(id); return; }
    const r = await call('literature-review-delete', { id });
    if (!r.ok) { setError(r.error || 'It wasn\u2019t deleted.'); return; }
    if (table?.id === id) setTable(null);
    await qc.invalidateQueries({ queryKey: REVIEWS });
  };

  return (
    <section className="rs-analyze" aria-labelledby="rs-compare">
      <h2 id="rs-compare">Compare sources</h2>
      <p className="rs-meta">Puts what each abstract says side by side.</p>
      {references.length < 2 ? <p>Add at least two sources to your library first.</p> : (
        <>
          <ul className="rs-list rs-pickers" aria-label="Sources to compare">
            {references.map((r) => (
              <li key={r.id}><label><input type="checkbox" checked={picked.includes(r.id)} onChange={() => flip(r.id)} />
                <span><span className="rs-shelf-title">{r.title}</span><span className="rs-meta">{[shortAuthors(r.authors), r.year].filter(Boolean).join(', ')}{r.abstract ? '' : ' (no abstract to read)'}</span></span></label></li>
            ))}
          </ul>
          <div className="rs-row rs-columns">
            <span className="rs-strong">Columns</span>
            {columns.map((c) => <span key={c} className="rs-chip">{cap(c)}<button type="button" aria-label={`Remove the ${c} column`} disabled={columns.length === 1} onClick={() => setColumns(columns.filter((x) => x !== c))}><X aria-hidden="true" /></button></span>)}
            {columns.length < 8 ? <form className="rs-row" onSubmit={(e) => { e.preventDefault(); addColumn(); }}><input aria-label="Another column" placeholder="Another column" maxLength={60} value={typed} onChange={(e) => setTyped(e.target.value)} /><button type="submit" className="rs-btn" disabled={!typed.trim()}>Add</button></form> : null}
          </div>
          <form className="rs-row" onSubmit={(e) => { e.preventDefault(); void build(); }}>
            <input aria-label="Name for the table (optional)" placeholder="Name for the table (optional)" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
            <button type="submit" className="rs-btn rs-main" disabled={busy || picked.length < 2 || picked.length > MOST}>{busy ? 'Comparing' : 'Compare'}</button>
          </form>
          {picked.length < 2 ? <p className="rs-meta">Pick two or more.</p> : picked.length > MOST ? <p role="status">Pick {MOST} or fewer.</p> : null}
        </>
      )}
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      {table ? (
        <div className="rs-result">
          <h3>{table.title}</h3>
          <p className="rs-meta">{table.mode === 'llm' ? 'Written by an AI from the abstracts. Check it against the paper before you cite it.' : 'Each box is a sentence from that paper\u2019s abstract.'}</p>
          {table.mode === 'llm' && table.summary ? <p>{table.summary}</p> : null}
          <div className="rs-table" tabIndex={0} role="region" aria-label={table.title}>
            <table>
              <thead><tr><th scope="col">Source</th>{table.dimensions.map((d) => <th key={d} scope="col">{cap(d)}</th>)}</tr></thead>
              <tbody>
                {table.matrix.map((row) => {
                  const here = row.referenceId && references.some((r) => r.id === row.referenceId) ? row.referenceId : null;
                  return (
                    <tr key={row.paperIndex}>
                      <th scope="row">{here ? <button type="button" className="rs-link" onClick={() => onOpen(here)}>{row.title}</button> : row.title}{row.year ? ` (${row.year})` : ''}</th>
                      {row.hasAbstract === false ? <td colSpan={table.dimensions.length} className="rs-none">No abstract to read</td>
                        : table.dimensions.map((d) => <td key={d} className={/^not reported/i.test(row.cells[d] || '') ? 'rs-none' : undefined}>{/^not reported/i.test(row.cells[d] || '') ? 'Not in the abstract' : row.cells[d]}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {saved.isError ? <p role="alert" className="rs-bad">Your saved tables didn&rsquo;t load. <button type="button" className="rs-link" onClick={() => void saved.refetch()}>Try again</button></p> : null}
      {saved.data?.length ? (
        <div>
          <h3>Saved tables</h3>
          <ul className="rs-list">{saved.data.map((r) => (
            <li key={r.id} className="rs-row"><button type="button" className="rs-link" onClick={() => void open(r.id)}>{r.title}</button><span className="rs-meta">{r.paperCount} sources, {when(r.createdAt)}</span>
              {table?.id === r.id ? <Check aria-label="Open now" /> : null}
              <button type="button" className="rs-link rs-end" aria-label={`Delete ${r.title}`} onClick={() => void remove(r.id)} onBlur={() => setSure(null)}>{sure === r.id ? 'Delete it for good' : 'Delete'}</button></li>
          ))}</ul>
        </div>
      ) : null}
    </section>
  );
}
