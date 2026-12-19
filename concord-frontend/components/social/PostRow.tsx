'use client';

/**
 * PostRow — one feed entry: the full PostCard (react, reply, repost, save, share, menu) with the
 * whole card also opening the post in place. Text clicks fall through to the open button behind
 * the card; every control on the card stays clickable.
 */
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { PostCard } from './feed/PostCard';
import { normalizePost } from './feed/normalizePost';
import type { SocialPost } from './feed/types';
import { socialPostViewTransitionName } from './PostDetailInPlace';

export function PostRow({ raw, currentUserId, onOpenPost, onChanged, children }: {
  raw: Record<string, unknown> & { id: string; userId: string; username?: string; content?: string };
  currentUserId?: string;
  onOpenPost?: (postId: string) => void;
  onChanged: () => void;
  children?: ReactNode;
}) {
  const router = useRouter();
  const post = normalizePost(raw) as SocialPost | null;
  if (!post) return null;
  return (
    <li className="cm-li cm-row" style={{ viewTransitionName: socialPostViewTransitionName(raw.id) }}>
      {onOpenPost && (
        <button
          type="button"
          className="cm-open"
          aria-label={`Open post${raw.content ? ` — ${String(raw.content).slice(0, 80)}` : ''}`}
          onClick={() => onOpenPost(raw.id)}
        />
      )}
      <PostCard
        post={post}
        username={raw.username || ''}
        currentUserId={currentUserId}
        onChanged={onChanged}
        onQuote={(p) => onOpenPost?.(p.id)}
        onOpenHashtag={(tag) => router.push(`/lenses/social?tag=${encodeURIComponent(tag)}`)}
        onOpenDetail={(id) => onOpenPost?.(id)}
      />
      {children}
    </li>
  );
}
