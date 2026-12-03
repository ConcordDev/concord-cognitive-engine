import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEVICE_EXECUTED,
  DEVICE_RUN_LABEL,
  judgePin,
  runPinProtocol,
  type PinLegResult,
  type PinRunner,
} from '@/components/code/pinProtocol';
import type { GeneratedTestRun } from '@/components/code/localExec';
import type { TestSummary } from '@/components/code/testHarness';

/**
 * CC-RV-01 pin protocol. The JS/TS cases below are not mocked: each leg runs
 * through the real local-exec.worker.ts module (loaded in-process with a
 * stand-in `self`, since jsdom has no Worker), which builds the program with
 * the real testHarness and executes it. Only the Worker thread boundary and
 * localExec's timeout clock are bypassed.
 */

async function runInLocalExecWorker(input: { sourceCode: string; testCode: string }): Promise<GeneratedTestRun> {
  vi.resetModules();
  let stdout = '';
  let stderr = '';
  let summary: TestSummary | null = null;
  const started = performance.now();
  return new Promise<GeneratedTestRun>((resolve) => {
    const scope: { postMessage: (m: unknown) => void; onmessage: ((ev: { data: unknown }) => void) | null } = {
      onmessage: null,
      postMessage: (raw) => {
        const m = raw as { type: string; text?: string; summary?: TestSummary; exitCode?: number };
        if (m.type === 'stdout') stdout += m.text || '';
        else if (m.type === 'stderr') stderr += m.text || '';
        else if (m.type === 'test-summary') summary = m.summary || null;
        else if (m.type === 'done') {
          resolve({
            outcome: {
              result: { supported: true, stdout, stderr, exitCode: m.exitCode },
              elapsedMs: Math.round(performance.now() - started), timedOut: false, ranLocally: true,
            },
            summary,
          });
        }
      },
    };
    vi.stubGlobal('self', scope);
    void import('@/components/code/local-exec.worker').then(() => {
      scope.onmessage?.({ data: { type: 'run-tests', id: 1, source: input.sourceCode, testCode: input.testCode } });
    });
  });
}

const realRunner: PinRunner = (input) => runInLocalExecWorker(input);

afterEach(() => { vi.unstubAllGlobals(); });

const JS_PRISTINE = 'export function sum(a, b) {\n  return a - b;\n}\n';
const JS_FIXED = 'export function sum(a, b) {\n  return a + b;\n}\n';
const JS_PIN = [
  "import { test } from 'node:test';",
  "import assert from 'node:assert';",
  "import { sum } from './sum.js';",
  "test('sum adds two numbers', () => { assert.strictEqual(sum(2, 3), 5); });",
  "test('sum handles negatives', () => { assert.strictEqual(sum(-2, 1), -1); });",
].join('\n');

const TS_PRISTINE = 'export function clamp(n: number, lo: number, hi: number): number {\n  return Math.max(lo, n);\n}\n';
const TS_FIXED = 'export function clamp(n: number, lo: number, hi: number): number {\n  return Math.min(hi, Math.max(lo, n));\n}\n';
const TS_PIN = [
  "import { test } from 'node:test';",
  "import assert from 'node:assert';",
  "import { clamp } from './clamp';",
  "const cases: Array<[number, number]> = [[15, 10], [-3, 0], [4, 4]];",
  "test('clamp keeps values inside [0, 10]', () => {",
  "  for (const [input, want] of cases) assert.strictEqual(clamp(input, 0, 10), want);",
  "});",
].join('\n');

