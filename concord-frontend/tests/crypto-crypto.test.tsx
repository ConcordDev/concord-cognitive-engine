import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { checkLensTokens } from '@/lib/lens-kit/contrast';
import { wrap, byAction } from './_lens-kit-harness';

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a), unwrapLensResponse: vi.fn() }));
import { CryptoApp } from '@/components/crypto/crypto/CryptoApp';

const h = (o: Record<string, unknown>) => ({ symbol: 'bitcoin', ticker: 'BITCOIN', qty: 0.5, totalCostUsd: 20000, priceUsd: 60000, marketValueUsd: 30000, lotCount: 1, ...o });

describe('Crypto', () => {
  beforeEach(() => lensCall.mockReset());

  it('says why when there are no holdings', async () => {
    lensCall.mockImplementation(byAction({ 'crypto.holdings-list': { ok: true, result: { holdings: [], priceSource: 'unavailable' } } }));
    wrap(<CryptoApp />);
    expect((await screen.findByTestId('lens-empty')).textContent).toMatch(/CoinGecko/);
  });

  it('values priced holdings from the feed', async () => {
    lensCall.mockImplementation(byAction({ 'crypto.holdings-list': { ok: true, result: { holdings: [h({})], priceSource: 'coingecko' } } }));
    wrap(<CryptoApp />);
    expect(await screen.findByText('BITCOIN')).toBeTruthy();
    expect(within(screen.getByTestId('crypto-total')).getByText('$30,000.00')).toBeTruthy();
    expect(screen.queryByText(/no source:/)).toBeNull();
  });

  it('never guesses a value when the price feed could not be read', async () => {
    lensCall.mockImplementation(byAction({ 'crypto.holdings-list': { ok: true, result: { holdings: [h({ priceUsd: null, marketValueUsd: null })], priceSource: 'unavailable' } } }));
    wrap(<CryptoApp />);
    expect(await screen.findByText('BITCOIN')).toBeTruthy();
    expect(screen.getByTestId('crypto-total').textContent).toMatch(/no live price/);
    expect(screen.queryByText('$30,000.00')).toBeNull();
  });

  it("shows the server's own reason when it refuses", async () => {
    lensCall.mockImplementation(byAction({ 'crypto.holdings-list': { ok: false, error: 'STATE unavailable' } }));
    wrap(<CryptoApp />);
    expect((await screen.findByTestId('lens-error')).textContent).toMatch(/STATE unavailable/);
  });

  it('adds a holding with the typed fields', async () => {
    const seen: Record<string, unknown>[] = [];
    lensCall.mockImplementation(byAction({
      'crypto.holdings-list': { ok: true, result: { holdings: [] } },
      'crypto.holdings-add': (i) => { seen.push(i); return seen.length === 1 ? { ok: false, error: 'symbol + positive qty required' } : { ok: true, result: {} }; },
    }));
    wrap(<CryptoApp />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Add holding' }))[0]);
    const d = screen.getByRole('dialog', { name: 'Add a holding' });
    fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
    expect(await within(d).findByText('symbol + positive qty required')).toBeTruthy();
    fireEvent.change(within(d).getByLabelText(/Coin/), { target: { value: 'ethereum' } });
    fireEvent.change(within(d).getByLabelText(/Quantity/), { target: { value: '2' } });
    fireEvent.change(within(d).getByLabelText(/Total paid/), { target: { value: '5000' } });
    fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen[1]).toEqual({ symbol: 'ethereum', qty: 2, costBasisUsd: 5000 });
  });

  it('its tokens meet the contrast contract in every mode', () => {
    const css = fs.readFileSync(path.join(__dirname, '../components/crypto/crypto/crypto.css'), 'utf8');
    expect(checkLensTokens(css).failures).toEqual([]);
  });
});
