// ethics-batch1-repairs.test.tsx — Pair 2 Batch 1, Ethics (B11).
//
// F3 — a saved analysis renders each framework's verdict TEXT (its
// rule and the numbers it applied), not bars and composites alone.
// F4 — a tied matrix renders "Tie: A · B", never "Winner: A".
// F5 — the matrix form refuses a blank rating in words and does
// not call the macro (the blank used to be coerced to a numeric 0
// and manufacture the tie F4 then awarded).
// F7 — a decided review's card carries "Archive as case", wired to
// archiveCase with the review's own content + sourceReviewId.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRun(...args) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => React.createElement('div', { 'data-testid': 'chartkit' }) }));

import { DecisionToolkit } from '@/components/ethics/DecisionToolkit';

function ok(result: unknown) {
  return { data: { ok: true, result, error: null } };
}

const ANALYSIS = {
  id: 'mfa_1', dilemma: 'Trolley?', conflicted: [], createdAt: '2026-12-02T12:00:00.000Z', recommended: 'Pull the lever',
  options: [
    {
      name: 'Pull the lever', description: 'Pull.', benefit: 80, harm: 20, composite: 60, agreement: 'mild-disagreement',
      scores: { utilitarian: 80, deontological: 42, virtue: 58 },
      reasoning: {
        utilitarian: 'Net welfare decides: benefit 80 − harm 20 → 80 (50 + (benefit − harm) / 2).',
        deontological: 'This option acts: harm it inflicts (20) weighs against duty at the full rate (× 0.4 → −8); no duty keywords in the option\'s text → 42.',
        virtue: 'Character: the option does more good than harm (+8); virtue keywords +0/−0 → 58.',
      },
    },
  ],
};

const TIE_MATRIX = {
  id: 'mtx_1', title: 'PR2ETH tie', createdAt: '2026-12-02T12:00:00.000Z', winner: null, tie: ['Option A', 'Option B'],
  criteria: [{ name: 'Care', weight: 0.5 }, { name: 'Cost', weight: 0.5 }],
  options: [
    { name: 'Option A', total: 5, percent: 50, breakdown: [{ criterion: 'Care', raw: 5, weighted: 2.5 }, { criterion: 'Cost', raw: 5, weighted: 2.5 }] },
    { name: 'Option B', total: 5, percent: 50, breakdown: [{ criterion: 'Care', raw: 5, weighted: 2.5 }, { criterion: 'Cost', raw: 5, weighted: 2.5 }] },
  ],
};

const DECIDED_REVIEW = {
  id: 'rev_1', title: 'Archive probe', dilemma: 'Should the archive control exist?', options: [], status: 'decided',
  submittedBy: 'u1', opinions: [], createdAt: '2026-12-02T12:00:00.000Z', updatedAt: '2026-12-02T12:05:00.000Z',
  verdict: { decision: 'Yes — archive from the card.', rationale: 'Keeps decided reviews searchable.', tally: { approve: 1, reject: 0, amend: 0, abstain: 0 }, decidedBy: 'u1', decidedAt: '2026-12-02T12:05:00.000Z' },
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, name: string) => {
    switch (name) {
      case 'listMultiFramework': return ok({ analyses: [ANALYSIS] });
      case 'listStakeholderMaps': return ok({ maps: [] });
      case 'listDecisionMatrices': return ok({ matrices: [TIE_MATRIX] });
      case 'listBiasChecklists': return ok({ checklists: [] });
      case 'listReviews': return ok({ reviews: [DECIDED_REVIEW] });
      case 'searchCases': return ok({ cases: [], total: 0, allTags: [] });
      case 'archiveCase': return ok({ id: 'case_1' });
      default: return ok({});
    }
  });
});

describe('F3 — per-framework verdict text renders', () => {
  it('shows each lens\'s reasoning under the option', async () => {
    render(<DecisionToolkit />);
    expect(await screen.findByText(/Net welfare decides: benefit 80/)).toBeTruthy();
    expect(screen.getByText(/This option acts: harm it inflicts/)).toBeTruthy();
  });
});

describe('F4 — a tied matrix is labelled a tie', () => {
  it('renders Tie, not Winner', async () => {
    render(<DecisionToolkit />);
    fireEvent.click(await screen.findByRole('button', { name: /Decision Matrix/ }));
    expect(await screen.findByText('Tie: Option A · Option B')).toBeTruthy();
    expect(screen.queryByText(/Winner:/)).toBeNull();
  });
});

describe('F5 — the form refuses a blank rating in words', () => {
  it('names the missing rating and does not call decisionMatrix', async () => {
    render(<DecisionToolkit />);
    fireEvent.click(await screen.findByRole('button', { name: /Decision Matrix/ }));
    await screen.findByText('Tie: Option A · Option B');
    const critInputs = screen.getAllByPlaceholderText('Criterion name');
    fireEvent.change(critInputs[0], { target: { value: 'Care' } });
    fireEvent.change(critInputs[1], { target: { value: 'Cost' } });
    fireEvent.change(screen.getByPlaceholderText('Option 1 name'), { target: { value: 'Option A' } });
    const scoreInputs = screen.getAllByPlaceholderText('0-10');
    fireEvent.change(scoreInputs[0], { target: { value: '10' } });
    // Cost left blank on purpose.
    fireEvent.click(screen.getByRole('button', { name: /Score Matrix/ }));
    expect(await screen.findByText(/has no Cost rating — a blank rating is not a 0/)).toBeTruthy();
    expect(lensRun.mock.calls.filter((c) => c[1] === 'decisionMatrix')).toHaveLength(0);
  });
});

describe('F7 — the decided review carries Archive as case', () => {
  it('archives with the review content + sourceReviewId, then shows the archived state', async () => {
    render(<DecisionToolkit />);
    fireEvent.click(await screen.findByRole('button', { name: /Ethics Review/ }));
    const btn = await screen.findByRole('button', { name: /Archive as case/ });
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByText(/Archived to the Case Library/)).toBeTruthy());
    const callArgs = lensRun.mock.calls.find((c) => c[1] === 'archiveCase');
    expect(callArgs?.[2]).toMatchObject({ title: 'Archive probe', resolution: 'Yes — archive from the card.', sourceReviewId: 'rev_1' });
  });
});
