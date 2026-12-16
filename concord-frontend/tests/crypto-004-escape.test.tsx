/**
 * FIX-crypto-004: Escape closes the Add Wallet dialog. Pin: opening the
 * dialog from the Wallets tab then pressing Escape (document-level, as a
 * click leaves focus on the trigger outside the modal) closes it.
 * Fails on the pre-fix build, where the dialog listens for no key.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: { div: 'div' },
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/LensFeedButton', () => ({ LensFeedButton: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({
  CrossLensRecentsPanel: () => null,
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/crypto/CoinGeckoTicker', () => ({ CoinGeckoTicker: () => null }));
vi.mock('@/components/crypto/PortfolioBalanceHero', () => ({
  PortfolioBalanceHero: () => null,
}));
vi.mock('@/components/crypto/CryptoActionPanel', () => ({ CryptoActionPanel: () => null }));
vi.mock('@/components/crypto/AddressBookPanel', () => ({ AddressBookPanel: () => null }));
vi.mock('@/components/panel-polish', () => ({
  PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/crypto-explorer/SwapRoutePanel', () => ({ SwapRoutePanel: () => null }));
vi.mock('@/components/lens/ShellPreview', () => ({ ShellPreview: () => null }));
vi.mock('@/components/crypto/ExchangeSection', () => ({ ExchangeSection: () => null }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useTilePush', () => ({ useTilePush: () => {} }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => async () => ({ data: { ok: true, result: {} } }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  }),
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: async () => ({ data: {} }) },
  apiHelpers: {},
  lensRun: async () => ({ data: { ok: true, result: {} } }),
}));
vi.mock('@/components/common/EmptyState', () => ({ ErrorState: () => null }));
vi.mock('@/components/common/DataAttribution', () => ({ DataAttribution: () => null }));
vi.mock('@/components/ui', () => ({ Skeleton: () => null, SkeletonTableRows: () => null }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({
    latestData: null,
    isLive: false,
    lastUpdated: null,
    insights: [],
  }),
}));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/store/ui', () => ({
  useUIStore: { getState: () => ({ addToast: vi.fn() }) },
}));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/crypto/TokenSearch', () => ({
  TokenSearch: () => null,
  loadWatchlist: () => [],
  saveWatchlist: vi.fn(),
}));
vi.mock('@/components/crypto/QRCodeReceive', () => ({ QRCodeReceive: () => null }));
vi.mock('@/components/crypto/SwapPanel', () => ({ SwapPanel: () => null }));
vi.mock('@/components/crypto/PriceAlerts', () => ({ PriceAlerts: () => null }));
vi.mock('@/lib/crypto/quote-tokens', () => ({ COINGECKO_QUOTE_TOKENS: [] }));
vi.mock('@/components/crypto/ApprovalsManager', () => ({ ApprovalsManager: () => null }));
vi.mock('@/components/crypto/PortfolioWorkbench', () => ({ PortfolioWorkbench: () => null }));

import { CryptoWalletWorkspace } from '@/components/crypto/CryptoWalletWorkspace';

describe('FIX-crypto-004: Escape closes the Add Wallet dialog', () => {
  it('Escape closes the Add Wallet dialog', () => {
    render(<CryptoWalletWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: 'Wallets' }));
    fireEvent.click(screen.getAllByRole('button', { name: /Add Wallet/ })[0]);
    expect(screen.getByRole('heading', { name: 'Add Wallet' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: 'Add Wallet' })).toBeNull();
  });

  it('Cancel still closes the Add Wallet dialog', () => {
    render(<CryptoWalletWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: 'Wallets' }));
    fireEvent.click(screen.getAllByRole('button', { name: /Add Wallet/ })[0]);
    expect(screen.getByRole('heading', { name: 'Add Wallet' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Add Wallet' })).toBeNull();
  });
});
