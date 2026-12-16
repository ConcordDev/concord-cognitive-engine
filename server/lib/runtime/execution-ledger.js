// server/lib/runtime/execution-ledger.js
//
// Execution-state layer — observed / modified / attempted / verified per mission step.

import crypto from "node:crypto";

function tablesReady(db) {
  try {
    return !!db?.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='runtime_execution_ledger'`).get();
  } catch {
    return false;
  }
}

export function emptyLedger() {
  return {
    observed: [],
    modified: [],
    attempted: [],
    verified: [],
    failed: [],
    invalidated: [],
    pending: [],
    assumptions: [],
    dependencies: [],
    artifacts: [],
  };
}

export function loadLedger(db, missionId, stepIndex) {
  if (!db || !missionId || !tablesReady(db)) return emptyLedger();
  try {
    const row = db.prepare(`
      SELECT ledger_json FROM runtime_execution_ledger
      WHERE mission_id = ? AND step_index = ?
      ORDER BY created_at DESC LIMIT 1
    `).get(missionId, stepIndex);
    if (!row?.ledger_json) return emptyLedger();
    const parsed = JSON.parse(row.ledger_json);
    return { ...emptyLedger(), ...parsed };
  } catch {
    return emptyLedger();
  }
}

export function saveLedger(db, missionId, stepIndex, ledger, { tickCount } = {}) {
  if (!db || !missionId || !tablesReady(db)) return { ok: false, reason: "migration_required" };
  try {
    db.prepare(`
      INSERT INTO runtime_execution_ledger (mission_id, step_index, tick_count, ledger_json)
      VALUES (?, ?, ?, ?)
    `).run(missionId, stepIndex, tickCount ?? null, JSON.stringify(ledger));
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e?.message || String(e) };
  }
}

export function recordLedgerEvent(ledger, category, entry) {
  const cat = String(category || "observed");
  const bucket = ledger[cat] || ledger.observed;
  if (!Array.isArray(ledger[cat])) ledger[cat] = bucket;
  ledger[cat].push({ ...entry, at: Math.floor(Date.now() / 1000) });
  if (ledger[cat].length > 50) ledger[cat] = ledger[cat].slice(-50);
  return ledger;
}

export function compactLedgerForContext(ledger) {
  const pick = (arr, n = 5) => (Array.isArray(arr) ? arr.slice(-n) : []);
  return {
    observed: pick(ledger.observed, 8),
    attempted: pick(ledger.attempted, 8),
    verified: pick(ledger.verified, 5),
    failed: pick(ledger.failed, 5),
    pending: pick(ledger.pending, 5),
    assumptions: pick(ledger.assumptions, 5),
    artifactCount: (ledger.artifacts || []).length,
  };
}

export function failureSignature({ tool, reason, workerId } = {}) {
  const raw = `${tool || ""}|${reason || ""}|${workerId || ""}`;
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

// ── Concord Code memory key (CC-MEM-03) ──────────────────────────────
// failureSignature above hashes tool|reason|worker and is too coarse for
// code. codeFailureSignature normalises a code failure so the same bug seen
// on another machine, path or line still lands on the same key: absolute
// paths reduce to a file basename, line/column numbers and other digit runs,
// hex ids and quoted long strings are masked. The error class always stays
// in the key, so a different class is a different signature. Pure; nothing
// reads it live yet (the seed loader and retrieval are later tickets).

const PY_FRAME = /File "([^"]+)", line \d+, in ([\w.<>]+)/g;
const JS_FRAME = /^\s*at\s+(?:(.+?)\s+\()?((?:[a-z]+:\/\/\/?)?[^\s()]+?):\d+(?::\d+)?\)?\s*$/gm;
const INTERNAL_FRAME = /(node_modules|node:internal|^node:|<frozen |\/lib\/python3[\d.]*\/|python\d+\.zip|_pyodide)/;

const baseName = (p) => String(p || "").replace(/\\/g, "/").replace(/[?#].*$/, "").split("/").filter(Boolean).pop() || "";

function maskMessage(msg) {
  return String(msg || "")
    .replace(/(?:[a-z]+:\/\/\/?|[A-Za-z]:\\|~?\/)[^\s'"`(),]*\/([^\s/'"`(),:]+)/g, "$1") // paths/URLs -> basename
    .replace(/:\d+(?::\d+)?\b/g, "")                       // :line:col
    .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\b[0-9a-f]{12,}\b/gi, "<id>")
    .replace(/(["'`])(?:(?!\1).){41,}\1/g, "<str>")       // long quoted values; short identifiers stay
    .replace(/\d+(?:\.\d+)?/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

function topFrame(stack) {
  const s = String(stack || "");
  const frames = [];
  for (const m of s.matchAll(PY_FRAME)) frames.push({ file: m[1], fn: m[2], py: true });
  if (!frames.length) for (const m of s.matchAll(JS_FRAME)) frames.push({ file: m[2], fn: (m[1] || "<anonymous>").replace(/^async\s+/, "") });
  // Python tracebacks list the innermost frame LAST; JS stacks list it first.
  const ordered = frames.length && frames[0].py ? [...frames].reverse() : frames;
  const user = ordered.find((f) => !INTERNAL_FRAME.test(f.file)) || ordered[0];
  return user ? `${user.fn}@${baseName(user.file)}` : "";
}

/**
 * Normalise a code failure into the parts the signature hashes.
 * @param {{ errorClass?: string, message?: string, normalizedMessage?: string,
 *           stack?: string, stackTopFrame?: string, framework?: string,
 *           file?: string, fileGlob?: string }} f
 */
export function normalizeCodeFailure(f = {}) {
  let message = String(f.normalizedMessage ?? f.message ?? "");
  let stack = String(f.stack || "");
  // A Python traceback passed as the message (Pyodide does this): the error is its last line.
  if (/^\s*Traceback \(most recent call last\)/.test(message)) {
    if (!stack) stack = message;
    message = message.trim().split("\n").pop();
  }
  let errorClass = String(f.errorClass || "").trim();
  const lead = /^\s*(?:Uncaught\s+)?([A-Z][\w.]*(?:Error|Exception|Warning|Exit|Interrupt))\s*:\s*/.exec(message)
    || /^\s*(AssertionError)\b\s*/.exec(message);
  if (lead) { if (!errorClass) errorClass = lead[1]; message = message.slice(lead[0].length); }
  if (!errorClass) {
    const inStack = /^\s*([A-Z][\w.]*(?:Error|Exception))\s*:/m.exec(stack);
    errorClass = inStack ? inStack[1] : "Error";
  }
  const file = String(f.fileGlob || "").includes("*") ? String(f.fileGlob) : (f.fileGlob || f.file ? `**/${baseName(f.fileGlob || f.file)}` : "");
  return {
    errorClass: errorClass.split(".").pop(),
    normalizedMessage: maskMessage(message),
    stackTopFrame: f.stackTopFrame ? String(f.stackTopFrame) : topFrame(stack),
    framework: String(f.framework || "").trim().toLowerCase(),
    fileGlob: file.replace(/\d+/g, "<n>"),
  };
}

/** 24-hex key for a code failure (same shape as failureSignature). */
export function codeFailureSignature(f = {}) {
  const n = normalizeCodeFailure(f);
  const raw = `code|${n.errorClass}|${n.normalizedMessage}|${n.stackTopFrame}|${n.framework}|${n.fileGlob}`;
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 24);
}
