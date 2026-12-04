// Pull-7 FE pin (CB-1451 REOPENED slice, B7):
//  - FIX-law-005: the Billing Calculator's headline Billable hours tile
//    shows the EXACT total (3.75), not the shared compact formatter's
//    integer rounding ('4'). On pristine bytes the tile renders '4'
//    and no '3.75' appears, so the leg fails there.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

const RESULT = {
  totals: { billableHours: 3.75, nonBillableHours: 0, totalHours: 3.75, subtotal: 375, discount: 0, afterDiscount: 375, tax: 0, grandTotal: 375, entryCount: 1 },
  attorneyBreakdown: [],
  categoryBreakdown: [],
  monthlyBreakdown: [],
};
vi.mock('@/hooks/useMacroDispatchFeedback', () => ({
  useMacroDispatchFeedback: () => ({ status: 'done', error: null, result: RESULT, dispatch: vi.fn(() => Promise.resolve()) }),
}));

import { BillingCalculator } from '@/components/law/BillingCalculator';

describe('FIX-law-005 — Billable hours headline is exact', () => {
  it('renders 3.75 in the Billable hours tile, not the rounded 4', () => {
    render(<BillingCalculator />);
    expect(screen.getByText('Billable hours')).toBeTruthy();
    expect(screen.getByText('3.75')).toBeTruthy();
    expect(screen.queryByText('4')).toBeNull();
  });
});
