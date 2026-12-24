/**
 * /lenses/marketing — Campaign Board page contract (Tier 2 redesign,
 * approved look 2026-12-22). The page mounts the Campaign Board inside
 * LensShell and nothing else: the old Hub / Execution Studio panels
 * (email send, workflows, landing pages, social, lead scoring, SEO,
 * CRM) remain in the tree unmounted and must not be re-wired here —
 * money is off, nothing is sent or published from this board.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'lens-shell' }, children),
}));
vi.mock('@/components/marketing/CampaignBoard', () => ({
  ROOMS: [['campaigns', 'Campaigns']],
  default: () => React.createElement('div', { 'data-testid': 'campaign-board' }, 'Campaign Board'),
}));

import MarketingLensPage from '@/app/lenses/marketing/page';

describe('marketing lens — Campaign Board page', () => {
  it('mounts the Campaign Board inside the shell', () => {
    render(<MarketingLensPage />);
    expect(screen.getByTestId('lens-shell')).toBeTruthy();
    expect(screen.getByTestId('campaign-board')).toBeTruthy();
  });

  it('does not import the unmounted send/scoring/SEO/workflow panels', () => {
    const src = readFileSync(join(process.cwd(), 'app/lenses/marketing/page.tsx'), 'utf8');
    for (const panel of [
      'MarketingEmailPanel', 'MarketingWorkflowsPanel', 'MarketingPagesPanel',
      'MarketingSocialPanel', 'MarketingScoringPanel', 'MarketingSEOPanel',
      'MarketingContactsPanel', 'MarketingDashboardSection', 'MarketingActionPanel',
      'MarketingFeed', 'RealtimeDataPanel',
    ]) {
      expect(src).not.toContain(`import { ${panel} }`);
      expect(src).not.toContain(`<${panel}`);
    }
    expect(src).toContain('CampaignBoard');
  });
});
