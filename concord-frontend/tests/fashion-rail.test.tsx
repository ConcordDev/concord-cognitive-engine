/// <reference types="@testing-library/jest-dom/vitest" />
// Fashion — The Cleaner's Rail (approved look 2026-12-22 17:28 ET).
// One state per piece in words, tag agrees with label; aggregate
// reconciles; Today pick is clean-only with basis/exclusions named;
// pass-on is a record, Concord sells nothing, no estimate invented.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (spec: any) => lensRun(spec.domain, spec.action, spec.input) }));

import CleanersRail, { railWords } from '@/components/fashion/CleanersRail';

const TODAY = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

const item = (over: Record<string, unknown>) => ({
  brand: null, color: 'navy', season: 'all', cost: 60, timesWorn: 0,
  lastWorn: null, photo: null, laundryStatus: 'clean',
  displayState: 'clean', stateLabel: 'Clean', costPerWear: null,
  railLend: null, resaleListed: false, ...over,
});
const ITEMS = [
  item({ id: 'jacket', name: 'Denim jacket', category: 'outerwear', color: 'denim', laundryStatus: 'at_cleaner', displayState: 'at_cleaner', stateLabel: 'At cleaner' }),
  item({ id: 'knit', name: 'Cream knit', category: 'top', color: 'cream', timesWorn: 1, lastWorn: TODAY, displayState: 'worn_today', stateLabel: 'Worn today', costPerWear: 60 }),
  item({ id: 'trousers', name: 'Black trousers', category: 'bottom', color: 'black' }),
  item({ id: 'boots', name: 'Chelsea boots', category: 'shoes', color: 'brown', laundryStatus: 'dirty', displayState: 'dirty', stateLabel: 'Dirty' }),
  item({ id: 'dress', name: 'Silk dress', category: 'dress', color: 'blush', cost: 0, laundryStatus: 'lent_out', displayState: 'lent_out', stateLabel: 'Lent out', railLend: { person: 'Priya', since: TODAY, returnDate: '2026-12-28' } }),
];
const BOARD = {
  today: TODAY,
  settings: { currency: 'USD' },
  aggregate: {
    pieces: 5,
    byState: { clean: 1, worn_today: 1, dirty: 1, at_cleaner: 1, lent_out: 1 },
    byCategory: { outerwear: 1, top: 1, bottom: 1, shoes: 1, dress: 1 },
    outfits: 1, wornToday: 1, neverWorn: 4, totalCost: 240, lentOut: 1, borrowedOut: 1,
  },
  items: ITEMS,
  outfits: [{
    id: 'o1', name: 'Rail uniform', occasion: 'casual', season: 'all',
    timesWorn: 1, lastWorn: TODAY, missingPieces: 0,
    pieces: [ITEMS[1], ITEMS[2]],
  }],
  wearLog: [{ id: 'w1', label: 'Cream knit', kind: 'item', date: TODAY }],
  recentWears: [{ id: 'w1', label: 'Cream knit', kind: 'item', date: TODAY }],
  packing: [{ id: 'p1', name: 'Lisbon trip', destination: 'Lisbon', pieces: [ITEMS[1]] }],
  capsules: [{ id: 'c1', name: 'Core capsule', targetSize: 10, pieces: [ITEMS[1], ITEMS[2]] }],
  lookbooks: [{ id: 'l1', name: 'Winter rail', outfits: ['Rail uniform'] }],
  wishlist: [{ id: 'wish1', name: 'Wool overshirt', price: 80 }],
  moodboards: [],
  challenges: [],
  styleProfile: null,
  declutter: [{ id: 'dress', name: 'Silk dress', category: 'dress', timesWorn: 0, lastWorn: null, reasons: ['never worn on record'] }],
  resale: [],
  borrowed: [{ id: 'b1', name: 'Borrowed scarf', from: 'Jon', returnDate: '2026-12-27', returnedAt: null }],
};
const PICK = {
  pieces: [ITEMS[1], ITEMS[2]],
  missing: ['shoes', 'outerwear'],
  excluded: { dirty: 1, at_cleaner: 1, lent_out: 1, resaleListed: 0 },
  complete: false,
  basis: 'Rule-based pick from clean pieces only. Weather basis: entered by you. Not AI, not a forecast.',
  note: 'Incomplete pick: no clean shoes, outerwear.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (_domain: string, action: string) => {
    if (action === 'rail-board') return { data: { ok: true, result: BOARD } };
    if (action === 'rail-today') return { data: { ok: true, result: PICK } };
    if (action === 'rail-wear') return { data: { ok: true, result: { deduped: false, note: 'Bag lifted.' } } };
    if (action === 'social-feed') return { data: { ok: true, result: { posts: [] } } };
    return { data: { ok: true, result: { note: 'Recorded.' } } };
  });
});

