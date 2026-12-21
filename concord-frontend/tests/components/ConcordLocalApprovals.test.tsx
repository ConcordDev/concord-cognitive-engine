import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import ApprovalsSection from '@/components/concord-local/ApprovalsSection';
import InstitutionPolicyBanner from '@/components/concord-local/InstitutionPolicyBanner';
import { normalizePolicy } from '@/components/concord-local/model';

type Route = { ok?: boolean; status?: number; body: unknown };

function mockFetch(routes: Record<string, Route>) {
  const calls: Array<[string, string, string | undefined]> = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push([method, url, init.body as string | undefined]);
    const route = routes[`${method} ${url}`] ?? routes[method];
    if (!route) throw new Error(`unmocked ${method} ${url}`);
    return {
      ok: route.ok ?? true,
      status: route.status ?? 200,
      json: async () => route.body,
    } as Response;
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

const approvalsBody = {
  approvals: [
    {
      id: 'appr_1',
      deviceName: 'studio-mac',
      workspaceName: 'concord-repo',
      kind: 'code_execute',
      summary: 'Run npm test in concord-repo',
      detail: { command: ['npm', 'test'], cwd: '', timeoutMs: 30_000 },
      status: 'pending',
      expiresAt: Date.now() + 90_000,
    },
    {
      id: 'appr_2',
      deviceName: 'studio-mac',
      workspaceName: 'notes',
      kind: 'file_write',
      summary: 'Write todo.md in notes',
      detail: { path: 'todo.md', created: false, diff: '--- a\n+++ b\n-old\n+new' },
      status: 'pending',
      expiresAt: Date.now() + 110_000,
    },
  ],
};

describe('ApprovalsSection (phone/web approvals)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('queue shows device, workspace, action, exact args, diff, expiry countdown', async () => {
    const { fetchFn } = mockFetch({ 'GET /api/local/approvals': { body: approvalsBody } });
    render(<ApprovalsSection fetchFn={fetchFn} pollMs={60_000} />);
    expect(await screen.findByText('Approvals waiting on you (2)')).toBeTruthy();
    expect(screen.getByText('Run a command')).toBeTruthy();
    expect(screen.getByText('Write a file')).toBeTruthy();
    expect(screen.getAllByText(/studio-mac · workspace/).length).toBe(2);
    expect(screen.getByText('npm test')).toBeTruthy();
    expect(screen.getByText('Write todo.md (+1 −1 lines)')).toBeTruthy();
    expect(screen.getByText('+new')).toBeTruthy();
    expect(screen.getAllByText(/expires in 1:/).length).toBe(2);
    // 44px tap targets on both decisions.
    for (const btn of screen.getAllByRole('button', { name: /Approve…|Deny…/ })) {
      expect(btn.className).toContain('min-h-[44px]');
    }
  });

  it('approve needs the confirm step, then posts the decision and clears the card', async () => {
    const { fetchFn, calls } = mockFetch({
      'GET /api/local/approvals': { body: approvalsBody },
      'POST /api/local/approvals/appr_1/decide': { body: { approval: { id: 'appr_1' } } },
    });
    render(<ApprovalsSection fetchFn={fetchFn} pollMs={60_000} />);
    await screen.findByText('Run npm test in concord-repo');
    fireEvent.click(screen.getAllByRole('button', { name: /Approve…/ })[0]);
    expect(screen.getByText(/Approve exactly this on studio-mac/)).toBeTruthy();
    expect(calls.filter(([m]) => m === 'POST')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, approve' }));
    expect(await screen.findByText(/Approved: Run npm test/)).toBeTruthy();
    expect(calls).toContainEqual([
      'POST',
      '/api/local/approvals/appr_1/decide',
      JSON.stringify({ decision: 'approved', via: 'web' }),
    ]);
    await waitFor(() =>
      expect(screen.queryByText('Run npm test in concord-repo')).toBeNull(),
    );
  });

  it('deny with confirm posts rejected; Back sends nothing', async () => {
    const { fetchFn, calls } = mockFetch({
      'GET /api/local/approvals': { body: approvalsBody },
      'POST /api/local/approvals/appr_2/decide': { body: {} },
    });
    render(<ApprovalsSection fetchFn={fetchFn} pollMs={60_000} />);
    await screen.findByText('Write todo.md in notes');
    fireEvent.click(screen.getAllByRole('button', { name: /Deny…/ })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(calls.filter(([m]) => m === 'POST')).toHaveLength(0);
    fireEvent.click(screen.getAllByRole('button', { name: /Deny…/ })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, deny' }));
    expect(await screen.findByText(/Denied: Write todo\.md/)).toBeTruthy();
    expect(calls).toContainEqual([
      'POST',
      '/api/local/approvals/appr_2/decide',
      JSON.stringify({ decision: 'rejected', via: 'web' }),
    ]);
  });

  it('expired request cannot be decided from here', async () => {
    const body = {
      approvals: [{ ...approvalsBody.approvals[0], expiresAt: Date.now() - 1000 }],
    };
    const { fetchFn } = mockFetch({ 'GET /api/local/approvals': { body } });
    render(<ApprovalsSection fetchFn={fetchFn} pollMs={60_000} />);
    expect(await screen.findByText(/Expired — the device will not run this/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Approve…/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Deny…/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('empty queue is honest; 404 seam says not available yet, decide on device', async () => {
    const empty = mockFetch({ 'GET /api/local/approvals': { body: { approvals: [] } } });
    const { unmount } = render(<ApprovalsSection fetchFn={empty.fetchFn} pollMs={60_000} />);
    expect(await screen.findByText(/Nothing waiting/)).toBeTruthy();
    unmount();

    const notLanded = mockFetch({
      'GET /api/local/approvals': { ok: false, status: 404, body: {} },
    });
    render(<ApprovalsSection fetchFn={notLanded.fetchFn} pollMs={60_000} />);
    expect(
      await screen.findByText(/not available on this Concord server yet/),
    ).toBeTruthy();
    expect(screen.getByText(/concord-local approvals/)).toBeTruthy();
    expect(screen.queryByText(/Nothing waiting/)).toBeNull();
  });

  it('load failure shows the error and a retry', async () => {
    const { fetchFn } = mockFetch({
      'GET /api/local/approvals': { ok: false, status: 500, body: { error: 'Queue exploded.' } },
    });
    render(<ApprovalsSection fetchFn={fetchFn} pollMs={60_000} />);
    expect(await screen.findByText('Queue exploded.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('InstitutionPolicyBanner (schools policy display)', () => {
  it('renders caps naming the institution', () => {
    const policy = normalizePolicy({
      policy: {
        maxGrantMode: 'read+propose',
        execAllowed: false,
        pairingAllowed: true,
      },
    });
    render(<InstitutionPolicyBanner policy={policy} />);
    expect(screen.getByText('Limits set by your institution')).toBeTruthy();
    expect(screen.getByText(/capped at “Read and suggest changes”/)).toBeTruthy();
    expect(screen.getByText(/Running commands.*turned off by your institution/)).toBeTruthy();
  });

  it('renders nothing for personal instance or uncapped policy', () => {
    const { container, rerender } = render(<InstitutionPolicyBanner policy={null} />);
    expect(container.firstChild).toBeNull();
    const open = normalizePolicy({
      policy: { maxGrantMode: 'read+write', execAllowed: true, pairingAllowed: true, workspaceRoots: { mode: 'any', roots: [] } },
    });
    rerender(<InstitutionPolicyBanner policy={open} />);
    expect(container.firstChild).toBeNull();
  });
});
