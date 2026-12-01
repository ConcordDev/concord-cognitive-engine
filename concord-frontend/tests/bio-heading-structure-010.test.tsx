/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-bio-010 — the bio lens's heading structure skips a level: B6's
 * live walk (2026-11-29, builder06) read the landing tab's headings as
 * H1 'Bio' → H3 'Homeostasis Metrics' → H3 'Growth Organs' — the page's
 * own section titles were <h3>s directly under the frame's <h1>, and
 * each tab's primary panel title (Molecular Workbench, Research bench,
 * Bio bench) was likewise an <h3>. The fix makes every lens-local
 * section/panel title an <h2> (the Sequence Analyzer already was),
 * restoring a sequential H1 → H2 outline. Tailwind's preflight leaves
 * heading sizes to the class list, and every retagged title keeps its
 * classes, so the rendering is unchanged.
 *
 * Out of scope, recorded in the commit: the duplicate H1 itself is the
 * shell topbar's LensTitle <h1> beside the frame's <h1> — shared
 * chrome on every lens page (observed fleet-wide at FIX-invariant-005
 * and FIX-council-013), a shell-desk item, not bio-local.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MolecularWorkbench } from '@/components/bio/MolecularWorkbench';
import { BioResearchPanel } from '@/components/bio/BioResearchPanel';
import { BioActionPanel } from '@/components/bio/BioActionPanel';
import { PipingProvider } from '@/components/panel-polish';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
  api: { get: vi.fn(async () => ({})), post: vi.fn(async () => ({})) },
  apiHelpers: { status: { get: vi.fn(async () => ({ data: {} })) } },
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: () => null, adaptToLiveFeedArticles: () => [] }));
vi.mock('@/components/research/ArxivPanel', () => ({ ArxivPanel: () => null }));
vi.mock('@/components/research/PubMedPanel', () => ({ PubMedPanel: () => null }));
vi.mock('@/components/bio/BioWorkbench', () => ({ default: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, isLive: false, lastUpdated: null, insights: [] }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [{
      data: {
        homeostasis: { energy: 0.5, coherence: 0.6, stability: 0.7, adaptation: 0.8 },
        systems: { homeostasis: { metrics: [{ name: 'Core temp', value: 0.62 }] } },
      },
    }],
    isLoading: false,
    isError: false,
    error: null,
    refetch: () => {},
  }),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@tanstack/react-query')>();
  return {
    ...orig,
    useQuery: () => ({
      data: { organs: [{ name: 'Heart', active: true }] },
      isError: false,
      error: null,
      refetch: () => {},
    }),
  };
});

import BioLensPage from '@/app/lenses/bio/page';

function headingOutline(root: HTMLElement): { level: number; text: string }[] {
  return Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((h) => ({
    level: Number(h.tagName.slice(1)),
    text: (h.textContent ?? '').trim(),
  }));
}

describe('FIX-bio-010 — bio heading structure', () => {
  it('the landing tab outline is sequential: H1, then H2 section titles, no skip', () => {
    const { container } = render(<BioLensPage />);
    const outline = headingOutline(container);
    expect(outline.length).toBeGreaterThanOrEqual(4);
    expect(outline[0]).toEqual({ level: 1, text: 'Bio' });
    const rest = outline.slice(1);
    // Every lens-local title on the tab is level 2 — the walk's H3s are gone.
    expect(rest.every((h) => h.level === 2)).toBe(true);
    const texts = rest.map((h) => h.text);
    expect(texts.some((t) => t.includes('Metrics'))).toBe(true);
    expect(texts).toContain('Growth Organs');
    expect(texts).toContain('Homeostasis Balance');
  });

  it('Molecular Workbench title is an H2', () => {
    render(<MolecularWorkbench />);
    expect(screen.getByRole('heading', { level: 2, name: 'Molecular Workbench' })).toBeTruthy();
  });

  it('Research bench title is an H2', () => {
    render(<BioResearchPanel />);
    expect(screen.getByRole('heading', { level: 2, name: 'Research bench' })).toBeTruthy();
  });

  it('Bio bench title is an H2', () => {
    render(
      <PipingProvider>
        <BioActionPanel />
      </PipingProvider>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Bio bench' })).toBeTruthy();
  });
});
