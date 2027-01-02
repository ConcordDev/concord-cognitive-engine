import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
let online = true;

vi.mock('@/lib/api/client', () => ({
  api: {
    get: apiGet,
    post: apiPost,
  },
}));
vi.mock('@/components/common/OfflineIndicator', () => ({
  useOnlineStatus: () => ({ isOnline: online, wasOffline: !online }),
}));

import { UndoTimeline } from '@/components/guidance/UndoTimeline';

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: 'undo_1',
  actorId: 'person_1',
  tool: 'run_lens_action:calendar.tasks-create',
  label: 'Created planning session',
  reversal: { domain: 'calendar', action: 'tasks-delete', params: { id: 'task_1' } },
  undoable: true,
  uncertain: false,
  status: 'available',
  createdAt: 1_783_123_200,
  expiresAt: 1_783_728_000,
  undoneAt: null,
  ...overrides,
});

function show(node: React.ReactNode = <UndoTimeline />) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  online = true;
  apiGet.mockReset();
  apiPost.mockReset();
  apiGet.mockResolvedValue({ data: { ok: true, entries: [] } });
});

describe('UndoTimeline', () => {
  it('loads real journal entries and groups missing session data honestly', async () => {
    apiGet.mockResolvedValue({ data: { ok: true, entries: [entry()] } });
    show();
    expect(screen.getByLabelText('Loading agent activity')).toBeInTheDocument();
    expect(await screen.findByText('Created planning session')).toBeInTheDocument();
    expect(screen.getByText('Session not attached by the journal')).toBeInTheDocument();
    expect(screen.getByText('run_lens_action:calendar.tasks-create')).toBeInTheDocument();
    expect(apiGet).toHaveBeenCalledWith('/api/cockpit/undo', expect.objectContaining({ params: { limit: 200 } }));
  });

  it('shows undoing only until the server confirms, then marks the row undone', async () => {
    apiGet.mockResolvedValue({ data: { ok: true, entries: [entry()] } });
    let finish: (value: unknown) => void = () => {};
    apiPost.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo Created planning session' }));
    expect(screen.getByText('Undoing…')).toBeInTheDocument();
    expect(screen.queryByText(/Undone — confirmed/)).toBeNull();
    await act(async () => {
      finish({ data: { ok: true, id: 'undo_1', status: 'undone', outcome: 'done' } });
    });
    expect(await screen.findByText(/Undone — confirmed/)).toBeInTheDocument();
    expect(apiPost).toHaveBeenCalledWith(
      '/api/cockpit/undo/undo_1',
      {},
      expect.objectContaining({ inlineError: true }),
    );
  });

  it('keeps a refused reversal visible and explains the risk re-check', async () => {
    apiGet.mockResolvedValue({ data: { ok: true, entries: [entry()] } });
    apiPost.mockResolvedValue({
      data: { ok: false, reason: 'confirmation_required', error: 'A fresh person approval is required.' },
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo Created planning session' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The reversal now requires a fresh approval. Nothing was changed.',
    );
    expect(screen.queryByText(/Undone — confirmed/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Undo Created planning session' })).toBeEnabled();
  });

  it('shows irreversible actions as non-undoable and does not invent approval data', async () => {
    apiGet.mockResolvedValue({
      data: {
        ok: true,
        entries: [entry({ undoable: false, reversal: null, label: 'Published signed agreement' })],
      },
    });
    show();
    expect(await screen.findByText('Can’t be undone')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Undo Published/ })).toBeNull();
    expect(screen.getByText(/current journal API does not return signed approval details/)).toBeInTheDocument();
    expect(screen.getByText(/\/api\/cockpit\/undo\/:id\/approval/)).toBeInTheDocument();
  });

  it('designs error, offline and empty states without hiding that nothing changed', async () => {
    apiGet.mockRejectedValueOnce(new Error('network down'));
    const first = show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Agent activity could not be loaded.');
    first.unmount();

    online = false;
    apiGet.mockRejectedValueOnce(new Error('network down'));
    const second = show();
    expect(await second.findByRole('alert')).toHaveTextContent('You are offline.');
    second.unmount();

    online = true;
    apiGet.mockResolvedValue({ data: { ok: true, entries: [] } });
    show(<UndoTimeline compact />);
    expect(await screen.findByText('No agent actions yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ask ConKay' })).toHaveAttribute('href', '/lenses/conkay');
  });

  it('keeps readable entries when part of the journal is incomplete and explains permission failures', async () => {
    apiGet.mockResolvedValueOnce({ data: { ok: true, entries: [entry(), { id: 12 }] } });
    const partial = show();
    expect(await screen.findByText('Created planning session')).toBeInTheDocument();
    expect(screen.getByText('1 activity entry was incomplete and could not be shown.')).toBeInTheDocument();
    partial.unmount();

    apiGet.mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { statusCode: 403 }));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('This account cannot view the agent journal.');
  });
});
