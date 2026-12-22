// Structured patch engine for Concord Local file_write patch ops
// (browser port of tools/concord-local/lib/patch.mjs — same rules).
//
// Two input shapes, one validated internal form:
//   1. Structured: { version:1, hunks:[{ startLine, deleteCount,
//      insertLines:[...], contextBefore?:[...], contextAfter?:[...] }] }
//      startLine is 1-based in the ORIGINAL file; hunks must be sorted,
//      non-overlapping, in bounds, and any supplied context must match
//      the original exactly. There is no fuzzy matching, ever: a patch
//      that does not land exactly where it claims is a conflict-stop.
//   2. Unified diff text (patchText): strict parse. The ---/+++ paths
//      must name the target file (a/ b/ prefixes allowed); /dev/null
//      (create/delete), renames, binary patches and multi-file diffs
//      are refused — patch ops edit one existing text file, they are
//      not a general `git apply`. Hunk headers must agree with the
//      hunk body counts; "\ No newline at end of file" is honoured.
//
// The engine is pure: applyPatch(beforeText, patch) -> afterText, or a
// PatchError('patch_conflict' | 'bad_patch'). Callers bind it to the
// propose/approve gate with baseHash = sha256(before), so the file the
// approver saw is the file the patch lands on.
import { fingerprint } from "./diff";

export interface PatchHunk {
  startLine: number;
  deleteCount: number;
  insertLines: string[];
  contextBefore: string[];
  contextAfter: string[];
}
export interface StructuredPatch { version: 1; hunks: PatchHunk[] }

export class PatchError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export const MAX_PATCH_HUNKS = 200;
export const MAX_PATCH_INSERT_LINES = 10_000;
export const MAX_PATCH_LINE_CHARS = 10_000;
export const MAX_PATCH_TEXT_BYTES = 512 * 1024;

const bad = (msg: string): never => { throw new PatchError('bad_patch', msg); };
const conflict = (msg: string): never => { throw new PatchError('patch_conflict', msg); };

function checkLine(line: unknown, where: string): string {
  if (typeof line !== 'string') return bad(`${where} must be a string`);
  if (line.length > MAX_PATCH_LINE_CHARS) bad(`${where} exceeds ${MAX_PATCH_LINE_CHARS} chars`);
  if (line.includes('\0') || line.includes('\n') || line.includes('\r')) {
    bad(`${where} must be a single line without NUL/CR/LF`);
  }
  return line;
}
function checkLines(lines: unknown, where: string): string[] {
  if (!Array.isArray(lines)) return bad(`${where} must be an array of lines`);
  return lines.map((l: unknown, i: number) => checkLine(l, `${where}[${i}]`));
}

/** Validate + normalize a structured patch. Throws bad_patch. */
export function normalizePatch(raw: unknown): StructuredPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('patch must be an object {version:1, hunks:[...]}');
  const rawObj = raw as { version?: unknown; hunks?: unknown };
  if (rawObj.version !== undefined && rawObj.version !== 1) bad(`unsupported patch version ${String(rawObj.version)}`);
  if (!Array.isArray(rawObj.hunks) || rawObj.hunks.length === 0) return bad('patch.hunks must be a non-empty array');
  if (rawObj.hunks.length > MAX_PATCH_HUNKS) bad(`patch has ${rawObj.hunks.length} hunks (cap ${MAX_PATCH_HUNKS})`);
  let insertTotal = 0;
  const hunks = (rawObj.hunks as unknown[]).map((hRaw, i) => {
    const h = hRaw as { startLine?: unknown; deleteCount?: unknown; insertLines?: unknown; contextBefore?: unknown; contextAfter?: unknown };
    if (!hRaw || typeof hRaw !== 'object' || Array.isArray(hRaw)) bad(`hunks[${i}] must be an object`);
    const startLine = h.startLine as number;
    const deleteCount = h.deleteCount as number;
    if (!Number.isInteger(startLine) || startLine < 1) bad(`hunks[${i}].startLine must be a positive integer (1-based, original file)`);
    if (!Number.isInteger(deleteCount) || deleteCount < 0) bad(`hunks[${i}].deleteCount must be a non-negative integer`);
    const insertLines = checkLines(h.insertLines ?? [], `hunks[${i}].insertLines`);
    insertTotal += insertLines.length;
    if (insertTotal > MAX_PATCH_INSERT_LINES) bad(`patch inserts more than ${MAX_PATCH_INSERT_LINES} lines`);
    if (deleteCount === 0 && insertLines.length === 0) bad(`hunks[${i}] changes nothing`);
    const contextBefore = h.contextBefore === undefined ? [] : checkLines(h.contextBefore, `hunks[${i}].contextBefore`);
    const contextAfter = h.contextAfter === undefined ? [] : checkLines(h.contextAfter, `hunks[${i}].contextAfter`);
    if (contextBefore.length > 20 || contextAfter.length > 20) bad(`hunks[${i}] context is capped at 20 lines each side`);
    return { startLine, deleteCount, insertLines, contextBefore, contextAfter };
  });
  for (let i = 1; i < hunks.length; i += 1) {
    const prevEnd = hunks[i - 1].startLine + hunks[i - 1].deleteCount; // first line after prev hunk
    if (hunks[i].startLine < prevEnd) {
      bad(`hunks must be sorted and non-overlapping (hunks[${i}] starts at ${hunks[i].startLine}, previous ends at ${prevEnd - 1})`);
    }
  }
  return { version: 1, hunks };
}

