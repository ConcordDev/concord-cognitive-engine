/** Board's side panels: sharing, rules, activity, the table and My tasks send what was chosen and show what came back. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mock = vi.hoisted(() => ({ run: vi.fn(), answers: {} as Record<string, unknown> }));
vi.mock('@/lib/api/client', () => ({ lensRun: mock.run }));

import { ActivityPanel, AutomationsPanel, FlowPanel, MyTasks, SharePanel, TableView, TimelineView } from '@/components/board/wall/Panels';
import type { Board, Card, Member } from '@/components/board/wall/wx';

const soon = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
const card = (id: string, title: string, columnId: string, more: Partial<Card> = {}): Card => ({ id, columnId, title, description: '', labels: [], dueDate: null, assignee: null, checklist: [], position: 0, createdAt: '2026-12-01T00:00:00Z', ...more });
const board: Board = {
  id: 'b1', name: 'Fence', ownerId: 'u1', createdAt: '2026-12-01T00:00:00Z',
  columns: [{ id: 'c1', name: 'To do' }, { id: 'c2', name: 'Done' }],
  cards: [
    card('k1', 'Order posts', 'c1', { dueDate: soon, assignee: 'u2', labels: ['wood'], checklist: [{ id: 'i1', text: 'a', done: true }, { id: 'i2', text: 'b', done: false }] }),
    card('k2', 'Ask neighbour', 'c2', { transitions: [{ columnId: 'c1', at: '2026-12-01T00:00:00Z' }, { columnId: 'c2', at: '2026-12-03T00:00:00Z' }] }),
  ],
  automations: [{ id: 'r1', trigger: 'card-moved-to-column', columnId: 'c2', action: 'set-due-in-days', value: '7', enabled: true }],
};
const members: Member[] = [{ userId: 'u1', name: 'Ada', role: 'owner' }, { userId: 'u2', name: 'Bo', role: 'editor' }];
const calls = (a: string) => mock.run.mock.calls.filter((c) => c[1] === a).map((c) => c[2]);

beforeEach(() => {
  mock.answers = {};
  mock.run.mockReset().mockImplementation(async (_d: string, a: string) => ({ data: mock.answers[a] instanceof Error ? { ok: false, error: (mock.answers[a] as Error).message } : { ok: true, result: mock.answers[a] ?? {} } }));
});

describe('sharing', () => {
  const props = { board, members, onChanged: vi.fn(), onLeft: vi.fn(), onToast: vi.fn() };
  it('shares by username, changes a role and removes a person', async () => {
    render(<SharePanel {...props} role="owner" me="u1" />);
    expect(screen.getByTestId('cw-share-go')).toBeDisabled();
    fireEvent.change(screen.getByTestId('cw-share-username'), { target: { value: ' @cy ' } });
    fireEvent.change(screen.getByLabelText('Their role'), { target: { value: 'viewer' } });
    fireEvent.click(screen.getByTestId('cw-share-go'));
    await waitFor(() => expect(props.onToast).toHaveBeenCalledWith("Shared with cy: it's on their wall now."));
    expect(calls('collaborator-add')[0]).toEqual({ boardId: 'b1', username: '@cy', role: 'viewer' });
    fireEvent.change(screen.getByLabelText("Bo's role"), { target: { value: 'admin' } });
    await waitFor(() => expect(calls('collaborator-add')[1]).toEqual({ boardId: 'b1', username: 'Bo', role: 'admin' }));
    fireEvent.click(screen.getByLabelText('Remove Bo'));
    await waitFor(() => expect(calls('collaborator-remove')).toEqual([{ boardId: 'b1', userId: 'u2' }]));
  });
  it('keeps the name typed when the server says no', async () => {
    mock.answers['collaborator-add'] = new Error('No one here has that username.');
    render(<SharePanel {...props} role="owner" me="u1" />);
    fireEvent.change(screen.getByTestId('cw-share-username'), { target: { value: 'nobody' } });
    fireEvent.click(screen.getByTestId('cw-share-go'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No one here has that username.');
    expect(screen.getByTestId('cw-share-username')).toHaveValue('nobody');
  });
  it('an editor can leave, and cannot manage people', async () => {
    render(<SharePanel {...props} role="editor" me="u2" />);
    expect(screen.queryByTestId('cw-share-go')).toBeNull();
    fireEvent.click(screen.getByText('Leave this board'));
    await waitFor(() => expect(props.onLeft).toHaveBeenCalled());
  });
});

describe('rules', () => {
  it('reads as a sentence, and adds, switches off and deletes', async () => {
    const onChanged = vi.fn();
    render(<AutomationsPanel board={board} role="owner" members={members} onChanged={onChanged} onToast={vi.fn()} />);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('When a card is moved into Done, set it due in (days) 7 days.');
    fireEvent.change(screen.getByLabelText('Column'), { target: { value: 'c1' } });
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'set-assignee' } });
    fireEvent.change(screen.getByLabelText('Person'), { target: { value: 'u2' } });
    fireEvent.click(screen.getByTestId('cw-auto-add'));
    await waitFor(() => expect(calls('automation-add')).toEqual([{ boardId: 'b1', trigger: 'card-moved-to-column', columnId: 'c1', action: 'set-assignee', value: 'u2' }]));
    fireEvent.click(screen.getByLabelText('Switch off'));
    fireEvent.click(screen.getByLabelText('Delete automation'));
    await waitFor(() => expect(calls('automation-delete')).toEqual([{ boardId: 'b1', ruleId: 'r1' }]));
    expect(calls('automation-toggle')).toHaveLength(1);
  });
});

describe('the other views', () => {
  it('sorts the table by name and back, and opens a card', () => {
    const onOpen = vi.fn();
    render(<TableView board={board} members={members} onOpen={onOpen} />);
    const names = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('button')[0].textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Card' }));
    expect(names()).toEqual(['Ask neighbour', 'Order posts']);
    fireEvent.click(screen.getByRole('button', { name: 'Card' }));
    expect(names()).toEqual(['Order posts', 'Ask neighbour']);
    expect(screen.getByText('1/2')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Order posts'));
    expect(onOpen).toHaveBeenCalledWith('k1');
  });
  it('puts a dated card on the timeline and counts the rest', () => {
    const onOpen = vi.fn();
    render(<TimelineView board={board} onOpen={onOpen} />);
    expect(screen.getByText(/1 dated card over six weeks · 1 without a date/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Order posts'));
    expect(onOpen).toHaveBeenCalledWith('k1');
  });
  it('tells what happened, by whom', async () => {
    mock.answers['board-activity'] = { activity: [{ id: 'a1', at: '2026-12-03T00:00:00Z', by: 'u2', byName: 'Bo', action: 'move', words: 'moved', cardId: 'k2', cardTitle: 'Ask neighbour', toColumn: 'Done' }] };
    render(<ActivityPanel boardId="b1" refreshKey={0} />);
    expect(await screen.findByTestId('cw-activity')).toHaveTextContent('Bo moved “Ask neighbour” to Done');
  });
  it('measures flow from the moves that were recorded', async () => {
    mock.answers.workflowAnalysis = { totalCards: 2, completedCards: 1, inProgressCards: 1, cycleTime: { median: 2, p85: 3 }, leadTime: { median: 2, p85: 3 }, throughput: { weeklyAvg: 0.25, recentCompletedCount: 1 }, wip: { byColumn: { 'To do': { currentWip: 1 } } }, bottleneck: { column: 'To do' } };
    render(<FlowPanel board={board} />);
    expect(await screen.findByText('1/2')).toBeInTheDocument();
    expect(calls('workflowAnalysis')[0].cards[1]).toMatchObject({ id: 'k2', startedAt: '2026-12-03T00:00:00Z', completedAt: '2026-12-03T00:00:00Z' });
  });
});

describe('My tasks', () => {
  const task = { boardId: 'b1', boardName: 'Fence', cardId: 'k1', title: 'Order posts', columnName: 'To do', dueDate: '2026-12-01', labels: [], assignedToMe: true, done: false, bucket: 'overdue', checklist: { done: 1, total: 2 } };
  it('groups what is late, opens it, and asks for finished ones', async () => {
    mock.answers['my-tasks'] = { tasks: [task], counts: {}, legacyTasks: 2 };
    mock.answers['import-tasks'] = { boardId: 'b9', imported: 2 };
    const onOpen = vi.fn(), onImported = vi.fn();
    render(<MyTasks onOpen={onOpen} onToast={vi.fn()} refreshKey={0} onImported={onImported} />);
    expect(await screen.findByText('Overdue · 1')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cw-mytask'));
    expect(onOpen).toHaveBeenCalledWith('b1', 'k1');
    fireEvent.click(within(screen.getByTestId('cw-import')).getByRole('button'));
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('b9'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show done' }));
    await waitFor(() => expect(calls('my-tasks').at(-1)).toEqual({ includeDone: true }));
  });
  it('says what failed', async () => {
    mock.answers['my-tasks'] = new Error('Boards are busy.');
    render(<MyTasks onOpen={vi.fn()} onToast={vi.fn()} refreshKey={0} onImported={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Boards are busy.');
  });
});
