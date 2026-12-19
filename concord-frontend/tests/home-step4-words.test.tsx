/** Home step 4 (dossier 12, 13, 14): plain words, one name field, status only where it means something. */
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




describe('Home step 4 — plain words in forms and empty states', () => {
  beforeEach(() => { vi.clearAllMocks(); for (const k of Object.keys(itemsByType)) delete itemsByType[k]; });

  it('empty people list says so in words, and the form has one Name field and no Status', () => {
    render(<HouseholdHome />);
    fireEvent.click(screen.getByRole('button', { name: 'Family' }));
    expect(screen.getByText('No one added yet')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/FamilyMember|MaintenanceItem|BudgetEntry/);
    fireEvent.click(screen.getByRole('button', { name: /Add a person/ }));
    expect(screen.getByRole('heading', { name: 'New person' })).toBeInTheDocument();
    expect(screen.getAllByText('Name')).toHaveLength(1);
    expect(screen.queryByText('Title')).toBeNull();
    expect(screen.queryByText('Status')).toBeNull();
  });

  it('a person card without a birthday shows no empty Birthday label', () => {
    itemsByType.FamilyMember = [{ id: 'f1', title: 'Sam', data: { name: 'Sam', role: 'Parent' }, meta: { status: 'planned' }, createdAt: '', updatedAt: '' }];
    render(<HouseholdHome />);
    fireEvent.click(screen.getByRole('button', { name: 'Family' }));
    expect(screen.getByText('Sam')).toBeInTheDocument();
    expect(screen.queryByText(/Birthday:/)).toBeNull();
    expect(screen.queryByText('planned')).toBeNull();
  });

  it('a house job keeps its status and is called a house job', () => {
    render(<HouseholdHome />);
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add a house job' })[0]);
    expect(screen.getByRole('heading', { name: 'New house job' })).toBeInTheDocument();
    expect(screen.getByText('Status')).toBeInTheDocument();
  });
});
