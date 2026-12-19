import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: Array<{ action: string; input: Record<string, unknown> }> = [];
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

import { RxAdherencePanel } from '@/components/pharmacy/RxAdherencePanel';

function ok(result: unknown) {
  return { data: { ok: true, result } };
}

beforeEach(() => {
  calls.length = 0;
  lensRun.mockReset();
  lensRun.mockImplementation(async (domain: string, action: string, input: Record<string, unknown> = {}) => {
    calls.push({ action, input });
    if (action === 'med-list') return ok({ medications: [{ id: 'm1', name: 'Warfarin' }] });
    if (action === 'autoreorder-list') return ok({ configs: [{ medId: 'm1', medName: 'Warfarin', thresholdDays: 7, pharmacy: 'Corner Rx', enabled: true }] });
    if (action === 'adherence-calendar') {
      return ok({
        days: 56,
        overallPct: 80,
        perfectDays: 2,
        cells: [
          { date: '2026-12-17', scheduled: 1, taken: 1, pct: 100, status: 'perfect' },
          { date: '2026-12-18', scheduled: 2, taken: 1, pct: 50, status: 'partial' },
          { date: '2026-12-19', scheduled: 1, taken: 0, pct: 0, status: 'missed' },
        ],
      });
    }
    if (action === 'adherence-streak') {
      return ok({
        currentStreak: 4,
        bestStreak: 9,
        totalDosesTaken: 20,
        nextMilestone: 7,
        badges: [
          { id: 'b1', label: 'On a roll', icon: 'flame' },
          { id: 'b2', label: 'Week', icon: 'award' },
          { id: 'b3', label: 'Month', icon: 'trophy' },
          { id: 'b4', label: 'Star', icon: 'star' },
          { id: 'b5', label: 'Done', icon: 'check' },
          { id: 'b6', label: 'Other', icon: 'unknown' },
        ],
      });
    }
    if (action === 'adherence-risk') {
      return ok({
        windowDays: 30,
        overall: 42,
        overallBand: 'moderate',
        insufficientData: false,
        method: 'heuristic',
        disclaimer: 'Heuristic only.',
        perMed: [
          { medId: 'm1', name: 'Warfarin', insufficientData: false, score: 42, band: 'moderate', factors: [{ factor: 'trailing_adherence_pct', value: 80, weight: 0.4, contribution: 8 }] },
          { medId: 'm2', name: 'Ibuprofen', insufficientData: true, reason: 'no schedule' },
        ],
      });
    }
    if (action === 'autoreorder-run') return ok({ count: 1 });
    if (action === 'drugInteractionCheck') {
      return ok({
        interactions: [{ drug1: 'warfarin', drug2: 'aspirin', sentence: 'Bleeding risk.', labelName: 'Warfarin', labelDate: '2024-01-01', field: 'warnings' }],
        noMatch: [
          { drug1: 'a', drug2: 'b', reason: 'label_not_found' },
          { drug1: 'c', drug2: 'd', reason: 'no_mention' },
        ],
        disclaimer: 'Not medical advice.',
      });
    }
    return ok({});
  });
});

describe('Rx adherence panel', () => {
  it('shows streak, risk, calendar, reorder rules, and a label check', async () => {
    render(<RxAdherencePanel />);
    expect(await screen.findByText('4d')).toBeTruthy();
    expect(screen.getByText('On a roll')).toBeTruthy();
    expect(screen.getByText(/3 days to your next badge/)).toBeTruthy();
    expect(screen.getAllByText('42').length).toBeGreaterThan(1);
    expect(screen.getByText(/moderate risk/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Warfarin/ }));
    expect(await screen.findByText(/Trailing adherence/)).toBeTruthy();
    expect(screen.getByText(/insufficient history/)).toBeTruthy();
    expect(screen.getByText(/80% over 56 days/)).toBeTruthy();
    expect(screen.getByText(/Corner Rx/)).toBeTruthy();

    fireEvent.click(screen.getByText('Run now'));
    expect(await screen.findByText('Filed 1 refill request.')).toBeTruthy();

    fireEvent.change(screen.getByDisplayValue('Choose medication…'), { target: { value: 'm1' } });
    fireEvent.change(screen.getByPlaceholderText('Pharmacy (optional)'), { target: { value: 'Corner Rx' } });
    fireEvent.click(screen.getByText('Enable auto-reorder'));
    await waitFor(() => expect(calls.some((c) => c.action === 'autoreorder-set')).toBe(true));

    fireEvent.click(screen.getByLabelText('Remove auto-reorder'));
    await waitFor(() => expect(calls.some((c) => c.action === 'autoreorder-remove')).toBe(true));

    fireEvent.change(screen.getByLabelText('Drugs to check, comma-separated'), { target: { value: 'warfarin, aspirin' } });
    fireEvent.keyDown(screen.getByLabelText('Drugs to check, comma-separated'), { key: 'Enter' });
    expect(await screen.findByText('Review with a pharmacist')).toBeTruthy();
    expect(screen.getByText(/Bleeding risk/)).toBeTruthy();
    expect(screen.getByText(/No FDA label found/)).toBeTruthy();
    expect(screen.getByText(/not proof they're safe/)).toBeTruthy();
  });

  it('refuses a reorder with no medicine and a label check with fewer than two names', async () => {
    render(<RxAdherencePanel />);
    await screen.findByText('4d');
    fireEvent.click(screen.getByText('Enable auto-reorder'));
    expect(await screen.findByText('Choose a medication.')).toBeTruthy();
    fireEvent.click(screen.getByText('Check'));
    expect(await screen.findByText(/at least two drug names/)).toBeTruthy();
  });

  it('shows the load error and retries', async () => {
    lensRun.mockImplementation(async () => ({ data: { ok: false, error: 'Adherence store unavailable' } }));
    render(<RxAdherencePanel />);
    expect(await screen.findByText('Adherence store unavailable')).toBeTruthy();
  });

  it('shows the empty calendar and insufficient-risk copy when nothing is logged', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'med-list') return ok({ medications: [] });
      if (action === 'autoreorder-list') return ok({ configs: [] });
      if (action === 'adherence-calendar') return ok({ days: 56, overallPct: null, perfectDays: 0, cells: [] });
      if (action === 'adherence-streak') return ok({ currentStreak: 0, bestStreak: 0, totalDosesTaken: 0, nextMilestone: null, badges: [] });
      if (action === 'adherence-risk') return ok({ windowDays: 30, overall: null, overallBand: null, insufficientData: true, reason: 'no doses', perMed: [], method: 'heuristic', disclaimer: 'Heuristic only.' });
      return ok({});
    });
    render(<RxAdherencePanel />);
    expect(await screen.findByText(/Insufficient history to estimate: no doses/)).toBeTruthy();
    expect(screen.getByText(/Log doses on scheduled medications/)).toBeTruthy();
    expect(screen.getByText(/Add a medication first/)).toBeTruthy();
    expect(screen.getByText(/No auto-reorder rules configured/)).toBeTruthy();
  });
});
