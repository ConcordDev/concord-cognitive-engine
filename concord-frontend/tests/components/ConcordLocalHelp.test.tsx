import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import ConcordLocalPanel from '@/components/concord-local/ConcordLocalPanel';
import HelpSection from '@/components/concord-local/HelpSection';
import type { ConcordLocalCore } from '@/components/concord-local/core-seam';
import type { WorkspaceGrant } from '@/components/concord-local/model';

function fakeCore(): ConcordLocalCore {
  return {
    requestFolderGrant: vi.fn(async () => ({ id: 'g1', name: 'my-project' })),
    applyApprovedWrite: vi.fn(async () => undefined),
    revokeGrant: vi.fn(async () => undefined),
  };
}

function setBrowser() {
  (window as unknown as Record<string, unknown>).showDirectoryPicker = vi.fn(async () => ({
    name: 'my-project',
  }));
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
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

describe('ConcordLocal help + diagnostics + accessibility', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          devices: [
            {
              id: 'dev1',
              name: 'studio-mac',
              platform: 'darwin',
              version: '0.2.0',
              lastSeen: Date.now(),
              paused: false,
              revoked: false,
              online: true,
              grants: [{ id: 'dg1', name: 'repo', mode: 'read+write', exec: true }],
              rootChecks: [
                {
                  workspaceId: 'dg1',
                  rootChanged: false,
                  rootPath: '/Users/someone/repo',
                  pathVerified: true,
                },
              ],
            },
          ],
        }),
      })),
    );
  });

  it('help section: native disclosure topics + diagnostics button', () => {
    const onDownload = vi.fn();
    const { container } = render(<HelpSection onDownloadDiagnostics={onDownload} />);
    expect(screen.getByRole('heading', { name: /Help & troubleshooting/ })).toBeTruthy();
    const summaries = container.querySelectorAll('details > summary');
    expect(summaries.length).toBeGreaterThanOrEqual(8);
    expect(screen.getByText(/What are the tiers/)).toBeTruthy();
    expect(screen.getAllByText(/no telemetry/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Download diagnostics/ }));
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('panel: help is in-app, controls are named, focus ring + light-theme mapping present', async () => {
    setBrowser();
    const { container } = render(<ConcordLocalPanel core={fakeCore()} initialGrants={[grant]} />);
    expect(await screen.findByRole('heading', { name: /Help & troubleshooting/ })).toBeTruthy();
    // Repeated/ambiguous controls carry the workspace name.
    expect(screen.getByRole('button', { name: 'Revoke folder my-project' })).toBeTruthy();
    expect(screen.getByLabelText('Mode for my-project')).toBeTruthy();
    // Visible keyboard focus on primary actions.
    const choose = screen.getByRole('button', { name: /Choose a folder/ });
    expect(choose.className).toContain('focus-visible:ring-2');
    // Light-theme contrast remap lives at the panel root.
    const root = container.querySelector('.concord-local-panel');
    expect(root?.className).toContain('[.light_&_.text-slate-100]:text-slate-900');
    expect(root?.className).toContain('[.light_&_.text-slate-400]:text-slate-600');
    // No slate-500 small text left on this surface (3.6:1 on elevated).
    expect(container.innerHTML).not.toContain('text-slate-500');
  });

  it('diagnostics download: redacted JSON, generated locally', async () => {
    setBrowser();
    const blobs: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return 'blob:diagnostics';
    });
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    try {
      render(<ConcordLocalPanel core={fakeCore()} initialGrants={[grant]} />);
      fireEvent.click(await screen.findByRole('button', { name: /Download diagnostics/ }));
      await waitFor(() => expect(blobs).toHaveLength(1));
      const text = await blobs[0].text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      expect(parsed.schema).toBe('concord-local-diagnostics/1');
      expect(text).toContain('my-project');
      expect(text).toContain('studio-mac');
      expect(text).toContain('0.2.0');
      // Root paths / ids from the device payload never reach the export.
      expect(text).not.toContain('/Users/someone');
      expect(text).not.toContain('dev1');
      expect(await screen.findByText(/Diagnostics downloaded/)).toBeTruthy();
      const status = screen.getByText(/Diagnostics downloaded/);
      expect(status.getAttribute('aria-live')).toBe('polite');
    } finally {
      click.mockRestore();
    }
  });
});
