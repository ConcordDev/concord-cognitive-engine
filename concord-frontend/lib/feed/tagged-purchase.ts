/**
 * Buying a product tagged in a feed post.
 *
 * A tag carries a listing id plus the title/price shown at tag time — those
 * are for display only. The purchase goes through the real marketplace
 * purchase (`POST /api/economy/marketplace/purchase`), which reads the price
 * and seller from the listing, records a purchase (CREATED → FULFILLED, the
 * buyer's entitlement) and pays royalties. The browser never sends a price,
 * a seller, or a raw coin transfer.
 */

export interface TaggedListing {
  listingId: string;
  title: string;
  price: number;
  imageUrl?: string;
  sellerId?: string;
}

export type TaggedPurchaseResult =
  | { ok: true; purchaseId: string; amount: number }
  | { ok: false; message: string };

type Poster = (url: string, body: Record<string, unknown>) => Promise<{ data?: unknown }>;

const MESSAGES: Record<string, string> = {
  listing_not_found_or_inactive: 'This listing is no longer available.',
  cannot_buy_own_listing: "You can't buy your own listing.",
  insufficient_balance: 'Not enough coin for this purchase.',
  missing_listing_id: 'This tag has no listing to buy.',
};

/** A plain-language message for a purchase error code. */
export function purchaseErrorMessage(code: unknown): string {
  const c = typeof code === 'string' ? code : '';
  if (MESSAGES[c]) return MESSAGES[c];
  if (c.startsWith('insufficient_balance')) return MESSAGES.insufficient_balance;
  return 'The purchase did not go through. Nothing was charged.';
}

/** Buy a tagged listing. Only the listing id leaves the browser. */
export async function buyTaggedListing(post: Poster, listingId: string): Promise<TaggedPurchaseResult> {
  if (!listingId) return { ok: false, message: MESSAGES.missing_listing_id };
  try {
    const res = await post('/api/economy/marketplace/purchase', { listing_id: listingId });
    const data = (res?.data || {}) as { ok?: boolean; purchaseId?: string; amount?: number; error?: string };
    if (data.ok && data.purchaseId) {
      return { ok: true, purchaseId: data.purchaseId, amount: Number(data.amount) };
    }
    return { ok: false, message: purchaseErrorMessage(data.error) };
  } catch (err) {
    const code = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
    return { ok: false, message: purchaseErrorMessage(code) };
  }
}
