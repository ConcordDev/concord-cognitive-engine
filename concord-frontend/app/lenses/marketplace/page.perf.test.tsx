/// <reference types="@testing-library/jest-dom/vitest" />
// Marketplace Market Hall (2026-12-23): page chrome (room nav +
// money-off banner) renders immediately, never behind a full-page
// loading gate, and there is no Cart/Checkout tab while purchases
// are closed. Replaces the old DTU cart-app perf pins, which encoded
// Browse/Sell/Cart/Purchases tabs that money-off removed.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  apiHelpers: {},
  lensRun: vi.fn(() => new Promise(() => {})), // never resolves: chrome must not wait
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', username: 'u1' } }) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { KeyboardProvider } from '@/lib/keyboard';
import MarketplaceLensPage from './page';

describe('Marketplace Market Hall — chrome first, money off', () => {
  it('renders room nav + banner immediately without waiting on queries', () => {
    render(<KeyboardProvider><MarketplaceLensPage /></KeyboardProvider>);
    for (const room of ['Shop', 'Listings', 'Orders', 'Analytics', 'Promotions', 'Reviews', 'Messages']) {
      expect(screen.getByRole('button', { name: new RegExp(`^${room}`) })).toBeInTheDocument();
    }
    expect(screen.getByText(/Purchases are not open yet/)).toBeInTheDocument();
  });

  it('has no Cart, Checkout or Buy tab while purchases are closed', () => {
    render(<KeyboardProvider><MarketplaceLensPage /></KeyboardProvider>);
    expect(screen.queryByRole('button', { name: /cart|checkout|buy/i })).not.toBeInTheDocument();
  });
});
