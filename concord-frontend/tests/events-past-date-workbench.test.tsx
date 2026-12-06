// FIX-events-009: a past event date warns instead of saving silently.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Me' } }) }));
vi.mock('@/components/icons/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/components/common/EmptyState', () => ({
  ErrorState: ({ error }: { error?: string }) => <div role="alert">{String(error ?? 'error')}</div>,
}));
const mutate = vi.fn(async () => ({}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], total: 0, isLoading: false, isError: false, error: null,
    refetch: vi.fn(), create: mutate, update: mutate, remove: mutate,
    createMut: { isPending: false }, updateMut: { isPending: false }, deleteMut: { isPending: false },
  }),
}));

import { EventsWorkbench } from '@/components/events/EventsWorkbench';

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('events past date warning (FIX-events-009)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: {}, error: null } });
  });
  afterEach(() => cleanup());

  it('warns when the event date is in the past', async () => {
    render(React.createElement(EventsWorkbench, { mode: 'events', onOpenHost: vi.fn(), onSelectMode: vi.fn() }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /New Event/ }));
    await settle();
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    expect(dateInput).toBeTruthy();
    fireEvent.change(dateInput, { target: { value: '2020-01-01' } });
    await settle();
    expect(screen.getByRole('status')).toHaveTextContent('This date is in the past.');
  });
});
