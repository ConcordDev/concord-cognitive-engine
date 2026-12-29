// server/lib/scrutiny-run.js
//
// Batch scrutiny over the seed DTU packs: every DTU gets a recorded
// verdict, written into its own meta.scrutiny (private scope), never a
// separate DTU. Verdicts: proved | refuted | unknown | not_checkable.
//
// Routing per claim, cheapest sound check first:
//   1. A prepared SMT-LIB formalisation for that claim goes straight to
//      the checker (proof-gate runZ3 via provePreparedSmt) — no model
//      call. A generic machine.smt applies only to a single-claim DTU
//      (or when it names the claim it applies to); it never proves
//      every claim on a multi-claim DTU.
//   2. A numeric/physical check spec for that claim (same scoping)
//      runs through the solver router (conkay/select.js runSelected)
//      or a solver chain (conkay/compose/chain.js runChainAsync),
//      compared against the stated expectation within tolerance.
//   3. A formalisable claim with model use enabled goes through
//      reason-verify verifyClaim with the council off and persistence
//      off (this module writes the verdict in place itself).
//   4. Anything else — prose, philosophy, no formal content — is
//      not_checkable. It is never marked false for lacking a formal
//      reading. A formalisable claim with no formalisation and no
//      model use is unknown, not refuted.
//
// Claims and invariants are both scrutinised. A DTU is proved only
// when every claim is proved; proved mixed with not_checkable is
// unknown, never proved. Malformed claim entries are recorded
// unknown, never dropped into a proof.
//
// The batch is resumable, but a verdict is trusted only from the
// operator's state file after shape/version/hash/claim validation
// and formalisation validation bound to the claim's current route —
// a pre-planted meta.scrutiny in a seed pack is never proof, and a
// fake formalisation in state is rechecked. Unknown results are
// never cached or skipped: a missing checker, solver, model, or
// counterexample retries on the next run. Deterministically invalid
// formalisations/specs and malformed claims are decided locally at
// zero cost and never consume the cap. Identical claims (exact text)
// are checked once, and per-run claim/cost caps bound the work that
// reaches a checker; cost counts every checker run (probe, check,
// get-model, each chain step, Lean) and every brain call, reserved
// at worst case. A cap below a route's reserve is named
// (cap_below_reserve) and cheaper/free claims behind it still run.
// A lock file (stale only on a dead pid, or on both its timestamps
// being old — a fresh lock with a skewed embedded time is a live
// holder, not a stale one) keeps concurrent runs from racing
// state/packs — a tokenless lock is stolen by inode identity only,
// a dangling-symlink lock is stealable by inode (no holder can
// hold through it, and treating it as absent wedged every run),
// steal freshness is rechecked on the displaced file, the
// heartbeat touches only the owned inode through a verified
// handle, and a displaced successor lock is linked back or, on
// conflict, preserved aside and named — on release as on steal —
// never deleted; corrupt state/pack files are
// quarantined/reported, never silently overwritten; manifest
// packs must resolve inside the seed dir (symlinks included), the
// directory scan itself is bounded (opendir, first MAX_PACKS
// names kept) and scan truncation past the pack cap is reported
// with counts; pack/state/manifest reads are regular-file-only,
// size-bounded in the read itself, and torn-read-checked (a file
// changing mid-read retries, then reports torn_read with no
// spliced content — torn state aborts named instead of being
// quarantined away from its writer, a torn manifest scans
// nothing, and pack/state changed by an outside writer during
// the run are preserved and named rather than overwritten);
// failure-evidence and output mapping are scan-bounded, margin-
// shaped evidence counts only when demand > capacity with no
// contradictory marker, records/counterexamples are exact-shape
// with cache validation mirroring every production bound, and
// "__proto__"-style keys are ordinary keys throughout; state
// saves throttle on a doubling interval and unchanged state is
// not rewritten; and pack rewrites patch only the meta.scrutiny
// span of the raw text, preserving a non-object meta untouched
// instead of replacing it.
//
// Trust boundary: the state file is an operator-trusted cache. A
// cached verdict is validated for consistency — formalisation bound
// to the claim's current route, a counterexample defining exactly
// the declared names/sorts — but the checker is not re-run and the
// model is not re-verified against the assertions, nor the
// formalisation against the natural-language claim. Anyone who can
// write the state file can plant a consistent-looking record, so
// protect it like code; deleting it forces a full recheck. A
// pre-planted meta.scrutiny in a pack is never trusted at all.

import { createHash, randomUUID } from "node:crypto";
import { rename, opendir, mkdir, open, unlink, stat, realpath, lstat, link, readlink, symlink } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import {
  classifyAmenable, provePreparedSmt, normalisePreparedSmt,
  validateSmt, extractLean, isCounterexampleModel,
} from "./proof-gate.js";

export const SCRUTINY_VERSION = 2;
export const VERDICTS = Object.freeze(["proved", "refuted", "unknown", "not_checkable"]);

// Cost units are an abstract budget: a checker run is 1, a model
// formalisation is 5. Caps default small so a first run is a probe.
export const COST = Object.freeze({ checker: 1, numeric: 1, model: 5 });
// Worst-case spend for one model-routed claim: SMT brain + Lean brain
// (10) + z3 probe + z3 check + lean run (3). Sat+get-model is 8, so
// 13 bounds every path; caps reserve the worst case before spending.
export const MODEL_WORST_COST = 13;

const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

// Stable serialisation for hashing: sorted object keys, path-based
// circular marking, bigint as "123n" — byte-identical to
// JSON.stringify of a key-sorted deep copy for ordinary values, but
// iterative, so a DTU nested thousands of levels deep hashes instead
// of overflowing the stack (JSON.parse accepts such packs; a
// recursive copy/stringify does not).
function stableStringify(root) {
  const parts = [];
  const pathSet = new Set();
  const stack = [{ value: root, stage: 0 }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    const { value } = frame;
    if (frame.stage === 0) {
      if (value === null || typeof value === "number" || typeof value === "boolean") {
        parts.push(JSON.stringify(value)); stack.pop(); continue;
      }
      if (typeof value === "string") { parts.push(JSON.stringify(value)); stack.pop(); continue; }
      if (typeof value === "bigint") { parts.push(JSON.stringify(`${value}n`)); stack.pop(); continue; }
      if (typeof value !== "object") { parts.push("null"); stack.pop(); continue; }
      if (pathSet.has(value)) { parts.push(JSON.stringify("[circular]")); stack.pop(); continue; }
      pathSet.add(value);
      frame.stage = 1;
      if (Array.isArray(value)) {
        frame.keys = null; frame.index = 0; parts.push("[");
      } else {
        frame.keys = Object.keys(value).sort()
          .filter((k) => value[k] !== undefined && typeof value[k] !== "function"
            && typeof value[k] !== "symbol");
        frame.index = 0; parts.push("{");
      }
      continue;
    }
    const length = Array.isArray(value) ? value.length : frame.keys.length;
    if (frame.index < length) {
      if (frame.index > 0) parts.push(",");
      let child;
      if (Array.isArray(value)) {
        child = value[frame.index];
      } else {
        const key = frame.keys[frame.index];
        parts.push(`${JSON.stringify(key)}:`);
        child = value[key];
      }
      frame.index += 1;
      stack.push({ value: child, stage: 0 });
      continue;
    }
    parts.push(Array.isArray(value) ? "]" : "}");
    pathSet.delete(value);
    stack.pop();
  }
  return parts.join("");
}

export function hashValue(value) {
  return createHash("sha256").update(stableStringify(value ?? null)).digest("hex");
}

/** Content hash of a DTU, excluding any prior scrutiny record. */
export function dtuHash(dtu) {
  if (!isPlainObject(dtu)) return hashValue(dtu ?? null);
  const copy = { ...dtu };
  if (isPlainObject(copy.meta)) {
    copy.meta = { ...copy.meta };
    delete copy.meta.scrutiny;
  }
  return hashValue(copy);
}

function malformedLabel(source, value) {
  const kind = value === null ? "null"
    : Array.isArray(value) ? "array"
      : typeof value === "string" ? "empty string" : typeof value;
  return `[malformed claim: ${source} (${kind})]`;
}

/**
 * Claim entries to scrutinise: stated claims and invariants, else the
 * summary. A malformed entry (non-string, empty, a claims field of the
 * wrong type) is surfaced as its own entry with `malformed: true` —
 * never silently dropped, because dropping it let the remaining valid
 * claims aggregate to `proved` for a DTU whose claim list was partly
 * unreadable, and a malformed claims field must not fall back to
 * proving the summary instead.
 */
export function extractClaimEntries(dtu) {
  if (!isPlainObject(dtu)) return [];
  const entries = [];
  const seen = new Set();
  const pushValid = (claim) => {
    if (!seen.has(claim)) { seen.add(claim); entries.push({ claim, malformed: false }); }
  };
  const pushMalformed = (source, value) => {
    entries.push({ claim: malformedLabel(source, value), malformed: true });
  };
  const pushField = (source, value) => {
    if (value === undefined || value === null) return; // absent field
    if (typeof value === "string") {
      if (value.trim()) pushValid(value.trim());
      else pushMalformed(source, value);
      return;
    }
    if (!Array.isArray(value)) { pushMalformed(source, value); return; }
    value.forEach((c, i) => {
      if (typeof c === "string" && c.trim()) pushValid(c.trim());
      else pushMalformed(`${source}[${i}]`, c);
    });
  };
  if (dtu.core !== undefined && dtu.core !== null && !isPlainObject(dtu.core)) {
    pushMalformed("core", dtu.core);
    return entries;
  }
  const core = isPlainObject(dtu.core) ? dtu.core : {};
  pushField("core.claims", core.claims);
  pushField("core.invariants", core.invariants);
  if (entries.length) return entries;
  const summary = isPlainObject(dtu.human) ? dtu.human.summary : undefined;
  if (typeof summary === "string" && summary.trim()) pushValid(summary.trim());
  else if (summary !== undefined && summary !== null && typeof summary !== "string") {
    pushMalformed("human.summary", summary);
  }
  return entries;
}

/** Claims to scrutinise: stated claims and invariants, else the summary. */
export function extractClaims(dtu) {
  return extractClaimEntries(dtu).map((e) => e.claim);
}

function machineOf(dtu) {
  return isPlainObject(dtu?.machine) ? dtu.machine : {};
}

// A generic formalisation/spec applies only when it names this claim
// or the DTU has exactly this one claim to check. Direct checkClaim
// calls on a DTU with no extracted claims are the caller naming the
// claim explicitly, so the generic form applies there too.
function genericApplies(dtu, claim, appliesTo) {
  if (typeof appliesTo === "string" && appliesTo) return appliesTo === claim;
  const claims = extractClaims(dtu);
  return claims.length === 0 || (claims.length === 1 && claims[0] === claim);
}

