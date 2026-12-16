// Pins the Supply Chain header chip after the re-pass remainder fix
// (Review 5's re-pass on #2182, F1 remainder). The substrate writes and
// persists live, so REAL_FREE's generic caption ("Real but static /
// open-access dataset") misdescribed it; the lens now carries a
// LENS_DEPTH_OVERRIDE in manufacturing's shape. A sibling staying on the
// generic caption would need its own override — the shared sentence is
// untouched by this fix.
import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { getLensManifest } from '@/lib/lenses/manifest';
import { useDepthBadge } from '@/hooks/useDepthBadge';

describe('Supplychain remainder — tier caption', () => {
  it('declares REAL_FREE and the chip names the workspace, not "static"', () => {
    const m = getLensManifest('supplychain');
    expect(m?.dataTier).toBe('REAL_FREE');
    const badge = renderHook(() => useDepthBadge('supplychain')).result.current;
    expect(badge?.label).toBe('Real');
    expect(badge?.caption).toMatch(/saved to your account/);
    expect(badge?.caption).not.toMatch(/static/);
  });
});
