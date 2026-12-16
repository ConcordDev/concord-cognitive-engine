// §6-flagged fixer-authored gate for FIX-whiteboard-004 (B6).
// B9 re-review FAILING (dossier line 7483, 2026-12-07 01:02 ET): on load the
// lens auto-selected a board whose DTU survives but whose board-store record
// is trashed (phantom 'PR2WB Board 1203' displayed while the board list was
// empty), and its board-load 404'd with a 'not found' toast on every load.
// Root cause: auto-pick reads the raw server list (restBoards) with no trash
// awareness, and the remembered id in localStorage is never cleared on delete.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const DEAD_ID = 'wb_dead';
const LIVE_ID = 'wb_1';

const deleteMock = vi.fn();
const lensRunMock = vi.fn();
const patchMock = vi.fn();
const updateMock = vi.fn();
const createArtifactMock = vi.fn(async (..._args: unknown[]) => ({ id: 'art_1' }));
const createBoardMock = vi.fn();
const getBoardMock = vi.fn();
const listMock = vi.fn();

const deadElements = [
  { id: 'r', type: 'rectangle', x: 10, y: 10, width: 80, height: 40, stroke: '#fff', fill: '#fff', strokeWidth: 2 },
];
const liveElements = [
  { id: 'r', type: 'rectangle', x: 10, y: 10, width: 80, height: 40, stroke: '#fff', fill: '#fff', strokeWidth: 2 },
];

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    isError: false,
    error: null,
    refetch: vi.fn(),
    items: [],
    create: (...args: unknown[]) => createArtifactMock(...args),
  }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'ramaj' } }),
}));

vi.mock('@/lib/api/client', () => ({
  api: {
    delete: (...args: unknown[]) => deleteMock(...args),
    patch: (...args: unknown[]) => patchMock(...args),
  },
  apiHelpers: {
    whiteboard: {
      list: (...args: unknown[]) => listMock(...args),
      get: (...args: unknown[]) => getBoardMock(...args),
      create: (...args: unknown[]) => createBoardMock(...args),
      update: (...args: unknown[]) => updateMock(...args),
    },
    dtus: { paginated: () => Promise.resolve({ data: { dtus: [] } }) },
  },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

vi.mock('@/components/whiteboard/WhiteboardWorkbench', () => ({
  default: ({ open }: { open: boolean }) => (open ? <div>Workbench open</div> : null),
}));
vi.mock('@/components/whiteboard/WhiteboardInspector', () => ({
  WhiteboardInspector: () => <div>Inspector</div>,
}));
vi.mock('@/components/whiteboard/WhiteboardMoodboardPanel', () => ({
  WhiteboardMoodboardPanel: () => <div>Moodboard</div>,
}));
vi.mock('@/components/whiteboard/WhiteboardArrangementPanel', () => ({
  WhiteboardArrangementPanel: () => <div>Arrangement</div>,
}));
vi.mock('@/components/whiteboard/WhiteboardCreateForm', () => ({
  WhiteboardCreateForm: ({ onClose }: { onClose: () => void }) => (
    <div>
      <button type="button" onClick={onClose}>Close create</button>
    </div>
  ),
}));
vi.mock('@/components/whiteboard/WhiteboardKeepMenu', () => ({
  WhiteboardKeepMenu: () => <div>Keep</div>,
}));
vi.mock('@/components/dtu/DTUDetailView', () => ({
  DTUDetailView: ({ onClose }: { onClose: () => void }) => <button type="button" onClick={onClose}>Close DTU</button>,
}));
vi.mock('@/components/lens/DraftedTextarea', () => ({
  DraftedTextarea: (props: { value?: string; onChange?: (v: string) => void }) => (
    <textarea aria-label="draft" value={props.value || ''} onChange={(e) => props.onChange?.(e.target.value)} />
  ),
}));

import { WhiteboardStudio } from '@/components/whiteboard/WhiteboardStudio';

function fake2d() {
  const grad = { addColorStop() {} };
  const fn = () => {};
  return new Proxy({
    createLinearGradient: () => grad,
    measureText: () => ({ width: 40 }),
  }, {
    get(target, prop) {
      if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
      return fn;
    },
    set() { return true; },
  });
}

beforeEach(() => {
  deleteMock.mockReset();
  lensRunMock.mockReset();
  patchMock.mockReset();
  updateMock.mockReset();
  createArtifactMock.mockClear();
  createBoardMock.mockClear();
  getBoardMock.mockReset();
  listMock.mockReset();
  updateMock.mockResolvedValue({ data: { ok: true } });
  deleteMock.mockResolvedValue({ data: { ok: true, deleted: true } });
  patchMock.mockResolvedValue({ data: { ok: true } });
  window.localStorage.clear();
  HTMLCanvasElement.prototype.getContext = (() => fake2d()) as unknown as HTMLCanvasElement['getContext'];
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,xx';
  HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON() { return {}; },
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => {}) },
  });
  if (typeof ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
  }
});

