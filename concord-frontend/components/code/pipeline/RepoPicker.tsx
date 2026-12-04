'use client';

/**
 * Where a request is planned: the open Concord project, or one of the member's
 * GitHub repos (read through their own connector token). Picking an open issue
 * fills the request with it. Every list is GitHub's answer; a missing token or
 * connector is said plainly, never shown as "no repos".
 */

import { useState } from 'react';
import type { Send } from './pipelineApi';
import { listRepos, repoTree, openIssues, githubErrorText, requestFromIssue, type GithubRepo, type GithubIssue, type GithubTree } from './githubSource';

export type RepoSource =
  | { kind: 'concord' }
  | { kind: 'github'; repo: string; tree: GithubTree };

export function RepoPicker({ hasProject, source, onSource, onIssue, send }: {
  hasProject: boolean;
  source: RepoSource | null;
  onSource: (s: RepoSource | null) => void;
  /** Called with the request text when an issue is picked. */
  onIssue: (request: string) => void;
  send?: Send;
}) {
  const [mode, setMode] = useState<'concord' | 'github'>(hasProject ? 'concord' : 'github');
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [issues, setIssues] = useState<GithubIssue[] | null>(null);
  const [repo, setRepo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickMode = (m: 'concord' | 'github') => {
    setMode(m); setError(null);
    onSource(m === 'concord' && hasProject ? { kind: 'concord' } : null);
  };
  const loadRepos = async () => {
    setBusy(true); setError(null);
    const r = await listRepos(send);
    setBusy(false);
    if (r.ok) setRepos(r.value); else setError(githubErrorText(r.error));
  };
  const pickRepo = async (name: string) => {
    setRepo(name); setIssues(null); setError(null); onSource(null);
    if (!name) return;
    setBusy(true);
    const [t, i] = await Promise.all([repoTree(name, send), openIssues(name, send)]);
    setBusy(false);
    if (!t.ok) { setError(githubErrorText(t.error)); return; }
    if (!t.value.paths.length) { setError('That repo has no files at its default branch.'); return; }
    onSource({ kind: 'github', repo: name, tree: t.value });
    if (i.ok) setIssues(i.value); else setError(`Issues could not be read: ${githubErrorText(i.error)}`);
  };

  return (
    <div className="flex flex-col gap-1 p-2 text-[12px]" data-testid="pf-repo-picker">
      <div role="radiogroup" aria-label="Plan against" className="flex items-center gap-3">
        <span className="pf-label">Plan against</span>
        <label className="inline-flex items-center gap-1">
          <input type="radio" name="pf-source" checked={mode === 'concord'} disabled={!hasProject} onChange={() => pickMode('concord')} /> This project
        </label>
        <label className="inline-flex items-center gap-1">
          <input type="radio" name="pf-source" checked={mode === 'github'} onChange={() => pickMode('github')} /> A GitHub repo
        </label>
      </div>
      {mode === 'github' && (
        <div className="flex flex-col gap-1" data-testid="pf-github">
          {repos === null ? (
            <button type="button" className="pf-btn self-start" disabled={busy} onClick={() => void loadRepos()}>{busy ? 'Loading…' : 'Load my GitHub repos'}</button>
          ) : repos.length === 0 ? (
            <p className="pf-faint">Your GitHub account has no repos this connection can read.</p>
          ) : (
            <select aria-label="GitHub repo" value={repo} disabled={busy} onChange={(e) => void pickRepo(e.target.value)}>
              <option value="">Pick a repo</option>
              {repos.map((r) => <option key={r.fullName} value={r.fullName}>{r.fullName}{r.private ? ' (private)' : ''}</option>)}
            </select>
          )}
          {busy && repos !== null && <p className="pf-faint" role="status">Reading the repo…</p>}
          {source?.kind === 'github' && (
            <p className="pf-faint" data-testid="pf-github-tree">
              {source.tree.paths.length} files at {source.tree.ref}{source.tree.truncated ? ' (GitHub cut the list short; files past the cut are not planned against)' : ''}.
            </p>
          )}
          {source?.kind === 'github' && issues && issues.length > 0 && (
            <select aria-label="Open issue" defaultValue="" onChange={(e) => {
              const i = issues.find((x) => String(x.number) === e.target.value);
              if (i) onIssue(requestFromIssue(source.repo, i));
            }}>
              <option value="">Start from an open issue (optional)</option>
              {issues.map((i) => <option key={i.number} value={i.number}>#{i.number} {i.title}</option>)}
            </select>
          )}
          {source?.kind === 'github' && issues?.length === 0 && <p className="pf-faint">No open issues.</p>}
          {source?.kind === 'github' && (
            <p className="pf-faint">Starting the tickets imports this repo into a new Concord project with your GitHub account, so lanes, pins, apply and push can work on it.</p>
          )}
        </div>
      )}
      {error && <p role="alert" data-testid="pf-github-error">{error}</p>}
    </div>
  );
}
