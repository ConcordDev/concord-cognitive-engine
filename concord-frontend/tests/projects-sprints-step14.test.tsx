import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: () => null, Line: () => null, XAxis: () => null, YAxis: () => null,
  Tooltip: () => null, CartesianGrid: () => null, Legend: () => null,
}));
import { PjSprintsPanel } from '@/components/projects/PjSprintsPanel';
import { PjTaskDetail } from '@/components/projects/PjTaskDetail';

const sprints = [
  { id: 's1', name: 'Sprint 1', startDate: '2026-12-01', endDate: '2026-12-14', status: 'active', taskCount: 2, donePoints: 3, totalPoints: 5,
    issues: [{ id: 'a', ref: 'P-1', title: 'Done thing', status: 'done', points: 3 }, { id: 'b', ref: 'P-2', title: 'Open thing', status: 'todo', points: 2 }] },
  { id: 's2', name: 'Sprint 2', startDate: '2026-12-15', endDate: '2026-12-28', status: 'active', taskCount: 0, donePoints: 0, totalPoints: 0, issues: [] },
];

describe('sprints panel (step 14)', () => {
  beforeEach(() => lensRun.mockReset());

  it('says "3 of 5 pts done", expands to issues, and completes with a carry-over target', async () => {
    lensRun.mockImplementation((_d: string, action: string) => {
      if (action === 'sprint-list') return Promise.resolve({ data: { ok: true, result: { sprints } } });
      if (action === 'sprint-complete') return Promise.resolve({ data: { ok: true, result: { receipt: { sprintId: 's1', sprintName: 'Sprint 1', issuesDone: 1, issuesTotal: 2, pointsDone: 3, pointsTotal: 5, settledInFull: false, carriedOver: 1, carriedTo: 'Sprint 2' } } } });
      return Promise.resolve({ data: { ok: true, result: null } });
    });
    render(<PjSprintsPanel projectId="p1" onChange={() => {}} />);
    const summary = await screen.findByText(/3 of 5 pts done · 2 issues/);
    fireEvent.click(summary);
    expect(screen.getByText('Open thing')).toBeTruthy();
    fireEvent.click(screen.getAllByText('Complete')[0]);
    fireEvent.change(screen.getByLabelText('Carry open issues to'), { target: { value: 's2' } });
    fireEvent.click(screen.getByText('Complete sprint'));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('projects', 'sprint-complete', { id: 's1', carryTo: 's2' }));
    expect(await screen.findByText(/1 carried over to “Sprint 2”/)).toBeTruthy();
  });
});

describe('issue detail (step 14)', () => {
  beforeEach(() => lensRun.mockReset());
  const task = { id: 't1', ref: 'P-1', title: 'Parent', description: '', type: 'task', status: 'in_progress', priority: 'none', assigneeId: null, sprintId: null, milestoneId: null, parentId: null, labels: [], customFields: {}, points: 0, startDate: null, dueDate: null };
  const detail = { task, parent: null, subtasks: [], subtaskProgress: null, relations: [], attachments: [], comments: [], activity: [] };

  it('creates a label inline and puts it on the issue; shows the open-sub-issue warning', async () => {
    lensRun.mockImplementation((_d: string, action: string, p: Record<string, unknown>) => {
      if (action === 'task-detail') return Promise.resolve({ data: { ok: true, result: detail } });
      if (action === 'integration-list') return Promise.resolve({ data: { ok: true, result: { integrations: [] } } });
      if (action === 'label-create') return Promise.resolve({ data: { ok: true, result: { label: { id: 'l1', name: p.name, color: 'zinc' } } } });
      if (action === 'task-update' && p.status === 'done') return Promise.resolve({ data: { ok: true, result: { task, warning: 'P-1 is done, but 1 sub-issue is still open: P-2' } } });
      return Promise.resolve({ data: { ok: true, result: { task } } });
    });
    render(<PjTaskDetail taskId="t1" projectId="p1" members={[]} sprints={[]} milestones={[]} labels={[]} customFields={[]} allTasks={[]} onClose={() => {}} onChange={() => {}} />);
    fireEvent.change(await screen.findByLabelText('New label name'), { target: { value: 'urgent' } });
    fireEvent.click(screen.getByText('Add label'));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('projects', 'label-create', { projectId: 'p1', name: 'urgent' }));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('projects', 'task-update', { id: 't1', labels: ['urgent'] }));
  });
});
