// Pin for FIX-goals-001 (Pair 3, Review 5 filing): the Ask from the
// Goals lens had no account-facts provider, so with a goal saved and
// reload-verified in the lens's own store the assistant still
// answered the family default "You don't have any goals saved yet".
// The goals provider now reads the Goals list's own endpoint
// (GET /api/lens/goals?type=goal, the useLensData call the panel
// renders) and grounds the block in it.
//
// Run: ./node_modules/.bin/vitest run tests/goals-account-facts-001.test.ts

import { describe, it, expect, vi, beforeEach } from 'vitest';

const gets = new Map<string, unknown>();
vi.mock('@/lib/api/client', () => ({
  api: {
    get: async (url: string) => ({ data: gets.get(url) }),
  },
  apiHelpers: {},
  lensRun: async () => ({ data: { ok: true, result: {} } }),
}));

import { buildLensFactsBlock } from '@/components/chat/lensAccountFacts';

beforeEach(() => { gets.clear(); });

describe('goals facts (FIX-goals-001)', () => {
  it('grounds the block in the lens store: the saved goal is a fact', async () => {
    gets.set('/api/lens/goals?type=goal&limit=200', {
      ok: true,
      artifacts: [
        { id: 'g1', title: 'Run a marathon', data: { title: 'Run a marathon', status: 'active', category: 'Health', targetDate: '2027-05-01', progress: 40 }, meta: { status: 'active' } },
        { id: 'g2', title: 'Read 12 books', data: { title: 'Read 12 books', status: 'completed', category: 'Learning', progress: 100 }, meta: { status: 'completed' } },
      ],
      total: 2,
    });
    const block = await buildLensFactsBlock('goals');
    expect(block).toContain('Goals saved');
    expect(block).toContain('2 — 1 active, 1 completed');
    expect(block).toContain('Run a marathon');
    expect(block).toContain('target 2027-05-01');
  });

  it('a genuinely empty store grounds as a cited zero, not silence', async () => {
    gets.set('/api/lens/goals?type=goal&limit=200', { ok: true, artifacts: [], total: 0 });
    const block = await buildLensFactsBlock('goals');
    expect(block).toContain('Goals saved');
    expect(block).toContain('0 — 0 active, 0 completed');
  });
});
