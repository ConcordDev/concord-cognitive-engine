// §6-flagged fixer-authored gate for FIX-projects-006 (B6).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const tasks = [
  { id: 't1', ref: 'P-1', title: 'Alpha bug', status: 'todo', priority: 'high', type: 'bug', points: 3, assigneeId: 'u1', assigneeName: 'Ada', labels: ['bug'], parentId: null },
  { id: 't2', ref: 'P-2', title: 'Beta docs', status: 'todo', priority: 'low', type: 'task', points: 1, assigneeId: 'u2', assigneeName: 'Ben', labels: ['docs'], parentId: null },
  { id: 't3', ref: 'P-3', title: 'Gamma chore', status: 'todo', priority: 'none', type: 'chore', points: 1, assigneeId: null, assigneeName: null, labels: [], parentId: null },
];

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string) => {
    if (name === 'board') return { data: { ok: true, result: { columns: [{ status: 'todo', label: 'To do', tasks }] } } };
    if (name === 'wip-list') return { data: { ok: true, result: { limits: [] } } };
    if (name === 'project-get') return { data: { ok: true, result: { project: {}, members: [{ id: 'u1', name: 'Ada' }, { id: 'u2', name: 'Ben' }], sprints: [], milestones: [], labels: [{ id: 'l1', name: 'bug', color: 'rose' }, { id: 'l2', name: 'docs', color: 'sky' }], customFields: [] } } };
    if (name === 'task-list') return { data: { ok: true, result: { tasks } } };
    return { data: { ok: true, result: {} } };
  }),
}));

import { PjBoardPanel } from '@/components/projects/PjBoardPanel';

describe('FIX-projects-006 board filters', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('filters by label', async () => {
    render(<PjBoardPanel projectId="p1" onChange={() => {}} />);
    expect(await screen.findByText('Alpha bug')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter by label'), { target: { value: 'docs' } });
    expect(screen.queryByText('Alpha bug')).toBeNull();
    expect(screen.getByText('Beta docs')).toBeTruthy();
    expect(screen.queryByText('Gamma chore')).toBeNull();
  });

  it('filters by assignee and unassigned', async () => {
    render(<PjBoardPanel projectId="p1" onChange={() => {}} />);
    expect(await screen.findByText('Alpha bug')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Filter by assignee'), { target: { value: 'u1' } });
    expect(screen.getByText('Alpha bug')).toBeTruthy();
    expect(screen.queryByText('Beta docs')).toBeNull();
    fireEvent.change(screen.getByLabelText('Filter by assignee'), { target: { value: '__unassigned' } });
    expect(screen.queryByText('Alpha bug')).toBeNull();
    expect(screen.getByText('Gamma chore')).toBeTruthy();
  });
});
