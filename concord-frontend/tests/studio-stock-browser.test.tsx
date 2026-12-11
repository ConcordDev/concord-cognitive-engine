import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/daw/studio-api', () => ({ browseMusicLibrary: vi.fn().mockResolvedValue([]) }));

import { BrowserPanel } from '@/components/studio/daw/BrowserPanel';
import { createProject } from '@/lib/daw/project';
import { STOCK_SOUNDS } from '@/lib/daw/stock-sounds';

function setup(previewing: string | null = null) {
  const props = {
    project: createProject('t'),
    onAddInstrument: vi.fn(),
    onPlaceItem: vi.fn(),
    onPlaceStock: vi.fn(),
    onPreviewStock: vi.fn(),
    previewing,
    onImportFiles: vi.fn(),
    importing: false,
  };
  render(<BrowserPanel {...props} />);
  fireEvent.click(screen.getByText('Sounds'));
  return props;
}

describe('Sounds tab stock library', () => {
  it('opens on stock sounds, not an empty list', () => {
    setup();
    expect(screen.getAllByTestId('studio-stock-sound')).toHaveLength(STOCK_SOUNDS.length);
  });

  it('filters by type and by search', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: '808s' }));
    const rows = screen.getAllByTestId('studio-stock-place');
    expect(rows.length).toBe(STOCK_SOUNDS.filter((s) => s.category === '808').length);
    rows.forEach((r) => expect(r.textContent).toMatch(/808/));
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.change(screen.getByPlaceholderText('Search'), { target: { value: 'drill bell' } });
    expect(screen.getAllByTestId('studio-stock-place').map((r) => r.textContent)).toEqual([expect.stringContaining('Drill Bell Dark')]);
  });

  it('click places, the play button previews, and the playing row offers stop', () => {
    const p = setup();
    fireEvent.click(screen.getAllByTestId('studio-stock-place')[0]);
    expect(p.onPlaceStock).toHaveBeenCalledWith(STOCK_SOUNDS[0].id);
    fireEvent.click(screen.getByRole('button', { name: `Preview ${STOCK_SOUNDS[1].name}` }));
    expect(p.onPreviewStock).toHaveBeenCalledWith(STOCK_SOUNDS[1].id);
  });

  it('a previewing sound shows a stop button that stops it', () => {
    const p = setup(STOCK_SOUNDS[2].id);
    fireEvent.click(screen.getByRole('button', { name: `Stop ${STOCK_SOUNDS[2].name}` }));
    expect(p.onPreviewStock).toHaveBeenLastCalledWith(null);
  });

  it('drags carry a stock payload', () => {
    setup();
    const data: Record<string, string> = {};
    fireEvent.dragStart(screen.getAllByTestId('studio-stock-place')[0], { dataTransfer: { setData: (k: string, v: string) => { data[k] = v; } } });
    expect(JSON.parse(data['application/x-concord-music'])).toEqual({ type: 'stock', stockId: STOCK_SOUNDS[0].id });
  });

  it('My library still lists your own files', async () => {
    setup();
    fireEvent.click(screen.getByTestId('studio-sounds-mine'));
    expect(await screen.findByText(/Your audio and MIDI files appear here/)).toBeTruthy();
  });
});
