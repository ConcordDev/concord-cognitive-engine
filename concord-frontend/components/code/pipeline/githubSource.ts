/**
 * GitHub as a request source for the Fix pipeline.
 *
 * Reads go through the existing GitHub connector macros (server/domains/github.js:
 * repos, repo-tree, issues) with the member's own stored token. Nothing here
 * writes to GitHub. A missing token or connector comes back as its reason, never
 * as an empty list that looks like "no repos".
 */

import { sendViaApi, type Send } from './pipelineApi';

export interface GithubRepo { fullName: string; private: boolean; description: string; openIssues: number }
export interface GithubIssue { number: number; title: string; body: string; url: string }
export interface GithubTree { ref: string; sha: string | null; truncated: boolean; paths: string[] }
export type Got<T> = { ok: true; value: T } | { ok: false; error: string };

/** What each refusal means, in words a person can act on. */
export const GITHUB_ERROR: Record<string, string> = {
  no_token: 'GitHub is not connected to your account.',
  reauth_required: 'GitHub needs you to sign in again: the saved connection can no longer be renewed.',
  auth_expired: 'Your GitHub connection expired, and GitHub still refused it after a refresh.',
  no_refresh_token: 'Your GitHub connection expired and cannot be renewed without signing in again.',
  connector_not_configured: 'GitHub is not set up on this server.',
  github_disabled: 'GitHub is turned off on this server.',
  no_user: 'You are not signed in.',
  no_default_branch: 'That repo has no default branch.',
  service_unavailable: 'GitHub is having trouble right now (it answered with a server error).',
  request_failed: 'The request to GitHub did not complete (network error or timeout).',
  provider_error: 'GitHub refused the request (the repo may be gone, or this connection cannot read it).',
  blocked_url: 'The server refused to call that address.',
  unreachable: 'The server could not be reached.',
};
export const githubErrorText = (e: string) => GITHUB_ERROR[e] ?? `GitHub answered: ${e}.`;

/**
 * The one thing a person can do next about a refusal:
 *   connect / reconnect: start GitHub's sign-in (github.connect); retry: ask again;
 *   operator: nothing in the app fixes it, the server's operator has to; signin: sign in.
 */
export type GithubNextStep = 'connect' | 'reconnect' | 'retry' | 'operator' | 'signin' | null;
export function githubNextStep(e: string): GithubNextStep {
  if (e === 'no_token') return 'connect';
  if (e === 'reauth_required' || e === 'auth_expired' || e === 'no_refresh_token') return 'reconnect';
  if (e === 'service_unavailable' || e === 'request_failed' || e === 'unreachable') return 'retry';
  if (e === 'connector_not_configured' || e === 'github_disabled' || e === 'blocked_url') return 'operator';
  if (e === 'no_user') return 'signin';
  return null;
}

/** Start GitHub's sign-in (the same github.connect action the Code lens start screen uses). */
export async function startGithubConnect(redirect: string, send: Send = sendViaApi): Promise<Got<{ authorizeUrl: string }>> {
  const r = await run('connect', { redirect }, send);
  if (!r.ok) return r;
  const url = typeof r.value.authorizeUrl === 'string' ? r.value.authorizeUrl : '';
  return url ? { ok: true, value: { authorizeUrl: url } } : { ok: false, error: 'no_authorize_url' };
}

async function run(action: string, input: Record<string, unknown>, send: Send): Promise<Got<Record<string, unknown>>> {
  const r = await send('POST', '/api/lens/run', { domain: 'github', action, input });
  if (r.status === 0) return { ok: false, error: 'unreachable' };
  let node: unknown = r.body;
  // /api/lens/run may wrap the macro's { ok, result } once more.
  for (let i = 0; i < 2 && node && typeof node === 'object' && 'result' in node && (node as { result: unknown }).result && typeof (node as { result: unknown }).result === 'object' && 'ok' in ((node as { result: object }).result); i++) {
    node = (node as { result: unknown }).result;
  }
  const n = (node ?? {}) as { ok?: unknown; result?: unknown; reason?: unknown; error?: unknown };
  if (r.status !== 200 || n.ok !== true || !n.result || typeof n.result !== 'object') {
    const e = typeof n.reason === 'string' ? n.reason : typeof n.error === 'string' ? n.error : `http_${r.status}`;
    return { ok: false, error: e };
  }
  return { ok: true, value: n.result as Record<string, unknown> };
}

export async function listRepos(send: Send = sendViaApi): Promise<Got<GithubRepo[]>> {
  const r = await run('repos', { perPage: 100 }, send);
  if (!r.ok) return r;
  const repos = (Array.isArray(r.value.repos) ? r.value.repos : []) as Record<string, unknown>[];
  return {
    ok: true,
    value: repos.filter((x) => typeof x.fullName === 'string').map((x) => ({
      fullName: x.fullName as string, private: x.private === true,
      description: typeof x.description === 'string' ? x.description : '', openIssues: typeof x.openIssues === 'number' ? x.openIssues : 0,
    })),
  };
}

/** The repo's file paths at its default branch, with the git tree sha they were read from. */
export async function repoTree(repo: string, send: Send = sendViaApi): Promise<Got<GithubTree>> {
  const r = await run('repo-tree', { repo }, send);
  if (!r.ok) return r;
  const tree = (Array.isArray(r.value.tree) ? r.value.tree : []) as { path?: unknown; type?: unknown }[];
  return {
    ok: true,
    value: {
      ref: typeof r.value.ref === 'string' ? r.value.ref : '',
      sha: typeof r.value.sha === 'string' ? r.value.sha : null,
      truncated: r.value.truncated === true,
      paths: tree.filter((t) => t.type === 'blob' && typeof t.path === 'string').map((t) => t.path as string),
    },
  };
}

export async function openIssues(repo: string, send: Send = sendViaApi): Promise<Got<GithubIssue[]>> {
  const r = await run('issues', { repo, state: 'open', perPage: 50 }, send);
  if (!r.ok) return r;
  const issues = (Array.isArray(r.value.issues) ? r.value.issues : []) as Record<string, unknown>[];
  return {
    ok: true,
    value: issues.filter((i) => typeof i.number === 'number' && typeof i.title === 'string').map((i) => ({
      number: i.number as number, title: i.title as string, body: typeof i.body === 'string' ? i.body : '', url: typeof i.url === 'string' ? i.url : '',
    })),
  };
}

/** The request text for an issue: its title, number and body, trimmed to the request limit. */
export function requestFromIssue(repo: string, issue: GithubIssue): string {
  return `${issue.title} (${repo}#${issue.number})\n\n${issue.body}`.trim().slice(0, 4000);
}

/** The ref a GitHub request is planned against: the repo, the branch, and the tree sha its paths came from. */
export function githubRepoRef(repo: string, tree: GithubTree): string {
  return `${repo}@${tree.ref}${tree.sha ? ` tree:${tree.sha}` : ''}`;
}
