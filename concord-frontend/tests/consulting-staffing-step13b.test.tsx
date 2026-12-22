import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
import { StaffingPlanner } from '@/components/consulting/StaffingPlanner';

describe('staffing reads project members', () => {
  it('adds a project\'s people to the roster and says how many', async () => {
    lensRun.mockImplementation((d: string, a: string) => {
      if (a === 'project-list') return Promise.resolve({ data: { ok: true, result: { projects: [{ id: 'p1', name: 'Rebuild' }] } } });
      if (a === 'staffing-from-project') return Promise.resolve({ data: { ok: true, result: { added: [{ id: 'c1' }], alreadyOnRoster: 2 } } });
      if (a === 'staffing-plan') return Promise.resolve({ data: { ok: true, result: { rows: [{ consultantId: 'c1', name: 'Ada', role: 'Owner', weeklyCapacity: 40, byWeek: [{ week: '2026-W51', hours: 44, capacity: 40, utilizationPct: 110, overbooked: true }] }], allocations: [] } } });
      return Promise.resolve({ data: { ok: true, result: null } });
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(<QueryClientProvider client={qc}><StaffingPlanner engagements={[]} /></QueryClientProvider>);
    fireEvent.change(await screen.findByLabelText('Project to take people from'), { target: { value: 'p1' } });
    fireEvent.click(screen.getByText('Add project members'));
    expect(await screen.findByText('1 added to the roster; 2 already there.')).toBeTruthy();
    await waitFor(() => expect(container.querySelector('.rl-lamp[data-on="stop"]')).toBeTruthy());
    expect(lensRun).toHaveBeenCalledWith('consulting', 'staffing-from-project', { projectId: 'p1' });
  });
});
