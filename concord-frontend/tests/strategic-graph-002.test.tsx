// FIX-strategic-adds-002 gate (fixer-authored, BUILDER-RULES §6 flagged):
// Track 7's ContactPreferenceGraph read the caller's id from the TOP level
// of the /api/social/profile response ({ ok, profile: { userId } }), so
// `me` was undefined for every caller and the panel always rendered its
// empty state — even for a user with live Social connections. The cure
// unwraps profile.profile.userId. Pristine: the empty state renders and
// the followed contact never appears. Fixed: the contact renders with
// its relationship chip.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ContactPreferenceGraph } from '@/components/strategic-adds/ContactPreferenceGraph';

const ME = '365bb0e4-ae12-4ed5-8633-fb714ffe0fe5';

function mockFetch() {
  const fetchMock = vi.fn(async (url: string) => {
    const body = url.includes('/api/social/profile')
      ? { ok: true, profile: { userId: ME, displayName: 'builder06', username: 'builder06' } }
      : url.includes(`/api/social/following/${ME}`)
        ? { ok: true, userId: ME, following: [{ userId: '0a6c582d-5029-4372-b249-530a9675509c', displayName: 'Tester', username: 'Tester' }], total: 1 }
        : url.includes(`/api/social/followers/${ME}`)
          ? { ok: true, userId: ME, followers: [], total: 0 }
          : { ok: false };
    return { json: async () => body } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('FIX-strategic-adds-002 — Track 7 graph unwraps the profile id', () => {
  beforeEach(() => { mockFetch(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('renders the followed contact instead of the empty state', async () => {
    render(<ContactPreferenceGraph />);
    expect(await screen.findByText('Tester')).toBeTruthy();
    expect(screen.getByText('Following')).toBeTruthy();
    expect(screen.queryByText(/network graph is empty/i)).toBeNull();
  });

  it('reports the contact count from the graph data', async () => {
    render(<ContactPreferenceGraph />);
    expect(await screen.findByText(/1 contact/)).toBeTruthy();
  });
});
