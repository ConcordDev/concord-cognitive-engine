/**
 * The Code lens Output tab: after a reload it shows the last run the proof
 * recorded (the live output was only in memory), and Python tracebacks from
 * the browser runner no longer start with Pyodide's own runner frames.
 *
 * The tracebacks below are verbatim from the vendored Pyodide 0.26.4
 * (public/pyodide/v0.26.4) running each snippet with runPythonAsync, the call
 * python-exec.worker.ts makes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { trimPyodideFrames } from '@/components/code/pythonTraceback';
import { resetPythonSessionForTests, runLocalScript } from '@/components/code/localExec';
import { Dock, outputFromRunCheck } from '@/components/code/proof/Dock';
import type { RunCheck } from '@/components/code/proof/proofApi';

const BASE = '  File "/lib/python312.zip/_pyodide/_base.py"';

const ZERO_DIV = [
  'Traceback (most recent call last):',
  `${BASE}, line 597, in eval_code_async`,
  '    await CodeRunner(',
  `${BASE}, line 411, in run_async`,
  '    coroutine = eval(self.code, globals, locals)',
  '                ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^',
  '  File "<exec>", line 5, in <module>',
  '  File "<exec>", line 2, in f',
  'ZeroDivisionError: division by zero',
  '',
].join('\n');

const SYNTAX = [
  'Traceback (most recent call last):',
  `${BASE}, line 597, in eval_code_async`,
  '    await CodeRunner(',
  '          ^^^^^^^^^^^',
  `${BASE}, line 285, in __init__`,
  '    self.ast = next(self._gen)',
  '               ^^^^^^^^^^^^^^^',
  `${BASE}, line 149, in _parse_and_compile_gen`,
  '    mod = compile(source, filename, mode, flags | ast.PyCF_ONLY_AST)',
  '          ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^',
  '  File "<exec>", line 1',
  '    x = (',
  '        ^',
  "SyntaxError: '(' was never closed",
  '',
].join('\n');

const ASYNC = [
  'Traceback (most recent call last):',
  `${BASE}, line 597, in eval_code_async`,
  '    await CodeRunner(',
  `${BASE}, line 413, in run_async`,
  '    await coroutine',
  '  File "<exec>", line 3, in <module>',
  '  File "<exec>", line 2, in g',
  "KeyError: 'k'",
  '',
].join('\n');

describe('trimPyodideFrames', () => {
  it('drops the runner frames and keeps the member’s frames and the error', () => {
    expect(trimPyodideFrames(ZERO_DIV)).toBe([
      'Traceback (most recent call last):',
      '  File "<exec>", line 5, in <module>',
      '  File "<exec>", line 2, in f',
      'ZeroDivisionError: division by zero',
      '',
    ].join('\n'));
    expect(trimPyodideFrames(ASYNC)).toBe([
      'Traceback (most recent call last):',
      '  File "<exec>", line 3, in <module>',
      '  File "<exec>", line 2, in g',
      "KeyError: 'k'",
      '',
    ].join('\n'));
  });

  it('keeps the SyntaxError pointer (source and caret) under the member’s own frame', () => {
    expect(trimPyodideFrames(SYNTAX)).toBe([
      'Traceback (most recent call last):',
      '  File "<exec>", line 1',
      '    x = (',
      '        ^',
      "SyntaxError: '(' was never closed",
      '',
    ].join('\n'));
  });

  it('leaves stdlib frames, and text with no runner frames, exactly as written', () => {
    const stdlib = 'Traceback (most recent call last):\n  File "<exec>", line 2, in <module>\n  File "/lib/python312.zip/json/__init__.py", line 346, in loads\n    return _default_decoder.decode(s)\n           ^^^^^^^^^^^^^^^^^^^^^^^^^^\njson.decoder.JSONDecodeError: Expecting value\n';
    expect(trimPyodideFrames(stdlib)).toBe(stdlib);
    expect(trimPyodideFrames('plain stderr\n    indented\n')).toBe('plain stderr\n    indented\n');
    expect(trimPyodideFrames('')).toBe('');
  });
});

/** Stands in for python-exec.worker.ts: loads, then fails with ZERO_DIV like the real runtime. */
class FakePyWorker {
  private listeners = new Set<(ev: { data: unknown }) => void>();
  addEventListener(type: string, fn: (ev: { data: unknown }) => void) { if (type === 'message') this.listeners.add(fn); }
  removeEventListener(_type: string, fn: (ev: { data: unknown }) => void) { this.listeners.delete(fn); }
  terminate() {}
  postMessage(msg: { id: number }) {
    const emit = (data: unknown) => queueMicrotask(() => this.listeners.forEach((fn) => fn({ data })));
    emit({ type: 'loading', id: msg.id });
    emit({ type: 'ready', id: msg.id, loadMs: 1 });
    emit({ type: 'stdout', id: msg.id, text: 'a\n' });
    emit({ type: 'stderr', id: msg.id, text: ZERO_DIV });
    emit({ type: 'done', id: msg.id, exitCode: 1 });
  }
}

