// FIX-mining-004 pin — mining placeholders stay legible in
// Light theme. The inputs flipped to a light background
// (bg-zinc-950 -> #fafafa in .light) but carried no
// placeholder colour, so the browser-default placeholder
// measured 2.35:1. Every mining placeholder input now
// carries a theme-flipping placeholder colour.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_lens: string, action: string) => ({
    data: { ok: true, result: action === 'site-list' ? { sites: [] } : null },
  })),
}));

import { MineSiteManager } from '@/components/mining/MineSiteManager';

describe('FIX-mining-004 — placeholder contrast', () => {
  it('Site name placeholder carries the theme-flipping colour', async () => {
    render(<MineSiteManager />);
    const input = await screen.findByPlaceholderText('Site name');
    expect(input.className).toContain('placeholder:text-lattice-text/70');
  });

  it('sibling placeholders carry it too', async () => {
    render(<MineSiteManager />);
    for (const label of ['commodity', 'tonnes']) {
      const input = await screen.findByPlaceholderText(label);
      expect(input.className).toContain('placeholder:text-lattice-text/70');
    }
  });
});
