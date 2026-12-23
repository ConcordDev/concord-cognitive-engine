import { lensRun } from '@/lib/api/client';
import { showToast } from '@/components/common/Toasts';

/**
 * Run a lens action that changes something. Returns true when it went
 * through; otherwise shows the server's reason and returns false, so the
 * caller keeps what was typed.
 */
export async function lensAct(domain: string, action: string, params: Record<string, unknown>): Promise<boolean> {
  let reason: string;
  try {
    const { data } = await lensRun(domain, action, params);
    if (data?.ok) return true;
    reason = data?.message || data?.error || 'The server gave no reason.';
  } catch (e) {
    reason = e instanceof Error && e.message ? e.message : 'The server did not answer.';
  }
  showToast('error', `That didn't go through. ${reason}`);
  return false;
}
