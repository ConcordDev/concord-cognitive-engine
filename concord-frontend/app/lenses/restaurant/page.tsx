'use client';

/**
 * Restaurant — The Pass (approved look 2026-12-22, Tier 1).
 * New app split out of Food (docs/lens-specs/restaurant-product-sheet.md):
 * calls food-domain pass-* actions, no new server domain. Old Yelp-style
 * directory/tips/check-ins/collections panels stay in components/food/
 * unmounted here — do not rewire. Manifest entry held for Home pass.
 */
export { default } from '@/components/restaurant/ThePass';
