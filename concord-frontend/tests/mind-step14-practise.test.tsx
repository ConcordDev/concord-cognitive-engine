// Mind step 14: a sit counts only when logged and the server confirms; ending
// early logs nothing by itself; a sit under a minute can't be logged; logging
// twice sends one key; the pacer logs only after it finished.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const calls: Array<[string, string, Record<string, unknown>]> = [];
let logOk = true;
vi.mock('@/components/meditation/useAmbientAudio', () => ({ useAmbientAudio: () => ({ start: vi.fn(), stop: vi.fn() }) }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (d: string, a: string, p: Record<string, unknown>) => {
    calls.push([d, a, p]);
    if (a === 'pickTrack') return { data: { ok: true, result: { trackId: 't1', title: 'Quiet focus', durationMinutes: 10, goal: 'focus' } } };
    if (a === 'sessionLog') return logOk ? { data: { ok: true, result: { entry: { id: 'e1' }, total: 1 } } } : { data: { ok: false, error: 'server busy' } };
    return { data: { ok: true, result: {} } };
  }),
}));
import { PractisePlayer } from '@/components/mind/PractisePlayer';

const logs = () => calls.filter(([, a]) => a === 'sessionLog');
beforeEach(() => { calls.length = 0; logOk = true; vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

async function sit(seconds: number, length = '3 min') {
  render(<PractisePlayer />);
  await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  fireEvent.click(screen.getByText(length));
  fireEvent.click(screen.getByText('Begin'));
  await act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); });
}

describe('practise player', () => {
  it('ending early logs nothing until you choose to, and nothing under a minute', async () => {
    await sit(20);
    fireEvent.click(screen.getByText('End'));
    expect(logs().length).toBe(0);
    expect((screen.getByText('Log this sit').closest('button') as HTMLButtonElement).disabled).toBe(true);
  });
  it('a sit of a few minutes logs once with the measured seconds, then says so', async () => {
    await sit(125);
    fireEvent.click(screen.getByText('End'));
    await act(async () => { fireEvent.click(screen.getByText('Log this sit')); await vi.advanceTimersByTimeAsync(5); });
    expect(logs().length).toBe(1);
    expect(logs()[0][2].performedSeconds).toBeGreaterThanOrEqual(124);
    expect(screen.getByRole('status').textContent).toMatch(/Logged 2 min/);
    expect(screen.queryByText('Log this sit')).toBeNull();
  });
  it('a finished sit is full length; a failed save says so and counts nothing', async () => {
    logOk = false;
    await sit(185);
    expect(screen.getByText('Finished.')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('Log this sit')); await vi.advanceTimersByTimeAsync(5); });
    expect(screen.getByRole('alert').textContent).toMatch(/server busy/);
    expect(screen.queryByRole('status')).toBeNull();
    logOk = true;
    await act(async () => { fireEvent.click(screen.getByText('Log this sit')); await vi.advanceTimersByTimeAsync(5); });
    expect(logs().length).toBe(2);
    expect(logs()[0][2].logKey).toBe(logs()[1][2].logKey); // a retry is the same sit, not a second one
    expect(logs()[1][2].performedSeconds).toBe(180);
  });
  it('is named a timer with sound and offers sound on/off', async () => {
    render(<PractisePlayer />);
    expect(screen.getByText(/timer with sound/)).toBeTruthy();
    expect(screen.getByText('Sound: on')).toBeTruthy();
  });
});
