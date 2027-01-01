/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * FIX-database-007 (page leg), Card Index form: the six room buttons
 * meet the 40px platform tap-target floor (min-h-11 = 44px). The old
 * 10-tab nav is superseded by The Card Index rooms (approved look
 * 2026-12-22 17:54 ET); the floor assertion carries over.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  lensRun: async () => ({ data: { ok: true, result: {
    viewer: { signedIn: true },
    counts: { connections: 0, datasets: 0, rows: 0, schemas: 0, schemaTables: 0, relations: 0, indexes: 0, history: 0 },
    connections: [], schemas: [], history: [], advice: [],
    monitoring: { total: 0, success: 0, failed: 0, avgDurationMs: null, slow: [], byDay: [], lastRunAt: null },
  } } }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { username: 'alex' } }),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, insights: [], alerts: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import DatabaseLensPage from '@/app/lenses/database/page';

describe('FIX-database-007 — Card Index room targets', () => {
  it('every room button carries the 44px floor class', async () => {
    render(<DatabaseLensPage />);
    await screen.findByRole('button', { name: 'Run query' });
    const nav = screen.getByRole('navigation', { name: 'Database rooms' });
    const buttons = Array.from(nav.querySelectorAll('button'));
    expect(buttons.length).toBe(7);
    for (const b of buttons) {
      expect(b.className).toContain('min-h-11');
    }
  });
});
