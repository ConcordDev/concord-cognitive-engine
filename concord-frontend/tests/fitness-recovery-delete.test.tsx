/**
 * FIX-fitness-009 — a logged sleep/HRV entry had no remove control.
 *
 * The Sleep & recovery panel could log an entry but never remove one:
 * no recovery-delete action existed and the panel listed no rows at
 * all. The cure lists every logged day as a row with a confirm remove
 * (server fitness.recovery-delete, by date, scoped to the caller).
 *
 * Pins:
 *   1. Logged entries render as rows (date, sleep, HRV) with a remove
 *      control; a manual entry carries a "Manual" badge.
 *   2. Arming + confirming the remove calls fitness.recovery-delete
 *      with that date, refreshes, and the row stays gone.
 *   3. Cancelling the armed confirm calls no delete and keeps the row.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  apiHelpers: { lens: { runDomain: vi.fn() } },
  api: { post: vi.fn(() => Promise.resolve({ data: { ok: true } })) },
}));

import { SleepRecovery } from '@/components/fitness/SleepRecovery';

function day(date: string, sleep: number, hrv: number, source: string) {
  return {
    date,
    recoveryScore: 80,
    sleepDurationHours: sleep,
    sleepQualityPct: 85,
    restingHr: 58,
    hrv,
    strainYesterday: 12,
    raw: { source },
  };
}

describe('SleepRecovery remove control (FIX-fitness-009)', () => {
  let days: ReturnType<typeof day>[];

  beforeEach(() => {
    vi.clearAllMocks();
    days = [day('2026-12-07', 6, 50, 'device'), day('2026-12-08', 7.5, 62, 'manual')];
    lensRunMock.mockImplementation(async ({ action, input }: { action: string; input?: Record<string, unknown> }) => {
      if (action === 'recovery-history') {
        return { data: { ok: true, result: { days } } };
      }
      if (action === 'recovery-delete') {
        const date = String(input?.date || '');
        days = days.filter((d) => d.date !== date);
        return { data: { ok: true, result: { deleted: date } } };
      }
      return { data: { ok: false, error: 'unknown action' } };
    });
  });

  it('lists logged entries as rows with a remove control and a Manual badge', async () => {
    render(<SleepRecovery />);
    await waitFor(() => expect(screen.getByText('Logged entries')).toBeTruthy());
    // The date appears twice (the row + the 14-day chart's end label),
    // so the row itself is pinned by its unique remove control.
    expect(screen.getByLabelText('Delete recovery entry 2026-12-08')).toBeTruthy();
    expect(screen.getByLabelText('Delete recovery entry 2026-12-07')).toBeTruthy();
    expect(screen.getByText('Manual')).toBeTruthy();
    expect(screen.getAllByText('2026-12-08').length).toBeGreaterThanOrEqual(1);
  });

  it('arming + confirming removes the entry and it stays gone after refresh', async () => {
    render(<SleepRecovery />);
    await waitFor(() => expect(screen.getByLabelText('Delete recovery entry 2026-12-08')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Delete recovery entry 2026-12-08'));
    fireEvent.click(screen.getByLabelText('Confirm delete'));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'fitness', action: 'recovery-delete', input: { date: '2026-12-08' } }),
    ));
    await waitFor(() => expect(screen.queryByLabelText('Delete recovery entry 2026-12-08')).toBeNull());
    expect(screen.getByLabelText('Delete recovery entry 2026-12-07')).toBeTruthy();
  });

  it('cancelling the armed confirm calls no delete and keeps the row', async () => {
    render(<SleepRecovery />);
    await waitFor(() => expect(screen.getByLabelText('Delete recovery entry 2026-12-08')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Delete recovery entry 2026-12-08'));
    fireEvent.click(screen.getByLabelText('Cancel delete'));
    expect(lensRunMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'recovery-delete' }),
    );
    expect(screen.getByLabelText('Delete recovery entry 2026-12-08')).toBeTruthy();
  });
});
