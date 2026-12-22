'use client';

/** The library down the left: filter it, group it, open a source. */

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LensAsync, statusOf } from '@/components/lens-kit';
import { call, keys, shortAuthors, STATUS_LABEL, useCollections, useSources, type ReadStatus, type Source } from './data';
import { groupKeys, NewGroup, useGroups } from './Group';
import { Tick } from './Tick';

export interface Scope { kind: 'all' | 'status' | 'collection' | 'tag'; id: string }
export const ALL: Scope = { kind: 'all', id: '' };

export function inScope(all: Source[], scope: Scope, words: string, members: string[]): Source[] {
  const w = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((r) => {
    if (scope.kind === 'status' && r.status !== scope.id) return false;
    if (scope.kind === 'tag' && !r.tags.includes(scope.id)) return false;
    if (scope.kind === 'collection' && !members.includes(r.id)) return false;
    const hay = `${r.title} ${r.authors || ''} ${r.journal || ''} ${r.year || ''} ${r.doi || ''} ${r.tags.join(' ')}`.toLowerCase();
    return w.every((x) => hay.includes(x));
  });
}

interface Props { openId: string | null; onOpen: (id: string) => void; scope: Scope; onScope: (s: Scope) => void; chosen: Set<string> | null; onChosen: (c: Set<string> | null) => void; onAdd: () => void; onGroup: (id: string) => void }

