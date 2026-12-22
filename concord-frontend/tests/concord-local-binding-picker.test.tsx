import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import WorkspaceBindingPicker from '@/components/concord-local/WorkspaceBindingPicker';
import { CodeLocalSection, summarizeLocalResult } from '@/components/concord-local/LensLocalSections';

function fetchReturning(body: unknown) {
  return vi.fn(async () => ({ ok: true, status: 200, json: async () => body })) as unknown as typeof fetch;
}

const NEEDS = [
  { lensId: 'code', label: 'Code', maxMode: 'read+write', execAllowed: true, description: 'Work in your real repo.' },
  { lensId: 'creative-writing', label: 'Creative Writing', maxMode: 'read+propose', execAllowed: false, description: '' },
];

describe('WorkspaceBindingPicker', () => {
  it('shows grouped grants, capped modes, exec only on paired device, and binds', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      if (init?.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ ok: true, binding: { lensId: 'code', tier: 'tier2', grantId: 'g1', grantName: 'repo', deviceId: 'd1', deviceName: 'MacBook', mode: 'read+propose', exec: false } }) };
      }
      const bound = calls.some(([, i]) => i?.method === 'POST');
      return {
        ok: true, status: 200,
        json: async () => ({
          ok: true, needs: NEEDS,
          bindings: bound ? [{ lensId: 'code', tier: 'tier2', grantId: 'g1', grantName: 'repo', deviceId: 'd1', deviceName: 'MacBook', mode: 'read+propose', exec: false, liveLabel: 'online' }] : [],
          available: [
            { tier: 'tier1', grantId: 'b1', grantName: 'browser-repo', mode: 'read+write', exec: true },
            { tier: 'tier2', grantId: 'g1', grantName: 'repo', deviceId: 'd1', deviceName: 'MacBook', mode: 'read+write', exec: true },
            { tier: 'tier0.5', grantId: 'c1', grantName: 'copies', mode: 'read+propose', exec: false },
          ],
        }),
      };
    }) as unknown as typeof fetch;

    render(<WorkspaceBindingPicker lensId="code" fetchFn={fetchFn} />);
    const choose = await screen.findByLabelText('Workspace to bind');
    // Copies are labelled as copies, never as live files.
    expect(screen.getByText(/Imported copies \(not live files\)/)).toBeTruthy();
    // First grant preselected is the browser grant: no exec toggle there.
    expect(screen.queryByLabelText(/Allow approved commands/)).toBeNull();
    // Switch to the paired device: exec toggle appears.
    fireEvent.change(choose, { target: { value: 'tier2:d1:g1' } });
    expect(await screen.findByLabelText(/Allow approved commands/)).toBeTruthy();
    // Bind: visible label is contained in the accessible name.
    fireEvent.click(screen.getByRole('button', { name: 'Bind workspace repo @ MacBook to Code' }));
    await waitFor(() => expect(screen.getByText(/Bound workspace/)).toBeTruthy());
    expect(screen.getByText(/repo @ MacBook · Paired device/)).toBeTruthy();
    const post = calls.find(([, i]) => i?.method === 'POST');
    expect(JSON.parse(post![1]!.body as string)).toEqual({
      lensId: 'code', tier: 'tier2', grantId: 'g1', deviceId: 'd1',
      mode: 'read+propose', exec: false,
    });
  });

  it('no grants → Settings link, no fake picker; stale binding labelled', async () => {
    render(<WorkspaceBindingPicker lensId="code" fetchFn={fetchReturning({
      ok: true, needs: NEEDS, bindings: [], available: [],
    })} />);
    const link = await screen.findByRole('link', { name: 'Settings → Local files' });
    expect(link.getAttribute('href')).toBe('/settings/local');
    expect(screen.queryByLabelText('Workspace to bind')).toBeNull();
  });

  it('stale binding says so and offers unbind', async () => {
    render(<WorkspaceBindingPicker lensId="code" fetchFn={fetchReturning({
      ok: true, needs: NEEDS, available: [],
      bindings: [{ lensId: 'code', tier: 'tier1', grantId: 'b1', grantName: 'old-repo', mode: 'read', exec: false, stale: true }],
    })} />);
    expect(await screen.findByText(/stale — grant no longer reachable/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unbind workspace old-repo from Code' })).toBeTruthy();
  });

  it('writing need caps mode options below read+write and hides exec', async () => {
    render(<WorkspaceBindingPicker lensId="creative-writing" fetchFn={fetchReturning({
      ok: true, needs: NEEDS, bindings: [],
      available: [{ tier: 'tier2', grantId: 'g1', grantName: 'novel', deviceId: 'd1', deviceName: 'MacBook', mode: 'read+write', exec: true }],
    })} />);
    const mode = await screen.findByLabelText('Mode for this binding');
    const options = Array.from(mode.querySelectorAll('option')).map((o) => o.value);
    expect(options).toEqual(['read', 'read+propose']);
    expect(screen.queryByLabelText(/Allow approved commands/)).toBeNull();
  });
});

describe('LensLocalSections honesty', () => {
  it('propose/export summaries never claim applied', () => {
    expect(summarizeLocalResult({ proposalId: 'p1' }, 'propose')).toMatch(/nothing has been written/);
    expect(summarizeLocalResult({}, 'export')).toMatch(/nothing has been written/);
    expect(summarizeLocalResult({ files: ['a.ts', { path: 'b.ts' }] }, 'info')).toContain('b.ts');
  });

  it('code panel gates actions until a workspace is bound', async () => {
    render(<CodeLocalSection fetchFn={fetchReturning({
      ok: true, needs: NEEDS, bindings: [], available: [],
    })} runFn={vi.fn(async () => ({ data: { ok: true, result: {}, error: null } }))} />);
    expect(await screen.findByText(/Bind a workspace above/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Git status' })).toBeNull();
  });
});

describe('a lens with no folder connected', () => {
  it('makes no file-change calls, and reports a failed load quietly', async () => {
    const runFn = vi.fn(async () => ({ data: { ok: true, result: {}, error: null } }));
    const offline = vi.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    render(<CodeLocalSection fetchFn={offline} runFn={runFn} />);
    expect(await screen.findByText(/Could not reach Concord/)).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(runFn).not.toHaveBeenCalled();
  });
});