function preparedSmtFor(dtu, claim) {
  const m = machineOf(dtu);
  const scrutiny = isPlainObject(m.scrutiny) ? m.scrutiny : {};
  for (const byClaim of [scrutiny.formalisationByClaim, scrutiny.smtByClaim,
    m.formalisationByClaim, m.smtByClaim]) {
    if (isPlainObject(byClaim) && Object.hasOwn(byClaim, claim)) {
      const v = byClaim[claim];
      if (typeof v === "string" && v.trim()) return v;
      if (isPlainObject(v) && typeof v.smt === "string" && v.smt.trim()) return v.smt;
      return null; // named for this claim but unusable: never fall through to generic
    }
  }
  for (const v of [scrutiny.smt, scrutiny.formalisation, m.smt, m.formalisation]) {
    if (typeof v === "string" && v.trim() && genericApplies(dtu, claim, null)) return v;
    if (isPlainObject(v) && typeof v.smt === "string" && v.smt.trim()
      && genericApplies(dtu, claim, v.appliesTo || v.claim)) return v.smt;
  }
  return null;
}

function usableNumericSpec(spec) {
  if (!isPlainObject(spec)) return null;
  if (Array.isArray(spec.chain) && spec.chain.length) return spec;
  if (typeof spec.solverId === "string" && spec.solverId.trim()) return spec;
  return null;
}

function numericSpecFor(dtu, claim) {
  const m = machineOf(dtu);
  const scrutiny = isPlainObject(m.scrutiny) ? m.scrutiny : {};
  for (const byClaim of [scrutiny.numericCheckByClaim, m.numericCheckByClaim]) {
    if (isPlainObject(byClaim) && Object.hasOwn(byClaim, claim)) return usableNumericSpec(byClaim[claim]);
  }
  for (const spec of [scrutiny.numericCheck, m.numericCheck]) {
    const usable = usableNumericSpec(spec);
    if (usable && genericApplies(dtu, claim, usable.appliesTo || usable.claim)) return usable;
  }
  return null;
}

function baseResult(claim) {
  return {
    claim,
    verdict: "not_checkable",
    counterexample: null,
    formalisation: null,
    engine: null,
    reason: null,
    version: SCRUTINY_VERSION,
  };
}

function hasCounterexample(v) {
  if (typeof v === "string") return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return isPlainObject(v) && Object.keys(v).length > 0;
}

// Evidence/record bounds. Production caps every field it writes and
// cache validation mirrors exactly those caps, so a planted record
// cannot smuggle in evidence larger than a real run could produce
// (and then have it mirrored into the pack on a cache hit).
export const MAX_COUNTEREXAMPLE_ENTRIES = 100;
const MAX_FAILURE_SCAN = 1000;
const MAX_EXPECTED_KEYS = 100;
const MAX_LABEL_TEXT = 500;
const MAX_DETAIL_TEXT = 2000;
const MAX_UNIT_TEXT = 100;
const MAX_REASON_TEXT = 500;
const MAX_MODEL_COUNTEREXAMPLE_TEXT = 100_000;
const MAX_NUMERIC_SPEC_TEXT = 1_000_000;
const TRUNCATION_SUFFIX = "…[truncated]";
const capText = (v, max) => (v.length > max ? `${v.slice(0, max)}${TRUNCATION_SUFFIX}` : v);
const capReason = (v) => (typeof v === "string" && v ? capText(v, MAX_REASON_TEXT) : null);
// A bounded text field as production writes it: non-empty, at most
// the cap, or the cap plus the truncation suffix — nothing between.
function boundedText(v, max) {
  return typeof v === "string" && v.trim().length > 0
    && (v.length <= max
      || (v.length === max + TRUNCATION_SUFFIX.length && v.endsWith(TRUNCATION_SUFFIX)));
}

// Numeric spec validation: an invalid spec is unknown, never a
// refutation, and never reaches a solver. Expected keys are bounded
// in count and length (a mismatch counterexample carries at most
// one entry per expected key, mirroring the entry cap), and the
// serialised spec — which becomes the recorded formalisation — is
// bounded too. Keys like "__proto__"/"toString" are ordinary
// expected keys: every lookup below is own-property only.
function validateNumericSpec(spec) {
  if (!isPlainObject(spec.expected) || !Object.keys(spec.expected).length) return "no_expectation";
  const expectedKeys = Object.keys(spec.expected);
  if (expectedKeys.length > MAX_EXPECTED_KEYS
    || expectedKeys.some((k) => !k || k.length > MAX_LABEL_TEXT)) return "invalid_expectation";
  for (const want of Object.values(spec.expected)) {
    if (!Number.isFinite(want)) return "invalid_expectation";
  }
  if (spec.tolerance !== undefined
    && (!Number.isFinite(spec.tolerance) || spec.tolerance < 0)) return "invalid_tolerance";
  if (spec.inputs !== undefined && !isPlainObject(spec.inputs)) return "invalid_inputs";
  if (spec.solverId !== undefined
    && (typeof spec.solverId !== "string" || spec.solverId.length > MAX_LABEL_TEXT)) {
    return "invalid_solver";
  }
  if (Array.isArray(spec.chain)) {
    if (!spec.chain.length || spec.chain.length > 1000
      || spec.chain.some((s) => !isPlainObject(s))) return "invalid_chain";
  }
  try {
    if (JSON.stringify(spec).length > MAX_NUMERIC_SPEC_TEXT) return "invalid_spec_too_large";
  } catch { return "invalid_spec"; }
  return null;
}

function numericValue(v) {
  if (Number.isFinite(v)) return v;
  if (isPlainObject(v) && Number.isFinite(v.si)) return v.si; // chain step output {si, unit, dim}
  return null;
}

const nonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;

// Scaled comparison avoids overflow when tolerance or values are huge.
function outsideTolerance(actual, expected, tolerance) {
  return Math.abs(actual - expected) / Math.max(1, Math.abs(expected)) > tolerance;
}

// Solver/chain failure entries arrive in several shapes: bare
// strings (most solvers), { name|check, detail } verification
// failures, { kind, reason } verdict failures, and margin entries
// { check, demand, capacity, unit }. Normalise them to the exact
// shapes validNumericCounterexample accepts, dropping anything
// else, bounded in count, scan, and text length so failure
// evidence cannot bloat the state/pack record past its own read
// bound — a raw string entry was previously produced but never
// cache-valid, so those refutations re-ran the solver every run,
// and junk entries ({ junk: true }, a passing margin) rode along
// as if they were evidence.
//
// A margin-shaped entry (demand/capacity/utilization present) is
// evidence only when it actually fails: finite demand > capacity
// and no contradictory marker. A passing margin carrying a detail
// ("within limit") must not be laundered into a named failure by
// stripping the numbers that show it passes, a failing margin
// with utilization <= 1 or status PASS is self-contradictory, and
// a PASS/WARN entry is never failure evidence whatever else it
// carries. Mixed shapes (margin + detail/kind, mismatch fields,
// outputs) are dropped, not stripped into a cleaner shape.
function normaliseFailureEntry(entry) {
  if (nonEmptyString(entry)) {
    return { status: "FAIL", detail: capText(entry, MAX_DETAIL_TEXT) };
  }
  if (!isPlainObject(entry)) return null;
  const has = (k) => Object.hasOwn(entry, k);
  if (has("demand") || has("capacity") || has("utilization")) {
    if (!Number.isFinite(entry.demand) || !Number.isFinite(entry.capacity)
      || entry.demand <= entry.capacity) return null;
    if (has("utilization")
      && (!Number.isFinite(entry.utilization) || entry.utilization <= 1)) return null;
    if (has("status") && entry.status !== "FAIL") return null;
    if (has("detail") || has("kind") || has("reason") || has("key")
      || has("expected") || has("actual") || has("outputs")) return null;
    const out = {};
    if (nonEmptyString(entry.check)) out.check = capText(entry.check, MAX_LABEL_TEXT);
    if (nonEmptyString(entry.name)) out.name = capText(entry.name, MAX_LABEL_TEXT);
    out.demand = entry.demand;
    out.capacity = entry.capacity;
    if (nonEmptyString(entry.unit)) out.unit = capText(entry.unit, MAX_UNIT_TEXT);
    if (Number.isFinite(entry.utilization)) out.utilization = entry.utilization;
    return out;
  }
  // Mismatch/outputs shapes are computed by checkNumeric itself,
  // never taken from a solver's failure list.
  if (has("key") || has("expected") || has("actual") || has("outputs")) return null;
  if (has("status") && entry.status !== "FAIL") return null;
  const named = (nonEmptyString(entry.name) || nonEmptyString(entry.check))
    && nonEmptyString(entry.detail);
  const kinded = nonEmptyString(entry.kind) && nonEmptyString(entry.reason);
  if (named && !has("kind") && !has("reason")) {
    const out = {};
    if (nonEmptyString(entry.name)) out.name = capText(entry.name, MAX_LABEL_TEXT);
    if (nonEmptyString(entry.check)) out.check = capText(entry.check, MAX_LABEL_TEXT);
    out.detail = capText(entry.detail, MAX_DETAIL_TEXT);
    return out;
  }
  if (kinded && !has("name") && !has("check") && !has("detail")) {
    return {
      kind: capText(entry.kind, MAX_LABEL_TEXT),
      reason: capText(entry.reason, MAX_DETAIL_TEXT),
    };
  }
  if (entry.status === "FAIL" && nonEmptyString(entry.detail)
    && !has("name") && !has("check") && !has("kind") && !has("reason")) {
    return { status: "FAIL", detail: capText(entry.detail, MAX_DETAIL_TEXT) };
  }
  return null;
}

// Bounded scan: at most MAX_FAILURE_SCAN entries are examined and
// at most MAX_COUNTEREXAMPLE_ENTRIES kept, by index — mapping over
// a solver-supplied array of any size (or flat-mapping every chain
// margin) let one result force unbounded work/memory here.
function normaliseFailureEntries(failures) {
  if (!Array.isArray(failures)) return null;
  const entries = [];
  const scan = Math.min(failures.length, MAX_FAILURE_SCAN);
  for (let i = 0; i < scan && entries.length < MAX_COUNTEREXAMPLE_ENTRIES; i += 1) {
    const entry = normaliseFailureEntry(failures[i]);
    if (entry) entries.push(entry);
  }
  return entries.length ? entries : null;
}

// Chain margins, same bounds across all steps combined.
function normaliseChainMargins(steps) {
  const entries = [];
  let scanned = 0;
  for (const step of steps) {
    if (!Array.isArray(step?.margins)) continue;
    const scan = Math.min(step.margins.length, MAX_FAILURE_SCAN - scanned);
    for (let i = 0; i < scan && entries.length < MAX_COUNTEREXAMPLE_ENTRIES; i += 1) {
      scanned += 1;
      const entry = normaliseFailureEntry(step.margins[i]);
      if (entry) entries.push(entry);
    }
    if (scanned >= MAX_FAILURE_SCAN || entries.length >= MAX_COUNTEREXAMPLE_ENTRIES) break;
  }
  return entries.length ? entries : null;
}

