/**
 * The pin protocol (Concord Code CC-RV-01), in the browser.
 *
 * A pin is a test that proves one fix. It runs twice, on this device, through
 * the same local runner the Proof workbench uses (localExec.runGeneratedTests):
 *
 *   1. against the PRISTINE file  -> it must FAIL (at least one test fails)
 *   2. against the FIXED file     -> it must PASS (every test passes)
 *
 * Only when both legs hold does the pin "hold". A pin that already passes on
 * the pristine code proves nothing about the fix and is rejected as
 * `pin_not_failing`. A leg that never produced a counted summary (the runner
 * could not start, the run timed out, the file could not be built) is a leg
 * that did not run, never a pass and never a fail.
 *
 * Honest label. The run happened on the member's own device, so the result is
 * client-attested: `execution: 'DEVICE_EXECUTED'`, shown as "ran on your
 * device". Nothing here is a server-vouched execution and nothing here claims
 * isolation; a member can alter their own browser, so a device result is
 * evidence for that member, not proof for anyone else.
 *
 * JavaScript and TypeScript run in the per-run Web Worker; Python runs in the
 * vendored Pyodide worker. Both are the existing runners, unchanged.
 */

import { isPythonLanguage, runGeneratedTests, type GeneratedTestRun } from './localExec';

export const DEVICE_EXECUTED = 'DEVICE_EXECUTED' as const;
/** The only words the UI may use for where a pin ran. */
export const DEVICE_RUN_LABEL = 'ran on your device' as const;

export type PinLanguage = 'javascript' | 'typescript' | 'python';

export type PinRejection =
  | 'pin_not_failing'      // pristine leg passed: the pin does not catch the bug
  | 'pin_not_passing'      // fixed leg still fails: the fix does not satisfy the pin
  | 'pin_did_not_run'      // a leg produced no counted summary (runner down, build error, crash)
  | 'pin_timed_out'        // a leg was killed by the run clock
  | 'pin_has_no_tests'     // a leg ran but registered zero tests
  | 'pin_legs_mismatch'    // the two legs ran a different set of tests
  | 'unsupported_language';

export interface PinLegResult {
  ran: boolean;
  timedOut: boolean;
  total: number;
  passed: number;
  failed: number;
  failures: { name: string; error: string }[];
  /** Last lines of stderr (a traceback ends with the error) when the leg did not produce a summary. */
  error?: string;
  elapsedMs: number;
}

export interface PinVerdict {
  holds: boolean;
  reason: PinRejection | null;
  /** Which leg the rejection is about, when it is about one. */
  leg: 'pristine' | 'fixed' | null;
  execution: typeof DEVICE_EXECUTED;
  label: typeof DEVICE_RUN_LABEL;
  language: PinLanguage;
  pristine: PinLegResult | null;
  fixed: PinLegResult | null;
}

export interface PinRunInput {
  pristineSource: string;
  fixedSource: string;
  pinTest: string;
  language: string;
  timeoutMs?: number;
}

export type PinRunner = (input: {
  sourceCode: string;
  testCode: string;
  language: string;
  timeoutMs?: number;
}) => Promise<GeneratedTestRun>;

export function normalizePinLanguage(language: string): PinLanguage | null {
  const l = String(language || '').trim().toLowerCase();
  if (isPythonLanguage(l)) return 'python';
  if (['typescript', 'ts', 'mts', 'cts'].includes(l)) return 'typescript';
  if (['javascript', 'js', 'mjs', 'cjs', 'node'].includes(l)) return 'javascript';
  return null;
}

/** TypeScript -> ES module JavaScript, the shape the browser test harness reads. */
async function toHarnessJs(source: string, language: PinLanguage): Promise<string> {
  if (language !== 'typescript') return source;
  const ts = await import('typescript');
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext, isolatedModules: true },
    fileName: 'pin.ts',
    reportDiagnostics: false,
  }).outputText;
}

export function legFromRun(run: GeneratedTestRun): PinLegResult {
  const { outcome, summary } = run;
  const base = { timedOut: outcome.timedOut, elapsedMs: outcome.elapsedMs };
  if (!summary || !outcome.ranLocally || outcome.timedOut) {
    const err = (outcome.result.stderr || '').trim().split('\n').slice(-6).join('\n');
    return { ran: false, total: 0, passed: 0, failed: 0, failures: [], ...base, ...(err ? { error: err } : {}) };
  }
  return {
    ran: true,
    total: summary.total,
    passed: summary.passed,
    failed: summary.failed,
    failures: (summary.failures || []).slice(0, 20),
    ...base,
  };
}

