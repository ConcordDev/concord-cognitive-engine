// Policy Folder (Tier 2 redesign): the folder is the account's own
// recorded policies/documents/claims/reminders — REAL_WORKSPACE, not
// REAL_LIVE (no carrier feed is polled) and never Simulated. The chip
// caption names that substrate and the money/advice-off boundary.
import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { getLensManifest } from '@/lib/lenses/manifest';
import { useDepthBadge, TIER_INFO } from '@/hooks/useDepthBadge';

const m = getLensManifest('insurance');

describe('Insurance declaration honesty (F1)', () => {
  it('declares REAL_WORKSPACE in the manifest, not REAL_LIVE or SIM_GRADE_A', () => {
    expect(m?.dataTier).toBe('REAL_WORKSPACE');
  });

  it('renders the scoped Workspace chip', () => {
    const badge = renderHook(() => useDepthBadge('insurance')).result.current;
    expect(badge?.label).toBe('Workspace');
    expect(badge?.tone).toBe('live');
    expect(badge?.caption).not.toMatch(/Not real data|simulation/i);
  });

  it('the caption names the actual substrate: own records, no carrier feed polled', () => {
    const badge = renderHook(() => useDepthBadge('insurance')).result.current;
    expect(badge?.caption).toMatch(/Your own records/);
    expect(badge?.caption).toMatch(/No carrier feed is polled/);
    expect(badge?.caption).toMatch(/nothing is filed with an insurer/);
    expect(badge?.caption).not.toBe(TIER_INFO.REAL_LIVE.caption);
    expect(badge?.caption).not.toMatch(/polled live from an external source/);
  });

  it('control: a genuinely simulated lens still declares SIM_GRADE_A', () => {
    expect(getLensManifest('sim')?.dataTier).toBe('SIM_GRADE_A');
    const badge = renderHook(() => useDepthBadge('sim')).result.current;
    expect(badge?.label).toBe('Simulated');
  });
});