async function checkNumeric(spec, deps) {
  const invalid = validateNumericSpec(spec);
  const chainLength = Array.isArray(spec.chain) ? spec.chain.length : 1;
  if (invalid) {
    return { verdict: "unknown", engine: null, reason: invalid, counterexample: null, cost: 0 };
  }
  const expected = spec.expected;
  const expectedKeys = Object.keys(expected);
  const tolerance = spec.tolerance === undefined ? 1e-9 : spec.tolerance;
  // Outputs are collected in a Map keyed by expected keys only:
  // "__proto__"/"toString" are ordinary output names (assignment
  // into a plain object loses "__proto__" and `in` finds inherited
  // names), and mapping every solver-supplied output key let one
  // result force unbounded work for keys nobody asked about.
  const outputMap = new Map();
  let engine = null;
  let status = null;
  let failures = null;

  if (Array.isArray(spec.chain)) {
    engine = "solver-chain";
    const runChainAsync = deps.runChainAsync
      || (await import("./conkay/compose/chain.js")).runChainAsync;
    const r = await runChainAsync(spec.chain, deps.chainOpts || {});
    if (!isPlainObject(r) || r.ok === false || !Array.isArray(r.steps)
      || r.steps.length > 1000) {
      return { verdict: "unknown", engine, reason: "invalid_chain", counterexample: null, cost: chainLength };
    }
    if (r.verdict === "NOT_COMPUTED" || r.steps.some((s) => s?.status === "NOT_COMPUTED")) {
      const step = r.steps.find((s) => s?.status === "NOT_COMPUTED");
      return {
        verdict: "unknown", engine,
        reason: capReason(step?.reason) || "not_computed",
        counterexample: null, cost: chainLength,
      };
    }
    for (const step of r.steps) {
      const stepOutputs = isPlainObject(step?.outputs) ? step.outputs : {};
      for (const key of expectedKeys) {
        if (!Object.hasOwn(stepOutputs, key)) continue;
        const num = numericValue(stepOutputs[key]);
        if (outputMap.has(key) && outputMap.get(key) !== num) {
          return { verdict: "unknown", engine, reason: `duplicate_output:${key}`, counterexample: null, cost: chainLength };
        }
        outputMap.set(key, num);
      }
    }
    status = r.verdict || (r.steps.some((s) => s?.status === "FAIL") ? "FAIL" : "PASS");
    failures = normaliseChainMargins(r.steps);
  } else {
    engine = spec.solverId;
    const runSelected = deps.runSelected
      || (await import("./conkay/select.js")).runSelected;
    const r = await runSelected(
      spec.solverId,
      { inputs: spec.inputs || {} },
      spec.target || null,
      { tier: spec.tier, env: deps.env },
    );
    if (!isPlainObject(r)) {
      return { verdict: "unknown", engine, reason: "no_outputs", counterexample: null, cost: 1 };
    }
    status = r.status || null;
    failures = normaliseFailureEntries(r.failures);
    if (status === "NOT_COMPUTED" || r.notComputed) {
      // Screening outputs beside NOT_COMPUTED are labelled estimates,
      // never proof of the requested tier.
      return {
        verdict: "unknown", engine,
        reason: capReason(r.notComputed) || capReason(r.reason) || "not_computed",
        counterexample: null, cost: 1,
      };
    }
    const solverOutputs = isPlainObject(r.outputs) ? r.outputs : {};
    for (const key of expectedKeys) {
      if (Object.hasOwn(solverOutputs, key)) {
        outputMap.set(key, numericValue(solverOutputs[key]));
      }
    }
  }

  if (status !== null && !["PASS", "FAIL", "WARN"].includes(status)) {
    return {
      verdict: "unknown", engine,
      reason: capReason(`unrecognised_status:${typeof status === "string" ? status : typeof status}`),
      counterexample: null, cost: chainLength,
    };
  }
  // fromEntries creates own "__proto__" keys, unlike assignment.
  const outputs = Object.fromEntries(
    expectedKeys.filter((k) => outputMap.has(k)).map((k) => [k, outputMap.get(k)]),
  );
  const mismatches = [];
  for (const key of expectedKeys) {
    const want = expected[key];
    const got = outputMap.get(key);
    if (!Number.isFinite(got)) {
      return { verdict: "unknown", engine, reason: `missing_output:${key}`, counterexample: null, cost: chainLength, outputs };
    }
    if (outsideTolerance(got, want, tolerance)) {
      mismatches.push({ key, expected: want, actual: got, tolerance });
    }
  }
  if (status === "FAIL") {
    // A solver/chain FAIL is a refutation in its own right; matching
    // expected outputs never overrides it.
    return {
      verdict: "refuted", engine, reason: "solver_fail",
      counterexample: mismatches.length ? mismatches
        : (failures?.length ? failures : [{ status: "FAIL", outputs }]),
      cost: chainLength, outputs,
    };
  }
  return mismatches.length
    ? { verdict: "refuted", engine, reason: "expectation_mismatch", counterexample: mismatches, cost: chainLength, outputs }
    : { verdict: "proved", engine, reason: status === "WARN" ? "solver_warn" : null, counterexample: null, cost: chainLength, outputs };
}

/** Routing decision + worst-case cost reserve for one claim. */
export function routeFor(claim, dtu, deps = {}) {
  const smt = preparedSmtFor(dtu, claim);
  if (smt) {
    // Deterministically invalid formalisations are decided locally,
    // before any checker run: they are unknown at zero cost and must
    // not consume the batch cap, or a run of invalid claims at the
    // front of the pack starves every later claim on every rerun
    // (unknown is never cached, so they are always re-encountered).
    if (!normalisePreparedSmt(smt)) {
      return { kind: "prepared", estimate: 0, invalid: true, reason: "invalid_formalisation" };
    }
    return { kind: "prepared", estimate: 2 };
  }
  const spec = numericSpecFor(dtu, claim);
  if (spec) {
    const invalid = validateNumericSpec(spec);
    if (invalid) return { kind: "numeric", estimate: 0, invalid: true, reason: invalid };
    return { kind: "numeric", estimate: Array.isArray(spec.chain) ? spec.chain.length : 1 };
  }
  if (!classifyAmenable(claim).amenable) return { kind: "free", estimate: 0 };
  if (!deps.useModel) return { kind: "free", estimate: 0 };
  return { kind: "model", estimate: MODEL_WORST_COST };
}

/**
 * Check one claim. deps inject every external surface for tests:
 * { z3Runner, verifyClaimFn, runSelected, runChainAsync, useModel, env }.
 * Returns a structured result plus `cost` and `cacheable`. Unknown is
 * never cacheable: every inconclusive path retries on a later run.
 */
export async function checkClaim(claim, dtu, deps = {}) {
  const out = baseResult(claim);
  const route = routeFor(claim, dtu, deps);
  try {
    if (route.kind === "prepared") {
      const smt = preparedSmtFor(dtu, claim);
      const r = await provePreparedSmt(smt, { claim, z3Runner: deps.z3Runner, z3Path: deps.z3Path });
      out.formalisation = r.formalisation || null;
      out.engine = r.engine || "z3";
      out.counterexample = typeof r.counterexample === "string"
        && r.counterexample.length <= MAX_MODEL_COUNTEREXAMPLE_TEXT
        ? r.counterexample : null;
      // The accepted record must be exactly what cache validation
      // trusts: this DTU's normalised SMT, engine z3, a bounded
      // real model when refuted, no counterexample when proved.
      const bound = out.engine === "z3"
        && out.formalisation === normalisePreparedSmt(smt);
      if (r.verdict === "proven" && bound && r.counterexample == null) out.verdict = "proved";
      else if (r.verdict === "refuted" && bound
        && isCounterexampleModel(out.counterexample, out.formalisation)) out.verdict = "refuted";
      else if (r.verdict === "unavailable") {
        out.verdict = "unknown"; out.reason = capReason(r.reason) || "checker_unavailable";
      } else if (r.verdict === "unformalisable") {
        out.verdict = "not_checkable"; out.reason = capReason(r.reason) || "unformalisable";
        out.formalisation = null; out.engine = null; out.counterexample = null;
      } else {
        out.verdict = "unknown";
        out.reason = (r.verdict === "refuted" && typeof r.counterexample === "string"
          && r.counterexample.length > MAX_MODEL_COUNTEREXAMPLE_TEXT)
          ? "counterexample_too_large"
          : capReason(r.reason) || capReason(r.verdict) || "unknown";
        if (out.verdict === "unknown" && (r.verdict === "proven" || r.verdict === "refuted")) {
          out.reason = out.reason === "unknown" ? "formalisation_missing" : out.reason;
        }
      }
      const cost = Number.isInteger(r.cost) ? r.cost : route.estimate;
      return { ...out, cost, cacheable: out.verdict === "proved" || out.verdict === "refuted" };
    }

    if (route.kind === "numeric") {
      const spec = numericSpecFor(dtu, claim);
      const r = await checkNumeric(spec, deps);
      let formalisation = null;
      try { formalisation = JSON.stringify(spec); } catch { formalisation = null; }
      const verdict = r.verdict === "refuted" && !validNumericCounterexample(r.counterexample, spec)
        ? "unknown" : r.verdict;
      return {
        ...out, ...r, verdict,
        reason: verdict === "unknown" && r.verdict === "refuted" ? "counterexample_unavailable" : r.reason,
        formalisation,
        cacheable: verdict === "proved" || verdict === "refuted",
      };
    }

    const cls = classifyAmenable(claim);
    if (!cls.amenable) {
      out.reason = "no_formal_content";
      return { ...out, cost: 0, cacheable: true };
    }
    if (!deps.useModel) {
      out.verdict = "unknown";
      out.reason = "no_formalisation";
      return { ...out, cost: 0, cacheable: false };
    }

    const verifyClaimFn = deps.verifyClaimFn
      || (await import("./reason-verify.js")).verifyClaim;
    const r = await verifyClaimFn(deps.db ?? null, {
      claim,
      citationIds: [],
      useCouncil: false,
      useProof: true,
      persistProof: false,
      proofBrainFn: deps.brainFn || null,
      proofZ3Runner: deps.z3Runner || null,
    });
    const proof = isPlainObject(r?.proof) ? r.proof : {};
    const rawFormalisation = typeof (proof.formalisation || proof.smt) === "string"
      && (proof.formalisation || proof.smt).trim() ? (proof.formalisation || proof.smt) : null;
    out.engine = proof.engine || proof.verifier || null;
    out.counterexample = typeof proof.counterexample === "string"
      && proof.counterexample.length <= MAX_MODEL_COUNTEREXAMPLE_TEXT
      ? proof.counterexample : null;
    // A model verdict is accepted only with a real formalisation for
    // its engine: valid normalised SMT for z3 (plus a real model when
    // refuted), valid Lean source for lean. Anything else is unknown.
    out.formalisation = out.engine === "z3" && rawFormalisation
      ? normalisePreparedSmt(rawFormalisation)
      : out.engine === "lean" && rawFormalisation
        ? extractLean(rawFormalisation)
        : null;
    const proofVerdict = proof.verdict || null;
    if (proofVerdict === "proven" && out.formalisation && out.engine
      && proof.counterexample == null) out.verdict = "proved";
    else if (proofVerdict === "refuted" && out.formalisation && out.engine === "z3"
      && isCounterexampleModel(out.counterexample, out.formalisation)) out.verdict = "refuted";
    else if (proofVerdict === "not_amenable" || proofVerdict === "unformalisable") {
      out.verdict = "not_checkable";
      out.reason = capReason(proof.reason) || proofVerdict;
      out.formalisation = null;
      out.engine = null;
      out.counterexample = null;
    } else {
      out.verdict = "unknown";
      out.reason = (proofVerdict === "refuted" && typeof proof.counterexample === "string"
        && proof.counterexample.length > MAX_MODEL_COUNTEREXAMPLE_TEXT)
        ? "counterexample_too_large"
        : capReason(proof.reason)
          || (proofVerdict === "proven" || proofVerdict === "refuted"
            ? "formalisation_missing" : capReason(proofVerdict) || "unknown");
    }
    const cost = Number.isInteger(proof.cost) && proof.cost >= 0 ? proof.cost
      : out.verdict === "proved" ? 7 : out.verdict === "refuted" ? 8 : route.estimate;
    return {
      ...out, cost,
      cacheable: ["proved", "refuted", "not_checkable"].includes(out.verdict),
    };
  } catch (e) {
    // A throwing checker/solver/model is inconclusive for this claim,
    // never a batch abort and never cached.
    return {
      ...out, verdict: "unknown",
      reason: capText(`${route.kind}_error:${String(e?.message || e)}`, MAX_REASON_TEXT),
      cost: route.estimate, cacheable: false,
    };
  }
}

