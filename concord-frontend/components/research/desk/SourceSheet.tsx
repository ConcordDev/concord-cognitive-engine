'use client';

/** One source on its sheet: what it is, where it stands, and the way into the paper. */

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, ExternalLink } from 'lucide-react';
import { LensField, LensForm } from '@/components/lens-kit';
import { call, dropSource, keys, putSource, STATUS_LABEL, useCollections, type ReadStatus, type Source } from './data';

const safe = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null);

function Edit({ source, onDone }: { source: Source; onDone: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ title: source.title, authors: source.authors || '', year: String(source.year || ''), journal: source.journal || '', volume: source.volume || '', issue: source.issue || '', pages: source.pages || '', doi: source.doi || '', url: source.url || '', abstract: source.abstract || '', tags: source.tags.join(', ') });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }));
  const save = async () => {
    if (!f.title.trim()) { setError('A source needs a title.'); return; }
    setBusy(true); setError(null);
    const { authors, ...rest } = f;
    const r = await call<{ reference: Source }>('reference-update', { id: source.id, ...rest, year: f.year.trim() || null, tags: f.tags.split(','), ...(authors !== (source.authors || '') ? { authors } : {}) });
    setBusy(false);
    if (!r.ok || !r.result) { setError(r.error || 'Those changes weren’t saved.'); return; }
    putSource(qc, r.result.reference); onDone();
  };
  return (
    <LensForm onSubmit={() => void save()} error={error}>
      <LensField label="Title" value={f.title} onChange={set('title')} />
      <LensField label="Authors, separated by semicolons" value={f.authors} onChange={set('authors')} />
      <div className="rs-pair"><LensField label="Year" value={f.year} onChange={set('year')} /><LensField label="Journal or publisher" value={f.journal} onChange={set('journal')} /></div>
      <div className="rs-pair"><LensField label="Volume" value={f.volume} onChange={set('volume')} /><LensField label="Issue" value={f.issue} onChange={set('issue')} /><LensField label="Pages" value={f.pages} onChange={set('pages')} /></div>
      <div className="rs-pair"><LensField label="DOI" value={f.doi} onChange={set('doi')} /><LensField label="Link" value={f.url} onChange={set('url')} /></div>
      <LensField label="Tags, separated by commas" value={f.tags} onChange={set('tags')} />
      <label className="rs-area">Abstract<textarea rows={7} maxLength={4000} value={f.abstract} onChange={(e) => set('abstract')(e.target.value)} /></label>
      <div className="rs-row"><button type="submit" className="rs-btn rs-main" disabled={busy}>{busy ? 'Saving' : 'Save changes'}</button><button type="button" className="rs-quiet" onClick={onDone}>Cancel</button></div>
    </LensForm>
  );
}

export function SourceSheet({ source, onRead, onGone, onMargin }: { source: Source; onRead: () => void; onGone: () => void; onMargin?: () => void }) {
  const qc = useQueryClient();
  const collections = useCollections();
  const [editing, setEditing] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const status = async (next: ReadStatus) => {
    const was = source; setError(null); putSource(qc, { ...source, status: next });
    const r = await call('reference-set-status', { id: source.id, status: next });
    if (!r.ok) { putSource(qc, was); setError(r.error || 'That didn’t save.'); }
  };
  const remove = async () => {
    if (!sure) { setSure(true); return; }
    const r = await call('reference-delete', { id: source.id });
    if (!r.ok) { setError(r.error || 'It wasn’t deleted.'); return; }
    onGone(); dropSource(qc, source.id);
    await Promise.all([keys.collections, keys.highlights].map((queryKey) => qc.invalidateQueries({ queryKey })));
  };
  const member = async (collectionId: string, inIt: boolean) => {
    const r = await call('collection-add-reference', { collectionId, referenceId: source.id, remove: inIt });
    if (!r.ok) setError(r.error || 'That didn’t save.');
    await qc.invalidateQueries({ queryKey: keys.collections });
  };

  if (editing) return <article className="rs-sheet"><h2>Edit this source</h2><Edit source={source} onDone={() => setEditing(false)} /></article>;
  const link = safe(source.doi ? `https://doi.org/${source.doi}` : source.url);
  const where = [source.journal, source.volume && `vol. ${source.volume}`, source.issue && `no. ${source.issue}`, source.pages && `pp. ${source.pages}`].filter(Boolean).join(', ');
  return (
    <article className="rs-sheet">
      <h2>{source.title}</h2>
      <p className="rs-authors">{source.authors || 'Unknown author'}</p>
      <p className="rs-meta">{[source.year, where].filter(Boolean).join(' · ')}</p>
      {source.retracted ? <p className="rs-bad rs-strong">OpenAlex lists this paper as retracted. Read the notice before you rely on it.</p> : null}
      {link ? <p className="rs-id"><a href={link} target="_blank" rel="noopener noreferrer">{source.doi || source.arxivId || link.replace(/^https?:\/\//, '')} <ExternalLink aria-hidden="true" /></a></p> : null}
      <div className="rs-row rs-actions">
        <button type="button" className="rs-btn rs-main" onClick={onRead}><BookOpen aria-hidden="true" /> Read the paper</button>
        <select aria-label="Reading status" value={source.status} onChange={(e) => void status(e.target.value as ReadStatus)}>{(Object.keys(STATUS_LABEL) as ReadStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
        {onMargin ? <button type="button" className="rs-btn rs-narrow" onClick={onMargin}>Notes and citation</button> : null}
        <button type="button" className="rs-quiet" onClick={() => setEditing(true)}>Edit</button>
        <button type="button" className="rs-quiet" onClick={() => void remove()} onBlur={() => setSure(false)}>{sure ? 'Delete it and its highlights' : 'Delete'}</button>
      </div>
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      {source.abstract ? <><h3>Abstract</h3><p className="rs-prose">{source.abstract}</p></> : <p className="rs-meta">No abstract came with this source. Use Edit to paste one in.</p>}
      {source.tags.length ? <ul className="rs-tags" aria-label="Tags">{source.tags.map((t) => <li key={t}>{t}</li>)}</ul> : null}
      {collections.data?.length ? (
        <fieldset className="rs-in"><legend>In collections</legend>{collections.data.map((c) => { const on = c.referenceIds.includes(source.id); return <label key={c.id} className="rs-tickbox"><input type="checkbox" checked={on} onChange={() => void member(c.id, on)} /> {c.name}</label>; })}</fieldset>
      ) : null}
    </article>
  );
}
