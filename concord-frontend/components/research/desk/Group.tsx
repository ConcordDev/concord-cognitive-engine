'use client';

/** A group's shelf: papers people add for each other. Taking one makes your own copy. */

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LensDialog, LensError, LensLoading, lensPrimary, lensQuiet } from '@/components/lens-kit';
import { call, keys, shortAuthors, when } from './data';

export interface GroupRow { id: string; name: string; mine: boolean; people: number; papers: number }
interface GroupPaper { id: string; title: string; authors: string | null; year: number | null; doi: string | null; url: string | null; by: string; addedAt: string; canRemove: boolean; libraryId: string | null }
export interface GroupView { id: string; name: string; mine: boolean; code: string | null; people: { userId: string; name: string; owner: boolean; me: boolean }[]; papers: GroupPaper[] }
export const groupKeys = { list: ['research', 'groups'] as const, one: (id: string) => ['research', 'group', id] as const };

export const useGroups = () => useQuery({ queryKey: groupKeys.list, queryFn: async () => { const r = await call<{ groups: GroupRow[] }>('groups-list'); if (!r.ok || !r.result) throw new Error(r.error); return r.result.groups; } });

/** Start a group, or join one with the code its owner gave you. */
export function NewGroup({ onClose, onOpen }: { onClose: () => void; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(''); const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const send = async (action: string, input: Record<string, unknown>) => {
    const r = await call<{ group: GroupView }>(action, input); if (!r.ok || !r.result) { setError(r.error || 'That didn’t work. Try again.'); return; }
    qc.setQueryData(groupKeys.one(r.result.group.id), r.result.group); await qc.invalidateQueries({ queryKey: groupKeys.list }); onClose(); onOpen(r.result.group.id);
  };
  return (
    <LensDialog open onClose={onClose} title="Share papers with a group" className="rs-dialog" footer={<button type="button" className={lensQuiet} onClick={onClose}>Cancel</button>}>
      <div className="rs-add">
        <form onSubmit={(e) => { e.preventDefault(); void send('group-create', { name }); }}><label className="rs-area">Start a new group<input maxLength={120} placeholder="Its name" value={name} onChange={(e) => setName(e.target.value)} /></label><button type="submit" className={lensPrimary} disabled={!name.trim()}>Start it</button></form>
        <form onSubmit={(e) => { e.preventDefault(); void send('group-join', { code }); }}><label className="rs-area">Or join one<input maxLength={24} autoCapitalize="characters" autoComplete="off" placeholder="The code its owner gave you" value={code} onChange={(e) => setCode(e.target.value)} /></label><button type="submit" className="rs-btn" disabled={!code.trim()}>Join</button></form>
        {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      </div>
    </LensDialog>
  );
}

export function Group({ id, onOpenSource, onClose }: { id: string; onOpenSource: (id: string) => void; onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null); const [copied, setCopied] = useState(false);
  const group = useQuery({ queryKey: groupKeys.one(id), retry: false, refetchOnMount: 'always', queryFn: async () => { const r = await call<{ group: GroupView }>('group-get', { groupId: id }); if (!r.ok || !r.result) throw new Error(r.error); return r.result.group; } });
  const send = async (action: string, input: Record<string, unknown> = {}) => {
    const r = await call<{ group?: GroupView }>(action, { groupId: id, ...input }); setSure(null);
    if (!r.ok) { setError(r.error || 'That didn’t work. Try again.'); return; }
    setError(null); await qc.invalidateQueries({ queryKey: groupKeys.list });
    if (r.result?.group) qc.setQueryData(groupKeys.one(id), r.result.group); else onClose();
    if (action === 'group-take') await qc.invalidateQueries({ queryKey: keys.sources });
  };
  const twice = (what: string, go: () => void) => { if (sure === what) go(); else setSure(what); };
  if (group.isError) return <div className="rs-pad"><LensError error={group.error} onRetry={() => void group.refetch()} /><button type="button" className="rs-btn" onClick={onClose}>Back to your library</button></div>;
  if (!group.data) return <LensLoading label="Opening the group" />;
  const g = group.data;
  return (
    <article className="rs-sheet rs-group">
      <button type="button" className="rs-quiet rs-back" onClick={onClose}>Back to your library</button>
      <h2>{g.name}</h2>
      {g.code ? <p>Anyone with the code <span className="rs-id rs-strong">{g.code}</span> can join. <button type="button" className="rs-link" onClick={() => { void navigator.clipboard?.writeText(g.code!).then(() => setCopied(true), () => setError('Your browser blocked copying. Select the code instead.')); }}>{copied ? 'Copied' : 'Copy it'}</button></p> : null}
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      <h3>Papers</h3>
      {g.papers.length ? (
        <ul className="rs-list rs-group-papers">{g.papers.map((p) => (
          <li key={p.id}>
            <p className="rs-shelf-title">{p.title}</p>
            <p className="rs-meta">{[shortAuthors(p.authors), p.year, `added by ${p.by} on ${when(p.addedAt)}`].filter(Boolean).join(', ')}</p>
            <div className="rs-row rs-mark-tools">
              {p.libraryId ? <button type="button" className="rs-link" aria-label={`Open ${p.title}`} onClick={() => onOpenSource(p.libraryId!)}>Open in your library</button> : <button type="button" className="rs-link" aria-label={`Add ${p.title} to your library`} onClick={() => void send('group-take', { paperId: p.id })}>Add to your library</button>}
              {p.canRemove ? <button type="button" className="rs-link" aria-label={`Remove ${p.title} from the group`} onClick={() => void send('group-drop', { paperId: p.id })}>Remove from the group</button> : null}
            </div>
          </li>
        ))}</ul>
      ) : <p>Nothing here yet. In your library, press Choose several, then add them to this group.</p>}
      <h3>People</h3>
      <ul className="rs-list">{g.people.map((p) => <li key={p.userId} className="rs-row"><span>{p.name}{p.me ? ' (you)' : ''}</span>{p.owner ? <span className="rs-meta">Owner</span> : g.mine ? <button type="button" className="rs-link" aria-label={`Remove ${p.name} from the group`} onBlur={() => setSure(null)} onClick={() => twice(p.userId, () => void send('group-leave', { userId: p.userId }))}>{sure === p.userId ? 'Really remove them' : 'Remove'}</button> : null}</li>)}</ul>
      <button type="button" className="rs-link rs-start" onBlur={() => setSure(null)} onClick={() => twice('all', () => void send('group-leave'))}>{sure === 'all' ? (g.mine ? 'Delete it for everyone' : 'Really leave it') : g.mine ? 'Delete this group' : 'Leave this group'}</button>
    </article>
  );
}
