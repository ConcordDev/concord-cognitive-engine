// FIX-ocean-008 successor pin — the Tide Staff surface is an enamel
// light panel with ink text by construction, never a fixed dark
// panel whose heading flips unreadable in Light theme.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

afterEach(() => cleanup());
vi.mock('@/lib/api/client', () => ({
  lensRun: async () => ({
    data: { ok: true, result: {
      spots: [], sessions: [], alerts: [], byKind: {}, avgRating: null, ratedCount: 0,
      aisConfigured: false, counts: { spots: 0, sessions: 0, alerts: 0, alertsEnabled: 0 },
      note: 'Choose a NOAA station.',
    }, error: null },
  }),
}));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));

import OceanLensPage from '@/app/lenses/ocean/page';

describe('FIX-ocean-008 — Tide Staff card follows the light enamel identity', () => {
  it('staff section is light enamel with ink text, not a fixed dark panel', async () => {
    const { container } = render(<OceanLensPage />);
    const section = await screen.findByLabelText('Ocean The Tide Staff');
    // Colours come from the lens tokens: enamel + ink by day, and a
    // night palette under the dark theme, so the heading never flips
    // unreadable in either theme.
    expect(section.className).toContain('ts-root');
    expect(section.className).toContain('bg-[color:var(--ts-bg)]');
    expect(section.className).toContain('text-[color:var(--ts-ink)]');
    const css = readFileSync(join(process.cwd(), 'components/ocean/tidestaff.css'), 'utf8');
    const day = css.slice(0, css.indexOf('html:not(.light)'));
    const night = css.slice(css.indexOf('html:not(.light) .ts-root'));
    expect(day).toMatch(/--ts-bg:\s*#e8eef2/i);
    expect(day).toMatch(/--ts-ink:\s*#17344a/i);
    expect(night).toMatch(/--ts-bg:\s*#0b1520/i);
    expect(night).toMatch(/--ts-ink:\s*#e2ecf3/i);
    expect(container.innerHTML).not.toContain('bg-[#111]');
    expect(screen.getByText(/No station chosen/)).toBeTruthy();
  });
});
