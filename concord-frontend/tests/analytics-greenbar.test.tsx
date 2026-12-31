/// <reference types="@testing-library/jest-dom/vitest" />
// Analytics The Green-Bar (approved look 2026-12-22 09:07 ET).
// Rooms once, sheet numbers from server run, stamp only after
// identical re-run, local-folder honesty, no invented concept data.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { GreenBar } from '@/components/analytics/GreenBar';

const RUN = {
  id: 'run1', at: '2026-12-24T12:00:00.000Z', table: 'sale TEST', procedure: 'ttest',
  params: { table: 'sale TEST', procedure: 'ttest', valueKey: 'value', groupKey: 'group', groupA: 'A', groupB: 'B', seed: 42 },
  seed: 42, n: 6, tableRows: 6, excluded: 0,
  inputHash: 'a'.repeat(64), reproducedCount: 0, lastReproducedAt: null, history: [],
  summary: 'B − A = 10 (83.333333% vs A); Welch t(4) = 6.123724, p = 0.003602.',
  result: {
    groups: [
      { label: 'A', n: 3, mean: 12, sd: 2, se: 1.154701 },
      { label: 'B', n: 3, mean: 22, sd: 2, se: 1.154701 },
    ],
    diff: 10, pctDiffVsA: 83.333333, seDiff: 1.632993, t: 6.123724, df: 4, p: 0.003602,
    ci95: [5.466, 14.534], bootstrapCi95: [6, 14], bootstrapResamples: 2000,
    method: 'Welch two-sample t-test (unequal variances), alpha 0.05; bootstrap percentile CI from seed 42.',
    assumptions: 'Independence and approximate normality are not checked by this run.',
  },
};
const BOARD = {
  viewer: { signedIn: true },
  tables: [{
    name: 'sale TEST', rows: 6, distinctUsers: 6,
    firstAt: '2026-12-24T11:00:00.000Z', lastAt: '2026-12-24T11:05:00.000Z',
    properties: [
      { key: 'group', numericCount: 0, textCount: 6, missing: 0, topValues: [{ value: 'A', count: 3 }, { value: 'B', count: 3 }] },
      { key: 'value', numericCount: 6, textCount: 0, missing: 0, topValues: [{ value: '10', count: 1 }] },
    ],
  }],
  runs: [RUN], dashboards: [], funnels: [], cohorts: [], alerts: [],
  counts: { totalEvents: 6, tables: 1, runs: 1, dashboards: 0, funnels: 0, cohorts: 0, alerts: 0, firingAlerts: 0, distinctUsers: 6 },
  note: 'Tables are your tracked events.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (...args: unknown[]) => {
    const action = args[1] as string;
    if (action === 'greenbar-board') return { data: { ok: true, result: BOARD } };
    if (action === 'local-status') return { data: { ok: true, result: { bound: false, lensId: 'analytics' } } };
    if (action === 'event-list') return { data: { ok: true, result: { events: [], total: 6 } } };
    if (action === 'greenbar-rerun') {
      const reproduced = { ...RUN, reproducedCount: 1, lastReproducedAt: '2026-12-24T12:05:00.000Z',
        history: [{ at: '2026-12-24T12:05:00.000Z', reproduced: true, n: 6, excluded: 0, inputHash: RUN.inputHash, summary: RUN.summary, diff: [] }] };
      return { data: { ok: true, result: { run: reproduced, reproduced: true, diff: [],
        board: { ...BOARD, runs: [reproduced] },
        note: 'REPRODUCED — same table, procedure and seed 42 returned identical numbers.' } } };
    }
    return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
  });
});

describe('analytics green-bar', () => {
  it('rooms once, table inventory reconciles, local honesty, no concept inventions', async () => {
    render(<GreenBar />);
    await screen.findByText(/Tables \(1\)/);
    for (const tab of ['Tables', 'Procedures', 'Results', 'Reports', 'Reproduce']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByText(/6 rows · 6 distinct ids/)).toBeTruthy();
    expect(screen.getByText(/Local folder: not bound yet/)).toBeTruthy();
    expect(screen.getByText(/raw rows never leave your computer/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/sales_q3|412 rows|14 MAY|1,284/);
  });

  it('sheet prints server numbers; stamp only after identical re-run', async () => {
    render(<GreenBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Results' }));
    expect(await screen.findByText(/PROC TTEST · TABLE sale TEST · N = 6/)).toBeTruthy();
    expect(screen.getByText(/DIFFERENCE \(B − A\) = 10/)).toBeTruthy();
    expect(screen.getByText(/not checked by this run/)).toBeTruthy();
    expect(screen.queryByLabelText('Reproduced stamp')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Re-run to reproduce' }));
    expect(await screen.findByLabelText('Reproduced stamp')).toBeTruthy();
    expect(screen.getAllByText(/REPRODUCED/).length).toBeGreaterThan(0);
  });

  it('invalid seed refused in plain words, never coerced to 42', async () => {
    render(<GreenBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Procedures' }));
    fireEvent.change(await screen.findByLabelText('Seed'), { target: { value: '42abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run procedure' }));
    expect(await screen.findByText(/Seed must be a whole number/)).toBeTruthy();
    expect(lensRun.mock.calls.some((c) => c[1] === 'greenbar-run')).toBe(false);
  });

  it('infinite t prints infinite, not undefined; export claim scoped to names', async () => {
    const infRun = { ...RUN, summary: 'B − A = 4 (80% vs A); Welch t(2) = ∞ (infinite: both groups constant but different, zero standard error), p = 0.',
      result: { ...RUN.result, t: 'Infinity', p: 0, diff: 4, pctDiffVsA: 80, seDiff: 0, df: 2 } };
    lensRun.mockImplementation(async (...args: unknown[]) => {
      const action = args[1] as string;
      if (action === 'greenbar-board') return { data: { ok: true, result: { ...BOARD, runs: [infRun] } } };
      if (action === 'local-status') return { data: { ok: true, result: { bound: false, lensId: 'analytics' } } };
      if (action === 'event-list') return { data: { ok: true, result: { events: [], total: 6 } } };
      return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
    });
    render(<GreenBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Results' }));
    expect(await screen.findByText(/WELCH t \(2\) = ∞ \(infinite\)/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/WELCH t \(2\) = undefined/);
    fireEvent.click(screen.getByRole('button', { name: 'Reports' }));
    expect(await screen.findByText(/Table names and property keys you chose travel verbatim/)).toBeTruthy();
  });

  it('procedures room offers t-test/regression/ANOVA with seed', async () => {
    render(<GreenBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Procedures' }));
    expect(await screen.findByRole('radio', { name: /t-test/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /ANOVA/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Regression/ })).toBeTruthy();
    expect((screen.getByLabelText('Seed') as HTMLInputElement).value).toBe('42');
    expect(screen.getByRole('button', { name: 'Run procedure' })).toBeTruthy();
  });
});
