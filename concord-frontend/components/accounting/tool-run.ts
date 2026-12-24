/**
 * The server call every tool under More tools makes. The tools were written one
 * at a time and most ignore a refusal, so refusals and changes are announced
 * here, and the page around them shows the reason and refreshes its figures.
 */
import { lensRun as send } from '@/lib/api/client';

export interface ToolNews { action: string; error?: string }
let hear: ((n: ToolNews) => void) | null = null;
export function listenToTools(fn: (n: ToolNews) => void) {
  hear = fn;
  return () => { if (hear === fn) hear = null; };
}

const ONLY_READS = /-(list|summary|compute|detail|forecast|suggest|preview|vs-actual|low-stock)$|^(aging-|summary-|financial-ratios|tax-liability|ask$|segment-pl|audit-trail|receipt-ocr$|fx-revaluation|payroll-tax-efile|payroll-ach-batch|efile-|budgetVariance)/;

export const lensRun: typeof send = async (spec, action, input, runId) => {
  const name = typeof spec === 'string' ? action || '' : spec.action || spec.name || '';
  const reads = ONLY_READS.test(name);
  try {
    const r = await send(spec, action, input, runId);
    if (!r.data?.ok) hear?.({ action: name, error: r.data?.message || r.data?.error || 'That did not work. Try again.' });
    else if (!reads) hear?.({ action: name });
    return r;
  } catch (e) {
    hear?.({ action: name, error: e instanceof Error ? e.message : 'That did not work. Try again.' });
    throw e;
  }
};
