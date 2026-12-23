/**
 * Marketplace — The Market Hall (2026-12-23): money-off honesty pins.
 *  - banner exact sense; no cart/checkout/buy, no amounts anywhere
 *  - counts one basis: low stock inside published, stated in words
 *  - draft = back room, no public views; free stays Free; priced
 *    listings show words, not a number, while purchases are closed
 *  - publish notice only after server confirmation
 *  - manifest: REAL_LIVE tier, no buy action, no royalty/fee copy
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'seller_a', username: 'alice' } }) }));

import MarketHall from '@/components/marketplace/MarketHall';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const LISTINGS = [
  { id: 'l1', number: 'L-00001', ownerId: 'seller_a', title: 'TEST free mug', kind: 'physical_good', priceUsd: 0, description: 'A sturdy mug', tags: ['ceramic'], images: [], stockQty: 3, status: 'published', createdAt: '2026-12-20T00:00:00Z', publishedAt: '2026-12-20T00:00:00Z' },
  { id: 'l2', number: 'L-00002', ownerId: 'seller_a', title: 'TEST draft scarf', kind: 'physical_good', priceUsd: 40, description: '', tags: [], images: [], stockQty: 2, status: 'draft', createdAt: '2026-12-21T00:00:00Z', publishedAt: null },
  { id: 'l3', number: 'L-00003', ownerId: 'seller_a', title: 'TEST priced print', kind: 'merch_print', priceUsd: 25, description: 'Print', tags: ['art'], images: [], stockQty: 9, status: 'published', createdAt: '2026-12-19T00:00:00Z', publishedAt: '2026-12-19T00:00:00Z' },
];
let listings = LISTINGS.map((l) => ({ ...l }));

function setBackend() {
  listings = LISTINGS.map((l) => ({ ...l }));
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_domain: string, action: string, input: Record<string, unknown> = {}) => {
    const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });
    switch (action) {
      case 'shop-get': return ok({ shop: { id: 'shop1', ownerId: 'seller_a', name: "Alice's shop", slug: 'alice', tagline: '', bio: '', active: true, policies: {} } });
      case 'listings-list': return ok({ listings: listings.map((l) => ({ ...l })) });
      case 'storefront-browse': return ok({
        total: listings.filter((l) => l.status === 'published').length,
        listings: listings.filter((l) => l.status === 'published').map((l) => ({
          listingId: l.id, sellerId: 'seller_a', shopName: "Alice's shop", number: l.number,
          title: l.title, kind: l.kind, priceUsd: l.priceUsd, description: l.description,
          tags: l.tags, images: [], stockQty: l.stockQty, avgRating: null, reviewCount: 0,
          salesCount: 0, publishedAt: l.publishedAt,
        })),
      });
      case 'orders-list': return ok({ orders: [] });
      case 'promotions-list': return ok({ promotions: [] });
      case 'coupons-list': return ok({ coupons: [] });
      case 'reviews-list': return ok({ reviews: [], count: 0, avgRating: null, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } });
      case 'messages-threads': return ok({ threads: [] });
      case 'inventory-alerts': return ok({ alerts: [{ listingId: 'l1', title: 'TEST free mug', level: 'low_stock', stockQty: 3 }] });
      case 'analytics-by-listing': return ok({ listings: listings.map((l) => ({ listingId: l.id, title: l.title, status: l.status, views: l.id === 'l1' ? 7 : 0, orders: 0 })) });
      case 'listings-publish': {
        const l = listings.find((x) => x.id === input.id)!;
        l.status = 'published'; l.publishedAt = '2026-12-23T00:00:00Z';
        return ok({ listing: l });
      }
      case 'saved-searches-list': return ok({ savedSearches: [] });
      default: return Promise.resolve({ data: { ok: false, result: null, error: `unexpected ${action}` } });
    }
  });
}
beforeEach(() => setBackend());

describe('market hall — money off', () => {
  it('banner, rooms once, no cart/checkout/buy and no amounts', async () => {
    const { container } = render(<MarketHall />);
    expect(await screen.findByText(/Purchases are not open yet/)).toBeInTheDocument();
    expect(screen.getByText(/Free listings stay free/)).toBeInTheDocument();
    for (const room of ['Shop', 'Listings', 'Orders', 'Analytics', 'Promotions', 'Reviews', 'Messages']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${room}`) })).toHaveLength(1);
    }
    expect(screen.queryByRole('button', { name: /cart|checkout|buy now/i })).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\$\d|\bCC\b|commission|payout|earnings/i);
    expect(container.textContent).not.toMatch(/Simulated/);
    // Priced listing shows words, not its number; free stays Free.
    expect(await screen.findByText('TEST priced print')).toBeInTheDocument();
    expect(screen.getByText('Priced — purchases not open')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\b25\b.*print|print.*\b25\b/);
    expect(screen.getAllByText('Free').length).toBeGreaterThan(0);
    // Draft never in the arcade.
    expect(screen.queryByText('TEST draft scarf')).not.toBeInTheDocument();
    // Shop status wording agrees purchases are closed.
    expect(screen.getByText(/Storefront visible in the hall — purchases are closed/)).toBeInTheDocument();
  });

  it('counts state one basis and draft has no public views', async () => {
    render(<MarketHall />);
    await screen.findByText(/Purchases are not open yet/);
    fireEvent.click(screen.getByRole('button', { name: /^Listings/ }));
    expect(await screen.findByText(/3 listings — 2 published · 1 draft/)).toBeInTheDocument();
    expect(screen.getByText(/low stock \(1\) and out of stock \(0\) are counted inside published/)).toBeInTheDocument();
    expect(screen.getByText(/Back room — not on the shelf, no public views/)).toBeInTheDocument();
    expect(screen.getByText(/7 recorded views/)).toBeInTheDocument();
  });

  it('publish puts draft on shelf only after server confirms', async () => {
    render(<MarketHall />);
    await screen.findByText(/Purchases are not open yet/);
    fireEvent.click(screen.getByRole('button', { name: /^Listings/ }));
    const publishButtons = await screen.findAllByRole('button', { name: 'Publish listing' });
    fireEvent.click(publishButtons[0]);
    expect(await screen.findByText(/is on the shelf — publishing confirmed by the server/)).toBeInTheDocument();
    await waitFor(() => expect(document.body.textContent).toMatch(/3 listings — 3 published · 0 drafts/));
  });

  it('manifest is REAL_LIVE with no buy action or royalty copy', () => {
    const m = LENS_MANIFESTS.find((x: { domain: string }) => x.domain === 'marketplace') as unknown as {
      dataTier: string; actions: string[]; emptyState: { caption: string }; firstRunGuide: { steps: { caption: string }[] };
    };
    expect(m).toBeTruthy();
    expect(m.dataTier).toBe('REAL_LIVE');
    expect(m.actions).not.toContain('buy');
    expect(m.actions).not.toContain('distribute_royalties');
    const copy = m.emptyState.caption + m.firstRunGuide.steps.map((s) => s.caption).join(' ');
    expect(copy).not.toMatch(/royalt|95%|64\.54|pay you forever/i);
    expect(copy).toMatch(/Purchases are not open yet/);
  });
});
