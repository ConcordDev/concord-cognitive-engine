// FIX-009 — the Learning Engine Genome view: restored after the Reading Room
// rework deleted it, mounted as a room in the Education lens, wired to the
// existing /api/learning/genome + /graph endpoints. The view must be reachable
// from the rooms nav, the command palette (derived from ROOMS), and the
// catalogue search (education registry keywords); the stat cards must map the
// server's current summary shape (nodeCount / masteredCount, not the older
// totalKnown / totalMastered), and the velocity card must render the
// per-minute shape, never '[object Object]/wk'.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRun = vi.fn();
const apiGet = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { get: (...a: unknown[]) => apiGet(...a), post: vi.fn() } }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));

import ReadingRoom, { searchFromWhere, whereFromSearch } from '@/components/education/reading/ReadingRoom';

const render = (ui: React.ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

const GENOME = {
  ok: true,
  summary: {
    nodeCount: 12, masteredCount: 5, gapCount: 2, strongestDomain: 'physics',
    velocity: { perMinute: 0.42, windowMinutes: 60, interactions: 7 },
  },
  strongest: [],
};
const GRAPH = {
  ok: true,
  graph: {
    nodes: [
      { id: 'd1', title: 'Forces', domain: 'physics', mastery: 0.9, gap: false, tier: 'regular' },
      { id: 'd2', title: 'Moments', domain: 'physics', mastery: 0.2, gap: true, tier: 'regular' },
    ],
    edges: [{ source: 'd1', target: 'd2' }],
    stats: GENOME.summary,
  },
};

function genomeReads() {
  apiGet.mockImplementation((url: string) => {
    if (url === '/api/learning/genome') return Promise.resolve({ data: GENOME });
    if (url === '/api/learning/genome/graph') return Promise.resolve({ data: GRAPH });
    return Promise.reject(new Error(`unexpected api.get ${url}`));
  });
}

beforeEach(() => {
  lensRun.mockReset();
  apiGet.mockReset();
  window.history.replaceState(null, '', '/lenses/education');
  lensRun.mockImplementation(() => Promise.resolve({ data: { ok: true, result: {} } }));
});

describe('the Genome room', () => {
  it('has a rooms-nav entry', () => {
    genomeReads();
    render(<ReadingRoom />);
    const nav = screen.getByTestId('rr-nav-genome');
    expect(nav).toHaveTextContent('Knowledge Genome');
    expect(nav).toHaveTextContent('G');
  });

  it('lives in the address like every other room', () => {
    expect(whereFromSearch(searchFromWhere({ room: 'genome' }))).toEqual({ room: 'genome' });
  });

  it('renders the genome summary from the current server shape', async () => {
    window.history.replaceState(null, '', '/lenses/education?room=genome');
    genomeReads();
    render(<ReadingRoom />);
    expect(await screen.findByRole('heading', { name: 'Knowledge Genome' })).toBeInTheDocument();
    expect(screen.getByText('Known')).toBeInTheDocument();
    // The stat values arrive with the genome query; wait for the first one.
    expect(await screen.findByText('12')).toBeInTheDocument();
    // 'Mastered' also appears in the graph legend, so it matches twice.
    expect(screen.getAllByText('Mastered')).toHaveLength(2);
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(screen.getByText('Gaps')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Strongest')).toBeInTheDocument();
    expect(screen.getByText('physics')).toBeInTheDocument();
    expect(screen.getByText('Velocity')).toBeInTheDocument();
    expect(screen.getByText('0.42/min')).toBeInTheDocument();
    expect(screen.queryByText('[object Object]/wk')).not.toBeInTheDocument();
    expect(screen.queryByText('[object Object]')).not.toBeInTheDocument();
  });

  it('renders the graph (no empty state) when the graph endpoint returns nodes', async () => {
    window.history.replaceState(null, '', '/lenses/education?room=genome');
    genomeReads();
    render(<ReadingRoom />);
    expect(await screen.findByRole('heading', { name: 'Knowledge Genome' })).toBeInTheDocument();
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/api/learning/genome/graph'));
    expect(screen.queryByText('No genome data. Start learning to populate your knowledge graph.')).not.toBeInTheDocument();
  });
});
