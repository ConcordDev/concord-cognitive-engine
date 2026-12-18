'use client';

import { Tack } from './commons/Tack';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { OwnPostDelete } from './OwnPostDelete';
import { invalidatePostSurfaces } from './invalidate-post-surfaces';
import { PostMediaCard, type PostListingAttachment } from './PostMediaCard';
import { socialPostViewTransitionName } from './PostDetailInPlace';
import { UserLink } from './UserLink';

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
  if (posts.length === 0) return <p className="text-sm text-zinc-400">No ranked posts yet.</p>;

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
        <li
          key={post.id}
          className="relative rounded-lg border border-zinc-800 bg-zinc-950/60 p-3"
          style={{ viewTransitionName: socialPostViewTransitionName(post.id) }}
        >
          <Tack mine={post.userId === currentUserId} createdAt={post.createdAt} />
          {onOpenPost && (
            <button
              type="button"
              className="absolute inset-0 rounded-lg"
              aria-label={`Open post${post.content ? ` — ${post.content.slice(0, 80)}` : ''}`}
              onClick={() => onOpenPost(post.id)}
            />
          )}
          <div className="relative">
            <div className="mb-1 flex items-center gap-2 text-[12px] text-zinc-400">
              <UserLink userId={post.userId} username={post.username} displayName={post.displayName} className="text-[13px]" />
              {post.createdAt && <time dateTime={post.createdAt} className="font-mono">{new Date(post.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>}
              <span className="ml-auto font-mono">{post.reactionTotal ?? 0} likes · {post.replyCount ?? 0} replies</span>
            </div>
            <p className="text-sm text-zinc-200">{post.content}</p>
            {post.sensitiveHidden && <p className="mt-1 text-xs text-zinc-400">Sensitive media hidden</p>}
            {/* Attached Studio track or Marketplace item → real media card
                (play button, never autoplay). `relative` keeps its controls
                above the open-post overlay. */}
            <PostMediaCard className="relative" media={post.media} contentWarning={post.contentWarning} mediaType={post.mediaType} mediaUrl={post.mediaUrl} listing={post.listing} />
            {post.why && post.why.length > 0 && (
              <p className="mt-1 text-[11px] text-zinc-400">Why this is here: {post.why.join(' · ')}</p>
            )}
          </div>
          <div className="relative mt-2 flex gap-2">
            <button type="button" className="text-[11px] text-zinc-300 underline" onClick={() => void feedback(post.id, 'less')}>Show less like this</button>
            <button type="button" className="text-[11px] text-zinc-300 underline" onClick={() => void feedback(post.id, 'not-interested')}>Not interested</button>
            {post.userId === currentUserId && (
              <OwnPostDelete
                postId={post.id}
                onDeleted={() => {
                  setRemoved((prev) => new Set(prev).add(post.id));
                  // Row already dropped here; reconcile the Following
                  // timeline, You > Posts and the post count too.
                  void invalidatePostSurfaces(queryClient);
                }}
              />
            )}
          </div>
        </li>
      ))}
    </ul>
    </>
  );
}