// FIX-011 — the fixed '+ New job' FAB covers the New Job form's Save at
// 390px (Save untappable by tap). The workspace FAB rendered whenever the
// jobs tool was open, even while the editor Modal was open — and the Modal
// sits inside the workspace's motion.main, so its z-50 does not beat the
// root-level FAB's z-20 live. The cure: the DeskPanel reports its editor
// open/close state and the workspace hides the FAB while the editor is
// open, bringing it back when the form closes. Gating on createJob alone
// is wrong — createJob stays true after the form closes, so the FAB would
// stay hidden after saving.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensDataState: {
  items: unknown[];
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
} = { items: [], isLoading: false, isError: false, error: null };
const refetch = vi.fn();
const create = vi.fn(() => Promise.resolve({}));
const update = vi.fn(() => Promise.resolve({}));
const remove = vi.fn(() => Promise.resolve({}));
const runMutateAsync = vi.fn(() => Promise.resolve({ ok: true, result: {} }));
const persist = vi.fn();

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: lensDataState.items,
    isLoading: lensDataState.isLoading,
    isError: lensDataState.isError,
    error: lensDataState.error,
    refetch,
    create,
    update,
    remove,
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: runMutateAsync, isPending: false }),
}));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => ({}) }));
vi.mock('@/lib/lens-state-persistence', () => ({
  useLensStatePersistence: () => ({ restore: () => ({ opened: true, tool: 'jobs' }), persist }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
// The motion component for each tag must be STABLE across renders: a Proxy
// that returns a fresh component on every access makes React treat
// motion.main as a new component type each render, unmounting and
// remounting the whole workspace subtree (including the DeskPanel, whose
// createOnMount effect then re-fires) on every parent state update — an
// infinite remount loop that does not exist with real framer-motion, where
// motion.main is one stable component.
vi.mock('framer-motion', () => {
  const cache = new Map<string | symbol, (props: Record<string, unknown>) => React.ReactElement>();
  return {
    motion: new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (!cache.has(prop)) {
            cache.set(prop, (props: Record<string, unknown>) =>
              React.createElement('div', props, props.children as React.ReactNode),
            );
          }
          return cache.get(prop);
        },
      },
    ),
  };
});

import { ElectricalWorkspace } from '@/components/electrical/ElectricalWorkspace';

const fab = () => screen.queryByRole('button', { name: '+ New job' });

beforeEach(() => {
  lensDataState.items = [];
  lensDataState.isLoading = false;
  lensDataState.isError = false;
  lensDataState.error = null;
});

describe('the + New job FAB vs the editor', () => {
  it('is present when the form is closed', () => {
    render(<ElectricalWorkspace />);
    expect(fab()).toBeInTheDocument();
  });

  it('hides while the New Job form is open, so it cannot cover Save', async () => {
    render(<ElectricalWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: '+ New job' }));
    // The form opens (Modal) and the FAB leaves the tree.
    expect(await screen.findByText('New Job')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    await waitFor(() => expect(fab()).not.toBeInTheDocument());
  });

  it('returns when the form closes', async () => {
    render(<ElectricalWorkspace />);
    fireEvent.click(screen.getByRole('button', { name: '+ New job' }));
    expect(await screen.findByText('New Job')).toBeInTheDocument();
    await waitFor(() => expect(fab()).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(fab()).toBeInTheDocument());
    expect(screen.queryByText('New Job')).not.toBeInTheDocument();
  });
});
