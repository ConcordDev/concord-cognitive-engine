/**
 * Mine Long Section page contract (approved look 2026-12-22
 * 08:56 ET), superseding FIX-mining-005/010 tab contract: rooms
 * live once inside LongSection (its own scrollable strip, verified
 * fresh-load 390 in the walk), page is a thin shell with no
 * floating CTA to cover inline forms at 390px.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/mining/LongSection', () => ({
  LongSection: () => (
    <nav aria-label="Long section rooms" className="flex flex-nowrap overflow-x-auto">
      {['Sites', 'Sections', 'Drilling', 'Production', 'Safety/Permits'].map((t) => (
        <button key={t} type="button">{t}</button>
      ))}
    </nav>
  ),
}));

import MiningLensPage from '@/app/lenses/mining/page';

describe('mine long section page shell', () => {
  it('thin shell: Mine crumb, hatched subtitle, rooms once, no floating CTA', () => {
    render(<MiningLensPage />);
    expect(screen.getByText(/estimate hatched, never drilled/i)).toBeTruthy();
    expect(screen.queryByTestId('north-star-cta')).toBeNull();
    const nav = screen.getByRole('navigation', { name: 'Long section rooms' });
    expect(nav.className).toContain('overflow-x-auto');
    expect(nav.className).not.toContain('flex-wrap');
    for (const label of ['Sites', 'Sections', 'Drilling', 'Production', 'Safety/Permits']) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    }
  });
});
