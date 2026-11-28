import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';
import { checkLensTokens } from '@/lib/lens-kit/contrast';

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a), unwrapLensResponse: vi.fn() }));
import { PropertyApp } from '@/components/realestate/property/PropertyApp';

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('Property', () => {
  beforeEach(() => lensCall.mockReset());

  it('lists what the server returns, and says why when there is nothing', async () => {
    lensCall.mockResolvedValueOnce({ ok: true, result: { listings: [] } });
    wrap(<PropertyApp />);
    expect(await screen.findByTestId('lens-empty')).toBeTruthy();
    expect(lensCall).toHaveBeenCalledWith('realestate', 'listings-list');
  });

  it('shows the rows the server returns under listings', async () => {
    lensCall.mockResolvedValueOnce({ ok: true, result: { listings: [{ id: 'r1', title: 'First row' }] } });
    wrap(<PropertyApp />);
    expect(await screen.findByText('First row')).toBeTruthy();
  });

  it('shows the server\'s own reason when it refuses', async () => {
    lensCall.mockResolvedValueOnce({ ok: false, error: 'That shop is closed.' });
    wrap(<PropertyApp />);
    expect((await screen.findByTestId('lens-error')).textContent).toMatch(/That shop is closed/);
  });

  it('Your homes lists housing.mine (returned as { houses })', async () => {
    lensCall.mockImplementation(async (d: string, a: string) =>
      d === 'housing' && a === 'mine' ? { ok: true, result: { ok: true, houses: [{ id: 'h1', name: 'Cliff cottage' }] } } : { ok: true, result: { listings: [] } });
    wrap(<PropertyApp />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Your homes' }));
    expect(await screen.findByText('Cliff cottage')).toBeTruthy();
    expect(lensCall).toHaveBeenCalledWith('housing', 'mine');
  });

  it('its tokens meet the contrast contract in every mode', () => {
    const css = fs.readFileSync(path.join(__dirname, '../components/realestate/property/property.css'), 'utf8');
    expect(checkLensTokens(css).failures).toEqual([]);
  });
});
