/// <reference types="@testing-library/jest-dom/vitest" />
// Pins for the Pair 3 personas repairs (Review 5 filings):
//  PS-F1 — the persona detail never displayed the entered voice or
//    category, though both are collected at create, persist, and
//    ride the remix/save paths. The detail header now shows them.
//  personas-010 (remaining leg) — the "+ New persona from scratch"
//    button measured 36px high (py-2: 8+8 around a 20px line),
//    under the 40px tap-target floor. It now carries py-2.5
//    (10+10+20 = 40px). jsdom cannot measure layout height, so the
//    leg pins the class form; Review 5's pixel re-measure on deploy
//    is the settling proof, as with the logistics caption pin.
//
// Run: ./node_modules/.bin/vitest run tests/personas-detail-and-height.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

// ── PS-F1: the real detail panel over a mocked persona envelope ──
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me-1', username: 'tester' } }) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));
vi.mock('@/components/personas/persona-envelope', () => ({
  runPersona: async (action: string) => {
    if (action === 'get') return { ok: true, error: null, data: { persona: { id: 'persona_1', name: 'Sage', tagline: 'Measured', personality: 'Exact.', voice: 'wise', greeting: 'Greetings.', category: 'mentor', tags: [], portrait: 'data:,', version: 1, published: false, installCount: 0, chatCount: 0, rating: 0, ratingCount: 0, exampleDialogue: [], contentHash: 'abc', isAuthor: true, authorUserId: 'me-1' }, reviews: [] } };
    if (action === 'stats') return { ok: true, error: null, data: { installCount: 0, chatCount: 0, version: 1, rating: 0, ratingCount: 0, distribution: [], published: false, isAuthor: true } };
    if (action === 'versions') return { ok: true, error: null, data: { versions: [] } };
    return { ok: true, error: null, data: {} };
  },
}));

// ── personas-010: the real page over headless stubs (lens-states form) ──
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children) }));
vi.mock('@/components/lens/RecentMineCard', () => ({ RecentMineCard: () => null }));
vi.mock('@/components/lens/AutoActionStrip', () => ({ AutoActionStrip: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LensVerticalHero', () => ({ LensVerticalHero: () => null }));
vi.mock('@/components/personas/CharacterStudio', () => ({ CharacterStudio: () => null }));
vi.mock('@/components/personas/PersonaEditor', () => ({ PersonaEditor: () => null }));
vi.mock('@/components/personas/PersonaMarketplace', () => ({ PersonaMarketplace: () => null }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
const lensRunMock = vi.fn(async () => ({ data: { ok: true, result: { personas: [] }, error: null } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));

import { PersonaDetailPanel } from '@/components/personas/PersonaDetailPanel';
import PersonasPage from '@/app/lenses/personas/page';

describe('PS-F1 — the detail displays the entered voice and category', () => {
  it('renders Voice and Category in the header', async () => {
    (Element.prototype as any).scrollTo = vi.fn();
    render(<PersonaDetailPanel personaId="persona_1" onEdit={() => {}} onChanged={() => {}} onClose={() => {}} />);
    expect(await screen.findByText(/Voice:/)).toBeInTheDocument();
    expect(screen.getByText('wise')).toBeInTheDocument();
    expect(screen.getByText(/Category:/)).toBeInTheDocument();
    expect(screen.getByText('mentor')).toBeInTheDocument();
  });
});

describe('personas-010 — the from-scratch button meets the 40px floor', () => {
  it('carries a >=40px tap-target form (min-h-11 or py-2.5), not the bare 36px form', async () => {
    render(<PersonasPage />);
    const createTab = await screen.findByRole('button', { name: /^create$/i });
    fireEvent.click(createTab);
    const btn = await screen.findByRole('button', { name: /\+ New persona from scratch/ });
    // The defect was a 36px target (py-2, no min-height). Two cure shapes
    // satisfy the 40px floor: this stack's py-2.5, and main's min-h-11
    // (44px), which the 2026-12-03 main-merge carried. The pin asserts the
    // floor, not one shape: either class passes; the bare py-2 form fails.
    expect(btn.className).toMatch(/(min-h-11|py-2\.5)/);
    if (!/min-h-11/.test(btn.className)) {
      expect(btn.className).not.toMatch(/(^|\s)py-2(\s|$)/);
    }
  });
});