export function aggregateVerdict(results) {
  if (!results.length) return "not_checkable";
  if (results.some((r) => r.verdict === "refuted")) return "refuted";
  if (results.some((r) => r.verdict === "unknown")) return "unknown";
  if (results.every((r) => r.verdict === "proved")) return "proved";
  if (results.some((r) => r.verdict === "proved")) return "unknown"; // proved + not_checkable
  return "not_checkable";
}

/**
 * Write a scrutiny record into a DTU object in place (private
 * scope). A present but non-object meta is data this module does not
 * own: it is preserved and the write is refused, never silently
 * replaced with a fresh object.
 */
export function applyScrutiny(dtu, record) {
  if (dtu.meta !== undefined && !isPlainObject(dtu.meta)) {
    throw new Error("meta_not_object: DTU meta is present but not an object");
  }
  if (!isPlainObject(dtu.meta)) dtu.meta = {};
  dtu.meta.scrutiny = { ...record, scope: "private" };
  return dtu;
}

// ── Record validation (cache trust) ─────────────────────────────────────────
// A cached verdict is trusted only when its formalisation is real and
// bound to this claim's current route: a prepared verdict must carry
// exactly this DTU's normalised SMT, a numeric verdict exactly this
// spec, and a model verdict a valid SMT script (engine z3, with a real
// counterexample model when refuted) or a valid Lean source (engine
// lean, proved only). A non-empty formalisation string and any engine
// name — "trust me" / "z3" planted in the state file — prove nothing.
// Records and counterexample entries are exact-shape and bounded
// exactly as production writes them: extra fields, contradictory
// reasons/markers, and oversized evidence are rechecked, never
// mirrored into a pack.
const CLAIM_RECORD_KEYS = ["claim", "verdict", "counterexample", "formalisation", "engine", "reason", "version"];
const DTU_RECORD_KEYS = ["verdict", "hash", "version", "scope", "checkedAt", "engine", "claims"];
function exactKeys(obj, keys) {
  const own = Object.keys(obj);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(obj, k));
}
function validModelCounterexample(counterexample, formalisation) {
  return typeof counterexample === "string"
    && counterexample.length <= MAX_MODEL_COUNTEREXAMPLE_TEXT
    && isCounterexampleModel(counterexample, formalisation);
}

function validClaimRecord(r, claim, ctx = null) {
  // Exact shape only: an extra field (outputs, cost, a contradictory
  // status, anything) is not a record this module produces, and a
  // trusted record is mirrored into the pack verbatim.
  if (!isPlainObject(r) || !exactKeys(r, CLAIM_RECORD_KEYS)) return false;
  if (r.claim !== claim || r.version !== SCRUTINY_VERSION) return false;
  if (!VERDICTS.includes(r.verdict) || r.verdict === "unknown") return false;
  if (r.reason !== null && !boundedText(r.reason, MAX_REASON_TEXT)) return false;
  const route = ctx ? routeFor(claim, ctx.dtu, ctx.deps) : null;
  if (r.verdict === "not_checkable") {
    if (r.formalisation !== null || r.engine !== null || r.counterexample !== null) return false;
    // Prepared/numeric routes never produce not_checkable.
    return !route || (route.kind !== "prepared" && route.kind !== "numeric");
  }
  // proved | refuted. Reason must not contradict the verdict/route:
  // numeric proved is null|solver_warn, numeric refuted names its
  // failure mode, prepared/model verdicts carry no reason.
  if (route?.kind === "numeric") {
    const reasons = r.verdict === "proved" ? [null, "solver_warn"] : ["solver_fail", "expectation_mismatch"];
    if (!reasons.includes(r.reason)) return false;
  } else if (r.reason !== null) return false;
  if (!(typeof r.formalisation === "string" && r.formalisation.trim())) return false;
  if (!(typeof r.engine === "string" && r.engine.trim())) return false;
  if (r.verdict === "proved" && r.counterexample !== null) return false;
  if (r.verdict === "refuted" && !hasCounterexample(r.counterexample)) return false;
  if (route?.kind === "prepared") {
    return r.engine === "z3"
      && r.formalisation === normalisePreparedSmt(preparedSmtFor(ctx.dtu, claim))
      && (r.verdict !== "refuted"
        || validModelCounterexample(r.counterexample, r.formalisation));
  }
  if (route?.kind === "numeric") {
    const spec = numericSpecFor(ctx.dtu, claim);
    if (!spec || validateNumericSpec(spec)) return false;
    let formalisation = null;
    try { formalisation = JSON.stringify(spec); } catch { return false; }
    return r.formalisation === formalisation
      && r.engine === (Array.isArray(spec.chain) ? "solver-chain" : spec.solverId)
      && (r.verdict !== "refuted" || validNumericCounterexample(r.counterexample, spec));
  }
  // Model route, or a free route reusing an earlier model verdict
  // (model use off this run). A non-amenable claim can never have
  // been model-proved, so a proved record for one is planted.
  if (route && !classifyAmenable(claim).amenable) return false;
  if (r.engine === "z3") {
    return validateSmt(r.formalisation).ok
      && r.formalisation === normalisePreparedSmt(r.formalisation)
      && (r.verdict !== "refuted"
        || validModelCounterexample(r.counterexample, r.formalisation));
  }
  if (r.engine === "lean") {
    return r.verdict === "proved" && extractLean(r.formalisation) === r.formalisation.trim();
  }
  return false;
}

// A numeric counterexample is a bounded list (mirroring the
// production caps: entry count, label/detail/unit text lengths) of
// plain objects in exactly the shapes checkNumeric produces — no
// extra fields, so nothing can contradict the shape it rides in
// on: an expectation mismatch whose actual value lies *outside*
// tolerance (an actual inside tolerance refutes nothing, however
// the entry is labelled, and a passing margin beside it does not
// ride along), a margin whose finite demand exceeds its capacity
// with utilization > 1 when present, a named verification failure
// with a detail, a kind/reason verdict failure, or a solver FAIL
// marker carrying a detail or exactly the expected outputs. Bare
// or mixed shapes — { name }, { detail }, { demand }, a passing
// margin, { status: "FAIL" } alone, a raw string — prove nothing.
function validNumericCounterexample(counterexample, spec) {
  if (!Array.isArray(counterexample) || !counterexample.length
    || counterexample.length > MAX_COUNTEREXAMPLE_ENTRIES) return false;
  const tolerance = spec.tolerance === undefined ? 1e-9 : spec.tolerance;
  const expectedKeys = Object.keys(spec.expected);
  return counterexample.every((entry) => {
    if (!isPlainObject(entry)) return false;
    const keys = Object.keys(entry);
    const only = (allowed) => keys.every((k) => allowed.includes(k));
    if (Object.hasOwn(entry, "key")) {
      return exactKeys(entry, ["key", "expected", "actual", "tolerance"])
        && typeof entry.key === "string"
        && Object.hasOwn(spec.expected, entry.key)
        && entry.expected === spec.expected[entry.key]
        && Number.isFinite(entry.actual)
        && entry.tolerance === tolerance
        && outsideTolerance(entry.actual, entry.expected, tolerance);
    }
    if (Object.hasOwn(entry, "demand") || Object.hasOwn(entry, "capacity")
      || Object.hasOwn(entry, "utilization")) {
      return only(["check", "name", "demand", "capacity", "unit", "utilization"])
        && Number.isFinite(entry.demand) && Number.isFinite(entry.capacity)
        && entry.demand > entry.capacity
        && (entry.check === undefined || boundedText(entry.check, MAX_LABEL_TEXT))
        && (entry.name === undefined || boundedText(entry.name, MAX_LABEL_TEXT))
        && (entry.unit === undefined || boundedText(entry.unit, MAX_UNIT_TEXT))
        && (entry.utilization === undefined
          || (Number.isFinite(entry.utilization) && entry.utilization > 1));
    }
    if ((Object.hasOwn(entry, "name") || Object.hasOwn(entry, "check"))
      && Object.hasOwn(entry, "detail")) {
      return only(["name", "check", "detail"])
        && (entry.name === undefined || boundedText(entry.name, MAX_LABEL_TEXT))
        && (entry.check === undefined || boundedText(entry.check, MAX_LABEL_TEXT))
        && boundedText(entry.detail, MAX_DETAIL_TEXT);
    }
    if (Object.hasOwn(entry, "kind") || Object.hasOwn(entry, "reason")) {
      return exactKeys(entry, ["kind", "reason"])
        && boundedText(entry.kind, MAX_LABEL_TEXT)
        && boundedText(entry.reason, MAX_DETAIL_TEXT);
    }
    if (entry.status === "FAIL" && Object.hasOwn(entry, "detail")) {
      return exactKeys(entry, ["status", "detail"])
        && boundedText(entry.detail, MAX_DETAIL_TEXT);
    }
    if (entry.status === "FAIL" && Object.hasOwn(entry, "outputs")) {
      return exactKeys(entry, ["status", "outputs"])
        && isPlainObject(entry.outputs)
        && Object.keys(entry.outputs).length === expectedKeys.length
        && expectedKeys.every((key) => Object.hasOwn(entry.outputs, key)
          && Number.isFinite(entry.outputs[key]));
    }
    return false;
  });
}

