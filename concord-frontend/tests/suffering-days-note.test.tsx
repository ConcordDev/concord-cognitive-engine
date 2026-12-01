/**
 * Suffering ROI Planner Days-to-implement note (FIX-suffering-010 —
 * CB-1451 W5).
 *
 * The Intervention ROI Planner's "Days to implement" field declared
 * min/max in markup but spoke no bound: a huge value (999999999) sat
 * in the field silently — the number input's own serialization even
 * rounded it to 1000000000 — with "Design & Rank" enabled, while the
 * server's GB-1539 refusal (checkDuration: "timeToImplement must be
 * between 0 and 3650 days (10 years)") spoke only at submit. The
 * field now names the bound in the guard's words whenever the value
 * is out of range, and Design & Rank is blocked while any candidate
 * is invalid — the server refusal stands as backstop.
 *
 * Pristine control: on the pre-fix panel the first leg fails — no
 * note renders and the button stays enabled.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async () => ({
  data: {
    ok: true,
    result: {
      totalCauses: 1, totalInterventions: 1,
      rankedInterventions: [], topRecommendations: [],
      topRecommendationsCost: 0, topRecommendationsImpact: 0,
      uncoveredCauses: [], minimumCoverSet: [], coverageGap: 0, overallCoverage: 0,
    },
  },
}));

vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRun(...a),
  api: { post: vi.fn(async () => ({ data: {} })), get: vi.fn(async () => ({ data: {} })) },
}));

import { InterventionPlanner } from '@/components/suffering/InterventionPlanner';

const NOTE = 'Days to implement must be between 0 and 3650 days (10 years).';

function fillRow() {
  const cause = screen.getAllByPlaceholderText(/cause description/i)[0];
  if (cause) fireEvent.change(cause, { target: { value: 'FIX-suffering-010 test cause' } });
  fireEvent.change(screen.getByPlaceholderText('Intervention description'), { target: { value: 'FIX-suffering-010 test intervention' } });
  return screen.getByTitle('Days to implement') as HTMLInputElement;
}

describe('FIX-suffering-010 — the Days bound is spoken at the field', () => {
  it('a huge Days value shows the guard\u2019s words at the field and blocks Design & Rank', () => {
    render(<InterventionPlanner onTracked={() => {}} />);
    const days = fillRow();
    fireEvent.change(days, { target: { value: '999999999' } });
    expect(screen.getByText(NOTE)).toBeTruthy();
    const btn = screen.getByRole('button', { name: /Design & Rank/ }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    // Even a forced click cannot run the design with the invalid value.
    fireEvent.click(btn);
    expect(lensRun.mock.calls.some((c) => c[1] === 'interventionDesign')).toBe(false);
  });

  it('a valid Days value shows no note and Design & Rank runs with it', async () => {
    render(<InterventionPlanner onTracked={() => {}} />);
    const days = fillRow();
    expect((days as HTMLInputElement).value).toBe('30');
    expect(screen.queryByText(NOTE)).toBeNull();
    const btn = screen.getByRole('button', { name: /Design & Rank/ }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    const call = lensRun.mock.calls.find((c) => c[1] === 'interventionDesign');
    expect(call).toBeTruthy();
    const input = (call as unknown[])[2] as { interventions: Array<{ timeToImplement: number }> };
    expect(input.interventions[0].timeToImplement).toBe(30);
  });
});
