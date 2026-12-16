// F6 silent coercion (FIX-sub-worlds-003): a negative capacity was silently
// stripped to a positive — typing "-5" spawned a world with capacity 5 and
// no message. The fix keeps the raw string in state (type="text"
// inputMode="decimal") and validates on spawn, so "-5" stays "-5" and the
// range message appears instead.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { SpawnPanel } from '@/components/sub-worlds/SpawnPanel';

const CAPACITY_MSG = 'Capacity must be a whole number from 1 to 200.';

describe('FIX-sub-worlds-003 negative capacity', () => {
  beforeEach(() => {
    lensRunMock.mockClear();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: {} } });
  });

  async function openForm() {
    const user = userEvent.setup();
    render(<SpawnPanel />);
    const name = screen.getByPlaceholderText('World name');
    await user.type(name, 'Test World');
    return { user, capacity: screen.getByLabelText('Capacity') as HTMLInputElement };
  }

  it('keeps "-5" visible, shows the range message, and refuses to spawn', async () => {
    const { user, capacity } = await openForm();
    await user.clear(capacity);
    await user.type(capacity, '-5');
    expect(capacity.value).toBe('-5');
    await user.click(screen.getByRole('button', { name: /Spawn Sub-World/i }));
    expect(screen.getByText(CAPACITY_MSG)).toBeTruthy();
    expect(lensRunMock).not.toHaveBeenCalled();
  });

  it('still spawns with a valid positive capacity', async () => {
    const { user, capacity } = await openForm();
    await user.clear(capacity);
    await user.type(capacity, '5');
    await user.click(screen.getByRole('button', { name: /Spawn Sub-World/i }));
    expect(lensRunMock).toHaveBeenCalled();
    const params = lensRunMock.mock.calls[0][2] as { capacity: number };
    expect(params.capacity).toBe(5);
  });
});
