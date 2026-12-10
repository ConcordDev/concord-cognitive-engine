/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CountyDataPanel } from '../CountyDataPanel';

// UP-F1 (Pair 3 batch 1, Review 5 finding): the HUD Income Limits panel
// rendered the median row only. HUD's documented il/data tier keys are
// il50_p1..il50_p8 / il30_pN / il80_pN (HUD USER FMR/IL API docs,
// response example for il/data/0100199999), and the server passes the
// tier objects through in that shape — but the panel's tierRows only
// recognised the pNp shape, so every tier block came back empty and
// rendered nothing. This pin feeds the panel the documented shape
// (HUD's own published example values) and asserts the full table.

const runDomainMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomainMock(...a) } },
  lensRun: vi.fn(),
}));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

function envelope(result: unknown) {
  return { data: { ok: true, result } };
}

describe('UP-F1 CountyDataPanel HUD tiers (documented il*_pN keys)', () => {
  beforeEach(() => {
    runDomainMock.mockReset();
    runDomainMock.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'census-acs-county') {
        return envelope({
          stateFips: '36', countyFips: '061', year: 2023, countyName: 'New York County, New York',
          totalPopulation: 1627788, medianHouseholdIncome: 104553, medianAge: 37.1,
          bachelorsPlusPct: 61.2, ownerOccupiedPct: 24.9, longCommutePct: 10.3,
        });
      }
      if (action === 'hud-income-limits') {
        return envelope({
          areaName: 'Montgomery, AL MSA', medianIncome: 65900, year: 2025,
          veryLowIncome50Pct: { il50_p1: 23100, il50_p2: 26400, il50_p4: 32950 },
          extremelyLowIncome30Pct: { il30_p1: 13850 },
          lowIncome80Pct: { il80_p1: 36900, il80_p8: 65350 },
        });
      }
      return envelope(null);
    });
  });

  it('renders all three tiers, not the median alone', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CountyDataPanel />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Pull county data/i }));
    await waitFor(() => expect(screen.getByText('HUD median income')).toBeInTheDocument());
    expect(screen.getByText('$65,900')).toBeInTheDocument();
    // Tier labels + household-size chips from the documented key shape.
    expect(screen.getByText('Extremely low (30% AMI)')).toBeInTheDocument();
    expect(screen.getByText('Very low (50% AMI)')).toBeInTheDocument();
    expect(screen.getByText('Low (80% AMI)')).toBeInTheDocument();
    expect(screen.getByText(/1 person \$23,100/)).toBeInTheDocument();
    expect(screen.getByText(/2 people \$26,400/)).toBeInTheDocument();
    expect(screen.getByText(/4 people \$32,950/)).toBeInTheDocument();
    expect(screen.getByText(/1 person \$13,850/)).toBeInTheDocument();
    expect(screen.getByText(/8 people \$65,350/)).toBeInTheDocument();
  });
});