describe('pin protocol: real execution through the local JS/TS runner', () => {
  it('JavaScript: the pin fails on pristine, passes on the fix, and holds', async () => {
    const v = await runPinProtocol({ pristineSource: JS_PRISTINE, fixedSource: JS_FIXED, pinTest: JS_PIN, language: 'javascript' }, realRunner);
    expect(v.reason).toBeNull();
    expect(v.holds).toBe(true);
    expect(v.pristine).toMatchObject({ ran: true, total: 2, failed: 2, passed: 0 });
    expect(v.fixed).toMatchObject({ ran: true, total: 2, failed: 0, passed: 2 });
    expect(v.execution).toBe(DEVICE_EXECUTED);
    expect(v.label).toBe('ran on your device');
  });

  it('TypeScript: types are stripped, the pin fails on pristine, passes on the fix', async () => {
    const v = await runPinProtocol({ pristineSource: TS_PRISTINE, fixedSource: TS_FIXED, pinTest: TS_PIN, language: 'typescript' }, realRunner);
    expect(v.reason).toBeNull();
    expect(v.holds).toBe(true);
    expect(v.pristine).toMatchObject({ ran: true, total: 1, failed: 1 });
    expect(v.pristine?.failures[0].error).toMatch(/AssertionError/);
    expect(v.fixed).toMatchObject({ ran: true, total: 1, passed: 1, failed: 0 });
  });

  it('a pin that already passes on pristine is rejected as pin_not_failing and the fix leg never runs', async () => {
    const weakPin = [
      "import { test } from 'node:test';",
      "import assert from 'node:assert';",
      "import { sum } from './sum.js';",
      "test('sum returns a number', () => { assert.strictEqual(typeof sum(2, 3), 'number'); });",
    ].join('\n');
    const runner = vi.fn(realRunner);
    const v = await runPinProtocol({ pristineSource: JS_PRISTINE, fixedSource: JS_FIXED, pinTest: weakPin, language: 'js' }, runner);
    expect(v.holds).toBe(false);
    expect(v.reason).toBe('pin_not_failing');
    expect(v.leg).toBe('pristine');
    expect(v.fixed).toBeNull();
    expect(runner).toHaveBeenCalledTimes(1);
  });

  it('a fix that does not satisfy the pin is rejected as pin_not_passing', async () => {
    const wrongFix = 'export function sum(a, b) {\n  return a * b;\n}\n';
    const v = await runPinProtocol({ pristineSource: JS_PRISTINE, fixedSource: wrongFix, pinTest: JS_PIN, language: 'javascript' }, realRunner);
    expect(v.holds).toBe(false);
    expect(v.reason).toBe('pin_not_passing');
    expect(v.fixed?.failed).toBeGreaterThan(0);
  });

  it('a pristine file that cannot be built is a leg that did not run, not a failing pin', async () => {
    const v = await runPinProtocol({ pristineSource: 'export function sum(a, b) {', fixedSource: JS_FIXED, pinTest: JS_PIN, language: 'javascript' }, realRunner);
    expect(v.holds).toBe(false);
    expect(v.reason).toBe('pin_did_not_run');
    expect(v.leg).toBe('pristine');
    expect(v.pristine?.ran).toBe(false);
  });
});

describe('judgePin (pure)', () => {
  const leg = (o: Partial<PinLegResult>): PinLegResult => ({ ran: true, timedOut: false, total: 1, passed: 0, failed: 1, failures: [], elapsedMs: 1, ...o });

  it('only a failing-then-passing pair holds', () => {
    expect(judgePin('python', leg({}), leg({ passed: 1, failed: 0 })).holds).toBe(true);
    expect(judgePin('python', leg({ passed: 1, failed: 0 }), null).reason).toBe('pin_not_failing');
    expect(judgePin('python', leg({}), leg({})).reason).toBe('pin_not_passing');
  });

  it('timeouts, empty pins, missing legs and changed test sets never hold', () => {
    expect(judgePin('javascript', leg({ timedOut: true, ran: false }), null).reason).toBe('pin_timed_out');
    expect(judgePin('javascript', leg({ total: 0, failed: 0 }), null).reason).toBe('pin_has_no_tests');
    expect(judgePin('javascript', leg({}), null).reason).toBe('pin_did_not_run');
    expect(judgePin('javascript', leg({}), leg({ ran: false, total: 0, failed: 0 })).reason).toBe('pin_did_not_run');
    expect(judgePin('javascript', leg({ total: 2, failed: 2 }), leg({ total: 1, passed: 1, failed: 0 })).reason).toBe('pin_legs_mismatch');
  });

  it('an unsupported language is refused without running anything', async () => {
    const runner = vi.fn();
    const v = await runPinProtocol({ pristineSource: '', fixedSource: '', pinTest: '', language: 'go' }, runner as unknown as PinRunner);
    expect(v.reason).toBe('unsupported_language');
    expect(runner).not.toHaveBeenCalled();
  });
});

describe('honest labels', () => {
  it('every verdict says DEVICE_EXECUTED / "ran on your device", never a server EXECUTED or a sandbox claim', () => {
    const v = judgePin('javascript', { ran: true, timedOut: false, total: 1, passed: 0, failed: 1, failures: [], elapsedMs: 1 }, null);
    expect(v.execution).toBe('DEVICE_EXECUTED');
    expect(v.label).toBe(DEVICE_RUN_LABEL);
    const src = readFileSync(join(process.cwd(), 'components', 'code', 'pinProtocol.ts'), 'utf8');
    expect(src).not.toMatch(/secure sandbox/i);
    expect(src).not.toMatch(/['"]EXECUTED['"]/);
  });
});
