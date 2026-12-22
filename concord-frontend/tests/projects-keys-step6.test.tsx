import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));
import { PjTaskDetail } from '@/components/projects/PjTaskDetail';

const task = { id: 't1', ref: 'P-1', title: 'Fix it', description: '', type: 'task', status: 'todo', priority: 'none', assigneeId: null, sprintId: null, milestoneId: null, parentId: null, labels: [], customFields: {}, points: 0, startDate: null, dueDate: null };
const detail = { task, parent: null, subtasks: [], subtaskProgress: null, relations: [], attachments: [], comments: [], activity: [] };

function mount(onClose = vi.fn()) {
  lensRun.mockImplementation((_d: string, action: string) => {
    if (action === 'task-detail') return Promise.resolve({ data: { ok: true, result: detail } });
    if (action === 'integration-list') return Promise.resolve({ data: { ok: true, result: { integrations: [] } } });
    return Promise.resolve({ data: { ok: true, result: null } });
  });
  const view = render(<PjTaskDetail taskId="t1" projectId="p1" members={[]} sprints={[]} milestones={[]} labels={[]} customFields={[]} allTasks={[]} onClose={onClose} onChange={() => {}} />);
  return Object.assign(onClose, { view });
}

describe('Projects issue detail keys', () => {
  beforeEach(() => lensRun.mockReset());

  it('Escape closes the issue', async () => {
    const onClose = mount();
    await screen.findByRole('dialog');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('returns focus to the opener when it closes', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const view = mount().view;
    await screen.findByRole('dialog');
    opener.blur();
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('Enter in the sub-issue field adds it', async () => {
    mount();
    const input = await screen.findByPlaceholderText('New sub-issue');
    fireEvent.change(input, { target: { value: 'Write tests' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('projects', 'task-create', { projectId: 'p1', title: 'Write tests', parentId: 't1' }));
  });
});
