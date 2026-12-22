'use client';

/**
 * FmCommunitiesPanel — user-created communities (subforums) with
 * per-community rules and mod teams. All data via the `forum` domain
 * subforum-* macros.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, Users, ShieldCheck, ScrollText, X } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { ErrorState } from '@/components/ui';

interface Subforum {
  id: string; slug: string; name: string; description: string | null;
  icon: string; rules: string[]; moderators: string[];
  topicCount: number; memberCount: number; authorId?: string;
  access?: 'public' | 'invite' | 'private'; authorName?: string;
  isMember?: boolean; isInvited?: boolean; canManage?: boolean;
}
interface Member { userId: string; name: string; role: 'owner' | 'moderator' | 'member' }

const ACCESS_LABEL: Record<'public' | 'invite' | 'private', string> = {
  public: 'Public',
  invite: 'Invite-only',
  private: 'Private',
};
const ACCESS_HINT: Record<'public' | 'invite' | 'private', string> = {
  public: 'Anyone can find it and join.',
  invite: 'Anyone can see it. Joining needs an invite.',
  private: 'Hidden. Only members and people you invite can see it.',
};

export function FmCommunitiesPanel({
  onChange, canModerate = false, viewerId = null,
}: {
  onChange: () => void;
  canModerate?: boolean;
  viewerId?: string | null;
}) {
  const [subforums, setSubforums] = useState<Subforum[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ name: string; description: string; icon: string; rules: string; access: 'public' | 'invite' | 'private' }>({ name: '', description: '', icon: '💬', rules: '', access: 'public' });
  const [members, setMembers] = useState<Record<string, { members: Member[]; invited: Array<{ userId: string; name: string }> }>>({});
  const [inviteDraft, setInviteDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [ruleDraft, setRuleDraft] = useState('');
  const [modDraft, setModDraft] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    // FIX-forum-003: a REJECTED first call (a non-2xx from lens/run throws
    // in the api client) used to strand the spinner forever — the awaits
    // below never ran. The list now always resolves: data, an error in
    // words, or the empty state.
    try {
      const r = await lensRun('forum', 'subforum-list', {});
      if (r.data?.ok === false) {
        setLoadError(r.data?.error || 'Could not load communities.');
        return;
      }
      setLoadError(null);
      setSubforums(r.data?.result?.subforums || []);
      onChange();
    } catch {
      setLoadError('Could not load communities.');
    } finally {
      setLoading(false);
    }
  }, [onChange]);

  useEffect(() => { void refresh(); }, [refresh]);

  const create = async () => {
    if (!form.name.trim()) { setError('Community name is required.'); return; }
    const r = await lensRun('forum', 'subforum-create', {
      name: form.name.trim(),
      description: form.description.trim(),
      icon: form.icon.trim() || '💬',
      rules: form.rules.split('\n').map((x) => x.trim()).filter(Boolean),
      access: form.access,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setForm({ name: '', description: '', icon: '💬', rules: '', access: 'public' });
    setError(null);
    await refresh();
  };

  const del = async (id: string) => {
    const r = await lensRun('forum', 'subforum-delete', { id });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not delete.'); return; }
    setConfirmDelete(null);
    if (expanded === id) setExpanded(null);
    await refresh();
  };

  const loadMembers = async (id: string) => {
    const r = await lensRun('forum', 'subforum-members', { id });
    if (r.data?.ok === false) return;
    setMembers((m) => ({ ...m, [id]: { members: r.data?.result?.members || [], invited: r.data?.result?.invited || [] } }));
  };

  const toggle = (id: string) => {
    const next = expanded === id ? null : id;
    setExpanded(next);
    if (next) void loadMembers(next);
  };

  const joinOrLeave = async (sf: Subforum) => {
    const r = await lensRun('forum', sf.isMember ? 'subforum-leave' : 'subforum-join', { id: sf.id });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not do that.'); return; }
    setError(null);
    await refresh();
    if (expanded === sf.id) await loadMembers(sf.id);
  };

  const invite = async (sf: Subforum) => {
    if (!inviteDraft.trim()) return;
    const r = await lensRun('forum', 'subforum-invite', { id: sf.id, username: inviteDraft.trim() });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not invite.'); return; }
    setError(null);
    setInviteDraft('');
    await loadMembers(sf.id);
  };

  const addRule = async (sf: Subforum) => {
    if (!ruleDraft.trim()) return;
    const r = await lensRun('forum', 'subforum-update-rules', {
      id: sf.id, rules: [...sf.rules, ruleDraft.trim()],
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setRuleDraft('');
    await refresh();
  };

  const removeRule = async (sf: Subforum, idx: number) => {
    const next = sf.rules.filter((_, i) => i !== idx);
    await lensRun('forum', 'subforum-update-rules', { id: sf.id, rules: next });
    await refresh();
  };

  const addMod = async (sf: Subforum) => {
    if (!modDraft.trim()) return;
    const r = await lensRun('forum', 'subforum-add-mod', { id: sf.id, moderator: modDraft.trim() });
    if (r.data?.ok === false) { setError(r.data?.error || 'Failed'); return; }
    setModDraft('');
    await refresh();
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>;
  }

  const canEdit = (sf: Subforum) => canModerate || sf.canManage === true || (!!viewerId && sf.authorId === viewerId);

  return (
    <div className="space-y-4">
      {error && <div className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      <section className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 space-y-2">
        <div className="flex gap-2">
          <input aria-label="Community icon" placeholder="Icon" value={form.icon} maxLength={4}
            onChange={(e) => setForm({ ...form, icon: e.target.value })}
            className="w-14 text-center bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <input aria-label="Community name" placeholder="Community name" value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
        </div>
        <input aria-label="Community description" placeholder="Description" value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
        <fieldset className="space-y-1">
          <legend className="text-[11px] text-zinc-400">Who can join</legend>
          {(['public', 'invite', 'private'] as const).map((a) => (
            <label key={a} className="flex items-start gap-2 text-xs text-zinc-200">
              <input type="radio" name="community-access" checked={form.access === a}
                onChange={() => setForm({ ...form, access: a })} />
              <span>{ACCESS_LABEL[a]}<span className="block text-[10px] text-zinc-400">{ACCESS_HINT[a]}</span></span>
            </label>
          ))}
        </fieldset>
        <textarea aria-label="Community rules" placeholder="Rules — one per line" value={form.rules} rows={2}
          onChange={(e) => setForm({ ...form, rules: e.target.value })}
          className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100 resize-y" />
        <button type="button" onClick={create}
          className="flex items-center justify-center gap-1 w-full bg-orange-600 hover:bg-orange-500 text-white text-xs font-medium rounded-lg py-1.5">
          <Plus className="w-3.5 h-3.5" /> Create community
        </button>
      </section>

      {subforums.length === 0 ? (
        <p className="text-[11px] text-zinc-400 italic py-6 text-center">No communities yet. Create one above.</p>
      ) : (
        <ul className="space-y-2">
          {subforums.map((sf) => (
            <li key={sf.id} className="bg-zinc-900/70 border border-zinc-800 rounded-xl overflow-hidden">
              <div className="flex items-center gap-3 px-3 py-2">
                <span className="text-lg">{sf.icon}</span>
                <button type="button" onClick={() => toggle(sf.id)}
                  className="flex-1 text-left min-w-0">
                  <p className="text-xs font-semibold text-zinc-100">{sf.name}
                    <span className="ml-2 rounded-full bg-zinc-800 px-1.5 py-0.5 text-[10px] font-normal text-zinc-300">{ACCESS_LABEL[sf.access || 'public']}</span>
                  </p>
                  <p className="text-[10px] text-zinc-400 truncate">
                    {sf.authorName ? `by ${sf.authorName}` : ''}{sf.authorName && sf.description ? ' · ' : ''}{sf.description || ''}
                  </p>
                </button>
                {viewerId && sf.authorId !== viewerId && (sf.isMember || sf.access === 'public' || sf.isInvited) && (
                  <button type="button" onClick={() => void joinOrLeave(sf)}
                    className="rounded-lg bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-100 hover:bg-zinc-700">
                    {sf.isMember ? 'Leave' : sf.isInvited ? 'Accept invite' : 'Join'}
                  </button>
                )}
                <span className="flex items-center gap-1 text-[10px] text-zinc-400">
                  <Users className="w-3 h-3" />{sf.memberCount}
                </span>
                <span className="text-[10px] text-zinc-400">{sf.topicCount} topics</span>
                {(canModerate || (viewerId && sf.authorId === viewerId)) && (
                  confirmDelete === sf.id ? (
                    <span className="flex items-center gap-1 text-[11px]">
                      <button type="button" onClick={() => void del(sf.id)} className="rounded bg-rose-600 px-2 py-0.5 text-white">Delete for everyone</button>
                      <button type="button" onClick={() => setConfirmDelete(null)} className="text-zinc-400">Keep</button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => setConfirmDelete(sf.id)} className="text-zinc-600 hover:text-rose-400" aria-label="Delete community">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )
                )}
              </div>

              {expanded === sf.id && (
                <div className="border-t border-zinc-800 px-3 py-3 space-y-3">
                  <div>
                    <p className="flex items-center gap-1 text-[11px] font-semibold text-zinc-300 mb-1.5">
                      <ScrollText className="w-3.5 h-3.5 text-orange-400" /> Community rules
                    </p>
                    {sf.rules.length === 0 ? (
                      <p className="text-[10px] text-zinc-400 italic">No rules set.</p>
                    ) : (
                      <ol className="list-decimal list-inside space-y-1">
                        {sf.rules.map((r, i) => (
                          <li key={i} className="text-[11px] text-zinc-300 flex items-start gap-1.5">
                            <span className="flex-1">{r}</span>
                            {canEdit(sf) && (
                              <button type="button" onClick={() => removeRule(sf, i)}
                                className="text-zinc-600 hover:text-rose-400" aria-label="Remove rule">
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                    {canEdit(sf) && (
                      <div className="flex gap-2 mt-1.5">
                        <input aria-label="Add a rule" placeholder="Add a rule" value={ruleDraft}
                          onChange={(e) => setRuleDraft(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') void addRule(sf); }}
                          className="flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                        <button type="button" onClick={() => addRule(sf)}
                          className="px-2.5 py-1 text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg">Add</button>
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="flex items-center gap-1 text-[11px] font-semibold text-zinc-300 mb-1.5">
                      <Users className="w-3.5 h-3.5 text-orange-400" /> Members
                    </p>
                    <ul className="flex flex-wrap gap-1.5">
                      {(members[sf.id]?.members || []).map((m) => (
                        <li key={m.userId} className="text-[10px] text-zinc-200 bg-zinc-800 border border-zinc-700 rounded-full px-2 py-0.5">
                          {m.name}{m.role !== 'member' ? ` · ${m.role}` : ''}
                        </li>
                      ))}
                    </ul>
                    {(members[sf.id]?.invited || []).length > 0 && (
                      <p className="mt-1 text-[10px] text-zinc-400">Invited: {(members[sf.id]?.invited || []).map((i) => i.name).join(', ')}</p>
                    )}
                    {canEdit(sf) && (
                      <div className="flex gap-2 mt-1.5">
                        <input aria-label="Invite by username" placeholder="Invite by username" value={inviteDraft}
                          onChange={(e) => setInviteDraft(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') void invite(sf); }}
                          className="flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                        <button type="button" onClick={() => void invite(sf)}
                          className="px-2.5 py-1 text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg">Invite</button>
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="flex items-center gap-1 text-[11px] font-semibold text-zinc-300 mb-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-orange-400" /> Mod team
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {sf.moderators.map((m) => (
                        <span key={m} className="text-[10px] text-zinc-200 bg-zinc-800 border border-zinc-700 rounded-full px-2 py-0.5">{m}</span>
                      ))}
                    </div>
                    {canEdit(sf) && (
                      <div className="flex gap-2 mt-1.5">
                        <input aria-label="Add moderator" placeholder="Make a member a moderator (username)" value={modDraft}
                          onChange={(e) => setModDraft(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') void addMod(sf); }}
                          className="flex-1 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-100" />
                        <button type="button" onClick={() => addMod(sf)}
                          className="px-2.5 py-1 text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg">Add</button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
