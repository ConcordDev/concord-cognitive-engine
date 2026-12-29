// server/lib/proof-gate.js
//
// Formal-proof gate — the SOUND layer for reason.verify, borrowed from MOTO's
// "only store what the checker accepts" discipline and wired onto the
// subconscious brain (the autonomous formaliser) + Z3 (the SMT checker).
//
// reason.verify already does two things well:
//   • a deterministic citation-resolution floor (catches fabricated citations)
//   • a multi-brain COUNCIL judge (semantic "do these sources support this?")
// Both are *semantic* — a confident LLM can still be wrong. This file adds the
// missing third layer for the one slice where soundness is achievable:
// mathematical / logical claims. For those, we don't ask a brain "is this true?"
// — we ask Z3.
//
// Flow (all three steps are cheap-gated so non-math claims cost nothing):
//   1. classifyAmenable(claim)   — deterministic heuristic: does this LOOK like a
//      math/logic statement worth formalising? Pure regex, no brain, no Z3.
//   2. formaliseClaim(claim)     — the subconscious brain translates the claim into
//      SMT-LIB that asserts the NEGATION of the claim (prove-by-refutation).
//   3. runZ3(smtlib)             — Z3 checks: `unsat` ⇒ the negation is impossible
//      ⇒ the claim is VALID (proven); `sat` ⇒ the negation has a model ⇒ the claim
//      is REFUTED (and the model is a counterexample); `unknown`/timeout ⇒ inconclusive.
//
// HONESTY (encoded, not aspirational):
//   • Z3's verdict is SOUND *relative to the formalisation*. The NL→SMT step is
//     brain-dependent, so a "proven" verdict means "the SMT the subconscious brain
//     produced was machine-checked valid" — the emitted `smt` is returned so a human
//     can audit the translation. This is exactly MOTO's Lean caveat ("view with
//     scrutiny"), made explicit.
//   • If Z3 is not installed, the gate returns verdict:"unavailable" and changes
//     NOTHING about the existing citation/council verdict — pure graceful
//     degradation, identical to the council-offline path. Ships safely with no Z3.
//   • Every checker call is injectable (z3Runner / brainFn) so the whole gate is
//     deterministically testable offline — mirrors the connectorFetch fetchImpl seam.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import logger from "../logger.js";

const DEFAULT_TIMEOUT_MS = 8000;
const SMT_MAX_BYTES = 20_000; // a formalisation larger than this is almost certainly garbage

// ── 1. Amenability heuristic (deterministic, cheap) ──────────────────────────
// We only spend a brain call + Z3 run on claims that read as math/logic. The
// heuristic is intentionally conservative: false-negatives (skipping a provable
// claim) just fall back to the council; false-positives waste one gated call.
const AMENABLE_SIGNALS = [
  { key: "comparison", re: /[<>]=?|≤|≥|≠|\bequals?\b|=/ },
  { key: "quantifier", re: /\b(for all|for every|there exists|for any|forall|exists)\b/i },
  { key: "arithmetic", re: /\b\d+\s*[+\-*/^]\s*\d+\b|\b(sum|product|divisible|modulo|remainder)\b/i },
  { key: "number_theory", re: /\b(prime|even|odd|integer|natural number|rational|divides|gcd|factorial)\b/i },
  { key: "logic", re: /\b(implies|if and only if|iff|therefore|contradiction|tautolog)/i },
  { key: "algebra", re: /\b(polynomial|inequality|equation|root|monoton|convex|continuous)\b/i },
  { key: "set", re: /\b(subset|superset|union|intersection|cardinality|element of)\b/i },
];

// A claim that is mostly prose with none of the structural signals is not worth
// formalising. Require at least one signal AND a comparison/quantifier/logic anchor
// (the things SMT can actually express) — otherwise it's "soft" math talk.
const ANCHOR_KEYS = new Set(["comparison", "quantifier", "logic", "arithmetic"]);

export function classifyAmenable(claim) {
  const text = String(claim || "").trim();
  if (!text || text.length < 3) return { amenable: false, signals: [], reason: "empty" };
  if (text.length > 2000) return { amenable: false, signals: [], reason: "too_long" };
  const signals = AMENABLE_SIGNALS.filter((s) => s.re.test(text)).map((s) => s.key);
  const hasAnchor = signals.some((k) => ANCHOR_KEYS.has(k));
  const amenable = signals.length > 0 && hasAnchor;
  return { amenable, signals, reason: amenable ? "ok" : "no_formalisable_structure" };
}

// ── 2. SMT extraction from brain output ──────────────────────────────────────
// The brain is asked for a fenced ```smt block; be liberal in what we accept
// (```smt / ```smt2 / ```lisp / ```scheme) and fall back to grabbing the balanced
// S-expression region that contains a (check-sat).
// ── SMT script validation (injection-proofing) ─────────────────────────────
// A formalisation is data, never a program: only an allowlist of top-level
// SMT-LIB commands may appear, exactly one (check-sat) and it must be last,
// and no command that prints, mutates checker state, or reads a model may
// appear at any depth. Without this, `(echo "unsat")` before a satisfiable
// negation spoofs the verdict word, and push/pop or a second check-sat
// changes which assertion set the verdict describes.
const SMT_ALLOWED_COMMANDS = new Set([
  "set-logic", "declare-const", "declare-fun", "declare-sort",
  "define-fun", "define-sort", "assert", "check-sat",
]);
const SMT_FORBIDDEN_HEADS = new Set([
  "echo", "push", "pop", "reset", "reset-assertions", "exit", "get-model",
  "get-value", "get-proof", "get-unsat-core", "get-assertions", "get-info",
  "get-option", "set-option", "set-info", "check-sat-assuming",
]);