/**
 * Apply a normalized (or raw structured) patch to beforeText.
 * Line model: split on '\n'; a trailing newline yields a final empty
 * segment that is a real addressable line position for appends
 * (startLine = lines.length inserts before that final empty segment,
 * i.e. appends lines and keeps the trailing newline).
 */
export function applyPatch(beforeText: string, rawPatch: unknown): string {
  if (typeof beforeText !== 'string') bad('patch target content must be text');
  const patch = normalizePatch(rawPatch);
  const lines = beforeText.split('\n');
  const out = [];
  let cursor = 1; // 1-based line in original not yet copied
  for (const h of patch.hunks) {
    const startIdx = h.startLine - 1;
    if (startIdx > lines.length) {
      conflict(`hunk starts at line ${h.startLine} but the file has ${lines.length} lines; re-read and re-propose`);
    }
    if (startIdx + h.deleteCount > lines.length) {
      conflict(`hunk at line ${h.startLine} deletes ${h.deleteCount} lines past end of file (${lines.length}); re-read and re-propose`);
    }
    // Context must match exactly — this is the conflict-stop that makes
    // a stale patch refuse instead of landing in the wrong place.
    for (let i = 0; i < h.contextBefore.length; i += 1) {
      const at = startIdx - h.contextBefore.length + i;
      if (at < 0 || lines[at] !== h.contextBefore[i]) {
        conflict(`patch context before line ${h.startLine} does not match the current file; re-read and re-propose`);
      }
    }
    for (let i = 0; i < h.contextAfter.length; i += 1) {
      const at = startIdx + h.deleteCount + i;
      if (at >= lines.length || lines[at] !== h.contextAfter[i]) {
        conflict(`patch context after line ${h.startLine + h.deleteCount - 1} does not match the current file; re-read and re-propose`);
      }
    }
    while (cursor < h.startLine) { out.push(lines[cursor - 1]); cursor += 1; }
    out.push(...h.insertLines);
    cursor = h.startLine + h.deleteCount;
  }
  while (cursor <= lines.length) { out.push(lines[cursor - 1]); cursor += 1; }
  return out.join('\n');
}

/** sha256 of the canonical patch JSON — bound into approval args. */
export function patchHash(patch: unknown): string {
  // Browser tier: FNV fingerprint (same as proposal fingerprints),
  // labelled by its fnv: prefix — not a sha256 claim.
  return fingerprint(JSON.stringify(normalizePatch(patch)));
}

// --- unified diff text -------------------------------------------------------

