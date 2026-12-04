import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { proposePush, approvePush, type Proposed, type Pushed, type Shipped } from '@/components/code/pipeline/shipApi';
import { VerifiedActions } from '@/components/code/pipeline/VerifiedActions';
import type { Send } from '@/components/code/pipeline/pipelineApi';

/**
 * A verified ticket's push can open a pull request: opt-in, said before
 * approval, and the result is GitHub's answer. `send` answers like
 * server/routes/concord-code.js push-proposal / push-approve.
 */
afterEach(cleanup);

const PROPOSED = { proposal_id: 'P9', repo: 'acme/shop', base: 'main', branch: 'concord-code/t1', paths: ['src/total.js'], receipt_id: 'd' };

describe('shipApi pull request', () => {
  it('asks for a PR only when told to, and reads the planned and opened PR', async () => {
    const calls: unknown[] = [];
    const send: Send = async (_m, url, body) => {
      calls.push(body);
      if (url.endsWith('push-proposal')) return { status: 200, body: { ok: true, proposed: { ...PROPOSED, pull_request: (body as { openPullRequest?: boolean }).openPullRequest ? { title: 'T (T1)', into: 'main' } : null } } };
      return { status: 200, body: { ok: true, push: { ok: true, branch: 'concord-code/t1', committed: [], conflicts: [], failed: [], pull_request: { ok: true, number: 41, url: 'https://github.com/acme/shop/pull/41' } } } };
    };
    const off = await proposePush({ ticketId: 'T1', projectId: 'P1' }, send);
    expect(calls[0]).toEqual({ projectId: 'P1' });
    expect(off.ok && off.value.pullRequest).toBeNull();
    const on = await proposePush({ ticketId: 'T1', projectId: 'P1', openPullRequest: true }, send);
    expect(calls[1]).toEqual({ projectId: 'P1', openPullRequest: true });
    expect(on.ok && on.value.pullRequest).toEqual({ title: 'T (T1)', into: 'main' });
    const pushed = await approvePush({ ticketId: 'T1', proposalId: 'P9' }, send);
    expect(pushed.ok && pushed.value.pullRequest).toEqual({ ok: true, number: 41, url: 'https://github.com/acme/shop/pull/41' });
  });
});

function actions(pr: Pushed['pullRequest']) {
  const onPropose = vi.fn(async (_t: string, opts?: { openPullRequest?: boolean }): Promise<Shipped<Proposed>> => ({
    ok: true, value: { proposalId: 'P9', repo: 'acme/shop', base: 'main', branch: 'concord-code/t1', paths: ['src/total.js'], pullRequest: opts?.openPullRequest ? { title: 'T (T1)', into: 'main' } : null },
  }));
  const onApprove = vi.fn(async (): Promise<Shipped<Pushed>> => ({ ok: true, value: { branch: 'concord-code/t1', committed: [{ path: 'src/total.js', url: null }], conflicts: [], failed: [], pullRequest: pr } }));
  render(<VerifiedActions ticketId="T1" onApply={vi.fn()} onPropose={onPropose} onApprove={onApprove} />);
  return { onPropose, onApprove };
}

describe('VerifiedActions pull request', () => {
  it('off by default; no PR line after the push', async () => {
    const { onPropose } = actions(null);
    expect((screen.getByTestId('pf-open-pr-T1') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByText('Propose a push to GitHub'));
    await screen.findByTestId('pf-proposal-T1');
    expect(onPropose).toHaveBeenCalledWith('T1', { openPullRequest: false });
    expect(screen.getByTestId('pf-proposal-T1').textContent).not.toContain('pull request');
    fireEvent.click(screen.getByText('Approve and push'));
    await screen.findByTestId('pf-pushed-T1');
    expect(screen.queryByTestId('pf-pr-T1')).toBeNull();
  });
  it('opted in: says it before approval, then links the PR GitHub opened', async () => {
    const { onPropose } = actions({ ok: true, number: 41, url: 'https://github.com/acme/shop/pull/41' });
    fireEvent.click(screen.getByTestId('pf-open-pr-T1'));
    fireEvent.click(screen.getByText('Propose a push to GitHub'));
    expect((await screen.findByTestId('pf-proposal-T1')).textContent).toContain('then opens a pull request into main once every file has landed');
    expect(onPropose).toHaveBeenCalledWith('T1', { openPullRequest: true });
    fireEvent.click(screen.getByText('Approve and push'));
    const pr = await screen.findByTestId('pf-pr-T1');
    expect(pr.textContent).toBe('Pull request #41 opened.');
    expect(pr.querySelector('a')!.getAttribute('href')).toBe('https://github.com/acme/shop/pull/41');
  });
  it('GitHub refusing the PR is said, with the push kept', async () => {
    actions({ ok: false, error: 'github_422' });
    fireEvent.click(screen.getByTestId('pf-open-pr-T1'));
    fireEvent.click(screen.getByText('Propose a push to GitHub'));
    await screen.findByTestId('pf-proposal-T1');
    fireEvent.click(screen.getByText('Approve and push'));
    expect((await screen.findByTestId('pf-pr-T1')).textContent).toBe('The branch was pushed, but GitHub did not open the pull request: github_422');
    expect(screen.getByTestId('pf-pushed-T1').textContent).toContain('src/total.js');
  });
});
