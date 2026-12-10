/**
 * Shipping a VERIFIED ticket (server/routes/concord-code.js):
 *  - apply: commit the verified file and its pin to the open Concord project;
 *  - push: propose a new GitHub branch with those files, then push it only when
 *    the member approves. Proposing sends nothing to GitHub.
 * The server refuses when the files changed since the pin held; every refusal
 * comes back as its reason, never as a success.
 */

import { sendViaApi, type Send } from './pipelineApi';

export type Shipped<T> = { ok: true; value: T } | { ok: false; error: string; paths?: string[] };
export interface Applied { commitId: string | null; paths: string[] }
/** A pull request the push will open into the base branch, when one was asked for. */
export interface PlannedPr { title: string; into: string }
/** GitHub's answer to opening the pull request: its number and link, or its refusal. */
export type OpenedPr = { ok: true; number: number; url: string } | { ok: false; error: string };
export interface Proposed { proposalId: string; repo: string; base: string; branch: string; paths: string[]; pullRequest?: PlannedPr | null }
export interface Pushed { branch: string; committed: { path: string; url: string | null }[]; conflicts: string[]; failed: string[]; pullRequest?: OpenedPr | null }

function plannedPr(v: unknown): PlannedPr | null {
  const o = v as Record<string, unknown> | null | undefined;
  return o && typeof o.title === 'string' && typeof o.into === 'string' ? { title: o.title, into: o.into } : null;
}
function openedPr(v: unknown): OpenedPr | null {
  const o = v as Record<string, unknown> | null | undefined;
  if (!o || typeof o !== 'object') return null;
  if (o.ok === true && typeof o.number === 'number' && typeof o.url === 'string') return { ok: true, number: o.number, url: o.url };
  return { ok: false, error: typeof o.error === 'string' ? o.error : 'pr_create_failed' };
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
function refusal(r: { status: number; body: Record<string, unknown> | null }): { ok: false; error: string; paths?: string[] } {
  if (r.status === 0) return { ok: false, error: 'unreachable' };
  const b = r.body ?? {};
  const paths = strs(b.paths);
  return { ok: false, error: typeof b.error === 'string' ? b.error : `http_${r.status}`, ...(paths.length ? { paths } : {}) };
}
const url = (id: string, what: string) => `/api/concord-code/tickets/${encodeURIComponent(id)}/${what}`;

export async function applyTicket(a: { ticketId: string; projectId: string }, send: Send = sendViaApi): Promise<Shipped<Applied>> {
  const r = await send('POST', url(a.ticketId, 'apply'), { projectId: a.projectId });
  const ap = r.body?.applied as Record<string, unknown> | undefined;
  if (r.status !== 200 || r.body?.ok !== true || !ap) return refusal(r);
  return { ok: true, value: { commitId: typeof ap.commit_id === 'string' ? ap.commit_id : null, paths: strs(ap.paths) } };
}

export async function proposePush(a: { ticketId: string; projectId: string; branchName?: string; openPullRequest?: boolean }, send: Send = sendViaApi): Promise<Shipped<Proposed>> {
  const r = await send('POST', url(a.ticketId, 'push-proposal'), { projectId: a.projectId, ...(a.branchName ? { branchName: a.branchName } : {}), ...(a.openPullRequest ? { openPullRequest: true } : {}) });
  const p = r.body?.proposed as Record<string, unknown> | undefined;
  if (r.status !== 200 || r.body?.ok !== true || !p || typeof p.proposal_id !== 'string') return refusal(r);
  return { ok: true, value: { proposalId: p.proposal_id, repo: String(p.repo ?? ''), base: String(p.base ?? ''), branch: String(p.branch ?? ''), paths: strs(p.paths), pullRequest: plannedPr(p.pull_request) } };
}

export async function approvePush(a: { ticketId: string; proposalId: string }, send: Send = sendViaApi): Promise<Shipped<Pushed>> {
  const r = await send('POST', url(a.ticketId, 'push-approve'), { proposalId: a.proposalId });
  const p = r.body?.push as Record<string, unknown> | undefined;
  if (r.status !== 200 || r.body?.ok !== true || !p) {
    const f = refusal(r);
    // A push GitHub refused carries its own reason and the conflicting files.
    if (p) return { ok: false, error: typeof p.error === 'string' ? p.error : strs(p.conflicts).length ? 'conflict' : f.error, paths: [...strs(p.conflicts), ...strs(p.failed)] };
    return f;
  }
  const committed = (Array.isArray(p.committed) ? p.committed : []) as Record<string, unknown>[];
  return { ok: true, value: { branch: String(p.branch ?? ''), committed: committed.filter((c) => typeof c.path === 'string').map((c) => ({ path: c.path as string, url: typeof c.url === 'string' ? c.url : null })), conflicts: strs(p.conflicts), failed: strs(p.failed), pullRequest: openedPr(p.pull_request) } };
}

/** Whether the open project was pulled from GitHub (code.github-remote-status). */
export async function projectRemote(projectId: string, send: Send = sendViaApi): Promise<{ repo: string } | null> {
  const r = await send('POST', '/api/lens/run', { domain: 'code', action: 'github-remote-status', input: { projectId } });
  let node: unknown = r.body;
  for (let i = 0; i < 2 && node && typeof node === 'object' && 'result' in node; i++) {
    const inner = (node as { result: unknown }).result;
    if (inner && typeof inner === 'object' && 'hasRemote' in inner) { node = inner; break; }
    node = inner;
  }
  const n = (node ?? {}) as { hasRemote?: unknown; remote?: { owner?: unknown; repo?: unknown } | null };
  if (r.status !== 200 || n.hasRemote !== true || !n.remote) return null;
  const { owner, repo } = n.remote;
  return typeof owner === 'string' && typeof repo === 'string' ? { repo: `${owner}/${repo}` } : null;
}

export const SHIP_ERROR: Record<string, string> = {
  changed_since_verified: 'These files changed after the pin held. Run the pin on the fix again first.',
  other_changes_pending: 'Other files have uncommitted changes. Commit or revert them first, so only the verified fix goes in.',
  nothing_to_commit: 'The verified fix is already committed.',
  nothing_to_push: 'GitHub already has these files as verified.',
  no_github_remote: 'This project was not pulled from GitHub.',
  branch_is_base: 'Pick a new branch, not the base branch.',
  invalid_branch_name: 'That branch name is not valid.',
  not_verified: 'This ticket is not verified.',
  suite_not_passed: "The project's tests have not passed on this ticket's batch yet. Run them from the batch bar first.",
  verified_before_shas_were_kept: 'This ticket was verified before Concord kept file hashes. Run the pin on the fix again.',
  conflict: 'GitHub changed these files since your pull. Nothing was pushed.',
  no_token: 'Connect GitHub first.',
  unreachable: 'The server could not be reached.',
};
export const shipErrorText = (e: string) => SHIP_ERROR[e] ?? `Refused: ${e}.`;
