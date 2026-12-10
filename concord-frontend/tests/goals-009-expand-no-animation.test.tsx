// FIX-goals-009 mobile leg — expanding a goal card must not animate the
// expanded body open with a height animation: the framer-motion height
// 0→auto wrapper pushed every card below down progressively on expand
// (live: +243 px), which is the filed layout shift. The expanded body
// mounts in-flow, instantly, with no animated wrapper between it and
// the card. Modelled on goals-new-goal-tab-order's harness (same store
// mocks).
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const stores = vi.hoisted(() => ({ goal: null as unknown as Record<string, unknown> }));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => stores.goal,
}));
vi.mock('@/components/lens/DraftedTextarea', async () => {
  const React = await import('react');
  return {
    DraftedTextarea: (props: { onValueChange: (v: string) => void; placeholder?: string; className?: string }) =>
      React.createElement('textarea', {
        placeholder: props.placeholder,
        className: props.className,
        onChange: (e: { target: { value: string } }) => props.onValueChange(e.target.value),
      }),
  };
});
vi.mock('@/components/lens/KeepRecordActions', () => ({ KeepRecordActions: () => null }));
vi.mock('@/components/lens/recordKeep', () => ({ goalKeepRecord: () => null }));

import { GoalsListPanel } from '@/components/goals/GoalsListPanel';

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function goalItem(id: string, title: string) {
  return {
    id, title, version: 1,
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z',
    meta: { tags: [], status: 'active', visibility: 'private' },
    data: {
      title, description: 'desc', category: 'Career', priority: 'medium',
      targetDate: '2026-12-31', progress: 0.5, xp: 200, milestones: [], status: 'active',
      subtasks: [{ id: 'st-0', label: 'Step A', done: false }],
    },
  };
}

describe('FIX-goals-009 — expanded card body mounts with no height animation', () => {
  it('mounts the expanded body directly in the card, with no animated height wrapper', () => {
    stores.goal = {
      items: [goalItem('g1', 'First goal'), goalItem('g2', 'Second goal')],
      total: 2, isLoading: false, isError: false, error: null,
      createItem: vi.fn(async () => {}), updateItem: vi.fn(async () => {}),
      removeItem: vi.fn(async () => {}), refetch: vi.fn(),
    };
    renderWithClient(<GoalsListPanel />);

    fireEvent.click(screen.getByRole('button', { name: /First goal/ }));
    const desc = screen.getByText('desc');
    // The description's parent is the expanded-body div; on the cured
    // bytes its parent is the card itself — no framer-motion height
    // wrapper (class overflow-hidden) sits between them.
    const body = desc.parentElement as HTMLElement;
    expect(body.className).toContain('space-y-1.5');
    const card = body.parentElement as HTMLElement;
    expect(card.className).toContain('rounded-2xl');
    // And no element inside the card carries an inline height style —
    // the height animation's signature.
    const heights = card.querySelectorAll('[style*="height"]');
    expect(heights.length).toBe(0);
  });
});
