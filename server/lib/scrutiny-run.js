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
// and a displaced successor lock is linked back or, on conflict,
// preserved aside and named, never deleted; corrupt state/pack
// files are quarantined/reported, never silently overwritten;
// manifest packs must resolve inside the seed dir (symlinks
// included) and scan truncation past the pack cap is reported with
// counts; pack/state/manifest reads are regular-file-only and
// size-bounded in the read itself, so a file growing past the bound
// mid-read is rejected without loading it whole (a FIFO pack is
// reported, it never blocks the batch); state saves throttle on a
// doubling interval and unchanged state is not rewritten; and pack
// rewrites patch only the
// meta.scrutiny span of the raw text, preserving a non-object meta
// untouched instead of replacing it.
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
import { rename, readdir, mkdir, open, unlink, stat, realpath, lstat, link, utimes } from "node:fs/promises";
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
    if (isPlainObject(byClaim) && claim in byClaim) {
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
    if (isPlainObject(byClaim) && claim in byClaim) return usableNumericSpec(byClaim[claim]);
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

// Numeric spec validation: an invalid spec is unknown, never a
// refutation, and never reaches a solver.
function validateNumericSpec(spec) {
  if (!isPlainObject(spec.expected) || !Object.keys(spec.expected).length) return "no_expectation";
  for (const want of Object.values(spec.expected)) {
    if (!Number.isFinite(want)) return "invalid_expectation";
  }
  if (spec.tolerance !== undefined
    && (!Number.isFinite(spec.tolerance) || spec.tolerance < 0)) return "invalid_tolerance";
  if (spec.inputs !== undefined && !isPlainObject(spec.inputs)) return "invalid_inputs";
  if (Array.isArray(spec.chain)) {
    if (!spec.chain.length || spec.chain.length > 1000
      || spec.chain.some((s) => !isPlainObject(s))) return "invalid_chain";
  }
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
// else, bounded in count and text length so failure evidence
// cannot bloat the state/pack record past its own read bound —
// a raw string entry was previously produced but never
// cache-valid, so those refutations re-ran the solver every run,
// and junk entries ({ junk: true }, a passing margin) rode along
// as if they were evidence.
const MAX_FAILURE_ENTRIES = 100;
const capFailureText = (v, max = 2000) => (v.length > max
  ? `${v.slice(0, max)}…[truncated]` : v);

function normaliseFailureEntry(entry) {
  if (nonEmptyString(entry)) return { status: "FAIL", detail: capFailureText(entry) };
  if (!isPlainObject(entry)) return null;
  if (Number.isFinite(entry.demand) && Number.isFinite(entry.capacity)
    && entry.demand > entry.capacity) {
    const out = {};
    if (nonEmptyString(entry.check)) out.check = capFailureText(entry.check, 500);
    if (nonEmptyString(entry.name)) out.name = capFailureText(entry.name, 500);
    out.demand = entry.demand;
    out.capacity = entry.capacity;
    if (nonEmptyString(entry.unit)) out.unit = capFailureText(entry.unit, 100);
    if (Number.isFinite(entry.utilization)) out.utilization = entry.utilization;
    return out;
  }
  if ((nonEmptyString(entry.name) || nonEmptyString(entry.check))
    && nonEmptyString(entry.detail)) {
    const out = {};
    if (nonEmptyString(entry.name)) out.name = capFailureText(entry.name, 500);
    if (nonEmptyString(entry.check)) out.check = capFailureText(entry.check, 500);
    out.detail = capFailureText(entry.detail);
    return out;
  }
  if (nonEmptyString(entry.kind) && nonEmptyString(entry.reason)) {
    return { kind: capFailureText(entry.kind, 500), reason: capFailureText(entry.reason) };
  }
  if (entry.status === "FAIL" && nonEmptyString(entry.detail)) {
    return { status: "FAIL", detail: capFailureText(entry.detail) };
  }
  return null;
}

function normaliseFailureEntries(failures) {
  if (!Array.isArray(failures)) return null;
  const entries = failures.map(normaliseFailureEntry).filter(Boolean)
    .slice(0, MAX_FAILURE_ENTRIES);
  return entries.length ? entries : null;
}

async function checkNumeric(spec, deps) {
  const invalid = validateNumericSpec(spec);
  const chainLength = Array.isArray(spec.chain) ? spec.chain.length : 1;
  if (invalid) {
    return { verdict: "unknown", engine: null, reason: invalid, counterexample: null, cost: 0 };
  }
  const expected = spec.expected;
  const tolerance = spec.tolerance === undefined ? 1e-9 : spec.tolerance;
  let outputs = null;
  let engine = null;
  let status = null;
  let failures = null;

  if (Array.isArray(spec.chain)) {
    engine = "solver-chain";
    const runChainAsync = deps.runChainAsync
      || (await import("./conkay/compose/chain.js")).runChainAsync;
    const r = await runChainAsync(spec.chain, deps.chainOpts || {});
    if (!isPlainObject(r) || r.ok === false || !Array.isArray(r.steps)) {
      return { verdict: "unknown", engine, reason: "invalid_chain", counterexample: null, cost: chainLength };
    }
    if (r.verdict === "NOT_COMPUTED" || r.steps.some((s) => s?.status === "NOT_COMPUTED")) {
      const step = r.steps.find((s) => s?.status === "NOT_COMPUTED");
      return { verdict: "unknown", engine, reason: step?.reason || "not_computed", counterexample: null, cost: chainLength };
    }
    outputs = {};
    for (const step of r.steps) {
      for (const [key, value] of Object.entries(isPlainObject(step?.outputs) ? step.outputs : {})) {
        const num = numericValue(value);
        if (key in outputs && outputs[key] !== num) {
          return { verdict: "unknown", engine, reason: `duplicate_output:${key}`, counterexample: null, cost: chainLength };
        }
        outputs[key] = num;
      }
    }
    status = r.verdict || (r.steps.some((s) => s?.status === "FAIL") ? "FAIL" : "PASS");
    failures = normaliseFailureEntries(r.steps.flatMap((s) => (Array.isArray(s?.margins)
      ? s.margins : [])));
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
      return { verdict: "unknown", engine, reason: r.notComputed || r.reason || "not_computed", counterexample: null, cost: 1 };
    }
    outputs = {};
    for (const [key, value] of Object.entries(isPlainObject(r.outputs) ? r.outputs : {})) {
      outputs[key] = numericValue(value);
    }
  }

  if (status !== null && !["PASS", "FAIL", "WARN"].includes(status)) {
    return { verdict: "unknown", engine, reason: `unrecognised_status:${status}`, counterexample: null, cost: chainLength };
  }
  const mismatches = [];
  for (const [key, want] of Object.entries(expected)) {
    const got = outputs?.[key];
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
      out.counterexample = r.counterexample ?? null;
      if (r.verdict === "proven" && out.formalisation) out.verdict = "proved";
      else if (r.verdict === "refuted" && out.formalisation && hasCounterexample(out.counterexample)) out.verdict = "refuted";
      else if (r.verdict === "unavailable") { out.verdict = "unknown"; out.reason = r.reason || "checker_unavailable"; }
      else if (r.verdict === "unformalisable") {
        out.verdict = "not_checkable"; out.reason = r.reason || "unformalisable";
        out.formalisation = null; out.engine = null; out.counterexample = null;
      }
      else { out.verdict = "unknown"; out.reason = r.reason || r.verdict || "unknown"; }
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
    out.counterexample = proof.counterexample ?? null;
    // A model verdict is accepted only with a real formalisation for
    // its engine: valid normalised SMT for z3 (plus a real model when
    // refuted), valid Lean source for lean. Anything else is unknown.
    out.formalisation = out.engine === "z3" && rawFormalisation
      ? normalisePreparedSmt(rawFormalisation)
      : out.engine === "lean" && rawFormalisation
        ? extractLean(rawFormalisation)
        : null;
    const proofVerdict = proof.verdict || null;
    if (proofVerdict === "proven" && out.formalisation && out.engine) out.verdict = "proved";
    else if (proofVerdict === "refuted" && out.formalisation && out.engine === "z3"
      && isCounterexampleModel(out.counterexample, out.formalisation)) out.verdict = "refuted";
    else if (proofVerdict === "not_amenable" || proofVerdict === "unformalisable") {
      out.verdict = "not_checkable";
      out.reason = proof.reason || proofVerdict;
      out.formalisation = null;
      out.engine = null;
      out.counterexample = null;
    } else {
      out.verdict = "unknown";
      out.reason = proof.reason
        || (proofVerdict === "proven" || proofVerdict === "refuted"
          ? "formalisation_missing" : proofVerdict || "unknown");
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
      reason: `${route.kind}_error:${String(e?.message || e).slice(0, 120)}`,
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
function validClaimRecord(r, claim, ctx = null) {
  if (!isPlainObject(r) || r.claim !== claim || r.version !== SCRUTINY_VERSION) return false;
  if (!VERDICTS.includes(r.verdict) || r.verdict === "unknown") return false;
  if (r.reason !== null && r.reason !== undefined && typeof r.reason !== "string") return false;
  const route = ctx ? routeFor(claim, ctx.dtu, ctx.deps) : null;
  if (r.verdict === "not_checkable") {
    if (r.formalisation != null || r.engine != null || r.counterexample != null) return false;
    // Prepared/numeric routes never produce not_checkable.
    return !route || (route.kind !== "prepared" && route.kind !== "numeric");
  }
  // proved | refuted
  if (!(typeof r.formalisation === "string" && r.formalisation.trim())) return false;
  if (!(typeof r.engine === "string" && r.engine.trim())) return false;
  if (r.verdict === "proved" && r.counterexample != null) return false;
  if (r.verdict === "refuted" && !hasCounterexample(r.counterexample)) return false;
  if (route?.kind === "prepared") {
    return r.engine === "z3"
      && r.formalisation === normalisePreparedSmt(preparedSmtFor(ctx.dtu, claim))
      && (r.verdict !== "refuted" || isCounterexampleModel(r.counterexample, r.formalisation));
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
      && (r.verdict !== "refuted" || isCounterexampleModel(r.counterexample, r.formalisation));
  }
  if (r.engine === "lean") {
    return r.verdict === "proved" && extractLean(r.formalisation) === r.formalisation.trim();
  }
  return false;
}

// A numeric counterexample is a non-empty list of plain objects in
// exactly the shapes checkNumeric produces, each internally
// consistent with this spec: an expectation mismatch whose actual
// value lies *outside* tolerance (an actual inside tolerance
// refutes nothing, however the entry is labelled), a margin whose
// finite demand exceeds its capacity, a named verification failure
// with a detail, a kind/reason verdict failure, or a solver FAIL
// marker carrying a detail or the outputs for every expected key.
// Bare shapes — { name }, { detail }, { demand }, a passing margin,
// { status: "FAIL" } alone, a raw string — prove nothing.
function validNumericCounterexample(counterexample, spec) {
  if (!Array.isArray(counterexample) || !counterexample.length) return false;
  const tolerance = spec.tolerance === undefined ? 1e-9 : spec.tolerance;
  return counterexample.every((entry) => {
    if (!isPlainObject(entry) || !Object.keys(entry).length) return false;
    if (typeof entry.key === "string") {
      return entry.key in spec.expected
        && entry.expected === spec.expected[entry.key]
        && Number.isFinite(entry.actual)
        && entry.tolerance === tolerance
        && outsideTolerance(entry.actual, entry.expected, tolerance);
    }
    if ("demand" in entry || "capacity" in entry) {
      return Number.isFinite(entry.demand) && Number.isFinite(entry.capacity)
        && entry.demand > entry.capacity
        && (entry.check === undefined || nonEmptyString(entry.check))
        && (entry.name === undefined || nonEmptyString(entry.name));
    }
    if ((nonEmptyString(entry.name) || nonEmptyString(entry.check))
      && nonEmptyString(entry.detail)) return true;
    if (nonEmptyString(entry.kind) && nonEmptyString(entry.reason)) return true;
    if (entry.status === "FAIL") {
      if (nonEmptyString(entry.detail)) return true;
      return isPlainObject(entry.outputs)
        && Object.keys(spec.expected).every((key) => Number.isFinite(entry.outputs[key]));
    }
    return false;
  });
}

function validDtuRecord(record, hash, claims, ctx = null) {
  if (!isPlainObject(record)) return false;
  if (record.version !== SCRUTINY_VERSION || record.hash !== hash) return false;
  if (record.scope !== "private" || !VERDICTS.includes(record.verdict)) return false;
  if (record.verdict === "unknown") return false; // retryable: never skip
  if (!Number.isFinite(Date.parse(record.checkedAt || ""))) return false;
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
  return writeTextAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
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
// always describes the file actually read. `hooks.onStat` is a
// test seam for the growth race.
export async function readBoundedFile(file, maxBytes, hooks = {}) {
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
    await hooks.onStat?.();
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
    return { ok: true, raw: Buffer.concat(chunks, total).toString("utf8"), ...meta };
  } catch (e) {
    return { ok: false, error: e, reason: "unreadable" };
  } finally {
    try { await handle.close(); } catch { /* already closed */ }
  }
}

async function readJsonFile(file, maxBytes = MAX_PACK_BYTES) {
  // Returns { ok, value, raw } | { ok:false, missing:true }
  //       | { ok:false, reason: "too_large"|"not_regular_file"|"unreadable", raw? }
  //       | { ok:false, error, raw } for unparseable JSON.
  const read = await readBoundedFile(file, maxBytes);
  if (!read.ok) return read;
  try { return { ok: true, value: JSON.parse(read.raw), raw: read.raw }; }
  catch (e) { return { ok: false, error: e, raw: read.raw }; }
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
async function readLock(lockPath) {
  const read = await readBoundedFile(lockPath, MAX_LOCK_BYTES);
  if (read.missing) return null;
  if (!read.ok) {
    if (read.ino !== undefined) {
      return { unreadable: true, ino: read.ino, mtimeMs: read.mtimeMs };
    }
    // The open itself failed (e.g. permissions): fall back to stat
    // for identity/mtime so staleness and steal-matching still work.
    try {
      const info = await stat(lockPath);
      return { unreadable: true, ino: info.ino, mtimeMs: info.mtimeMs };
    } catch (e) {
      return e?.code === "ENOENT" ? null : { unreadable: true };
    }
  }
  try {
    const parsed = JSON.parse(read.raw);
    return {
      pid: Number.isInteger(parsed?.pid) ? parsed.pid : null,
      token: typeof parsed?.token === "string" ? parsed.token : null,
      atMs: Date.parse(parsed?.at || ""),
      ino: read.ino,
      mtimeMs: read.mtimeMs,
    };
  } catch {
    return { unreadable: true, ino: read.ino, mtimeMs: read.mtimeMs };
  }
}

function lockIsStale(holder) {
  if (!holder || holder.unreadable) {
    // An unreadable lock is stale only when its mtime alone is old.
    return Boolean(holder && Number.isFinite(holder.mtimeMs)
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
// successor lock that happened to replace the stale one. When the
// link-back itself conflicts (a third holder already recreated the
// path), the displaced lock is preserved aside and named in the
// result; unlinking it would silently destroy a live holder's lock
// record. Exported for tests; `hooks.onDisplaced` is a test seam
// for the link-back race.
export async function moveLockAside(lockPath, expectedToken, expectedIno, hooks = {}) {
  const aside = `${lockPath}.aside-${process.pid}-${randomUUID()}`;
  try { await rename(lockPath, aside); }
  catch (e) { return e?.code === "ENOENT" ? { gone: true } : { error: e }; }
  await hooks.onDisplaced?.();
  const moved = await readLock(aside);
  const matches = Boolean(moved)
    && (expectedToken ? moved.token === expectedToken
      : expectedIno !== undefined && expectedIno !== null && moved.ino === expectedIno);
  if (matches) {
    try { await unlink(aside); } catch { /* already gone */ }
    return { moved: true };
  }
  // We displaced someone else's lock: put it back if the path is
  // still free, and report the conflict either way.
  try {
    await link(aside, lockPath);
  } catch (e) {
    let preserved = null;
    try { await stat(aside); preserved = aside; } catch { /* aside itself gone */ }
    return { conflict: true, aside: preserved, linkError: e };
  }
  try { await unlink(aside); } catch { /* already gone */ }
  return { conflict: true };
}

async function acquireLock(statePath) {
  const lockPath = `${statePath}.lock`;
  await mkdir(path.dirname(statePath), { recursive: true });
  const token = randomUUID();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const handle = await open(lockPath, "wx");
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token }));
        await handle.sync();
      } catch (e) {
        try { await unlink(lockPath); } catch { /* already gone */ }
        throw e;
      } finally { await handle.close(); }
      // Heartbeat: a capped batch with model calls can legitimately
      // run for hours; touching our own lock (token-verified) keeps
      // age-staleness meaning "abandoned", not "slow".
      const heartbeat = setInterval(async () => {
        try {
          const current = await readLock(lockPath);
          if (current?.token === token) {
            const now = new Date();
            await utimes(lockPath, now, now);
          }
        } catch { /* lock gone or replaced: nothing to touch */ }
      }, LOCK_HEARTBEAT_MS);
      heartbeat.unref?.();
      return async () => {
        clearInterval(heartbeat);
        // Release only our own lock, via rename-verify: if it was
        // stolen as stale and a successor holds it now, deleting by
        // path would unlock a live run.
        await moveLockAside(lockPath, token, undefined);
      };
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
      const holder = await readLock(lockPath);
      if (!holder) continue; // raced away: retry creation
      if (!lockIsStale(holder)) {
        throw new Error(`scrutiny already running${holder.pid ? ` (pid ${holder.pid})` : ""}: ${lockPath}`);
      }
      const moved = await moveLockAside(lockPath, holder.token, holder.ino);
      if (moved.conflict) {
        throw new Error(`scrutiny already running: ${lockPath}`
          + (moved.aside ? ` (displaced lock preserved at ${moved.aside})` : ""));
      }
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
export async function listSeedPacksDetailed(seedDir, errors) {
  const seedReal = await realpath(seedDir);
  const manifestPath = path.join(seedDir, "manifest.json");
  const manifestConfined = await confinedRealPath(seedReal, manifestPath);
  let manifest = { ok: false, missing: true };
  if (manifestConfined.outside || manifestConfined.dangling) {
    errors.push({ pack: "manifest.json", reason: "manifest_path_outside_seed_dir" });
  } else if (!manifestConfined.missing) {
    manifest = await readJsonFile(manifestPath, MAX_MANIFEST_BYTES);
  }
  if (manifest.ok) {
    if (!isPlainObject(manifest.value) || !Array.isArray(manifest.value.packs)
      || manifest.value.packs.length > MAX_PACKS) {
      errors.push({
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
        if (outcome.error) { errors.push(outcome.error); continue; }
        if (!seen.has(outcome.key)) { seen.add(outcome.key); packs.push(outcome.rel); }
      }
      return packs;
    }
  } else if (!manifest.missing) {
    errors.push({ pack: "manifest.json", reason: "corrupt_manifest" });
  }
  const found = (await readdir(seedDir))
    .filter((n) => n.endsWith(".json") && !isStateFileName(n)).sort();
  if (found.length > MAX_PACKS) {
    // Truncation is reported with both counts, never silent: packs
    // past the cap are unscanned, and the operator must know the
    // batch did not cover the whole directory.
    errors.push({
      pack: null,
      reason: `pack_scan_truncated:${found.length} packs found, first ${MAX_PACKS} scanned`,
    });
  }
  const names = found.slice(0, MAX_PACKS);
  const confinedList = await mapBounded(names, 64,
    (name) => confinedRealPath(seedReal, path.join(seedDir, name)));
  const packs = [];
  const seen = new Set();
  names.forEach((name, i) => {
    const confined = confinedList[i];
    if (confined.outside || confined.dangling) {
      errors.push({ pack: name, reason: "pack_path_outside_seed_dir" });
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

async function loadState(statePath, now, summary) {
  const fresh = () => ({ version: SCRUTINY_VERSION, dtus: {}, claims: {} });
  const read = await readJsonFile(statePath, MAX_STATE_BYTES);
  if (read.missing) return { state: fresh(), dirty: true };
  const shapeOk = read.ok && isPlainObject(read.value)
    && read.value.version === SCRUTINY_VERSION
    && isPlainObject(read.value.dtus) && isPlainObject(read.value.claims);
  if (!shapeOk) {
    // Corrupt, wrong-shaped, or old-version state is preserved under a
    // quarantine name and the run starts fresh — never silently
    // overwritten, never trusted.
    const dest = await quarantine(statePath, now);
    summary.stateRecovered = true;
    summary.errors.push({ pack: null, reason: `state_quarantined:${path.basename(dest)}` });
    return { state: fresh(), dirty: true };
  }
  return { state: read.value, dirty: false };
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
    const { state, dirty: stateInitiallyDirty } = await loadState(statePath, now, summary);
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
        await writeJsonAtomic(statePath, state);
        stateDirty = false;
      } catch (e) {
        // Losing the resume cache must not abort checking: report it
        // once and keep going; verdicts still land in the packs.
        if (!stateWriteFailed) {
          stateWriteFailed = true;
          summary.errors.push({
            pack: null,
            reason: `state_write_failed:${String(e?.message || e).slice(0, 120)}`,
          });
        }
      }
    };

    for (const packFile of await listSeedPacksDetailed(seedDir, summary.errors)) {
      const packPath = path.join(seedDir, packFile);
      const read = await readJsonFile(packPath);
      if (!read.ok || !Array.isArray(read.value)) {
        // Corrupt packs are reported and left byte-identical.
        summary.packsSkipped += 1;
        summary.errors.push({
          pack: packFile,
          reason: read.missing ? "pack_missing"
            : read.reason === "too_large" ? "pack_too_large"
              : read.reason === "not_regular_file" ? "pack_not_regular_file"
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
            summary.errors.push({ pack: packFile, reason: "pack_path_outside_seed_dir" });
            return;
          }
          await writeTextAtomic(confined.real, patchPackText(read.raw, packEdits));
        } catch (e) {
          // Per-pack isolation: one pack's write failure (path
          // swapped mid-run, disk error, unpatchable entry) is
          // reported and the batch continues with the next pack;
          // it never aborts the run or loses later packs' verdicts.
          summary.errors.push({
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
          summary.errors.push({ pack: packFile, reason: "meta_not_object" });
          return;
        }
        applyScrutiny(dtu, record);
        packEdits.set(dtuIndex, record);
      };

      for (let dtuIndex = 0; dtuIndex < pack.length; dtuIndex += 1) {
        const dtu = pack[dtuIndex];
        if (!isPlainObject(dtu)) {
          summary.invalidDtus += 1;
          summary.errors.push({ pack: packFile, reason: "invalid_dtu" });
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
          const prior = state.dtus[stateKey];
          if (isPlainObject(prior) && prior.hash === hash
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
            const cached = state.claims[key];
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
            const { cost, cacheable, ...record } = r;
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
          summary.errors.push({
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
    await releaseLock();
  }
}
