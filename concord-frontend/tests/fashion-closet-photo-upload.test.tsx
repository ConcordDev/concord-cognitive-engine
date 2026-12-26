/**
 * Fashion dossier item 1: a photo can be added from the phone. The closet
 * form uploads it to the member's private storage and saves the item with
 * that photo; analysis sends the picture itself, since the link is private.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRun(...args) }));
const keepFile = vi.fn(async (_f: File, _t: string, keep: (id: string) => Promise<unknown>) => { await keep('med_42'); });
vi.mock('@/lib/keep-file', () => ({ keepFile: (...a: unknown[]) => keepFile(...(a as [File, string, (id: string) => Promise<unknown>])) }));

import { FashionClosetPanel } from '@/components/fashion/FashionClosetPanel';

beforeEach(() => {
  lensRun.mockReset(); keepFile.mockClear();
  lensRun.mockImplementation(async (_d: string, action: string) => {
    if (action === 'item-list') return { data: { ok: true, result: { items: [], count: 0 } } };
    if (action === 'item-add') return { data: { ok: true, result: { item: { id: 'i1' } } } };
    return { data: { ok: true, result: {} } };
  });
});

describe('closet photo from the phone', () => {
  it('uploads the photo privately and saves the item with it', async () => {
    render(<FashionClosetPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Add$/ }));
    expect(screen.queryByPlaceholderText('Photo URL (optional)')).toBeNull();
    const input = screen.getByTestId('closet-photo-input') as HTMLInputElement;
    expect(input.accept).toBe('image/*');
    const file = new File([new Uint8Array([1, 2, 3])], 'shirt.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId('closet-photo-preview').getAttribute('src')).toBe('/api/media/med_42/stream'));
    expect(keepFile).toHaveBeenCalledWith(file, expect.any(String), expect.any(Function), 'fashion-closet');
    fireEvent.change(screen.getByPlaceholderText(/name/i), { target: { value: 'Navy shirt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to closet' }));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('fashion', 'item-add', expect.objectContaining({ photo: '/api/media/med_42/stream' })));
  });

  it('never builds a preview from text typed in the photo-link box', async () => {
    render(<FashionClosetPanel onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Add$/ }));
    fireEvent.change(screen.getByPlaceholderText('or paste a photo link'), { target: { value: '/api/media/x" onerror="alert(1)' } });
    expect(screen.queryByTestId('closet-photo-preview')).toBeNull();
    expect(screen.getByText('Add photo')).toBeTruthy();
  });
});