export function LibraryRail({ openId, onOpen, scope, onScope, chosen, onChosen, onAdd, onGroup }: Props) {
  const qc = useQueryClient();
  const sources = useSources();
  const collections = useCollections();
  const groups = useGroups();
  const [grouping, setGrouping] = useState(false);
  const [words, setWords] = useState('');
  const [naming, setNaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const all = useMemo(() => sources.data || [], [sources.data]);
  const tags = useMemo(() => { const n = new Map<string, number>(); for (const r of all) for (const t of r.tags) n.set(t, (n.get(t) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); }, [all]);
  const members = collections.data?.find((c) => c.id === scope.id)?.referenceIds || [];
  const shown = inScope(all, scope, words, members);

  const make = async () => {
    const name = (naming || '').trim(); if (!name) { setNaming(null); return; }
    const r = await call<{ collection: { id: string } }>('collection-create', { name });
    if (!r.ok || !r.result) { setError(r.error || 'The collection wasn’t made.'); return; }
    if (chosen?.size) for (const referenceId of chosen) await call('collection-add-reference', { collectionId: r.result.collection.id, referenceId });
    setNaming(null); setError(null); onChosen(null);
    await qc.invalidateQueries({ queryKey: keys.collections });
    onScope({ kind: 'collection', id: r.result.collection.id });
  };
  const removeCollection = async () => {
    if (!sure) { setSure(true); return; }
    setSure(false);
    const r = await call('collection-delete', { id: scope.id });
    if (!r.ok) { setError(r.error || 'It wasn’t deleted.'); return; }
    onScope(ALL); await qc.invalidateQueries({ queryKey: keys.collections });
  };
  const file = async (collectionId: string) => {
    for (const referenceId of chosen || []) { const r = await call('collection-add-reference', { collectionId, referenceId }); if (!r.ok) { setError(r.error || 'Not everything was added.'); break; } }
    await qc.invalidateQueries({ queryKey: keys.collections }); onChosen(null);
  };
  const give = async (groupId: string) => {
    const r = await call('group-add', { groupId, ids: [...(chosen || [])] }); if (!r.ok) { setError(r.error || 'They weren’t added to the group.'); return; }
    await Promise.all([groupKeys.list, groupKeys.one(groupId)].map((queryKey) => qc.invalidateQueries({ queryKey }))); onChosen(null); onGroup(groupId);
  };
  const toggle = (id: string) => { const next = new Set(chosen); if (next.has(id)) next.delete(id); else next.add(id); onChosen(next); };

  return (
    <aside className="rs-rail" aria-label="Your library">
      <div className="rs-rail-head">
        <select aria-label="Show" value={`${scope.kind}:${scope.id}`} onChange={(e) => { const [kind, ...id] = e.target.value.split(':'); if (kind === 'new') setNaming(''); else if (kind === 'group') onGroup(id.join(':')); else if (kind === 'newgroup') setGrouping(true); else onScope({ kind: kind as Scope['kind'], id: id.join(':') }); }}>
          <option value="all:">All sources ({all.length})</option>
          <optgroup label="Reading">{(Object.keys(STATUS_LABEL) as ReadStatus[]).map((s) => <option key={s} value={`status:${s}`}>{STATUS_LABEL[s]} ({all.filter((r) => r.status === s).length})</option>)}</optgroup>
          <optgroup label="Collections">{(collections.data || []).map((c) => <option key={c.id} value={`collection:${c.id}`}>{c.name} ({c.referenceCount})</option>)}<option value="new:">New collection…</option></optgroup>
          <optgroup label="Groups">{(groups.data || []).map((g) => <option key={g.id} value={`group:${g.id}`}>{g.name} ({g.papers})</option>)}<option value="newgroup:">Start or join a group…</option></optgroup>
          {tags.length ? <optgroup label="Tags">{tags.map(([t, n]) => <option key={t} value={`tag:${t}`}>{t} ({n})</option>)}</optgroup> : null}
        </select>
        <input type="search" aria-label="Filter your library" placeholder="Filter your library" value={words} onChange={(e) => setWords(e.target.value)} />
      </div>
      {all.length ? (
        <div className="rs-rail-foot">
          {chosen ? (
            <>
              <span className="rs-meta" aria-live="polite">{chosen.size} chosen</span>
              <select aria-label="Add the chosen sources to a collection" value="" disabled={!chosen.size} onChange={(e) => { const to = e.target.value; if (to === 'new') setNaming(''); else if (to.startsWith('group:')) void give(to.slice(6)); else void file(to); }}>
                <option value="">Add to…</option>{(collections.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="new">New collection…</option>{(groups.data || []).map((g) => <option key={g.id} value={`group:${g.id}`}>{g.name} (group)</option>)}
              </select>
              <button type="button" className="rs-quiet" onClick={() => onChosen(null)}>Done</button>
            </>
          ) : (
            <>
              <button type="button" className="rs-quiet" onClick={() => onChosen(new Set())}>Choose several</button>
              {scope.kind === 'collection' ? <button type="button" className="rs-quiet" title="The sources stay in your library" onClick={() => void removeCollection()} onBlur={() => setSure(false)}>{sure ? 'Really delete it' : 'Delete collection'}</button> : null}
            </>
          )}
        </div>
      ) : null}
      {naming !== null ? (
        <form className="rs-row rs-naming" onSubmit={(e) => { e.preventDefault(); void make(); }}>
          <input autoFocus aria-label="Collection name" placeholder="Collection name" maxLength={120} value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setNaming(null); }} />
          <button type="submit" className="rs-btn">Make</button>
        </form>
      ) : null}
      {grouping ? <NewGroup onClose={() => setGrouping(false)} onOpen={onGroup} /> : null}
      {error ? <p role="alert" className="rs-bad rs-pad">{error}</p> : null}
      <LensAsync status={statusOf(sources, (d) => !(d as Source[] | undefined)?.length)} error={sources.error} onRetry={() => void sources.refetch()} loadingLabel="Loading your library"
        empty={{ title: 'No sources yet', why: 'Paste a DOI, drop in a PDF, or bring your Zotero library.', action: { label: 'Add a source', onClick: onAdd } }}>
        {shown.length ? (
          <ul className="rs-list rs-shelf">
            {shown.map((r) => (
              <li key={r.id} data-open={r.id === openId || undefined}>
                {chosen ? <input type="checkbox" aria-label={`Choose ${r.title}`} checked={chosen.has(r.id)} onChange={() => toggle(r.id)} /> : <Tick check={r.check} retracted={r.retracted} />}
                <button type="button" aria-current={r.id === openId ? 'true' : undefined} onClick={() => (chosen ? toggle(r.id) : onOpen(r.id))}>
                  <span className="rs-shelf-title">{r.title}</span>
                  <span className="rs-meta">{[shortAuthors(r.authors), r.year].filter(Boolean).join(', ')}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="rs-meta rs-pad">Nothing here matches. {words ? 'Try fewer words.' : 'Pick another group above.'}</p>}
      </LensAsync>
    </aside>
  );
}
