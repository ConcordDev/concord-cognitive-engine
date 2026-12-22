import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { BlsWageLookup } from '@/components/hr/BlsWageLookup';

const OPTIONS = { data: { ok: true, result: { occupations: [{ code: '35-2014', title: 'Cooks, Restaurant' }], states: [{ abbr: 'OH', name: 'Ohio' }], metros: [{ cbsa: '18140', name: 'Columbus, OH' }], measures: [{ id: 'median', label: 'Annual median wage' }] } } };

describe('BlsWageLookup', () => {
  beforeEach(() => { lensRun.mockReset(); });

  it('shows the figure with its series id and year', async () => {
    lensRun.mockImplementation(async (_d: string, a: string) => a === 'bls-wage-options' ? OPTIONS : { data: { ok: true, result: { found: true, value: 35860, year: '2024', seriesId: 'OEUN000000000000035201413', occupation: { code: '35-2014', title: 'Cooks, Restaurant' }, area: 'United States', measure: 'Annual median wage', source: 'BLS OEWS' } } });
    render(<BlsWageLookup />);
    fireEvent.click(screen.getByRole('button', { name: /Look it up/ }));
    const card = await screen.findByTestId('wage-result');
    expect(card.textContent).toContain('$35,860');
    expect(card.textContent).toContain('2024');
    expect(card.textContent).toContain('OEUN000000000000035201413');
    expect(lensRun).toHaveBeenCalledWith('hr', 'bls-wage-lookup', expect.objectContaining({ occupation: '35-2014', areaType: 'national' }));
  });

  it('says there is no data and shows no number', async () => {
    lensRun.mockImplementation(async (_d: string, a: string) => a === 'bls-wage-options' ? OPTIONS : { data: { ok: true, result: { found: false, message: 'No BLS data for this job and area.', seriesId: 'S1', occupation: { code: '35-2014', title: null }, area: 'Ohio', measure: 'm', source: 'BLS OEWS' } } });
    render(<BlsWageLookup />);
    fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'state' } });
    fireEvent.change(await screen.findByLabelText('State'), { target: { value: 'OH' } });
    fireEvent.click(screen.getByRole('button', { name: /Look it up/ }));
    expect((await screen.findByTestId('wage-none')).textContent).toContain('No BLS data for this job and area.');
    expect(screen.queryByTestId('wage-result')).toBeNull();
  });

  it('shows the server refusal in words', async () => {
    lensRun.mockImplementation(async (_d: string, a: string) => a === 'bls-wage-options' ? OPTIONS : { data: { ok: false, error: 'invalid_input', message: 'Pick a state.' } });
    render(<BlsWageLookup />);
    fireEvent.click(screen.getByRole('button', { name: /Look it up/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Pick a state.'));
  });
});
