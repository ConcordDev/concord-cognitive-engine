'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { PostRow } from './PostRow';
import { invalidatePostSurfaces } from './invalidate-post-surfaces';
import type { PostListingAttachment } from './PostMediaCard';
import { socialPostViewTransitionName } from './PostDetailInPlace';

interface RankedPost {
  id: string;
  userId: string;
  username?: string;
  displayName?: string;
  reactionTotal?: number;
  replyCount?: number;
  content?: string;
  createdAt?: string;
  why?: string[];
  mediaType?: string;
  mediaUrl?: string | null;
  media?: Array<{ kind: string; url: string; alt?: string }> | null;
  contentWarning?: string | null;
  sensitiveHidden?: boolean;
  listing?: PostListingAttachment | null;
}

export function RankedFeed({ currentUserId, onOpenPost }: { currentUserId: string; onOpenPost?: (postId: string) => void }) {
  const queryClient = useQueryClient();
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const query = useQuery({
    queryKey: ['social-for-you', currentUserId],
    queryFn: async () => {
      const res = await api.get<{ ok?: boolean; posts?: RankedPost[]; error?: string }>('/api/social/feed/for-you');
      if (res.data?.ok === false) throw new Error(res.data.error || 'Couldn’t load For You');
      return res.data?.posts || [];
    },
    refetchInterval: 30_000,
  });

  // "Not interested" and "Show less" collapse the card at once and offer
  // Undo for 6 seconds; Undo calls the matching undo action and restores it.
  const [undo, setUndo] = useState<{ postId: string; action: 'less' | 'not-interested' } | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current); }, []);

  const feedback = useCallback(async (postId: string, action: 'less' | 'not-interested') => {
    setGone((prev) => new Set(prev).add(postId));
    setUndo({ postId, action });
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndo(null), 6000);
    try {
      const res = await api.post('/api/social/feed/feedback', { postId, action });
      if (res.data?.ok === false) throw new Error('failed');
    } catch {
      setGone((prev) => { const next = new Set(prev); next.delete(postId); return next; });
      setUndo(null);
    }
  }, []);

  const undoFeedback = useCallback(async () => {
    if (!undo) return;
    const { postId, action } = undo;
    setUndo(null);
    setGone((prev) => { const next = new Set(prev); next.delete(postId); return next; });
    try {
      await api.post('/api/social/feed/feedback', { postId, action: action === 'less' ? 'undo-less' : 'undo-not-interested' });
    } catch { /* the card is back on screen; a failed undo shows on next refresh */ }
    await queryClient.invalidateQueries({ queryKey: ['social-for-you', currentUserId] });
  }, [undo, queryClient, currentUserId]);

  if (query.isLoading) return <p className="text-sm text-zinc-400">Loading For You…</p>;
  if (query.isError) return <p className="text-sm text-rose-300">Couldn’t load For You.</p>;
  const posts = (query.data || []).filter((post) => !removed.has(post.id) && !gone.has(post.id));
  if (posts.length === 0) return <p className="text-sm text-zinc-400">No public posts to show yet. Posts from people on Concord appear here as they share them, and yours can be the first.</p>;

  return (
    <>
    {undo && (
      <div role="status" className="mb-2 flex items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-[13px] text-zinc-200">
        <span>{undo.action === 'less' ? 'We’ll show less like that.' : 'Got it, hidden from For You.'}</span>
        <button type="button" onClick={() => void undoFeedback()} className="min-h-[44px] rounded px-2 font-medium text-amber-300 underline">Undo</button>
      </div>
    )}
    <ul className="social-reveal-items space-y-2">
      {posts.map((post) => (
        <PostRow
          key={post.id}
          raw={post as unknown as Record<string, unknown> & { id: string; userId: string }}
          currentUserId={currentUserId}
          onOpenPost={onOpenPost}
          onChanged={() => { if (post.userId === currentUserId) setRemoved((prev) => new Set(prev).add(post.id)); void invalidatePostSurfaces(queryClient); }}
        >
          <div className="cm-feedback">
            {post.why && post.why.length > 0 && <span className="cm-why">Why this is here: {post.why.join(' · ')}</span>}
            <button type="button" onClick={() => void feedback(post.id, 'less')}>Show less like this</button>
            <button type="button" onClick={() => void feedback(post.id, 'not-interested')}>Not interested</button>
          </div>
        </PostRow>
      ))}
    </ul>
    </>
  );
}