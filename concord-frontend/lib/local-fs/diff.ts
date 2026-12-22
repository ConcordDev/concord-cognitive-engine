// Concord Local Tier 1 — line diff for propose cards + content fingerprints.
//
// The diff is what the user approves, so it must be the real change, not a
// summary: unified format, 3 lines of context, exact added/removed counts.
// Very large files fall back to a counts-only diff and say so (`truncated`)
// rather than running an O(n·m) table unbounded or silently eliding.

export interface DiffResult {
  /** Unified diff text (`--- a/path`, `+++ b/path`, hunks). */
  text: string;
  addedLines: number;
  removedLines: number;
  /** True when the full hunk text was capped or the counts-only fallback ran. */
  truncated: boolean;
}

const MAX_DIFF_LINES_PER_SIDE = 2000;
const MAX_DIFF_OUTPUT_LINES = 600;
const CONTEXT = 3;

function splitLines(s: string): string[] {
  if (s === "") return [];
  const lines = s.split("\n");
  if (lines[lines.length - 1] === "") lines.pop(); // trailing newline is not an extra line
  return lines;
}

type Op = { kind: "same" | "add" | "del"; line: string; oldNo: number; newNo: number };

export function diffText(path: string, before: string | null, after: string): DiffResult {
  const oldLines = before === null ? [] : splitLines(before);
  const newLines = splitLines(after);
  const header = [`--- ${before === null ? "/dev/null" : `a/${path}`}`, `+++ b/${path}`];

  if (oldLines.length > MAX_DIFF_LINES_PER_SIDE || newLines.length > MAX_DIFF_LINES_PER_SIDE) {
    // Counts-only fallback: multiset line difference, honestly labelled.
    const counts = new Map<string, number>();
    for (const l of oldLines) counts.set(l, (counts.get(l) ?? 0) + 1);
    let added = 0;
    for (const l of newLines) {
      const c = counts.get(l) ?? 0;
      if (c > 0) counts.set(l, c - 1);
      else added++;
    }
    let removed = 0;
    for (const c of counts.values()) removed += c;
    return {
      text: [...header, `@@ large file: +${added} -${removed} lines (full diff omitted) @@`].join("\n"),
      addedLines: added,
      removedLines: removed,
      truncated: true,
    };
  }

  // LCS table.
  const n = oldLines.length;
  const m = newLines.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] =
        oldLines[i] === newLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ kind: "same", line: oldLines[i], oldNo: i + 1, newNo: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: "del", line: oldLines[i], oldNo: i + 1, newNo: j + 1 });
      i++;
    } else {
      ops.push({ kind: "add", line: newLines[j], oldNo: i + 1, newNo: j + 1 });
      j++;
    }
  }
  while (i < n) ops.push({ kind: "del", line: oldLines[i], oldNo: i + 1, newNo: j + 1 }), i++;
  while (j < m) ops.push({ kind: "add", line: newLines[j], oldNo: i + 1, newNo: j + 1 }), j++;

  const addedLines = ops.filter((o) => o.kind === "add").length;
  const removedLines = ops.filter((o) => o.kind === "del").length;
  if (addedLines === 0 && removedLines === 0) {
    return { text: [...header, "@@ no changes @@"].join("\n"), addedLines, removedLines, truncated: false };
  }

  // Hunks: change ops with CONTEXT same-lines around them, merged when close.
  const out: string[] = [...header];
  let truncated = false;
  let idx = 0;
  while (idx < ops.length) {
    const nextChange = ops.findIndex((o, k) => k >= idx && o.kind !== "same");
    if (nextChange === -1) break;
    const start = Math.max(idx, nextChange - CONTEXT);
    let end = nextChange;
    let lastChange = nextChange;
    while (end < ops.length) {
      if (ops[end].kind !== "same") lastChange = end;
      if (end - lastChange > CONTEXT * 2) break;
      end++;
    }
    end = Math.min(ops.length, lastChange + CONTEXT + 1);
    const hunk = ops.slice(start, end);
    const oldCount = hunk.filter((o) => o.kind !== "add").length;
    const newCount = hunk.filter((o) => o.kind !== "del").length;
    out.push(`@@ -${hunk[0].oldNo},${oldCount} +${hunk[0].newNo},${newCount} @@`);
    for (const o of hunk) {
      if (out.length >= MAX_DIFF_OUTPUT_LINES) {
        truncated = true;
        break;
      }
      out.push(`${o.kind === "add" ? "+" : o.kind === "del" ? "-" : " "}${o.line}`);
    }
    if (truncated) {
      out.push(`@@ diff truncated at ${MAX_DIFF_OUTPUT_LINES} lines: +${addedLines} -${removedLines} total @@`);
      break;
    }
    idx = end;
  }
  return { text: out.join("\n"), addedLines, removedLines, truncated };
}

/**
 * Synchronous content fingerprint (FNV-1a, two lanes + length). Used to
 * bind an approval to the exact proposed content and to detect the file
 * changing under a proposal. It is a change detector within one session,
 * NOT a cryptographic receipt — signed receipts are the server/daemon
 * layer's job (DESIGN.md §5.5); nothing here should be presented as one.
 */
export function fingerprint(content: string): string {
  const bytes = new TextEncoder().encode(content);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ bytes.length;
  for (let k = 0; k < bytes.length; k++) {
    h1 = Math.imul(h1 ^ bytes[k], 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ bytes[k], 0x85ebca6b) >>> 0;
    h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
  }
  return `fnv:${bytes.length}:${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}
