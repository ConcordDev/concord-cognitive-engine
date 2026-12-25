'use client';

/**
 * Travel — The Steamer Trunk (approved look 2026-12-22).
 * Thin route shell only. The previous TripIt/Hopper-style panels remain
 * in components/travel unmounted for this redesign (do not rewire their
 * price-watch/search/inbox/loyalty surfaces here); existing trips,
 * itinerary, bookings, budgets, checklists and travel documents read
 * through the trunk-* macros in server/domains/travel.js.
 */
import SteamerTrunk from '@/components/travel/SteamerTrunk';

export default function TravelLensPage() {
  return <SteamerTrunk />;
}
