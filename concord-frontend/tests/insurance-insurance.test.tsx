import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';
import { checkLensTokens } from '@/lib/lens-kit/contrast';

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a), unwrapLensResponse: vi.fn() }));
import { InsuranceApp } from '@/components/insurance/insurance/InsuranceApp';

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('Insurance', () => {
  beforeEach(() => lensCall.mockReset());

  it('lists what the server returns, and says why when there is nothing', async () => {
    lensCall.mockResolvedValueOnce({ ok: true, result: { policies: [] } });
    wrap(<InsuranceApp />);
    expect(await screen.findByTestId('lens-empty')).toBeTruthy();
    expect(lensCall).toHaveBeenCalledWith('insurance', 'policy-list');
  });

  it('shows the rows the server returns under policies', async () => {
    lensCall.mockResolvedValueOnce({ ok: true, result: { policies: [{ id: 'r1', carrier: 'First row' }] } });
    wrap(<InsuranceApp />);
    expect(await screen.findByText('First row')).toBeTruthy();
  });

  it('shows the server\'s own reason when it refuses', async () => {
    lensCall.mockResolvedValueOnce({ ok: false, error: 'That shop is closed.' });
    wrap(<InsuranceApp />);
    expect((await screen.findByTestId('lens-error')).textContent).toMatch(/That shop is closed/);
  });

  it('its tokens meet the contrast contract in every mode', () => {
    const css = fs.readFileSync(path.join(__dirname, '../components/insurance/insurance/insurance.css'), 'utf8');
    expect(checkLensTokens(css).failures).toEqual([]);
  });
});