// Tokenise SMT-LIB exactly as the checker does, so the validator and
// Z3 can never disagree about where a command starts. The lexicon is
// the SMT-LIB one, not JavaScript's:
//   • whitespace is space, tab, CR and LF only — a form feed, NBSP or
//     BOM that JS /\s/ skips is not a token separator to the checker,
//     so it is rejected rather than skipped;
//   • a comment ends at the first line-breaking character, CR or LF
//     alike — reading past a bare CR hid commands from the validator
//     that the checker executed;
//   • strings escape a quote by doubling it ("a""b"); a backslash is
//     an ordinary character and never escapes the closing quote —
//     treating \" as an escape let push/assert/pop hide inside what
//     this parser read as one string while Z3 executed them;
//   • quoted symbols hold no backslash at all (there is no escape
//     inside the bars): |a\|b| is not one symbol to the checker;
//   • strings and quoted symbols hold printable ASCII plus tab/CR/LF
//     only — control and non-ASCII characters are rejected, as the
//     standard's lexicon is ASCII;
//   • atoms end at SMT whitespace, parens, ;, " or | (so echo"unsat"
//     and echo|unsat| tokenise with echo as the head, as Z3 reads
//     them) and must be a numeral, decimal, #x/#b literal, :keyword,
//     or a simple symbol — anything else (a:b, 1#2, foo\bar) is
//     rejected rather than guessed at.
// Returns nested arrays / atom strings, or null on invalid input.
const SMT_SIMPLE_SYMBOL = /^[A-Za-z~!@$%^&*_+=<>.?/-][A-Za-z0-9~!@$%^&*_+=<>.?/-]*$/;
function isSmtAtom(atom) {
  if (/^(0|[1-9][0-9]*)$/.test(atom)) return true;
  if (/^(0|[1-9][0-9]*)\.[0-9]+$/.test(atom)) return true;
  if (/^#x[0-9a-fA-F]+$/.test(atom) || /^#b[01]+$/.test(atom)) return true;
  if (atom.startsWith(":")) return SMT_SIMPLE_SYMBOL.test(atom.slice(1));
  return SMT_SIMPLE_SYMBOL.test(atom);
}

const SMT_MAX_DEPTH = 512;
const isSmtWhitespace = (c) => c === " " || c === "\t" || c === "\r" || c === "\n";
// Printable ASCII (space..tilde) plus tab/CR/LF: the only characters
// a string literal or quoted symbol may hold.
const isSmtPrintable = (c) => {
  const code = c.charCodeAt(0);
  return (code >= 0x20 && code <= 0x7e) || c === "\t" || c === "\r" || c === "\n";
};
const smtTrim = (text) => String(text || "").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

function parseSexprs(text) {
  const roots = [];
  const stack = [roots];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (isSmtWhitespace(c)) { i += 1; continue; }
    if (c === ";") {
      // A comment ends at the first line-breaking character, CR or LF.
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") {
        if (!isSmtPrintable(text[i])) return null;
        i += 1;
      }
      continue;
    }
    if (c === "(") {
      if (stack.length > SMT_MAX_DEPTH) return null;
      const node = []; stack[stack.length - 1].push(node); stack.push(node); i += 1; continue;
    }
    if (c === ")") { if (stack.length === 1) return null; stack.pop(); i += 1; continue; }
    if (c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= text.length) return null;
        if (text[j] === '"') {
          if (text[j + 1] === '"') { j += 2; continue; } // doubled quote: literal
          break;
        }
        if (!isSmtPrintable(text[j])) return null;
        j += 1;
      }
      stack[stack.length - 1].push(text.slice(i, j + 1)); i = j + 1; continue;
    }
    if (c === "|") {
      let j = i + 1;
      for (;;) {
        if (j >= text.length) return null;
        const ch = text[j];
        if (ch === "|") break;
        // No escape inside the bars: a backslash ends the symbol's
        // validity, it does not quote the next character.
        if (ch === "\\" || !isSmtPrintable(ch)) return null;
        j += 1;
      }
      stack[stack.length - 1].push(text.slice(i, j + 1)); i = j + 1; continue;
    }
    let j = i;
    while (j < text.length && !isSmtWhitespace(text[j]) && !"();\"|".includes(text[j])) j += 1;
    const atom = text.slice(i, j);
    if (!isSmtAtom(atom)) return null;
    stack[stack.length - 1].push(atom); i = j;
  }
  return stack.length === 1 ? roots : null;
}

function hasForbiddenHead(node) {
  if (!Array.isArray(node)) return false;
  // Commands are not terms: no command head (allowed or forbidden) may
  // nest inside another command.
  if (typeof node[0] === "string"
    && (SMT_FORBIDDEN_HEADS.has(node[0]) || SMT_ALLOWED_COMMANDS.has(node[0]))) return true;
  return node.some(hasForbiddenHead);
}

