/**
 * UserPicker includeSelf (FIX-forestry-009, CB-1451 W2).
 *
 * DM recipient pickers pass includeSelf: the search request carries
 * includeSelf=1, and a result marked isSelf renders as a marked "(you)"
 * row that is NOT pickable — searching your own name shows you as
 * yourself instead of "No users match". Without the prop the request is
 * the plain mention-search URL and behaviour is unchanged.
 *
 * Pristine control: on the pre-fix UserPicker the includeSelf legs fail —
 * the prop does not exist, no includeSelf is requested, and a self result
 * renders as an ordinary pickable button.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: Array<{ url: string }> = [];

vi.mock('@/lib/api/client', () => ({
  api: {
    get: vi.fn(async (url: string) => {
      calls.push({ url });
      if (String(url).includes('/api/social/mention-search')) {
        return {
          data: {
            ok: true,
            results: [
              { userId: 'u_self', username: 'Tester', displayName: 'Tester Pine', isSelf: true },
              { userId: 'u_other', username: 'Testa', displayName: 'Testa Rosa', isSelf: false },
            ],
          },
        };
      }
      return { data: { ok: true, results: [] } };
    }),
  },
}));

import { UserPicker } from '@/components/social/UserPicker';

describe('UserPicker includeSelf (FIX-forestry-009)', () => {
  beforeEach(() => { calls.length = 0; });

  it('requests includeSelf and renders the self row marked and not pickable', async () => {
    const onPick = vi.fn();
    render(<UserPicker value={null} onPick={onPick} placeholder="DM recipient" ariaLabel="DM recipient" includeSelf />);
    fireEvent.change(screen.getByLabelText('DM recipient'), { target: { value: 'Test' } });
    const youRow = await screen.findByText(/\(you\)/, undefined, { timeout: 3000 });
    expect(calls.some((c) => c.url.includes('includeSelf=1'))).toBe(true);
    // The self row is not a button and clicking it picks nobody.
    expect(youRow.closest('button')).toBeNull();
    fireEvent.click(youRow);
    expect(onPick).not.toHaveBeenCalled();
    // The other user stays pickable.
    fireEvent.click(screen.getByText(/Testa Rosa/));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u_other' }));
  });

  it('without includeSelf the request is the plain mention-search URL', async () => {
    const onPick = vi.fn();
    render(<UserPicker value={null} onPick={onPick} placeholder="Pick a user" ariaLabel="Pick a user" />);
    fireEvent.change(screen.getByLabelText('Pick a user'), { target: { value: 'Test' } });
    await waitFor(() => expect(calls.length).toBeGreaterThan(0), { timeout: 3000 });
    expect(calls.every((c) => !c.url.includes('includeSelf'))).toBe(true);
  });
});
