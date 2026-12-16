// Concord Code gate per change (CC-PL-12). Runs on the Concord host BEFORE any
// test runs, and runs NO user code:
//   1. pin authored : the change carries the ticket's pin test file;
//   2. typecheck    : the real TypeScript LanguageService, in-process, on the
//                     changed TS/JS files (ts-language-service.js, the same
//                     engine as code.diagnostics / code.build). Imports the
//                     change set does not include are reported, not guessed;
//   3. lint         : a FIXED Concord ruleset on the TypeScript AST. No eslint
//                     is loaded and no config from the member's repo is read or
//                     imported, ever (Dutch Q12: user eslint configs are never
//                     imported on the Concord server).
// The label is honest: "TYPECHECKED, NOT EXECUTED" at best. Execution is
// NOT_EXECUTED until a device receipt arrives, and then DEVICE_EXECUTED.
// Nothing here ever says EXECUTED.

import { createRequire } from "node:module";
import { diagnostics } from "../ts-language-service.js";

export const EXECUTION = Object.freeze({ NOT_EXECUTED: "NOT_EXECUTED", DEVICE_EXECUTED: "DEVICE_EXECUTED" });
export const LABEL = Object.freeze({
  TYPECHECKED: "TYPECHECKED, NOT EXECUTED",
  NOT_CHECKED: "NOT CHECKED, NOT EXECUTED",
  FAILED: "GATE FAILED, NOT EXECUTED",
  DEVICE: "ran on your device",
});
// Missing-module diagnostics: the change set is partial, so these say "not checked", not "broken".
const UNRESOLVED_CODES = new Set([2307, 2792, 7016]);
const TS_LIKE = /\.(m?[jt]sx?|c[jt]s)$/i;
const TEST_FILE = /(\.(test|spec|pin)\.(m?[jt]sx?|c[jt]s)$)|(^|\/)__tests__\/|(^|\/)test_[\w-]+\.py$|_test\.py$/i;

let _ts;
function tsMod() {
  if (_ts !== undefined) return _ts;
  const req = createRequire(import.meta.url);
  _ts = null;
  for (const name of ["typescript5", "typescript"]) {
    try {
      const m = req(name);
      if (typeof m?.createSourceFile === "function") { _ts = m; break; }
    } catch { /* try the next */ }
  }
  return _ts;
}

/** The fixed Concord lint rules. Ids are stable; the set changes only by code review. */
export const LINT_RULES = Object.freeze(["no-debugger", "no-eval", "no-new-function", "no-focused-tests", "no-skipped-pin", "no-conflict-markers"]);

/** Lint one file with the fixed ruleset. Never reads the disk, never loads a config. */
export function lintFile(path, content, { isPin = false } = {}) {
  const problems = [];
  const text = String(content ?? "");
  const push = (rule, line, message) => problems.push({ path, line, rule, message });
  text.split("\n").forEach((l, i) => { if (/^(<{7}|>{7}|={7})( |$)/.test(l)) push("no-conflict-markers", i + 1, "Merge conflict marker."); });
  if (!TS_LIKE.test(path)) return { checked: false, problems };
  const T = tsMod();
  if (!T) return { checked: false, problems, reason: "typescript_unavailable" };
  const sf = T.createSourceFile(path, text, T.ScriptTarget.Latest, true);
  const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const calleeName = (e) => (T.isIdentifier(e) ? e.text : T.isPropertyAccessExpression(e) ? `${calleeName(e.expression)}.${e.name.text}` : "");
  const visit = (n) => {
    if (n.kind === T.SyntaxKind.DebuggerStatement) push("no-debugger", line(n), "debugger statement.");
    if (T.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name === "eval" || name === "globalThis.eval" || name === "window.eval") push("no-eval", line(n), "Calling eval is not allowed: it runs a string as code.");
      if (name === "Function") push("no-new-function", line(n), "The Function constructor builds code from a string.");
      if (/^(describe|it|test|context)\.only$|^(fit|fdescribe)$/.test(name)) push("no-focused-tests", line(n), `${name} leaves other tests unrun.`);
      if (isPin && /^(describe|it|test)\.(skip|todo)$|^(xit|xdescribe|xtest)$/.test(name)) push("no-skipped-pin", line(n), `A pin cannot be skipped (${name}).`);
    }
    if (T.isNewExpression(n) && calleeName(n.expression) === "Function") push("no-new-function", line(n), "The Function constructor builds code from a string.");
    T.forEachChild(n, visit);
  };
  visit(sf);
  return { checked: true, problems };
}

