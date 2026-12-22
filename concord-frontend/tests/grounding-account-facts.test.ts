// Finding 9 (FIX-grounding-005) — the Ask from Grounding answered about
// the wrong lens because the analyst had a label and none of the lens's
// live state: grounding had no facts provider, so buildLensFactsBlock
// returned '' and the model answered from general knowledge. The provider
// now mirrors the Fact Grounding Workbench's own read
// (grounding.auditTrail, { limit: 100 }). On the pre-fix tree every case
// below gets '' back, so all three tests fail before and pass after.
//
// Runs at desk/CI (no frontend node_modules on this VM).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  runs: new Map<string, unknown>(),
}));

vi.mock('@/lib/api/client', () => ({
  lensRun: async (domain: string, action: string) =>
    state.runs.get(`${domain}:${action}`) ?? { data: { ok: false, error: 'not mocked' } },
  api: {
    get: async () => {
      throw new Error('not mocked');
    },
  },
  apiHelpers: {},
}));

import { buildLensFactsBlock } from '@/components/chat/lensAccountFacts';

function run(domain: string, action: string, result: unknown, ok = true) {
  state.runs.set(`${domain}:${action}`, { data: { ok, result, error: ok ? undefined : 'boom' } });
}

function groundingReads() {
  run('grounding', 'auditTrail', {
    totalChecks: 2,
    checks: [
      { id: 'k1', claim: 'The sky is blue', verdict: 'mostly-true', probabilityTrue: 0.82 },
      { id: 'k2', claim: 'The moon is cheese', verdict: 'false', probabilityTrue: 0.1 },
    ],
    trail: [{ id: 't1', action: 'check', checkId: 'k1', claim: 'The sky is blue', verdict: 'mostly-true', at: '2026-03-01T00:00:00Z' }],
    stats: { verdictDistribution: { 'mostly-true': 1, false: 1 }, avgProbabilityTrue: 0.46 },
  });
}

beforeEach(() => {
  state.runs.clear();
});

describe('grounding facts (finding 9)', () => {
  it('composes the block from the lens\u2019s own audit-trail read', async () => {
    groundingReads();
    const block = await buildLensFactsBlock('grounding');
    expect(block).toContain('ACCOUNT FACTS — Grounding');
    expect(block).toContain('Grounding checks');
    expect(block).toContain('2 checks recorded');
    expect(block).toContain('mostly-true: 1, false: 1');
    expect(block).toContain('Most recent check');
    expect(block).toContain('The sky is blue');
    expect(block).toContain('(source: Grounding audit trail — grounding.auditTrail)');
    expect(block).toContain('never answer about another lens');
  });

  it('declines when the audit trail cannot be read', async () => {
    const block = await buildLensFactsBlock('grounding');
    expect(block).toContain('ACCOUNT FACTS — Grounding could not be read just now');
  });

  it('a successful empty audit trail is a real 0 fact, not a decline', async () => {
    run('grounding', 'auditTrail', { totalChecks: 0, checks: [], trail: [], stats: { verdictDistribution: {}, avgProbabilityTrue: null } });
    const block = await buildLensFactsBlock('grounding');
    expect(block).toContain('0 checks recorded');
    expect(block).not.toContain('could not be read just now');
  });
});
