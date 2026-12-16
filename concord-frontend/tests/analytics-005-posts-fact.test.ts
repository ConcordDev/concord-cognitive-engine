// FIX-analytics-005 pin — the analyst's facts block carries the
// Overview "Posts" figure. Ask answered with no posts total (and
// platform-scale DTU numbers) while Overview showed Posts 45: the
// creator read grounded Reach and Engagement but never totalPosts,
// the flat field the Posts card renders.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiGet = vi.fn();
const myDtus = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: { get: (...a: unknown[]) => apiGet(...a) },
  apiHelpers: { dtus: { myDtus: (...a: unknown[]) => myDtus(...a) } },
  lensRun: vi.fn(),
}));
vi.mock('@/lib/utils', () => ({
  formatNumber: (n: number) => n.toLocaleString('en-US'),
}));

import { buildLensFactsBlock } from '@/components/chat/lensAccountFacts';

beforeEach(() => {
  apiGet.mockReset();
  myDtus.mockReset();
  apiGet.mockImplementation((url: string) => {
    if (url === '/api/social/profile') {
      return Promise.resolve({
        data: { profile: { userId: 'qa-user', stats: { citationCount: 7 } } },
      });
    }
    if (url === '/api/economy/transactions') {
      return Promise.resolve({ data: { summary: { total: 0 } } });
    }
    if (url === '/api/social/followers/qa-user') {
      return Promise.resolve({ data: { followers: [], count: 0 } });
    }
    if (url === '/api/social/analytics/creator') {
      return Promise.resolve({
        data: { totalPosts: 45, overview: { totalReach: 0, engagementRate: 0 } },
      });
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  myDtus.mockImplementation(() =>
    Promise.resolve({ data: { dtus: [], total: 96 } }),
  );
});

describe('FIX-analytics-005 — Posts grounded for the analyst', () => {
  it('the facts block carries the Overview Posts figure with its source', async () => {
    const block = await buildLensFactsBlock('analytics');
    expect(block).toContain('Posts: 45');
    expect(block).toContain('Analytics Overview "Posts" card');
    expect(block).toContain('Total DTUs: 96');
  });
});
