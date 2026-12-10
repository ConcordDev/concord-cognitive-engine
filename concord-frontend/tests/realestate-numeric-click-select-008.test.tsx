// §6-flagged fixer-authored gate for FIX-realestate-008 (B6).
// jsdom cannot reproduce the browser caret collapse on click-refocus;
// this pins the mechanism that survives it: clicking a numeric field
// re-selects its contents, so typing replaces instead of appending.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(() => Promise.resolve({ data: { ok: true, result: { listings: [], ids: [] } } })),
}));

import { ListingsBrowser } from '@/components/realestate/ListingsBrowser';

describe('FIX-realestate-008 numeric click select', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('clicking Price/Beds/Baths/Sqft re-selects contents', async () => {
    render(<ListingsBrowser />);
    fireEvent.click(screen.getByTitle('Add listing'));
    await waitFor(() => expect(screen.getByPlaceholderText('Title')).toBeTruthy());
    for (const ph of ['Price', 'Beds', 'Baths', 'Sqft']) {
      const input = screen.getByPlaceholderText(ph) as HTMLInputElement;
      fireEvent.change(input, { target: { value: '6.5' } });
      const spy = vi.spyOn(input, 'select');
      fireEvent.click(input);
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
