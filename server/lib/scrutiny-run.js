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
// unknown, never proved.
//
// The batch is resumable, but a verdict is trusted only from the
// operator's state file after shape/version/hash/claim validation —
// a pre-planted meta.scrutiny in a seed pack is never proof. Unknown
// results are never cached or skipped: a missing checker, solver,
// model, or counterexample retries on the next run. Identical claims
// (exact text) are checked once, and per-run claim/cost caps bound
// the work that reaches a checker; cost counts every checker run
// (probe, check, get-model, each chain step, Lean) and every brain
// call. A lock file keeps concurrent runs from racing state/packs,
// and corrupt state/pack files are quarantined/reported, never
// silently overwritten.

import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile, rename, readdir, mkdir, open, unlink, stat } from "node:fs/promises";
import path from "node:path";
import { classifyAmenable, provePreparedSmt, normalisePreparedSmt } from "./proof-gate.js";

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

function stable(value, seen = new Set()) {
  if (Array.isArray(value)) return value.map((v) => stable(v, seen));
  if (value && typeof value === "object") {
    if (seen.has(value)) return "[circular]";
    seen.add(value);
    const out = Object.fromEntries(
      Object.keys(value).sort().map((k) => [k, stable(value[k], seen)]),
    );
    seen.delete(value);
    return out;
  }
  if (typeof value === "bigint") return `${value}n`;
  return value;
}

export function hashValue(value) {
  return createHash("sha256").update(JSON.stringify(stable(value)) ?? "null").digest("hex");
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

function claimList(value) {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return value.filter((c) => typeof c === "string").map((c) => c.trim()).filter(Boolean);
}

/** Claims to scrutinise: stated claims and invariants, else the summary. */
export function extractClaims(dtu) {
  if (!isPlainObject(dtu)) return [];
  const core = isPlainObject(dtu.core) ? dtu.core : {};
  const seen = new Set();
  const claims = [];
  for (const c of [...claimList(core.claims), ...claimList(core.invariants)]) {
    if (!seen.has(c)) { seen.add(c); claims.push(c); }
  }
  if (claims.length) return claims;
  const summary = typeof dtu.human?.summary === "string" ? dtu.human.summary.trim() : "";
  return summary ? [summary] : [];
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
    if (!spec.chain.length || spec.chain.some((s) => !isPlainObject(s))) return "invalid_chain";
  }
  return null;
}