function diffPath(raw: string, relPath: string, side: string): void {
  // Strip tab-separated timestamp, a/ b/ prefix, surrounding quotes.
  let p = raw.split('\t')[0].trim();
  if (p.startsWith('"') && p.endsWith('"')) {
    try { p = JSON.parse(p); } catch { bad(`unparsable ${side} path in diff`); }
  }
  if (p === '/dev/null') {
    bad('patch diffs that create or delete files are refused; propose full content to create, patch ops edit an existing file');
  }
  p = p.replace(/^[ab]\//, '');
  if (p !== relPath) {
    bad(`diff ${side} path "${p}" does not name the target file "${relPath}"; multi-file/rename diffs are refused`);
  }
}

/**
 * Parse strict single-file unified diff text into a structured patch.
 * relPath is the already-contained workspace-relative target.
 */
export function parseUnifiedDiff(text: string, relPath: string) {
  if (typeof text !== 'string' || !text.trim()) bad('patchText must be non-empty unified diff text');
  if (new TextEncoder().encode(text).byteLength > MAX_PATCH_TEXT_BYTES) bad(`patchText exceeds ${MAX_PATCH_TEXT_BYTES} bytes`);
  if (text.includes('\0')) bad('patchText contains NUL bytes');
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  // Optional git header lines, but no rename/binary/mode tricks.
  while (i < rawLines.length && /^(diff --git |index |--- |\+\+\+ )/.test(rawLines[i])) {
    const l = rawLines[i];
    if (/^(rename|copy|similarity|dissimilarity|old mode|new mode|Binary files|GIT binary patch)/.test(l)) {
      bad(`diff header refused: ${l.slice(0, 60)}`);
    }
    if (l.startsWith('--- ')) diffPath(l.slice(4), relPath, '---');
    if (l.startsWith('+++ ')) diffPath(l.slice(4), relPath, '+++');
    i += 1;
  }
  const hunks = [];
  let insertTotal = 0;
  while (i < rawLines.length) {
    if (rawLines[i] === '' && i === rawLines.length - 1) break; // trailing newline
    const m = rawLines[i].match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (!m) return bad(`expected hunk header @@ at diff line ${i + 1}, got: ${rawLines[i].slice(0, 60)}`);
    const oldStart = Number(m[1]);
    const oldCount = m[2] === undefined ? 1 : Number(m[2]);
    const newCount = m[4] === undefined ? 1 : Number(m[4]);
    i += 1;
    const contextBefore = [];
    const contextAfter = [];
    const deleted = [];
    const inserted = [];
    let seenChange = false;
    let oldSeen = 0;
    let newSeen = 0;
    let noNewlineAfter = false;
    while (i < rawLines.length && (oldSeen < oldCount || newSeen < newCount)) {
      const l = rawLines[i];
      if (l.startsWith('\\')) { // "\ No newline at end of file"
        noNewlineAfter = true; i += 1; continue;
      }
      const tag = l[0];
      const body = l.slice(1);
      checkLine(body, 'diff line');
      if (tag === ' ') {
        if (!seenChange) contextBefore.push(body); else contextAfter.push(body);
        oldSeen += 1; newSeen += 1;
      } else if (tag === '-') {
        seenChange = true; deleted.push(body); oldSeen += 1;
      } else if (tag === '+') {
        seenChange = true; inserted.push(body); newSeen += 1;
      } else if (l === '') {
        // Some tools emit a bare empty line for an empty context line.
        if (!seenChange) contextBefore.push(''); else contextAfter.push('');
        oldSeen += 1; newSeen += 1;
      } else {
        bad(`unexpected diff line ${i + 1}: ${l.slice(0, 60)}`);
      }
      i += 1;
    }
    if (i < rawLines.length && rawLines[i].startsWith('\\')) { noNewlineAfter = true; i += 1; }
    if (oldSeen !== oldCount || newSeen !== newCount) {
      bad(`hunk header counts (-${oldCount} +${newCount}) do not match hunk body (-${oldSeen} +${newSeen})`);
    }
    if (!seenChange) bad('diff hunk changes nothing');
    insertTotal += inserted.length;
    if (insertTotal > MAX_PATCH_INSERT_LINES) bad(`patch inserts more than ${MAX_PATCH_INSERT_LINES} lines`);
    // startLine addresses the first deleted line; for pure insertions
    // oldStart is the line AFTER which git inserts when oldCount is 0
    // in the no-context form, but with context the deleted block is
    // empty between contextBefore and contextAfter.
    const startLine = oldStart + contextBefore.length + (oldCount === 0 && contextBefore.length === 0 ? 1 : 0);
    hunks.push({
      startLine: Math.max(1, startLine),
      deleteCount: deleted.length,
      insertLines: inserted,
      contextBefore: contextBefore.slice(-20),
      contextAfter: contextAfter.slice(0, 20),
      // Deleted lines ride as context-equivalent verification: the
      // engine checks context, and applyPatch deletes by count; to
      // prove the deleted text is what's on disk we verify in
      // applyUnifiedDiff below via expectedDeleted.
      expectedDeleted: deleted,
      noNewlineAfter,
    });
    if (hunks.length > MAX_PATCH_HUNKS) bad(`patch has more than ${MAX_PATCH_HUNKS} hunks`);
  }
  if (!hunks.length) bad('diff contains no hunks');
  return hunks;
}

/**
 * Parse + apply unified diff text. Deleted lines are verified against
 * the current file (a diff whose '-' lines don't match is a conflict,
 * never a best-effort apply).
 */
export function applyUnifiedDiff(beforeText: string, text: string, relPath: string): { after: string; patch: StructuredPatch } {
  const hunks = parseUnifiedDiff(text, relPath);
  const lines = beforeText.split('\n');
  for (const h of hunks) {
    for (let j = 0; j < h.expectedDeleted.length; j += 1) {
      if (lines[h.startLine - 1 + j] !== h.expectedDeleted[j]) {
        conflict(`diff deleted line at ${h.startLine + j} does not match the current file; re-read and re-propose`);
      }
    }
  }
  const structured: StructuredPatch = {
    version: 1,
    hunks: hunks.map(({ expectedDeleted, noNewlineAfter, ...h }) => h),
  };
  let after = applyPatch(beforeText, structured);
  const last = hunks[hunks.length - 1];
  if (last.noNewlineAfter && after.endsWith('\n')) after = after.slice(0, -1);
  return { after, patch: structured };
}

/** Resolve either patch shape against current content. */
export function resolvePatch(beforeText: string, input: { patch?: unknown; patchText?: unknown }, relPath: string): { after: string; patch: StructuredPatch; patchHash: string } {
  const hasStructured = input.patch !== undefined && input.patch !== null;
  const hasText = typeof input.patchText === 'string' && input.patchText.length > 0;
  if (hasStructured === hasText) {
    bad('patch op needs exactly one of patch {version:1,hunks:[...]} or patchText (unified diff)');
  }
  if (hasText) {
    const { after, patch } = applyUnifiedDiff(beforeText, input.patchText as string, relPath);
    return { after, patch, patchHash: patchHash(patch) };
  }
  const patch = normalizePatch(input.patch);
  return { after: applyPatch(beforeText, patch), patch, patchHash: patchHash(patch) };
}
