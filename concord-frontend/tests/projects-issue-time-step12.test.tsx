import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));
import { PjTaskDetail } from '@/components/projects/PjTaskDetail';

const task = { id: 't1', ref: 'RB-1', title: 'Wire it', description: '', type: 'task', status: 'todo', priority: 'none', assigneeId: null, sprintId: null, milestoneId: null, parentId: null, labels: [], customFields: {}, points: 0, startDate: null, dueDate: null };
const detail = { task, parent: null, subtasks: [], subtaskProgress: null, relations: [], attachments: [], comments: [], activity: [] };

function mount(logImpl: () => unknown) {
  lensRun.mockImplementation((_d: string, action: string) => {
    if (action === 'task-detail') return Promise.resolve({ data: { ok: true, result: detail } });
    if (action === 'integration-list') return Promise.resolve({ data: { ok: true, result: { integrations: [] } } });
    if (action === 'task-log-time') return Promise.resolve({ data: logImpl() });
    return Promise.resolve({ data: { ok: true, result: null } });
  });
  render(<PjTaskDetail taskId="t1" projectId="p1" members={[]} sprints={[]} milestones={[]} labels={[]} customFields={[]} allTasks={[]} onClose={() => {}} onChange={() => {}} />);
}

describe('time on an issue', () => {
  beforeEach(() => lensRun.mockReset());

  it('logs hours and says where they went', async () => {
    mount(() => ({ ok: true, result: { entry: { hours: 1.5 }, engagementName: 'Acme rebuild' } }));
    fireEvent.change(await screen.findByLabelText('Hours'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByText('Log time'));
    await waitFor(() => expect(screen.getByText('Logged 1.5 h to Acme rebuild.')).toBeTruthy());
    expect(lensRun).toHaveBeenCalledWith('projects', 'task-log-time', { taskId: 't1', hours: 1.5, note: '' });
  });

  it('says why when the project has no engagement', async () => {
    mount(() => ({ ok: false, error: 'no_engagement', message: 'Link this project to a client engagement first, then time can be logged on its issues.' }));
    fireEvent.change(await screen.findByLabelText('Hours'), { target: { value: '1' } });
    fireEvent.click(screen.getByText('Log time'));
    expect(await screen.findByText(/Link this project to a client engagement/)).toBeTruthy();
  });
});
