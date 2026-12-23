import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import ConcordLocalPanel from '@/components/concord-local/ConcordLocalPanel';
import type { ConcordLocalCore } from '@/components/concord-local/core-seam';
import type { PendingDiff, WorkspaceGrant } from '@/components/concord-local/model';
import { tier1ProposalQueue } from '@/lib/local-fs';

function fakeCore(overrides: Partial<ConcordLocalCore> = {}): ConcordLocalCore {
  return {
    requestFolderGrant: vi.fn(async () => ({ id: 'g1', name: 'my-project' })),
    applyApprovedWrite: vi.fn(async () => undefined),
    revokeGrant: vi.fn(async () => undefined),
    ...overrides,
  };
}

function setBrowser(opts: { picker: boolean; coarse?: boolean; width?: number }) {
  if (opts.picker) {
    (window as unknown as Record<string, unknown>).showDirectoryPicker = vi.fn(async () => ({
      name: 'my-project',
    }));
  } else {
    delete (window as unknown as Record<string, unknown>).showDirectoryPicker;
  }
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(window, 'innerWidth', { value: opts.width ?? 1280, configurable: true });
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('coarse') ? !!opts.coarse : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  })) as unknown as typeof window.matchMedia;
}

const grant: WorkspaceGrant = {
  id: 'g1',
  name: 'my-project',
  mode: 'read+propose',
  grantedAt: Date.now(),
  source: 'folder-grant',
};

const diff: PendingDiff = {
  id: 'd1',
  workspaceId: 'g1',
  path: 'src/app.ts',
  before: 'const x = 1;',
  after: 'const x = 2;',
  summary: 'Bump x to 2.',
  createdAt: Date.now(),
};