function validDtuRecord(record, hash, claims, ctx = null) {
  if (!isPlainObject(record) || !exactKeys(record, DTU_RECORD_KEYS)) return false;
  if (record.version !== SCRUTINY_VERSION || record.hash !== hash) return false;
  if (record.scope !== "private" || !VERDICTS.includes(record.verdict)) return false;
  if (record.verdict === "unknown") return false; // retryable: never skip
  if (typeof record.checkedAt !== "string" || record.checkedAt.length > 64
    || !Number.isFinite(Date.parse(record.checkedAt))) return false;
  if (!Array.isArray(record.claims) || record.claims.length !== claims.length) return false;
  if (!record.claims.every((r, i) => validClaimRecord(r, claims[i], ctx))) return false;
  const engines = [...new Set(record.claims.map((r) => r.engine).filter(Boolean))].join(",") || null;
  if ((record.engine ?? null) !== engines) return false;
  return record.verdict === aggregateVerdict(record.claims);
}

function claimCacheKey(claim, dtu, deps) {
  const route = routeFor(claim, dtu, deps);
  return hashValue({
    v: SCRUTINY_VERSION,
    // Exact claim text: case and wording are part of the claim
    // (P(n) and p(n) are different claims).
    claim,
    kind: route.kind,
    smt: route.kind === "prepared" ? preparedSmtFor(dtu, claim) : null,
    numeric: route.kind === "numeric" ? numericSpecFor(dtu, claim) : null,
  });
}

function validCachedClaim(entry, claim, dtu, deps) {
  return validClaimRecord(entry, claim, { dtu, deps });
}

// ── Files: atomic writes, quarantine, locking ───────────────────────────────
async function writeTextAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
  try {
    const handle = await open(tmp, "wx");
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally { await handle.close(); }
    await rename(tmp, file);
  } catch (e) {
    try { await unlink(tmp); } catch { /* already gone */ }
    throw e;
  }
}

async function writeJsonAtomic(file, value) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  await writeTextAtomic(file, text);
  return text;
}

// Summary errors are bounded: one hostile pack/manifest must not
// turn the report itself into an unbounded allocation. The cap is
// named once in the list, never silent.
const MAX_SUMMARY_ERRORS = 1000;
function pushBoundedError(errors, entry) {
  if (errors.length < MAX_SUMMARY_ERRORS) { errors.push(entry); return; }
  if (errors.length === MAX_SUMMARY_ERRORS) {
    errors.push({ pack: null, reason: "errors_truncated:further errors omitted" });
  }
}

// Read bounds: seed packs in the repo are ~1.6 MB at largest; the
// caps leave an order of magnitude of headroom while keeping a
// hostile or accidental giant file from being loaded whole. Reads
// are regular-file-only, opened O_NONBLOCK so a FIFO (or a symlink
// to one) is reported instead of blocking the batch forever on a
// writer that never comes; the fstat on the open handle, not the
// path, decides, so a swap between check and read cannot smuggle
// a FIFO or an oversized file in.
export const MAX_PACK_BYTES = 16 * 1024 * 1024;
export const MAX_STATE_BYTES = 16 * 1024 * 1024;
export const MAX_MANIFEST_BYTES = 1024 * 1024;
export const MAX_PACKS = 10_000;

// Exported for tests. The read itself is chunked and stops one
// byte past the bound: checking fstat size then readFile() whole
// let a file that grows between the check and the read (an
// appending writer, a swapped-in giant) load unbounded into memory
// before the after-the-fact length check rejected it. ino/mtimeMs
// come from the same open handle as the bytes, so lock identity
// always describes the file actually read. A file that changes
// during the read (size/mtime/ctime move, or fewer bytes than the
// fstat promised) is a torn read: the bytes may splice two
// versions, so the read retries a bounded number of times and
// then reports torn_read with no raw content — callers must not
// quarantine, patch, or overwrite on the strength of a splice.
// `hooks.onStat(file, attempt)` is a test seam for these races.
export async function readBoundedFile(file, maxBytes, hooks = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let handle;
    try {
      handle = await open(file, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK || 0));
    } catch (e) {
      if (e?.code === "ENOENT") return { ok: false, missing: true };
      return { ok: false, error: e, reason: "unreadable" };
    }
    try {
      const info = await handle.stat();
      const meta = { ino: info.ino, mtimeMs: info.mtimeMs };
      if (!info.isFile()) return { ok: false, reason: "not_regular_file", ...meta };
      if (info.size > maxBytes) return { ok: false, reason: "too_large", ...meta };
      await hooks.onStat?.(file, attempt);
      const chunks = [];
      let total = 0;
      for (;;) {
        const chunk = Buffer.alloc(Math.min(64 * 1024, maxBytes + 1 - total));
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
        if (!bytesRead) break;
        chunks.push(chunk.subarray(0, bytesRead));
        total += bytesRead;
        if (total > maxBytes) return { ok: false, reason: "too_large", ...meta };
      }
      const after = await handle.stat();
      const torn = total !== info.size
        || after.size !== info.size
        || after.mtimeMs !== info.mtimeMs
        || after.ctimeMs !== info.ctimeMs
        || after.ino !== info.ino;
      if (torn) {
        if (attempt < 2) continue;
        return { ok: false, reason: "torn_read", ...meta };
      }
      return { ok: true, raw: Buffer.concat(chunks, total).toString("utf8"), ...meta };
    } catch (e) {
      return { ok: false, error: e, reason: "unreadable" };
    } finally {
      try { await handle.close(); } catch { /* already closed */ }
    }
  }
  return { ok: false, reason: "torn_read" };
}

async function readJsonFile(file, maxBytes = MAX_PACK_BYTES, hooks = {}) {
  // Returns { ok, value, raw, ino, mtimeMs } | { ok:false, missing:true }
  //       | { ok:false, reason: "too_large"|"not_regular_file"|"torn_read"|"unreadable" }
  //       | { ok:false, error, raw } for unparseable JSON.
  const read = await readBoundedFile(file, maxBytes, hooks);
  if (!read.ok) return read;
  try {
    return { ok: true, value: JSON.parse(read.raw), raw: read.raw, ino: read.ino, mtimeMs: read.mtimeMs };
  } catch (e) { return { ok: false, error: e, raw: read.raw, ino: read.ino, mtimeMs: read.mtimeMs }; }
}

async function quarantine(file, now) {
  const stamp = String(now()).replace(/[^0-9A-Za-z]+/g, "-");
  const dest = `${file}.corrupt-${stamp}-${process.pid}`;
  await rename(file, dest);
  return dest;
}

const LOCK_STALE_MS = 6 * 3600_000;
const LOCK_HEARTBEAT_MS = 60_000;
const MAX_LOCK_BYTES = 64 * 1024;

// Read the current lock holder without ever blocking on a planted
// FIFO or loading a giant file. Returns null when there is no lock,
// { unreadable:true } when something is there but cannot be read as
// a lock record (treated as a live holder: never stolen blind).
// Identity (ino) is the lock path entry itself via lstat — the
// entry rename actually moves — while content/mtime come from the
// file it resolves to. A dangling symlink is its own case: open
// reports ENOENT, creation reports EEXIST, and treating it as
// "no lock" wedged every run forever on the retry loop. No holder
// can hold through a dangling symlink (holders create a regular
// file with wx, which the symlink blocks), so it is stealable by
// inode identity at once; the symlink target is never touched.
async function readLock(lockPath) {
  let entry;
  try {
    entry = await lstat(lockPath);
  } catch (e) {
    return e?.code === "ENOENT" ? null : { unreadable: true };
  }
  const read = await readBoundedFile(lockPath, MAX_LOCK_BYTES);
  if (read.missing) {
    return entry.isSymbolicLink()
      ? { unreadable: true, dangling: true, ino: entry.ino, mtimeMs: entry.mtimeMs }
      : null;
  }
  if (!read.ok) {
    return {
      unreadable: true,
      ino: entry.ino,
      mtimeMs: read.mtimeMs !== undefined ? read.mtimeMs : entry.mtimeMs,
    };
  }
  try {
    const parsed = JSON.parse(read.raw);
    return {
      pid: Number.isInteger(parsed?.pid) ? parsed.pid : null,
      token: typeof parsed?.token === "string" ? parsed.token : null,
      atMs: Date.parse(parsed?.at || ""),
      ino: entry.ino,
      mtimeMs: read.mtimeMs,
    };
  } catch {
    return { unreadable: true, ino: entry.ino, mtimeMs: read.mtimeMs };
  }
}

function lockIsStale(holder) {
  if (!holder) return false;
  if (holder.dangling) return true;
  if (holder.unreadable) {
    // An unreadable lock is stale only when its mtime alone is old.
    return Boolean(Number.isFinite(holder.mtimeMs)
      && Date.now() - holder.mtimeMs > LOCK_STALE_MS);
  }
  if (holder.pid && holder.pid !== process.pid) {
    try { process.kill(holder.pid, 0); }
    catch (e) { if (e?.code === "ESRCH") return true; }
  }
  // Age staleness needs BOTH timestamps old. The embedded `at` alone
  // proves nothing: a fresh lock (fresh mtime) whose holder's clock
  // is skewed, or a just-written lock carrying an old `at`, is a
  // live run — stealing it races two batches. A future `at` is
  // likewise not stale. When `at` is unparseable, mtime decides.
  // The heartbeat below keeps a genuinely live long run's mtime
  // fresh, so both-old really does mean abandoned (pid reuse).
  const nowMs = Date.now();
  if (Number.isFinite(holder.atMs) && holder.atMs > nowMs) return false;
  const bornMs = Number.isFinite(holder.atMs)
    ? Math.max(holder.atMs, holder.mtimeMs)
    : holder.mtimeMs;
  return Number.isFinite(bornMs) && nowMs - bornMs > LOCK_STALE_MS;
}

