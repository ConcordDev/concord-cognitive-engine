'use client';

/**
 * Fashion — The Cleaner's Rail (approved look 2026-12-22 17:28 ET).
 * Thin route shell: LensShell + lens nav, then the rail.
 * Items/outfits/wear log/packing/capsules/lookbooks/wishlist/social
 * read through the existing fashion macros plus rail-* in
 * server/domains/fashion.js. The earlier tools are in the Studio room
 * (FashionTools.tsx).
 */
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import CleanersRail from '@/components/fashion/CleanersRail';

export default function FashionLensPage() {
  useLensNav('fashion');
  return (
    <LensShell lensId="fashion" asMain={false}>
      <div className="cr-root">
        <CleanersRail />
      </div>
    </LensShell>
  );
}
