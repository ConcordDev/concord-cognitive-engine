// Pins the Bounties header depth chip after the Commission Board redesign
// (Tier 2, money off): commissions are real user records, but rewards are
// not open and nothing is paid — the manifest tier is REAL_WORKSPACE and
// the caption must say so, never "Live" payout-board language.
import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { getLensManifest } from '@/lib/lenses/manifest';
import { useDepthBadge } from '@/hooks/useDepthBadge';

describe('Bounties depth badge', () => {
  it('Bounties declares the workspace tier in the manifest', () => {
    expect(getLensManifest('bounties')?.dataTier).toBe('REAL_WORKSPACE');
  });

  it('the header chip reads "Workspace" with the rewards-not-open caption', () => {
    const badge = renderHook(() => useDepthBadge('bounties')).result.current;
    expect(badge?.label).toBe('Workspace');
    expect(badge?.caption).toMatch(/Rewards are not open yet, so nothing is paid here/);
    expect(badge?.caption).not.toMatch(/external source/);
    expect(badge?.caption).not.toMatch(/Not real data/);
  });
});
