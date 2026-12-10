// FIX-metalearning-009 pin — tab count-badge digits and input
// placeholders meet the 4.5:1 bar (Review 5 SPLIT, draw q1728, 2026-12-07;
// lens-review metalearning.md:413). B8's live premise (2026-12-08,
// Tester, live main 6b18acddaf) reproduced the badge failure — all 10
// digits ~1.30–1.34:1 — and found the three input placeholders also
// failing at 4.00:1, against the filing's 4.52:1 borderline pass.
// Cure: kbd digits text-white/30 -> text-zinc-300 (11.23:1 inactive,
// 8.26:1 active; light-theme remap #3f3f46 keeps 9.18:1); the three
// StrategiesDeskPanel inputs get placeholder:text-gray-400 (7.63:1
// dark; the light variant rule added in globals.css keeps 6.94:1).
// The shared .input-lattice token keeps placeholder:text-gray-500 —
// the token is under the assembly's F0 rework (open PR #3126, Step 52),
// so B8 cures the three metalearning inputs locally and flags the
// token as follow-on work, not a silent duplicate of the assembly.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

afterEach(() => cleanup());

vi.mock('@/lib/api/client', () => ({
  apiHelpers: {
    metalearning: {
      status: () => Promise.resolve({ data: { status: { strategies: 0, curriculums: 0, adaptations: 0, outcomes: 0 } } }),
      strategies: () => Promise.resolve({ data: { strategies: [] } }),
      bestStrategy: () => Promise.resolve({ data: {} }),
      adaptations: () => Promise.resolve({ data: { adaptations: [] } }),
      curricula: () => Promise.resolve({ data: { curricula: [] } }),
      deleteCurriculum: () => Promise.resolve({ data: { ok: true } }),
      curriculum: () => Promise.resolve({ data: {} }),
      createStrategy: () => Promise.resolve({ data: {} }),
      recordOutcome: () => Promise.resolve({ data: {} }),
      adaptStrategy: () => Promise.resolve({ data: {} }),
      deleteStrategy: () => Promise.resolve({ data: {} }),
    },
  },
}));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, insights: [], alerts: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => {} }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/ConnectiveTissueBar', () => ({ ConnectiveTissueBar: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/metalearning/SpacedRepetitionPanel', () => ({ SpacedRepetitionPanel: () => null }));
vi.mock('@/components/metalearning/LearningPlanPanel', () => ({ LearningPlanPanel: () => null }));
vi.mock('@/components/metalearning/TechniqueLibraryPanel', () => ({ TechniqueLibraryPanel: () => null }));
vi.mock('@/components/metalearning/ProgressAnalyticsPanel', () => ({ ProgressAnalyticsPanel: () => null }));
vi.mock('@/components/metalearning/GoalTrackerPanel', () => ({ GoalTrackerPanel: () => null }));
vi.mock('@/components/metalearning/StrategyExperimentPanel', () => ({ StrategyExperimentPanel: () => null }));
vi.mock('@/components/metalearning/StudyJournalPanel', () => ({ StudyJournalPanel: () => null }));
vi.mock('@/components/metalearning/AnalysisPanel', () => ({ AnalysisPanel: () => null }));
vi.mock('@/components/metalearning/ResearchFeedPanel', () => ({ ResearchFeedPanel: () => null }));
vi.mock('@/components/metalearning/MetalearningFeed', () => ({ MetalearningFeed: () => null }));
vi.mock('framer-motion', () => {
  const passthrough = (tag: string) => {
    const C = ({ children, ...props }: Record<string, unknown>) => React.createElement(tag, props, children as React.ReactNode);
    return C;
  };
  return { motion: new Proxy({}, { get: (_t, tag: string) => passthrough(tag) }) };
});

import MetalearningLensPage from '@/app/lenses/metalearning/page';
import { StrategiesDeskPanel } from '@/components/metalearning/StrategiesDeskPanel';

function withQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe('FIX-metalearning-009 — badge digits and placeholders reach 4.5:1', () => {
  it('all 10 tab kbd digits carry a light-enough color (no text-white/30)', () => {
    const { container } = withQuery(<MetalearningLensPage />);
    const kbds = container.querySelectorAll('kbd');
    expect(kbds.length).toBe(10);
    kbds.forEach((kbd) => {
      expect(kbd.className).toContain('text-zinc-300');
      expect(kbd.className).not.toContain('text-white/30');
    });
  });

  it('the three StrategiesDeskPanel inputs carry placeholder:text-gray-400', async () => {
    withQuery(<StrategiesDeskPanel />);
    for (const label of ['Strategy name', 'Subject domain', 'Topic to learn', 'Filter by name']) {
      const input = await screen.findByPlaceholderText(new RegExp(label));
      expect(input.className).toContain('placeholder:text-gray-400');
      expect(input.className).not.toContain('placeholder:text-gray-500');
    }
  });

  it('guard: tabs still switch views and the strategy name input still accepts text', async () => {
    const { container } = withQuery(<MetalearningLensPage />);
    const spacedTab = screen.getByRole('button', { name: /Spaced/ });
    expect(spacedTab.getAttribute('aria-current')).toBeNull();
    fireEvent.click(spacedTab);
    expect(spacedTab.getAttribute('aria-current')).toBe('page');
    expect(container.querySelectorAll('kbd').length).toBe(10);

    const { unmount } = withQuery(<StrategiesDeskPanel />);
    const nameInput = (await screen.findByPlaceholderText(/Strategy name/)) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'probe' } });
    expect(nameInput.value).toBe('probe');
    unmount();
  });
});
