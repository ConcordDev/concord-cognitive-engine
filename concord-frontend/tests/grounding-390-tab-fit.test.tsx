/**
 * FIX-grounding-002 (390px leg) — the grounding destination strip must not
 * clip the Reality Anchor pill at rest on a 390px viewport. The shared
 * NorthStarFrame strip keeps the founder-ruled scroll shape (pills never
 * shrink or wrap), so the lens's own tab labels carry the fit: the
 * fact-check destination's pill reads "Fact-Check" instead of the longer
 * "Fact-Check Workbench", which pushed the strip 12px past the edge and
 * left Reality Anchor 7px clipped at rest.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import React from 'react';

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/ConnectiveTissueBar', () => ({ ConnectiveTissueBar: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/grounding/ClaimVerificationPanel', () => ({ ClaimVerificationPanel: () => null }));
vi.mock('@/components/grounding/FactGroundingWorkbench', () => ({ FactGroundingWorkbench: () => null }));
vi.mock('@/components/grounding/SensorGroundingPanel', () => ({ SensorGroundingPanel: () => null }));
vi.mock('@/components/grounding/MindfulnessFeed', () => ({ MindfulnessFeed: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/community/reddit-flag', () => ({
  isCommunityRedditEnabled: () => false,
  omitCommunityRedditViews: <T extends { id: string }>(items: T[], omit: string[]) =>
    items.filter((item) => !omit.includes(item.id)),
}));
vi.mock('@/lib/community/CommunityRedditSlot', () => ({
  CommunityRedditSlot: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import GroundingLensPage from '@/app/lenses/grounding/page';

describe('grounding destinations — 390px tab fit (FIX-grounding-002)', () => {
  it('the strip names Fact-Check and Reality Anchor with the short pill label', () => {
    render(<GroundingLensPage />);
    const nav = screen.getByRole('navigation', { name: 'Grounding destinations' });
    expect(within(nav).getByRole('button', { name: /^Fact-Check$/ })).toBeTruthy();
    expect(within(nav).getByRole('button', { name: /^Reality Anchor$/ })).toBeTruthy();
    expect(within(nav).queryByRole('button', { name: /Fact-Check Workbench/ })).toBeNull();
  });
});
