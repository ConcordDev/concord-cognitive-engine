'use client';

/**
 * FirstTenMinutes — the first-run panel on Home (dossier step 10).
 * Two privacy questions, then people to follow and open communities to join.
 * Every answer is saved through the real preferences route; the panel goes
 * away once "Done" is pressed and never comes back for that account.
 */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { PeopleToFollow } from './PeopleToFollow';

interface Props { currentUserId: string }

interface Community { id: string; name: string; description: string | null; access?: string; isMember?: boolean }

export function FirstTenMinutes({ currentUserId }: Props) {
  const qc = useQueryClient();
  const [seePosts, setSeePosts] = useState<'anyone' | 'followers'>('anyone');
  const [message, setMessage] = useState<'everyone' | 'followers' | 'nobody'>('followers');
  const [joined, setJoined] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const { data: state } = useQuery<{ onboardingDone?: boolean } | null>({
    queryKey: ['social-welcome-state', currentUserId, 'first-ten'],
    queryFn: async () => {
      try { return (await api.get('/api/social/welcome-state')).data || null; } catch { return null; }
    },
    enabled: Boolean(currentUserId),
    staleTime: 30_000,
  });

  const { data: communities } = useQuery<Community[]>({
    queryKey: ['first-ten-communities', currentUserId],
    queryFn: async () => {
      try {
        const r = await lensRun('forum', 'subforum-list', {});
        const rows = (r.data?.result?.subforums || []) as Community[];
        return rows.filter((c) => c.access === 'public' && !c.isMember).slice(0, 4);
      } catch { return []; }
    },
    enabled: Boolean(currentUserId) && state?.onboardingDone === false,
  });

  const finish = useMutation({
    mutationFn: async () => {
      const res = await api.post('/api/social/preferences', {
        privateAccount: seePosts === 'followers',
        dmPolicy: message,
        onboardingDone: true,
      });
      if (res.data?.ok === false) throw new Error(res.data?.error || 'Could not save');
    },
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['social-welcome-state'] });
    },
    onError: (e: Error) => setError(e.message || 'Could not save your answers.'),
  });

  const join = async (id: string) => {
    const r = await lensRun('forum', 'subforum-join', { id });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not join.'); return; }
    setJoined((s) => new Set(s).add(id));
  };

  // Only show to accounts that have not finished; unknown state shows nothing.
  if (!state || state.onboardingDone !== false) return null;

  const choice = (on: boolean) => cn(
    'min-h-[44px] rounded-full border px-4 text-[14px]',
    on ? 'border-transparent bg-white/10 text-zinc-50' : 'border-white/10 text-zinc-400 hover:text-zinc-100',
  );

  return (
    <section aria-label="Get set up" className="space-y-4 rounded-2xl border border-white/10 bg-[#111] p-4">
      <h2 className="commons-title text-xl">Get set up</h2>

      <fieldset className="space-y-2">
        <legend className="text-sm text-zinc-300">Who can see your posts?</legend>
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={seePosts === 'anyone'} className={choice(seePosts === 'anyone')} onClick={() => setSeePosts('anyone')}>Anyone</button>
          <button type="button" aria-pressed={seePosts === 'followers'} className={choice(seePosts === 'followers')} onClick={() => setSeePosts('followers')}>Only people I approve</button>
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm text-zinc-300">Who can message you?</legend>
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={message === 'everyone'} className={choice(message === 'everyone')} onClick={() => setMessage('everyone')}>Anyone</button>
          <button type="button" aria-pressed={message === 'followers'} className={choice(message === 'followers')} onClick={() => setMessage('followers')}>People I follow</button>
          <button type="button" aria-pressed={message === 'nobody'} className={choice(message === 'nobody')} onClick={() => setMessage('nobody')}>Nobody</button>
        </div>
      </fieldset>

      <PeopleToFollow currentUserId={currentUserId} />

      {(communities || []).length > 0 && (
        <div className="space-y-2">
          <p className="text-sm text-zinc-300">Communities you can join</p>
          <ul className="space-y-1">
            {(communities || []).map((c) => (
              <li key={c.id} className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <button
                  type="button"
                  disabled={joined.has(c.id)}
                  onClick={() => void join(c.id)}
                  className="min-h-[44px] rounded-full bg-white/10 px-4 text-[13px] disabled:opacity-60"
                >
                  {joined.has(c.id) ? 'Joined' : 'Join'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      <button
        type="button"
        onClick={() => finish.mutate()}
        disabled={finish.isPending}
        className="min-h-[44px] rounded-full bg-teal-400 px-5 text-[14px] font-medium text-black disabled:opacity-60"
      >
        {finish.isPending ? 'Saving…' : 'Done'}
      </button>
    </section>
  );
}
