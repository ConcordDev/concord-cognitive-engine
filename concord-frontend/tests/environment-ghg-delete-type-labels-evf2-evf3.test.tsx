/**
 * EV-F2 + EV-F3 (Pair 3 Draw 6, Review 5, 2026-12-03).
 *
 * EV-F2 — the GHG activity delete fired on a single click with no
 * confirmation, against the same lens's site delete, which confirms
 * in two steps. The activity delete now uses the lens's own
 * StickyDeleteConfirm: the first click arms, only the confirm calls
 * activities-delete.
 *
 * EV-F3 — every record type's create button and empty state rendered
 * the raw CamelCase artifact key ("New EnvironmentalSample", "No
 * EnvironmentalSample records found" — the CN-F1 genus at seven
 * record types). Display surfaces now speak the spaced name.
 *
 * On the pre-cure components: the activity delete fires on the first
 * click, and the Sampling desk reads "New EnvironmentalSample".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const { lensRunMock } = vi.hoisted(() => ({ lensRunMock: vi.fn() }));

vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  api: { get: vi.fn(async () => ({ data: null })), post: vi.fn(async () => ({ data: null })) },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], isLoading: false, isError: false, error: null, refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}));
vi.mock('@/components/lens/DraftedTextarea', () => ({
  DraftedTextarea: (props: Record<string, unknown>) => React.createElement('textarea', props),
}));
vi.mock('@/components/lens/LensPageShell', () => ({
  LensPageShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

import { EmissionsActivitiesPanel } from '@/components/environment/EmissionsActivitiesPanel';
import { FieldOpsPanel } from '@/components/environment/FieldOpsPanel';

const ACTIVITY = { id: 'act_1', factorKey: 'diesel_gallon', amount: 10, unit: 'gallon', scope: 1, co2eKg: 102, co2eTonnes: 0.1, date: '2026-12-01', facility: 'Depot', category: '', source: 'EPA' };

function routeActivities(_domain: string, action: string) {
  switch (action) {
    case 'activities-list': return Promise.resolve({ data: { ok: true, result: { activities: [ACTIVITY] } } });
    case 'emission-factors-list': return Promise.resolve({ data: { ok: true, result: { factors: [] } } });
    case 'emission-factors-lookup': return Promise.resolve({ data: { ok: true, result: null } });
    case 'activities-delete': return Promise.resolve({ data: { ok: true, result: { deleted: true } } });
    default: return Promise.resolve({ data: { ok: true, result: {} } });
  }
}

beforeEach(() => { lensRunMock.mockReset(); });
afterEach(() => { cleanup(); });

describe('EV-F2 — the GHG activity delete confirms in two steps', () => {
  it('the first click arms only; the confirm calls activities-delete', async () => {
    lensRunMock.mockImplementation((req: { domain: string; action: string }) => routeActivities(req.domain, req.action));
    render(<EmissionsActivitiesPanel />);
    const arm = await screen.findByLabelText('Delete activity');
    fireEvent.click(arm);
    expect(lensRunMock.mock.calls.some((c) => (c[0] as { action: string }).action === 'activities-delete')).toBe(false);
    fireEvent.click(await screen.findByLabelText('Confirm delete activity'));
    await waitFor(() => {
      expect(lensRunMock.mock.calls.some((c) => (c[0] as { action: string }).action === 'activities-delete')).toBe(true);
    });
  });
});

describe('EV-F3 — record types render spaced', () => {
  it('the Sampling desk reads "New Environmental Sample" / "No Environmental Sample records found"', async () => {
    lensRunMock.mockImplementation(() => Promise.resolve({ data: { ok: true, result: {} } }));
    render(<FieldOpsPanel kind="Sampling" />);
    expect(await screen.findByText('No Environmental Sample records found')).toBeInTheDocument();
    expect(screen.getAllByText(/New Environmental Sample|Add Environmental Sample/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/EnvironmentalSample/)).toBeNull();
  });
});
