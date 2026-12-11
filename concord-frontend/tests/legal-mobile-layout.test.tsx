/**
 * FIX-legal-010 — Legal at 390px.
 *
 * Three stacked defects (old page): the workbench sub-tab strip was a
 * scroll-edge pill strip (Q&A and Case Law off-screen); the Practice
 * shell's fixed w-44 left rail ate ~half the viewport and clipped the
 * Matters pane and its create form; the page's own "Ask a question"
 * button sat at bottom-8 inside the mobile nav zone.
 *
 * Chambers re-pins the first leg (2026-12-11): the five-workbench strip
 * is now a six-room rail — vertical on desktop, a horizontally
 * scrollable strip below lg (overflow-x-auto, whitespace-nowrap
 * buttons), so every room stays reachable at 390px. The Ask button
 * keeps the mobile CTA line (bottom calc(4rem + safe-area) below lg,
 * bottom-8 on desktop). The ClioShell leg is unchanged: the Practice
 * shell still stacks below sm, and its test below is untouched.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/mobile/MobileTabBar', () => ({ MobileTabBar: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/ShellPreview', () => ({ ShellPreview: () => null }));
vi.mock('@/components/lens/LensAgentFab', () => ({ default: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/feeds/LensFeedPanel', () => ({ LensFeedPanel: () => null }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: () => null }));
vi.mock('@/components/legal/ClioSection', () => ({ ClioSection: () => <div>practice workbench</div> }));
vi.mock('@/components/legal/ContractAnalyzer', () => ({ default: () => null }));
vi.mock('@/components/legal/CaseTracker', () => ({ default: () => null }));
vi.mock('@/components/legal/LegalQA', () => ({ default: () => null }));
vi.mock('@/components/legal/LegalCaseSearch', () => ({ LegalCaseSearch: () => null }));
vi.mock('@/components/legal/LegalActionPanel', () => ({ LegalActionPanel: () => null }));
vi.mock('@/components/legal/CourtProcedureReference', () => ({ CourtProcedureReference: () => null }));
vi.mock('@/components/panel-polish', () => ({
  PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ data: null, insights: [], isLive: false, lastUpdated: null }),
}));

import LegalLensPage from '@/app/lenses/legal/page';
import { ClioShell } from '@/components/legal/ClioShell';

describe('FIX-legal-010 — Chambers room rail at 390px', () => {
  it('scrolls horizontally below lg so all six rooms stay reachable', () => {
    render(<LegalLensPage />);
    const nav = screen.getByRole('navigation', { name: 'Chambers rooms' });
    expect(nav.className).toContain('overflow-x-auto');
    expect(nav.className).toContain('lg:flex-col');
    for (const label of ['Matters', 'Time & Trust', 'Contracts', 'Research', 'Docket', 'Intake & Conflicts']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    const ask = screen.getByRole('button', { name: /Ask a question/ });
    expect(ask.className).toContain('bottom-[calc(4rem+env(safe-area-inset-bottom,0px))]');
    expect(ask.className).toContain('lg:bottom-8');
  });
});

describe('FIX-legal-010 — Practice shell at 390px', () => {
  it('stacks: rail becomes a full-width strip and the main pane takes the width', () => {
    const { container } = render(
      <ClioShell activeNav="matters" onNavChange={() => {}}>
        <div>matters pane</div>
      </ClioShell>,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('flex-col');
    expect(root.className).toContain('sm:flex-row');
    const aside = container.querySelector('aside');
    expect(aside!.className).toContain('w-full');
    expect(aside!.className).toContain('sm:w-44');
    const main = container.querySelector('main');
    expect(main!.className).toContain('min-w-0');
    expect(screen.getByText('matters pane')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Matters/ })).toBeTruthy();
  });
});
