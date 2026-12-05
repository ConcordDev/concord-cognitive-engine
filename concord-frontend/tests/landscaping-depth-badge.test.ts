// Pins the Landscaping declaration after the Pair 2 draw-2
// declaration/pill leg. The lens declared SIM_GRADE_A
// ("Simulated. Not real data.") over a probe-live substrate
// (per-user records persist; Trefle search, GBIF feed and
// Open-Meteo climate are live), and the feed button credited
// no provider while the search pill credited Trefle — the
// manifest and server registry now declare REAL_LIVE, the
// depth override labels it "Live" with the scoped caption
// naming both plant-data providers, and the feed button
// names GBIF. A still-simulated sibling (welding) is the
// control.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderHook } from '@testing-library/react';
import { getLensManifest } from '@/lib/lenses/manifest';
import { useDepthBadge } from '@/hooks/useDepthBadge';

const m = getLensManifest('landscaping');

describe('Landscaping manifest honesty', () => {
  it('is on the live tier with a "Live" chip, not Simulated', () => {
    expect(m?.dataTier).toBe('REAL_LIVE');
    const badge = renderHook(() => useDepthBadge('landscaping')).result.current;
    expect(badge?.label).toBe('Live');
    expect(badge?.caption).toMatch(/species search from Trefle/);
    expect(badge?.caption).toMatch(/species feed from GBIF/);
    expect(badge?.caption).not.toMatch(/Not real data/);
  });

  it('the server integration registry agrees (REAL_LIVE, liveFromSubstrate)', () => {
    const src = readFileSync(join(__dirname, '../../server/lib/integration-registry.js'), 'utf8');
    expect(src).toMatch(/landscaping:\s*\{\s*tier: TIER\.REAL_LIVE, liveFromSubstrate: true/);
  });

  it('the feed button names its provider (GBIF), distinct from the Trefle search pill', () => {
    const page = readFileSync(join(__dirname, '../app/lenses/landscaping/page.tsx'), 'utf8');
    expect(page).toMatch(/label="GBIF plant species feed"/);
  });

  it('control: a sibling trades lens keeps its own declaration (welding)', () => {
    const w = getLensManifest('welding');
    expect(w?.dataTier).not.toBe('REAL_LIVE');
    const badge = renderHook(() => useDepthBadge('welding')).result.current;
    expect(badge?.label).not.toBe('Live');
  });
});
