/** Home step 3 (dossier 7, 16 part, 28). */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const itemsByType: Record<string, unknown[]> = {};
const createSpy = vi.fn(async () => ({}));
const updateSpy = vi.fn(async () => ({}));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_d: string, type?: string) => ({
    items: itemsByType[type || ''] || [], isLoading: false, isError: false, error: null,
    refetch: vi.fn(), create: createSpy, update: updateSpy, remove: vi.fn(),
  }),
}));
const jobsState: { jobs: unknown[] } = { jobs: [] };
vi.mock('@/components/home-improvement/useHouseJobs', () => ({
  useHouseJobs: () => ({ jobs: jobsState.jobs, overdueCount: 0, upcomingCount: 0, loaded: true, reload: vi.fn(async () => {}) }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => vi.fn(async () => ({})) }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => ({}) }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ isLive: false, lastUpdated: null }) }));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: (props: {
    tabs: { id: string; label: string }[]; activeTab: string; onTab: (id: string) => void;
    cta?: { label: string; onClick: () => void }; children: React.ReactNode;
  }) => (
    <div>
      {props.tabs.map((t) => (
        <button key={t.id} onClick={() => props.onTab(t.id)}>{t.label}</button>
      ))}
      {props.cta && <button onClick={props.cta.onClick}>{props.cta.label}</button>}
      {props.children}
    </div>
  ),
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/lens/DraftedTextarea', () => ({
  DraftedTextarea: (p: { onValueChange: (v: string) => void }) => (
    <textarea onChange={(e) => p.onValueChange(e.target.value)} />
  ),
}));
vi.mock('@/components/household/BarcodeLookup', () => ({ BarcodeLookup: () => null }));
vi.mock('@/components/household/ChoreRotation', () => ({ ChoreRotation: () => null }));
vi.mock('@/components/household/ChoreBoard', () => ({ ChoreBoard: () => null }));
vi.mock('@/components/household/FamilyCalendar', () => ({ FamilyCalendar: () => null }));
vi.mock('@/components/household/MealPlanner', () => ({ MealPlanner: () => null }));
vi.mock('@/components/household/AllowanceTracker', () => ({ AllowanceTracker: () => null }));
vi.mock('@/components/household/MemberNotifications', () => ({ MemberNotifications: () => null }));
vi.mock('@/components/household/SharedShoppingLists', () => ({ SharedShoppingLists: () => null }));
vi.mock('@/components/household/RecurringTemplates', () => ({ RecurringTemplates: () => null }));
vi.mock('@/components/household/ExpenseSplitter', () => ({ ExpenseSplitter: () => null }));
vi.mock('@/components/panel-polish', () => ({ PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('framer-motion', () => {
  const ProxyDiv = new Proxy({}, { get: () => (p: Record<string, unknown>) => <div {...p} /> });
  return { motion: ProxyDiv };
});

import { HouseholdHome } from '@/components/household/HouseholdHome';



const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const mk = (id: string, title: string, data: Record<string, unknown>) => ({ id, title, data, meta: { status: 'planned' }, createdAt: '', updatedAt: '' });

describe('Home step 3 — counts match the lists under them', () => {
  beforeEach(() => { vi.clearAllMocks(); jobsState.jobs = []; for (const k of Object.keys(itemsByType)) delete itemsByType[k]; });

  it('a rent bill due in 3 days counts as 1 bill due, and house jobs are called house jobs', () => {
    itemsByType.BudgetEntry = [mk('b1', 'Rent', { amount: 1200, dueDate: inDays(3), entryType: 'expense', isPaid: false })];
    itemsByType.MaintenanceItem = [mk('m1', 'Filter', { dueDate: inDays(3) })];
    render(<HouseholdHome />);
    const tile = screen.getAllByText('Bills due')[0].closest('div')!.parentElement!;
    expect(tile).toHaveTextContent('1');
    expect(screen.getByText('House jobs')).toBeInTheDocument();
    expect(screen.getByText('Chores to do')).toBeInTheDocument();
    expect(screen.getAllByText('Bills due').length).toBeGreaterThan(0);
    expect(screen.queryByText('Chores Pending')).toBeNull();
    expect(screen.queryByText('Rooms')).toBeNull();
  });

  it('overdue house jobs count on the dashboard and list first', () => {
    const job = (id: string, task: string, d: number) => ({ id, task, season: '', intervalDays: 90, dueDate: inDays(d), lastDone: '', area: 'House', daysUntil: d, overdue: d < 0, done: false });
    jobsState.jobs = [job('m2', 'Filter', 3), job('m1', 'Smoke alarms', -7)];
    render(<HouseholdHome />);
    const tile = screen.getAllByText('Maintenance due')[0].closest('div')!.parentElement!;
    expect(tile).toHaveTextContent('2');
    expect(tile).toHaveTextContent('1 overdue, next 30 days');
    expect(screen.getByText('7 days overdue')).toBeInTheDocument();
  });

  it('Remaining stays hidden until income exists', () => {
    itemsByType.BudgetEntry = [mk('b1', 'Rent', { amount: 1200, dueDate: inDays(3), entryType: 'expense' })];
    render(<HouseholdHome />);
    fireEvent.click(screen.getByRole('button', { name: 'Budget' }));
    expect(screen.getByText("Add income to see what's left")).toBeInTheDocument();
    expect(screen.queryByText(/−\$1,200/)).toBeNull();
  });
});
