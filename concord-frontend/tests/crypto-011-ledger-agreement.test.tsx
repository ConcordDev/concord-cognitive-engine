import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

const LEDGER_ROWS = [
  { id: 'tx-1', kind: 'buy', ticker: 'BTC', symbol: 'btc', qty: 0.5, totalUsd: 45000, at: '2026-12-01T10:00:00Z', counterparty: '' },
  { id: 'tx-2', kind: 'sell', ticker: 'ETH', symbol: 'eth', qty: 2, totalUsd: 6000, at: '2026-12-02T11:00:00Z', counterparty: '' },
  { id: 'tx-3', kind: 'receive', ticker: 'SOL', symbol: 'sol', qty: 10, totalUsd: 1500, at: '2026-12-03T12:00:00Z', counterparty: '' },
  { id: 'tx-4', kind: 'reward', ticker: 'BTC', symbol: 'btc', qty: 0.01, totalUsd: 900, at: '2026-12-04T13:00:00Z', counterparty: '' },
  { id: 'tx-5', kind: 'send', ticker: 'ETH', symbol: 'eth', qty: 0.5, totalUsd: 1500, at: '2026-12-05T14:00:00Z', counterparty: '0xabc' },
];

function mockLensRunWithLedger(rows: typeof LEDGER_ROWS) {
  mocks.lensRun.mockImplementation(async (domainOrSpec: string | Record<string, unknown>, action?: string) => {
    const act = typeof domainOrSpec === 'string' ? action : (domainOrSpec as Record<string, unknown>).action;
    if (act === 'transactions-list') return { data: { ok: true, result: { transactions: rows, total: rows.length } } };
    if (act === 'transactions-record') return { data: { ok: true, result: { transaction: { id: 'tx-new' } } } };
    return { data: { result: { watchlist: [] } } };
  });
}

describe('Crypto Activity reads the server ledger (FIX-crypto-011)', () => {
  beforeEach(() => {
    mocks.commands = [];
    mocks.apiPost.mockReset().mockResolvedValue({ data: { result: { candles: [] } } });
    mocks.lensRun.mockReset();
    for (const fn of [mocks.createTransaction, mocks.updateChain, mocks.createWallet, mocks.createChain]) fn.mockReset().mockResolvedValue({});
  });

  it('the Transactions count and the Activity list show the ledger rows, not the empty lens-data store', async () => {
    mockLensRunWithLedger(LEDGER_ROWS);
    render(<CryptoWalletWorkspace />);
    // Portfolio count card: 5, from the ledger — not the 1 lens-data item.
    const card = screen.getByText('Transactions').closest('.lens-card') as HTMLElement;
    await waitFor(() => expect(within(card).getByText('5')).toBeInTheDocument());
    // Activity tab: the same five rows, dated, with the count in the header.
    fireEvent.click(screen.getByTitle(/^Activity/));
    expect(await screen.findByText('(5)')).toBeTruthy();
    for (const label of ['buy BTC', 'sell ETH', 'receive SOL', 'reward BTC', 'send ETH']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it('an Earn records into the server ledger so the Activity count follows it', async () => {
    mockLensRunWithLedger(LEDGER_ROWS);
    render(<CryptoWalletWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: /Earn 10 BTC/ }));
    await waitFor(() => expect(mocks.lensRun).toHaveBeenCalledWith(
      'crypto', 'transactions-record',
      expect.objectContaining({ kind: 'reward', qty: 10 }),
    ));
    // The ledger is re-read after the record (initial fetch + post-earn fetch).
    await waitFor(() => {
      const listCalls = mocks.lensRun.mock.calls.filter((c) => c[1] === 'transactions-list');
      expect(listCalls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('an empty ledger agrees at zero: count 0 and no transactions listed', async () => {
    mockLensRunWithLedger([]);
    render(<CryptoWalletWorkspace />);
    const card = screen.getByText('Transactions').closest('.lens-card') as HTMLElement;
    await waitFor(() => expect(within(card).getByText('0')).toBeInTheDocument());
    fireEvent.click(screen.getByTitle(/^Activity/));
    expect(await screen.findByText('No transactions found.')).toBeTruthy();
  });
});
