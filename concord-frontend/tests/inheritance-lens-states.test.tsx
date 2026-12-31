/**
 * /lenses/inheritance Estate Box — loading / error+Retry / populated.
 * Mocked lensRun in the real { ok, result } macro shape.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));

import InheritancePage from '@/app/lenses/inheritance/page';

const emptyOverview = {
  honestyNote: 'Your own record. This is not legal advice. Nothing moves or is paid here.',
  documents: [], documentTotal: 0,
  laneCounts: { gathered: 0, needs_check: 0, signed: 0, stored: 0 },
  missing: [], missingCountsInLanes: false,
  assets: [], assetTotal: 0, assetsByCategory: {}, assetsAggregateBasis: 'Counts only.',
  executors: [], executorCounts: { total: 0, confirmed: 0, needsCheck: 0 },
  beneficiaries: [], beneficiaryTotal: 0,
  wishes: { versions: [], latestVersion: null, legacyVersions: [], stampBasis: 'A new version is stamped only when you record it.' },
  review: { date: null, calendarEventId: null, reminderStatus: 'none' },
  timeline: [], sealedEnvelopeSummary: null,
};
beforeEach(() => lensRun.mockReset());

describe('inheritance Estate Box states', () => {
  it('loading is role=status', async () => {
    let resolveAll: (v: unknown) => void = () => {};
    const pending = new Promise((res) => { resolveAll = res; });
    lensRun.mockImplementation((spec: any) => pending.then(() => ({
      data: { ok: true, result: spec?.action === 'box_overview' ? emptyOverview : spec?.action === 'list_notices' ? { notices: [] } : { statesCovered: [] } },
    })));
    const { getByRole, findByText } = render(<InheritancePage />);
    expect(getByRole('status').textContent).toMatch(/Opening your estate box/);
    resolveAll(null);
    expect(await findByText(/No version recorded yet/)).toBeTruthy();
  });

  it('error is role=alert with working Retry', async () => {
    let fail = true;
    lensRun.mockImplementation((spec: any) => {
      const name = spec?.action;
      if (fail) return Promise.reject(new Error('boom'));
      if (name === 'box_overview') return Promise.resolve({ data: { ok: true, result: emptyOverview } });
      if (name === 'list_notices') return Promise.resolve({ data: { ok: true, result: { notices: [] } } });
      return Promise.resolve({ data: { ok: true, result: { statesCovered: [] } } });
    });
    const { findByRole, getByText, findByText } = render(<InheritancePage />);
    expect((await findByRole('alert')).textContent).toMatch(/load your estate box/);
    fail = false;
    fireEvent.click(getByText('Retry'));
    expect(await findByText(/No version recorded yet/)).toBeTruthy();
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith(expect.objectContaining({ domain: 'inheritance', action: 'box_overview', inlineError: true })));
  });

  it('Wills: says a will written here is a draft and what makes one valid', async () => {
    // Main's d4ef2ce03 validity note, preserved in the Estate Box Wishes room.
    lensRun.mockImplementation((spec: any) => Promise.resolve({
      data: { ok: true, result: spec?.action === 'box_overview' ? emptyOverview : spec?.action === 'list_notices' ? { notices: [] } : { statesCovered: [] } },
    }));
    const { getByRole, getByTestId, queryByText, findByText } = render(<InheritancePage />);
    await findByText(/No version recorded yet/);
    fireEvent.click(getByRole('button', { name: /^Wishes$/i }));
    await waitFor(() => expect(getByTestId('will-validity-note')).toBeTruthy());
    expect(getByTestId('will-validity-note').textContent).toMatch(/draft, not a legal will.*two witnesses/);
    expect(getByRole('button', { name: 'Record wishes' })).toBeTruthy();
    expect(queryByText(/Author & activate/)).toBeNull();
  });
});
