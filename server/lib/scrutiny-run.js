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
// are checked once, claims per DTU are bounded (excess is an
// explicit claim_count_exceeded unknown, the duplicate scan itself
// is bounded claim_scan_exceeded, generated sentinel/malformed
// labels are reserved so a stated claim cannot collide with one
// and a planted claim/DTU cache record carrying one is rechecked,
// and routing threads one extraction through every claim instead
// of re-extracting per claim), and per-run claim/cost caps bound the work that
// reaches a checker; cost counts every checker run (probe, check,
// get-model, each chain step, Lean) and every brain call, reserved
// at worst case. A cap below a route's reserve is named
// (cap_below_reserve) and cheaper/free claims behind it still run.
// A lock file (stale only on a dead pid, or on both its timestamps
// being old — a fresh lock with a skewed embedded time is a live
// holder, not a stale one) keeps concurrent runs from racing
// state/packs — a tokenless lock is stolen by inode identity only,
// any symlink, directory, or FIFO lock is stealable by inode (no
// holder can hold through it — creation links a complete record
// into place, never an empty file — and treating it as absent or
// following it wedged every run; a non-empty directory is preserved
// aside and named, an invalid pid never proves a fresh lock
// dead),
// steal freshness is rechecked on the displaced file, the
// heartbeat touches only the owned inode through a verified
// handle, and a displaced successor lock is linked back or, on
// conflict, preserved aside and named — on release as on steal —
// never deleted; corrupt state/pack files are
// quarantined/reported, never silently overwritten; manifest
// packs must resolve inside the seed dir (symlinks included) —
// confinement and listing identity are verified on the opened
// inode at read time, not only at listing, so a symlink swapped
// in between — outside, or to a different in-seed pack — is
// refused unread, hardlink aliases dedupe by identity, a pack
// that is the manifest/state file is named and excluded, and
// pack/state writes re-verify destination identity+content at
// install time by rename-aside/restore (a FIFO/directory/edit
// swapped in during checking or during the tmp write is
// preserved, never renamed over; quarantine verifies likewise),
// installs run through pinned parent handles, and post-install
// identity is rechecked so a pack/state parent or state symlink
// retargeted during the write is named as a misdirected write
// rather than reported landed (aside names are real paths, never
// dead /proc/self/fd paths); a present manifest is
// authoritative, so an invalid/outside/corrupt/oversized/over-cap
// manifest scans nothing and only a missing one falls back to
// the directory scan — and a manifest appearing or changing after
// listing (in-place content edits included: the listing baseline
// is identity plus a content hash, rechecked by hash, not identity
// alone) is rechecked before
// every pack read, at pack flush (even a no-op flush), and once
// more at the end of the run, stopping reads and refusing writes
// under the stale listing —
// which is itself bounded (opendir, first
// MAX_PACKS names kept) with truncation past the pack cap
// reported with counts; pack/state/manifest reads are
// regular-file-only,
// size-bounded in the read itself, and torn-read-checked (a file
// changing mid-read retries, then reports torn_read with no
// spliced content — torn state aborts named instead of being
// quarantined away from its writer, and pack/state changed by
// an outside writer during the run are preserved and named
// rather than overwritten); failure-evidence and output mapping
// are scan-bounded, failure entries normalise by exact key
// allowlist (unknown markers drop the entry, never strip into
// evidence), margin-shaped evidence counts only when finite
// non-negative demand exceeds capacity with a consistent
// utilization (overflow-safe: a quotient past the double range
// is compared in log space, never Infinity <= Infinity), mismatch counterexamples are one per key and
// never mix with failure entries, not_checkable reasons are
// exact, unknown-record fields are bounded like cached ones,
// records/counterexamples are exact-shape with cache validation
// mirroring every production bound, and "__proto__"-style keys
// are ordinary keys throughout; state saves throttle on a
// doubling interval, unchanged state is not rewritten, and
// state is pruned claim-cache-first, then DTU records (the claim
// cache is the redundant copy), least-recently-used-first within
// each (recency refreshed on cache hits), by the exact minimal
// prefix of that order that fits its own read bound (never a
// batch estimate that overshoots into newer records),
// committed and reported with
// a running total only once the pruned text persists (named
// state_pruned), instead of growing into quarantine; and pack
// rewrites patch only the meta.scrutiny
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
import { rename, opendir, mkdir, open, unlink, stat, realpath, lstat, link, readlink, symlink, rmdir, chmod } from "node:fs/promises";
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

// Per-DTU claim bound. A pack is size-bounded, but one DTU could
// still carry hundreds of thousands of tiny claims: extracting,
// routing, validating, and recording each one made the batch (and
// the state/pack record, which repeats every claim) grow without
// a named limit, and re-extracting the claim list per claim made
// routing quadratic in the claim count. Past the bound the excess
// is one explicit unknown sentinel — never silently dropped into
// a proof of the claims that were checked.
export const MAX_CLAIMS_PER_DTU = 1000;
// Duplicates do not count toward the claim bound, so the scan itself
// needs its own bound: a hostile array of millions of copies of one
// claim (or of malformed entries) otherwise keeps extraction linear
// in the pack, not in the bound. Past the scan bound the unscanned
// remainder is one explicit unknown sentinel, like the count bound.
export const MAX_CLAIM_SCAN = 10_000;
// Generated labels (malformed entries, bound sentinels) are reserved:
// a stated claim whose exact text collides with one could otherwise
// be proved/cached under the sentinel's text, or hide a malformed
// entry behind an identical valid claim in the record. A colliding
// stated claim is recorded unknown (reserved_claim_label), never
// checked, so no proved/cached record ever carries a generated label.
const RESERVED_CLAIM_LABEL = /^\[malformed claim: .*\]$|^\[claim (?:count|scan) exceeds \d+: remaining claims not checked\]$/;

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
  let truncated = false;
  let scanned = 0;
  const addSentinel = (kind) => {
    if (truncated) return false;
    truncated = true;
    entries.push({
      claim: `[claim ${kind} exceeds ${kind === "count" ? MAX_CLAIMS_PER_DTU : MAX_CLAIM_SCAN}: remaining claims not checked]`,
      malformed: true,
      reason: kind === "count" ? "claim_count_exceeded" : "claim_scan_exceeded",
    });
    return false;
  };
  // Returns false once a bound is exceeded (sentinel recorded):
  // scanning stops there, so extraction stays linear in the bounds,
  // not in a hostile claim array. Duplicates of an already-seen
  // claim do not count toward the claim bound, but every scanned
  // entry counts toward the scan bound.
  const noteScan = () => {
    scanned += 1;
    return scanned > MAX_CLAIM_SCAN ? addSentinel("scan") : !truncated;
  };
  const pushEntry = (entry) => {
    if (truncated) return false;
    if (entries.length >= MAX_CLAIMS_PER_DTU) return addSentinel("count");
    entries.push(entry);
    return true;
  };
  const pushValid = (claim) => {
    if (seen.has(claim)) return !truncated;
    seen.add(claim);
    if (RESERVED_CLAIM_LABEL.test(claim)) {
      return pushEntry({ claim, malformed: true, reason: "reserved_claim_label" });
    }
    return pushEntry({ claim, malformed: false });
  };
  const pushMalformed = (source, value) => pushEntry(
    { claim: malformedLabel(source, value), malformed: true },
  );
  const pushField = (source, value) => {
    if (value === undefined || value === null) return; // absent field
    if (typeof value === "string") {
      if (!noteScan()) return;
      if (value.trim()) pushValid(value.trim());
      else pushMalformed(source, value);
      return;
    }
    if (!Array.isArray(value)) {
      if (noteScan()) pushMalformed(source, value);
      return;
    }
    for (let i = 0; i < value.length; i += 1) {
      if (!noteScan()) return;
      const c = value[i];
      const keepGoing = typeof c === "string" && c.trim()
        ? pushValid(c.trim())
        : pushMalformed(`${source}[${i}]`, c);
      if (!keepGoing) return;
    }
  };
  if (dtu.core !== undefined && dtu.core !== null && !isPlainObject(dtu.core)) {
    pushMalformed("core", dtu.core);
    return entries;
  }
  const core = isPlainObject(dtu.core) ? dtu.core : {};
  pushField("core.claims", core.claims);
  if (!truncated) pushField("core.invariants", core.invariants);
  if (entries.length) return entries;
  const summary = isPlainObject(dtu.human) ? dtu.human.summary : undefined;
  if (typeof summary === "string" && summary.trim()) {
    if (noteScan()) pushValid(summary.trim());
  }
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
function genericApplies(dtu, claim, appliesTo, entries = null) {
  if (typeof appliesTo === "string" && appliesTo) return appliesTo === claim;
  // The batch threads its one extraction through every routing /
  // validation call for the DTU (deps.claimEntries): re-extracting
  // the whole claim list per claim was quadratic in claim count.
  const claims = Array.isArray(entries) ? entries : extractClaimEntries(dtu);
  return claims.length === 0 || (claims.length === 1 && claims[0].claim === claim);
}

function preparedSmtFor(dtu, claim, entries = null) {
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
    if (typeof v === "string" && v.trim() && genericApplies(dtu, claim, null, entries)) return v;
    if (isPlainObject(v) && typeof v.smt === "string" && v.smt.trim()
      && genericApplies(dtu, claim, v.appliesTo || v.claim, entries)) return v.smt;
  }
  return null;
}

function usableNumericSpec(spec) {
  if (!isPlainObject(spec)) return null;
  if (Array.isArray(spec.chain) && spec.chain.length) return spec;
  if (typeof spec.solverId === "string" && spec.solverId.trim()) return spec;
  return null;
}

