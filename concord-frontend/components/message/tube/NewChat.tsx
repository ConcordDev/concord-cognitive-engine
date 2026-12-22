'use client';

import { useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { RecipientSearchInput, type UserResult } from '@/components/message/RecipientSearchInput';

type Kind = 'dm' | 'group_dm' | 'channel';

/** Start a conversation: one person, a small group, or a named channel. */
export function NewChat({ onCreated, onOpenDm, onClose }: { onCreated: (channelId: string) => void; onOpenDm: (userId: string) => void; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>('dm');
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [people, setPeople] = useState<UserResult[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Escape does what Cancel does (FIX-message-007).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function pick(u: UserResult) {
    setQuery('');
    if (kind === 'dm') setPeople([u]);
    else if (!people.some((x) => x.id === u.id)) setPeople([...people, u]);
  }

  async function create() {
    setError(null);
    if (kind === 'dm') {
      if (!people[0]) { setError('Pick who to message.'); return; }
      onOpenDm(people[0].id);
      onClose();
      return;
    }
    if (!name.trim()) { setError(kind === 'channel' ? 'Give the channel a name.' : 'Give the group a name.'); return; }
    setBusy(true);
    try {
      const r = await lensRun({ domain: 'message', action: 'channels-create', input: { name, kind, isPrivate: kind === 'channel' ? isPrivate : true, topic, participants: people.map((p) => p.id) } });
      if (r.data?.ok === false) { setError(String(r.data?.error || 'Could not create that.').replace(/_/g, ' ')); return; }
      const id = r.data?.result?.channel?.id;
      if (id) onCreated(id);
      onClose();
    } catch { setError('That did not work. Try again.'); } finally { setBusy(false); }
  }

  return (
    <div className="tube-newchat" role="dialog" aria-label="New conversation">
      <div className="tube-seg" role="group" aria-label="Type">
        {([['dm', 'Person'], ['group_dm', 'Group'], ['channel', 'Channel']] as [Kind, string][]).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setPeople(k === 'dm' ? people.slice(0, 1) : people); }} className="tube-tab">{label}</button>
        ))}
      </div>
      {kind !== 'dm' && (
        <input aria-label={kind === 'channel' ? 'Channel name' : 'Group name'} className="tube-input" style={{ minHeight: 40 }} value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'channel' ? 'launch-plans' : 'Weekend crew'} />
      )}
      {kind === 'channel' && (
        <>
          <input aria-label="What is it for? (optional)" className="tube-input" style={{ minHeight: 40 }} value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} placeholder="What is it for? (optional)" />
          <label className="tube-check"><input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} /> Private: only people you add can see it</label>
        </>
      )}
      <div>
        <p className="tube-fine" style={{ margin: '0 0 4px' }}>{kind === 'dm' ? 'Who?' : 'Add people'}</p>
        {people.length > 0 && (
          <ul className="tube-chips" aria-label="People added">
            {people.map((m) => (
              <li key={m.id}>{m.displayName || m.username}
                <button type="button" aria-label={`Remove ${m.displayName || m.username}`} onClick={() => setPeople(people.filter((x) => x.id !== m.id))}>×</button>
              </li>
            ))}
          </ul>
        )}
        <RecipientSearchInput value={query} onChange={setQuery} onPick={pick} />
      </div>
      {error && <p role="alert" className="tube-error" style={{ margin: 0 }}>{error}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="tube-btn" data-primary="true" onClick={create} disabled={busy}>{kind === 'dm' ? 'Open conversation' : 'Create'}</button>
        <button type="button" className="tube-btn" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
