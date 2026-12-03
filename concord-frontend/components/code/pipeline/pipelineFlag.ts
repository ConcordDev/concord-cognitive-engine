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

/** Served by the Concord Code routes once they are wired; until then it answers 404. */
export const PIPELINE_STATUS_URL = '/api/concord-code/status';

export type PipelineConnection =
  | { state: 'checking' }
  | { state: 'connected'; detail: { pipeline: boolean; runner: boolean; reason?: string } }
  | { state: 'not-connected'; reason: string };

/** Ask the server whether the pipeline is live. Any failure reads as "not connected", never as connected. */
export async function checkPipeline(fetchImpl: typeof fetch = fetch): Promise<PipelineConnection> {
  try {
    const r = await fetchImpl(PIPELINE_STATUS_URL, { credentials: 'same-origin' });
    if (r.status === 404) return { state: 'not-connected', reason: 'The fix pipeline server routes are not on this deployment yet.' };
    if (!r.ok) return { state: 'not-connected', reason: `The fix pipeline server answered ${r.status}.` };
    const body = (await r.json()) as { ok?: boolean; pipeline?: unknown; runner?: unknown; reason?: unknown };
    if (body?.ok !== true || body.pipeline !== true) {
      return { state: 'not-connected', reason: typeof body?.reason === 'string' ? body.reason : 'The fix pipeline is turned off on the server.' };
    }
    return { state: 'connected', detail: { pipeline: true, runner: body.runner === true, reason: typeof body.reason === 'string' ? body.reason : undefined } };
  } catch {
    return { state: 'not-connected', reason: 'Could not reach the fix pipeline server.' };
  }
}
