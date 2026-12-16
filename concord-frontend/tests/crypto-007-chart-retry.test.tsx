import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiPost: vi.fn(),
  lensRun: vi.fn(),
  createTransaction: vi.fn(),
  updateChain: vi.fn(),
  createWallet: vi.fn(),
  createChain: vi.fn(),
  commands: [] as Array<{ action: () => void }>,
}));

vi.mock('@/lib/api/client', () => ({
  api: { post: mocks.apiPost },
  lensRun: mocks.lensRun,
  apiHelpers: { credits: { earn: vi.fn(), spend: vi.fn() } },
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_domain: string, kind: string) => {
    if (kind === 'chain') return {
      items: [{ id: 'chain-1', title: 'Bitcoin', createdAt: '2026-01-01', data: { chainId: 'bitcoin', name: 'Bitcoin', symbol: 'BTC', balance: 20, price: 2 } }],
      isLoading: false, isError: false, refetch: vi.fn(), create: mocks.createChain, update: mocks.updateChain,
    };
    if (kind === 'transaction') return {
      items: [
        { id: 'tx-1', title: 'Earned', createdAt: '2026-01-03', data: { type: 'earn', amount: 10, symbol: 'BTC', description: 'Earned', timestamp: '2026-01-03' } },
      ],
      isLoading: false, isError: false, refetch: vi.fn(), create: mocks.createTransaction,
    };
    return {
      items: [{ id: 'wallet-1', title: 'Primary', createdAt: '2026-01-01', data: { name: 'Primary', address: '0xabc', chainId: 'bitcoin', isDefault: true } }],
      isLoading: false, isError: false, refetch: vi.fn(), create: mocks.createWallet, remove: vi.fn(),
    };
  },
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: vi.fn(async () => ({ message: 'done' })) }) }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: vi.fn() }));
vi.mock('@/hooks/useLensCommand', () => ({
  useLensCommand: (commands: Array<{ action: () => void }>) => { mocks.commands = commands; },
}));
vi.mock('@/hooks/useTilePush', () => ({ useTilePush: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'ada' } }) }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: { coins: [{ id: 'ethereum', price: 3, change24h: '1.5', marketCap: 30 }] }, isLive: true, lastUpdated: new Date(), insights: [] }),
}));
vi.mock('@/store/ui', () => ({ useUIStore: { getState: () => ({ addToast: vi.fn() }) } }));
vi.mock('@/components/crypto/TokenSearch', () => ({ TokenSearch: () => <div>TokenSearch</div>, loadWatchlist: () => [], saveWatchlist: vi.fn() }));
vi.mock('next/dynamic', () => ({ default: () => () => <div>CandleChart</div> }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/ShellPreview', () => ({ ShellPreview: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/crypto/ExchangeSection', () => ({ ExchangeSection: () => null }));
vi.mock('@/components/crypto/PortfolioBalanceHero', () => ({ PortfolioBalanceHero: () => null }));
vi.mock('@/components/crypto/PortfolioWorkbench', () => ({ PortfolioWorkbench: () => <div>PortfolioWorkbench</div> }));
vi.mock('@/components/crypto/SwapPanel', () => ({ SwapPanel: () => <div>SwapPanel</div> }));
vi.mock('@/components/crypto/PriceAlerts', () => ({ PriceAlerts: () => <div>PriceAlerts</div> }));
vi.mock('@/components/crypto/ApprovalsManager', () => ({ ApprovalsManager: () => <div>ApprovalsManager</div> }));
vi.mock('@/components/crypto-explorer/SwapRoutePanel', () => ({ SwapRoutePanel: () => <div>SwapRoutePanel</div> }));
vi.mock('@/components/crypto/CoinGeckoTicker', () => ({ CoinGeckoTicker: () => <div>CoinGeckoTicker</div> }));
vi.mock('@/components/crypto/AddressBookPanel', () => ({ AddressBookPanel: () => <div>AddressBookPanel</div> }));
vi.mock('@/components/crypto/CryptoActionPanel', () => ({ CryptoActionPanel: () => <div>CryptoActionPanel</div> }));
vi.mock('@/components/crypto/QRCodeReceive', () => ({ QRCodeReceive: () => <div>QRCodeReceive</div> }));
vi.mock('@/components/panel-polish', () => ({ PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import { CryptoWalletWorkspace } from '@/components/crypto/CryptoWalletWorkspace';

function candleCalls() {
  return mocks.apiPost.mock.calls.filter(
    (c) => c[1]?.action === 'token-candles',
  );
}

describe('Crypto chart bounded loading (FIX-crypto-007)', () => {
  beforeEach(() => {
    mocks.commands = [];
    mocks.apiPost.mockReset().mockResolvedValue({ data: { result: { candles: [] } } });
    mocks.lensRun.mockReset().mockResolvedValue({ data: { result: { watchlist: [] } } });
    for (const fn of [mocks.createTransaction, mocks.updateChain, mocks.createWallet, mocks.createChain]) fn.mockReset();
  });

  it('the candle fetch carries a 15s per-call timeout instead of the 120s default', async () => {
    render(<CryptoWalletWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    await screen.findByText('CandleChart');
    expect(candleCalls().length).toBeGreaterThanOrEqual(1);
    expect(candleCalls()[0][2]).toEqual(expect.objectContaining({ timeout: 15_000 }));
  });

  it('a failed candle fetch shows the honest error with a Retry button, and retrying re-fetches', async () => {
    mocks.apiPost.mockRejectedValue(new Error('market source did not respond'));
    render(<CryptoWalletWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }));
    expect(await screen.findByText(/Price history is unavailable right now/)).toBeTruthy();
    const retry = await screen.findByRole('button', { name: 'Retry' });
    const callsBefore = candleCalls().length;
    mocks.apiPost.mockResolvedValue({ data: { result: { candles: [] } } });
    fireEvent.click(retry);
    await screen.findByText('CandleChart');
    expect(candleCalls().length).toBeGreaterThan(callsBefore);
    expect(screen.queryByText(/Price history is unavailable right now/)).toBeNull();
  });
});
