// FIX-metalearning-003 pin: a saved curriculum carries an Edit control; the
// inline form saves the new topic through updateCurriculum, and a server
// refusal (ok:false) keeps the form open with the server's words.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const meta = vi.hoisted(() => ({
  status: vi.fn(), strategies: vi.fn(), bestStrategy: vi.fn(), curricula: vi.fn(), adaptations: vi.fn(),
  createStrategy: vi.fn(), curriculum: vi.fn(), recordOutcome: vi.fn(), adaptStrategy: vi.fn(),
  deleteStrategy: vi.fn(), updateStrategy: vi.fn(), deleteCurriculum: vi.fn(), updateCurriculum: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true } })),
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
  apiHelpers: { metalearning: meta, lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })), list: vi.fn(async () => ({ data: { artifacts: [], total: 0 } })) } },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, insights: [], isLive: false, lastUpdated: null }) }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => <div>realtime panel</div> }));
vi.mock('framer-motion', () => ({
  useReducedMotion: () => false,
  MotionConfig: ({ children }: { children?: React.ReactNode }) => children,
  motion: new Proxy({}, { get: () => (p: Record<string, unknown>) => <div>{p.children as React.ReactNode}</div> }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { StrategiesDeskPanel } from '@/components/metalearning/StrategiesDeskPanel';

const CURRICULUM = { id: 'cu1', topic: 'Calculus', provenance: 'corpus', estimatedEffort: 1, steps: [{ order: 1, title: 'Limits', rationale: 'Foundation' }], createdAt: '2026-03-01' };

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><StrategiesDeskPanel /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  meta.status.mockResolvedValue({ data: {} });
  meta.strategies.mockResolvedValue({ data: { strategies: [] } });
  meta.bestStrategy.mockResolvedValue({ data: {} });
  meta.curricula.mockResolvedValue({ data: { curricula: [CURRICULUM], total: 1 } });
  meta.adaptations.mockResolvedValue({ data: { adaptations: [] } });
  meta.deleteCurriculum.mockResolvedValue({ data: { ok: true } });
  meta.updateCurriculum.mockResolvedValue({ data: { ok: true, curriculum: { id: 'cu1', topic: 'Calculus II' } } });
});

describe('curriculum edit (FIX-metalearning-003)', () => {
  it('edits a saved curriculum topic through updateCurriculum', async () => {
    mount();
    const editBtn = await screen.findByRole('button', { name: 'Edit curriculum Calculus' });
    fireEvent.click(editBtn);
    const input = await screen.findByLabelText(/Curriculum topic/);
    fireEvent.change(input, { target: { value: 'Calculus II' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save curriculum' }));
    await waitFor(() => expect(meta.updateCurriculum).toHaveBeenCalledWith('cu1', { topic: 'Calculus II' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save curriculum' })).toBeNull());
  });

  it('keeps the form open with the server words on a refusal', async () => {
    meta.updateCurriculum.mockResolvedValue({ data: { ok: false, error: 'You can only edit curricula you generated.' } });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit curriculum Calculus' }));
    const input = await screen.findByLabelText(/Curriculum topic/);
    fireEvent.change(input, { target: { value: 'Stolen' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save curriculum' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You can only edit curricula you generated.');
    expect(screen.getByRole('button', { name: 'Save curriculum' })).toBeTruthy();
  });
});
