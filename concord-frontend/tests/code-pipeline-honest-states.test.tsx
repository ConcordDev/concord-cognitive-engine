import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { foldBoard, type TicketEvent } from '@/components/code/pipeline/board';
import { TicketBoard, needsPersonReason } from '@/components/code/pipeline/TicketBoard';
import { RepoPicker } from '@/components/code/pipeline/RepoPicker';
import { GithubErrorNote } from '@/components/code/pipeline/GithubErrorNote';
import { VerifiedActions } from '@/components/code/pipeline/VerifiedActions';
import { githubNextStep, githubErrorText } from '@/components/code/pipeline/githubSource';
import type { Send } from '@/components/code/pipeline/pipelineApi';

/**
 * Honest states. Wherever Concord Code shows NEEDS_HUMAN, no patch, or a GitHub
 * auth error, it says the real reason the server recorded and offers one next
 * step that does something real. Events are shaped like lib/concord-code/lanes.js
 * writes them; GitHub refusals are the reasons lib/connector-client.js returns.
 */
afterEach(cleanup);

const ev = (seq: number, kind: string, data: Record<string, unknown>): TicketEvent => ({ ticketId: 'T1', seq, kind, data });
// applyEscalation's shape: a failure, then an `update` that moves the ticket with the rule that fired.
const ESCALATED = [
  ev(1, 'opened', { title: 'Total ignores qty', status: 'OPEN' }),
  ev(2, 'failure', { run_id: 'r1', run_status: 'failed', run_reason: 'pin_still_fails' }),
  ev(3, 'update', { status: 'NEEDS_HUMAN', escalation: { from: 'STRONG', to: 'NEEDS_HUMAN', why: 'second_strong_failure' } }),
];

describe('NEEDS_HUMAN says why', () => {
  it('escalation: the rule that fired and the last failure, not a generic line', () => {
    const [t] = foldBoard(ESCALATED);
    expect(t.status).toBe('NEEDS_HUMAN');
    expect(t.handedOver).toEqual({ why: 'second_strong_failure', lastFailure: 'pin_still_fails' });
    render(<TicketBoard tickets={[t]} onReopen={async () => ({ ok: true as const })} />);
    const box = screen.getByTestId('pf-needs-person-T1').textContent ?? '';
    expect(box).toContain('The strongest lane failed on this twice. Last failure: pin_still_fails');
    expect(box).not.toContain('could not fix this at any tier');
    expect(screen.getByText('Send back to the lanes')).toBeTruthy();
  });
  it('a kick-back at the strongest tier, and an unknown rule, are both said', () => {
    const kick = foldBoard([ev(1, 'opened', { title: 'x', status: 'OPEN' }), ev(2, 'update', { status: 'NEEDS_HUMAN', escalation: { why: 'kickback_at_strong' } })]);
    expect(needsPersonReason(kick[0])).toBe('A fix from the strongest lane was handed back.');
    const odd = foldBoard([ev(1, 'opened', { title: 'x', status: 'OPEN' }), ev(2, 'update', { status: 'NEEDS_HUMAN', escalation: { why: 'new_rule' } })]);
    expect(needsPersonReason(odd[0])).toBe('The lanes stopped: new_rule.');
  });
  it('a reopen clears the reason; no handler means the next step is said instead of a dead button', () => {
    const [back] = foldBoard([...ESCALATED, ev(4, 'status', { status: 'OPEN', to: 'OPEN', reopened_by: 'member' })]);
    expect(back.handedOver).toBeNull();
    const [t] = foldBoard(ESCALATED);
    render(<TicketBoard tickets={[t]} />);
    expect(screen.queryByText('Send back to the lanes')).toBeNull();
    expect(screen.getByTestId('pf-needs-person-T1').textContent).toContain('Next: fix it in the editor, then run its pin.');
  });
});

describe('GitHub auth errors: the reason and one next step', () => {
  it('each refusal maps to one step', () => {
    expect(githubNextStep('no_token')).toBe('connect');
    expect(githubNextStep('reauth_required')).toBe('reconnect');
    expect(githubNextStep('auth_expired')).toBe('reconnect');
    expect(githubNextStep('service_unavailable')).toBe('retry');
    expect(githubNextStep('connector_not_configured')).toBe('operator');
    expect(githubErrorText('auth_expired')).toMatch(/expired/);
    expect(githubErrorText('reauth_required')).toMatch(/sign in again/);
  });

  it('Reconnect starts GitHub sign-in through github.connect and goes to its URL', async () => {
    const calls: unknown[] = [];
    const send: Send = async (_m, url, body) => {
      calls.push(body);
      if (url === '/api/lens/run' && (body as { action: string }).action === 'connect') {
        return { status: 200, body: { ok: true, result: { ok: true, result: { provider: 'github', authorizeUrl: '/api/oauth/github/authorize?token_key=github' } } } };
      }
      return { status: 404, body: null };
    };
    const go = vi.fn();
    render(<GithubErrorNote error="reauth_required" send={send} go={go} />);
    fireEvent.click(screen.getByText('Reconnect GitHub'));
    await vi.waitFor(() => expect(go).toHaveBeenCalledWith('/api/oauth/github/authorize?token_key=github'));
    expect(calls[0]).toMatchObject({ domain: 'github', action: 'connect' });
  });

  it('a server-side setup problem says who can fix it and shows no button', () => {
    render(<GithubErrorNote error="connector_not_configured" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTestId('pf-github-error').textContent).toContain('Ask whoever runs this Concord server');
  });

  it('the repo picker shows Connect GitHub for a missing token, and Try again re-asks for an outage', async () => {
    let answer: 'no_token' | 'service_unavailable' | 'ok' = 'no_token';
    const send: Send = async (_m, url, body) => {
      const a = (body as { action: string }).action;
      if (url === '/api/lens/run' && a === 'repos') {
        if (answer === 'ok') return { status: 200, body: { ok: true, result: { ok: true, result: { repos: [{ fullName: 'acme/shop', private: false }] } } } };
        return { status: 200, body: { ok: true, result: { ok: false, reason: answer } } };
      }
      return { status: 404, body: null };
    };
    const { unmount } = render(<RepoPicker hasProject={false} source={null} onSource={() => {}} onIssue={() => {}} send={send} />);
    fireEvent.click(screen.getByText('Load my GitHub repos'));
    expect((await screen.findByTestId('pf-github-error')).textContent).toContain('GitHub is not connected to your account.');
    expect(screen.getByText('Connect GitHub')).toBeTruthy();
    unmount();

    answer = 'service_unavailable';
    render(<RepoPicker hasProject={false} source={null} onSource={() => {}} onIssue={() => {}} send={send} />);
    fireEvent.click(screen.getByText('Load my GitHub repos'));
    await screen.findByTestId('pf-github-error');
    answer = 'ok';
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByLabelText('GitHub repo')).toBeTruthy();
    expect(screen.queryByTestId('pf-github-error')).toBeNull();
  });

  it('a push refused for an expired GitHub connection offers Reconnect, not a raw code', async () => {
    const onPropose = vi.fn(async () => ({ ok: false as const, error: 'auth_expired' }));
    render(<VerifiedActions ticketId="T1" onApply={async () => ({ ok: true as const, value: { paths: [], commitId: null } })} onPropose={onPropose} />);
    fireEvent.click(screen.getByText('Propose a push to GitHub'));
    const note = await screen.findByTestId('pf-ship-github-T1');
    expect(note.textContent).toContain('Nothing was pushed.');
    expect(note.textContent).toContain('expired');
    expect(screen.getByText('Reconnect GitHub')).toBeTruthy();
  });
});