describe("fashion cleaner's rail", () => {
  it('rooms once, aggregate reconciles, one state in words per bag', async () => {
    render(<CleanersRail />);
    await screen.findByRole('button', { name: 'Open Cream knit, Worn today' });
    for (const room of ['Closet', 'Today', 'Log', 'Plans', 'Pass on', 'Friends', 'Studio']) {
      expect(screen.getAllByRole('button', { name: room })).toHaveLength(1);
    }
    expect(screen.getByText(/Showing 5 of 5/)).toBeTruthy();
    expect(screen.getByText(/1 worn today · 1 at cleaner · 1 lent out · 1 dirty/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Denim jacket, At cleaner' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Silk dress, Lent out' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open Chelsea boots, Dirty' })).toBeTruthy();
    // CPW only where cost + wears exist; dress cost unstated, no CPW invented.
    expect(screen.getByText(/USD 60\.00\/wear/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/London/);
    // The rail is a picture of the records: nothing on screen claims a motor.
    expect(document.body.textContent).not.toMatch(/motor|auto-stop/i);
    fireEvent.click(screen.getByRole('button', { name: 'Studio' }));
    for (const tool of ['Outfit ideas', 'Outfit collage', 'Packing and lookbooks', 'Wish list']) {
      expect(await screen.findByRole('button', { name: new RegExp(tool) })).toBeTruthy();
    }
  });

  it('search narrows the rail with exact showing count', async () => {
    render(<CleanersRail />);
    const search = await screen.findByLabelText(/Search pieces/);
    fireEvent.change(search, { target: { value: 'knit' } });
    await waitFor(() => expect(screen.getByText(/Showing 1 of 1/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: /Open Denim jacket/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Cream knit, Worn today' })).toBeTruthy();
  });

  it('today pick names basis, exclusions and missing; wear records each piece', async () => {
    render(<CleanersRail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Today' }));
    fireEvent.change(await screen.findByLabelText(/Temperature/), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pick from clean pieces' }));
    await screen.findByText(/Rule-based pick from clean pieces only/);
    expect(screen.getByText(/entered by you/)).toBeTruthy();
    expect(screen.getByText(/Excluded: 1 at cleaner · 1 lent out · 1 dirty/)).toBeTruthy();
    expect(screen.getByText(/Missing clean: shoes, outerwear/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Wear this today/ }));
    await waitFor(() => {
      const wears = lensRun.mock.calls.filter((c) => c[1] === 'rail-wear');
      expect(wears).toHaveLength(2);
    });
    await screen.findByText(/Wear this today recorded: 2 pieces/);
    // Pick refreshed after wear so tags cannot go stale against the rail.
    expect(lensRun.mock.calls.filter((c) => c[1] === 'rail-today')).toHaveLength(2);
  });

  it('pass on: reasons stated, selling not open, no estimate or buy surface', async () => {
    render(<CleanersRail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pass on' }));
    await screen.findByText(/never worn on record/);
    expect(await screen.findByText(/Selling is not open here/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/estimated value|worth USD|Buy now|Checkout/);
    expect(screen.getByRole('button', { name: 'Record listing' })).toBeTruthy();
  });

  it('friends: lent and borrowed reconcile, borrowed not in closet total', async () => {
    render(<CleanersRail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Friends' }));
    await screen.findByText(/Lent out · 1/);
    expect(screen.getByText(/Borrowed · 1 out/)).toBeTruthy();
    expect(screen.getByText(/Borrowed pieces are not counted in your closet total/)).toBeTruthy();
    expect(screen.getByText(/Silk dress/)).toBeTruthy();
    expect(screen.getByText(/Borrowed scarf/)).toBeTruthy();
  });

  it('log and plans render recorded substrate', async () => {
    render(<CleanersRail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Log' }));
    await screen.findByText(/1 wear records · 1 days logged/);
    fireEvent.click(screen.getByRole('button', { name: 'Plans' }));
    await screen.findByText(/Lisbon trip/);
    expect(screen.getByText(/Core capsule/)).toBeTruthy();
    expect(screen.getByText(/Wool overshirt/)).toBeTruthy();
    expect(screen.getByText(/Concord sells nothing/)).toBeTruthy();
  });
});

describe('fashion figma-refine frontend guards', () => {
  it('deleting a piece asks on the rail first; Keep leaves it, Delete piece sends one item-delete', async () => {
    render(<CleanersRail />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Denim jacket, At cleaner' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete piece' }));
    expect(screen.getByRole('alertdialog', { name: 'Delete Denim jacket and its wear log?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(lensRun.mock.calls.some((c) => c[1] === 'item-delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete piece' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete piece' }));
    await waitFor(() => expect(lensRun.mock.calls.filter((c) => c[1] === 'item-delete')).toHaveLength(1));
    expect(lensRun.mock.calls.find((c) => c[1] === 'item-delete')?.[2]).toEqual({ id: 'jacket' });
  });

  it('humaniser never surfaces raw STATE codes', () => {
    expect(railWords('STATE unavailable')).not.toMatch(/STATE/);
    expect(railWords('item not found')).toMatch(/no longer on your rail/);
  });
});
