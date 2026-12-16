/**
 * FIX-electrical-006 leg 2: a confirmed job delete offers no Undo.
 *
 * Review 2 (live GB-1842): leg 1 Confirm passes — the first click arms the
 * two-step StickyDeleteConfirm and does not delete; leg 2 Undo fails both
 * passes — no Undo control is offered anywhere after a confirmed delete;
 * leg 3 Reload lag passes. Tag: unwired-unreachable.
 *
 * Cure (panel-side only): the confirmed delete snapshots the job, removes
 * it, and offers an Undo notice naming the job; Undo re-creates the job
 * with its own title, data and meta. A delete that fails offers no Undo.
 *
 * Pin: after arm + confirm, remove() is called and an Undo appears; Undo
 * re-creates the same job and the notice clears. Tests 1 and 4 fail on the
 * pre-fix build (no Undo is ever offered); tests 2 and 3 are guards that
 * also pass there (no stray Undo before a delete, none after a failed one).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensDataState: { items: unknown[] } = { items: [] };
const create = vi.fn(() => Promise.resolve({}));
const remove = vi.fn(() => Promise.resolve({}));
const refetch = vi.fn();

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: lensDataState.items,
    isLoading: false,
    isError: false,
    error: null,
    refetch,
    create,
    update: vi.fn(() => Promise.resolve({})),
    remove,
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(() => Promise.resolve({ ok: true, result: {} })), isPending: false }),
}));
vi.mock('framer-motion', () => ({
  motion: new Proxy({}, { get: () => (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode) }),
}));

import { ElectricalDeskPanel } from '@/components/electrical/ElectricalDeskPanel';

const JOB = {
  id: 'art_1',
  title: 'Panel upgrade',
  data: { name: 'Panel upgrade', type: 'Job', status: 'in_progress', description: '200A swap', notes: '', client: 'Maple St', address: '12 Maple St', totalCost: 4200 },
  meta: { tags: [], status: 'in_progress', visibility: 'private' },
  createdAt: '2026-06-27', updatedAt: '2026-06-27', version: 1,
};
const JOB2 = {
  ...JOB,
  id: 'art_2',
  title: 'Outlet install',
  data: { ...JOB.data, name: 'Outlet install', description: 'kitchen outlets' },
};

async function confirmDelete(label: string) {
  fireEvent.click(screen.getByRole('button', { name: `Delete ${label}` }));
  fireEvent.click(screen.getByRole('button', { name: `Confirm delete ${label}` }));
}

describe('Electrical job delete Undo (FIX-electrical-006 leg 2)', () => {
  beforeEach(() => {
    lensDataState.items = [];
    create.mockReset().mockResolvedValue({});
    remove.mockReset().mockResolvedValue({});
  });

  it('a confirmed delete offers Undo, and Undo restores the same job', async () => {
    lensDataState.items = [JOB];
    render(<ElectricalDeskPanel mode="jobs" />);
    await confirmDelete('Panel upgrade');
    await waitFor(() => expect(remove).toHaveBeenCalledWith('art_1'));
    expect(await screen.findByRole('button', { name: 'Undo delete Panel upgrade' })).toBeTruthy();
    expect(screen.getByText(/Panel upgrade.+ deleted/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo delete Panel upgrade' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Panel upgrade', data: expect.objectContaining({ name: 'Panel upgrade' }), meta: expect.objectContaining({ status: 'in_progress' }) }),
      ),
    );
    expect(screen.queryByRole('button', { name: 'Undo delete Panel upgrade' })).toBeNull();
  });

  it('no Undo is offered before any delete', () => {
    lensDataState.items = [JOB];
    render(<ElectricalDeskPanel mode="jobs" />);
    expect(screen.queryByRole('button', { name: /Undo delete/ })).toBeNull();
  });

  it('a failed delete offers no Undo', async () => {
    remove.mockRejectedValueOnce(new Error('store offline'));
    lensDataState.items = [JOB];
    render(<ElectricalDeskPanel mode="jobs" />);
    await confirmDelete('Panel upgrade');
    await waitFor(() => expect(remove).toHaveBeenCalledWith('art_1'));
    // Give the rejected handler a tick to (not) show the notice.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('button', { name: /Undo delete/ })).toBeNull();
  });

  it('a second delete replaces the Undo offer with the newer job', async () => {
    lensDataState.items = [JOB, JOB2];
    render(<ElectricalDeskPanel mode="jobs" />);
    await confirmDelete('Panel upgrade');
    await screen.findByRole('button', { name: 'Undo delete Panel upgrade' });
    await confirmDelete('Outlet install');
    await screen.findByRole('button', { name: 'Undo delete Outlet install' });
    expect(screen.queryByRole('button', { name: 'Undo delete Panel upgrade' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo delete Outlet install' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: 'Outlet install' })),
    );
  });
});
