// FIX-dx-platform-011 (Get Started leg) — the onboarding step-1 cards
// linked the VS Code / JetBrains marketplace listings, both 404 (the
// extensions were never published; re-verified 404 at walk time,
// 2026-11-29). The panels' half of this ticket was fixed in the audit
// sweep (dx-editor-links-011); the page's own cards still carried the
// dead links. Pin: no anchor anywhere on the page points at either dead
// listing, the not-published truth renders for both editors, and the
// working web-editor route is offered.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'tester' } }) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: React.PropsWithChildren) => React.createElement(React.Fragment, null, children),
}));
vi.mock('@/components/lens/RecentMineCard', () => ({ RecentMineCard: () => null }));
vi.mock('@/components/lens/AutoActionStrip', () => ({ AutoActionStrip: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/dx-platform/DevToolingPulse', () => ({ DevToolingPulse: () => null }));
vi.mock('@/components/dx-platform/DxWorkbench', () => ({ DxWorkbench: () => null }));

import DxPlatformPage from '@/app/lenses/dx-platform/page';

function jsonOf(body: unknown) {
  return Promise.resolve({ ok: true, json: () => Promise.resolve(body) } as Response);
}

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', vi.fn(() => jsonOf({ ok: true, result: { ok: true, progress: {} } })));
});

describe('dx-platform Get Started cards (FIX-dx-platform-011)', () => {
  it('no dead marketplace links; both editors state not published yet; web editor routed', async () => {
    const { container } = render(<DxPlatformPage />);
    const notes = await screen.findAllByText(/not\s+published yet/);
    expect(notes.length).toBeGreaterThanOrEqual(2);
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href') || '');
    expect(hrefs.some((h) => h.includes('marketplace.visualstudio.com'))).toBe(false);
    expect(hrefs.some((h) => h.includes('plugins.jetbrains.com'))).toBe(false);
    expect(hrefs.some((h) => h.includes('/lenses/dx-platform/web-editor'))).toBe(true);
  });
});
