/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { RFPlanner } from './RFPlanner';

// TC-F1 (Pair 3 batch 1, Review 5 finding): the computed SLA output did
// not persist across tab switches — compute on Outages / SLA, switch
// away, return, and the view stood uncomputed, because the result lived
// in useState inside the conditionally-mounted OutagesTab. The compute
// state now lives in RFPlanner, which stays mounted across switches.
// This pin drives the real component: compute once, switch away, switch
// back — the report must still be on screen and slaReport must have run
// exactly once.

const lensRunMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/components/viz', () => ({
  ChartKit: () => <div data-testid="cap-chart" />,
  TimelineView: () => null,
  TreeDiagram: () => null,
  MapView: () => null,
}));

function ok(result: unknown) {
  return { data: { ok: true, result, error: null } };
}

const SLA = {
  windowDays: 30, slaTargetPercent: 99.9, availabilityPercent: 99.95,
  downtimeHours: 0.36, openDowntimeHours: 0, incidents: 2, openIncidents: 0,
  mttrHours: 0.18, slaMet: true, breachBudgetHours: 0,
  bySeverity: [{ severity: 'minor', count: 2 }],
};

describe('TC-F1 SLA report persists across tab switches', () => {
  beforeEach(() => {
    lensRunMock.mockReset();
    lensRunMock.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'towerList') return ok({ towers: [] });
      if (action === 'spectrumList') return ok({ allocations: [] });
      if (action === 'outageList') return ok({ outages: [] });
      if (action === 'slaReport') return ok(SLA);
      return ok(null);
    });
  });

  it('keeps the computed report (and its inputs) after switching away and back', async () => {
    const { rerender } = render(<RFPlanner tab="outages" />);
    const compute = await screen.findByRole('button', { name: /Compute SLA/i });
    await waitFor(() => expect(compute).toBeEnabled());
    // Change the window input so the pin also covers input persistence.
    fireEvent.change(screen.getByLabelText(/SLA window/i), { target: { value: '7' } });
    fireEvent.click(compute);
    await waitFor(() => expect(screen.getByText('99.95%')).toBeInTheDocument());
    expect(screen.getByText(/SLA met/)).toBeInTheDocument();

    rerender(<RFPlanner tab="sites" />);
    rerender(<RFPlanner tab="outages" />);

    await waitFor(() => expect(screen.getByText('99.95%')).toBeInTheDocument());
    expect(screen.getByText(/SLA met/)).toBeInTheDocument();
    expect((screen.getByLabelText(/SLA window/i) as HTMLInputElement).value).toBe('7');
    const slaCalls = lensRunMock.mock.calls.filter((c) => c[1] === 'slaReport');
    expect(slaCalls).toHaveLength(1);
  });
});
