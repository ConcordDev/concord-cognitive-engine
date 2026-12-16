/**
 * CR-F1 + CR-F2 (Pair 3 Draw 5, Review 5, 2026-12-03).
 *
 * CR-F1 — no edit or delete existed for any DTU in this lens: the
 * minted crisis DTU's detail offered neither, so the lifecycle ended
 * at create/use and the battery's test mint stands in the corpus for
 * want of an exit. The platform verbs exist (PATCH/DELETE
 * /api/dtus/:id, owner-gated, protected seeds refused); the detail
 * now surfaces them — Edit (title + summary), Delete (two-step),
 * refusals by name. These pins drive the real ScoresPanel detail.
 *
 * CR-F2 — the Distribution view's tag claimed "/API/DTUS · LIVE
 * CRETI SCORES · 30S POLL" while its own figures read WITH CRETI 0 ·
 * COVERAGE 0%. The tag now derives from the data: the live-scores
 * wording appears only when scored DTUs exist, and an unscored
 * corpus is named as one, with the lens's own honest explanation.
 *
 * On the pre-cure components: the detail has no Edit/Delete buttons
 * at all, and the tag claims live scores over the unscored corpus.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { corpusRef, updateMock, deleteMock } = vi.hoisted(() => ({
  corpusRef: { dtus: [] as unknown[] },
  updateMock: vi.fn(),
  deleteMock: vi.fn(),
}));

vi.mock('@/lib/api/client', () => ({
  api: {
    get: vi.fn(async () => ({ data: { dtus: corpusRef.dtus } })),
    post: vi.fn(async () => ({ data: {} })),
    patch: vi.fn(async () => ({ data: {} })),
    delete: vi.fn(async () => ({ data: {} })),
  },
  apiHelpers: { dtus: { update: updateMock, delete: deleteMock } },
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {}, error: null } })),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(async () => ({ ok: true, result: {} })) }),
  useArtifacts: () => ({ data: [], isLoading: false }),
  useCreateArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

import { ScoresPanel } from '@/components/cri/ScoresPanel';
import { QualityDistribution } from '@/components/cri/QualityDistribution';

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const MINTED = { id: 'dtu_ecd3', title: 'Crisis — PR5CR5 Crisis', summary: 'battery mint', creti: 'CRETI summary text, not scores.' };

beforeEach(() => {
  corpusRef.dtus = [MINTED];
  updateMock.mockReset();
  deleteMock.mockReset();
  updateMock.mockResolvedValue({ data: { ok: true } });
  deleteMock.mockResolvedValue({ data: { ok: true } });
});
afterEach(() => { cleanup(); });

async function openDetail() {
  const view = renderWithClient(<ScoresPanel />);
  const row = await screen.findByText('Crisis — PR5CR5 Crisis');
  fireEvent.click(row);
  return view;
}

describe('CR-F1 — the DTU detail carries the lifecycle', () => {
  it('Delete runs the two-step confirm, calls the platform delete, and closes the detail', async () => {
    await openDetail();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete DTU' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith('dtu_ecd3'));
    corpusRef.dtus = [];
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete DTU' })).toBeNull());
  });

  it('Edit saves title + summary through the platform update and confirms', async () => {
    await openDetail();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit DTU' }));
    const titleInput = await screen.findByDisplayValue('Crisis — PR5CR5 Crisis');
    fireEvent.change(titleInput, { target: { value: 'Crisis — corrected title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledWith('dtu_ecd3', { title: 'Crisis — corrected title', summary: 'battery mint' }));
    expect(await screen.findByText('DTU updated.')).toBeInTheDocument();
  });

  it('a server refusal (protected seed) surfaces by name and the DTU stays', async () => {
    deleteMock.mockResolvedValue({ data: { ok: false, error: 'Cannot delete protected seed DTU' } });
    await openDetail();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete DTU' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Cannot delete protected seed DTU');
    expect(screen.getByRole('button', { name: 'Delete DTU' })).toBeInTheDocument();
  });
});

describe('CR-F2 — the distribution tag tells the truth', () => {
  it('an unscored corpus is named as one — no live-scores claim', async () => {
    corpusRef.dtus = [MINTED, { id: 'd2', title: 'Other', creti: 'more prose' }];
    renderWithClient(<QualityDistribution />);
    expect(await screen.findByText(/no CRETI-scored DTUs in corpus/)).toBeInTheDocument();
    expect(screen.queryByText(/live CRETI scores/)).toBeNull();
    expect(screen.getByText(/None of the sampled DTUs carry numeric CRETI scores yet/)).toBeInTheDocument();
  });

  it('a scored corpus earns the live-scores tag', async () => {
    corpusRef.dtus = [{ id: 'd9', title: 'Scored', creti: { coherence: 0.9, relevance: 0.8, evidence: 0.7, truth: 0.9, insight: 0.6, aggregate: 0.78 } }];
    renderWithClient(<QualityDistribution />);
    expect(await screen.findByText(/live CRETI scores/)).toBeInTheDocument();
  });
});
