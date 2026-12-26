/// <reference types="@testing-library/jest-dom/vitest" />
/** A quiet Science account opens on the bench, not ~35 zero counters. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const store: Record<string, unknown[]> = {};
let failed = false;
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_d: string, type: string) => ({ items: store[type] ?? [], isError: failed }),
}));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (p: Record<string, unknown>) => React.createElement('div', { className: p.className as string }, p.children as React.ReactNode) }),
}));

import { DashboardPanel } from '@/components/science/DashboardPanel';

const exp = (i: number) => ({ id: `e${i}`, title: `Seedling light test ${i}`, data: { hypothesis: 'Blue light speeds growth' }, meta: { status: 'active' } });

describe('Science first screen', () => {
  beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; failed = false; });

  it('an empty account is asked what it is testing, with one next step', () => {
    const onOpen = vi.fn();
    render(<DashboardPanel onOpen={onOpen} />);
    expect(screen.getByRole('heading', { name: 'What are you testing?' })).toBeInTheDocument();
    expect(screen.queryByText('Experiment Pipeline')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New experiment' }));
    expect(onOpen).toHaveBeenCalledWith('notebook');
  });

  it('records that failed to load are not called an empty lab', () => {
    failed = true;
    render(<DashboardPanel onOpen={vi.fn()} />);
    expect(screen.queryByTestId('science-bench')).toBeNull();
  });

  it('a lone experiment is shown on the bench instead of a false empty', () => {
    store.Experiment = [exp(1)];
    render(<DashboardPanel onOpen={vi.fn()} />);
    expect(screen.getByText('On your bench')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Seedling light test 1' })).toBeInTheDocument();
    expect(screen.getByText('Blue light speeds growth')).toBeInTheDocument();
  });

  it('an account with records gets the full dashboard', () => {
    store.Experiment = [exp(1), exp(2), exp(3)];
    render(<DashboardPanel onOpen={vi.fn()} />);
    expect(screen.queryByTestId('science-bench')).toBeNull();
    expect(screen.getByText('Experiment Pipeline')).toBeInTheDocument();
  });
});
