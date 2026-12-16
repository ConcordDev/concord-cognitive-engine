/**
 * Proof's push dialog: a pull request is opt-in, said before approval, and the
 * result shown is GitHub's answer (number and link, or its refusal). lensRun is
 * a fake answering like code.proof-push / code.push-proposal-approve.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { Ledger, Proposal } from '@/components/code/proof/proofApi';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { ReviewView } from '@/components/code/proof/ReviewView';

const LEDGER = {
  projectId: 'p1', projectName: 'Demo', base: { kind: 'remote', label: 'acme/demo @ main', ref: 'main' },
  codeFingerprint: 'f'.repeat(64),
  changes: [{ path: 'src/sum.ts', status: 'modified', additions: 1, deletions: 1, hash: 'h1', code: true, test: false, reviewed: true }],
  checks: { types: { status: 'proved' }, lint: { status: 'proved' }, tests: { status: 'proved' }, run: { status: 'proved' }, review: { status: 'proved' } },
  order: ['types', 'lint', 'tests', 'run', 'review'], open: [], green: true,
  remote: { owner: 'acme', repo: 'demo', defaultBranch: 'main', url: null }, canPush: true, pushBlockers: [], pushes: [],
} as unknown as Ledger;

const proposal = (over: Partial<Proposal> = {}): Proposal => ({
  id: 'push_1', repo: 'acme/demo', baseRef: 'main', branchName: 'proof/sum', status: 'pending', fileCount: 1,
  edits: [{ filename: 'src/sum.ts', reason: null }], createdAt: '', approvedAt: null, rejectedAt: null, pushResult: null, pullRequest: null, ...over,
});
const pushed = (pr: NonNullable<Proposal['pushResult']>['pullRequest']) => proposal({
  status: 'pushed', pushResult: { ok: true, committed: [{ filename: 'src/sum.ts', htmlUrl: null }], conflicts: [], failed: [], skipped: [], ...(pr ? { pullRequest: pr } : {}) },
});

function answer(approve: Proposal) {
  lensRun.mockImplementation(async (_d: string, action: string, input: Record<string, unknown>) => {
    if (action === 'proof-diff') return { data: { ok: false, error: 'not_changed' } };
    if (action === 'proof-push') return { data: { ok: true, result: { proposal: proposal({ pullRequest: input.openPullRequest ? { title: 'Update', into: 'main' } : null }) } } };
    if (action === 'proof-get') return { data: { ok: true, result: { proof: LEDGER } } };
    if (action === 'push-proposal-approve') return { data: { ok: true, result: { proposal: approve } } };
    return { data: { ok: false, error: 'unexpected' } };
  });
}
const pushCall = () => lensRun.mock.calls.find((c) => c[1] === 'proof-push')![2] as Record<string, unknown>;
const open = () => render(<ReviewView ledger={LEDGER} onLedger={() => {}} onBack={() => {}} startPush narrow={false} />);

beforeEach(() => lensRun.mockReset());
afterEach(cleanup);

describe('Proof push dialog: pull request', () => {
  it('off by default: no PR is asked for and none is shown', async () => {
    answer(pushed(undefined));
    open();
    expect((screen.getByTestId('pf-push-open-pr') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByTestId('pf-push-propose'));
    await screen.findByTestId('pf-push-proposal');
    expect(pushCall().openPullRequest).toBe(false);
    expect(screen.queryByTestId('pf-push-pr-plan')).toBeNull();
    fireEvent.click(screen.getByTestId('pf-push-approve'));
    expect((await screen.findByTestId('pf-push-status')).textContent).toBe('pushed');
    expect(screen.queryByTestId('pf-push-pr')).toBeNull();
  });

  it('opted in: says so before approval, then links the PR GitHub opened', async () => {
    answer(pushed({ ok: true, number: 12, url: 'https://github.com/acme/demo/pull/12' }));
    open();
    fireEvent.click(screen.getByTestId('pf-push-open-pr'));
    expect(screen.getByText(/then opens a pull request into it once every file has landed/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('pf-push-propose'));
    expect((await screen.findByTestId('pf-push-pr-plan')).textContent).toBe('Approving also opens a pull request into main: Update');
    expect(pushCall().openPullRequest).toBe(true);
    fireEvent.click(screen.getByTestId('pf-push-approve'));
    const pr = await screen.findByTestId('pf-push-pr');
    expect(pr.textContent).toBe('Pull request #12 opened');
    expect(pr.querySelector('a')!.getAttribute('href')).toBe('https://github.com/acme/demo/pull/12');
  });

  it('GitHub refusing the PR is said, with the push kept', async () => {
    answer(pushed({ ok: false, error: 'github_422' }));
    open();
    fireEvent.click(screen.getByTestId('pf-push-open-pr'));
    fireEvent.click(screen.getByTestId('pf-push-propose'));
    await screen.findByTestId('pf-push-proposal');
    fireEvent.click(screen.getByTestId('pf-push-approve'));
    expect((await screen.findByTestId('pf-push-pr')).textContent).toBe('The branch was pushed, but GitHub did not open the pull request: github_422');
    expect(screen.getByTestId('pf-push-pr').querySelector('a')).toBeNull();
  });
});
