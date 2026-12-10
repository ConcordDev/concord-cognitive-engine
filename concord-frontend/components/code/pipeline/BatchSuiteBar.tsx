'use client';

/**
 * A lane batch's project tests, run on this device (CC-RV-02 batch suite).
 *
 * The server builds the suite from its copy of the project (the bytes apply and
 * push ship) and judges the counts. A pass makes the batch ready to apply or
 * push; a failure sends its tickets back to the lanes with the failing tests
 * named, so the next try is told what broke. Every line shown here is the
 * server's answer or this device's run; a refusal says why. A passing run is
 * client-attested ("ran on your device") and verifies no ticket.
 */

import { useState } from 'react';
import type { BoardTicket } from './board';
import type { BatchSuiteResult } from './deviceSuite';

export type RunSuite = (batchId: string) => Promise<BatchSuiteResult>;

export interface LaneBatch { batchId: string; tickets: BoardTicket[] }

/** Batches whose every ticket has a fix (FIXED_PENDING_VERIFY or VERIFIED) and at least one came from a lane. */
export function laneBatches(tickets: BoardTicket[]): LaneBatch[] {
  const by = new Map<string, BoardTicket[]>();
  for (const t of tickets) if (t.batchId) by.set(t.batchId, [...(by.get(t.batchId) ?? []), t]);
  return [...by.entries()]
    .filter(([, ts]) => ts.every((t) => t.status === 'FIXED_PENDING_VERIFY' || t.status === 'VERIFIED') && ts.some((t) => t.laneFix))
    .map(([batchId, ts]) => ({ batchId, tickets: ts }));
}

const REFUSED: Record<string, string> = {
  lane_fix_not_in_project: "Put the lane's fix in your project first. The tests run on what is in the project.",
  batch_not_held: 'This batch is not waiting for a test run: its tests already passed, or it went back to the lanes. Refresh the board.',
  no_test_files: 'This project has no test files, so its tests cannot run. A lane fix cannot ship until they pass.',
  project_too_large: 'The project is over the size the device suite takes (5 MB of source).',
  edit_file_missing: 'A file the fix touched is no longer in the project.',
  wrong_project: 'These tickets belong to a different project.',
  no_project: 'Open the project these tickets belong to.',
  runner_off: 'Device runs are turned off.',
  report_already_received: 'This run was already reported.',
  unreachable: 'The server could not be reached.',
  runner_failed: 'The tests could not run on this device.',
};
export const suiteRefusalText = (r: Extract<BatchSuiteResult, { ok: false }>) =>
  `${REFUSED[r.error] ?? `Refused: ${r.error}.`}${r.paths?.length ? ` (${r.paths.join(', ')})` : ''}`;

export function BatchSuiteBar({ batch, onRun }: { batch: LaneBatch; onRun: RunSuite }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BatchSuiteResult | null>(null);
  const run = async () => {
    setBusy(true); setResult(null);
    let r: BatchSuiteResult;
    try { r = await onRun(batch.batchId); } catch { r = { ok: false, stage: 'run', error: 'runner_failed' }; }
    setBusy(false); setResult(r);
  };
  const n = batch.tickets.length;
  return (
    <section className="border pf-rule p-2 text-[12px]" aria-label="Project tests for this batch" data-testid={`pf-suite-${batch.batchId}`}>
      <p>
        {n === 1 ? 'A lane fix' : `${n} lane fixes`} wait for the project&apos;s tests. They ship only after every test passes on your device.
      </p>
      <button type="button" className="pf-btn mt-1" disabled={busy} onClick={() => void run()} data-testid={`pf-suite-run-${batch.batchId}`}>
        {busy ? 'Running the tests on your device…' : "Run the project's tests"}
      </button>
      {result && <SuiteResult r={result} />}
    </section>
  );
}

function SuiteResult({ r }: { r: BatchSuiteResult }) {
  if (!r.ok) return <p role="status" className="pt-1 pf-faint" data-testid="pf-suite-refused">{suiteRefusalText(r)}</p>;
  const { total, passed, failed } = r.report;
  const ran = r.built ? ` ${r.built.testFiles.length} test file${r.built.testFiles.length === 1 ? '' : 's'}.` : '';
  if (r.status === 'ready') {
    return <p role="status" className="pt-1" data-testid="pf-suite-passed">All {total} tests passed, {r.label}.{ran} The fixes can be applied or pushed.</p>;
  }
  if (r.status === 'returned') {
    return (
      <div role="status" className="pt-1" data-testid="pf-suite-failed">
        <p>{total === 0 ? 'The suite ran no tests' : `${failed} of ${total} tests failed`}, {r.label}. The tickets went back to the lanes with the failing tests named.</p>
        {r.report.failures && r.report.failures.length > 0 && (
          <ul className="pl-3 pt-0.5 text-[11px] pf-faint">
            {r.report.failures.map((f, i) => <li key={i}><code>{f.name}</code>: {f.error.split('\n')[0]}</li>)}
          </ul>
        )}
      </div>
    );
  }
  return <p role="status" className="pt-1 pf-faint" data-testid="pf-suite-held">Ran {passed} of {total}, {r.label}; the batch is still held{r.why ? ` (${r.why})` : ''}.</p>;
}
