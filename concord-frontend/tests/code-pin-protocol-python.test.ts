// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { runPinProtocol, type PinRunner } from '@/components/code/pinProtocol';
import type { GeneratedTestRun } from '@/components/code/localExec';
import type { TestSummary } from '@/components/code/testHarness';

/**
 * CC-RV-01 pin protocol, Python leg, with the REAL vendored Pyodide runtime
 * driven through the REAL python-exec.worker.ts module (in-process, with a
 * stand-in `self` whose importScripts evaluates the vendored pyodide.js).
 *
 * The runtime is git-ignored and fetched by `node scripts/vendor-pyodide.mjs`
 * (SHA-256 pinned). When it is not vendored this suite is SKIPPED, loudly,
 * rather than faked: a skip here means "Python pins not exercised in this run".
 */

const PYODIDE_DIR = join(process.cwd(), 'public', 'pyodide', 'v0.26.4');
const vendored = existsSync(join(PYODIDE_DIR, 'pyodide.asm.wasm'));
if (!vendored) console.warn('[code-pin-protocol-python] Pyodide is not vendored; run `node scripts/vendor-pyodide.mjs`. Python pin tests skipped.');

type Scope = {
  postMessage: (m: unknown) => void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  importScripts: (url: string) => void;
  loadPyodide?: unknown;
};

let scope: Scope | null = null;
let onPost: (m: unknown) => void = () => {};

/** One warm worker module for the file, like localExec's warm Python session. */
async function pythonWorker(): Promise<Scope> {
  if (scope) return scope;
  const s: Scope = {
    onmessage: null,
    postMessage: (m) => onPost(m),
    importScripts: (url: string) => {
      vm.runInThisContext(readFileSync(url, 'utf8'), {
        filename: url,
        importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
      });
      s.loadPyodide = (globalThis as unknown as { loadPyodide: unknown }).loadPyodide;
    },
  };
  vi.stubGlobal('self', s);
  // @ts-expect-error -- a classic worker script (no exports), imported for its side effects
  await import('@/components/code/python-exec.worker');
  scope = s;
  return s;
}

let seq = 0;
const realPythonRunner: PinRunner = async (input) => {
  const s = await pythonWorker();
  const id = ++seq;
  let stdout = '';
  let stderr = '';
  let summary: TestSummary | null = null;
  return new Promise<GeneratedTestRun>((resolve) => {
    onPost = (raw) => {
      const m = raw as { type: string; id?: number; text?: string; summary?: TestSummary; exitCode?: number };
      if (m.id !== id && m.type !== 'ready' && m.type !== 'loading') return;
      if (m.type === 'stdout') stdout += m.text || '';
      else if (m.type === 'stderr') stderr += m.text || '';
      else if (m.type === 'test-summary') summary = m.summary || null;
      else if (m.type === 'unavailable') resolve({ outcome: { result: { supported: false, stderr: m.text }, elapsedMs: 0, timedOut: false, ranLocally: false }, summary: null });
      else if (m.type === 'done') resolve({ outcome: { result: { supported: true, stdout, stderr, exitCode: m.exitCode }, elapsedMs: 0, timedOut: false, ranLocally: true }, summary });
    };
    s.onmessage?.({ data: { type: 'run-tests', id, source: input.sourceCode, testCode: input.testCode, indexURL: `${PYODIDE_DIR}/` } });
  });
};


const PY_PRISTINE = 'def mean(xs):\n    return sum(xs) / (len(xs) + 1)\n';
const PY_FIXED = 'def mean(xs):\n    return sum(xs) / len(xs)\n';
// The runner execs the file and the pin in one namespace, so a pin uses the
// subject's names directly (see the honest-limit case below).
const PY_PIN = [
  'def test_mean_of_two():',
  '    assert mean([2, 4]) == 3',
  '',
  'def test_mean_of_one():',
  '    assert mean([7]) == 7',
].join('\n');

describe.skipIf(!vendored)('pin protocol: real execution through the vendored Pyodide runner', () => {
  it('Python: the pin fails on pristine, passes on the fix, and holds (ran on your device)', async () => {
    const v = await runPinProtocol({ pristineSource: PY_PRISTINE, fixedSource: PY_FIXED, pinTest: PY_PIN, language: 'python' }, realPythonRunner);
    expect(v.reason).toBeNull();
    expect(v.holds).toBe(true);
    expect(v.pristine).toMatchObject({ ran: true, total: 2, failed: 2, passed: 0 });
    expect(v.pristine?.failures[0].error).toMatch(/AssertionError/);
    expect(v.fixed).toMatchObject({ ran: true, total: 2, failed: 0, passed: 2 });
    expect(v.execution).toBe('DEVICE_EXECUTED');
    expect(v.label).toBe('ran on your device');
  }, 120_000);

  it('Python: a pin that passes on pristine is rejected as pin_not_failing', async () => {
    const weak = 'def test_mean_is_a_number():\n    assert isinstance(mean([2, 4]), float)\n';
    const v = await runPinProtocol({ pristineSource: PY_PRISTINE, fixedSource: PY_FIXED, pinTest: weak, language: 'py' }, realPythonRunner);
    expect(v.holds).toBe(false);
    expect(v.reason).toBe('pin_not_failing');
  }, 120_000);

  it('Python: a fix that still fails the pin is rejected as pin_not_passing', async () => {
    const wrong = 'def mean(xs):\n    return sum(xs) // (len(xs) + 1)\n';
    const v = await runPinProtocol({ pristineSource: PY_PRISTINE, fixedSource: wrong, pinTest: PY_PIN, language: 'python' }, realPythonRunner);
    expect(v.holds).toBe(false);
    expect(v.reason).toBe('pin_not_passing');
  }, 120_000);

  it('honest limit: a pin that imports the subject by module name does not run (no fake pass, no fake fail)', async () => {
    const importing = `from stats import mean\n\n${PY_PIN}`;
    const v = await runPinProtocol({ pristineSource: PY_PRISTINE, fixedSource: PY_FIXED, pinTest: importing, language: 'python' }, realPythonRunner);
    expect(v.holds).toBe(false);
    expect(v.reason).toBe('pin_did_not_run');
    expect(v.pristine?.error).toMatch(/ModuleNotFoundError/);
  }, 120_000);
});