// Move a lock file aside atomically and check it is the one we meant
// to move. Rename-then-verify closes the steal/release race where
// unlink-by-path deletes a successor's fresh lock: whoever renames
// first wins, and a mismatched file is linked back, never deleted.
// A tokenless (unreadable or tokenless) holder is matched by inode
// only — matching "also unreadable" deleted a fresh unreadable
// successor lock that happened to replace the stale one. With
// hooks.requireStale (the steal path), freshness is rechecked on
// the displaced file itself: a holder that heartbeated between the
// stale judgment and the rename is linked back, not stolen. When
// the link-back itself conflicts (a third holder already recreated
// the path), the displaced lock is preserved aside and named in the
// result; unlinking it would silently destroy a live holder's lock
// record. Exported for tests; `hooks.onDisplaced(aside)` is a test
// seam for the link-back/freshness races.
export async function moveLockAside(lockPath, expectedToken, expectedIno, hooks = {}) {
  const aside = `${lockPath}.aside-${process.pid}-${randomUUID()}`;
  try { await rename(lockPath, aside); }
  catch (e) { return e?.code === "ENOENT" ? { gone: true } : { error: e }; }
  await hooks.onDisplaced?.(aside);
  const moved = await readLock(aside);
  const matches = Boolean(moved)
    && (expectedToken ? moved.token === expectedToken
      : expectedIno !== undefined && expectedIno !== null && moved.ino === expectedIno);
  if (matches && (!hooks.requireStale || lockIsStale(moved))) {
    try { await unlink(aside); } catch { /* already gone */ }
    return { moved: true };
  }
  // We displaced someone else's lock (or a holder that turned out
  // fresh): put it back if the path is still free, and report the
  // conflict either way, naming any preserved aside file.
  try {
    // A displaced symlink is recreated as a symlink (link() would
    // hard-link its target, or fail outright when dangling);
    // symlink() fails EEXIST if a third holder recreated the path,
    // same no-overwrite guarantee as link().
    const asideEntry = await lstat(aside);
    if (asideEntry.isSymbolicLink()) {
      await symlink(await readlink(aside), lockPath);
    } else {
      await link(aside, lockPath);
    }
  } catch (e) {
    let preserved = null;
    try { await lstat(aside); preserved = aside; } catch { /* aside itself gone */ }
    return { conflict: true, aside: preserved, linkError: e };
  }
  try { await unlink(aside); } catch { /* already gone */ }
  return { conflict: true, aside: null };
}

// Heartbeat touch, exported for tests: open the lock path and touch
// it through the handle only when the opened inode is still ours
// and still carries our token. Touching by path after a token read
// refreshed a successor's lock when the steal/replace landed
// between the read and the utimes; touching through a verified
// handle can only ever touch our own (possibly displaced) inode.
export async function touchLockIfOwned(lockPath, token, ino) {
  let handle;
  try {
    handle = await open(lockPath, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK || 0));
  } catch { return false; }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.ino !== ino) return false;
    const chunks = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.alloc(Math.min(64 * 1024, MAX_LOCK_BYTES + 1 - total));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      chunks.push(chunk.subarray(0, bytesRead));
      total += bytesRead;
      if (total > MAX_LOCK_BYTES) return false;
    }
    let parsed = null;
    try { parsed = JSON.parse(Buffer.concat(chunks, total).toString("utf8")); } catch { return false; }
    if (parsed?.token !== token) return false;
    const now = new Date();
    await handle.utimes(now, now);
    return true;
  } catch {
    return false;
  } finally {
    try { await handle.close(); } catch { /* already closed */ }
  }
}

// Exported for tests. The release function returns the
// moveLockAside result so callers can name a displaced/preserved
// successor lock instead of discarding the conflict.
export async function acquireLock(statePath) {
  const lockPath = `${statePath}.lock`;
  await mkdir(path.dirname(statePath), { recursive: true });
  const token = randomUUID();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const handle = await open(lockPath, "wx");
      let lockIno = null;
      try {
        lockIno = (await handle.stat()).ino;
        await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token }));
        await handle.sync();
      } catch (e) {
        try { await handle.close(); } catch { /* already closed */ }
        // Remove only the entry we created, by inode identity: the
        // path may already hold a successor.
        if (lockIno !== null) await moveLockAside(lockPath, null, lockIno);
        throw e;
      }
      await handle.close();
      // Heartbeat: a capped batch with model calls can legitimately
      // run for hours; touching our own lock (inode+token verified,
      // through the handle) keeps age-staleness meaning
      // "abandoned", not "slow", and never refreshes a successor.
      const heartbeat = setInterval(() => {
        touchLockIfOwned(lockPath, token, lockIno).catch(() => {});
      }, LOCK_HEARTBEAT_MS);
      heartbeat.unref?.();
      return async () => {
        clearInterval(heartbeat);
        // Release only our own lock, via rename-verify: if it was
        // stolen as stale and a successor holds it now, deleting by
        // path would unlock a live run. The result names any
        // displaced lock preserved aside.
        return moveLockAside(lockPath, token, undefined);
      };
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
      const holder = await readLock(lockPath);
      if (!holder) continue; // raced away: retry creation
      if (!lockIsStale(holder)) {
        throw new Error(`scrutiny already running${holder.pid ? ` (pid ${holder.pid})` : ""}: ${lockPath}`);
      }
      const moved = await moveLockAside(lockPath, holder.token, holder.ino, { requireStale: true });
      if (moved.conflict) {
        throw new Error(`scrutiny already running: ${lockPath}`
          + (moved.aside ? ` (displaced lock preserved at ${moved.aside})` : ""));
      }
      if (moved.error) throw moved.error;
      // Stale lock moved aside (or gone): retry creation. If another
      // stealer won the recreate, the next loop sees its fresh lock
      // and refuses — exactly one holder survives.
    }
  }
  throw new Error(`scrutiny already running: ${lockPath}`);
}

function isStateFileName(name) {
  return name === "manifest.json"
    || name === "scrutiny-state.json"
    || name.endsWith(".scrutiny-state.json")
    || /\.corrupt-/.test(name)
    || name.endsWith(".lock")
    || /\.lock\.aside-/.test(name)
    || /\.tmp-/.test(name);
}

// Lexical containment is not containment: a pack (or a directory on
// its path) can be a symlink out of the seed dir, and reading — worse,
// rewriting — through it escapes. Resolve the real path and require
// it inside the seed dir's real path. A genuinely missing pack is
// kept so the run reports pack_missing; a dangling symlink is an
// escape attempt, not a missing pack.
async function confinedRealPath(seedReal, candidate) {
  let real;
  try {
    real = await realpath(candidate);
  } catch (e) {
    if (e?.code === "ENOENT") {
      try { await lstat(candidate); return { dangling: true }; }
      catch { return { missing: true }; }
    }
    return { outside: true };
  }
  const rel = path.relative(seedReal, real);
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return { outside: true };
  }
  return { real };
}