function renderStudio() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WhiteboardStudio workbenchOpen={false} onWorkbenchOpen={vi.fn()} onWorkbenchClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

const boardLoadCalls = () =>
  lensRunMock.mock.calls.filter((c) => (c[0] as { action?: string })?.action === 'board-load');

describe('WhiteboardStudio — FIX-whiteboard-004 stale auto-pick', () => {
  it('does not auto-pick a trashed board on load, even when the server list still carries its DTU', async () => {
    // Server list still returns the dead board's DTU (its 12 s DTU-commit
    // timer died on reload); the board-store trash list says it is deleted.
    listMock.mockResolvedValue({
      data: { whiteboards: [{ id: DEAD_ID, title: 'Whiteboard: PR2WB Board 1203', elementCount: 1 }] },
    });
    getBoardMock.mockResolvedValue({
      data: { ok: true, whiteboard: { id: DEAD_ID, title: 'PR2WB Board 1203', elements: deadElements, createdAt: '2026-12-01', updatedAt: '2026-12-02' } },
    });
    lensRunMock.mockImplementation(async (opts: { action?: string }) => {
      if (opts?.action === 'boards-trash-list') {
        return { data: { ok: true, result: { boards: [{ id: DEAD_ID }] } } };
      }
      if (opts?.action === 'board-load') {
        return { data: { ok: false, error: 'not found' } };
      }
      return { data: { ok: true, result: {} } };
    });
    // Tester's remembered selection still points at the deleted board.
    window.localStorage.setItem('concord:whiteboard:last', DEAD_ID);

    renderStudio();

    // No board is selected: the switcher stays on 'Boards' and the true
    // empty state shows instead of the phantom board.
    await waitFor(() => expect(screen.getByText(/Start a board and sketch/)).toBeTruthy());
    expect(screen.getByRole('button', { name: /^Boards/ })).toBeTruthy();
    expect(screen.queryByText(/PR2WB Board 1203/)).toBeNull();
    // The dead board is never fetched and its strip load never 404s.
    expect(getBoardMock).not.toHaveBeenCalledWith(DEAD_ID);
    expect(boardLoadCalls()).toHaveLength(0);
  });

  it('deleting the open board clears the remembered board id', async () => {
    listMock.mockResolvedValue({
      data: { whiteboards: [{ id: LIVE_ID, title: 'Whiteboard: Plan', elementCount: 1 }] },
    });
    getBoardMock.mockResolvedValue({
      data: { ok: true, whiteboard: { id: LIVE_ID, title: 'Plan', elements: liveElements, createdAt: '2026-10-01', updatedAt: '2026-10-02' } },
    });
    lensRunMock.mockImplementation(async (opts: { action?: string }) => {
      if (opts?.action === 'boards-trash-list') {
        return { data: { ok: true, result: { boards: [] } } };
      }
      return { data: { ok: true, result: {} } };
    });
    window.localStorage.setItem('concord:whiteboard:last', LIVE_ID);

    renderStudio();
    await waitFor(() => expect(screen.getByRole('button', { name: /Plan/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Plan/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete board' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete board' }));
    await waitFor(() => expect(screen.getByText(/Board .*Plan.* deleted\./)).toBeTruthy());

    expect(window.localStorage.getItem('concord:whiteboard:last')).toBeNull();
  });
});