describe('a Python run in the browser', () => {
  const realWorker = globalThis.Worker;
  beforeEach(() => { resetPythonSessionForTests(); globalThis.Worker = FakePyWorker as unknown as typeof Worker; });
  afterEach(() => { resetPythonSessionForTests(); globalThis.Worker = realWorker; });

  it('reports the traceback without the runner frames', async () => {
    const r = await runLocalScript({ code: "def f(x):\n    return 1/x\n\nprint('a')\nf(0)\n", language: 'python' });
    expect(r.result.exitCode).toBe(1);
    expect(r.result.stdout).toBe('a\n');
    expect(r.result.stderr).not.toContain('_pyodide');
    expect(r.result.stderr).toContain('  File "<exec>", line 2, in f\nZeroDivisionError: division by zero');
  });
});

const recorded: RunCheck = {
  status: 'failed', source: 'browser', at: '2026-12-04T15:30:00.000Z', path: 'src/calc.py',
  exitCode: 1, timedOut: false, durationMs: 42, stdoutTail: 'a\n', stderrTail: ZERO_DIV, candidates: ['src/calc.py'],
};

describe('the Output tab after a reload', () => {
  it('builds the last run from the proof receipt, labelled as recorded', () => {
    const o = outputFromRunCheck(recorded)!;
    expect(o.path).toBe('src/calc.py');
    expect(o.exitCode).toBe(1);
    expect(o.elapsedMs).toBe(42);
    expect(o.where).toBe('browser');
    expect(o.stdout).toBe('a\n');
    expect(o.stderr).not.toContain('_pyodide'); // receipts saved before this change are trimmed on display
    expect(o.note).toMatch(/^recorded in the proof /);
  });

  it('says when the code changed since, and when a stream was cut to the receipt’s tail', () => {
    expect(outputFromRunCheck({ ...recorded, status: 'stale' })!.note).toMatch(/the code changed since/);
    expect(outputFromRunCheck({ ...recorded, stdoutTail: 'x'.repeat(4000) })!.note).toMatch(/last 4,000 characters/);
    expect(outputFromRunCheck(recorded)!.note).not.toMatch(/4,000|changed since/);
  });

  it('shows nothing when the proof recorded no run', () => {
    expect(outputFromRunCheck(undefined)).toBeNull();
    expect(outputFromRunCheck({ status: 'not_run', reason: 'No changed file has been run yet.', candidates: ['a.py'] })).toBeNull();
  });

  it('a receipt without a duration shows no made-up timing', () => {
    render(<Dock projectId="p" tab="output" setTab={() => {}} onClose={() => {}} onReveal={() => {}} fingerprint="f" output={outputFromRunCheck({ ...recorded, durationMs: null })} tests={null} refs={null} blame={null} />);
    const out = screen.getByTestId('pf-dock-output');
    expect(out.textContent).toContain('src/calc.py');
    expect(out.textContent).toContain('exit 1');
    expect(out.textContent).not.toMatch(/\bms\b/);
    expect(out.textContent).toContain('ZeroDivisionError: division by zero');
  });
});
