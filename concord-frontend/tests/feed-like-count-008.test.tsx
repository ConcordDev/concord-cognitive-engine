/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-feed-008 — the Feed lens Like count never moved: the react
 * endpoint answered added:true and the reactions landed server-side,
 * but useFeedPosts mapped the post's like count from
 * `p.reactionCount` — a field the social serializer has never
 * emitted. The serializer (server/emergent/social-layer.js
 * serializePost, used by all three feed endpoints) emits
 * `reactionTotal` and `reactionCounts`. The mapper now reads
 * reactionTotal. On the pristine mapper the count below reads 0 and
 * this gate fails.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const apiGetMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ api: { get: apiGetMock, post: vi.fn() } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'viewer-1' } }) }));

import { useFeedPosts } from '@/components/feed/useFeedPosts';

const POST = {
  id: 'post-1',
  userId: 'author-2',
  username: 'author2',
  displayName: 'Author Two',
  content: 'a post with reactions',
  mediaType: 'text',
  createdAt: '2026-12-01T10:00:00.000Z',
  reactionCounts: { like: 3 },
  reactionTotal: 3,
  commentCount: 2,
  shareCount: 1,
  viewCount: 9,
  tags: [],
  privacy: 'public',
};

beforeEach(() => {
  apiGetMock.mockReset();
  apiGetMock.mockImplementation(async (url: string) => {
    if (url.includes('/api/social/bookmarks')) return { data: { posts: [] } };
    return { data: { posts: [POST], total: 1 } };
  });
});

describe('FIX-feed-008 — the feed maps the like count from the field the serializer emits', () => {
  it('a post with reactionTotal 3 shows 3 likes', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useFeedPosts('for-you'), { wrapper });
    await waitFor(() => {
      expect(result.current.feedPosts.length).toBe(1);
    });
    expect(result.current.feedPosts[0].likes).toBe(3);
    expect(result.current.feedPosts[0].comments).toBe(2);
  });
});
