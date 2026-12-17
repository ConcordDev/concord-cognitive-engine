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
 * bottom-8 on desktop). The old Practice shell (ClioShell) and its stacking
 * test were removed with the dead workbench (Legal dossier step 1).
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/disputes/CasesPanel', () => ({ CasesPanel: () => null }));
vi.mock('@/components/ethics/DecisionToolkit', () => ({ DecisionToolkit: () => null }));
vi.mock('@/components/ethics/PhilosophyStack', () => ({ PhilosophyStack: () => null }));
vi.mock('@/components/audit/ComplianceSuite', () => ({ ComplianceSuite: () => null }));
vi.mock('@/components/privacy/DataControlsPanel', () => ({ DataControlsPanel: () => null }));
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

const viewport = { isMobile: false, isTouch: false };
vi.mock('@/hooks/useViewport', () => ({ useViewport: () => viewport }));

import LegalLensPage from '@/app/lenses/legal/page';

describe('Legal dossier step 12 — one room switcher on a phone', () => {
  it('drops the top rail on a phone so the bottom room bar is the only switcher', () => {
    viewport.isMobile = true; viewport.isTouch = true;
    render(<LegalLensPage />);
    expect(screen.queryByRole('navigation', { name: 'Chambers rooms' })).toBeNull();
    viewport.isMobile = false; viewport.isTouch = false;
  });
});

describe('FIX-legal-010 — Chambers room rail on a narrow desktop window', () => {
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

describe('Legal dossier step 1 — no workbench strip, no dead links', () => {
  it('the shell renders without the workbench or its code-labelled buttons', () => {
    const { container } = render(<LegalLensPage />);
    expect(container.textContent).not.toMatch(/Legal workbench|deadlineCheck|conflictCheck/);
  });
  it('the Legal destination no longer lists Audit, Ethics, Privacy or Law as strip links', async () => {
    const { DESTINATIONS } = await import('@/lib/destinations');
    const legal = DESTINATIONS.find((d: { id: string }) => d.id === 'legal') as { absorbs?: string[] };
    expect(legal.absorbs).toEqual([]);
  });
});
