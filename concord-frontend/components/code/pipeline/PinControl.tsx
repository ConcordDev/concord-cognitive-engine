'use client';

/**
 * CC-RV-01 on the board: run one ticket's pin on this device.
 *
 * The person picks the changed file and its pin test from the open project's own
 * paths. The server reads the committed file, the saved fix and the saved pin test;
 * this browser runs the pin (fail on the committed file, pass on the fix) and the
 * server signs a receipt. What shows here is the server's answer: the execution
 * label, the receipt id and the ticket status it recorded. Nothing is shown as
 * verified without a receipt id.
 */

import { useState } from 'react';
import type { PinOutcome, RedOutcome } from './pipelineApi';
import { verificationLabel } from './board';

const REASON: Record<string, string> = {
  pin_not_failing: 'The pin passed on the committed code, so it does not catch the bug.',
  pin_not_passing: 'The pin still fails on the fix.',
  pin_did_not_run: 'The pin did not run on this device.',
  pin_timed_out: 'The pin ran out of time.',
  pin_has_no_tests: 'The pin file has no tests.',
  pin_legs_mismatch: 'The two runs did not run the same tests.',
  unsupported_language: 'This device has no runner for that language.',
};
const ERROR: Record<string, string> = {
  no_commit: 'Commit the project first: the pin runs against the last commit.',
  no_change: 'The file is the same as the last commit. Save the fix first, or check that the pin fails on the old code.',
  file_not_in_commit: 'That file is not in the last commit.',
  pin_missing: 'The pin test file is not saved in the project.',
  pin_is_the_changed_file: 'Pick a different file for the pin test.',
  ticket_not_pinnable: 'This ticket cannot be pinned in its current status.',
  unsupported_language: 'There is no device runner for that file type.',
  pin_language_mismatch: 'The pin test is in a different language from the file.',
  runner_off: 'Device runs are off.',
  unreachable: 'The server could not be reached.',
};

export function PinControl({ ticketId, paths, onPin, onRed }: {
  ticketId: string;
  paths: string[];
  onPin: (a: { ticketId: string; path: string; pinPath: string }) => Promise<PinOutcome>;
  /** The red check: run the pin against the committed code only, before a fix. */
  onRed?: (a: { ticketId: string; path: string; pinPath: string }) => Promise<RedOutcome>;
}) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState('');
  const [pinPath, setPinPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<PinOutcome | null>(null);
  const [red, setRed] = useState<RedOutcome | null>(null);

  if (!open) {
    return (
      <button type="button" className="pf-btn ml-2 text-[11px]" onClick={() => setOpen(true)} data-testid={`pf-pin-open-${ticketId}`}>
        Run pin on this device
      </button>
    );
  }
  const runRed = async () => {
    if (!onRed) return;
    setBusy(true); setRed(null); setOut(null);
    try { setRed(await onRed({ ticketId, path, pinPath })); } finally { setBusy(false); }
  };
  const run = async () => {
    setBusy(true); setOut(null); setRed(null);
    try { setOut(await onPin({ ticketId, path, pinPath })); } finally { setBusy(false); }
  };
  const v = out?.ok ? verificationLabel({ verification: out.execution, receiptId: out.receiptId }) : null;
  return (
    <div className="ml-2 mt-1 flex flex-col gap-1 border-l pf-rule pl-2 text-[11px]" data-testid={`pf-pin-${ticketId}`}>
      <label className="flex items-center gap-1">
        <span className="w-16 pf-faint">File</span>
        <select aria-label="Changed file" value={path} onChange={(e) => setPath(e.target.value)} className="min-w-0 flex-1">
          <option value="">Pick the fixed file</option>
          {paths.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="w-16 pf-faint">Pin test</span>
        <select aria-label="Pin test" value={pinPath} onChange={(e) => setPinPath(e.target.value)} className="min-w-0 flex-1">
          <option value="">Pick the pin test</option>
          {paths.filter((p) => p !== path).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <div className="flex items-center gap-2">
        {onRed && (
          <button type="button" className="pf-btn" disabled={busy || !path || !pinPath} onClick={() => void runRed()} title="Run the pin once against your last commit. It should fail.">
            Check it fails on the old code
          </button>
        )}
        <button type="button" className="pf-btn" disabled={busy || !path || !pinPath} onClick={() => void run()} title="Run the pin on your last commit and on your saved fix.">
          {busy ? 'Running on this device…' : 'Run pin on the fix'}
        </button>
        <button type="button" className="pf-btn" disabled={busy} onClick={() => { setOpen(false); setOut(null); }}>Close</button>
      </div>
      <p className="pf-faint">Runs against your last commit and your saved fix, in this browser. Commit before you fix.</p>
      <div aria-live="polite">
        {red && !red.ok && (
          <p role="alert" data-testid="pf-red-error">Not run{red.stage === 'receipt' ? ' (not recorded)' : ''}: {ERROR[red.error] ?? red.error}</p>
        )}
        {red?.ok && (
          <p data-testid="pf-red-result">
            {red.result.fails
              ? `The pin fails on the committed code (${red.result.leg?.failed ?? 0} of ${red.result.leg?.total ?? 0} failed), as it should. Now write the fix and run the pin on it.`
              : (REASON[red.result.reason ?? ''] ?? 'The pin did not fail on the committed code.')}
            {' '}<span className="pf-faint">Ran on your device; recorded on the ticket.</span>
          </p>
        )}
        {out && !out.ok && (
          <p role="alert" data-testid="pf-pin-error">
            Not run{out.stage === 'receipt' ? ' (no receipt)' : ''}: {ERROR[out.error] ?? out.error}
          </p>
        )}
        {out?.ok && v && (
          <div data-testid="pf-pin-result">
            <p>{out.verdict.holds ? 'The pin held: it failed on the committed code and passed on the fix.' : (REASON[out.verdict.reason ?? ''] ?? 'The pin did not hold.')}</p>
            <p>
              <span data-testid="pf-pin-label">{v.label === 'DEVICE_EXECUTED' ? 'Ran on your device' : v.text}</span>
              {out.refused && <span className="pf-faint"> (receipt refused the run: {out.refused})</span>}
            </p>
            {out.receiptId && <p className="pf-faint">Receipt <code data-testid="pf-pin-receipt">{out.receiptId.slice(0, 16)}</code></p>}
            {out.ticketStatus && <p className="pf-faint">Ticket status: {out.ticketStatus}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
