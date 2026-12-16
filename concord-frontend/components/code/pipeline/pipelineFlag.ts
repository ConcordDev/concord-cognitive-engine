/**
 * The Fix pipeline pane is behind NEXT_PUBLIC_CONCORD_CODE_PIPELINE (off by default),
 * the frontend mirror of the server's CONCORD_CODE_PIPELINE flag.
 */
let override: boolean | null = null;
export function pipelineEnabled(): boolean {
  if (override !== null) return override;
  return process.env.NEXT_PUBLIC_CONCORD_CODE_PIPELINE === '1';
}
/** Test hook only. */
export function setPipelineEnabledForTests(on: boolean | null): void {
  override = on;
}

/**
 * Served by the Concord Code routes (server/routes/concord-code.js). A deployment
 * without those routes answers 404; that, or no answer at all, is the only case
 * the pane calls "Not connected". When the routes answer but the pipeline is off
 * or unusable, the pane says so with the server's reason instead.
 */
export const PIPELINE_STATUS_URL = '/api/concord-code/status';

export type PipelineConnection =
  | { state: 'checking' }
  | { state: 'connected'; detail: { pipeline: boolean; runner: boolean; reason?: string } }
  | { state: 'unavailable'; label: 'Turned off.' | 'Not available.'; reason: string }
  | { state: 'not-connected'; reason: string };

/** Ask the server whether the pipeline is live. Any failure reads as not connected or unavailable, never as connected. */
export async function checkPipeline(fetchImpl: typeof fetch = fetch): Promise<PipelineConnection> {
  let r: Response;
  try {
    r = await fetchImpl(PIPELINE_STATUS_URL, { credentials: 'same-origin' });
  } catch {
    return { state: 'not-connected', reason: 'Could not reach the fix pipeline server.' };
  }
  if (r.status === 404) return { state: 'not-connected', reason: 'The fix pipeline server routes are not on this deployment yet.' };
  if (r.status === 401) return { state: 'unavailable', label: 'Not available.', reason: 'Sign in to use the fix pipeline.' };
  if (!r.ok) return { state: 'unavailable', label: 'Not available.', reason: `The fix pipeline server answered ${r.status}.` };
  let body: { ok?: boolean; pipeline?: unknown; runner?: unknown; reason?: unknown } | null = null;
  try { body = await r.json(); } catch { body = null; }
  if (body?.ok === true && body.pipeline === false) {
    return { state: 'unavailable', label: 'Turned off.', reason: typeof body.reason === 'string' ? body.reason : 'The fix pipeline is turned off on the server.' };
  }
  if (body?.ok !== true || body.pipeline !== true) {
    return { state: 'unavailable', label: 'Not available.', reason: 'The fix pipeline server sent an answer this page does not understand.' };
  }
  return { state: 'connected', detail: { pipeline: true, runner: body.runner === true, reason: typeof body.reason === 'string' ? body.reason : undefined } };
}
