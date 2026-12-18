'use client';

/**
 * FollowButton — toggle following another user. Drop-in for any
 * surface that shows another user's identity (UserLink hover-card,
 * user profile header, suggested-follows row, etc.).
 *
 * Phase 10h: backend has POST /api/social/follow + /unfollow + GET
 * /api/social/following/:userId; no first-class follow button before
 * now.
 *
 *   <FollowButton targetUserId="u_abc" currentUserId="u_xyz" />
 *
 * Honest: when the user tries to follow themself the button hides.
 * Optimistic UI; rolls back on failure.
 */

import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus, UserCheck, Loader2 } from 'lucide-react';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';

interface FollowingResponse {
  ok: boolean;
  following?: Array<{ userId: string }>;
}

export interface FollowButtonProps {
  targetUserId: string;
  currentUserId?: string | null;
  /** Compact icon-only chip. Default false (shows label). */
  compact?: boolean;
  className?: string;
}

export function FollowButton({ targetUserId, currentUserId, compact = false, className }: FollowButtonProps) {
  const queryClient = useQueryClient();
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  // A private account answers a follow with a request, not a follow.
  const [requested, setRequested] = useState(false);

  const isSelf = !!currentUserId && currentUserId === targetUserId;

  const { data } = useQuery<FollowingResponse | null>({
    queryKey: ['social-following', currentUserId],
    queryFn: async () => {
      if (!currentUserId) return null;
      try { const r = await api.get<FollowingResponse>(`/api/social/following/${encodeURIComponent(currentUserId)}`); return r?.data; }
      catch { return null; }
    },
    enabled: !!currentUserId && !isSelf,
    staleTime: 60_000,
  });

  const isFollowing = useMemo(() => {
    if (optimistic !== null) return optimistic;
    return !!data?.following?.some(f => f.userId === targetUserId);
  }, [data, optimistic, targetUserId]);

  const mut = useMutation({
    // `variables.wantsFollow` captures the user's intent at click time
    // so the mutationFn doesn't read isFollowing — that flips during
    // onMutate's optimistic update and would invert the request.
    mutationFn: async ({ wantsFollow }: { wantsFollow: boolean }) => {
      const path = wantsFollow ? '/api/social/follow' : '/api/social/unfollow';
      const r = await api.post(path, { followedId: targetUserId });
      return r?.data;
    },
    onMutate: ({ wantsFollow }) => { setOptimistic(wantsFollow); },
    onError: () => { setOptimistic(null); },
    onSuccess: (body, { wantsFollow }) => {
      const pending = wantsFollow && (body as { pending?: boolean } | undefined)?.pending === true;
      setRequested(pending);
      if (pending) setOptimistic(false);
      queryClient.invalidateQueries({ queryKey: ['social-following', currentUserId] });
      queryClient.invalidateQueries({ queryKey: ['social-followers', targetUserId] });
      // Suggestion and discovery surfaces render follower counts from
      // their own caches; without these they kept the pre-follow number
      // until a reload (FIX-social-021). PeopleToFollow's own mutation
      // already invalidates the same keys.
      // Profile pages read their own keys; refresh the counts and the
      // viewer's follow list there too so nothing waits for a reload (S9).
      queryClient.invalidateQueries({ queryKey: ['profile', targetUserId] });
      queryClient.invalidateQueries({ queryKey: ['followers', targetUserId] });
      queryClient.invalidateQueries({ queryKey: ['following', currentUserId] });
      queryClient.invalidateQueries({ queryKey: ['my-following', currentUserId] });
      queryClient.invalidateQueries({ queryKey: ['discover-users'] });
      queryClient.invalidateQueries({ queryKey: ['suggested-follows'] });
    },
    onSettled: () => { setTimeout(() => setOptimistic(null), 600); },
  });

  const onClick = useCallback(() => {
    if (mut.isPending || isSelf) return;
    mut.mutate({ wantsFollow: requested ? false : !isFollowing });
  }, [mut, isSelf, isFollowing, requested]);

  if (isSelf) return null;
  if (!currentUserId) return null; // hide for anonymous

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={mut.isPending}
      aria-pressed={isFollowing || requested}
      title={requested ? 'Cancel request' : isFollowing ? 'Unfollow' : 'Follow'}
      className={cn(
        'inline-flex items-center gap-1 rounded border font-medium transition-colors',
        isFollowing
          ? 'text-zinc-200 bg-zinc-800/60 border-zinc-700 hover:bg-rose-500/10 hover:text-rose-300 hover:border-rose-500/30'
          : 'text-indigo-100 bg-indigo-600/70 border-indigo-500/60 hover:bg-indigo-600/90',
        compact ? 'text-[10px] px-1.5 py-0.5' : 'text-xs px-2.5 py-1',
        mut.isPending && 'opacity-60',
        className,
      )}
    >
      {mut.isPending
        ? <Loader2 className={cn(compact ? 'w-3 h-3' : 'w-3.5 h-3.5', 'animate-spin')} />
        : isFollowing
        ? <UserCheck className={cn(compact ? 'w-3 h-3' : 'w-3.5 h-3.5')} />
        : <UserPlus className={cn(compact ? 'w-3 h-3' : 'w-3.5 h-3.5')} />}
      {!compact && (
        <span>{requested ? 'Requested' : isFollowing ? 'Following' : 'Follow'}</span>
      )}
    </button>
  );
}

export default FollowButton;
