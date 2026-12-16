/**
 * Python tracebacks from the browser runner name Pyodide's own runner frames
 * (`/lib/python312.zip/_pyodide/_base.py`, eval_code_async / run_async /
 * CodeRunner) above the member's code. Those frames are the runtime, not the
 * program: drop each one together with its source and caret lines, and keep
 * everything else exactly as Python wrote it (the member's frames, stdlib
 * frames, the SyntaxError pointer, the exception line).
 */

const PYODIDE_FRAME = /^ {2}File "[^"]*\/_pyodide\/[^"]*", line \d+/;
/** A frame's source / caret lines: indented deeper than the "  File" line. */
const FRAME_DETAIL = /^ {4}/;

export function trimPyodideFrames(text: string): string {
  if (!text || !text.includes('/_pyodide/')) return text;
  const out: string[] = [];
  let skipping = false;
  for (const line of text.split('\n')) {
    if (PYODIDE_FRAME.test(line)) { skipping = true; continue; }
    if (skipping && FRAME_DETAIL.test(line)) continue;
    skipping = false;
    out.push(line);
  }
  return out.join('\n');
}
