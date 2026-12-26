/// <reference types="@testing-library/jest-dom/vitest" />
/** Mining with no site opens on "Register your first site", not four zero counters. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

let sites: unknown[] = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: async (_d: string, name: string) => ({
    data: { ok: true, result: name === 'site-list' ? { sites } : { sites: sites.length, active: sites.length, totalProduction: 0, incidents: 0, seriousIncidents: 0 } },
  }),
}));

import { MineSiteManager } from '@/components/mining/MineSiteManager';

describe('Mining first screen', () => {
  beforeEach(() => { sites = []; });

  it('with no site, asks for the first one and shows no counters', async () => {
    render(<MineSiteManager />);
    expect(await screen.findByTestId('mining-first-site')).toHaveTextContent('Register your first site');
    expect(screen.queryByText('Serious incidents')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add site' })).toBeInTheDocument();
  });

  it('with a site, shows the counters in one row with a clear label', async () => {
    sites = [{ id: 's1', name: 'North Pit', kind: 'open-pit', commodity: 'copper', status: 'active', productionTonnes: 0, incidents: [], incidentCount: 0 }];
    render(<MineSiteManager />);
    expect(await screen.findByText('Serious incidents')).toBeInTheDocument();
    expect(screen.queryByTestId('mining-first-site')).toBeNull();
  });
});
