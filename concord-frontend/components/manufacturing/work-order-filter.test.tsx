/**
 * FIX-manufacturing-006 (third leg): the work-order board's header carries
 * explicit Status and Priority filter controls. Before the fix the board had
 * search + detail but no filter control — the only narrowing was typing a
 * status word into the text search.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

type Body = { domain?: string; action?: string; input?: Record<string, unknown> };

const post = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: { post: (...args: unknown[]) => post(...args) },
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
}));

import { WorkOrderBoard } from './WorkOrderBoard';
import { resetDeleteSafetyForTests } from './delete-safety-store';

function ok(result: unknown) {
  return Promise.resolve({ data: { ok: true, result } });
}

const orders = [
  { id: 'wo_a', number: 'WO-A', product: 'Alpha Part', quantity: 10, quantityProduced: 0, priority: 'urgent', status: 'queued', dueDate: null },
  { id: 'wo_b', number: 'WO-B', product: 'Beta Part', quantity: 5, quantityProduced: 5, priority: 'low', status: 'complete', dueDate: null },
  { id: 'wo_c', number: 'WO-C', product: 'Gamma Part', quantity: 8, quantityProduced: 1, priority: 'low', status: 'in_progress', dueDate: null },
];

beforeEach(() => {
  post.mockReset();
  resetDeleteSafetyForTests();
  post.mockImplementation(async (_url: string, body: Body) => {
    if (body.action === 'work-orders') return ok({ orders, source: 'entered-by-hand', notes: null });
    throw new Error(`unexpected ${body.action}`);
  });
});

describe('WorkOrderBoard — status/priority filters (FIX-manufacturing-006)', () => {
  it('filters by status and by priority, and restores on All', async () => {
    render(<WorkOrderBoard />);
    expect(await screen.findByText('Alpha Part')).toBeInTheDocument();
    expect(screen.getByText('Beta Part')).toBeInTheDocument();
    expect(screen.getByText('Gamma Part')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter work orders by status'), { target: { value: 'complete' } });
    expect(screen.queryByText('Alpha Part')).not.toBeInTheDocument();
    expect(screen.getByText('Beta Part')).toBeInTheDocument();
    expect(screen.queryByText('Gamma Part')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter work orders by status'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Filter work orders by priority'), { target: { value: 'low' } });
    expect(screen.queryByText('Alpha Part')).not.toBeInTheDocument();
    expect(screen.getByText('Beta Part')).toBeInTheDocument();
    expect(screen.getByText('Gamma Part')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter work orders by priority'), { target: { value: 'all' } });
    expect(screen.getByText('Alpha Part')).toBeInTheDocument();
  });

  it('shows the filter empty-state message when no order matches the filters', async () => {
    render(<WorkOrderBoard />);
    expect(await screen.findByText('Alpha Part')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter work orders by status'), { target: { value: 'on_hold' } });
    expect(screen.getByText('No work orders match the selected filters.')).toBeInTheDocument();
  });
});