function numericValue(v) {
  if (Number.isFinite(v)) return v;
  if (isPlainObject(v) && Number.isFinite(v.si)) return v.si; // chain step output {si, unit, dim}
  return null;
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
    failures = r.steps.flatMap((s) => (Array.isArray(s?.margins)
      ? s.margins.filter((m) => m && m.demand > m.capacity) : []));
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
    failures = Array.isArray(r.failures) ? r.failures : null;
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
    // Scaled comparison avoids overflow when tolerance or values are huge.
    if (Math.abs(got - want) / Math.max(1, Math.abs(want)) > tolerance) {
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
  if (preparedSmtFor(dtu, claim)) return { kind: "prepared", estimate: 2 };
  const spec = numericSpecFor(dtu, claim);
  if (spec) return { kind: "numeric", estimate: Array.isArray(spec.chain) ? spec.chain.length : 1 };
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
      else if (r.verdict === "unformalisable") { out.verdict = "not_checkable"; out.reason = r.reason || "unformalisable"; }
      else { out.verdict = "unknown"; out.reason = r.reason || r.verdict || "unknown"; }
      const cost = Number.isInteger(r.cost) ? r.cost : route.estimate;
      return { ...out, cost, cacheable: out.verdict === "proved" || out.verdict === "refuted" };
    }

    if (route.kind === "numeric") {
      const spec = numericSpecFor(dtu, claim);
      const r = await checkNumeric(spec, deps);
      let formalisation = null;
      try { formalisation = JSON.stringify(spec); } catch { formalisation = null; }
      const verdict = r.verdict === "refuted" && !hasCounterexample(r.counterexample)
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
    out.formalisation = typeof (proof.formalisation || proof.smt) === "string"
      && (proof.formalisation || proof.smt).trim() ? (proof.formalisation || proof.smt) : null;
    out.engine = proof.engine || proof.verifier || null;
    out.counterexample = proof.counterexample ?? null;
    const proofVerdict = proof.verdict || null;
    if (proofVerdict === "proven" && out.formalisation && out.engine) out.verdict = "proved";
    else if (proofVerdict === "refuted" && out.formalisation && out.engine
      && hasCounterexample(out.counterexample)) out.verdict = "refuted";
    else if (proofVerdict === "not_amenable" || proofVerdict === "unformalisable") {
      out.verdict = "not_checkable";
      out.reason = proof.reason || proofVerdict;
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

/** Write a scrutiny record into a DTU object in place (private scope). */
export function applyScrutiny(dtu, record) {
  if (!isPlainObject(dtu.meta)) dtu.meta = {};
  dtu.meta.scrutiny = { ...record, scope: "private" };
  return dtu;
}

// ── Record validation (cache trust) ─────────────────────────────────────────
function validClaimRecord(r, claim) {
  if (!isPlainObject(r) || r.claim !== claim || r.version !== SCRUTINY_VERSION) return false;
  if (!VERDICTS.includes(r.verdict) || r.verdict === "unknown") return false;
  if (r.verdict === "proved" || r.verdict === "refuted") {
    if (!(typeof r.formalisation === "string" && r.formalisation.trim())) return false;
    if (!(typeof r.engine === "string" && r.engine.trim())) return false;
  }
  if (r.verdict === "refuted" && !hasCounterexample(r.counterexample)) return false;
  return true;
}

function validDtuRecord(record, hash, claims) {
  if (!isPlainObject(record)) return false;
  if (record.version !== SCRUTINY_VERSION || record.hash !== hash) return false;
  if (record.scope !== "private" || !VERDICTS.includes(record.verdict)) return false;
  if (record.verdict === "unknown") return false; // retryable: never skip
  if (!Number.isFinite(Date.parse(record.checkedAt || ""))) return false;
  if (!Array.isArray(record.claims) || record.claims.length !== claims.length) return false;
  if (!record.claims.every((r, i) => validClaimRecord(r, claims[i]))) return false;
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
  if (!validClaimRecord(entry, claim)) return false;
  const route = routeFor(claim, dtu, deps);
  if (route.kind === "prepared") {
    return entry.formalisation === normalisePreparedSmt(preparedSmtFor(dtu, claim));
  }
  if (route.kind === "numeric") {
    try { return entry.formalisation === JSON.stringify(numericSpecFor(dtu, claim)); }
    catch { return false; }
  }
  return true;
}

// ── Files: atomic writes, quarantine, locking ───────────────────────────────
async function writeJsonAtomic(file, value) {
  const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
  try {
    const handle = await open(tmp, "w");
    try {
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally { await handle.close(); }
    await rename(tmp, file);
  } catch (e) {
    try { await unlink(tmp); } catch { /* already gone */ }
    throw e;
  }
}

async function readJsonFile(file) {
  // Returns { ok, value } | { ok:false, missing:true } | { ok:false, error }
  let raw;
  try { raw = await readFile(file, "utf8"); }
  catch (e) {
    if (e?.code === "ENOENT") return { ok: false, missing: true };
    return { ok: false, error: e };
  }
  try { return { ok: true, value: JSON.parse(raw), raw }; }
  catch (e) { return { ok: false, error: e, raw }; }
}

async function quarantine(file, now) {
  const stamp = String(now()).replace(/[^0-9A-Za-z]+/g, "-");
  const dest = `${file}.corrupt-${stamp}-${process.pid}`;
  await rename(file, dest);
  return dest;
}

async function acquireLock(statePath) {
  const lockPath = `${statePath}.lock`;
  await mkdir(path.dirname(statePath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(lockPath, "wx");
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      await handle.close();
      return async () => { try { await unlink(lockPath); } catch { /* gone */ } };
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
      // Steal only a demonstrably stale lock: dead pid, or corrupt and old.
      let stale = false;
      let holder = null;
      try {
        const parsed = JSON.parse(await readFile(lockPath, "utf8"));
        holder = Number.isInteger(parsed?.pid) ? parsed.pid : null;
        if (holder && holder !== process.pid) {
          try { process.kill(holder, 0); } catch (ke) { stale = ke?.code === "ESRCH"; }
        }
      } catch {
        try { stale = Date.now() - (await stat(lockPath)).mtimeMs > 6 * 3600_000; } catch { stale = false; }
      }
      if (!stale) throw new Error(`scrutiny already running${holder ? ` (pid ${holder})` : ""}: ${lockPath}`);
      try { await unlink(lockPath); } catch { /* raced */ }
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
    || /\.tmp-/.test(name);
}

async function listSeedPacksDetailed(seedDir, errors) {
  const manifestPath = path.join(seedDir, "manifest.json");
  const manifest = await readJsonFile(manifestPath);
  if (manifest.ok) {
    if (!isPlainObject(manifest.value) || !Array.isArray(manifest.value.packs)) {
      errors.push({ pack: "manifest.json", reason: "invalid_manifest" });
    } else {
      const seen = new Set();
      const packs = [];
      for (const entry of manifest.value.packs) {
        const file = isPlainObject(entry) ? entry.file : null;
        if (typeof file !== "string" || !file.endsWith(".json") || path.isAbsolute(file)) {
          errors.push({ pack: String(file), reason: "invalid_pack_path" });
          continue;
        }
        const resolved = path.resolve(seedDir, file);
        const rel = path.relative(path.resolve(seedDir), resolved);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || isStateFileName(path.basename(file))) {
          errors.push({ pack: file, reason: "pack_path_outside_seed_dir" });
          continue;
        }
        if (!seen.has(rel)) { seen.add(rel); packs.push(rel); }
      }
      return packs;
    }
  } else if (!manifest.missing) {
    errors.push({ pack: "manifest.json", reason: "corrupt_manifest" });
  }
  const names = await readdir(seedDir);
  return names.filter((n) => n.endsWith(".json") && !isStateFileName(n)).sort();
}

export async function listSeedPacks(seedDir) {
  return listSeedPacksDetailed(seedDir, []);
}

async function loadState(statePath, now, summary) {
  const fresh = () => ({ version: SCRUTINY_VERSION, dtus: {}, claims: {} });
  const read = await readJsonFile(statePath);
  if (read.missing) return fresh();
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
    return fresh();
  }
  return read.value;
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
    costUsed: 0, capped: false, stateRecovered: false, errors: [],
    verdicts: { proved: 0, refuted: 0, unknown: 0, not_checkable: 0 },
    results: [],
  };

  const releaseLock = await acquireLock(statePath);
  try {
    const state = await loadState(statePath, now, summary);
    const claimMemo = new Map();
    let sinceSave = 0;
    const saveState = async (force = false) => {
      sinceSave += 1;
      if (!force && sinceSave < 25) return;
      sinceSave = 0;
      await writeJsonAtomic(statePath, state);
    };

    for (const packFile of await listSeedPacksDetailed(seedDir, summary.errors)) {
      const packPath = path.join(seedDir, packFile);
      const read = await readJsonFile(packPath);
      if (!read.ok || !Array.isArray(read.value)) {
        // Corrupt packs are reported and left byte-identical.
        summary.packsSkipped += 1;
        summary.errors.push({ pack: packFile, reason: read.missing ? "pack_missing" : "corrupt_pack" });
        continue;
      }
      const pack = read.value;
      summary.packs += 1;
      let packDirty = false;

      for (const dtu of pack) {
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
          const claims = extractClaims(dtu);
          const stateKey = rawId ? `${rawId}\u0000${hash}` : `hash:${hash}`;
          const prior = state.dtus[stateKey];
          if (isPlainObject(prior) && prior.hash === hash
            && validDtuRecord(prior.record, hash, claims)) {
            summary.skippedUnchanged += 1;
            summary.cacheHits += 1;
            summary.verdicts[prior.record.verdict] += 1;
            if (write && JSON.stringify(dtu.meta?.scrutiny) !== JSON.stringify(prior.record)) {
              applyScrutiny(dtu, prior.record);
              packDirty = true;
            }
            summary.results.push({ id: rawId || "", pack: packFile, verdict: prior.record.verdict, cached: true });
            continue;
          }
          // meta.scrutiny alone is never trusted (it can be pre-planted
          // in a seed pack); without a valid state record we recheck.

          const results = [];
          let deferred = false;
          for (const claim of claims) {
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
              break;
            }
            const r = await checkClaim(claim, dtu, deps);
            const { cost, cacheable, ...record } = r;
            if (route.estimate > 0) summary.checkedClaims += 1;
            summary.costUsed += cost;
            results.push(record);
            if (cacheable && validClaimRecord(record, claim)) {
              claimMemo.set(key, record);
              state.claims[key] = record;
            }
          }
          if (deferred) {
            // Leave this DTU unrecorded so the next run resumes here;
            // claims already checked stay in the claim cache.
            await saveState(true);
            if (write && packDirty) await writeJsonAtomic(packPath, pack);
            summary.results.push({ id: rawId || "", pack: packFile, verdict: null, deferred: true });
            return summary;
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
          if (verdict !== "unknown" && validDtuRecord(record, hash, claims)) {
            state.dtus[stateKey] = { hash, record };
          }
          if (write) { applyScrutiny(dtu, record); packDirty = true; }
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
      if (write && packDirty) await writeJsonAtomic(packPath, pack);
    }
    await saveState(true);
    return summary;
  } finally {
    await releaseLock();
  }
}