function legProblem(leg: PinLegResult): PinRejection | null {
  if (leg.timedOut) return 'pin_timed_out';
  if (!leg.ran) return 'pin_did_not_run';
  if (leg.total === 0) return 'pin_has_no_tests';
  return null;
}

/**
 * Pure: decide the verdict from the two legs. `fixed` is null when the
 * protocol stopped after the pristine leg.
 */
export function judgePin(language: PinLanguage, pristine: PinLegResult, fixed: PinLegResult | null): PinVerdict {
  const verdict = (holds: boolean, reason: PinRejection | null, leg: PinVerdict['leg']): PinVerdict => ({
    holds, reason, leg, execution: DEVICE_EXECUTED, label: DEVICE_RUN_LABEL, language, pristine, fixed,
  });
  const p = legProblem(pristine);
  if (p) return verdict(false, p, 'pristine');
  if (pristine.failed === 0) return verdict(false, 'pin_not_failing', 'pristine');
  if (!fixed) return verdict(false, 'pin_did_not_run', 'fixed');
  const f = legProblem(fixed);
  if (f) return verdict(false, f, 'fixed');
  if (fixed.failed > 0 || fixed.passed !== fixed.total) return verdict(false, 'pin_not_passing', 'fixed');
  if (fixed.total !== pristine.total) return verdict(false, 'pin_legs_mismatch', 'fixed');
  return verdict(true, null, null);
}

/**
 * Run the pin on this device: pristine first (must fail), then the fix (must
 * pass). Never throws; every problem is a verdict with a reason.
 */
export async function runPinProtocol(input: PinRunInput, runner: PinRunner = runGeneratedTests): Promise<PinVerdict> {
  const language = normalizePinLanguage(input.language);
  if (!language) {
    return {
      holds: false, reason: 'unsupported_language', leg: null,
      execution: DEVICE_EXECUTED, label: DEVICE_RUN_LABEL,
      language: 'javascript', pristine: null, fixed: null,
    };
  }
  const leg = async (source: string): Promise<PinLegResult> => {
    try {
      const [sourceCode, testCode] = await Promise.all([toHarnessJs(source, language), toHarnessJs(input.pinTest, language)]);
      return legFromRun(await runner({ sourceCode, testCode, language, timeoutMs: input.timeoutMs }));
    } catch (err) {
      return { ran: false, timedOut: false, total: 0, passed: 0, failed: 0, failures: [], elapsedMs: 0, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const pristine = await leg(input.pristineSource);
  // A pin that does not fail on the pristine code is rejected before the fix runs.
  if (legProblem(pristine) || pristine.failed === 0) return judgePin(language, pristine, null);
  const fixed = await leg(input.fixedSource);
  return judgePin(language, pristine, fixed);
}

/** The red check: run the pin once, against the committed code only. It should fail. */
export interface PinRedResult { fails: boolean; reason: Exclude<PinRejection, 'pin_not_passing' | 'pin_legs_mismatch'> | null; leg: PinLegResult | null; language: PinLanguage | null; execution: typeof DEVICE_EXECUTED; label: typeof DEVICE_RUN_LABEL }

export async function runPinRed(input: { pristineSource: string; pinTest: string; language: string; timeoutMs?: number }, runner: PinRunner = runGeneratedTests): Promise<PinRedResult> {
  const base = { execution: DEVICE_EXECUTED, label: DEVICE_RUN_LABEL } as const;
  const language = normalizePinLanguage(input.language);
  if (!language) return { ...base, fails: false, reason: 'unsupported_language', leg: null, language: null };
  let leg: PinLegResult;
  try {
    const [sourceCode, testCode] = await Promise.all([toHarnessJs(input.pristineSource, language), toHarnessJs(input.pinTest, language)]);
    leg = legFromRun(await runner({ sourceCode, testCode, language, timeoutMs: input.timeoutMs }));
  } catch (err) {
    leg = { ran: false, timedOut: false, total: 0, passed: 0, failed: 0, failures: [], elapsedMs: 0, error: err instanceof Error ? err.message : String(err) };
  }
  const problem = legProblem(leg);
  if (problem) return { ...base, fails: false, reason: problem as PinRedResult['reason'], leg, language };
  if (leg.failed === 0) return { ...base, fails: false, reason: 'pin_not_failing', leg, language };
  return { ...base, fails: true, reason: null, leg, language };
}
