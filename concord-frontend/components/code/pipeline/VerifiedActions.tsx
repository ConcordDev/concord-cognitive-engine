'use client';

/**
 * What a person can do with a VERIFIED ticket: commit its verified files to the
 * project, or propose a GitHub branch with them and push only on approval.
 * Every result shown here is the server's answer; a refusal says why.
 */

import { useState } from 'react';
import type { Applied, Proposed, Pushed, Shipped } from './shipApi';
import { shipErrorText } from './shipApi';
import { GithubErrorNote } from './GithubErrorNote';
import { githubNextStep } from './githubSource';

export interface ShipHandlers {
  onApply: (ticketId: string) => Promise<Shipped<Applied>>;
  /** Present only when the project was pulled from GitHub. */
  onPropose?: (ticketId: string, opts?: { openPullRequest?: boolean }) => Promise<Shipped<Proposed>>;
  onApprove?: (ticketId: string, proposalId: string) => Promise<Shipped<Pushed>>;
}

export function VerifiedActions({ ticketId, onApply, onPropose, onApprove }: { ticketId: string } & ShipHandlers) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposed | null>(null);
  const [pushed, setPushed] = useState<Pushed | null>(null);
  const [openPr, setOpenPr] = useState(false);
  // A GitHub sign-in problem is shown with its one next step (Connect / Reconnect).
  const [githubError, setGithubError] = useState<string | null>(null);

  const fail = (r: { error: string; paths?: string[] }) => {
    const step = githubNextStep(r.error);
    if (step === 'connect' || step === 'reconnect') { setGithubError(r.error); return; }
    setMsg(`${shipErrorText(r.error)}${r.paths?.length ? ` (${r.paths.join(', ')})` : ''}`);
  };
  const run = async <T,>(f: () => Promise<Shipped<T>>, ok: (v: T) => void) => {
    setBusy(true); setMsg(null); setGithubError(null);
    const r = await f();
    setBusy(false);
    if (r.ok) ok(r.value); else fail(r);
  };

  return (
    <div className="flex flex-col gap-1 pl-2 pt-1 text-[11px]" data-testid={`pf-ship-${ticketId}`}>
      <div className="flex flex-wrap gap-1">
        <button type="button" className="pf-btn" disabled={busy} onClick={() => void run(() => onApply(ticketId), (v) => setMsg(`Committed ${v.paths.join(', ')} to the project.`))}>
          Commit the verified fix to the project
        </button>
        {onPropose && !proposal && !pushed && (
          <button type="button" className="pf-btn" disabled={busy} onClick={() => void run(() => onPropose(ticketId, { openPullRequest: openPr }), setProposal)}>
            Propose a push to GitHub
          </button>
        )}
      </div>
      {onPropose && !proposal && !pushed && (
        <label className="inline-flex items-center gap-1 pf-faint">
          <input type="checkbox" checked={openPr} onChange={(e) => setOpenPr(e.target.checked)} data-testid={`pf-open-pr-${ticketId}`} />
          Also open a pull request after the push
        </label>
      )}
      {proposal && !pushed && (
        <div className="rounded border pf-rule p-1" data-testid={`pf-proposal-${ticketId}`}>
          <p>New branch <code>{proposal.branch}</code> on <code>{proposal.repo}</code>, from <code>{proposal.base}</code>.</p>
          <p className="pf-faint">Files: {proposal.paths.join(', ')}</p>
          <p className="pf-faint">Approving writes this new branch on GitHub with your account{proposal.pullRequest ? `, then opens a pull request into ${proposal.pullRequest.into} once every file has landed` : ''}. Nothing has been sent yet.</p>
          {onApprove && (
            <div className="flex gap-1 pt-1">
              <button type="button" className="pf-btn" disabled={busy} onClick={() => void run(() => onApprove(ticketId, proposal.proposalId), (v) => { setPushed(v); setMsg(null); })}>Approve and push</button>
              <button type="button" className="pf-btn" disabled={busy} onClick={() => setProposal(null)}>Cancel</button>
            </div>
          )}
        </div>
      )}
      {pushed && (
        <div data-testid={`pf-pushed-${ticketId}`}>
          <p>Pushed to <code>{pushed.branch}</code>:</p>
          <ul>{pushed.committed.map((c) => <li key={c.path}>{c.url ? <a href={c.url} target="_blank" rel="noreferrer">{c.path}</a> : c.path}</li>)}</ul>
          {pushed.pullRequest && (pushed.pullRequest.ok
            ? <p data-testid={`pf-pr-${ticketId}`}>Pull request <a href={pushed.pullRequest.url} target="_blank" rel="noreferrer">#{pushed.pullRequest.number}</a> opened.</p>
            : <p data-testid={`pf-pr-${ticketId}`}>The branch was pushed, but GitHub did not open the pull request: {pushed.pullRequest.error}</p>)}
        </div>
      )}
      {busy && <p className="pf-faint" role="status">Working…</p>}
      {msg && <p role="status" data-testid={`pf-ship-msg-${ticketId}`}>{msg}</p>}
      {githubError && <GithubErrorNote error={githubError} prefix="Nothing was pushed." testId={`pf-ship-github-${ticketId}`} />}
    </div>
  );
}
