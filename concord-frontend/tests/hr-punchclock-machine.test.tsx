import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, a: string) => {
    if (a === 'employee-list') return { data: { result: { employees: [{ id: 'a', name: 'A', status: 'active' }, { id: 'b', name: 'B', status: 'active' }] } } };
    return { data: { result: { timeZone: 'UTC', entries: [{ id: 'e1', employeeId: 'a', clockIn: new Date().toISOString(), clockOut: null }] } } };
  }),
}));

import { ClockMachine } from '@/components/hr/ClockMachine';
import { playThunk, soundOn } from '@/components/hr/punchSound';

describe('ClockMachine', () => {
  it('shows the real floor count from the time clock list', async () => {
    render(<ClockMachine />);
    await waitFor(() => expect(screen.getByText(/of 2 on the floor/)).toBeInTheDocument());
    expect(screen.getByTestId('machine-time').textContent).toMatch(/\d/);
  });
  it('is silent until the person turns the sound on', () => {
    window.localStorage.removeItem('pc-sound');
    expect(soundOn()).toBe(false);
    expect(() => playThunk()).not.toThrow();
  });
});
