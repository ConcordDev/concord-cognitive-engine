'use client';

/**
 * Fashion — The Cleaner's Rail (approved look 2026-12-22 17:28 ET).
 * Thin route shell only. Previous fashion panels (closet, outfits,
 * calendar, capsule, plan, resale, social, quiz, moodboard, trend,
 * wishlist, feed) remain in components/fashion unmounted for this
 * redesign (do-not-rewire); items/outfits/wear log/packing/capsules/
 * lookbooks/wishlist/social read through existing fashion macros
 * plus rail-* in server/domains/fashion.js.
 */
import CleanersRail from '@/components/fashion/CleanersRail';

export default function FashionLensPage() {
  return <CleanersRail />;
}
