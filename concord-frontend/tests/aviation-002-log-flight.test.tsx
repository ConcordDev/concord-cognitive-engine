/**
 * FIX-aviation-002 leg 1: Log flight with an empty Fleet silently no-ops.
 * The add() guard returned early when any required field was missing —
 * including the aircraft, which has no selectable value while the Fleet
 * is empty — with no entry, no error and no confirmation. A complete
 * form (KSQL→KPAO, 1.5h, VFR) vanished into silence; the identical entry
 * logged fine once a Fleet aircraft was selected.
 *
 * Pin: with an empty Fleet, Log flight refuses with a visible error naming
 * the missing aircraft and never calls logbook-add; with an aircraft
 * selected the same form logs. Fails on the pre-fix build, which shows
 * nothing and calls nothing.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { LogbookPanel } from '@/components/aviation/LogbookPanel';

function mockFleet(aircraft: Array<{ id: string; tail: string }>) {
  lensRunMock.mockImplementation(async (_opts: { domain: string; action: string }) => {
    const { domain, action } = _opts as { domain: string; action: string };
    if (domain === 'aviation' && action === 'logbook-list') return { data: { result: { entries: [] } } };
    if (domain === 'aviation' && action === 'logbook-totals') return { data: { result: { totalHours: 0, pic: 0, sic: 0, crossCountry: 0, night: 0, instrument: 0, simulated: 0, totalFlights: 0, totalLandings: 0, nightLandings: 0 } } };
    if (domain === 'aviation' && action === 'aircraft-list') return { data: { result: { aircraft } } };
    if (domain === 'aviation' && action === 'logbook-add') return { data: { result: { entry: { id: 'log_1' } } } };
    return { data: { result: {} } };
  });
}

async function fillFlightForm() {
  fireEvent.change(screen.getByPlaceholderText('From ICAO'), { target: { value: 'KSQL' } });
  fireEvent.change(screen.getByPlaceholderText('To ICAO'), { target: { value: 'KPAO' } });
  fireEvent.change(screen.getByPlaceholderText('Total hrs'), { target: { value: '1.5' } });
  fireEvent.change(screen.getByPlaceholderText('PIC hrs'), { target: { value: '1.5' } });
}

function logFlightCalls() {
  return lensRunMock.mock.calls.filter((c) => (c[0] as { action: string }).action === 'logbook-add');
}

describe('Aviation Log flight with an empty Fleet (FIX-aviation-002 leg 1)', () => {
  beforeEach(() => { lensRunMock.mockReset(); });

  it('refuses with a visible aircraft error and logs nothing', async () => {
    mockFleet([]);
    render(<LogbookPanel />);
    await screen.findByText('No logbook entries yet.');
    await fillFlightForm();
    fireEvent.click(screen.getByRole('button', { name: 'Log flight' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/aircraft/i);
    expect(logFlightCalls()).toHaveLength(0);
  });

  it('logs the flight once an aircraft is selected', async () => {
    mockFleet([{ id: 'ac_1', tail: 'NPR2AV' }]);
    render(<LogbookPanel />);
    await screen.findByText('No logbook entries yet.');
    const select = document.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'ac_1' } });
    await fillFlightForm();
    fireEvent.click(screen.getByRole('button', { name: 'Log flight' }));
    await waitFor(() => expect(logFlightCalls()).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names the missing field when the aircraft is chosen but From is empty', async () => {
    mockFleet([{ id: 'ac_1', tail: 'NPR2AV' }]);
    render(<LogbookPanel />);
    await screen.findByText('No logbook entries yet.');
    const select = document.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'ac_1' } });
    fireEvent.change(screen.getByPlaceholderText('To ICAO'), { target: { value: 'KPAO' } });
    fireEvent.change(screen.getByPlaceholderText('Total hrs'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log flight' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/from/i);
    expect(logFlightCalls()).toHaveLength(0);
  });
});