/**
 * Validate an SMT-LIB formalisation script. Returns { ok, reason }.
 * Requires at least one assert, only allowlisted top-level commands, and
 * at most one (check-sat), which must be the final command.
 */
export function validateSmt(smt) {
  const body = smtTrim(smt);
  if (!body) return { ok: false, reason: "empty" };
  if (body.length > SMT_MAX_BYTES) return { ok: false, reason: "too_large" };
  const forms = parseSexprs(body);
  if (!forms || !forms.length) return { ok: false, reason: "unbalanced" };
  let asserts = 0;
  let checkSats = 0;
  for (let idx = 0; idx < forms.length; idx += 1) {
    const form = forms[idx];
    if (!Array.isArray(form) || typeof form[0] !== "string") {
      return { ok: false, reason: "not_a_command" };
    }
    if (!SMT_ALLOWED_COMMANDS.has(form[0])) return { ok: false, reason: `command_not_allowed:${form[0]}` };
    if (form.slice(1).some(hasForbiddenHead)) return { ok: false, reason: "forbidden_command" };
    if (form[0] === "assert") asserts += 1;
    if (form[0] === "check-sat") {
      checkSats += 1;
      if (form.length !== 1) return { ok: false, reason: "check_sat_args" };
      if (idx !== forms.length - 1) return { ok: false, reason: "check_sat_not_last" };
    }
  }
  if (checkSats > 1) return { ok: false, reason: "multiple_check_sat" };
  if (!asserts) return { ok: false, reason: "no_assert" };
  return { ok: true, reason: null, hasCheckSat: checkSats === 1 };
}

export function extractSmt(text) {
  const raw = String(text || "");
  const fence = raw.match(/```(?:smt2?|lisp|scheme|z3)?\s*([\s\S]*?)```/i);
  let body = (fence ? fence[1] : raw).trim();
  if (!body || body.length > SMT_MAX_BYTES) return null;
  // The whole fenced body must be the script: anything before the first
  // command or after check-sat is rejected by validateSmt, never sliced
  // away (slicing is what let an injected echo hide).
  const v = validateSmt(body);
  if (!v.ok) return null;
  if (!v.hasCheckSat) body += "\n(check-sat)"; // brain forgot it but gave assertions
  return body;
}

// ── 3. Z3 runner (injectable; degrades to unavailable) ───────────────────────
function locateZ3() {
  return process.env.CONCORD_Z3_PATH || process.env.Z3_PATH || "z3";
}

/**
 * Run an SMT-LIB script through Z3. Returns { available, result, raw }.
 * result ∈ "sat" | "unsat" | "unknown" | null. available:false ⇒ no Z3 binary.
 * Injectable for tests via opts.runner(smtlib) → { available, result, raw }.
 */
// Parse checker stdout strictly: the first non-empty line must be exactly
// the verdict word, no error forms anywhere, and no second verdict line
// (a model may follow sat only when the script asked for one). Anything
// else is inconclusive — never scan for the first verdict-looking word,
// which an echoed string could spoof.
export function parseZ3Output(out, { expectModel = false } = {}) {
  const text = String(out || "");
  if (/\(error\b/.test(text)) return null;
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length || !/^(sat|unsat|unknown)$/.test(lines[0])) return null;
  const rest = lines.slice(1);
  if (rest.some((l) => /^(sat|unsat|unknown)$/.test(l))) return null;
  if (rest.length && !expectModel) return null;
  return lines[0];
}

export async function runZ3(smtlib, opts = {}) {
  const expectModel = /\(\s*get-model\s*\)/.test(String(smtlib || ""));
  if (typeof opts.runner === "function") {
    try {
      const r = await opts.runner(smtlib);
      if (!r || r.available !== true) return { available: false, result: null, raw: String(r?.raw || "") };
      let result = ["sat", "unsat", "unknown"].includes(r.result) ? r.result : null;
      // A structured result that contradicts its own raw output is not
      // evidence: raw must parse to the same verdict when present.
      if (result && typeof r.raw === "string" && r.raw.trim()) {
        if (parseZ3Output(r.raw, { expectModel }) !== result) result = null;
      }
      return { available: true, result, raw: String(r.raw || ""), timedOut: r.timedOut === true };
    } catch (e) { return { available: false, result: null, raw: String(e?.message || e) }; }
  }
  const z3 = opts.z3Path || locateZ3();
  const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    let child;
    try {
      child = execFile(
        z3,
        ["-in", `-T:${Math.ceil(timeoutMs / 1000)}`],
        { timeout: timeoutMs, maxBuffer: 1_000_000 },
        (err, stdout, stderr) => {
          const out = String(stdout || "");
          // ENOENT ⇒ no binary ⇒ unavailable (the safe-degrade path).
          if (err && (err.code === "ENOENT" || /ENOENT|not found/i.test(String(err.message)))) {
            return resolve({ available: false, result: null, raw: String(stderr || err.message) });
          }
          if (err && (err.killed || err.signal)) {
            return resolve({ available: true, result: null, timedOut: true, raw: out.trim() || "timeout" });
          }
          if (err) {
            return resolve({ available: true, result: null, raw: out.trim() || String(stderr || err.message) });
          }
          resolve({ available: true, result: parseZ3Output(out, { expectModel }), raw: out.trim() || String(stderr || "") });
        },
      );
    } catch (e) {
      resolve({ available: false, result: null, raw: String(e?.message || e) });
      return;
    }
    // z3 missing or exiting early turns the write into an async EPIPE 'error'
    // event, which try/catch can't catch and which would crash the process.
    try { child.stdin?.on("error", () => { /* reported by the execFile callback */ }); } catch { /* no stdin */ }
    try { child.stdin.write(String(smtlib || "")); child.stdin.end(); } catch { /* execFile error already handled */ }
  });
}

