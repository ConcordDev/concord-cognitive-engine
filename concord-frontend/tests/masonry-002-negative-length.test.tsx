// F6 silent coercion (FIX-masonry-002): a negative length was silently
// stripped to a positive — typing "-2" computed and saved a 2 ft segment
// with no message. The fix keeps the raw string in state (type="text"
// inputMode="decimal") and validates on entry, so "-2" stays "-2" and the
// existing takeoffError range message can finally fire.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { ContractorSuite } from '@/components/masonry/ContractorSuite';

const LENGTH_MSG = 'Each length and height must be a number from 0 to 1000 feet.';

describe('FIX-masonry-002 negative length', () => {
  beforeEach(() => {
    lensRunMock.mockClear();
    lensRunMock.mockImplementation((...args: unknown[]) =>
      Promise.resolve(
        args[1] === 'takeoff-list'
          ? { data: { ok: true, result: { takeoffs: [] } } }
          // Full Takeoff shape: the save preview renders unitsNeeded etc.,
          // so an empty result would crash the preview (not the fix).
          : {
              data: {
                ok: true,
                result: {
                  id: 'tk1', name: 'Test Wall', material: 'brick', materialLabel: 'Brick',
                  segments: [], openings: [], grossAreaSqFt: 0, openingAreaSqFt: 0,
                  netAreaSqFt: 0, linearFeet: 0, wastePct: 5, unitsNeeded: 0,
                  mortarBags80lb: 0, materialCost: 0, mortarCost: 0, totalMaterialCost: 0,
                },
              },
            },
      ),
    );
  });

  async function openTakeoff() {
    const user = userEvent.setup();
    render(<ContractorSuite />);
    const name = screen.getByPlaceholderText('Garden retaining wall');
    await user.type(name, 'Test Wall');
    return { user, length: screen.getByPlaceholderText('L ft') as HTMLInputElement };
  }

  it('keeps "-2" visible, shows the range message, and blocks save', async () => {
    const { user, length } = await openTakeoff();
    await user.clear(length);
    await user.type(length, '-2');
    expect(length.value).toBe('-2');
    expect(screen.getByText(LENGTH_MSG)).toBeTruthy();
    const save = screen.getByRole('button', { name: /Compute & save takeoff/i });
    expect(save).toBeDisabled();
    expect(lensRunMock).not.toHaveBeenCalledWith(
      expect.anything(),
      'takeoff-save',
      expect.anything(),
    );
  });

  it('still computes and saves a valid positive length', async () => {
    const { user, length } = await openTakeoff();
    await user.clear(length);
    await user.type(length, '2');
    const save = screen.getByRole('button', { name: /Compute & save takeoff/i });
    expect(save).not.toBeDisabled();
    await user.click(save);
    expect(lensRunMock).toHaveBeenCalledWith(
      'masonry',
      'takeoff-save',
      expect.objectContaining({ name: 'Test Wall' }),
    );
  });
});
