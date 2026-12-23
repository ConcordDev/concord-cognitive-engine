'use client';

/** Keeping the library straight: papers filed twice, and papers whose standing changed since you added them. */

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { call, shortAuthors, type Source } from './data';

interface Twin { id: string; title: string; authors: string | null; year: number | null; doi: string | null; journal: string | null; highlights: number; hasPdf: boolean; checked: boolean }
interface Changes { retracted: { id: string; title: string }[]; cited: { id: string; title: string; from: number; to: number }[]; looked: number; missed: number; noDoi: number }
const n = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

function Twins({ group, onDone }: { group: Twin[]; onDone: () => Promise<void> }) {
  const [keep, setKeep] = useState((group.find((t) => t.checked) || group.find((t) => t.hasPdf) || group[0]).id);
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const merge = async () => { setBusy(true); const r = await call('reference-merge', { keep, ids: group.map((t) => t.id) }); if (r.ok) await onDone(); else { setError(r.error || 'They weren’t combined.'); setBusy(false); } };
  return (
    <li>
      <fieldset className="rs-choices"><legend className="sr-only">Which details to keep for {group[0].title}</legend>
        {group.map((t) => <label key={t.id}><input type="radio" name={`rs-twin-${group[0].id}`} checked={keep === t.id} onChange={() => setKeep(t.id)} /><span><span className="rs-shelf-title">{t.title}</span><span className="rs-meta">{[shortAuthors(t.authors), t.year, t.journal, t.checked ? 'checked' : '', t.hasPdf ? 'has a PDF' : '', t.highlights ? n(t.highlights, 'highlight') : ''].filter(Boolean).join(', ')}</span></span></label>)}
      </fieldset>
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      <button type="button" className="rs-btn" disabled={busy} onClick={() => void merge()}>Combine into the one I picked</button>
    </li>
  );
}

export function Upkeep({ references, onOpen }: { references: Source[]; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const twins = useQuery({ queryKey: ['research', 'twins', references.length], enabled: references.length > 1, queryFn: async () => (await call<{ groups: Twin[][] }>('reference-twins')).result?.groups || [] });
  const [changes, setChanges] = useState<Changes | null>(null); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const look = async () => { setBusy(true); setError(null); const r = await call<Changes>('library-changes'); setBusy(false); if (!r.ok || !r.result) { setError(r.error || 'That didn’t work. Try again.'); return; } setChanges(r.result); await qc.invalidateQueries({ queryKey: ['research'] }); };
  return (
    <>
      {twins.data?.length ? (
        <section className="rs-analyze" aria-labelledby="rs-twins">
          <h2 id="rs-twins">{twins.data.length === 1 ? 'One paper is filed twice' : `${twins.data.length} papers are filed twice`}</h2>
          <p className="rs-meta">Pick whose details to keep. Highlights, PDFs, notes and collections from the others move across.</p>
          <ul className="rs-list rs-twins">{twins.data.map((g) => <Twins key={g.map((t) => t.id).join()} group={g} onDone={() => qc.invalidateQueries({ queryKey: ['research'] })} />)}</ul>
        </section>
      ) : null}
      <section className="rs-analyze" aria-labelledby="rs-changes">
        <h2 id="rs-changes">Has anything been retracted?</h2>
        <p className="rs-meta">Asks OpenAlex about every source with a DOI, and which ones have been cited more since you last looked.</p>
        <button type="button" className="rs-btn rs-main rs-start" disabled={busy || !references.length} onClick={() => void look()}>{busy ? 'Asking' : 'Check now'}</button>
        {error ? <p role="alert" className="rs-bad">{error}</p> : null}
        {changes ? (
          <div role="status">
            {changes.retracted.length ? <><h3 className="rs-bad">Retracted</h3><ul className="rs-list">{changes.retracted.map((r) => <li key={r.id}><button type="button" className="rs-link" onClick={() => onOpen(r.id)}>{r.title}</button></li>)}</ul></> : <p>{changes.looked ? `None of the ${n(changes.looked, 'source')} OpenAlex knows is marked as retracted.` : 'OpenAlex doesn’t know any of these sources.'}</p>}
            {changes.cited.length ? <><h3>Cited more since last time</h3><ul className="rs-list">{changes.cited.map((r) => <li key={r.id}><button type="button" className="rs-link" onClick={() => onOpen(r.id)}>{r.title}</button> <span className="rs-meta">{n(r.to - r.from, 'new citation')}, {r.to} in all</span></li>)}</ul></> : null}
            {changes.missed || changes.noDoi ? <p className="rs-meta">{[changes.missed ? `${n(changes.missed, 'source')} couldn’t be checked because OpenAlex stopped answering.` : '', changes.noDoi ? `${n(changes.noDoi, 'source')} ${changes.noDoi === 1 ? 'has' : 'have'} no DOI to look up.` : ''].filter(Boolean).join(' ')}</p> : null}
          </div>
        ) : null}
      </section>
    </>
  );
}
