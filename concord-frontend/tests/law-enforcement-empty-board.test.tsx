/// <reference types="@testing-library/jest-dom/vitest" />
/** An empty watch board opens on one line and two ways to start, not eight zero tiles. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

let counts: Record<string, Record<string, number>> = {};
vi.mock('@/lib/api/client', () => ({
  lensRun: async (_d: string, name: string) => ({ data: { ok: true, result: counts[name] ?? {} } }),
}));

import { LawEnforcementOverviewPanel } from '@/components/law-enforcement/LawEnforcementOverviewPanel';

describe('Law Enforcement overview', () => {
  beforeEach(() => { counts = {}; });

  it('an empty board offers Take a call and Open a case', async () => {
    const onStart = vi.fn();
    render(<LawEnforcementOverviewPanel onStart={onStart} />);
    expect(await screen.findByTestId('le-empty-board')).toBeInTheDocument();
    expect(screen.queryByText('Active calls')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Take a call' }));
    expect(onStart).toHaveBeenCalledWith('Console');
    fireEvent.click(screen.getByRole('button', { name: 'Open a case' }));
    expect(onStart).toHaveBeenCalledWith('Cases');
  });

  it('shows the tiles once anything is logged', async () => {
    counts = { cadCallQueue: { activeCount: 1, pendingCount: 0 } };
    render(<LawEnforcementOverviewPanel onStart={vi.fn()} />);
    expect(await screen.findByText('Active calls')).toBeInTheDocument();
    expect(screen.queryByTestId('le-empty-board')).toBeNull();
  });
});
