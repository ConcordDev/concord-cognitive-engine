// FIX-board-013: a "Total Tasks" label heads the board's task count.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { post: vi.fn(), get: vi.fn() } }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/board/BoardKeepMenu', () => ({ BoardKeepMenu: () => <div data-testid="keep" /> }));
vi.mock('@/lib/realtime/socket', () => ({ subscribe: () => () => {} }));

import CorkWall from '@/components/board/wall/CorkWall';

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result } });
beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation((_d: string, a: string) => {
    if (a === 'board-list') return ok({ boards: [{ id: 'b1', name: 'Launch', columnCount: 2, cardCount: 2, createdAt: '', role: 'owner', owner: { id: 'u-ada', name: 'ada' }, shared: false }] });
    if (a === 'board-detail') return ok({
      board: {
        id: 'b1', name: 'Launch', ownerId: 'u-ada', createdAt: '2026-11-01',
        columns: [{ id: 'c1', name: 'To Do' }, { id: 'c2', name: 'Done' }],
        cards: [
          { id: 'k1', columnId: 'c1', title: 'Write the brief', description: '', labels: [], dueDate: null, assignee: null, checklist: [], position: 0, createdAt: '2026-11-01' },
          { id: 'k2', columnId: 'c2', title: 'Ship it', description: '', labels: [], dueDate: null, assignee: null, checklist: [], position: 0, createdAt: '2026-11-01' },
          { id: 'k3', columnId: 'c2', title: 'Old card', description: '', labels: [], dueDate: null, assignee: null, checklist: [], position: 1, createdAt: '2026-11-01', archived: true },
        ],
        labelDefs: [], automations: [], templates: [],
      },
      role: 'owner', me: 'u-ada',
      members: [{ userId: 'u-ada', name: 'ada', role: 'owner' }],
    });
    if (a === 'board-presence') return ok({ here: [] });
    return ok({});
  });
});

describe('board total tasks label', () => {
  it('heads the count with a Total Tasks label', async () => {
    render(<CorkWall />);
    const label = await screen.findByTestId('cw-total-tasks');
    expect(label).toHaveTextContent('Total Tasks: 2');
  });
});
