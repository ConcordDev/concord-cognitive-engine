import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn(async () => ({ data: { ok: true, result: { project: { id: 'p1', members: [] }, views: [], tasks: [] } } })) }));
vi.mock('@/components/projects/PjTaskDetail', () => ({ PjTaskDetail: () => null }));
import { PjBacklogPanel } from '@/components/projects/PjBacklogPanel';

describe('Projects backlog filters', () => {
  it('each filter has a name and options read in sentence case', () => {
    render(<PjBacklogPanel projectId="p1" onChange={vi.fn()} />);
    const status = screen.getByRole('combobox', { name: 'Filter by status' }) as HTMLSelectElement;
    const words = Array.from(status.options).map((o) => o.textContent || '');
    expect(words.slice(1).every((w) => /^[A-Z]/.test(w))).toBe(true);
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Search the backlog' })).toBeTruthy();
  });
});
