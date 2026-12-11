// Buying a product tagged in a feed post goes through the real marketplace
// purchase. It used to send a plain coin transfer at the browser's price
// (hardcoded 10 CC to "platform"), recording no order and delivering nothing.

import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buyTaggedListing, purchaseErrorMessage } from '@/lib/feed/tagged-purchase';

describe('buyTaggedListing', () => {
  it('posts only the listing id to the marketplace purchase', async () => {
    const post = vi.fn(async () => ({ data: { ok: true, purchaseId: 'pur_1', amount: 25 } }));
    const r = await buyTaggedListing(post, 'mkt_abc');
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/economy/marketplace/purchase', { listing_id: 'mkt_abc' });
    expect(r).toEqual({ ok: true, purchaseId: 'pur_1', amount: 25 });
  });

  it('a refused purchase reports a plain reason, never success', async () => {
    const post = vi.fn(async () => {
      throw { response: { data: { ok: false, error: 'listing_not_found_or_inactive' } } };
    });
    const r = await buyTaggedListing(post, 'gone');
    expect(r).toEqual({ ok: false, message: 'This listing is no longer available.' });
  });

  it('an ok response without a purchase record is not treated as bought', async () => {
    const post = vi.fn(async () => ({ data: { ok: true } }));
    const r = await buyTaggedListing(post, 'mkt_abc');
    expect(r.ok).toBe(false);
  });

  it('no listing id → no request', async () => {
    const post = vi.fn();
    const r = await buyTaggedListing(post, '');
    expect(r.ok).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it('maps balance errors (including the ledger\'s detailed form) to plain language', () => {
    expect(purchaseErrorMessage('insufficient_balance:3:25')).toBe('Not enough coin for this purchase.');
    expect(purchaseErrorMessage('cannot_buy_own_listing')).toBe("You can't buy your own listing.");
    expect(purchaseErrorMessage(undefined)).toBe('The purchase did not go through. Nothing was charged.');
  });
});

describe('FeedTimelinePanel wiring', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'feed', 'FeedTimelinePanel.tsx'), 'utf8');

  it('no raw coin transfer and no invented price or seller', () => {
    expect(src).not.toContain("'/api/economy/transfer'");
    expect(src).not.toMatch(/price:\s*10\b/);
    expect(src).not.toContain("sellerId: 'platform'");
  });

  it('the picker searches real marketplace listings and tags their real id, title and price', () => {
    expect(src).toContain("'/api/economy/marketplace/listings'");
    expect(src).not.toContain('/api/marketplace-lens-registry/search');
    expect(src).toMatch(/listingId: item\.id,\s*title: item\.title,\s*price: item\.price,/);
  });

  it('Buy goes through buyTaggedListing and shows a refusal', () => {
    expect(src).toContain('buyTaggedListing(');
    expect(src).toContain('purchaseError.message');
  });
});
