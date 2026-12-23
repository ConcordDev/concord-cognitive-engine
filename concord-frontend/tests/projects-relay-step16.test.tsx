import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));
import { PjTaskDetail } from '@/components/projects/PjTaskDetail';

const task = { id: 't1', ref: 'P-1', title: 'Wire it', description: '', type: 'task', status: 'todo', priority: 'none', assigneeId: 'm1', sprintId: null, milestoneId: null, parentId: null, labels: [], customFields: {}, points: 0, startDate: null, dueDate: null };
const detail = { task, parent: null, subtasks: [], subtaskProgress: null, relations: [], attachments: [], comments: [], activity: [] };
const members = [{ id: 'm1', name: 'Ada' }, { id: 'm2', name: 'Grace' }];

function mount(updateImpl: () => unknown) {
  lensRun.mockImplementation((_d: string, action: string) => {
    if (action === 'task-detail') return Promise.resolve({ data: { ok: true, result: detail } });
    if (action === 'integration-list') return Promise.resolve({ data: { ok: true, result: { integrations: [] } } });
    if (action === 'task-update') return Promise.resolve({ data: updateImpl() });
    return Promise.resolve({ data: { ok: true, result: null } });
  });
  render(<PjTaskDetail taskId="t1" projectId="p1" members={members as never} sprints={[]} milestones={[]} labels={[]} customFields={[]} allTasks={[]} onClose={() => {}} onChange={() => {}} />);
}

describe('Relay identity (step 16)', () => {
  beforeEach(() => lensRun.mockReset());

  it('the baton appears only after the server confirms the hand-off', async () => {
    mount(() => ({ ok: true, result: { task: { ...task, assigneeId: 'm2' } } }));
    const select = await screen.findByDisplayValue('Ada');
    expect(screen.queryByTestId('relay-handoff')).toBeNull();
    fireEvent.change(select, { target: { value: 'm2' } });
    const baton = await screen.findByTestId('relay-handoff');
    expect(baton.getAttribute('aria-label')).toBe('Handed from Ada to Grace');
  });

  it('a refused hand-off shows no baton', async () => {
    mount(() => ({ ok: false, error: 'assignee is not a member of this project — add them in Team first' }));
    fireEvent.change(await screen.findByDisplayValue('Ada'), { target: { value: 'm2' } });
    await waitFor(() => expect(screen.getByText(/not a member of this project/)).toBeTruthy());
    expect(screen.queryByTestId('relay-handoff')).toBeNull();
  });

  it('the token file defines the palette once and turns the motion off for reduced motion', () => {
    const css = readFileSync(join(__dirname, '../components/projects/relay/relay.css'), 'utf8');
    expect(css).toMatch(/--rl-signal:\s*#ff6a1f/);
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.rl-baton \{ animation: none/);
    const shell = readFileSync(join(__dirname, '../components/projects/ProjectsShell.tsx'), 'utf8');
    expect(shell).not.toMatch(/#[0-9a-fA-F]{6}/); // no inline hex in the shell
  });
});