function numericSpecFor(dtu, claim, entries = null) {
  const m = machineOf(dtu);
  const scrutiny = isPlainObject(m.scrutiny) ? m.scrutiny : {};
  for (const byClaim of [scrutiny.numericCheckByClaim, m.numericCheckByClaim]) {
    if (isPlainObject(byClaim) && Object.hasOwn(byClaim, claim)) return usableNumericSpec(byClaim[claim]);
  }
  for (const spec of [scrutiny.numericCheck, m.numericCheck]) {
    const usable = usableNumericSpec(spec);
    if (usable && genericApplies(dtu, claim, usable.appliesTo || usable.claim, entries)) return usable;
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

// Scaled comparison avoids overflow when tolerance or values are
// huge: actual-expected itself overflows for opposite-signed extremes
// (1e308 - -1e308), which read as outside any tolerance, however
// large. Dividing through by the largest magnitude first keeps every
// term finite; the tolerance term only shrinks.
function outsideTolerance(actual, expected, tolerance) {
  const diff = actual - expected;
  if (Number.isFinite(diff)) {
    return Math.abs(diff) / Math.max(1, Math.abs(expected)) > tolerance;
  }
  const scale = Math.max(1, Math.abs(actual), Math.abs(expected));
  return Math.abs(actual / scale - expected / scale)
    > tolerance * (Math.max(1, Math.abs(expected)) / scale);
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
// evidence only when it actually fails: finite non-negative demand
// exceeding a finite non-negative capacity (a negative capacity
// "fails" every demand and proves nothing), a utilization that
// agrees with demand/capacity when present, and no contradictory
// marker. A passing margin carrying a detail ("within limit") must
// not be laundered into a named failure by stripping the numbers
// that show it passes, and a PASS/WARN entry is never failure
// evidence whatever else it carries. Every shape is an exact key
// allowlist: an unknown marker ({ passed: true }, { verdict:
// "PASS" }, { withinLimit: true }, a basis, anything unlisted) is
// dropped with the entry, never stripped away to leave a cleaner
// failure behind — stripping unknown fields is exactly how a
// passing/qualified result was laundered into evidence. Known
// boolean markers (pass/ok/met) must be false; present text fields
// must be usable text, not silently discarded.
const FAILURE_MARKERS = ["status", "pass", "ok", "met"];
function failureMarkersOk(entry) {
  if (Object.hasOwn(entry, "status") && entry.status !== "FAIL") return false;
  return ["pass", "ok", "met"].every(
    (k) => !Object.hasOwn(entry, k) || entry[k] === false,
  );
}
function onlyKeys(entry, allowed) {
  return Object.keys(entry).every((k) => allowed.includes(k));
}
function marginNumbersOk(demand, capacity, utilization) {
  if (!Number.isFinite(demand) || !Number.isFinite(capacity)
    || demand < 0 || capacity < 0 || demand <= capacity) return false;
  if (utilization === undefined) return true;
  if (!Number.isFinite(utilization) || utilization <= 1 || capacity === 0) return false;
  const ratio = demand / capacity;
  if (Number.isFinite(ratio) && Number.isFinite(ratio * 0.01)) {
    return Math.abs(utilization - ratio) <= Math.max(0.001, ratio * 0.01);
  }
  // The quotient overflowed (tiny capacity, huge demand): the direct
  // check degenerates to Infinity <= Infinity and any utilization
  // passes. Compare in log space instead — utilization must lie
  // within max(0.001, 1% of ratio) of the true quotient, whose log
  // is finite even when the quotient is not representable.
  const logRatio = Math.log(demand) - Math.log(capacity);
  const logUtil = Math.log(utilization);
  const slack = 0.001 * Math.exp(-logRatio); // underflows to 0: fine
  return logUtil >= logRatio + Math.log(Math.min(1 - slack, 0.99))
    && logUtil <= logRatio + Math.log(Math.max(1 + slack, 1.01));
}
function normaliseFailureEntry(entry) {
  if (nonEmptyString(entry)) {
    return { status: "FAIL", detail: capText(entry, MAX_DETAIL_TEXT) };
  }
  if (!isPlainObject(entry)) return null;
  const has = (k) => Object.hasOwn(entry, k);
  if (!failureMarkersOk(entry)) return null;
  if (has("demand") || has("capacity") || has("utilization")) {
    if (!onlyKeys(entry, ["check", "name", "demand", "capacity", "unit",
      "utilization", ...FAILURE_MARKERS])) return null;
    if (!marginNumbersOk(entry.demand, entry.capacity,
      has("utilization") ? entry.utilization : undefined)) return null;
    for (const k of ["check", "name", "unit"]) {
      if (has(k) && !nonEmptyString(entry[k])) return null;
    }
    const out = {};
    if (has("check")) out.check = capText(entry.check, MAX_LABEL_TEXT);
    if (has("name")) out.name = capText(entry.name, MAX_LABEL_TEXT);
    out.demand = entry.demand;
    out.capacity = entry.capacity;
    if (has("unit")) out.unit = capText(entry.unit, MAX_UNIT_TEXT);
    if (has("utilization")) out.utilization = entry.utilization;
    return out;
  }
  // Mismatch/outputs shapes are computed by checkNumeric itself,
  // never taken from a solver's failure list.
  if (has("key") || has("expected") || has("actual") || has("outputs")) return null;
  const named = (has("name") || has("check")) && has("detail")
    && onlyKeys(entry, ["name", "check", "detail", ...FAILURE_MARKERS]);
  if (named) {
    if ((has("name") && !nonEmptyString(entry.name))
      || (has("check") && !nonEmptyString(entry.check))
      || !nonEmptyString(entry.detail)) return null;
    const out = {};
    if (has("name")) out.name = capText(entry.name, MAX_LABEL_TEXT);
    if (has("check")) out.check = capText(entry.check, MAX_LABEL_TEXT);
    out.detail = capText(entry.detail, MAX_DETAIL_TEXT);
    return out;
  }
  if (has("kind") && has("reason")
    && onlyKeys(entry, ["kind", "reason", ...FAILURE_MARKERS])) {
    if (!nonEmptyString(entry.kind) || !nonEmptyString(entry.reason)) return null;
    return {
      kind: capText(entry.kind, MAX_LABEL_TEXT),
      reason: capText(entry.reason, MAX_DETAIL_TEXT),
    };
  }
  if (entry.status === "FAIL" && has("detail")
    && onlyKeys(entry, ["status", "detail", ...FAILURE_MARKERS])) {
    if (!nonEmptyString(entry.detail)) return null;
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
  const smt = preparedSmtFor(dtu, claim, deps.claimEntries);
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
  const spec = numericSpecFor(dtu, claim, deps.claimEntries);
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
      const smt = preparedSmtFor(dtu, claim, deps.claimEntries);
      const r = await provePreparedSmt(smt, { claim, z3Runner: deps.z3Runner, z3Path: deps.z3Path });
      // Unknown records are written to the pack too: every field
      // is bounded exactly as a cached record's would be, whatever
      // a checker stub returns.
      out.formalisation = typeof r.formalisation === "string"
        && r.formalisation.length <= 20_000 ? r.formalisation : null;
      out.engine = nonEmptyString(r.engine) ? capText(r.engine, MAX_LABEL_TEXT) : "z3";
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
        out.verdict = "not_checkable";
        out.reason = r.reason === "explicit_unformalisable"
          ? "explicit_unformalisable" : "unformalisable";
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
      const cost = Number.isInteger(r.cost) && r.cost >= 0 && r.cost <= route.estimate
        ? r.cost : route.estimate;
      return { ...out, cost, cacheable: out.verdict === "proved" || out.verdict === "refuted" };
    }

    if (route.kind === "numeric") {
      const spec = numericSpecFor(dtu, claim, deps.claimEntries);
      const r = await checkNumeric(spec, deps);
      let formalisation = null;
      try { formalisation = JSON.stringify(spec); } catch { formalisation = null; }
      const verdict = r.verdict === "refuted" && !validNumericCounterexample(r.counterexample, spec, r.reason)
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
    const rawEngine = proof.engine || proof.verifier || null;
    out.engine = nonEmptyString(rawEngine) ? capText(rawEngine, MAX_LABEL_TEXT) : null;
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
    else if (proofVerdict === "unformalisable") {
      // Exact reasons only, mirroring cache validation: an
      // arbitrary proof reason is not a not_checkable verdict.
      // not_amenable here contradicts this module's own amenability
      // gate (the model route is amenable-only), so it falls
      // through to unknown/retryable below, never a frozen record.
      out.verdict = "not_checkable";
      out.reason = proof.reason === "explicit_unformalisable"
        ? "explicit_unformalisable" : "unformalisable";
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
    const cost = Number.isInteger(proof.cost) && proof.cost >= 0
      && proof.cost <= route.estimate ? proof.cost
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
  // A generated label is never a checked claim: production records
  // it unknown (malformed/reserved/sentinel) and never caches it, so
  // a planted claim/DTU record carrying one — proved under a
  // sentinel's name, or not_checkable for a malformed entry — is
  // rechecked, never trusted as a skip.
  if (typeof claim === "string" && RESERVED_CLAIM_LABEL.test(claim)) return false;
  if (!VERDICTS.includes(r.verdict) || r.verdict === "unknown") return false;
  if (r.reason !== null && !boundedText(r.reason, MAX_REASON_TEXT)) return false;
  const route = ctx
    ? routeFor(claim, ctx.dtu, ctx.entries
      ? { ...ctx.deps, claimEntries: ctx.entries } : ctx.deps)
    : null;
  if (r.verdict === "not_checkable") {
    if (r.formalisation !== null || r.engine !== null || r.counterexample !== null) return false;
    // Prepared/numeric routes never produce not_checkable, and the
    // reason must be one production actually writes for this
    // claim's amenability: a non-amenable claim is
    // no_formal_content, an amenable one a model unformalisable
    // outcome. A planted reason (checker_unavailable, proved, a
    // null) is rechecked, never trusted as a verdict.
    if (route && (route.kind === "prepared" || route.kind === "numeric")) return false;
    return classifyAmenable(claim).amenable
      ? ["unformalisable", "explicit_unformalisable"].includes(r.reason)
      : r.reason === "no_formal_content";
  }
  // proved | refuted. Reason must not contradict the verdict/route:
  // numeric proved is null|solver_warn, numeric refuted names its
  // failure mode, prepared/model verdicts carry no reason.
  if (route?.kind === "numeric") {
    const reasons = r.verdict === "proved" ? [null, "solver_warn"] : ["solver_fail", "expectation_mismatch"];
    if (!reasons.includes(r.reason)) return false;
  } else if (r.reason !== null) return false;
  if (!(typeof r.formalisation === "string" && r.formalisation.trim())) return false;
  if (!boundedText(r.engine, MAX_LABEL_TEXT)) return false;
  if (r.verdict === "proved" && r.counterexample !== null) return false;
  if (r.verdict === "refuted" && !hasCounterexample(r.counterexample)) return false;
  if (route?.kind === "prepared") {
    return r.engine === "z3"
      && r.formalisation === normalisePreparedSmt(preparedSmtFor(ctx.dtu, claim, ctx.entries))
      && (r.verdict !== "refuted"
        || validModelCounterexample(r.counterexample, r.formalisation));
  }
  if (route?.kind === "numeric") {
    const spec = numericSpecFor(ctx.dtu, claim, ctx.entries);
    if (!spec || validateNumericSpec(spec)) return false;
    let formalisation = null;
    try { formalisation = JSON.stringify(spec); } catch { return false; }
    return r.formalisation === formalisation
      && r.engine === (Array.isArray(spec.chain) ? "solver-chain" : spec.solverId)
      && (r.verdict !== "refuted" || validNumericCounterexample(r.counterexample, spec, r.reason));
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
function validNumericCounterexample(counterexample, spec, reason = null) {
  if (!Array.isArray(counterexample) || !counterexample.length
    || counterexample.length > MAX_COUNTEREXAMPLE_ENTRIES) return false;
  const tolerance = spec.tolerance === undefined ? 1e-9 : spec.tolerance;
  const expectedKeys = Object.keys(spec.expected);
  // Production coherence: mismatches are one per expected key
  // (never duplicated), and they never mix with failure entries —
  // checkNumeric records mismatches OR solver failures OR the
  // outputs marker. expectation_mismatch is mismatches only.
  const mismatchKeys = counterexample
    .filter((e) => isPlainObject(e) && Object.hasOwn(e, "key"))
    .map((e) => e.key);
  if (new Set(mismatchKeys).size !== mismatchKeys.length) return false;
  if (mismatchKeys.length && mismatchKeys.length !== counterexample.length) return false;
  if (reason === "expectation_mismatch" && !mismatchKeys.length) return false;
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
        && marginNumbersOk(entry.demand, entry.capacity, entry.utilization)
        && (entry.check === undefined || boundedText(entry.check, MAX_LABEL_TEXT))
        && (entry.name === undefined || boundedText(entry.name, MAX_LABEL_TEXT))
        && (entry.unit === undefined || boundedText(entry.unit, MAX_UNIT_TEXT));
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

// DTU-level engine summary, bounded: a thousand claims with
// distinct solver ids must not mint an unbounded engine string.
// Production and cache validation share this exact form.
const MAX_ENGINE_SUMMARY_TEXT = 2000;
function engineSummary(results) {
  const joined = [...new Set(results.map((r) => r.engine).filter(Boolean))].join(",");
  return joined ? capText(joined, MAX_ENGINE_SUMMARY_TEXT) : null;
}

// checkedAt as production writes it: a parseable timestamp within
// the validation bound, whatever an injected clock returns.
function boundedCheckedAt(now) {
  let value = null;
  try { value = now(); } catch { value = null; }
  return typeof value === "string" && value.length <= 64
    && Number.isFinite(Date.parse(value))
    ? value
    : new Date().toISOString();
}

function validDtuRecord(record, hash, claims, ctx = null) {
  if (!isPlainObject(record) || !exactKeys(record, DTU_RECORD_KEYS)) return false;
  if (record.version !== SCRUTINY_VERSION || record.hash !== hash) return false;
  if (record.scope !== "private" || !VERDICTS.includes(record.verdict)) return false;
  if (record.verdict === "unknown") return false; // retryable: never skip
  if (typeof record.checkedAt !== "string" || record.checkedAt.length > 64
    || !Number.isFinite(Date.parse(record.checkedAt))) return false;
  if (!Array.isArray(record.claims) || record.claims.length !== claims.length) return false;
  // Any malformed/reserved/sentinel entry makes the DTU record
  // uncacheable whatever the planted claim records say.
  if (ctx?.entries?.some((entry) => entry.malformed)) return false;
  if (!record.claims.every((r, i) => validClaimRecord(r, claims[i], ctx))) return false;
  if ((record.engine ?? null) !== engineSummary(record.claims)) return false;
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
    smt: route.kind === "prepared" ? preparedSmtFor(dtu, claim, deps.claimEntries) : null,
    numeric: route.kind === "numeric" ? numericSpecFor(dtu, claim, deps.claimEntries) : null,
  });
}

function validCachedClaim(entry, claim, dtu, deps) {
  return validClaimRecord(entry, claim, { dtu, deps, entries: deps.claimEntries });
}

// ── Files: atomic writes, quarantine, locking ───────────────────────────────
// Put a displaced entry back without overwriting whatever now holds
// the destination: a symlink is recreated as a symlink (link() would
// hard-link its target, or fail when dangling), a directory is
// claimed with mkdir first so the rename back can only replace our
// own empty placeholder, and anything else is hard-linked back
// (link fails EEXIST on a recreated path; a FIFO hard-links fine).
// Throws when the destination was recreated — the caller preserves
// the aside file and names it instead of destroying either entry.
async function restoreAside(aside, dest) {
  const entry = await lstat(aside);
  if (entry.isSymbolicLink()) {
    await symlink(await readlink(aside), dest);
  } else if (entry.isDirectory()) {
    await mkdir(dest);
    const placeholder = await lstat(dest).catch(() => null);
    try {
      await rename(aside, dest);
      return;
    } catch (e) {
      // Remove only our own placeholder, never a successor's entry.
      const now = await lstat(dest).catch(() => null);
      if (placeholder && now && now.ino === placeholder.ino
        && now.dev === placeholder.dev && now.isDirectory()) {
        try { await rmdir(dest); } catch { /* not empty / gone */ }
      }
      throw e;
    }
  } else {
    await link(aside, dest);
  }
  try { await unlink(aside); } catch { /* already gone */ }
}

async function syncDirBestEffort(file) {
  let handle;
  try {
    handle = await open(path.dirname(file), fsConstants.O_RDONLY);
    await handle.sync();
  } catch { /* durability is best-effort on exotic filesystems */ }
  finally { try { await handle?.close(); } catch { /* closed */ } }
}

// Guarded atomic write: the destination is re-verified at install
// time, not only before the tmp file is written. A plain
// tmp+rename overwrites whatever the destination became during the
// tmp write — an outside edit, a symlink to elsewhere, a FIFO or
// directory swapped in — destroying it silently. Instead the
// destination is renamed aside and verified (identity, and exact
// content when `expected.raw` is given): a mismatch is restored
// untouched and the write reports "changed"; a match is replaced
// by hard-linking the tmp file in, which fails rather than
// overwriting if a third party recreated the path in the window
// (the verified original is then preserved aside and named).
// With `expected.ino` null the destination must still be absent:
// the link install is no-overwrite, so a file created meanwhile is
// preserved and the write reports "changed". The original file
// mode is carried onto the replacement. Exported for tests;
// `hooks.onTmpWritten(file, tmp)` and `hooks.onBeforeInstall(file)`
// (after the destination is renamed aside and verified, before the
// link install) are test seams for the swap races.
// Returns { ok:true, ino, dev } | { ok:false, reason, aside? }.
// A filesystem may hand a deleted file's inode straight to the file
// that replaces it, so dev+ino alone can call a replacement "the same
// file". The modification time (kept by a rename) tells them apart;
// callers that do not know it are held to dev+ino and content.
const sameMtime = (entry, expected) => expected.mtimeMs === undefined
  || expected.mtimeMs === null || entry.mtimeMs === expected.mtimeMs;

export async function writeGuardedAtomic(file, text, expected = {}, hooks = {}) {
  const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
  try {
    let tmpInfo;
    const handle = await open(tmp, "wx");
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
      tmpInfo = await handle.stat();
    } finally { await handle.close(); }
    await hooks.onTmpWritten?.(file, tmp);
    if (expected.ino === undefined || expected.ino === null) {
      await hooks.onBeforeInstall?.(file);
      try {
        await link(tmp, file);
      } catch (e) {
        if (e?.code === "EEXIST") return { ok: false, reason: "changed" };
        throw e;
      }
      await syncDirBestEffort(file);
      return { ok: true, ino: tmpInfo.ino, dev: tmpInfo.dev, mtimeMs: tmpInfo.mtimeMs };
    }
    const aside = `${file}.aside-${process.pid}-${randomUUID()}`;
    try {
      await rename(file, aside);
    } catch (e) {
      if (e?.code === "ENOENT") return { ok: false, reason: "changed" };
      throw e;
    }
    const asideEntry = await lstat(aside).catch(() => null);
    let matches = Boolean(asideEntry) && asideEntry.isFile()
      && asideEntry.ino === expected.ino && asideEntry.dev === expected.dev
      && sameMtime(asideEntry, expected);
    if (matches && expected.raw !== undefined && expected.raw !== null) {
      const current = await readBoundedFile(aside,
        expected.maxBytes ?? MAX_STATE_BYTES);
      matches = current.ok && current.raw === expected.raw
        && current.ino === expected.ino && current.dev === expected.dev;
    }
    if (!matches) {
      // Someone else's entry: restore it exactly, never overwrite.
      try {
        await restoreAside(aside, file);
        return { ok: false, reason: "changed" };
      } catch {
        return { ok: false, reason: "changed", aside };
      }
    }
    try { await chmod(tmp, asideEntry.mode & 0o7777); } catch { /* keep tmp mode */ }
    try {
      await hooks.onBeforeInstall?.(file);
    } catch (e) {
      // Never strand the verified original aside unnamed.
      try { await restoreAside(aside, file); }
      catch { return { ok: false, reason: "changed", aside, linkError: e }; }
      throw e;
    }
    try {
      await link(tmp, file);
    } catch (e) {
      // A third party recreated the path in the window: their entry
      // stays, the verified original is preserved aside and named.
      return { ok: false, reason: "changed", aside, linkError: e };
    }
    try { await unlink(aside); } catch { /* original already gone */ }
    await syncDirBestEffort(file);
    return { ok: true, ino: tmpInfo.ino, dev: tmpInfo.dev, mtimeMs: tmpInfo.mtimeMs };
  } catch (e) {
    return {
      ok: false,
      reason: `write_failed:${String(e?.message || e).slice(0, 120)}`,
    };
  } finally {
    try { await unlink(tmp); } catch { /* installed or already gone */ }
  }
}

// Pack write with the destination directory pinned by an open
// handle: the parent must still resolve inside the seed dir to
// the very directory the handle holds, the destination must
// still be the regular file that was read (dev+ino — a FIFO,
// directory, symlink, or replacement swapped in during checking
// is refused, never renamed over), and the tmp+rename happens
// through /proc/self/fd/<dirfd> where available so a directory
// swapped after verification cannot redirect the write outside.
// Without /proc the verified path is used (the identity check
// still binds the destination at verification time).
// The install itself is the guarded rename-aside write above, so a
// destination swapped during the tmp write (not only during
// checking) is re-verified and restored, never renamed over.
// Returns { ok: true } | { ok: false, reason }.
export async function writeConfinedPackAtomic(seedReal, realFile, text, expected, hooks = {}) {
  const parent = path.dirname(realFile);
  const base = path.basename(realFile);
  let dirHandle;
  try {
    dirHandle = await open(parent, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK || 0));
  } catch (e) {
    return { ok: false, reason: `pack_write_failed:${String(e?.message || e).slice(0, 120)}` };
  }
  try {
    const dirInfo = await dirHandle.stat();
    if (!dirInfo.isDirectory()) return { ok: false, reason: "pack_changed_during_run" };
    let parentReal;
    try { parentReal = await realpath(parent); } catch {
      return { ok: false, reason: "pack_changed_during_run" };
    }
    const rel = path.relative(seedReal, parentReal);
    const parentStat = await stat(parentReal).catch(() => null);
    if ((rel && (rel === ".." || rel.startsWith(`..${path.sep}`)
      || path.isAbsolute(rel)))
      || !parentStat || parentStat.ino !== dirInfo.ino
      || parentStat.dev !== dirInfo.dev) {
      return { ok: false, reason: "pack_path_outside_seed_dir" };
    }
    let pinnedParent = parent;
    const procParent = `/proc/self/fd/${dirHandle.fd}`;
    try {
      const procStat = await stat(procParent);
      if (procStat.ino === dirInfo.ino && procStat.dev === dirInfo.dev) {
        pinnedParent = procParent;
      }
    } catch { /* no /proc: verified path fallback */ }
    const dest = path.join(pinnedParent, base);
    const destEntry = await lstat(dest).catch(() => null);
    if (!destEntry || !destEntry.isFile()
      || destEntry.ino !== expected.ino || destEntry.dev !== expected.dev) {
      return { ok: false, reason: "pack_changed_during_run" };
    }
    const written = await writeGuardedAtomic(dest, text, {
      ino: expected.ino, dev: expected.dev,
      raw: expected.raw, maxBytes: MAX_PACK_BYTES,
    }, hooks);
    // The install ran through the pinned /proc/self/fd parent, so
    // aside/tmp names in its result are dead paths once this handle
    // closes. Name the real parent path the operator can open.
    const realName = (value) => (typeof value === "string" && pinnedParent !== parent
      ? value.split(pinnedParent).join(parent) : value);
    if (!written.ok) {
      return {
        ok: false,
        aside: written.aside ? realName(written.aside) : null,
        reason: written.reason === "changed"
          ? "pack_changed_during_run:outside change preserved, verdicts not written to pack"
            + (written.aside ? ` (original preserved at ${realName(written.aside)})` : "")
          : `pack_write_failed:${realName(written.reason)}`,
      };
    }
    return { ok: true, ino: written.ino, dev: written.dev };
  } catch (e) {
    return { ok: false, reason: `pack_write_failed:${String(e?.message || e).slice(0, 120)}` };
  } finally {
    try { await dirHandle.close(); } catch { /* already closed */ }
  }
}

// State install through a pinned parent directory handle: the
// parent must still be the directory pinned at load, and the
// tmp/rename/link install runs through /proc/self/fd/<dirfd> where
// available, so a parent symlink retargeted during the tmp write
// cannot redirect the state into a different directory (or strand
// the tmp name there and fail unnamed). Aside/tmp names are mapped
// back to the real parent path before naming — a /proc/self/fd
// path is dead once the handle closes. Without /proc the verified
// path is used and the caller's post-install check still names a
// retarget. Returns the writeGuardedAtomic result shape.
async function writeStatePinnedAtomic(destPath, text, expected, parentIdentity, hooks = {}) {
  const parent = path.dirname(path.resolve(destPath));
  const base = path.basename(destPath);
  let dirHandle;
  try {
    dirHandle = await open(parent, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK || 0));
  } catch (e) {
    return { ok: false, reason: `write_failed:${String(e?.message || e).slice(0, 120)}` };
  }
  try {
    const dirInfo = await dirHandle.stat();
    if (!dirInfo.isDirectory() || !parentIdentity
      || dirInfo.ino !== parentIdentity.ino || dirInfo.dev !== parentIdentity.dev) {
      return { ok: false, reason: "changed" };
    }
    let pinnedParent = parent;
    const procParent = `/proc/self/fd/${dirHandle.fd}`;
    try {
      const procStat = await stat(procParent);
      if (procStat.ino === dirInfo.ino && procStat.dev === dirInfo.dev) {
        pinnedParent = procParent;
      }
    } catch { /* no /proc: verified path fallback */ }
    const written = await writeGuardedAtomic(path.join(pinnedParent, base), text,
      expected, hooks);
    const realName = (value) => (typeof value === "string" && pinnedParent !== parent
      ? value.split(pinnedParent).join(parent) : value);
    return {
      ...written,
      aside: written.aside ? realName(written.aside) : written.aside,
      reason: written.reason ? realName(written.reason) : written.reason,
    };
  } catch (e) {
    return { ok: false, reason: `write_failed:${String(e?.message || e).slice(0, 120)}` };
  } finally {
    try { await dirHandle.close(); } catch { /* already closed */ }
  }
}

// Summary errors are bounded: one hostile pack/manifest must not
// turn the report itself into an unbounded allocation. The cap is
// named once in the list, never silent.
const MAX_SUMMARY_ERRORS = 1000;
function pushBoundedError(errors, entry) {
  if (errors.length < MAX_SUMMARY_ERRORS) {
    // Entry size is bounded too, not only the count: a manifest
    // pack name or a path in a reason must not bloat the report.
    errors.push({
      pack: typeof entry.pack === "string" ? capText(entry.pack, MAX_LABEL_TEXT) : null,
      reason: capText(String(entry.reason || "error"), 1000),
    });
    return;
  }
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
// With `hooks.seedReal`, confinement is verified on the OPENED
// inode, not on a path checked earlier: the path must still
// resolve inside the seed dir and that resolution must be the
// very file the handle holds. A symlink swapped in between
// listing and reading (the TOCTOU the listing check cannot see)
// resolves outside or to a different inode and is refused with
// no content; a swap after this verification cannot redirect
// the handle. `hooks.label` names the file to onStat when the
// path read differs from the path listed.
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
      const meta = { ino: info.ino, dev: info.dev, mtimeMs: info.mtimeMs };
      if (!info.isFile()) return { ok: false, reason: "not_regular_file", ...meta };
      if (info.size > maxBytes) return { ok: false, reason: "too_large", ...meta };
      if (hooks.seedReal) {
        let confined = false;
        try {
          const real = await realpath(file);
          const rel = path.relative(hooks.seedReal, real);
          const resolved = await stat(real);
          confined = Boolean(rel) && rel !== ".."
            && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
            && resolved.ino === info.ino && resolved.dev === info.dev;
        } catch { confined = false; }
        if (!confined) return { ok: false, reason: "outside_seed_dir", ...meta };
      }
      // Identity pinned at listing/check time, checked after the
      // type/confinement refusals so those keep their names: a swap
      // to a different in-seed regular file (symlink/hardlink/
      // replacement) is refused before any content is read, not
      // processed as the listed file.
      if (hooks.expectedIno !== undefined && hooks.expectedIno !== null
        && (info.ino !== hooks.expectedIno || info.dev !== hooks.expectedDev)) {
        return { ok: false, reason: "identity_changed", ...meta };
      }
      await hooks.onStat?.(hooks.label || file, attempt);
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
  // Returns { ok, value, raw, ino, dev, mtimeMs } | { ok:false, missing:true }
  //       | { ok:false, reason: "too_large"|"not_regular_file"|"torn_read"
  //       |                   |"unreadable"|"outside_seed_dir" }
  //       | { ok:false, error, raw } for unparseable JSON.
  const read = await readBoundedFile(file, maxBytes, hooks);
  if (!read.ok) return read;
  try {
    return {
      ok: true, value: JSON.parse(read.raw), raw: read.raw,
      ino: read.ino, dev: read.dev, mtimeMs: read.mtimeMs,
    };
  } catch (e) {
    return {
      ok: false, error: e, raw: read.raw,
      ino: read.ino, dev: read.dev, mtimeMs: read.mtimeMs,
    };
  }
}

// Quarantine by rename-aside with identity verification: a plain
// rename(file, dest) moves whatever the path became after the
// corrupt read — a fresh valid state written meanwhile would be
// quarantined away from its writer. The displaced entry must be
// the very file that was read (or, when the read gave no identity,
// the entry lstat saw just before); a mismatch is restored and the
// quarantine refuses by name. The destination name carries a UUID
// so the final rename cannot overwrite a planted quarantine file.
async function quarantine(file, now, expected = {}) {
  const stamp = String(now()).replace(/[^0-9A-Za-z]+/g, "-");
  const dest = `${file}.corrupt-${stamp}-${process.pid}-${randomUUID()}`;
  let wantIno = expected.ino ?? null;
  let wantDev = expected.dev ?? null;
  if (wantIno === null) {
    const entry = await lstat(file).catch(() => null);
    if (!entry) throw new Error(`state_changed_during_run: ${file} vanished before quarantine`);
    wantIno = entry.ino; wantDev = entry.dev;
  }
  const aside = `${file}.aside-${process.pid}-${randomUUID()}`;
  await rename(file, aside);
  const moved = await lstat(aside).catch(() => null);
  if (!moved || moved.ino !== wantIno || moved.dev !== wantDev
    || !sameMtime(moved, expected)) {
    let preserved = null;
    try { await restoreAside(aside, file); } catch { preserved = aside; }
    throw new Error("state_changed_during_run: state replaced before quarantine, "
      + "replacement preserved"
      + (preserved ? ` (displaced entry preserved at ${preserved})` : ""));
  }
  await rename(aside, dest);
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
// A directory or FIFO/device at the lock path is the same case:
// no holder can hold through it (wx creation is blocked), so it
// is stealable by inode at once instead of wedging runs for the
// stale interval — a non-empty directory is preserved aside and
// named, never deleted. A record whose pid is not a plausible
// pid (0/negative would signal a process group, huge values are
// not pids at all) is not a holder record: it is unreadable, so
// only its age can stale it (a fresh corrupt record may be a
// holder mid-write).
const MAX_PID = 4_194_304; // Linux pid_max ceiling
async function readLock(lockPath) {
  let entry;
  try {
    entry = await lstat(lockPath);
  } catch (e) {
    return e?.code === "ENOENT" ? null : { unreadable: true };
  }
  if (entry.isDirectory()) {
    return { unreadable: true, directory: true, ino: entry.ino, mtimeMs: entry.mtimeMs };
  }
  if (entry.isSymbolicLink()) {
    // No holder can hold through a symlink (creation is wx at the
    // lock path, which a symlink blocks), whatever it points at:
    // a dangling link, a FIFO, a directory, a loop, or a fresh
    // regular file with a live-looking record. Following it wedged
    // runs on symlink-to-FIFO/dir/loop for the stale interval and
    // let a planted target impersonate a holder. Stealable by
    // inode at once; the target is never read or touched.
    return { unreadable: true, symlink: true, ino: entry.ino, mtimeMs: entry.mtimeMs };
  }
  if (!entry.isFile()) {
    return { unreadable: true, nonRegular: true, ino: entry.ino, mtimeMs: entry.mtimeMs };
  }
  const read = await readBoundedFile(lockPath, MAX_LOCK_BYTES);
  if (read.missing) return null; // raced away between lstat and open
  if (!read.ok) {
    return {
      unreadable: true,
      ino: entry.ino,
      mtimeMs: read.mtimeMs !== undefined ? read.mtimeMs : entry.mtimeMs,
    };
  }
  try {
    const parsed = JSON.parse(read.raw);
    const pid = Number.isInteger(parsed?.pid)
      && parsed.pid >= 1 && parsed.pid <= MAX_PID ? parsed.pid : null;
    const token = typeof parsed?.token === "string" && parsed.token
      && parsed.token.length <= 256 ? parsed.token : null;
    return {
      pid,
      token,
      // Invalid pid: no liveness proof, age alone decides. A
      // missing/oversized token with a valid pid still lets pid
      // liveness decide (matched by inode when stolen).
      unreadable: pid === null,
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
  if (holder.symlink || holder.directory || holder.nonRegular) return true;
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
    if (moved.directory) {
      // unlink cannot remove a directory: rmdir an empty one, and
      // preserve a non-empty one aside, named — its contents are
      // not ours to delete, but it cannot hold the lock either.
      try { await rmdir(aside); return { moved: true }; }
      catch { return { moved: true, aside }; }
    }
    try { await unlink(aside); } catch { /* already gone */ }
    return { moved: true };
  }
  // We displaced someone else's lock (or a holder that turned out
  // fresh): put it back if the path is still free, and report the
  // conflict either way, naming any preserved aside file.
  try {
    await restoreAside(aside, lockPath);
  } catch (e) {
    let preserved = null;
    try { await lstat(aside); preserved = aside; } catch { /* aside itself gone */ }
    return { conflict: true, aside: preserved, linkError: e };
  }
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
  const notices = [];
  await mkdir(path.dirname(statePath), { recursive: true });
  const token = randomUUID();
  // Create the lock with its record already complete: write a tmp
  // file, then hard-link it into place (link fails EEXIST on an
  // existing entry, symlink/FIFO/dir included). Creating the lock
  // path empty with wx and writing after left a window where the
  // lock read as fresh-but-unreadable — and a crash in that window
  // wedged every run for the stale interval. Filesystems without
  // hard links fall back to wx creation.
  const createLock = async () => {
    const record = JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token });
    const tmp = `${lockPath}.tmp-${process.pid}-${randomUUID()}`;
    try {
      const handle = await open(tmp, "wx");
      let ino;
      try {
        ino = (await handle.stat()).ino;
        await handle.writeFile(record);
        await handle.sync();
      } finally { await handle.close(); }
      await link(tmp, lockPath);
      return ino;
    } catch (e) {
      if (e?.code === "EEXIST") throw e;
      if (!["EPERM", "EXDEV", "ENOTSUP", "EOPNOTSUPP"].includes(e?.code)) throw e;
      const handle = await open(lockPath, "wx");
      try {
        const ino = (await handle.stat()).ino;
        await handle.writeFile(record);
        await handle.sync();
        return ino;
      } catch (err) {
        try { await handle.close(); } catch { /* already closed */ }
        throw err;
      } finally {
        try { await handle.close(); } catch { /* already closed */ }
      }
    } finally {
      try { await unlink(tmp); } catch { /* already gone */ }
    }
  };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const lockIno = await createLock();
      // Heartbeat: a capped batch with model calls can legitimately
      // run for hours; touching our own lock (inode+token verified,
      // through the handle) keeps age-staleness meaning
      // "abandoned", not "slow", and never refreshes a successor.
      const heartbeat = setInterval(() => {
        touchLockIfOwned(lockPath, token, lockIno).catch(() => {});
      }, LOCK_HEARTBEAT_MS);
      heartbeat.unref?.();
      const release = async () => {
        clearInterval(heartbeat);
        // Release only our own lock, via rename-verify: if it was
        // stolen as stale and a successor holds it now, deleting by
        // path would unlock a live run. The result names any
        // displaced lock preserved aside.
        return moveLockAside(lockPath, token, undefined);
      };
      // Steal notices (e.g. a non-empty directory lock preserved
      // aside) ride on the release function for the caller to name.
      release.notices = notices;
      return release;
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
      if (moved.aside) {
        notices.push(`lock_directory_preserved:non-empty directory at lock path preserved at ${moved.aside}`);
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
    || /\.aside-/.test(name)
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

// Identity (dev+ino) of the file a path resolves to, or null when
// it does not resolve. Dedupe and swap checks key on identity, not
// on names: hardlink aliases have distinct real paths but one inode,
// and a symlink alias has one real path — both are the same pack.
async function identityOf(file) {
  try {
    const info = await stat(file);
    return { ino: info.ino, dev: info.dev };
  } catch { return null; }
}
const identityKey = (id) => (id ? `${id.dev}:${id.ino}` : null);
const contentHash = (raw) => createHash("sha256").update(raw).digest("hex");

// Listing with pack identities pinned: each pack carries the
// dev+ino it resolved to at listing, verified again on the opened
// inode at read time, so a swap to a different in-seed file between
// listing and reading is refused instead of processing (and
// rewriting) the wrong pack twice. Hardlink aliases dedupe by
// identity like symlink aliases dedupe by real path; a pack that
// is the manifest or the state file itself (by name or hardlink)
// is named and excluded, never scrutinised as a pack. `hooks` is
// the readBoundedFile test seam, threaded to the manifest read,
// plus statePath and the onManifestChecked / onScanComplete seams.
// Returns { packs, manifest } where manifest is the listing-time
// baseline ({ present, ino, dev, hash }): the caller rechecks it
// before every pack read, at pack flush, and at the end of the
// run, so a manifest appearing (or changing — in place, same
// inode, included: identity alone cannot see a content edit, so
// the baseline carries a hash of the exact bytes listed) after
// listing is authoritative from that moment — remaining packs
// are not read and no pack is written under a manifest that may
// exclude it.
async function listSeedPacksWithIdentity(seedDir, errors, hooks = {}) {
  const seedReal = await realpath(seedDir);
  const manifestPath = path.join(seedDir, "manifest.json");
  const stateResolved = hooks.statePath ? path.resolve(hooks.statePath) : null;
  const stateIdentity = stateResolved ? await identityOf(stateResolved) : null;
  const isStateEntry = (resolved, identity) => Boolean(stateResolved)
    && (resolved === stateResolved || resolved === `${stateResolved}.lock`
      || (identity && stateIdentity
        && identity.ino === stateIdentity.ino && identity.dev === stateIdentity.dev));
  const manifestConfined = await confinedRealPath(seedReal, manifestPath);
  // A present manifest is authoritative: it decides which packs
  // are in scope and, by omission, which are excluded. Only a
  // genuinely missing manifest falls back to a directory scan.
  // An outside/dangling, corrupt, invalid, oversized, torn, or
  // over-cap manifest scans NOTHING this run — falling back to a
  // scan could process (and rewrite) packs the manifest excludes,
  // which is worse than a named no-op the operator can fix.
  if (manifestConfined.outside || manifestConfined.dangling) {
    pushBoundedError(errors, { pack: "manifest.json", reason: "manifest_path_outside_seed_dir" });
    return { packs: [], manifest: { present: true, ino: null, dev: null, hash: null } };
  }
  if (!manifestConfined.missing) {
    const manifestIdentity = await identityOf(manifestPath);
    await hooks.onManifestChecked?.();
    const manifest = await readJsonFile(manifestPath, MAX_MANIFEST_BYTES,
      { ...hooks, seedReal, label: manifestPath,
        expectedIno: manifestIdentity?.ino, expectedDev: manifestIdentity?.dev });
    if (!manifest.ok) {
      pushBoundedError(errors, {
        pack: "manifest.json",
        reason: manifest.reason === "torn_read" ? "manifest_torn_read"
          : manifest.reason === "outside_seed_dir" ? "manifest_path_outside_seed_dir"
            : manifest.reason === "identity_changed" ? "manifest_changed_during_scan"
              : manifest.reason === "too_large" ? "manifest_too_large"
                : manifest.reason === "not_regular_file" ? "manifest_not_regular_file"
                  : "corrupt_manifest",
      });
      return { packs: [], manifest: { present: true,
        ino: manifest.ino ?? manifestIdentity?.ino ?? null,
        dev: manifest.dev ?? manifestIdentity?.dev ?? null,
        hash: typeof manifest.raw === "string" ? contentHash(manifest.raw) : null } };
    }
    const manifestHash = contentHash(manifest.raw);
    if (!isPlainObject(manifest.value) || !Array.isArray(manifest.value.packs)
      || manifest.value.packs.length > MAX_PACKS) {
      pushBoundedError(errors, {
        pack: "manifest.json",
        reason: Array.isArray(manifest.value?.packs)
          && manifest.value.packs.length > MAX_PACKS
          ? `pack_scan_truncated:manifest lists ${manifest.value.packs.length} packs, cap ${MAX_PACKS}`
          : "invalid_manifest",
      });
      return { packs: [], manifest: { present: true,
        ino: manifest.ino ?? manifestIdentity?.ino ?? null,
        dev: manifest.dev ?? manifestIdentity?.dev ?? null,
        hash: manifestHash } };
    }
    const outcomes = await mapBounded(manifest.value.packs, 64, async (entry) => {
      const file = isPlainObject(entry) ? entry.file : null;
      if (typeof file !== "string" || !file.endsWith(".json") || path.isAbsolute(file)
        || file.includes("\0")) {
        return { error: { pack: String(file), reason: "invalid_pack_path" } };
      }
      const resolved = path.resolve(seedDir, file);
      const rel = path.relative(path.resolve(seedDir), resolved);
      if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`)
        || path.isAbsolute(rel) || isStateFileName(path.basename(file))) {
        return { error: { pack: file, reason: "pack_path_outside_seed_dir" } };
      }
      if (isStateEntry(resolved, null)) {
        return { error: { pack: file, reason: "pack_is_state_file" } };
      }
      const confined = await confinedRealPath(seedReal, resolved);
      if (confined.outside || confined.dangling) {
        return { error: { pack: file, reason: "pack_path_outside_seed_dir" } };
      }
      const identity = confined.real ? await identityOf(confined.real) : null;
      if (identity && manifestIdentity
        && identity.ino === manifestIdentity.ino
        && identity.dev === manifestIdentity.dev) {
        return { error: { pack: file, reason: "pack_is_manifest" } };
      }
      if (isStateEntry(resolved, identity)) {
        return { error: { pack: file, reason: "pack_is_state_file" } };
      }
      return { rel, identity, key: identityKey(identity) || confined.real || rel };
    });
    const seen = new Set();
    const packs = [];
    for (const outcome of outcomes) {
      if (outcome.error) { pushBoundedError(errors, outcome.error); continue; }
      if (!seen.has(outcome.key)) {
        seen.add(outcome.key);
        packs.push({ rel: outcome.rel, ino: outcome.identity?.ino ?? null,
          dev: outcome.identity?.dev ?? null });
      }
    }
    // The manifest itself must not have changed while its packs
    // were being resolved: a swapped/deleted manifest — or one
    // edited in place, same inode, different bytes — means the
    // listing no longer reflects the authoritative set. Identity
    // alone cannot see the in-place edit, so the bytes are
    // re-read (confinement/identity verified on the opened
    // inode) and compared by hash against the listed baseline.
    const manifestAfter = await readBoundedFile(manifestPath, MAX_MANIFEST_BYTES,
      { seedReal, label: manifestPath,
        expectedIno: manifestIdentity?.ino, expectedDev: manifestIdentity?.dev });
    if (!manifestAfter.ok || !manifestIdentity
      || manifestAfter.ino !== manifestIdentity.ino
      || manifestAfter.dev !== manifestIdentity.dev
      || contentHash(manifestAfter.raw) !== manifestHash) {
      pushBoundedError(errors, { pack: "manifest.json", reason: "manifest_changed_during_scan" });
      return { packs: [], manifest: { present: true,
        ino: manifestIdentity?.ino ?? null, dev: manifestIdentity?.dev ?? null,
        hash: manifestHash } };
    }
    return { packs, manifest: { present: true,
      ino: manifestIdentity.ino, dev: manifestIdentity.dev, hash: manifestHash } };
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
  await hooks.onScanComplete?.();
  // A manifest that appeared during the scan is authoritative from
  // the moment it exists: scanning on would process packs it may
  // exclude. Refuse named and let the next run read it whole.
  const manifestNow = await confinedRealPath(seedReal, manifestPath);
  if (!manifestNow.missing) {
    pushBoundedError(errors, { pack: "manifest.json", reason: "manifest_changed_during_scan" });
    return { packs: [], manifest: { present: true, ino: null, dev: null, hash: null } };
  }
  const confinedList = await mapBounded(names, 64, async (name) => {
    const confined = await confinedRealPath(seedReal, path.join(seedDir, name));
    const identity = confined.real ? await identityOf(confined.real) : null;
    return { confined, identity };
  });
  const packs = [];
  const seen = new Set();
  names.forEach((name, i) => {
    const { confined, identity } = confinedList[i];
    if (confined.outside || confined.dangling) {
      pushBoundedError(errors, { pack: name, reason: "pack_path_outside_seed_dir" });
      return;
    }
    if (isStateEntry(path.resolve(seedDir, name), identity)) {
      pushBoundedError(errors, { pack: name, reason: "pack_is_state_file" });
      return;
    }
    const key = identityKey(identity) || confined.real || name;
    if (!seen.has(key)) {
      seen.add(key);
      packs.push({ rel: name, ino: identity?.ino ?? null, dev: identity?.dev ?? null });
    }
  });
  // Recheck once more after resolving pack identities: a manifest
  // appearing in that window is still authoritative, and the
  // caller's per-read recheck covers anything later.
  const manifestFinal = await confinedRealPath(seedReal, manifestPath);
  if (!manifestFinal.missing) {
    pushBoundedError(errors, { pack: "manifest.json", reason: "manifest_changed_during_scan" });
    return { packs: [], manifest: { present: true, ino: null, dev: null, hash: null } };
  }
  return { packs, manifest: { present: false, ino: null, dev: null, hash: null } };
}

// Exported for tests (the truncation report is only visible here).
export async function listSeedPacksDetailed(seedDir, errors, hooks = {}) {
  const { packs } = await listSeedPacksWithIdentity(seedDir, errors, hooks);
  return packs.map((pack) => pack.rel);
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
  // A state symlink present at load is operator configuration: its
  // identity is pinned, saves write through to its target, and a
  // corrupt target quarantines the symlink itself (target intact).
  const linkEntry = await lstat(statePath).catch(() => null);
  const linkIdentity = linkEntry?.isSymbolicLink()
    ? { ino: linkEntry.ino, dev: linkEntry.dev } : null;
  const read = await readJsonFile(statePath, MAX_STATE_BYTES, hooks);
  if (read.missing) {
    return { state: fresh(), dirty: true, baselineRaw: null,
      baselineIno: null, baselineDev: null, linkIdentity };
  }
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
    await hooks.onBeforeQuarantine?.(statePath);
    const dest = await quarantine(statePath, now,
      linkIdentity || { ino: read.ino ?? null, dev: read.dev ?? null, mtimeMs: read.mtimeMs ?? null });
    summary.stateRecovered = true;
    pushBoundedError(summary.errors, { pack: null, reason: `state_quarantined:${path.basename(dest)}` });
    return { state: fresh(), dirty: true, baselineRaw: null,
      baselineIno: null, baselineDev: null, linkIdentity: null };
  }
  return { state: read.value, dirty: false, baselineRaw: read.raw,
    baselineIno: read.ino, baselineDev: read.dev,
    baselineMtimeMs: read.mtimeMs, linkIdentity };
}

// Serialise state within its own read bound. The cache otherwise
// grows past MAX_STATE_BYTES over a large batch and the next run
// quarantines the whole file as oversized, losing every record.
// Oldest entries are pruned first (claim cache before DTU
// records: a DTU record carries its claim records, so the claim
// cache is the redundant copy), recency refreshed on every cache
// hit and write, by the exact minimal prefix of that order that
// fits — never a percentage batch that overshoots. Pruning loses
// only recheck work, never a verdict
// in a pack, and is named in the summary by the caller — but only
// once the pruned text is actually persisted: this serialises a
// copy and reports the keys it would drop, so a failed or refused
// save leaves the in-memory cache (and the on-disk state) whole
// instead of silently discarding entries it then reports pruned.
// Exported for tests.
export function serializeStateBounded(state) {
  const claimSource = state.claims && typeof state.claims === "object" ? state.claims : {};
  const dtuSource = state.dtus && typeof state.dtus === "object" ? state.dtus : {};
  const claimKeys = Object.keys(claimSource);
  const dtuKeys = Object.keys(dtuSource);
  // Prune order is one sequence: every claim-cache entry, oldest
  // first, then every DTU record, oldest first. The pruned set is
  // the exact minimal prefix of that sequence whose removal fits
  // the bound — a batch estimate (delete a percentage, recheck)
  // overshot by thousands of entries on a state only slightly
  // over the bound, and spilled into DTU records while claim
  // entries it need not have touched still remained.
  const sequenceLength = claimKeys.length + dtuKeys.length;
  const textFor = (count) => {
    const claims = Object.fromEntries(
      claimKeys.slice(Math.min(count, claimKeys.length))
        .map((key) => [key, claimSource[key]]));
    const dtus = Object.fromEntries(
      dtuKeys.slice(Math.max(0, count - claimKeys.length))
        .map((key) => [key, dtuSource[key]]));
    return `${JSON.stringify({ ...state, dtus, claims }, null, 2)}\n`;
  };
  let text = textFor(0);
  const bytes = Buffer.byteLength(text);
  if (bytes <= MAX_STATE_BYTES) {
    return { text, pruned: 0, prunedClaimKeys: [], prunedDtuKeys: [] };
  }
  // Exact per-entry savings in the pretty-printed text: an entry
  // fragment (four-space indent, JSON key, value reindented to
  // that depth) plus its ",\n" separator, with the last remaining
  // entry of an object also collapsing the object's brace lines
  // when it goes. Summing fragments is O(state size) once, where
  // reserialising per deletion is quadratic. Entries JSON omits
  // (undefined/function/symbol values) save nothing. A value with
  // a toJSON hook serialises differently nested than standalone,
  // so fragment arithmetic cannot be trusted there: fall back to
  // a binary search over prefix lengths, which is exact for any
  // serialisation that shrinks monotonically as entries drop.
  const entrySavings = (source, keys) => {
    const fragments = [];
    for (const key of keys) {
      const value = source[key];
      if (value !== null && value !== undefined
        && (typeof value === "object" || typeof value === "function")
        && typeof value.toJSON === "function") return null;
      const pretty = JSON.stringify(value, null, 2);
      fragments.push(pretty === undefined ? null
        : Buffer.byteLength(
          `    ${JSON.stringify(key)}: ${pretty.split("\n").join("\n    ")}`));
    }
    const present = fragments.filter((f) => f !== null).length;
    let seen = 0;
    return fragments.map((fragment) => {
      if (fragment === null) return 0;
      seen += 1;
      return fragment + (seen < present ? 2 : 4);
    });
  };
  const claimSavings = entrySavings(claimSource, claimKeys);
  const dtuSavings = claimSavings && entrySavings(dtuSource, dtuKeys);
  let count;
  if (claimSavings && dtuSavings) {
    const excess = bytes - MAX_STATE_BYTES;
    let saved = 0;
    count = sequenceLength;
    const savings = [...claimSavings, ...dtuSavings];
    for (let i = 0; i < savings.length; i += 1) {
      saved += savings[i];
      if (saved >= excess) { count = i + 1; break; }
    }
    text = textFor(count);
    // Verify against the real serialisation and adjust by single
    // steps: the fragment sum is exact for JSON-shaped state, so
    // this settles immediately, but minimality is proven against
    // the actual text (one fewer pruned entry must not fit), not
    // merely asserted from the arithmetic.
    while (Buffer.byteLength(text) > MAX_STATE_BYTES && count < sequenceLength) {
      count += 1;
      text = textFor(count);
    }
    while (count > 0) {
      const previous = textFor(count - 1);
      if (Buffer.byteLength(previous) > MAX_STATE_BYTES) break;
      count -= 1;
      text = previous;
    }
  } else if (Buffer.byteLength(textFor(sequenceLength)) > MAX_STATE_BYTES) {
    // Even the empty cache does not fit (the bound is exceeded
    // outside the prunable entries): prune everything, as before.
    count = sequenceLength;
    text = textFor(count);
  } else {
    let lo = 0; // known not to fit
    let hi = sequenceLength; // known to fit
    while (hi - lo > 1) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (Buffer.byteLength(textFor(mid)) <= MAX_STATE_BYTES) hi = mid;
      else lo = mid;
    }
    count = hi;
    text = textFor(count);
  }
  const prunedClaimKeys = claimKeys.slice(0, Math.min(count, claimKeys.length));
  const prunedDtuKeys = dtuKeys.slice(0, Math.max(0, count - claimKeys.length));
  return { text, pruned: prunedClaimKeys.length + prunedDtuKeys.length,
    prunedClaimKeys, prunedDtuKeys };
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
    costUsed: 0, capped: false, cappedReason: null, stateRecovered: false,
    statePruned: 0, errors: [],
    verdicts: { proved: 0, refuted: 0, unknown: 0, not_checkable: 0 },
    results: [],
  };

  const releaseLock = await acquireLock(statePath);
  for (const notice of releaseLock.notices || []) {
    pushBoundedError(summary.errors, { pack: null, reason: notice });
  }
  try {
    const seedReal = await realpath(seedDir);
    const fileHooks = deps.fileHooks || {};
    const {
      state, dirty: stateInitiallyDirty, baselineRaw: stateBaselineRaw,
      baselineIno: stateBaselineIno, baselineDev: stateBaselineDev,
      baselineMtimeMs: stateBaselineMtimeMs,
      linkIdentity: stateLinkIdentity,
    } = await loadState(statePath, now, summary, fileHooks);
    // Resolve a load-time state symlink to its write destination,
    // pinned by the link identity: saves write through to the
    // target the baseline was read from, and a link swapped
    // mid-run is preserved and named instead of followed.
    let stateDestPath = statePath;
    let stateLinkBroken = false;
    if (stateLinkIdentity) {
      const entry = await lstat(statePath).catch(() => null);
      if (!entry?.isSymbolicLink() || entry.ino !== stateLinkIdentity.ino
        || entry.dev !== stateLinkIdentity.dev) {
        stateLinkBroken = true;
      } else {
        try { stateDestPath = await realpath(statePath); }
        catch {
          stateDestPath = path.resolve(
            path.dirname(path.resolve(statePath)), await readlink(statePath));
        }
        const destIdentity = await identityOf(stateDestPath);
        stateLinkBroken = stateBaselineIno === null
          ? destIdentity !== null
          : !destIdentity || destIdentity.ino !== stateBaselineIno
            || destIdentity.dev !== stateBaselineDev;
      }
    }
    // State parents pinned by identity: a parent directory swapped
    // mid-run must not redirect saves into a different directory
    // that happens to hold a look-alike state file.
    const stateParent = path.dirname(path.resolve(statePath));
    const stateParentIdentity = await identityOf(stateParent);
    const stateDestParent = path.dirname(path.resolve(stateDestPath));
    const stateDestParentIdentity = await identityOf(stateDestParent);
    const claimMemo = new Map();
    const memoSet = (key, record) => {
      claimMemo.delete(key);
      claimMemo.set(key, record);
      // Bounded like the state cache it mirrors: oldest evicted.
      while (claimMemo.size > 10_000) {
        claimMemo.delete(claimMemo.keys().next().value);
      }
    };
    // Recency for state pruning is use order, not insertion order:
    // a cache hit moves its entry to the newest end in memory. The
    // refresh alone does not dirty state (no rewrite for bookkeeping
    // alone); it persists with the next save that growth triggers,
    // which is also the only save that can prune.
    const refreshRecency = (obj, key) => {
      if (!Object.hasOwn(obj, key)) return;
      const value = obj[key];
      delete obj[key];
      obj[key] = value;
    };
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
    let stateBaselineIdentity = stateBaselineIno === null
      ? null : { ino: stateBaselineIno, dev: stateBaselineDev, mtimeMs: stateBaselineMtimeMs };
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
      const reportStateChanged = (aside, detail = null) => {
        if (stateChangedReported) return;
        stateChangedReported = true;
        pushBoundedError(summary.errors, {
          pack: null,
          reason: `state_changed_during_run:${detail
            || "outside change preserved, resume cache not overwritten"}`
            + (aside ? ` (original preserved at ${aside})` : ""),
        });
      };
      // Post-install placement: pre-write checks cannot see a
      // parent/state symlink retargeted during the tmp write or
      // install. The install itself is pinned to the load-time
      // destination, so a retarget means the installed cache is
      // not where the state path now points — name it and do not
      // commit baseline/pruning as if the save had landed there;
      // the retargeted path is never followed.
      const statePlacementOk = async (written) => {
        const parentNow = await identityOf(stateParent);
        const destParentNow = await identityOf(stateDestParent);
        if (!parentNow || parentNow.ino !== stateParentIdentity?.ino
          || parentNow.dev !== stateParentIdentity?.dev
          || !destParentNow || destParentNow.ino !== stateDestParentIdentity?.ino
          || destParentNow.dev !== stateDestParentIdentity?.dev) return false;
        if (stateLinkIdentity) {
          const entry = await lstat(statePath).catch(() => null);
          if (!entry?.isSymbolicLink() || entry.ino !== stateLinkIdentity.ino
            || entry.dev !== stateLinkIdentity.dev) return false;
          let destNow = null;
          try { destNow = await realpath(statePath); }
          catch {
            destNow = path.resolve(
              path.dirname(path.resolve(statePath)),
              await readlink(statePath).catch(() => ""));
          }
          if (destNow !== stateDestPath) return false;
        }
        const destNow = await identityOf(stateDestPath);
        return Boolean(destNow) && destNow.ino === written.ino
          && destNow.dev === written.dev;
      };
      try {
        if (stateLinkBroken) { reportStateChanged(null); return; }
        if (stateLinkIdentity) {
          const entry = await lstat(statePath).catch(() => null);
          let destNow = null;
          if (entry?.isSymbolicLink() && entry.ino === stateLinkIdentity.ino
            && entry.dev === stateLinkIdentity.dev) {
            try { destNow = await realpath(statePath); }
            catch {
              destNow = path.resolve(
                path.dirname(path.resolve(statePath)), await readlink(statePath));
            }
          }
          if (destNow !== stateDestPath) { reportStateChanged(null); return; }
        }
        const parentNow = await identityOf(stateParent);
        const destParentNow = await identityOf(stateDestParent);
        if (!parentNow || !stateParentIdentity
          || parentNow.ino !== stateParentIdentity.ino
          || parentNow.dev !== stateParentIdentity.dev
          || !destParentNow || !stateDestParentIdentity
          || destParentNow.ino !== stateDestParentIdentity.ino
          || destParentNow.dev !== stateDestParentIdentity.dev) {
          reportStateChanged(null);
          return;
        }
        const current = await readBoundedFile(stateDestPath, MAX_STATE_BYTES);
        const unchanged = (current.ok && current.raw === stateBaseline
            && stateBaselineIdentity !== null
            && current.ino === stateBaselineIdentity.ino
            && current.dev === stateBaselineIdentity.dev
            && sameMtime(current, stateBaselineIdentity))
          || (current.missing === true && stateBaseline === null);
        if (!unchanged) {
          reportStateChanged(null);
          return;
        }
        const { text, pruned, prunedClaimKeys, prunedDtuKeys } =
          serializeStateBounded(state);
        // Guarded install re-verifies identity+content at rename
        // time: an outside writer landing between the compare
        // above and the install is restored/preserved and named,
        // never overwritten by the stale in-memory copy.
        const written = await writeStatePinnedAtomic(stateDestPath, text, {
          ino: stateBaselineIdentity?.ino ?? null,
          dev: stateBaselineIdentity?.dev ?? null,
          mtimeMs: stateBaselineIdentity?.mtimeMs ?? null,
          raw: stateBaseline, maxBytes: MAX_STATE_BYTES,
        }, stateDestParentIdentity, {
          onTmpWritten: fileHooks.onStateTmpWritten,
          onBeforeInstall: fileHooks.onStateBeforeInstall,
        });
        if (!written.ok) {
          if (written.reason === "changed") reportStateChanged(written.aside);
          else throw new Error(written.reason);
          return;
        }
        if (!await statePlacementOk(written)) {
          reportStateChanged(null,
            "state parent or symlink retargeted during save; installed cache "
            + "is not at the state path and the retarget was not followed");
          return;
        }
        // Commit pruning only now that the pruned text persisted,
        // and report every prune with the running total.
        for (const key of prunedClaimKeys) delete state.claims[key];
        for (const key of prunedDtuKeys) delete state.dtus[key];
        if (pruned) {
          summary.statePruned += pruned;
          pushBoundedError(summary.errors, {
            pack: null,
            reason: `state_pruned:${pruned} oldest cache entries dropped to keep state within ${MAX_STATE_BYTES} bytes (${summary.statePruned} total this run)`,
          });
        }
        stateBaseline = text;
        stateBaselineIdentity = { ino: written.ino, dev: written.dev, mtimeMs: written.mtimeMs };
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

    const listing = await listSeedPacksWithIdentity(seedDir, summary.errors,
      { ...fileHooks, statePath });
    const packEntries = listing.packs;
    const packFiles = packEntries.map((entry) => entry.rel);
    // Manifest baseline recheck: a manifest appearing (or changing)
    // after listing is authoritative from that moment. Rechecked
    // before every pack read, after the read, at pack flush
    // (before and after install, and even when the flush itself
    // is a no-op), and once more after the final state save, so
    // packs it may exclude are not read or written under the
    // stale listing and a change landing in the last pack — or
    // with no packs at all — is still named; named once. The
    // baseline is identity plus content hash: an in-place edit
    // keeps the inode, so identity alone would wave through a
    // manifest whose pack set no longer matches the listing.
    const manifestPath = path.join(seedDir, "manifest.json");
    // A listing that already named the manifest changed (or could
    // not pin it at all: outside/dangling/appeared mid-scan, ino
    // null) must not be named a second time by the final recheck.
    let manifestChangedReported = summary.errors.some(
      (e) => e.reason === "manifest_changed_during_scan")
      || (listing.manifest.present && listing.manifest.ino === null);
    const manifestUnchanged = async () => {
      const confined = await confinedRealPath(seedReal, manifestPath);
      if (!listing.manifest.present) return confined.missing === true;
      if (!confined.real) return false;
      const identity = await identityOf(manifestPath);
      if (!identity || identity.ino !== listing.manifest.ino
        || identity.dev !== listing.manifest.dev) return false;
      if (!listing.manifest.hash) return true;
      const current = await readBoundedFile(manifestPath, MAX_MANIFEST_BYTES,
        { seedReal, label: manifestPath,
          expectedIno: listing.manifest.ino, expectedDev: listing.manifest.dev });
      return current.ok && current.ino === listing.manifest.ino
        && current.dev === listing.manifest.dev
        && contentHash(current.raw) === listing.manifest.hash;
    };
    const reportManifestChanged = () => {
      if (manifestChangedReported) return;
      manifestChangedReported = true;
      pushBoundedError(summary.errors,
        { pack: "manifest.json", reason: "manifest_changed_during_scan" });
    };
    // Test seam for the listing->read swap races.
    await fileHooks.onPacksListed?.(packFiles);
    const seenPackIdentities = new Set();
    for (const packEntry of packEntries) {
      const packFile = packEntry.rel;
      const packPath = path.join(seedDir, packFile);
      if (!await manifestUnchanged()) { reportManifestChanged(); break; }
      // Confinement and listing identity verified on the opened
      // inode (seedReal), not only at listing: a symlink swapped
      // in since listing — outside the seed dir, or to a different
      // in-seed pack — is refused with no content read from it.
      const read = await readJsonFile(packPath, MAX_PACK_BYTES,
        { ...fileHooks, seedReal, label: packPath,
          expectedIno: packEntry.ino, expectedDev: packEntry.dev });
      if (!read.ok || !Array.isArray(read.value)) {
        // Corrupt/torn packs are reported and left byte-identical.
        summary.packsSkipped += 1;
        pushBoundedError(summary.errors, {
          pack: packFile,
          reason: read.missing ? "pack_missing"
            : read.reason === "too_large" ? "pack_too_large"
              : read.reason === "not_regular_file" ? "pack_not_regular_file"
                : read.reason === "outside_seed_dir" ? "pack_path_outside_seed_dir"
              : read.reason === "identity_changed"
                ? "pack_changed_during_run:pack identity changed since listing, not processed"
                : read.reason === "torn_read" ? "pack_torn_read"
                  : "corrupt_pack",
        });
        continue;
      }
      if (!await manifestUnchanged()) { reportManifestChanged(); break; }
      // One inode, one processing: a pack that was missing at
      // listing and appeared as a hardlink/symlink alias of an
      // already-processed pack is not scrutinised twice.
      const packIdentity = identityKey({ ino: read.ino, dev: read.dev });
      if (seenPackIdentities.has(packIdentity)) {
        summary.packsSkipped += 1;
        pushBoundedError(summary.errors, {
          pack: packFile, reason: "pack_duplicate_identity:alias of an already-processed pack, skipped",
        });
        continue;
      }
      seenPackIdentities.add(packIdentity);
      const pack = read.value;
      summary.packs += 1;
      const packEdits = new Map();
      const flushPack = async () => {
        try {
          // A manifest appearing/changing during checking is
          // authoritative before any pack write under the listing
          // — checked even when this flush would write nothing
          // (dry run, cached-identical, deferred, or empty pack):
          // a no-op flush on the last pack otherwise let the
          // change pass unnamed, with no later read to catch it.
          if (!await manifestUnchanged()) { reportManifestChanged(); return; }
          if (!write || !packEdits.size) return;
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
          // silently revert the outside edit. Re-read (confinement
          // verified on the opened inode) and compare whole text
          // AND identity: a changed, torn, oversized, deleted, or
          // non-regular pack — swapped for a FIFO or directory,
          // which a rename would silently replace/destroy — is
          // preserved and named, its verdicts stay in the cache.
          const current = await readBoundedFile(confined.real, MAX_PACK_BYTES,
            { seedReal, label: packPath, expectedIno: read.ino, expectedDev: read.dev });
          if (!current.ok || current.raw !== read.raw
            || current.ino !== read.ino || current.dev !== read.dev) {
            pushBoundedError(summary.errors, {
              pack: packFile,
              reason: current.reason === "torn_read"
                ? "pack_torn_read"
                : `pack_changed_during_run:outside change preserved, verdicts not written to pack`
                  + (current.reason ? ` (${current.reason})` : ""),
            });
            return;
          }
          const patched = patchPackText(read.raw, packEdits);
          if (Buffer.byteLength(patched) > MAX_PACK_BYTES) {
            // A record that pushes the pack past its own read
            // bound would make the pack unreadable next run;
            // verdicts stay in the state cache instead.
            pushBoundedError(summary.errors, {
              pack: packFile,
              reason: "pack_record_too_large:patched pack would exceed pack size bound, verdicts not written to pack",
            });
            return;
          }
          const written = await writeConfinedPackAtomic(
            seedReal, confined.real, patched,
            { ino: read.ino, dev: read.dev, raw: read.raw },
            { onTmpWritten: fileHooks.onPackTmpWritten,
              onBeforeInstall: fileHooks.onPackBeforeInstall });
          if (!written.ok) {
            pushBoundedError(summary.errors, { pack: packFile, reason: written.reason });
            return;
          }
          // Post-install identity: the install is pinned to the
          // directory that was read, so a pack parent symlink
          // retargeted during checking/install leaves the record
          // in the pinned directory while the pack path now
          // resolves elsewhere. Name the misdirected write instead
          // of reporting the pack written.
          const confinedNow = await confinedRealPath(seedReal, packPath);
          const identityNow = confinedNow.real
            ? await identityOf(confinedNow.real) : null;
          if (!identityNow || identityNow.ino !== written.ino
            || identityNow.dev !== written.dev) {
            pushBoundedError(summary.errors, {
              pack: packFile,
              reason: "pack_changed_during_run:pack path retargeted during write, "
                + "installed record is not at the pack path",
            });
          }
          if (!await manifestUnchanged()) reportManifestChanged();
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
          // An unbounded id would bloat the state key and every
          // summary result; past the label bound the content hash
          // alone keys the DTU (ids are a label, not identity).
          const rawId = typeof dtu.id === "string" && dtu.id && dtu.id.length <= MAX_LABEL_TEXT
            ? dtu.id
            : Number.isFinite(dtu.id) ? String(dtu.id) : null;
          const hash = dtuHash(dtu);
          const entries = extractClaimEntries(dtu);
          const claims = entries.map((e) => e.claim);
          const dtuDeps = { ...deps, claimEntries: entries };
          const stateKey = rawId ? `${rawId}\u0000${hash}` : `hash:${hash}`;
          const prior = Object.hasOwn(state.dtus, stateKey) ? state.dtus[stateKey] : undefined;
          if (isPlainObject(prior) && exactKeys(prior, ["hash", "record"]) && prior.hash === hash
            && validDtuRecord(prior.record, hash, claims, { dtu, deps: dtuDeps, entries })) {
            refreshRecency(state.dtus, stateKey);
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
              results.push({ ...baseResult(claim), verdict: "unknown", reason: entry.reason || "malformed_claim" });
              continue;
            }
            const key = claimCacheKey(claim, dtu, dtuDeps);
            const memo = claimMemo.get(key);
            if (memo && validCachedClaim(memo, claim, dtu, dtuDeps)) {
              refreshRecency(state.claims, key);
              summary.dedupedClaims += 1;
              results.push({ ...memo, claim });
              continue;
            }
            const cached = Object.hasOwn(state.claims, key) ? state.claims[key] : undefined;
            if (cached && validCachedClaim(cached, claim, dtu, dtuDeps)) {
              refreshRecency(state.claims, key);
              summary.cacheHits += 1;
              summary.dedupedClaims += 1;
              memoSet(key, cached);
              results.push({ ...cached, claim });
              continue;
            }
            const route = routeFor(claim, dtu, dtuDeps);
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
            const r = await checkClaim(claim, dtu, dtuDeps);
            // The recorded claim is exact-shape: checkClaim's
            // diagnostic outputs/cost/cacheable never enter the
            // state/pack record (unbounded, and cache validation
            // rejects extra fields).
            const { cost, cacheable, outputs: _outputs, ...record } = r;
            if (route.estimate > 0) summary.checkedClaims += 1;
            summary.costUsed += cost;
            results.push(record);
            if (cacheable && validClaimRecord(record, claim, { dtu, deps: dtuDeps, entries })) {
              memoSet(key, record);
              delete state.claims[key]; // refresh recency for state pruning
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
            checkedAt: boundedCheckedAt(now),
            engine: engineSummary(results),
            claims: results,
          };
          summary.processed += 1;
          summary.verdicts[verdict] += 1;
          summary.results.push({ id: rawId || "", pack: packFile, verdict, cached: false });
          // Unknown is never state-cached: it retries next run. The
          // meta record is still written for visibility, but the skip
          // path above requires a valid state record, so a written
          // unknown can never freeze the DTU.
          if (verdict !== "unknown"
            && validDtuRecord(record, hash, claims, { dtu, deps: dtuDeps, entries })) {
            delete state.dtus[stateKey]; // refresh recency for state pruning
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
          summary.results.push({ id: capText(String(dtu.id || ""), MAX_LABEL_TEXT), pack: packFile, verdict: "unknown", cached: false });
        }
      }
      await flushPack();
    }
    await saveState(true);
    // Final manifest recheck: covers every path with no flush to
    // catch a change — no packs listed, every pack skipped or
    // deferred, a manifest appearing during the final state save
    // itself. Reporting only: state already saved is a cache of
    // checked verdicts, and no pack write follows this point.
    if (!manifestChangedReported && !await manifestUnchanged()) {
      reportManifestChanged();
    }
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
