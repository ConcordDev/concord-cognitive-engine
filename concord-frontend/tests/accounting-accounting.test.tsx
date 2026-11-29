import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import fs from 'node:fs';
import path from 'node:path';
import { checkLensTokens } from '@/lib/lens-kit/contrast';

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a), unwrapLensResponse: vi.fn() }));
import { AccountingApp } from '@/components/accounting/accounting/AccountingApp';

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('Accounting', () => {
  beforeEach(() => lensCall.mockReset());

  it('lists what the server returns, and says why when there is nothing', async () => {
    lensCall.mockResolvedValueOnce({ ok: true, result: { rows: [] } });
    wrap(<AccountingApp />);
    expect(await screen.findByTestId('lens-empty')).toBeTruthy();
    expect(lensCall).toHaveBeenCalledWith('accounting', 'ledger-list');
  });

  it('shows the rows the server returns under rows', async () => {
    lensCall.mockResolvedValueOnce({ ok: true, result: { rows: [{ id: 'r1', memo: 'First row' }] } });
    wrap(<AccountingApp />);
    expect(await screen.findByText('First row')).toBeTruthy();
  });

  it('shows the server\'s own reason when it refuses', async () => {
    lensCall.mockResolvedValueOnce({ ok: false, error: 'That shop is closed.' });
    wrap(<AccountingApp />);
    expect((await screen.findByTestId('lens-error')).textContent).toMatch(/That shop is closed/);
  });

  it('its tokens meet the contrast contract in every mode', () => {
    const css = fs.readFileSync(path.join(__dirname, '../components/accounting/accounting/accounting.css'), 'utf8');
    expect(checkLensTokens(css).failures).toEqual([]);
  });
});
