// FIX-ocean-008 successor pin — the Tide Staff surface is an enamel
// light panel with ink text by construction, never a fixed dark
// panel whose heading flips unreadable in Light theme.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import React from 'react';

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
    expect(section.className).toContain('bg-[#E8EEF2]');
    expect(section.className).toContain('text-[#17344A]');
    expect(container.innerHTML).not.toContain('bg-[#111]');
    expect(screen.getByText(/No station chosen/)).toBeTruthy();
  });
});
