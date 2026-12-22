'use client';

import { useEffect, useState } from 'react';
import { Loader2, Plus, Archive, ChevronDown, ChevronRight } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { ChannelIcon } from './SlackShell';
import { cn } from '@/lib/utils';
import { RecipientSearchInput, type UserResult } from './RecipientSearchInput';

export interface Channel {
  id: string;
  number: string;
  name: string;
  kind: 'channel' | 'dm' | 'group_dm';
  isPrivate?: boolean;
  topic?: string;
  unread: number;
  lastTs: string | null;
  lastPreview: string;
  archived?: boolean;
}

export function ChannelList({
  activeId, onSelect, onRefresh,
}: {
  activeId: string | null;
  onSelect: (id: string) => void;
  onRefresh?: () => void;
}) {
  const [list, setList] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ name: '', kind: 'channel' as 'channel' | 'dm' | 'group_dm', isPrivate: false, topic: '' });
  const [members, setMembers] = useState<UserResult[]>([]);
  const [memberQuery, setMemberQuery] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { refresh(); }, []);

  async function refresh() {
    setLoading(true);
    try {
      const r = await lensRun({ domain: 'message', action: 'channels-list', input: {} });
      setList((r.data?.result?.channels || []) as Channel[]);
      onRefresh?.();
    } catch (e) { console.error('[Channels] failed', e); }
    finally { setLoading(false); }
  }

  async function create() {
    if (!draft.name.trim()) return;
    try {
      setCreateError(null);
      const r = await lensRun({ domain: 'message', action: 'channels-create', input: { ...draft, participants: members.map((m) => m.id) } });
      if (r.data?.ok === false) { setCreateError(String(r.data?.error || 'Could not create that.').replace(/_/g, ' ')); return; }
      setDraft({ name: '', kind: 'channel', isPrivate: false, topic: '' });
      setMembers([]); setMemberQuery('');
      setCreating(false);
      await refresh();
      if (r.data?.result?.channel) onSelect(r.data.result.channel.id);
    } catch (e) { console.error('[Channels] create', e); }
  }

  async function archive(id: string) {
    if (!confirm('Archive this channel? It will be hidden from the workspace list.')) return;
    setArchivingId(id);
    try {
      const r = await lensRun({ domain: 'message', action: 'channels-archive', input: { id } });
      if (r.data?.ok === false) { alert(r.data?.error); return; }
      await refresh();
    } catch (e) { console.error('[Channels] archive', e); }
    finally { setArchivingId(null); }
  }

  const channels = list.filter(c => c.kind === 'channel' && !c.archived);
  const dms = list.filter(c => c.kind === 'dm' || c.kind === 'group_dm');
  const archivedChannels = list.filter(c => c.kind === 'channel' && c.archived);

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="px-3 py-2 border-b border-white/10 flex items-center gap-2">
        <span className="text-xs font-semibold text-gray-200">Workspace</span>
        <button onClick={() => setCreating(v => !v)} className="ml-auto p-0.5 text-gray-400 hover:text-white" title="New channel"><Plus className="w-3.5 h-3.5" /></button>
      </div>

      {creating && (
        <div className="p-2 border-b border-white/10 space-y-1.5 bg-black/30">
          <input
            aria-label="Channel name"
            value={draft.name}
            onChange={e => setDraft({ ...draft, name: e.target.value })}
            placeholder="channel-name"
            className="w-full px-2 py-1 text-xs bg-lattice-deep border border-lattice-border rounded text-white font-mono"
          />
          <select aria-label="Channel type" value={draft.kind} onChange={e => setDraft({ ...draft, kind: e.target.value as typeof draft.kind })} className="w-full px-2 py-1 text-xs bg-lattice-deep border border-lattice-border rounded text-white">
            <option value="channel">Channel</option>
            <option value="dm">Direct message</option>
            <option value="group_dm">Group DM</option>
          </select>
          {draft.kind === 'channel' && (
            <input aria-label="Channel topic" value={draft.topic} onChange={e => setDraft({ ...draft, topic: e.target.value })} placeholder="What is it for? (optional)" maxLength={200}
              className="w-full px-2 py-1 text-xs bg-lattice-deep border border-lattice-border rounded text-white" />
          )}
          <div>
            <p className="mb-1 text-[10px] text-gray-300">{draft.kind === 'dm' ? 'Who?' : 'Add people'}</p>
            {members.length > 0 && (
              <ul className="mb-1 flex flex-wrap gap-1" aria-label="People added">
                {members.map((m) => (
                  <li key={m.id} className="inline-flex items-center gap-1 rounded-full bg-violet-500/20 px-2 py-0.5 text-[11px] text-white">
                    {m.displayName || m.username}
                    <button type="button" aria-label={`Remove ${m.displayName || m.username}`} onClick={() => setMembers(members.filter((x) => x.id !== m.id))} className="text-gray-300 hover:text-white">×</button>
                  </li>
                ))}
              </ul>
            )}
            <RecipientSearchInput value={memberQuery} onChange={setMemberQuery}
              onPick={(u) => { if (draft.kind === 'dm') setMembers([u]); else if (!members.some((x) => x.id === u.id)) setMembers([...members, u]); setMemberQuery(''); }} />
          </div>
          {draft.kind === 'channel' && (
            <label className="text-[10px] text-gray-300 inline-flex items-center gap-1.5">
              <input type="checkbox" checked={draft.isPrivate} onChange={e => setDraft({ ...draft, isPrivate: e.target.checked })} />
              Private (only people you add can see it)
            </label>
          )}
          {createError && <p role="alert" className="text-[11px] text-rose-300">{createError}</p>}
          <button onClick={create} className="w-full px-2 py-1 text-xs rounded bg-violet-500 text-white font-bold hover:bg-violet-400">Create</button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="p-3 text-xs text-gray-400"><Loader2 className="w-3 h-3 animate-spin inline mr-1" />Loading…</div>
        ) : list.length === 0 ? (
          <div className="p-3 text-xs text-gray-400 italic">No channels.</div>
        ) : (
          <>
            <Section title="Channels" items={channels} activeId={activeId} onSelect={onSelect} onArchive={archive} archivingId={archivingId} />
            {dms.length > 0 && <Section title="Direct messages" items={dms} activeId={activeId} onSelect={onSelect} />}
            {archivedChannels.length > 0 && (
              <div className="border-b border-white/5">
                <button
                  onClick={() => setShowArchived(v => !v)}
                  className="w-full flex items-center gap-1 px-3 py-1 text-[9px] uppercase tracking-wider text-gray-400 font-semibold hover:text-gray-200"
                >
                  {showArchived ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  Archived · {archivedChannels.length}
                </button>
                {showArchived && (
                  <ul>
                    {archivedChannels.map(c => (
                      <li key={c.id} className="flex items-center gap-1.5 px-3 py-1 text-xs text-gray-400">
                        <Archive className="w-3 h-3 flex-shrink-0" />
                        <span className="truncate flex-1 line-through">{c.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Section({
  title, items, activeId, onSelect, onArchive, archivingId,
}: {
  title: string; items: Channel[]; activeId: string | null; onSelect: (id: string) => void;
  onArchive?: (id: string) => void; archivingId?: string | null;
}) {
  return (
    <div className="border-b border-white/5">
      <div className="px-3 py-1 text-[9px] uppercase tracking-wider text-gray-400 font-semibold">{title}</div>
      <ul>
        {items.map(c => {
          const active = activeId === c.id;
          return (
            <li key={c.id} className="group flex items-center">
              <button
                onClick={() => onSelect(c.id)}
                className={cn(
                  'flex-1 min-w-0 flex items-center gap-1.5 px-3 py-1 text-xs text-left',
                  active ? 'bg-violet-500/15 text-white' : 'text-gray-400 hover:text-white hover:bg-white/[0.04]',
                  c.unread > 0 && !active && 'text-white font-semibold',
                )}
              >
                <ChannelIcon kind={c.kind} isPrivate={c.isPrivate} className={cn('w-3 h-3 flex-shrink-0', active ? 'text-violet-300' : 'text-gray-400')} />
                <span className="truncate flex-1">{c.name}</span>
                {c.unread > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[9px] font-mono">{c.unread}</span>
                )}
              </button>
              {onArchive && (
                <button
                  onClick={(e) => { e.stopPropagation(); onArchive(c.id); }}
                  disabled={archivingId === c.id}
                  aria-label={`Archive #${c.name}`}
                  title="Archive channel"
                  className="opacity-0 group-hover:opacity-100 p-1 mr-1 text-gray-400 hover:text-amber-300 disabled:opacity-40 flex-shrink-0"
                >
                  {archivingId === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Archive className="w-3 h-3" />}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default ChannelList;
