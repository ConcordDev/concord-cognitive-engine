// F6 silent coercion (FIX-bounties-002): a negative reward was silently
// stripped to a positive — typing "-5" showed 5 with no message, and the
// server received 5. The fix keeps the raw string in state (type="text"
// inputMode="decimal") and validates on entry/submit, so "-5" stays "-5"
// and the range message appears instead.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { CreateBountyForm } from '@/components/bounties/CreateBountyForm';

const REWARD_MSG = 'Reward must be a whole number between 1 and 1,000,000 CC.';

describe('FIX-bounties-002 negative reward', () => {
  beforeEach(() => {
    lensRunMock.mockClear();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: { bounty: { poolCc: 5 } } } });
  });

  async function openForm() {
    const user = userEvent.setup();
    render(<CreateBountyForm onCreated={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /Post a custom bounty/i }));
    return { user, reward: screen.getByDisplayValue('100') as HTMLInputElement };
  }

  it('keeps "-5" visible, shows the range message, and refuses to post', async () => {
    const { user, reward } = await openForm();
    await user.clear(reward);
    await user.type(reward, '-5');
    expect(reward.value).toBe('-5');
    expect(screen.getByText(REWARD_MSG)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Post bounty$/i }));
    expect(lensRunMock).not.toHaveBeenCalled();
  });

  it('still posts a valid positive reward', async () => {
    const { user, reward } = await openForm();
    await user.clear(reward);
    await user.type(reward, '5');
    expect(screen.queryByText(REWARD_MSG)).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Post bounty$/i }));
    expect(lensRunMock).toHaveBeenCalled();
    const params = lensRunMock.mock.calls[0][2] as { rewardCc: number };
    expect(params.rewardCc).toBe(5);
  });
});
