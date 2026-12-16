// MST-W1-20 — the whiteboard load failure from capture run 20261117-080754.
// Fixer-authored gate suite (BUILDER-RULES §6 flag: tests are read-only to
// the fixer; this file rides for review with the fix).
//
// The record: account t1 holds a whiteboard LENS ARTIFACT
// (lart_efc4d469901b1a781ad7) but no whiteboard boards. GET /api/whiteboards
// returned 200 with an empty list; the studio's sidebar fallback fed the
// artifact into boardListItems, the auto-pick selected its id, and both
// board-load and GET /api/whiteboard/lart_… 404'd. The studio's queryFn was
// written to tolerate that 404, but it reads the status via axiosStatus,
// which only understood the raw axios shape — while the api client's
// response interceptor converts every AxiosError into a ConcordError
// (statusCode, no .response). The tolerance was dead code in production and
// the 404 became a full-page "Something went wrong".
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const getBoardMock = vi.fn();
const listMock = vi.fn();
const lensRunMock = vi.fn(async (..._a: unknown[]) => ({ data: { ok: true, result: {} } }));
let lensItems: unknown[] = [];

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    isError: false,
    error: null,
    refetch: vi.fn(),
    items: lensItems,
    create: vi.fn(async () => ({ id: 'art_1' })),
  }),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', username: 'ramaj' } }),
}));

vi.mock('@/lib/api/client', () => ({
  api: {
    delete: vi.fn(async () => ({ data: { ok: true } })),
    patch: vi.fn(async () => ({ data: { ok: true } })),
  },
  apiHelpers: {
    whiteboard: {
      list: (...args: unknown[]) => listMock(...args),
      get: (...args: unknown[]) => getBoardMock(...args),
      create: vi.fn(async () => ({ data: { ok: true, dtuId: 'wb_new' } })),
      update: vi.fn(async () => ({ data: { ok: true } })),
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
    <div><button type="button" onClick={onClose}>Close create</button></div>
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
import { axiosStatus } from '@/components/whiteboard/boardOwner';

// The error shape the REAL api client delivers after its response
// interceptor runs fromAxiosError: a ConcordError with statusCode and
// NO .response. (The pre-existing owner suite pins the raw axios shape;
// this suite pins the shape production actually produces.)
function concordError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode, code: 'CONCORD', name: 'ConcordError' });
}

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
  getBoardMock.mockReset();
  listMock.mockReset();
  lensRunMock.mockClear();
  lensItems = [];
  window.localStorage.clear();
  listMock.mockResolvedValue({ data: { ok: true, whiteboards: [], count: 0 } });
  getBoardMock.mockResolvedValue({ data: { ok: true, whiteboard: { id: 'wb_1', title: 'Plan', elements: [] } } });
  HTMLCanvasElement.prototype.getContext = (() => fake2d()) as unknown as HTMLCanvasElement['getContext'];
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,xx';
  HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON() { return {}; },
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

describe('axiosStatus — the status reader the load path depends on', () => {
  it('reads the raw axios shape', () => {
    expect(axiosStatus(Object.assign(new Error('x'), { response: { status: 404 } }))).toBe(404);
  });
  it('reads the ConcordError shape the api client actually delivers', () => {
    expect(axiosStatus(concordError(404, 'Whiteboard not found'))).toBe(404);
    expect(axiosStatus(concordError(403, 'owner_required'))).toBe(403);
    expect(axiosStatus(concordError(500, 'boom'))).toBe(500);
  });
  it('returns undefined for errors with no status', () => {
    expect(axiosStatus(new Error('plain'))).toBeUndefined();
    expect(axiosStatus(null)).toBeUndefined();
    expect(axiosStatus(undefined)).toBeUndefined();
  });
});

describe('WhiteboardStudio load (MST-W1-20)', () => {
  it('the capture scenario: an artifact-only account opens the studio — no phantom board, no error page', async () => {
    // t1's exact position in run 20261117-080754: no DTU boards, one
    // whiteboard lens artifact with elements.
    lensItems = [{
      id: 'lart_efc4d469901b1a781ad7',
      title: 'Whiteboard',
      data: { elements: [{ id: 'e1', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 }] },
    }];
    getBoardMock.mockRejectedValue(concordError(404, 'Whiteboard not found'));
    renderStudio();
    await waitFor(() => expect(screen.getByRole('button', { name: 'New board' })).toBeTruthy());
    // settle: give the auto-pick + queries their chance to fire
    await new Promise((r) => setTimeout(r, 50));
    expect(getBoardMock).not.toHaveBeenCalledWith('lart_efc4d469901b1a781ad7');
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });

  it('a board that 404s in the shape the client delivers keeps the studio up', async () => {
    listMock.mockResolvedValue({ data: { ok: true, whiteboards: [{ id: 'wb_1', title: 'Whiteboard: Plan', elementCount: 0 }] } });
    getBoardMock.mockRejectedValue(concordError(404, 'Whiteboard not found'));
    renderStudio();
    await waitFor(() => expect(screen.getByRole('button', { name: 'New board' })).toBeTruthy());
    await waitFor(() => expect(getBoardMock).toHaveBeenCalledWith('wb_1'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });

  it('adversarial: a 500 on the board read still takes the page to the error state', async () => {
    listMock.mockResolvedValue({ data: { ok: true, whiteboards: [{ id: 'wb_1', title: 'Whiteboard: Plan', elementCount: 0 }] } });
    getBoardMock.mockRejectedValue(concordError(500, 'internal'));
    renderStudio();
    await waitFor(() => expect(screen.getByText('Something went wrong')).toBeTruthy());
  });

  it('adversarial: a stranger-board 403 is not mistaken for a missing board', async () => {
    // axiosStatus must return 403 (not 404, not undefined) so callers can
    // tell a permission refusal from a missing board.
    expect(axiosStatus(concordError(403, 'owner_required'))).toBe(403);
    listMock.mockResolvedValue({ data: { ok: true, whiteboards: [{ id: 'wb_1', title: 'Whiteboard: Plan', elementCount: 0 }] } });
    getBoardMock.mockRejectedValue(concordError(403, 'owner_required'));
    renderStudio();
    await waitFor(() => expect(screen.getByText('Something went wrong')).toBeTruthy());
  });
});
