import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun }));
import { FredSeriesPanel } from './FredSeriesPanel';

describe('FredSeriesPanel', () => {
  beforeEach(() => { lensRun.mockReset(); });

  it('shows the newest figure and loads another series', async () => {
    lensRun.mockResolvedValue({ data: { ok: true, observations: [{ date: '2026-01-01', value: 100 }, { date: '2026-04-01', value: null }, { date: '2026-07-01', value: 120 }] } });
    render(<FredSeriesPanel />);
    expect(await screen.findByText('120')).toBeTruthy();
    expect(screen.getByText('was 100')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Economic series'), { target: { value: 'UNRATE' } });
    await waitFor(() => expect(lensRun).toHaveBeenLastCalledWith(expect.objectContaining({ input: expect.objectContaining({ series_id: 'UNRATE' }) })));
  });

  it('tells a visitor what still works when no key is set, not to edit a file', async () => {
    lensRun.mockResolvedValue({ data: { ok: false, reason: 'missing_api_key', envVar: 'FRED_API_KEY', signupUrl: 'https://example.org/key' } });
    const { container } = render(<FredSeriesPanel />);
    expect(await screen.findByText('Not switched on yet')).toBeTruthy();
    expect(container.textContent).toMatch(/World Bank panel/);
    expect(container.textContent).not.toMatch(/\.env/);
    expect(screen.getByRole('link', { name: /Run this site/ }).getAttribute('href')).toBe('https://example.org/key');
  });

  it('says when the source is down or has nothing', async () => {
    lensRun.mockResolvedValueOnce({ data: { ok: false, reason: 'upstream_unreachable' } });
    const { container, unmount } = render(<FredSeriesPanel />);
    await waitFor(() => expect(container.textContent).toMatch(/unreachable/));
    unmount();
    lensRun.mockResolvedValueOnce({ data: { ok: true, observations: [] } });
    render(<FredSeriesPanel />);
    expect(await screen.findByText('No data for that series.')).toBeTruthy();
  });
});
