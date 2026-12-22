import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { PjBacklogPanel } from '@/components/projects/PjBacklogPanel';
import { PjSprintsPanel } from '@/components/projects/PjSprintsPanel';
import { PjTaskDetail } from '@/components/projects/PjTaskDetail';

const ok = (result: unknown) => ({ data: { ok: true, error: null, result } });
const refuse = (error: string) => ({ data: { ok: false, error, result: null } });
let replies: Record<string, unknown>;
const sent = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const noop = () => {};

beforeEach(() => {
  lensRun.mockReset(); replies = {};
  lensRun.mockImplementation(async (_d: string, action: string) => replies[action] ?? ok({}));
});

describe('backlog', () => {
  const issue = (id: string, rank: number) => ({ id, ref: `P-${rank}`, title: `Issue ${id}`, status: 'todo', priority: 'none', type: 'task', points: 1, assigneeId: null, rank });
  beforeEach(() => {
    replies['task-list'] = ok({ tasks: [issue('a', 1), issue('b', 2)] });
    replies['project-get'] = ok({ members: [{ id: 'm1', name: 'Rae' }], sprints: [{ id: 's1', name: 'Sprint 1' }], milestones: [], labels: [], customFields: [] });
    replies['view-list'] = ok({ views: [{ id: 'v1', name: 'Bugs', filters: {} }] });
  });
  const open = async () => { render(<PjBacklogPanel projectId="p1" onChange={noop} />); await screen.findByText('Issue a'); await screen.findByRole('button', { name: /Bugs/ }); };

  it('moves selected issues to the backlog, and keeps the selection when refused', async () => {
    replies['task-bulk-update'] = refuse('sprint is closed');
    await open();
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    type(screen.getByLabelText('Move to sprint'), '__backlog');
    click('Apply');
    expect(await screen.findByText('sprint is closed')).toBeInTheDocument();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    replies['task-bulk-update'] = ok({});
    click('Apply');
    await waitFor(() => expect(screen.queryByText('1 selected')).not.toBeInTheDocument());
    expect(sent('task-bulk-update').at(-1)).toEqual({ ids: ['a'], patch: { sprintId: null } });
  });

  it('says so when a bulk delete is refused', async () => {
    replies['task-bulk-delete'] = refuse('viewers cannot delete');
    await open();
    screen.getAllByRole('checkbox').forEach((c) => fireEvent.click(c));
    fireEvent.click(screen.getByText('Delete'));
    expect(await screen.findByText('viewers cannot delete')).toBeInTheDocument();
    expect(sent('task-bulk-delete')).toEqual([{ ids: ['a', 'b'] }]);
    expect(screen.getByText('2 selected')).toBeInTheDocument();
  });

  it('filters, ranks, and runs and saves views', async () => {
    replies['view-run'] = ok({ view: 'Bugs', tasks: [issue('z', 9)], count: 1 });
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0]);
    await waitFor(() => expect(sent('task-rank')).toEqual([{ id: 'a', toIndex: 1 }]));
    fireEvent.click(screen.getByTitle('Run saved view "Bugs"'));
    expect(await screen.findByText('Issue z')).toBeInTheDocument();
    click('Back to filters');
    await screen.findByText('Issue a');
    type(screen.getByPlaceholderText('Search…'), 'crash');
    await waitFor(() => expect(sent('task-list').at(-1)).toEqual({ projectId: 'p1', sort: 'rank', query: 'crash' }));
    type(screen.getByPlaceholderText('Save current as view…'), 'Crashes');
    click('Save view');
    await waitFor(() => expect(sent('view-create')).toEqual([{ projectId: 'p1', name: 'Crashes', filters: expect.objectContaining({ query: 'crash' }) }]));
  });

  it('shows a load failure, not an empty backlog', async () => {
    replies['task-list'] = refuse('not a member');
    render(<PjBacklogPanel projectId="p1" onChange={noop} />);
    expect(await screen.findByText('not a member')).toBeInTheDocument();
    expect(screen.queryByText('No issues match these filters.')).not.toBeInTheDocument();
  });
});

