'use client';

/**
 * A GitHub refusal, said plainly, with the one thing a person can do next.
 * The action is real: Connect / Reconnect start GitHub's sign-in through the
 * github.connect action; Try again re-runs what failed. When nothing in the app
 * can fix it (the server's GitHub is not set up), it says who can, and shows no
 * button.
 */

import { useState } from 'react';
import { githubErrorText, githubNextStep, startGithubConnect } from './githubSource';
import { sendViaApi, type Send } from './pipelineApi';

export function GithubErrorNote({ error, prefix, onRetry, send = sendViaApi, testId = 'pf-github-error', go = (url: string) => { window.location.href = url; } }: {
  error: string;
  /** Words before the reason, e.g. "Issues could not be read:". */
  prefix?: string;
  onRetry?: () => void;
  send?: Send;
  testId?: string;
  /** Where the browser goes to sign in to GitHub (a seam for tests). */
  go?: (url: string) => void;
}) {
  const step = githubNextStep(error);
  const [busy, setBusy] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const connect = async () => {
    setBusy(true); setConnectError(null);
    const r = await startGithubConnect(typeof window !== 'undefined' ? window.location.pathname : '/', send);
    setBusy(false);
    if (r.ok) go(r.value.authorizeUrl); else setConnectError(githubErrorText(r.error));
  };
  return (
    <div role="alert" data-testid={testId} className="flex flex-col gap-0.5">
      <p>{prefix ? `${prefix} ` : ''}{githubErrorText(error)}</p>
      {(step === 'connect' || step === 'reconnect') && (
        <button type="button" className="pf-btn self-start" disabled={busy} onClick={() => void connect()}>
          {busy ? 'Opening GitHub…' : step === 'connect' ? 'Connect GitHub' : 'Reconnect GitHub'}
        </button>
      )}
      {step === 'retry' && onRetry && <button type="button" className="pf-btn self-start" onClick={onRetry}>Try again</button>}
      {step === 'operator' && <p className="pf-faint">Ask whoever runs this Concord server to set up GitHub; nothing here can change it.</p>}
      {step === 'signin' && <p className="pf-faint">Sign in, then come back to this page.</p>}
      {step === null && onRetry && <button type="button" className="pf-btn self-start" onClick={onRetry}>Try again</button>}
      {connectError && <p className="pf-faint">GitHub sign-in could not start: {connectError}</p>}
    </div>
  );
}
