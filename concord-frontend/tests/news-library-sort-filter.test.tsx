/**
 * FIX-news-002: the Library (My reader) carries a sort control and a
 * source filter, matching the Dossier's pair. Without them the saved /
 * recent / for-you lists cannot be ordered by newest or narrowed to
 * one outlet.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { DeskDrawer } from '@/components/news/room/DeskDrawer';

const env = (result: unknown) => ({ data: { ok: true, result } });
const now = Date.now();
const at = (h: number) => new Date(now - h * 3_600_000).toISOString();
const articles = [
  { id: 'a1', title: 'Zebra story', source: 'Wire A', topic: 'world', summary: null, url: null, publishedAt: at(1) },
  { id: 'a2', title: 'Alpha story', source: 'Harbor', topic: 'world', summary: null, url: null, publishedAt: at(6) },
  { id: 'a3', title: 'Middle story', source: 'Wire A', topic: 'world', summary: null, url: null, publishedAt: at(2) },
];

describe('the library', () => {
  beforeEach(() => lensRun.mockReset());
  const library = async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'saved-list') return env({ articles });
      if (action === 'reading-stats') return env({ totalRead: 3, thisWeek: 1, saved: 3, topTopics: [] });
      return env({});
    });
    render(<DeskDrawer tab="library" setTab={vi.fn()} onClose={vi.fn()} stories={[]} notify={vi.fn()} onChanged={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Zebra story')).toBeTruthy());
  };
  it('sorts and filters the saved articles by outlet', async () => {
    await library();
    const titles = () => screen.getAllByRole('listitem').map((li) => li.querySelector('p')!.textContent);
    expect(titles()).toEqual(['Zebra story', 'Middle story', 'Alpha story']);
    fireEvent.change(screen.getByTestId('sr-lib-sort'), { target: { value: 'oldest' } });
    expect(titles()).toEqual(['Alpha story', 'Middle story', 'Zebra story']);
    fireEvent.change(screen.getByTestId('sr-lib-sort'), { target: { value: 'source' } });
    expect(titles()).toEqual(['Alpha story', 'Zebra story', 'Middle story']);
    fireEvent.change(screen.getByTestId('sr-lib-source-filter'), { target: { value: 'Harbor' } });
    expect(titles()).toEqual(['Alpha story']);
    fireEvent.change(screen.getByTestId('sr-lib-source-filter'), { target: { value: 'Wire A' } });
    expect(titles()).toEqual(['Zebra story', 'Middle story']);
  });
});