describe('sprints', () => {
  const sprint = { id: 's1', name: 'Sprint 1', startDate: '2026-12-01', endDate: '2026-12-14', status: 'active', taskCount: 0, donePoints: 0, totalPoints: 0, issues: [] };

  it('refuses a bad date range, then creates', async () => {
    replies['sprint-list'] = ok({ sprints: [] });
    const { container } = render(<PjSprintsPanel projectId="p1" onChange={noop} />);
    type(await screen.findByPlaceholderText('Sprint name'), 'Sprint 9');
    const [start, end] = Array.from(container.querySelectorAll('input[type=date]'));
    type(start, '2026-12-20'); type(end, '2026-12-10');
    click('Sprint');
    expect(screen.getByText(/end date is before its start date/)).toBeInTheDocument();
    type(end, '');
    click('Sprint');
    expect(screen.getByText(/Both sprint dates are needed/)).toBeInTheDocument();
    expect(sent('sprint-create')).toEqual([]);
    type(end, '2026-12-31');
    click('Sprint');
    await waitFor(() => expect(sent('sprint-create')).toEqual([{ projectId: 'p1', name: 'Sprint 9', startDate: '2026-12-20', endDate: '2026-12-31' }]));
  });

  it('renames with Enter and reports a refused delete', async () => {
    replies['sprint-list'] = ok({ sprints: [sprint] });
    replies['sprint-delete'] = refuse('sprint has issues');
    render(<PjSprintsPanel projectId="p1" onChange={noop} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rename sprint Sprint 1' }));
    const box = screen.getByLabelText('New name for sprint Sprint 1');
    type(box, 'Launch');
    await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
    expect(sent('sprint-rename')).toEqual([{ id: 's1', name: 'Launch' }]);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete sprint Sprint 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete sprint Sprint 1' }));
    expect(await screen.findByText('sprint has issues')).toBeInTheDocument();
  });
});

describe('issue detail', () => {
  const task = { id: 't1', ref: 'P-1', title: 'Parent', description: '', type: 'task', status: 'todo', priority: 'none', assigneeId: null, sprintId: null, milestoneId: null, parentId: null, labels: [], customFields: {}, points: 0, startDate: null, dueDate: '2026-12-30' };
  const detail = { task, parent: null, subtasks: [], subtaskProgress: null, relations: [], attachments: [], comments: [], activity: [] };
  const open = async () => {
    replies['task-detail'] = ok(detail);
    render(<PjTaskDetail taskId="t1" projectId="p1" members={[{ id: 'm1', name: 'Rae' }]} sprints={[]} milestones={[]} labels={[]} customFields={[]} allTasks={[{ id: 't2', ref: 'P-2', title: 'Other' }]} onClose={noop} onChange={noop} />);
    return screen.findByRole('dialog', { name: 'Issue P-1' });
  };

  it('offers the recorded override only when a move is blocked', async () => {
    replies['task-update'] = refuse('P-1 is blocked by P-2');
    const dialog = await open();
    type(within(dialog).getByDisplayValue('todo'), 'done');
    const go = await screen.findByRole('button', { name: /Move anyway/ });
    replies['task-update'] = ok({ task: { ...task, status: 'done' } });
    fireEvent.click(go);
    await waitFor(() => expect(sent('task-update').at(-1)).toEqual({ id: 't1', status: 'done', overrideBlocked: true }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Move anyway/ })).not.toBeInTheDocument());
  });

  it('keeps the typed comment when the server refuses it', async () => {
    replies['task-comment-add'] = refuse('comments are locked');
    await open();
    const box = screen.getByPlaceholderText(/comment/i);
    type(box, 'Needs a repro');
    fireEvent.keyDown(box, { key: 'Enter' });
    const send = screen.queryByRole('button', { name: /^(Comment|Send|Post|Reply)$/ });
    if (send && !sent('task-comment-add').length) fireEvent.click(send);
    expect(await screen.findByText('comments are locked')).toBeInTheDocument();
    expect(box).toHaveValue('Needs a repro');
    expect(sent('task-comment-add')).toEqual([{ taskId: 't1', body: 'Needs a repro', parentCommentId: undefined }]);
  });

  it('logs time, links another issue and adds a link, and reports what was refused', async () => {
    replies['task-log-time'] = { data: { ok: false, error: 'no_engagement', message: 'Attach this project to an engagement first.' } };
    replies['relation-add'] = refuse('that would make a loop');
    await open();
    type(screen.getByLabelText('Hours'), '1.5');
    click('Log time');
    expect(await screen.findByText('Attach this project to an engagement first.')).toBeInTheDocument();
    replies['task-log-time'] = ok({ entry: { hours: 1.5 }, engagementName: 'Audit' });
    click('Log time');
    expect(await screen.findByText('Logged 1.5 h to Audit.')).toBeInTheDocument();
    expect(screen.getByLabelText('Hours')).toHaveValue(null);
    replies['task-timer-start'] = refuse('A timer is already running.');
    click(/^Start time/);
    expect(await screen.findByText('A timer is already running.')).toBeInTheDocument();
    const other = screen.getAllByRole('option', { name: /P-2/ }).at(-1)!.closest('select')!;
    type(other, 't2');
    click(/^Link/);
    expect(await screen.findByText('that would make a loop')).toBeInTheDocument();
    expect(sent('relation-add')).toEqual([{ fromTaskId: 't1', toTaskId: 't2', kind: 'blocks' }]);
    type(screen.getByPlaceholderText('New sub-issue'), 'Write docs');
    click(/^Add$/);
    await waitFor(() => expect(sent('task-create')).toEqual([{ projectId: 'p1', title: 'Write docs', parentId: 't1' }]));
    type(screen.getByPlaceholderText('https://… link'), 'https://example.test/spec');
    click(/^Add link/);
    await waitFor(() => expect(sent('attachment-add')).toEqual([{ taskId: 't1', url: 'https://example.test/spec', name: '' }]));
  });

  it('uploads a small file, refuses one over 5 MB, and deletes only after confirming', async () => {
    const dialog = await open();
    const input = dialog.querySelector('input[type=file]')!;
    const big = new File(['x'], 'big.bin'); Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByText('File exceeds the 5 MB limit.')).toBeInTheDocument();
    expect(sent('attachment-upload')).toEqual([]);
    fireEvent.change(input, { target: { files: [new File(['hi'], 'a.txt', { type: 'text/plain' })] } });
    await waitFor(() => expect(sent('attachment-upload')).toEqual([{ taskId: 't1', fileName: 'a.txt', mimeType: 'text/plain', data: 'data:text/plain;base64,aGk=' }]));
    click(/^Delete issue|^Delete$/);
    expect(sent('task-delete')).toEqual([]);
    expect(screen.getByText(/for good\?/)).toBeInTheDocument();
  });

  it('clears the due date and saves an edited title once', async () => {
    const dialog = await open();
    click('Clear due date');
    await waitFor(() => expect(sent('task-update')).toEqual([{ id: 't1', dueDate: '' }]));
    const title = within(dialog).getByDisplayValue('Parent');
    fireEvent.blur(title);
    expect(sent('task-update')).toHaveLength(1);
    type(title, 'Parent issue');
    fireEvent.blur(title);
    await waitFor(() => expect(sent('task-update').at(-1)).toEqual({ id: 't1', title: 'Parent issue' }));
  });
});
