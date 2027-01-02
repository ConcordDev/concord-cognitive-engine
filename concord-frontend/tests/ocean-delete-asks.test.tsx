/// <reference types="@testing-library/jest-dom/vitest" />
// Ocean Tide Staff — deletes ask on the page first; Keep cancels.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { TideStaff } from '@/components/ocean/TideStaff';

const BOARD = {
  spots: [{ id: 'sp1', name: 'North Jetty', kind: 'surf', lat: null, lon: null, stationId: null, notes: '', sessionCount: 0 }],
  sessions: [], alerts: [], byKind: {}, avgRating: null, ratedCount: 0, aisConfigured: false,
  counts: { spots: 1, sessions: 0, alerts: 0, alertsEnabled: 0 },
  note: 'Choose a NOAA station.',
};
const deletes = () => lensRun.mock.calls.filter(([s]) => s?.action === 'spot-delete');

beforeEach(() => {
  localStorage.clear();
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: any) =>
    spec.action === 'staff-board' ? { data: { ok: true, result: BOARD } } : { data: { ok: true, result: { note: 'Done.', board: BOARD } } });
});

describe('Tide Staff deletes', () => {
  it('a spot delete asks first, Keep cancels, the second press deletes', async () => {
    render(<TideStaff />);
    fireEvent.click(await screen.findByRole('button', { name: 'Logbook' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(deletes()).toHaveLength(0);
    expect(screen.getByRole('alertdialog', { name: /Delete spot “North Jetty”\?/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deletes()).toHaveLength(1));
  });
});

describe('Tide Staff units', () => {
  it('a new station starts in feet for US English', async () => {
    const lang = vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    render(<TideStaff />);
    expect(await screen.findByLabelText('Height units')).toHaveValue('english');
    lang.mockRestore();
  });
});
