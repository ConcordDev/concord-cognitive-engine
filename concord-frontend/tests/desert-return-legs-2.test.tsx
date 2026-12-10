/**
 * Desert return legs, second set (R4 re-walk on GB-1789):
 *  - F-cycle-5: the field water-budget loss carried an unstated
 *    coefficient (375,000 m³/yr from 2000 mm evaporation over 100 ha
 *    is 375 mm effective, capped at 1.5× rainfall). The surface now
 *    shows the derivation (lossBasis).
 *  - F-cycle-6 reduced: incident and kit deletes still fired
 *    unconfirmed; they now use the platform two-step confirm.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/lens-primitives/CalcPanel', () => ({
  CalcPanel: (props: { renderResults?: (w: unknown, h: unknown) => React.ReactNode }) => (
    <div>{props.renderResults?.({
      netBalance: '-125000 m³/year', aridity: 'arid',
      waterInflow: '250000 m³/year', waterLoss: '375000 m³/year',
      effectiveEvaporation: '375 mm',
      lossBasis: 'Loss uses effective evaporation 375 mm, capped at 1.5× rainfall (250 mm); potential evaporation 2000 mm exceeds what the rainfall can supply.',
      irrigationNeeded: '125000 m³/year supplemental water required',
    }, null)}</div>
  ),
}));

import { DesertFieldCalcPanel } from '@/components/desert/DesertFieldCalcPanel';
import { IncidentReportPanel } from '@/components/desert/IncidentReportPanel';
import { SurvivalKit } from '@/components/desert/SurvivalKit';

const INCIDENT = {
  id: 'inc_1', category: 'washed_out_crossing', severity: 'high',
  description: 'Culvert washed out', status: 'open', lat: 25, lng: 30,
  reportedAt: '2026-12-04T00:00:00.000Z', createdAt: '2026-12-04T00:00:00.000Z',
};
const KIT = {
  id: 'kit_1', name: 'Sahara kit', teamSize: 2, days: 3,
  items: [], stats: { total: 0, packed: 0, packedPercent: 0, criticalMissing: 0 },
};

function ok(result: unknown) {
  return { data: { ok: true, result } };
}

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (_domain: string, action: string) => {
    switch (action) {
      case 'incidentList': return ok({ incidents: [INCIDENT], count: 1, byStatus: { open: 1 }, bySeverity: { high: 1 } });
      case 'kitList': return ok({ kits: [KIT] });
      default: return ok({});
    }
  });
});

describe('desert return legs 2', () => {
  it('F-cycle-5: water budget shows the loss derivation', () => {
    render(<DesertFieldCalcPanel />);
    expect(screen.getByText(/capped at 1\.5× rainfall/)).toBeTruthy();
  });

  it('F-cycle-6: incident delete arms first, fires only on confirm', async () => {
    render(<IncidentReportPanel />);
    const arm = await screen.findByLabelText('Delete incident inc_1');
    fireEvent.click(arm);
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'incidentDelete')).toBe(false);
    const confirm = await screen.findByLabelText('Confirm delete incident inc_1');
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'incidentDelete')).toBe(true);
    });
  });

  it('F-cycle-6: kit delete arms first, fires only on confirm', async () => {
    render(<SurvivalKit />);
    const kitRows = await screen.findAllByText(/Sahara kit/);
    fireEvent.click(kitRows[0]);
    const arm = await screen.findByLabelText('Delete kit');
    fireEvent.click(arm);
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'kitDelete')).toBe(false);
    const confirm = await screen.findByLabelText('Confirm delete kit');
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'kitDelete')).toBe(true);
    });
  });
});
