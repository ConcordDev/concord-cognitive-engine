'use client';

import { useMemo } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import type { CandidatePost } from '@/components/feed/FeedToolsPanel';

export type FeedTab = 'for-you' | 'following' | 'releases' | 'trending';

export type PostType = 'text' | 'audio' | 'release' | 'art' | 'collab';

export interface PostAuthor {
  id: string;
  name: string;
  handle: string;
  gradient: string;
  verified: boolean;
}

export interface FeedPost {
  id: string;
  type: PostType;
  author: PostAuthor;
  content: string;
  createdAt: string;
  likes: number;
  comments: number;
  reposts: number;
  shares: number;
  views: number;
  liked: boolean;
  reposted: boolean;
  bookmarked: boolean;
  audio?: { title: string; duration: string; bitrate?: number; waveform: number[] };
  release?: {
    title: string;
    artist: string;
    coverGradient: string;
    trackCount: number;
    tracks: string[];
    releaseDate: string;
  };
  art?: { images: { gradient: string; label: string }[] };
  collab?: {
    sessionName: string;
    participants: number;
    maxParticipants: number;
    genre: string;
  };
  tags?: string[];
  dtuId?: string;
  dtuSource?: string;
  dtuMeta?: Record<string, unknown>;
  taggedProducts?: {
    listingId: string;
    title: string;
    price: number;
    imageUrl?: string;
    sellerId?: string;
  }[];
  linkedDTUs?: { dtuId: string; title: string; type?: string }[];
  /** Audience on this instance. Missing means public (legacy posts). */
  privacy?: 'public' | 'followers' | 'private' | string;
}

const gradients = [
  'from-neon-cyan to-blue-600',
  'from-neon-purple to-pink-600',
  'from-neon-pink to-rose-600',
  'from-neon-green to-emerald-600',
  'from-amber-400 to-orange-600',
  'from-violet-500 to-indigo-600',
  'from-teal-400 to-cyan-600',
  'from-rose-400 to-red-600',
];

export const pickGrad = (i: number) => gradients[i % gradients.length];

const PAGE_SIZE = 20;

export function useFeedPosts(tab: FeedTab, _fallbackItems: FeedPost[] = []) {
  const { user } = useAuth();
  // The caller's real bookmark set (GET /api/social/bookmarks is
  // auth-scoped server-side). Until this overlay existed, every mapped
  // post hardcoded bookmarked: false, so an article never showed its own
  // bookmarked state even after the bookmark landed (R4 Feed F4's FE
  // half). The bookmark mutation invalidates this key on toggle.
  const bookmarksQuery = useQuery({
    queryKey: ['feed-my-bookmarks'],
    queryFn: async (): Promise<string[]> => {
      const res = await api.get('/api/social/bookmarks', { params: { limit: 500 } }).catch(() => null);
      const posts = (res?.data?.posts || []) as Array<{ id?: string }>;
      return posts.map((p) => p.id).filter((id): id is string => typeof id === 'string');
    },
    enabled: !!user,
    staleTime: 30_000,
  });
  const bookmarkedIds = useMemo(
    () => new Set(bookmarksQuery.data || []),
    [bookmarksQuery.data],
  );

  const query = useInfiniteQuery<FeedPost[]>({
    queryKey: ['feed-posts', tab],
    initialPageParam: 0,
    retry: false,
    queryFn: async ({ pageParam }) => {
      const offset = pageParam as number;
      try {
        const endpoint =
          tab === 'following'
            ? '/api/social/feed/following'
            : tab === 'trending'
              ? '/api/social/feed/explore'
              : '/api/social/feed/foryou';
        const socialRes = await api
          .get(endpoint, { params: { limit: PAGE_SIZE, offset } })
          .catch(() => null);
        const socialPosts = socialRes?.data?.posts || [];
        if (!Array.isArray(socialPosts)) return [];
        const mapped = socialPosts.map((p: Record<string, unknown>, i: number) => ({
          id: (p.id as string) || `sp-${offset + i}`,
          type: ((p.mediaType as string) || 'text') as PostType,
          author: {
            id: (p.userId as string) || 'user',
            name: (p.displayName as string) || (p.username as string) || 'Member',
            handle: (p.username as string) || (p.displayName as string) || 'member',
            gradient: pickGrad(offset + i),
            verified: false,
          },
          content: (p.content as string) || (p.title as string) || '',
          createdAt: (p.createdAt as string) || new Date().toISOString(),
          // FIX-feed-008: the social serializer emits reactionTotal (and
          // reactionCounts); it has never emitted a reactionCount field,
          // so this read was always undefined and the Like count sat at 0
          // no matter how many reactions the post actually held.
          likes: (p.reactionTotal as number) || 0,
          comments: (p.commentCount as number) || 0,
          reposts: (p.shareCount as number) || 0,
          shares: (p.shareCount as number) || 0,
          views: (p.viewCount as number) || 0,
          liked: false,
          reposted: false,
          bookmarked: false,
          tags: (p.tags as string[]) || [],
          privacy: (p.privacy as string) || 'public',
          dtuId: p.id as string,
          taggedProducts: (p.taggedProducts as FeedPost['taggedProducts']) || [],
          linkedDTUs: (p.linkedDTUs as FeedPost['linkedDTUs']) || [],
        }));
        // Server already filters. Drop anything that still says private
        // (and followers-only on Explore) so a stale client can't paint it.
        return mapped.filter((post) => {
          if (tab === 'trending') return post.privacy !== 'private' && post.privacy !== 'followers';
          if (tab === 'following') return post.privacy !== 'private';
          return true;
        });
      } catch {
        return [];
      }
    },
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.length < PAGE_SIZE) return undefined;
      return allPages.reduce((sum, page) => sum + page.length, 0);
    },
  });

  const feedPosts = useMemo(() => {
    const flat = query.data?.pages.flat() ?? [];
    if (bookmarkedIds.size === 0) return flat;
    return flat.map((p) => (bookmarkedIds.has(p.id) && !p.bookmarked ? { ...p, bookmarked: true } : p));
  }, [query.data, bookmarkedIds]);

  const candidates: CandidatePost[] = useMemo(
    () =>
      feedPosts.map((p) => ({
        id: p.id,
        authorId: p.author?.id || p.author?.handle || 'unknown',
        content: p.content,
        tags: p.tags,
        likes: p.likes,
        comments: p.comments,
        reposts: p.reposts,
        createdAt: p.createdAt,
      })),
    [feedPosts],
  );

  return { ...query, feedPosts, candidates };
}