const FORMALISE_SYSTEM =
  "You are a formal-methods translator. Convert the user's mathematical claim into " +
  "an SMT-LIB 2 script that PROVES IT BY REFUTATION: declare the needed sorts/consts, " +
  "then ASSERT THE NEGATION of the claim, and end with (check-sat). If Z3 returns " +
  "unsat the claim is valid. Use (set-logic ...) when helpful. Output ONLY a single " +
  "```smt code block — no prose. If the claim cannot be faithfully formalised in " +
  "SMT-LIB, output exactly ```smt\\n; UNFORMALISABLE\\n```.";

/**
 * Ask the subconscious brain to formalise a claim into refutation-style SMT-LIB.
 * Injectable via opts.brainFn(messages) → { ok, text }. Returns { smt, raw } | null.
 */
export async function formaliseClaim(claim, opts = {}) {
  const messages = [
    { role: "system", content: FORMALISE_SYSTEM },
    { role: "user", content: `Claim: "${String(claim || "").trim()}"` },
  ];
  let text = "";
  try {
    if (typeof opts.brainFn === "function") {
      const r = await opts.brainFn(messages);
      text = String(r?.text ?? r ?? "");
    } else {
      return null; // no brain wired ⇒ caller degrades
    }
  } catch (e) {
    try { logger.debug?.("proof-gate", "formalise_failed", { error: e?.message }); } catch { /* ignore */ }
    return { smt: null, raw: "", reason: "brain_error" };
  }
  if (/;\s*UNFORMALISABLE/i.test(text)) return { smt: null, raw: text, unformalisable: true, reason: "explicit_unformalisable" };
  if (!text.trim()) return { smt: null, raw: text, reason: "empty_output" };
  const smt = extractSmt(text);
  // Empty/garbage/injected output is a failed attempt, not a property of
  // the claim: only the explicit marker is unformalisable. The rest is
  // retryable so a later run can formalise it.
  return smt ? { smt, raw: text } : { smt: null, raw: text, reason: "invalid_formalisation" };
}

// ── Prepared formalisation (no model call) ───────────────────────────────────
// A caller that already holds SMT-LIB asserting the negation of a claim can
// pass it straight to the checker. The exact script is echoed back as
// `formalisation` so the verdict stays auditable against what was checked.
export function normalisePreparedSmt(smt) {
  const body = smtTrim(smt);
  const v = validateSmt(body);
  if (!v.ok) return null;
  return v.hasCheckSat ? body : `${body}\n(check-sat)`;
}

/**
 * Is this text a real counterexample model for `smt` — one
 * parenthesised list of define-fun entries that define exactly the
 * names the script declares, with the declared argument and result
 * sorts, and no command heads in any body? A model defining some
 * other name, the wrong sort, or only some of the declarations is
 * junk, however define-fun-shaped: trusting it let a planted state
 * record "refute" a claim with a model of nothing in the script.
 * Definitions the script itself made (define-fun / define-sort) may
 * also appear, matching their declared sorts, since the checker
 * echoes them; undeclared names may not. `()` is a model only when
 * the script declares nothing.
 *
 * This is a consistency check, not a re-proof: it does not verify
 * that the model satisfies the assertions. That is the trust
 * boundary of a cached verdict — see docs/SCRUTINY.md.
 */
function symbolName(token) {
  if (typeof token !== "string" || !token) return null;
  if (token.startsWith("|") && token.endsWith("|") && token.length >= 2) {
    return token.slice(1, -1);
  }
  return token.startsWith('"') ? null : token;
}

function normaliseSexpr(node) {
  if (Array.isArray(node)) return node.map(normaliseSexpr);
  const name = symbolName(node);
  return name === null ? node : name;
}

const sameSexpr = (a, b) => JSON.stringify(normaliseSexpr(a)) === JSON.stringify(normaliseSexpr(b));

