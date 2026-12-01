/// <reference types="@testing-library/jest-dom/vitest" />
// FIX-fashion-006 completion (CB-1451) — the closet item name speaks
// its TITLE bound on both the add and edit surfaces.
//
// The sweep fix validated the name server-side (fashion.js checkTitle
// refuses over 200 by name), but both name fields carried
// maxLength={200}, so a 250-char name truncated SILENTLY and the item
// saved under a cut name — the CB-1451 hand-walk created the item and
// read its stored name back at exactly 200 chars. The completion
// mirrors the panel's own cost cure: the caps are gone, a role=note at
// the field names the bound per render, and the submit paths refuse in
// the same words (add handler; closetItemEditInput for the edit).
//
// Pristine control: on the pre-completion panel the legs fail — the
// fields cap the value at 200, no note renders, and the add proceeds.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRun(...args) }));

import { FashionClosetPanel } from '@/components/fashion/FashionClosetPanel';
import { closetItemEditInput } from '@/components/fashion/closet-item-edit';

const ITEM = {
  id: 'itm_1', name: 'White tee', category: 'top', brand: null, color: null,
  season: 'all', cost: 30, timesWorn: 0, costPerWear: null, valueRating: 'unworn',
  photo: null, laundryStatus: 'clean' as const,
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (domain: string, action: string) => {
    if (domain === 'fashion' && action === 'item-list') {
      return { data: { ok: true, result: { items: [ITEM], count: 1 }, error: null } };
    }
    return { data: { ok: true, result: {}, error: null } };
  });
});

describe('closet item name note (FIX-fashion-006 completion)', () => {
  it('add form: a 250-char name is held whole, noted, and Add refuses without calling item-add', async () => {
    render(<FashionClosetPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Add$/ }));
    const nameInput = await screen.findByPlaceholderText('Item name') as HTMLInputElement;

    fireEvent.change(nameInput, { target: { value: 'x'.repeat(250) } });
    expect(nameInput.value.length).toBe(250);
    expect(screen.getByRole('note').textContent).toContain('Name must be 200 characters or less.');

    fireEvent.click(screen.getByRole('button', { name: 'Add to closet' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Name must be 200 characters or less.'));
    expect(lensRun.mock.calls.some((c) => c[1] === 'item-add')).toBe(false);
  });

  it('edit form: a 250-char name is noted and Save refuses without calling item-update', async () => {
    render(<FashionClosetPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit White tee' }));
    const nameInput = await screen.findByLabelText('Name for White tee') as HTMLInputElement;

    fireEvent.change(nameInput, { target: { value: 'y'.repeat(250) } });
    expect(nameInput.value.length).toBe(250);
    expect(screen.getByRole('note').textContent).toContain('Name must be 200 characters or less.');

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Name must be 200 characters or less.'));
    expect(lensRun.mock.calls.some((c) => c[1] === 'item-update')).toBe(false);
  });

  it('the edit input builder refuses an over-200 name and accepts exactly 200', () => {
    const over = closetItemEditInput('itm_1', { name: 'x'.repeat(250), brand: '', color: '', category: 'top', cost: '' });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toContain('200 characters or less');
    const at = closetItemEditInput('itm_1', { name: 'x'.repeat(200), brand: '', color: '', category: 'top', cost: '' });
    expect(at.ok).toBe(true);
  });
});
