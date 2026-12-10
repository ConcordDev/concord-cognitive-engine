// FIX-timeline-001 pin: the dated roadmap carries a zoom control and an
// explicit edit control for its bars.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const soon = new Date(Date.now() + 3 * 86_400_000);
const due = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (domain: string) => ({
    items: domain === 'board'
      ? [{ id: 't1', title: 'Ship it', createdAt: new Date().toISOString(), data: { dueDate: due, status: 'todo', label: 'Board' } }]
      : [],
    isLoading: false, isError: false, refetch: vi.fn(), create: vi.fn(), update: vi.fn(),
  }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'b7' } }) }));

import { TimelineRoadmap } from '@/components/timeline/TimelineRoadmap';

describe('FIX-timeline-001 zoom and edit controls', () => {
  it('zoom switches the window and Edit opens the due-date editor', () => {
    render(<TimelineRoadmap />);
    const zoom12 = screen.getByRole('button', { name: '12w' });
    expect(screen.getByRole('button', { name: '4w' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(zoom12);
    expect(zoom12.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Ship it' }));
    expect(screen.getByText('Edit due date')).toBeTruthy();
  });
});