// Bounded-concurrency map preserving input order: confined-path
// checks over a 10k-pack scan are independent realpath calls, and
// running them one at a time made the scan itself the bottleneck.
async function mapBounded(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

// Exported for tests (the truncation report is only visible here).
// `hooks` is the readBoundedFile test seam, threaded to the
// manifest read.
export async function listSeedPacksDetailed(seedDir, errors, hooks = {}) {
  const seedReal = await realpath(seedDir);
  const manifestPath = path.join(seedDir, "manifest.json");
  const manifestConfined = await confinedRealPath(seedReal, manifestPath);
  let manifest = { ok: false, missing: true };
  if (manifestConfined.outside || manifestConfined.dangling) {
    pushBoundedError(errors, { pack: "manifest.json", reason: "manifest_path_outside_seed_dir" });
  } else if (!manifestConfined.missing) {
    manifest = await readJsonFile(manifestPath, MAX_MANIFEST_BYTES, hooks);
  }
  if (manifest.ok) {
    if (!isPlainObject(manifest.value) || !Array.isArray(manifest.value.packs)
      || manifest.value.packs.length > MAX_PACKS) {
      pushBoundedError(errors, {
        pack: "manifest.json",
        reason: Array.isArray(manifest.value?.packs)
          && manifest.value.packs.length > MAX_PACKS
          ? `pack_scan_truncated:manifest lists ${manifest.value.packs.length} packs, cap ${MAX_PACKS}`
          : "invalid_manifest",
      });
    } else {
      const outcomes = await mapBounded(manifest.value.packs, 64, async (entry) => {
        const file = isPlainObject(entry) ? entry.file : null;
        if (typeof file !== "string" || !file.endsWith(".json") || path.isAbsolute(file)) {
          return { error: { pack: String(file), reason: "invalid_pack_path" } };
        }
        const resolved = path.resolve(seedDir, file);
        const rel = path.relative(path.resolve(seedDir), resolved);
        if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`)
          || path.isAbsolute(rel) || isStateFileName(path.basename(file))) {
          return { error: { pack: file, reason: "pack_path_outside_seed_dir" } };
        }
        const confined = await confinedRealPath(seedReal, resolved);
        if (confined.outside || confined.dangling) {
          return { error: { pack: file, reason: "pack_path_outside_seed_dir" } };
        }
        return { rel, key: confined.real || rel };
      });
      const seen = new Set();
      const packs = [];
      for (const outcome of outcomes) {
        if (outcome.error) { pushBoundedError(errors, outcome.error); continue; }
        if (!seen.has(outcome.key)) { seen.add(outcome.key); packs.push(outcome.rel); }
      }
      return packs;
    }
  } else if (!manifest.missing) {
    if (manifest.reason === "torn_read") {
      // A manifest changing under the read is transient, not
      // corrupt: falling back to a directory scan could process
      // (and rewrite) packs the manifest excludes. Report and
      // scan nothing this run; the next run reads it whole.
      pushBoundedError(errors, { pack: "manifest.json", reason: "manifest_torn_read" });
      return [];
    }
    pushBoundedError(errors, { pack: "manifest.json", reason: "corrupt_manifest" });
  }
  // Bounded directory scan: opendir iterates entries without
  // materialising the whole directory (readdir loaded every name,
  // however many millions, before the cap applied). Matching
  // packs are counted exactly for the truncation report, while
  // only the lexicographically first MAX_PACKS names are kept —
  // the same set the sorted readdir scan produced — by periodic
  // sort-and-truncate, so memory stays O(MAX_PACKS).
  let foundCount = 0;
  let kept = [];
  const dirHandle = await opendir(seedDir);
  for await (const entry of dirHandle) {
    const name = entry.name;
    if (!name.endsWith(".json") || isStateFileName(name)) continue;
    foundCount += 1;
    kept.push(name);
    if (kept.length >= MAX_PACKS * 2) {
      kept.sort();
      kept = kept.slice(0, MAX_PACKS);
    }
  }
  kept.sort();
  const names = kept.slice(0, MAX_PACKS);
  if (foundCount > MAX_PACKS) {
    // Truncation is reported with both counts, never silent: packs
    // past the cap are unscanned, and the operator must know the
    // batch did not cover the whole directory.
    pushBoundedError(errors, {
      pack: null,
      reason: `pack_scan_truncated:${foundCount} packs found, first ${MAX_PACKS} scanned`,
    });
  }
  const confinedList = await mapBounded(names, 64,
    (name) => confinedRealPath(seedReal, path.join(seedDir, name)));
  const packs = [];
  const seen = new Set();
  names.forEach((name, i) => {
    const confined = confinedList[i];
    if (confined.outside || confined.dangling) {
      pushBoundedError(errors, { pack: name, reason: "pack_path_outside_seed_dir" });
      return;
    }
    const key = confined.real || name;
    if (!seen.has(key)) { seen.add(key); packs.push(name); }
  });
  return packs;
}

export async function listSeedPacks(seedDir) {
  return listSeedPacksDetailed(seedDir, []);
}

// ── Pack rewrite: textual patch, never reserialise ──────────────────────────
// Rewriting a pack through JSON.parse + JSON.stringify destroys data
// the scrutiny run does not own: integers past 2^53 lose precision,
// 1e999 becomes null, -0 becomes 0, and duplicate keys collapse. The
// verdict is therefore patched into the raw text: only the effective
// (last, as JSON.parse reads it) meta.scrutiny value span changes, or
// a meta/scrutiny member is inserted; every other byte is preserved,
// shadowed duplicate keys included.
function scanJsonString(raw, i) {
  let j = i + 1;
  while (j < raw.length) {
    if (raw[j] === "\\") { j += 2; continue; }
    if (raw[j] === '"') return j + 1;
    j += 1;
  }
  throw new Error("unterminated JSON string in pack");
}

function skipJsonWs(raw, i) {
  while (i < raw.length && /\s/.test(raw[i])) i += 1;
  return i;
}

// End index (exclusive) of the JSON value starting at or after i.
// Iterative with an explicit closer stack: a DTU nested thousands of
// levels deep (JSON.parse accepts it) must patch like any other,
// not throw and abort the write batch.
function scanJsonValue(raw, i) {
  i = skipJsonWs(raw, i);
  const c = raw[i];
  if (c === '"') return scanJsonString(raw, i);
  if (c !== "{" && c !== "[") {
    let j = i;
    while (j < raw.length && !/[\s,\]}]/.test(raw[j])) j += 1;
    if (j === i) throw new Error("malformed JSON value in pack");
    return j;
  }
  const closers = [c === "{" ? "}" : "]"];
  let j = i + 1;
  while (closers.length) {
    j = skipJsonWs(raw, j);
    const ch = raw[j];
    if (ch === undefined) throw new Error("malformed JSON in pack");
    if (ch === closers[closers.length - 1]) { closers.pop(); j += 1; continue; }
    if (ch === "," || ch === ":") { j += 1; continue; }
    if (ch === '"') { j = scanJsonString(raw, j); continue; }
    if (ch === "{" || ch === "[") { closers.push(ch === "{" ? "}" : "]"); j += 1; continue; }
    // Primitive (number/true/false/null): runs to the next delimiter.
    let k = j;
    while (k < raw.length && !/[\s,\]}:]/.test(raw[k])) k += 1;
    if (k === j) throw new Error("malformed JSON value in pack");
    j = k;
  }
  return j;
}

// Members of the JSON object whose "{" is at `start`:
// [{ key, valueStart, valueEnd }], plus the object's end index.
function jsonObjectMembers(raw, start) {
  const members = [];
  let j = skipJsonWs(raw, start + 1);
  if (raw[j] === "}") return { members, end: j + 1 };
  for (;;) {
    const keyStart = skipJsonWs(raw, j);
    const keyEnd = scanJsonString(raw, keyStart);
    const key = JSON.parse(raw.slice(keyStart, keyEnd));
    j = skipJsonWs(raw, keyEnd);
    if (raw[j] !== ":") throw new Error("malformed JSON object in pack");
    const valueStart = skipJsonWs(raw, j + 1);
    const valueEnd = scanJsonValue(raw, valueStart);
    members.push({ key, valueStart, valueEnd });
    j = skipJsonWs(raw, valueEnd);
    if (raw[j] === ",") { j += 1; continue; }
    if (raw[j] === "}") return { members, end: j + 1 };
    throw new Error("malformed JSON object in pack");
  }
}

function patchDtuObjectText(text, record) {
  const scrutinyJson = JSON.stringify({ ...record, scope: "private" });
  const start = skipJsonWs(text, 0);
  if (text[start] !== "{") throw new Error("pack entry is not a JSON object");
  const { members, end } = jsonObjectMembers(text, start);
  const meta = [...members].reverse().find((m) => m.key === "meta");
  if (!meta) {
    const insert = `${members.length ? "," : ""}"meta":{"scrutiny":${scrutinyJson}}`;
    return `${text.slice(0, end - 1)}${insert}${text.slice(end - 1)}`;
  }
  if (text[meta.valueStart] !== "{") {
    // A present but non-object meta is data we do not own; replacing
    // its span would destroy it. Refuse the patch instead.
    throw new Error("meta_not_object: DTU meta is present but not an object");
  }
  const metaObj = jsonObjectMembers(text, meta.valueStart);
  const scrutiny = [...metaObj.members].reverse().find((m) => m.key === "scrutiny");
  if (scrutiny) {
    return `${text.slice(0, scrutiny.valueStart)}${scrutinyJson}${text.slice(scrutiny.valueEnd)}`;
  }
  const insert = `${metaObj.members.length ? "," : ""}"scrutiny":${scrutinyJson}`;
  return `${text.slice(0, metaObj.end - 1)}${insert}${text.slice(metaObj.end - 1)}`;
}

/**
 * Patch scrutiny records into raw pack text. `edits` maps pack index
 * to record. Exported for tests; the input must already have parsed
 * as a JSON array.
 */
export function patchPackText(raw, edits) {
  const start = skipJsonWs(raw, 0);
  if (raw[start] !== "[") throw new Error("pack is not a JSON array");
  const elements = [];
  let j = skipJsonWs(raw, start + 1);
  if (raw[j] !== "]") {
    for (;;) {
      const elStart = skipJsonWs(raw, j);
      const elEnd = scanJsonValue(raw, elStart);
      elements.push({ start: elStart, end: elEnd });
      j = skipJsonWs(raw, elEnd);
      if (raw[j] === ",") { j += 1; continue; }
      break;
    }
  }
  // Build in one ascending pass: splicing the whole pack text per
  // edit is quadratic on a thousand-DTU pack.
  const parts = [];
  let cursor = 0;
  const indices = [...edits.keys()].sort((a, b) => a - b);
  for (const index of indices) {
    const el = elements[index];
    if (!el) throw new Error(`pack index ${index} out of range`);
    parts.push(raw.slice(cursor, el.start));
    parts.push(patchDtuObjectText(raw.slice(el.start, el.end), edits.get(index)));
    cursor = el.end;
  }
  parts.push(raw.slice(cursor));
  return parts.join("");
}

async function loadState(statePath, now, summary, hooks = {}) {
  const fresh = () => ({ version: SCRUTINY_VERSION, dtus: {}, claims: {} });
  const read = await readJsonFile(statePath, MAX_STATE_BYTES, hooks);
  if (read.missing) return { state: fresh(), dirty: true, baselineRaw: null };
  if (read.reason === "torn_read") {
    // State changing under the read is a live writer, not corrupt
    // state: quarantining would move the writer's file mid-write
    // and a fresh state would silently replace it. Abort named;
    // the lock release in the caller still runs, and a rerun
    // reads the settled file whole.
    throw new Error(`state_torn_read: ${statePath} changed during read; rerun when the writer settles`);
  }
  const shapeOk = read.ok && isPlainObject(read.value)
    && exactKeys(read.value, ["version", "dtus", "claims"])
    && read.value.version === SCRUTINY_VERSION
    && isPlainObject(read.value.dtus) && isPlainObject(read.value.claims);
  if (!shapeOk) {
    // Corrupt, wrong-shaped, or old-version state is preserved under a
    // quarantine name and the run starts fresh — never silently
    // overwritten, never trusted.
    const dest = await quarantine(statePath, now);
    summary.stateRecovered = true;
    pushBoundedError(summary.errors, { pack: null, reason: `state_quarantined:${path.basename(dest)}` });
    return { state: fresh(), dirty: true, baselineRaw: null };
  }
  return { state: read.value, dirty: false, baselineRaw: read.raw };
}

function validateCap(name, value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`runScrutiny: ${name} must be a non-negative integer`);
  }
  return value;
}

/**
 * Run the batch over the seed packs.
 * opts: { seedDir, statePath, write, maxClaims, maxCost, useModel, deps,
 *         now } — caps bound claims sent to a checker/model and their
 *         worst-case cost; free claims never consume either cap.
 */
export async function runScrutiny(opts = {}) {
  const seedDir = opts.seedDir;
  if (!seedDir) throw new Error("runScrutiny: seedDir required");
  // Default state lives beside the seed dir, not inside it, so it can
  // never be committed as part of the seed packs.
  const statePath = opts.statePath || path.join(
    path.dirname(path.resolve(seedDir)),
    `${path.basename(path.resolve(seedDir))}.scrutiny-state.json`,
  );
  const maxClaims = validateCap("maxClaims", opts.maxClaims ?? 25);
  const maxCost = validateCap("maxCost", opts.maxCost ?? 25);
  const write = opts.write === true;
  const now = opts.now || (() => new Date().toISOString());
  const deps = { ...(opts.deps || {}), useModel: opts.useModel === true };

  const summary = {
    packs: 0, packsSkipped: 0, dtus: 0, invalidDtus: 0, processed: 0,
    skippedUnchanged: 0, cacheHits: 0, dedupedClaims: 0, checkedClaims: 0,
    costUsed: 0, capped: false, cappedReason: null, stateRecovered: false, errors: [],
    verdicts: { proved: 0, refuted: 0, unknown: 0, not_checkable: 0 },
    results: [],
  };

  const releaseLock = await acquireLock(statePath);
  try {
    const seedReal = await realpath(seedDir);
    const fileHooks = deps.fileHooks || {};
    const {
      state, dirty: stateInitiallyDirty, baselineRaw: stateBaselineRaw,
    } = await loadState(statePath, now, summary, fileHooks);
    const claimMemo = new Map();
    // State saves rewrite the whole state file, so a fixed
    // every-25-DTUs cadence writes O(records^2) bytes over a batch
    // as the state grows. The interval doubles after each save
    // (25 -> 50 -> ... -> 1000 DTUs), unchanged state is never
    // rewritten at all, and the final forced save still lands
    // everything; a crash loses at most one interval of records,
    // which simply recheck on the next run.
    let sinceSave = 0;
    let saveInterval = 25;
    let stateDirty = stateInitiallyDirty;
    let stateWriteFailed = false;
    // Raw state text as last loaded/written by this run. A save
    // re-reads and compares: state changed by an outside writer
    // during the run is preserved and named, never overwritten by
    // a stale in-memory copy (the lock only binds cooperating runs).
    let stateBaseline = stateBaselineRaw;
    let stateChangedReported = false;
    const markStateDirty = () => { stateDirty = true; };
    const saveState = async (force = false) => {
      if (!stateDirty) return;
      if (!force) {
        sinceSave += 1;
        if (sinceSave < saveInterval) return;
      }
      sinceSave = 0;
      saveInterval = Math.min(1000, saveInterval * 2);
      try {
        const current = await readBoundedFile(statePath, MAX_STATE_BYTES);
        const unchanged = (current.ok && current.raw === stateBaseline)
          || (current.missing === true && stateBaseline === null);
        if (!unchanged) {
          if (!stateChangedReported) {
            stateChangedReported = true;
            pushBoundedError(summary.errors, {
              pack: null,
              reason: "state_changed_during_run:outside change preserved, resume cache not overwritten",
            });
          }
          return;
        }
        stateBaseline = await writeJsonAtomic(statePath, state);
        stateDirty = false;
      } catch (e) {
        // Losing the resume cache must not abort checking: report it
        // once and keep going; verdicts still land in the packs.
        if (!stateWriteFailed) {
          stateWriteFailed = true;
          pushBoundedError(summary.errors, {
            pack: null,
            reason: `state_write_failed:${String(e?.message || e).slice(0, 120)}`,
          });
        }
      }
    };

    for (const packFile of await listSeedPacksDetailed(seedDir, summary.errors, fileHooks)) {
      const packPath = path.join(seedDir, packFile);
      const read = await readJsonFile(packPath, MAX_PACK_BYTES, fileHooks);
      if (!read.ok || !Array.isArray(read.value)) {
        // Corrupt/torn packs are reported and left byte-identical.
        summary.packsSkipped += 1;
        pushBoundedError(summary.errors, {
          pack: packFile,
          reason: read.missing ? "pack_missing"
            : read.reason === "too_large" ? "pack_too_large"
              : read.reason === "not_regular_file" ? "pack_not_regular_file"
                : read.reason === "torn_read" ? "pack_torn_read"
                  : "corrupt_pack",
        });
        continue;
      }
      const pack = read.value;
      summary.packs += 1;
      const packEdits = new Map();
      const flushPack = async () => {
        if (!write || !packEdits.size) return;
        try {
          // Re-validate containment at write time (the pack path
          // could have been swapped for a symlink since listing),
          // and write through to the real in-seed target, patching
          // the raw text so untouched data stays byte-identical.
          const confined = await confinedRealPath(seedReal, packPath);
          if (!confined.real) {
            pushBoundedError(summary.errors, { pack: packFile, reason: "pack_path_outside_seed_dir" });
            return;
          }
          // The patch is computed from the text read at scan time;
          // if the pack changed during checking, writing it would
          // silently revert the outside edit. Re-read and compare
          // whole text: a changed/torn pack is preserved and
          // named, its verdicts stay in the state cache.
          const current = await readBoundedFile(confined.real, MAX_PACK_BYTES);
          // A pack swapped for a non-regular file (directory, FIFO)
          // falls through to the write attempt, which fails and is
          // reported pack_write_failed; every other divergence —
          // changed text, torn, oversized, deleted, unreadable —
          // is an outside change to preserve.
          if ((current.ok && current.raw !== read.raw)
            || (!current.ok && current.reason !== "not_regular_file")) {
            pushBoundedError(summary.errors, {
              pack: packFile,
              reason: current.reason === "torn_read"
                ? "pack_torn_read"
                : "pack_changed_during_run:outside change preserved, verdicts not written to pack",
            });
            return;
          }
          await writeTextAtomic(confined.real, patchPackText(read.raw, packEdits));
        } catch (e) {
          // Per-pack isolation: one pack's write failure (path
          // swapped mid-run, disk error, unpatchable entry) is
          // reported and the batch continues with the next pack;
          // it never aborts the run or loses later packs' verdicts.
          pushBoundedError(summary.errors, {
            pack: packFile,
            reason: `pack_write_failed:${String(e?.message || e).slice(0, 120)}`,
          });
        }
      };
      // Queue a verdict for writing unless the DTU's meta is present
      // but not an object, in which case it is preserved untouched
      // and the skip is reported (the verdict still counts and is
      // state-cached; only the in-pack record cannot land).
      const queuePackEdit = (dtuIndex, dtu, record) => {
        if (!write) return;
        if (dtu.meta !== undefined && !isPlainObject(dtu.meta)) {
          pushBoundedError(summary.errors, { pack: packFile, reason: "meta_not_object" });
          return;
        }
        applyScrutiny(dtu, record);
        packEdits.set(dtuIndex, record);
      };

      for (let dtuIndex = 0; dtuIndex < pack.length; dtuIndex += 1) {
        const dtu = pack[dtuIndex];
        if (!isPlainObject(dtu)) {
          summary.invalidDtus += 1;
          pushBoundedError(summary.errors, { pack: packFile, reason: "invalid_dtu" });
          continue;
        }
        summary.dtus += 1;
        try {
          const rawId = typeof dtu.id === "string" && dtu.id ? dtu.id
            : Number.isFinite(dtu.id) ? String(dtu.id) : null;
          const hash = dtuHash(dtu);
          const entries = extractClaimEntries(dtu);
          const claims = entries.map((e) => e.claim);
          const stateKey = rawId ? `${rawId}\u0000${hash}` : `hash:${hash}`;
          const prior = Object.hasOwn(state.dtus, stateKey) ? state.dtus[stateKey] : undefined;
          if (isPlainObject(prior) && exactKeys(prior, ["hash", "record"]) && prior.hash === hash
            && validDtuRecord(prior.record, hash, claims, { dtu, deps })) {
            summary.skippedUnchanged += 1;
            summary.cacheHits += 1;
            summary.verdicts[prior.record.verdict] += 1;
            if (write && JSON.stringify(dtu.meta?.scrutiny) !== JSON.stringify(prior.record)) {
              queuePackEdit(dtuIndex, dtu, prior.record);
            }
            summary.results.push({ id: rawId || "", pack: packFile, verdict: prior.record.verdict, cached: true });
            continue;
          }
          // meta.scrutiny alone is never trusted (it can be pre-planted
          // in a seed pack); without a valid state record we recheck.

          const results = [];
          let deferred = false;
          let deferredReason = null;
          for (const entry of entries) {
            const { claim } = entry;
            if (entry.malformed) {
              // Free and deterministic: recorded as unknown so the
              // DTU can never aggregate to proved, never cached, and
              // never consuming the cap.
              results.push({ ...baseResult(claim), verdict: "unknown", reason: "malformed_claim" });
              continue;
            }
            const key = claimCacheKey(claim, dtu, deps);
            const memo = claimMemo.get(key);
            if (memo && validCachedClaim(memo, claim, dtu, deps)) {
              summary.dedupedClaims += 1;
              results.push({ ...memo, claim });
              continue;
            }
            const cached = Object.hasOwn(state.claims, key) ? state.claims[key] : undefined;
            if (cached && validCachedClaim(cached, claim, dtu, deps)) {
              summary.cacheHits += 1;
              summary.dedupedClaims += 1;
              claimMemo.set(key, cached);
              results.push({ ...cached, claim });
              continue;
            }
            const route = routeFor(claim, dtu, deps);
            if (route.estimate > 0
              && (summary.checkedClaims >= maxClaims
                || summary.costUsed + route.estimate > maxCost)) {
              summary.capped = true;
              deferred = true;
              // Name why: a cap below the worst-case reserve can
              // never run this claim, however many reruns — that is
              // a configuration error to surface, not a deferral
              // that progress will cure.
              const thisReason = route.estimate > maxCost
                ? `cap_below_reserve:${route.kind} reserve=${route.estimate} maxCost=${maxCost} (raise --max-cost to at least ${route.estimate})`
                : summary.checkedClaims >= maxClaims
                  ? (maxClaims === 0
                    ? `cap_below_reserve:${route.kind} reserve=1 claim maxClaims=0 (raise --max-claims to at least 1)`
                    : `claim_cap_exhausted:maxClaims=${maxClaims}`)
                  : `cost_cap_exhausted:maxCost=${maxCost} costUsed=${summary.costUsed} reserve=${route.estimate}`;
              if (!deferredReason
                || (thisReason.startsWith("cap_below_reserve")
                  && !deferredReason.startsWith("cap_below_reserve"))) {
                deferredReason = thisReason;
              }
              if (!summary.cappedReason
                || (deferredReason.startsWith("cap_below_reserve")
                  && !summary.cappedReason.startsWith("cap_below_reserve"))) {
                summary.cappedReason = deferredReason;
              }
              // Do not break: cheaper and free claims behind this
              // one in the SAME DTU must still run, or a
              // cap-below-reserve claim starves its own DTU's other
              // claims on every rerun, exactly as it would the batch.
              continue;
            }
            const r = await checkClaim(claim, dtu, deps);
            // The recorded claim is exact-shape: checkClaim's
            // diagnostic outputs/cost/cacheable never enter the
            // state/pack record (unbounded, and cache validation
            // rejects extra fields).
            const { cost, cacheable, outputs: _outputs, ...record } = r;
            if (route.estimate > 0) summary.checkedClaims += 1;
            summary.costUsed += cost;
            results.push(record);
            if (cacheable && validClaimRecord(record, claim, { dtu, deps })) {
              claimMemo.set(key, record);
              state.claims[key] = record;
              markStateDirty();
            }
          }
          if (deferred) {
            // Leave this DTU unrecorded so the next run resumes it;
            // claims already checked stay in the claim cache. Keep
            // scanning: cheaper and free claims behind a capped one
            // (above all a cap below one route's reserve) must still
            // run, or that one claim starves the whole batch forever.
            summary.results.push({
              id: rawId || "", pack: packFile, verdict: null, deferred: true, reason: deferredReason,
            });
            await saveState();
            continue;
          }

          const verdict = aggregateVerdict(results);
          const record = {
            verdict,
            hash,
            version: SCRUTINY_VERSION,
            scope: "private",
            checkedAt: now(),
            engine: [...new Set(results.map((r) => r.engine).filter(Boolean))].join(",") || null,
            claims: results,
          };
          summary.processed += 1;
          summary.verdicts[verdict] += 1;
          summary.results.push({ id: rawId || "", pack: packFile, verdict, cached: false });
          // Unknown is never state-cached: it retries next run. The
          // meta record is still written for visibility, but the skip
          // path above requires a valid state record, so a written
          // unknown can never freeze the DTU.
          if (verdict !== "unknown" && validDtuRecord(record, hash, claims, { dtu, deps })) {
            state.dtus[stateKey] = { hash, record };
            markStateDirty();
          }
          queuePackEdit(dtuIndex, dtu, record);
          await saveState();
        } catch (e) {
          pushBoundedError(summary.errors, {
            pack: packFile,
            reason: `dtu_error:${String(e?.message || e).slice(0, 120)}`,
          });
          summary.verdicts.unknown += 1;
          summary.results.push({ id: String(dtu.id || ""), pack: packFile, verdict: "unknown", cached: false });
        }
      }
      await flushPack();
    }
    await saveState(true);
    return summary;
  } finally {
    // Release naming: a displaced successor lock (linked back, or
    // preserved aside when link-back conflicts) is named in the
    // summary, never silently discarded with the release result.
    const released = await releaseLock().catch((e) => ({ error: e }));
    if (released?.conflict || released?.error) {
      pushBoundedError(summary.errors, {
        pack: null,
        reason: released.aside
          ? `lock_release_conflict:displaced lock preserved at ${released.aside}`
          : released.error
            ? `lock_release_failed:${String(released.error?.message || released.error).slice(0, 120)}`
            : "lock_release_conflict:displaced successor lock linked back",
      });
    }
  }
}