/**
 * Gate one change.
 * @param {{ changed: {path:string, content:string}[], context?: {path:string, content:string}[], pinPath?: string|null }} a
 *   `changed` are the files the fix writes; `context` are unchanged repo files the typecheck may resolve against.
 */
export function gateChange({ changed = [], context = [], pinPath = null } = {}) {
  const files = new Map();
  for (const f of context) if (f?.path) files.set(String(f.path), { content: String(f.content ?? "") });
  for (const f of changed) if (f?.path) files.set(String(f.path), { content: String(f.content ?? "") });
  const paths = changed.map((f) => String(f?.path || "")).filter(Boolean);

  // 1. pin authored
  const pinFiles = pinPath ? paths.filter((p) => p === pinPath) : paths.filter((p) => TEST_FILE.test(p));
  const pin = { ok: pinFiles.length > 0, files: pinFiles, ...(pinFiles.length ? {} : { reason: pinPath ? "pin_missing" : "no_test_file" }) };

  // 2. typecheck
  const typecheck = { checked: [], notChecked: [], errors: [], unresolvedImports: 0 };
  for (const p of paths) {
    if (!TS_LIKE.test(p)) { typecheck.notChecked.push({ path: p, why: "no_host_checker_for_this_language" }); continue; }
    const d = diagnostics(files, p);
    if (!d) { typecheck.notChecked.push({ path: p, why: "typescript_unavailable" }); continue; }
    typecheck.checked.push(p);
    for (const pr of d.problems) {
      const code = Number(/ts\((\d+)\)/.exec(pr.rule || "")?.[1]);
      if (UNRESOLVED_CODES.has(code)) { typecheck.unresolvedImports += 1; continue; }
      if (pr.severity === "error") typecheck.errors.push(pr);
    }
  }
  typecheck.ok = typecheck.errors.length === 0;

  // 3. lint
  const lint = { rules: LINT_RULES, problems: [], checked: [] };
  for (const p of paths) {
    const r = lintFile(p, files.get(p).content, { isPin: pinFiles.includes(p) });
    if (r.checked) lint.checked.push(p);
    lint.problems.push(...r.problems);
  }
  lint.ok = lint.problems.length === 0;

  const ok = pin.ok && typecheck.ok && lint.ok;
  const anyChecked = typecheck.checked.length > 0;
  const label = !ok ? LABEL.FAILED : anyChecked ? LABEL.TYPECHECKED : LABEL.NOT_CHECKED;
  return { ok, label, execution: EXECUTION.NOT_EXECUTED, checks: { pin, typecheck, lint } };
}

/**
 * Attach a device receipt. Only a client-attested DEVICE_EXECUTED receipt whose
 * pin held (failed on pristine, passed on the fix) moves execution off
 * NOT_EXECUTED, and then only to DEVICE_EXECUTED. Anything else is ignored.
 */
export function withDeviceReceipt(gate, receipt) {
  const pristine = receipt?.pristine;
  const fixed = receipt?.fixed;
  const held = receipt?.execution === EXECUTION.DEVICE_EXECUTED && receipt?.holds === true
    && pristine?.ran && fixed?.ran && pristine.failed > 0 && fixed.failed === 0 && fixed.total > 0;
  if (!gate?.ok || !held) return { ...gate, execution: EXECUTION.NOT_EXECUTED, receipt: null, ...(receipt ? { receiptRefused: true } : {}) };
  return { ...gate, execution: EXECUTION.DEVICE_EXECUTED, label: `${gate.label === LABEL.TYPECHECKED ? "TYPECHECKED" : "NOT TYPECHECKED"}, ${LABEL.DEVICE}`, receipt: { execution: EXECUTION.DEVICE_EXECUTED, attestedBy: "client" } };
}
