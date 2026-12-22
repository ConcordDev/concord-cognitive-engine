/**
 * FIX-goals-009 — whitespace title. A whitespace-only title is truthy,
 * so the old disabled={!newTitle} guard let it through and the create
 * mutation stored a blank-titled goal in silence; an empty title
 * disabled Create with no words. The handler now refuses a blank or
 * whitespace-only title with a visible message, the button stays
 * enabled so the refusal can speak, and the stored title is trimmed.
 * Modelled on goals-new-goal-tab-order's harness (same store mocks).
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const stores = vi.hoisted(() => ({ goal: null as unknown as Record<string, unknown>, created: [] as Array<Record<string, unknown>> }));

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

function setStore() {
  stores.created = [];
  stores.goal = {
    items: [], total: 0, isLoading: false, isError: false, error: null,
    create: vi.fn(async (input: Record<string, unknown>) => { stores.created.push(input); }),
    update: vi.fn(async () => {}), remove: vi.fn(async () => {}), refetch: vi.fn(),
  };
}

async function openCreateForm() {
  setStore();
  renderWithClient(<GoalsListPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'New goal' }));
  expect(screen.getByLabelText('Goal title')).toBeTruthy();
}

describe('goals whitespace title (FIX-goals-009)', () => {
  it('a whitespace-only title speaks instead of silently creating a blank goal', async () => {
    await openCreateForm();
    fireEvent.change(screen.getByLabelText('Goal title'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create goal' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/title/i);
    expect(stores.created).toHaveLength(0);
  });

  it('an empty title speaks instead of disabling silently', async () => {
    await openCreateForm();
    const createBtn = screen.getByRole('button', { name: 'Create goal' }) as HTMLButtonElement;
    expect(createBtn.disabled).toBe(false);
    fireEvent.click(createBtn);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/title/i);
    expect(stores.created).toHaveLength(0);
  });

  it('a real title still creates, and a padded title stores trimmed', async () => {
    await openCreateForm();
    fireEvent.change(screen.getByLabelText('Goal title'), { target: { value: '  Run a marathon  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create goal' }));
    await waitFor(() => expect(stores.created).toHaveLength(1));
    expect((stores.created[0] as { title: string }).title).toBe('Run a marathon');
    expect(((stores.created[0] as { data: { title: string } }).data.title)).toBe('Run a marathon');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
