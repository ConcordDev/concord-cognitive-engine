/**
 * Database page contract after The Card Index redesign (approved
 * maintainer 2026-12-22 17:54 ET): the old "Ask the data" greeting and
 * 10-tab DBeaver shell are superseded by the catalogue-drawer rooms.
 * This pins the page shell carrying the Card Index subtitle and
 * mounting the CardIndex component (board mocked at lensRun).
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
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children, crumb, subtitle }: { children: React.ReactNode; crumb: string; subtitle?: string }) => (
    <div><h1>{crumb}</h1><p>{subtitle}</p>{children}</div>
  ),
}));

import DatabaseLensPage from '@/app/lenses/database/page';

describe('Database Card Index page shell', () => {
  it('carries the Card Index subtitle and rooms, no Ask-the-data greeting', async () => {
    render(<DatabaseLensPage />);
    expect(screen.getByText(/The Card Index — catalogue drawers/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('Ask the data');
    await screen.findByRole('button', { name: 'Run query' });
    for (const room of ['Query', 'Tables', 'Schema map', 'Indexes', 'Monitoring', 'History']) {
      expect(screen.getAllByRole('button', { name: room })).toHaveLength(1);
    }
  });
});
