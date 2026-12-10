/**
 * FIX-sync-005 — Escape closes the selective-sync menu and the inline
 * conflict form (Review 5 FAILING, round-2 draw q1852, 2026-12-07;
 * lens-review sync.md:101). Premise 2026-12-08 21:03-21:06 EST, Tester,
 * live main e1c1337cdb: REPRODUCES — Escape left the five-tile
 * selective-sync menu open and the "Report a sync conflict" form open on
 * both methods; neither control has a Close button, each closes only by
 * its own toggle. Pins:
 *   1. Open the selective-sync menu, press Escape -> the menu closes.
 *   2. Open the conflict form, press Escape -> the form closes.
 *   3. Guard: Escape with nothing open leaves the lens usable — the
 *      menu toggle still opens afterwards.
 *
 * Harness mirrors tests/sync-dashboard-export-pack.test.tsx: lensRun is
 * mocked at the boundary only; the device + five-scope catalog match the
 * live "PR2SYNC4 probe device" premise shape.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, fireEvent, act } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { SyncDashboard } from '@/components/sync/SyncDashboard';

const DEVICE = {
  id: 'dev_pr2sync4',
  label: 'PR2SYNC4 probe device',
  autoSync: false,
  online: false,
  lastSeenAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
  lastSyncAt: null,
  lastSyncStatus: 'never',
  scopes: ['public', 'artifacts'],
  quotaBytes: 500 * 1024 ** 3,
  usedBytes: 0,
  quotaPct: 0,
  dtusSynced: 0,
  revoked: false,
};

const SCOPES = [
  { id: 'personal', label: 'Personal DTUs', note: 'Your private DTUs' },
  { id: 'public', label: 'Published DTUs', note: 'DTUs you published' },
  { id: 'artifacts', label: 'Artifact bytes', note: 'Attached files' },
  { id: 'shared', label: 'Shared with me', note: 'DTUs shared to you' },
  { id: 'drafts', label: 'Drafts', note: 'Unpublished drafts' },
];

function baseImpl() {
  return (_domain: string, action: string, _input?: unknown) => {
    if (action === 'list_devices') return Promise.resolve({ data: { ok: true, result: { devices: [DEVICE], count: 1 }, error: null } });
    if (action === 'sync_status') return Promise.resolve({ data: { ok: true, result: { deviceCount: 1, onlineCount: 0, lastSyncAt: null, dtusSynced: 0, usedBytes: 0, quotaBytes: DEVICE.quotaBytes, quotaPct: 0, openConflicts: 0, state: 'offline' }, error: null } });
    if (action === 'list_conflicts') return Promise.resolve({ data: { ok: true, result: { conflicts: [], open: 0, resolved: 0 }, error: null } });
    if (action === 'sync_history') return Promise.resolve({ data: { ok: true, result: { entries: [], timeline: [], total: 0 }, error: null } });
    if (action === 'available_scopes') return Promise.resolve({ data: { ok: true, result: { scopes: SCOPES }, error: null } });
    return Promise.resolve({ data: { ok: true, result: {}, error: null } });
  };
}

async function renderDashboard() {
  let view: ReturnType<typeof render>;
  await act(async () => { view = render(React.createElement(SyncDashboard)); });
  await waitFor(() => expect(view!.getByText(/Selective sync:/)).toBeInTheDocument());
  return view!;
}

beforeEach(() => {
  lensRunMock.mockReset();
  vi.restoreAllMocks();
});

describe('FIX-sync-005 — Escape closes the sync menu and conflict form', () => {
  it('Escape closes the selective-sync menu', async () => {
    lensRunMock.mockImplementation(baseImpl());
    const view = await renderDashboard();

    fireEvent.click(view.getByText(/Selective sync: public, artifacts/));
    await waitFor(() => expect(view.getByText('Personal DTUs')).toBeInTheDocument());
    expect(view.getByText('Published DTUs')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(view.queryByText('Personal DTUs')).not.toBeInTheDocument());
    expect(view.queryByText('Published DTUs')).not.toBeInTheDocument();
  });

  it('Escape closes the inline conflict form', async () => {
    lensRunMock.mockImplementation(baseImpl());
    const view = await renderDashboard();

    fireEvent.click(view.getByText(/Report a sync conflict/));
    await waitFor(() => expect(view.getByPlaceholderText('DTU id')).toBeInTheDocument());
    expect(view.getByText('Register conflict')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(view.queryByPlaceholderText('DTU id')).not.toBeInTheDocument());
    expect(view.queryByText('Register conflict')).not.toBeInTheDocument();
  });

  it('Escape with nothing open leaves the lens usable', async () => {
    lensRunMock.mockImplementation(baseImpl());
    const view = await renderDashboard();

    fireEvent.keyDown(document, { key: 'Escape' });

    // The menu toggle still opens afterwards — Escape did not break it.
    fireEvent.click(view.getByText(/Selective sync: public, artifacts/));
    await waitFor(() => expect(view.getByText('Personal DTUs')).toBeInTheDocument());
  });
});
