import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OpenDataExplorer } from '../components/government/OpenDataExplorer';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

const PARKS_RESULTS = {
  ok: true,
  result: {
    query: 'parks',
    total: 1,
    results: [{
      id: 'parks-1',
      name: 'national-parks',
      title: 'National Parks Dataset',
      organization: 'National Park Service',
      notes: 'Parks data',
      resourceCount: 1,
      firstResourceUrl: 'https://example.com/parks.csv',
      firstResourceFormat: 'CSV',
      lastModified: '2026-01-01T00:00:00Z',
    }],
    source: 'data.gov CKAN API',
  },
};

const REFUSAL = {
  ok: false,
  error: 'Open data search was refused by data.gov (HTTP 503): no healthy upstream',
};

describe('OpenDataExplorer retry (FIX-government-008)', () => {
  beforeEach(() => { mockedLensRun.mockReset(); });

  async function searchFor(query: string) {
    fireEvent.change(screen.getByLabelText(/Search 300,000/), { target: { value: query } });
    fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));
  }

  it('a refused search offers Try again, and retrying returns the results', async () => {
    mockedLensRun.mockResolvedValueOnce({ data: REFUSAL }).mockResolvedValueOnce({ data: PARKS_RESULTS });
    render(<OpenDataExplorer />);
    await searchFor('parks');
    expect(await screen.findByText(/refused by data\.gov \(HTTP 503\): no healthy upstream/)).toBeTruthy();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    fireEvent.click(retry);
    expect(await screen.findByText('National Parks Dataset')).toBeTruthy();
    expect(screen.queryByText(/refused by data\.gov/)).toBeNull();
    expect(mockedLensRun).toHaveBeenCalledTimes(2);
  });

  it('a successful search renders results with no error and no Try again button', async () => {
    mockedLensRun.mockResolvedValueOnce({ data: PARKS_RESULTS });
    render(<OpenDataExplorer />);
    await searchFor('parks');
    expect(await screen.findByText('National Parks Dataset')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
