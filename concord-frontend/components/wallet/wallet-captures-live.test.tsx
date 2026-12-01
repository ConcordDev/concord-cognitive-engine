/**
 * FIX-wallet-009 (staleness leg): the Tools-view captures panel fetched
 * once on mount through the REST helper, outside the shared query cache,
 * so a capture saved from the Quick Capture dialog never appeared until
 * a full reload. The panel now reads through useLensData — the query
 * the dialog's save invalidates — so a capture filed elsewhere appears
 * in the mounted panel when the query data updates, no reload needed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const remove = vi.fn(async () => {});
const update = vi.fn(async () => {});
let items: unknown[] = [];

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items, isLoading: false, isError: false, remove, update }),
}));

// The pristine panel reads through the REST helper instead; keep it
// empty so the control run exercises the old mount-only fetch fairly.
vi.mock('@/lib/api/client', () => ({
  apiHelpers: {
    lens: {
      list: vi.fn(async () => ({ data: { artifacts: [] } })),
      delete: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
  },
}));

import { WalletCapturesPanel } from './WalletCapturesPanel';

const capture = {
  id: 'cap1',
  title: 'HW nine note',
  data: { content: 'plain text here', capturedAt: '2026-11-30T02:05:56.000Z' },
  meta: { tags: [], status: 'active', visibility: 'private' },
  createdAt: '2026-11-30T02:05:56.000Z',
  updatedAt: '2026-11-30T02:05:56.000Z',
  version: 1,
};

beforeEach(() => {
  items = [];
  remove.mockClear();
  update.mockClear();
});

describe('WalletCapturesPanel — live captures (FIX-wallet-009)', () => {
  it('a capture filed elsewhere appears in the mounted panel when the shared query updates', async () => {
    const { rerender } = render(<WalletCapturesPanel />);
    expect(await screen.findByText(/No captures yet/)).toBeInTheDocument();

    items = [capture];
    rerender(<WalletCapturesPanel />);
    expect(await screen.findByText('HW nine note')).toBeInTheDocument();
    expect(screen.getByText('plain text here')).toBeInTheDocument();
    expect(screen.getByLabelText('Edit capture HW nine note')).toBeInTheDocument();
  });

  it('delete goes through the shared mutation after the two-step confirm', async () => {
    items = [capture];
    render(<WalletCapturesPanel />);
    expect(await screen.findByText('HW nine note')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Delete capture HW nine note'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete?' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('cap1'));
  });
});
