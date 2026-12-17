import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

import { CollectionPanel } from '@/components/poetry/CollectionPanel';

const poems = [
  { id: 'p1', title: 'Harbour Light', body: 'a\nb', form: null, status: null, tags: [], createdAt: '', updatedAt: '' },
  { id: 'p2', title: 'Salt', body: 'c', form: null, status: null, tags: [], createdAt: '', updatedAt: '' },
];

beforeEach(() => {
  lensRun.mockReset();
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:x';
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

describe('Chapbook PDF', () => {
  it('sends the listed poems and reports what was saved, including dropped characters', async () => {
    lensRun.mockImplementation(async (_d: string, name: string) => {
      if (name === 'poem-list') return { data: { ok: true, result: { poems } } };
      return { data: { ok: true, result: { body: btoa('%PDF'), mime: 'application/pdf', fileName: 'salt.pdf', poemCount: 2, substituted: 3 } } };
    });
    render(<CollectionPanel onOpenPoem={() => {}} onNewPoem={() => {}} />);
    const btn = await screen.findByText(/Chapbook PDF · 2 poems/);
    fireEvent.change(screen.getByLabelText('Chapbook title'), { target: { value: 'Salt' } });
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('salt.pdf'));
    expect(screen.getByRole('status').textContent).toContain('3 character(s)');
    const call = lensRun.mock.calls.find((c) => c[1] === 'chapbook-pdf')!;
    expect(call[2]).toEqual({ title: 'Salt', poemIds: ['p1', 'p2'] });
  });

  it('shows the server message when it fails', async () => {
    lensRun.mockImplementation(async (_d: string, name: string) =>
      name === 'poem-list' ? { data: { ok: true, result: { poems } } } : { data: { ok: false, error: 'no_poems', message: 'Pick at least one poem of yours.' } });
    render(<CollectionPanel onOpenPoem={() => {}} onNewPoem={() => {}} />);
    fireEvent.click(await screen.findByText(/Chapbook PDF/));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Pick at least one poem of yours.'));
  });

  it('opens a poem from its row, from Edit, and searches by typing', async () => {
    lensRun.mockImplementation(async () => ({ data: { ok: true, result: { poems } } }));
    const open = vi.fn();
    render(<CollectionPanel onOpenPoem={open} onNewPoem={() => {}} />);
    fireEvent.click(await screen.findByText('Harbour Light'));
    expect(open).toHaveBeenCalledWith('p1');
    fireEvent.click(screen.getAllByLabelText('Edit')[1]);
    expect(open).toHaveBeenLastCalledWith('p2');
    fireEvent.change(screen.getByPlaceholderText('Search poems...'), { target: { value: 'salt' } });
    await waitFor(() => expect(lensRun.mock.calls.some((c) => c[2]?.query === 'salt')).toBe(true));
  });
});
