/**
 * Crypto — The Coin Cabinet (Tier 2 #7, money off): honesty pins.
 *  - trading-not-open / not-advice line; rooms once
 *  - allocation shares + valued total reconcile; unvalued named, never $0
 *  - no buy/sell/swap/send/stake buttons; watch-only keys copy
 *  - manifest REAL_WORKSPACE, no ticker/send/swap copy
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
import CoinCabinet from '@/components/crypto/CoinCabinet';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const STATE = {
  moneyOff: true,
  honesty: 'Trading is not open yet — this is a record of what you hold. Prices can fall as well as rise; this is not financial advice.',
  staleThresholdHours: 24,
  valuedTotalUsd: 40000, unvaluedSymbols: ['OBS'],
  allocationBasis: 'Shares of $40,000 valued holdings only; unvalued excluded: OBS.',
  allocation: [
    { symbol: 'bitcoin', ticker: 'BTC', valueUsd: 30000, pct: 75 },
    { symbol: 'ethereum', ticker: 'ETH', valueUsd: 10000, pct: 25 },
  ],
  holdings: [
    { symbol: 'bitcoin', ticker: 'BTC', chains: ['bitcoin'], qty: 0.5, lotCount: 1, sources: ['TEST statement'], statusWords: 'Recorded by you', priceUsd: 60000, priceSource: 'TEST feed', priceObservedAt: '2026-12-20T00:00:00.000Z', priceStale: true, valueUsd: 30000, sharePct: 75, lots: [{ id: 'l1', qty: 0.5, chain: 'bitcoin' }] },
    { symbol: 'ethereum', ticker: 'ETH', chains: ['ethereum'], qty: 4, lotCount: 1, sources: ['TEST statement'], statusWords: 'Recorded by you', priceUsd: 2500, priceSource: 'TEST feed', priceObservedAt: '2026-12-23T00:00:00.000Z', priceStale: false, valueUsd: 10000, sharePct: 25, lots: [{ id: 'l2', qty: 4, chain: 'ethereum' }] },
    { symbol: 'obscure-coin', ticker: 'OBS', chains: ['ethereum'], qty: 10, lotCount: 1, sources: ['TEST statement'], statusWords: 'Recorded by you', priceUsd: null, priceSource: null, priceObservedAt: null, priceStale: null, valueUsd: null, sharePct: null, lots: [{ id: 'l3', qty: 10, chain: 'ethereum' }] },
  ],
  series: [{ symbol: 'bitcoin', ticker: 'BTC', source: 'TEST feed', updatedAt: '2026-12-23T00:00:00.000Z', changePct: 10, changeWords: 'Up 10% across 2 recorded price points. Past recorded prices do not predict future prices.', points: [{ at: '2026-12-21T00:00:00.000Z', priceUsd: 50000, source: 'TEST feed' }, { at: '2026-12-23T00:00:00.000Z', priceUsd: 55000, source: 'TEST feed' }] }],
  wallets: [{ id: 'w1', name: 'TEST watch', network: 'ethereum', addressDisplay: '0x5290…9EE7', masked: true, syncStatus: 'recorded', lastSyncedAt: null, note: 'Recorded by you — not synced. Keys are never shown here.' }],
  alerts: [], approvals: [], activity: [{ id: 'a1', group: 'Recorded', text: 'Holding recorded: 0.5 BTC', provenance: 'TEST statement', at: '2026-12-23T00:00:00.000Z' }],
  counts: { holdings: 3, wallets: 1, alerts: 0, approvals: 0 },
};
beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_d: string, action: string) =>
    Promise.resolve({ data: { ok: true, result: action === 'cabinet-state' ? STATE : {}, error: null } }));
});

describe('Coin Cabinet', () => {
  it('honesty line, rooms once, allocation reconciles, unvalued named', async () => {
    render(<CoinCabinet />);
    expect(await screen.findByText(/Trading is not open yet/)).toBeTruthy();
    expect(screen.getByText(/typed price moves nothing/)).toBeTruthy();
    for (const room of ['Portfolio', 'Chart', 'Wallets', 'Alerts', 'Approvals', 'Activity']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${room}`) }).length).toBe(1);
    }
    expect(screen.getByText('$40,000.00')).toBeTruthy();
    expect(screen.getByText(/75% · \$30,000\.00/)).toBeTruthy();
    expect(screen.getByText(/unvalued \(no sourced price\): OBS/)).toBeTruthy();
    expect(screen.getByText(/Unvalued — no sourced price yet/)).toBeTruthy();
    expect(screen.getByText(/STALE \(older than 24h\)/)).toBeTruthy();
  });
  it('no trading buttons anywhere', async () => {
    render(<CoinCabinet />);
    await screen.findByText(/Trading is not open yet/);
    for (const name of [/^buy/i, /^sell/i, /swap/i, /^send crypto/i, /stake/i, /checkout/i]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByRole('button', { name: /Send snapshot to Finance/ })).toBeTruthy();
  });
  it('wallets room: watch-only, masked, keys copy', async () => {
    render(<CoinCabinet />);
    await screen.findByText(/Trading is not open yet/);
    fireEvent.click(screen.getByRole('button', { name: /^Wallets/ }));
    expect(await screen.findByText(/Keys are never shown here/)).toBeTruthy();
    expect(screen.getByText('0x5290…9EE7')).toBeTruthy();
    expect(screen.getByText(/never enter a seed phrase or private key/i)).toBeTruthy();
  });
  it('chart only recorded points with source + no prediction', async () => {
    render(<CoinCabinet />);
    await screen.findByText(/Trading is not open yet/);
    fireEvent.click(screen.getByRole('button', { name: /^Chart/ }));
    expect(await screen.findByText(/do not predict future prices/)).toBeTruthy();
    expect(screen.getAllByText(/TEST feed/).length).toBeGreaterThan(0);
  });
  it('manifest: REAL_WORKSPACE, no ticker/send/swap promises', () => {
    const m = LENS_MANIFESTS.find(x => x.domain === 'crypto');
    expect(m?.dataTier).toBe('REAL_WORKSPACE');
    const copy = JSON.stringify(m);
    expect(copy).not.toMatch(/crypto:ticker|Send records|Swap shows/);
    expect(copy).toMatch(/Trading is not open yet/);
  });
});
