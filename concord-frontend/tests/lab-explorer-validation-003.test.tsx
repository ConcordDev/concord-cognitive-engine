/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-lab-003 — premise correction, established at build time from the
 * code and B6's own walk script: the Explorer's constraint validation
 * ALREADY refuses in words — since 2026-11-14 (commit 8f8f0750b) a
 * named constraint with a blank or non-numeric bound, or min >= max,
 * is refused with a toast naming the parameter, and the title leg was
 * already cured (maxLength 200). B6's live walk (2026-11-29) entered
 * temperature min -1 / max 0 — a VALID range — and clicked Explore
 * with the Domain field empty, where explore() returned silently:
 * no message, no run. The walk recorded that silence as the min/max
 * leg failing; the leg's true residue is the silent empty-domain
 * return, and that is what the fix cures (a toast naming what is
 * missing, in the panel's own idiom).
 *
 * Cases: (1) THE FIX — empty domain refuses with the message and
 * never calls the explorer (fails on the pristine page); (2)–(4) the
 * pre-existing validation, pinned as regression guards — inverted
 * bounds and non-numeric bounds refuse by name, and the walk's exact
 * -1/0 pair runs as the valid range it is.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { RealityExplorer } from '@/components/lab/RealityExplorer';

// The explorer moved from the page into Analysis, "What to try next", in the Bench redesign.
const LabLensPage = () => <RealityExplorer bench={{ act: vi.fn(), busy: false } as never} />;

const toasts = vi.hoisted(() => [] as { type: string; message: string }[]);
const exploreRun = vi.hoisted(() => vi.fn(async () => ({ data: {} })));

vi.mock('@/store/ui', () => ({
  useUIStore: { getState: () => ({ addToast: (t: { type: string; message: string }) => { toasts.push(t); } }) },
}));
vi.mock('@/lib/api/client', () => ({
  apiHelpers: { explore: { run: exploreRun } },
}));
vi.mock('@tanstack/react-query', () => ({
  useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(async () => ({})), isPending: false }),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, alerts: [], insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], isLoading: false, isError: false, error: null, refetch: () => {}, create: vi.fn() }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(async () => ({})) }),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/lab/ArxivLabFeed', () => ({ ArxivLabFeed: () => null }));
vi.mock('@/components/lab/ELNWorkbench', () => ({ ELNWorkbench: () => null }));
vi.mock('@/components/lab/LabOrgPanel', () => ({ LabOrgPanel: () => null }));
vi.mock('@/components/common/EmptyState', () => ({ ErrorState: () => null }));
vi.mock('framer-motion', () => ({
  motion: { div: ({ children }: { children: React.ReactNode }) => <div>{children}</div> },
}));

function fillConstraint(param: string, min: string, max: string) {
  fireEvent.change(screen.getByPlaceholderText('parameter'), { target: { value: param } });
  fireEvent.change(screen.getByPlaceholderText('min'), { target: { value: min } });
  fireEvent.change(screen.getByPlaceholderText('max'), { target: { value: max } });
}

describe('FIX-lab-003 — Adjacent Reality Explorer validation', () => {
  beforeEach(() => { toasts.length = 0; exploreRun.mockClear(); });

  it('empty domain: Explore refuses with a visible message and never runs', async () => {
    render(<LabLensPage />);
    fillConstraint('temperature', '-1', '0');
    fireEvent.click(screen.getByRole('button', { name: /^Explore$/ }));
    expect(toasts.some((t) => t.type === 'error' && /domain/i.test(t.message))).toBe(true);
    expect(exploreRun).not.toHaveBeenCalled();
  });

  it('inverted bounds refuse by name (pre-existing validation, regression guard)', async () => {
    render(<LabLensPage />);
    fireEvent.change(screen.getByPlaceholderText(/Domain \(e\.g\., physics\)/), { target: { value: 'physics' } });
    fillConstraint('temperature', '10', '0');
    fireEvent.click(screen.getByRole('button', { name: /^Explore$/ }));
    expect(toasts.some((t) => /min must be less than max/.test(t.message))).toBe(true);
    expect(exploreRun).not.toHaveBeenCalled();
  });

  it('a non-numeric bound refuses by name (pre-existing validation, regression guard)', async () => {
    render(<LabLensPage />);
    fireEvent.change(screen.getByPlaceholderText(/Domain \(e\.g\., physics\)/), { target: { value: 'physics' } });
    fillConstraint('temperature', 'abc', '0');
    fireEvent.click(screen.getByRole('button', { name: /^Explore$/ }));
    expect(toasts.some((t) => /needs a numeric min and max/.test(t.message))).toBe(true);
    expect(exploreRun).not.toHaveBeenCalled();
  });

  it("the walk's exact pair (-1 / 0) is a valid range and runs", async () => {
    render(<LabLensPage />);
    fireEvent.change(screen.getByPlaceholderText(/Domain \(e\.g\., physics\)/), { target: { value: 'physics' } });
    fillConstraint('temperature', '-1', '0');
    fireEvent.click(screen.getByRole('button', { name: /^Explore$/ }));
    expect(exploreRun).toHaveBeenCalledWith('physics', { temperature: { min: -1, max: 0 } });
  });
});

describe('what the explorer found', () => {
  const go = async (data: unknown) => {
    exploreRun.mockResolvedValueOnce({ data } as never);
    render(<LabLensPage />);
    fireEvent.change(screen.getByPlaceholderText(/Domain/), { target: { value: 'physics' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a limit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove limit 2' }));
    fireEvent.click(screen.getByRole('button', { name: /^Explore$/ }));
  };
  it('lists each idea with the record it came from, and no made-up score', async () => {
    await go({ ok: true, adjacentRealities: [{ configuration: { strength: 32, load: { min: 1, max: 2 } }, confidence: 0.75, physicsCheck: { valid: true }, knownSimilar: { summary: 'Beam test 4' } }, { configuration: { mass: -1 }, confidence: 0.2, physicsCheck: { valid: false, issues: ['mass non-positive mass'] } }] });
    expect(await screen.findByText('Beam test 4')).toBeTruthy();
    expect(screen.getByText('strength 32')).toBeTruthy();
    expect(screen.getByText('mass non-positive mass')).toBeTruthy();
    expect(screen.queryByText(/75/)).toBeNull();
  });
  it('says when there is nothing to go on', async () => {
    await go({ ok: true, adjacentRealities: [], knownMatches: [] });
    expect(await screen.findByText(/No saved record covers this/)).toBeTruthy();
  });
});
