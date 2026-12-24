// Pins the Lab header depth chip. Lab records are the user's own
// persisted notebook/protocols/stock/plates/runs/constructs
// (server/domains/lab.js), so the chip must not read
// "Simulated · Not real data" (Ramaj, 2026-12-23).
import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { getLensManifest } from '@/lib/lenses/manifest';
import { useDepthBadge } from '@/hooks/useDepthBadge';

describe('Lab depth badge', () => {
  it('Lab is on the real workspace tier, not SIM_GRADE_A', () => {
    expect(getLensManifest('lab')?.dataTier).toBe('REAL_WORKSPACE');
  });

  it('the header chip reads "Workspace" and never claims "Not real data"', () => {
    const lab = renderHook(() => useDepthBadge('lab')).result.current;
    expect(lab?.label).toBe('Workspace');
    expect(lab?.label).not.toBe('Simulated');
    expect(lab?.caption).not.toMatch(/Not real data/);
  });

  it('lenses that really are simulations keep the Simulated chip', () => {
    expect(getLensManifest('sim')?.dataTier).toBe('SIM_GRADE_A');
    expect(renderHook(() => useDepthBadge('sim')).result.current?.label).toBe('Simulated');
  });
});