export function isCounterexampleModel(model, smt = null) {
  if (typeof model !== "string" || !model.trim() || /\(error\b/.test(model)) return false;
  const forms = parseSexprs(model.trim());
  if (!forms || forms.length !== 1 || !Array.isArray(forms[0])) return false;
  const entries = forms[0];

  // Declared names and sorts from the script, when one is given.
  let required = null; // name -> { argSorts, resultSort }
  let optional = new Map();
  let declaredSorts = new Set();
  if (typeof smt === "string") {
    const script = parseSexprs(smt);
    if (!script) return false;
    required = new Map();
    for (const form of script) {
      if (!Array.isArray(form)) continue;
      if (form[0] === "declare-const") {
        const name = symbolName(form[1]);
        if (!name || form.length !== 3) return false;
        required.set(name, { argSorts: [], resultSort: form[2] });
      } else if (form[0] === "declare-fun") {
        const name = symbolName(form[1]);
        if (!name || form.length !== 4 || !Array.isArray(form[2])) return false;
        required.set(name, { argSorts: form[2], resultSort: form[3] });
      } else if (form[0] === "define-fun") {
        const name = symbolName(form[1]);
        if (name && form.length === 5 && Array.isArray(form[2])
          && form[2].every((a) => Array.isArray(a) && a.length === 2)) {
          optional.set(name, { argSorts: form[2].map((a) => a[1]), resultSort: form[3] });
        }
      } else if (form[0] === "declare-sort" || form[0] === "define-sort") {
        const name = symbolName(form[1]);
        if (name) declaredSorts.add(name);
      }
    }
  }

  const seen = new Set();
  let defines = 0;
  for (const entry of entries) {
    if (!Array.isArray(entry)) return false;
    if (entry[0] === "define-sort") {
      // The checker may echo a sort definition for a declared sort.
      const name = symbolName(entry[1]);
      if (!name || seen.has(name) || entry.length !== 4 || !Array.isArray(entry[2])) return false;
      if (required && !declaredSorts.has(name)) return false;
      if (hasForbiddenHead(entry[3])) return false;
      seen.add(name);
      continue;
    }
    if (entry[0] !== "define-fun" || entry.length !== 5) return false;
    const name = symbolName(entry[1]);
    if (!name || seen.has(name) || !Array.isArray(entry[2])) return false;
    seen.add(name);
    defines += 1;
    for (const arg of entry[2]) {
      if (!Array.isArray(arg) || arg.length !== 2 || !symbolName(arg[0])) return false;
    }
    if (hasForbiddenHead(entry[4])) return false;
    if (required) {
      const decl = required.get(name) || optional.get(name);
      if (!decl) return false; // defines a name the script never declared
      if (entry[2].length !== decl.argSorts.length) return false;
      if (!entry[2].every((arg, i) => sameSexpr(arg[1], decl.argSorts[i]))) return false;
      if (!sameSexpr(entry[3], decl.resultSort)) return false;
    }
  }
  if (required) {
    for (const name of required.keys()) if (!seen.has(name)) return false;
    return true;
  }
  return defines > 0;
}

async function fetchCounterexample(smt, opts) {
  // Second run only after `sat`: appending (get-model) to the first run would
  // make an `unsat` script end in a checker error. The model of the negated
  // claim is the counterexample; keep it verbatim. A sat verdict with no
  // real model is not a refutation anyone can audit, so return null and
  // let the caller degrade to unknown.
  const z = await runZ3(`${smt}\n(get-model)`, { runner: opts.z3Runner, z3Path: opts.z3Path, timeoutMs: opts.timeoutMs });
  if (!z.available || z.result !== "sat") return null;
  const raw = String(z.raw || "").trim();
  const model = raw.replace(/^sat\b\s*/i, "").trim();
  return isCounterexampleModel(model, smt) ? model : null;
}

/**
 * Check a prepared SMT-LIB formalisation (negation asserted) with no model
 * call. Same verdict vocabulary as proveClaim.
 */
export async function provePreparedSmt(smt, opts = {}) {
  return proveClaim({ ...opts, claim: opts.claim || "", smt, useLean: opts.useLean === true });
}

// ── Orchestrator ─────────────────────────────────────────────────────────────
// verdicts: proven | refuted | unknown | not_amenable | unformalisable | unavailable
/**
 * @param {{ claim:string, smt?:string, brainFn?:Function, z3Runner?:Function,
 *           z3Path?:string, timeoutMs?:number }} opts
 * `smt` (alias `preparedSmt` / `formalisation`) is a prepared formalisation:
 * it is checked directly, with no amenability gate and no model call.
 */
export async function proveClaim(opts = {}) {
  const claim = String(opts.claim || "").trim();
  const preparedRaw = opts.smt ?? opts.preparedSmt ?? opts.formalisation ?? null;
  // cost: brain call 5, each checker run 1 (probe, check, get-model, lean).
  // Every spend is counted so batch caps bound real work, including the
  // second z3 run for a counterexample and the Lean escalation brain.
  const out = { attempted: false, amenable: false, verdict: "not_amenable", reason: null, result: null, smt: null, formalisation: null, counterexample: null, engine: null, signals: [], z3Available: null, cost: 0, checkerRuns: 0, brainCalls: 0 };
  const spendChecker = () => { out.checkerRuns += 1; out.cost += 1; };
  const spendBrain = () => { out.brainCalls += 1; out.cost += 5; };

  let smt = null;
  if (preparedRaw != null) {
    smt = normalisePreparedSmt(preparedRaw);
    out.amenable = true;
    if (!smt) { out.verdict = "unknown"; out.reason = "invalid_formalisation"; return out; }
  } else {
    const cls = classifyAmenable(claim);
    out.amenable = cls.amenable;
    out.signals = cls.signals;
    if (!cls.amenable) { out.reason = cls.reason; return out; }

    // Check Z3 availability BEFORE spending a brain call — a quick (check-sat) on a
    // trivial script tells us whether the binary exists without a real proof.
    spendChecker();
    const probe = await runZ3("(check-sat)", { runner: opts.z3Runner, z3Path: opts.z3Path, timeoutMs: 2000 });
    out.z3Available = probe.available === true;
    if (!out.z3Available) { out.verdict = "unavailable"; out.reason = "checker_unavailable"; return out; }
    if (probe.result !== "sat") { out.verdict = "unknown"; out.reason = probe.timedOut ? "checker_timeout" : "checker_error"; return out; }

    out.attempted = true;
    if (typeof opts.brainFn === "function") spendBrain();
    const f = await formaliseClaim(claim, { brainFn: opts.brainFn });
    if (!f) { out.verdict = "unavailable"; out.reason = "formalisation_unavailable"; return out; } // no brain wired
    if (f.unformalisable) { out.verdict = "unformalisable"; out.reason = "explicit_unformalisable"; return out; }
    if (!f.smt) { out.verdict = "unavailable"; out.reason = f.reason || "formalisation_unavailable"; return out; }
    smt = f.smt;
  }
  out.attempted = true;
  out.smt = smt;
  out.formalisation = smt;
  out.engine = "z3";

  spendChecker();
  const z = await runZ3(smt, { runner: opts.z3Runner, z3Path: opts.z3Path, timeoutMs: opts.timeoutMs });
  out.z3Available = z.available === true;
  if (!out.z3Available) { out.verdict = "unavailable"; out.reason = "checker_unavailable"; out.z3Raw = z.raw; return out; }
  out.result = z.result;
  out.z3Raw = z.raw;
  if (z.result === "unsat") { out.verdict = "proven"; out.verifier = "z3"; return out; }   // negation impossible ⇒ claim valid
  if (z.result === "sat") {
    spendChecker();
    out.counterexample = await fetchCounterexample(smt, opts);
    if (!out.counterexample) {
      // Sat with no auditable model is inconclusive, never a refutation.
      out.verdict = "unknown"; out.verifier = "z3"; out.reason = "counterexample_unavailable";
      return out;
    }
    out.verdict = "refuted"; out.verifier = "z3";     // negation has a model ⇒ counterexample
    return out;
  }
  if (z.result !== "unknown") {
    out.verdict = "unknown"; out.verifier = "z3";
    out.reason = z.timedOut ? "checker_timeout" : "checker_error";
    return out;
  }

  // Z3 said UNKNOWN — first-order SMT can't settle it (induction, higher-order,
  // nonlinear). Escalate to Lean 4, which CAN express those, as a deeper fallback.
  // Lean only ever upgrades unknown→proven (a failed Lean proof attempt is NOT a
  // disproof, so it never produces "refuted"). No-op when Lean isn't installed.
  out.verdict = "unknown"; out.verifier = "z3"; out.reason = "checker_unknown";
  if (opts.useLean !== false && claim && typeof opts.brainFn === "function") {
    spendBrain();
    const lean = await tryLean(claim, opts);
    if (lean?.attempted) spendChecker(); // the lean type-check run
    if (lean) {
      out.lean = { attempted: lean.attempted === true, available: lean.available, source: lean.source || null };
      if (lean.verdict === "proven") { out.verdict = "proven"; out.reason = null; out.verifier = "lean"; out.engine = "lean"; out.formalisation = lean.source || smt; }
    }
  }
  return out;
}

// ── Lean 4 path (deeper checker for what SMT can't express) ──────────────────
// Lean's model differs from Z3's: the brain must produce a theorem STATEMENT *and*
// a PROOF; if `lean` type-checks the file, the theorem is proven. A non-compiling
// file is inconclusive (a bad proof attempt), never a disproof.
const LEAN_SYSTEM =
  "You are a Lean 4 theorem prover. Write a SELF-CONTAINED Lean 4 file that states " +
  "the user's claim as a `theorem` and PROVES it (prefer core/Init + tactics like " +
  "simp, omega, decide, induction; avoid Mathlib imports unless unavoidable). Output " +
  "ONLY a single ```lean code block — no prose. If you cannot prove it, output " +
  "exactly ```lean\\n-- UNPROVABLE\\n```.";

export function extractLean(text) {
  const raw = String(text || "");
  const fence = raw.match(/```(?:lean4?|lean)?\s*([\s\S]*?)```/i);
  let body = (fence ? fence[1] : raw).trim();
  if (!body || body.length > SMT_MAX_BYTES) return null;
  if (/--\s*UNPROVABLE/i.test(body)) return null;
  if (!/\btheorem\b|\bexample\b|\blemma\b/.test(body)) return null;
  if (/\b(sorry|admit|axiom)\b/.test(body)) return null;
  return body;
}

function locateLean() {
  return process.env.CONCORD_LEAN_PATH || process.env.LEAN_PATH || "lean";
}

/**
 * Type-check a Lean 4 source. Returns { available, ok, raw }. available:false ⇒
 * no `lean` binary. ok:true ⇒ the file (theorem + proof) type-checks. Injectable
 * via opts.runner(source) → { available, ok, raw }.
 */
export async function runLean(source, opts = {}) {
  if (typeof opts.runner === "function") {
    try { return await opts.runner(source); }
    catch (e) { return { available: false, ok: false, raw: String(e?.message || e) }; }
  }
  // Source policy first (no sorry/admit/axiom/IO), then the pod's Lean+Mathlib service when one is
  // configured (CONCORD_LEAN_URL) or no local binary exists; the local `lean` below is the fallback.
  {
    const { leanSourceIssues } = await import("./lean-service/policy.js");
    const issues = leanSourceIssues(source);
    if (issues.length) return { available: true, ok: false, raw: `rejected: ${issues.join("; ")}` };
    if (opts.useRemote !== false && (process.env.CONCORD_LEAN_URL || !opts.leanPath)) {
      const { checkLean } = await import("./verify-gate/lean-client.js");
      const r = await checkLean(source, { timeoutS: Math.ceil((opts.timeoutMs || 20000) / 1000) });
      if (r.status === "verified") return { available: true, ok: true, raw: "verified by the pod's Lean service" };
      if (r.status === "failed") return { available: true, ok: false, raw: (r.errors || []).join("\n") };
      if (r.status === "rejected") return { available: true, ok: false, raw: `rejected: ${(r.rejected || []).join("; ")}` };
      // pending: the service is not reachable; fall through to a local binary if there is one
    }
  }
  const lean = opts.leanPath || locateLean();
  const timeoutMs = opts.timeoutMs || 20000; // Lean elaboration is slower than SMT
  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(), "concord-lean-"));
    const file = join(dir, "Claim.lean");
    await writeFile(file, String(source || ""), "utf8");
    return await new Promise((resolve) => {
      execFile(lean, [file], { timeout: timeoutMs, maxBuffer: 1_000_000 }, (err, stdout, stderr) => {
        const raw = `${stdout || ""}${stderr || ""}`.trim();
        if (err && (err.code === "ENOENT" || /ENOENT|not found/i.test(String(err.message)))) {
          resolve({ available: false, ok: false, raw });
          return;
        }
        // lean exits 0 with no "error:" diagnostics when the proof type-checks.
        const ok = !err && !/error:/i.test(raw) && !/sorry|admit/i.test(raw);
        resolve({ available: true, ok, raw });
      });
    });
  } catch (e) {
    return { available: false, ok: false, raw: String(e?.message || e) };
  } finally {
    if (dir) { try { await rm(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  }
}

async function tryLean(claim, opts = {}) {
  // Formalise to Lean via the (subconscious) brain.
  let source = null;
  try {
    if (typeof opts.brainFn === "function") {
      const r = await opts.brainFn([
        { role: "system", content: LEAN_SYSTEM },
        { role: "user", content: `Claim: "${String(claim || "").trim()}"` },
      ]);
      source = extractLean(String(r?.text ?? r ?? ""));
    }
  } catch { source = null; }
  if (!source) return { attempted: false, available: null, verdict: "unknown" };
  const res = await runLean(source, { runner: opts.leanRunner, leanPath: opts.leanPath, timeoutMs: opts.leanTimeoutMs });
  return {
    attempted: true,
    available: res.available,
    source,
    verdict: res.available && res.ok ? "proven" : "unknown",
  };
}

// ── Persist a sound verdict into the DTU substrate ───────────────────────────
// A machine-checked proof is a durable piece of knowledge — minting it as a
// `proven_claim` DTU lets it enter the archive + citation/royalty graph like any
// other DTU. Idempotent: the id is a hash of the claim, so re-proving the same
// claim is a no-op (a claim's formal status doesn't change). Public-scoped so it
// is citable. Best-effort + fully guarded — proof-gate must never throw on a DB
// quirk, and persistence failing must not change the verdict.
/**
 * @param {object} db better-sqlite3 handle
 * @param {{ claim:string, verdict:"proven"|"refuted", smt?:string|null, creatorId?:string|null }} o
 * @returns {{ ok:boolean, dtuId?:string, created?:boolean, reason?:string }}
 */
export function persistProvenClaim(db, { claim, verdict, smt = null, creatorId = null, inPlace = false, dtuId: targetId = null, scrutiny = null, counterexample = null, engine = "z3" } = {}) {
  if (!db) return { ok: false, reason: "no_db" };
  const text = String(claim || "").trim();
  // In-place mode records the verdict on the original DTU (meta.scrutiny,
  // private scope) and never creates a separate DTU. It accepts the full
  // batch vocabulary; the legacy minting path keeps proven/refuted only.
  if (inPlace) {
    const normalised = verdict === "proven" ? "proved" : verdict;
    if (!targetId) return { ok: false, reason: "missing_dtu_id" };
    if (!["proved", "refuted", "unknown", "not_checkable"].includes(normalised)) {
      return { ok: false, reason: "not_sound_verdict" };
    }
    try {
      const row = db.prepare("SELECT id, data FROM dtus WHERE id = ?").get(targetId);
      if (!row) return { ok: false, reason: "dtu_not_found", dtuId: targetId };
      let data;
      // Corrupt stored data is never "repaired" by overwriting it with an
      // empty object: refuse and leave the original bytes untouched.
      try { data = JSON.parse(row.data || "{}"); } catch { return { ok: false, reason: "corrupt_dtu_data", dtuId: targetId }; }
      if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, reason: "corrupt_dtu_data", dtuId: targetId };
      if (data.meta != null && (typeof data.meta !== "object" || Array.isArray(data.meta))) {
        return { ok: false, reason: "corrupt_dtu_data", dtuId: targetId };
      }
      const formalisation = scrutiny?.formalisation ?? smt ?? null;
      const counter = scrutiny?.counterexample ?? counterexample ?? null;
      const hasCounter = typeof counter === "string" ? counter.trim().length > 0
        : Array.isArray(counter) ? counter.length > 0
        : Boolean(counter && typeof counter === "object" && Object.keys(counter).length);
      if ((normalised === "proved" || normalised === "refuted")
        && !(typeof formalisation === "string" && formalisation.trim())) {
        return { ok: false, reason: "formalisation_required", dtuId: targetId };
      }
      if (normalised === "refuted" && !hasCounter) {
        return { ok: false, reason: "counterexample_required", dtuId: targetId };
      }
      const record = {
        ...(scrutiny && typeof scrutiny === "object" ? scrutiny : {}),
        verdict: normalised,
        formalisation: scrutiny?.formalisation ?? smt ?? null,
        counterexample: scrutiny?.counterexample ?? counterexample ?? null,
        engine: scrutiny?.engine ?? engine,
        scope: "private",
        checkedAt: scrutiny?.checkedAt || new Date().toISOString(),
      };
      data.meta = { ...(data.meta && typeof data.meta === "object" ? data.meta : {}), scrutiny: record };
      const info = db.prepare("UPDATE dtus SET data = ? WHERE id = ?").run(JSON.stringify(data), targetId);
      return { ok: info.changes > 0, dtuId: targetId, created: false, updated: info.changes > 0, scrutiny: record };
    } catch (e) {
      try { logger.debug?.("proof-gate", "persist_in_place_failed", { error: e?.message }); } catch { /* ignore */ }
      return { ok: false, reason: "update_failed", dtuId: targetId };
    }
  }
  if (!text || (verdict !== "proven" && verdict !== "refuted")) return { ok: false, reason: "not_sound_verdict" };
  if (!(typeof smt === "string" && smt.trim())) return { ok: false, reason: "formalisation_required" };
  if (verdict === "refuted" && !(typeof counterexample === "string" && counterexample.trim())) {
    return { ok: false, reason: "counterexample_required" };
  }
  const dtuId = "dtu_proof_" + createHash("sha256").update(text).digest("hex").slice(0, 24);
  const author = creatorId || "concord-lattice";
  const now = new Date().toISOString();
  const data = JSON.stringify({
    human: `${verdict === "proven" ? "Proven" : "Refuted"} (Z3): ${text}`,
    core: { claims: [text], verdict, verifier: "z3" },
    // The SMT the subconscious brain produced is kept for human audit — the
    // verdict is sound RELATIVE TO this formalisation (MOTO's "view with scrutiny").
    machine: { verifier: "z3", verdict, smt: smt || null, checked_at: now },
    scope: "public",
  });
  try {
    const info = db.prepare(
      `INSERT INTO dtus (id, creator_id, type, title, data, created_at)
       VALUES (?, ?, 'proven_claim', ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    ).run(dtuId, author, text.slice(0, 160), data, now);
    return { ok: true, dtuId, created: info.changes > 0 };
  } catch (e) {
    // Minimal fallback for a leaner dtus schema (id, creator_id, type, data).
    try {
      db.prepare(`INSERT OR IGNORE INTO dtus (id, creator_id, type, data) VALUES (?, ?, 'proven_claim', ?)`)
        .run(dtuId, author, data);
      return { ok: true, dtuId, created: true };
    } catch (e2) {
      try { logger.debug?.("proof-gate", "persist_failed", { error: e2?.message || e?.message }); } catch { /* ignore */ }
      return { ok: false, reason: "insert_failed" };
    }
  }
}

// ── Autonomous batch: verify a set of reasoning conclusions ──────────────────
// The autonomous loop (lattice-orchestrator → runHLR) produces conclusions; this
// runs the proof-amenable ones through the gate so the self-reasoning is formally
// self-checking — Concord's continuous analogue to MOTO's "verify the research".
// Bounded by `max` amenable checks so a heartbeat never spends unboundedly; the
// z3-availability probe inside proveClaim keeps it near-free when Z3 is absent.
/**
 * @param {string[]} conclusions
 * @param {{ brainFn?:Function, z3Runner?:Function, max?:number }} opts
 * @returns {Promise<{ checked:number, proven:number, refuted:number, results:object[] }>}
 */
export async function verifyConclusions(conclusions, opts = {}) {
  const max = Number.isInteger(opts.max) ? Math.max(1, Math.min(10, opts.max)) : 3;
  const list = (Array.isArray(conclusions) ? conclusions : [])
    .map((c) => String(c || "").trim())
    .filter(Boolean);
  const out = { checked: 0, proven: 0, refuted: 0, results: [] };
  for (const claim of list) {
    if (out.checked >= max) break;
    if (!classifyAmenable(claim).amenable) continue;
    let r;
    try { r = await proveClaim({ claim, brainFn: opts.brainFn, z3Runner: opts.z3Runner }); }
    catch { continue; }
    // "unavailable"/"not_amenable" don't count as a real check — only a checker verdict does.
    if (r.verdict === "unavailable") break; // no Z3 ⇒ stop, the rest would be no-ops too
    if (r.verdict === "proven" || r.verdict === "refuted" || r.verdict === "unknown") {
      out.checked++;
      if (r.verdict === "proven") out.proven++;
      if (r.verdict === "refuted") out.refuted++;
      out.results.push({ claim, verdict: r.verdict, smt: r.smt || null });
    }
  }
  return out;
}

export default { classifyAmenable, extractSmt, validateSmt, parseZ3Output, runZ3, formaliseClaim, proveClaim, provePreparedSmt, normalisePreparedSmt, isCounterexampleModel, verifyConclusions, persistProvenClaim, runLean, extractLean };
