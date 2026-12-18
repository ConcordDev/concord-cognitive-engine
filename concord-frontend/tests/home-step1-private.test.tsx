/** Home step 1 (dossier issues 4, 21). */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const createSpy = vi.fn(async () => ({}));
const updateSpy = vi.fn(async () => ({}));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], isLoading: false, isError: false, error: null,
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


describe('Home step 1 — nothing sensitive is asked for or offered', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('Emergency says who to call and where things are, with no account or medical fields', () => {
    render(<HouseholdHome />);
    fireEvent.click(screen.getByRole('button', { name: 'Emergency' }));
    expect(screen.getByText('Who to call and where things are')).toBeInTheDocument();
    expect(screen.queryByText(/Medical Info/)).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /Add/ })[0]);
    expect(screen.queryByLabelText(/Account Number/i)).toBeNull();
    expect(screen.queryByLabelText(/Policy/i)).toBeNull();
    expect(screen.getByText('Where to find it')).toBeInTheDocument();
  });

  it('Family has no blood type or medications, and no Publish action anywhere', () => {
    render(<HouseholdHome />);
    fireEvent.click(screen.getByRole('button', { name: 'Family' }));
    fireEvent.click(screen.getAllByRole('button', { name: /Add|Family|member/i }).find((b) => /add|new/i.test(b.textContent || ''))!);
    expect(screen.queryByText(/Blood Type/i)).toBeNull();
    expect(screen.queryByText(/Medications/i)).toBeNull();
    expect(screen.queryByText(/Publish/i)).toBeNull();
  });
});
