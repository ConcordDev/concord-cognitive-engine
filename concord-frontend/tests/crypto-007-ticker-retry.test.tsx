import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent } from '@testing-library/react';
import { CoinGeckoTicker } from '../components/crypto/CoinGeckoTicker';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
import { lensRun } from '@/lib/api/client';

const mockedLensRun = vi.mocked(lensRun);

const COINS = {
  ok: true,
  result: {
    coins: [{
      id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', image: 'https://example.com/btc.png',
      current_price: 90000, market_cap: 1800000000000, market_cap_rank: 1,
      total_volume: 30000000000, price_change_percentage_24h: 2.5,
      price_change_percentage_7d_in_currency: 5.1, circulating_supply: 19800000,
      ath: 100000, ath_change_percentage: -10,
    }],
    stale: false, fetchedAt: Date.now(),
  },
};

function renderTicker() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={client}>
      <CoinGeckoTicker />
    </QueryClientProvider>,
  );
  return { ...utils, client };
}

describe('CoinGeckoTicker bounded loading (FIX-crypto-007)', () => {
  beforeEach(() => { mockedLensRun.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a failed load shows the honest error with a Retry button, and retrying returns the coins', async () => {
    mockedLensRun.mockRejectedValue(new Error('coingecko unavailable'));
    const { unmount } = renderTicker();
    expect(await screen.findByText(/CoinGecko is unavailable right now/)).toBeTruthy();
    const retry = await screen.findByRole('button', { name: 'Retry' });
    mockedLensRun.mockResolvedValueOnce({ data: COINS });
    fireEvent.click(retry);
    expect(await screen.findByText('Bitcoin')).toBeTruthy();
    expect(screen.queryByText(/CoinGecko is unavailable right now/)).toBeNull();
    unmount();
  });

  it('a successful load renders the coins with no error and no Retry button', async () => {
    mockedLensRun.mockResolvedValueOnce({ data: COINS });
    const { unmount } = renderTicker();
    expect(await screen.findByText('Bitcoin')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    unmount();
  });

  it('a load that never answers is aborted at 15s and fails honestly instead of spinning forever', async () => {
    vi.useFakeTimers();
    mockedLensRun.mockImplementation((spec: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      spec.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const { unmount } = renderTicker();
    expect(screen.getByText(/Pulling live ticker/)).toBeTruthy();
    // First attempt aborts at 15s; the single retry aborts 15s later.
    // (Sync assertions: waitFor polling cannot advance under fake timers.)
    await act(async () => { await vi.advanceTimersByTimeAsync(32_000); });
    expect(screen.getByText(/CoinGecko is unavailable right now/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    unmount();
  });
});