describe('ConcordLocalPanel', () => {
  beforeEach(() => {
    tier1ProposalQueue.clearWorkspace('g1');
    window.localStorage.clear();
    vi.clearAllMocks();
    // DevicesSection loads on mount; no devices in these Tier 1 tests.
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200, json: async () => ({ devices: [] }),
    })));
  });

  it('supported browser: mode picker defaults to read+propose, grant + revoke log activity', async () => {
    setBrowser({ picker: true });
    const core = fakeCore();
    render(<ConcordLocalPanel core={core} />);

    const propose = await screen.findByLabelText(/Read and suggest changes/);
    expect((propose as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/cannot see any of your files/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Choose a folder/ }));
    await waitFor(() => expect(screen.getAllByText(/my-project/).length).toBeGreaterThan(0));
    expect(core.requestFolderGrant).toHaveBeenCalledWith('read+propose');
    expect(screen.getAllByText(/Granted folder/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Revoke folder my-project' }));
    await waitFor(() =>
      expect(screen.getByText(/cannot see any of your files/i)).toBeTruthy(),
    );
    expect(core.revokeGrant).toHaveBeenCalledWith('g1');
    expect(screen.getAllByText(/Revoked folder/).length).toBeGreaterThan(0);
  });

  it('unsupported browser: no grant button, upload fallback is primary', async () => {
    setBrowser({ picker: false });
    render(<ConcordLocalPanel core={fakeCore()} />);
    expect(await screen.findByText(/unavailable in this browser/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Choose a folder/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Choose files to upload/ })).toBeTruthy();
    expect(screen.getAllByText(/copies/i).length).toBeGreaterThan(0);
  });

  it('phone: honest labelling, no desktop grant promised', async () => {
    setBrowser({ picker: false, coarse: true, width: 390 });
    render(<ConcordLocalPanel core={fakeCore()} />);
    expect(await screen.findByText(/desktop-browser feature/i)).toBeTruthy();
    expect(screen.getByText(/paired device can be decided right here on this phone/i)).toBeTruthy();
  });

  it('read+propose diff: approve does not write and says so', async () => {
    setBrowser({ picker: true });
    const core = fakeCore();
    render(<ConcordLocalPanel core={core} initialGrants={[grant]} initialDiffs={[diff]} />);
    expect(await screen.findByText('src/app.ts')).toBeTruthy();
    expect(screen.getByText(/approving here does not write anything/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Approve \(apply it yourself\)/ }));
    await waitFor(() => expect(screen.queryByText('src/app.ts')).toBeNull());
    expect(core.applyApprovedWrite).not.toHaveBeenCalled();
    expect(screen.getByText(/not written/i)).toBeTruthy();
  });

  it('read+write diff: approve applies through the core seam; reject never writes', async () => {
    setBrowser({ picker: true });
    const core = fakeCore();
    const writeGrant = { ...grant, mode: 'read+write' as const };
    render(<ConcordLocalPanel core={core} initialGrants={[writeGrant]} initialDiffs={[diff]} />);
    fireEvent.click(await screen.findByRole('button', { name: /Approve and apply/ }));
    await waitFor(() => expect(screen.queryByText('src/app.ts')).toBeNull());
    expect(core.applyApprovedWrite).toHaveBeenCalledWith('g1', diff);
    expect(screen.getByText(/Approved and applied/)).toBeTruthy();
  });

  it('upload fallback lists copies and logs them', async () => {
    setBrowser({ picker: false });
    const { container } = render(<ConcordLocalPanel core={fakeCore()} />);
    await screen.findByRole('button', { name: /Choose files to upload/ });
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByText(/notes\.txt/)).toBeTruthy());
    expect(screen.getAllByText(/never touch your originals/i).length).toBeGreaterThan(0);
  });

  it('honest browser limits + import-copies surface in an unsupported browser', async () => {
    setBrowser({ picker: false });
    render(<ConcordLocalPanel core={fakeCore()} />);
    expect(await screen.findByText(/cannot run commands and cannot silently access/i)).toBeTruthy();
    expect(screen.getByText(/Imported folders .* are copies, not the live folder/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Import a folder/ })).toBeTruthy();
    expect(screen.getAllByText(/copies — not live/i).length).toBeGreaterThan(0);
  });

  it('remembered grant waits for Reconnect click, then goes live', async () => {
    setBrowser({ picker: true });
    const core = fakeCore({
      restorePersisted: vi.fn(async () => ({
        ready: [],
        needsReconnect: [{ id: 'g9', name: 'remembered-proj', mode: 'read+propose' as const }],
        staleRemoved: [{ name: 'gone-proj', reason: 'browser permission denied' }],
        imported: [],
      })),
      reconnectStored: vi.fn(async () => ({ id: 'g9', name: 'remembered-proj', mode: 'read+propose' as const })),
    });
    render(<ConcordLocalPanel core={core} />);
    expect(await screen.findByText(/Reconnect remembered folders/)).toBeTruthy();
    expect(screen.getByText(/nothing is readable until you reconnect/i)).toBeTruthy();
    expect(screen.getByText(/Forgot stored folder “gone-proj”/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect folder remembered-proj' }));
    await waitFor(() => expect(screen.queryByText(/Reconnect remembered folders/)).toBeNull());
    expect(core.reconnectStored).toHaveBeenCalledWith('g9');
    expect(screen.getAllByText(/remembered-proj/).length).toBeGreaterThan(0);
  });

  it('imported copy diff approves to the copy and offers changed-file export', async () => {
    setBrowser({ picker: false });
    const info = {
      id: 'imp1', name: 'proj', fileCount: 2, changedFiles: [] as string[],
      importedAt: Date.now(), persistence: 'opfs' as const, skippedTotal: 1, truncated: false,
    };
    const core = fakeCore({
      restorePersisted: vi.fn(async () => ({ ready: [], needsReconnect: [], staleRemoved: [], imported: [info] })),
      listImported: vi.fn(async () => [{ ...info, changedFiles: ['src/app.ts'] }]),
      exportChangedZip: vi.fn(async () => ({
        filename: 'proj-changed.zip', bytes: new Uint8Array([80, 75]), files: ['src/app.ts'],
      })),
    });
    const copyDiff = { ...diff, id: 'd-copy', workspaceId: 'imp1' };
    render(<ConcordLocalPanel core={core} initialDiffs={[copyDiff]} />);
    expect((await screen.findAllByText(/imported copy/i)).length).toBeGreaterThan(0);
    expect(screen.getByText(/saved in this browser/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Approve \(apply to copy\)/ }));
    await waitFor(() => expect(core.applyApprovedWrite).toHaveBeenCalledWith('imp1', copyDiff));
    expect(await screen.findByText(/Applied src\/app\.ts to the copy/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: /Download changed files \(\.zip\)/ })).toBeTruthy();
  });

  it('tool scope section states live-with-grant vs not-live honestly', async () => {
    setBrowser({ picker: true });
    render(<ConcordLocalPanel core={fakeCore()} />);
    expect(await screen.findByText('file_read')).toBeTruthy();
    expect(screen.getAllByText(/live with a grant/i).length).toBe(2);
    expect(screen.getByText(/not live in this tier/i)).toBeTruthy();
  });
  it('relay proposals feed the panel diff queue live', async () => {
    setBrowser({ picker: true });
    const core = fakeCore({ listGrants: () => [{ id: 'g1', name: 'my-project', mode: 'read+write' as const }] });
    render(<ConcordLocalPanel core={core} />);
    expect(await screen.findByText(/No pending changes/)).toBeTruthy();
    act(() => {
      tier1ProposalQueue.add({
        id: 'prop_1', workspaceId: 'g1', path: 'src/app.ts',
        before: 'const x = 1;', after: 'const x = 2;',
        summary: 'Bump x to 2 (from chat).', createdAt: Date.now(),
        proposalId: 'prop_1', diff: '-const x = 1;\n+const x = 2;',
        addedLines: 1, removedLines: 1,
      });
    });
    expect(await screen.findByText('src/app.ts')).toBeTruthy();
    expect(screen.getByText(/Bump x to 2/)).toBeTruthy();
    // Grant seeded from the live core, not claimed absent.
    expect(screen.getAllByText(/my-project/).length).toBeGreaterThan(0);
  });
});
