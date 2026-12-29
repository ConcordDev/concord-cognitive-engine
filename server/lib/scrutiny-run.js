// server/lib/scrutiny-run.js
//
// Batch scrutiny over the seed DTU packs: every DTU gets a recorded
// verdict, written into its own meta.scrutiny (private scope), never a
// separate DTU. Verdicts: proved | refuted | unknown | not_checkable.
//
// Routing per claim, cheapest sound check first:
//   1. A prepared SMT-LIB formalisation on the DTU goes straight to the
//      checker (proof-gate runZ3 via provePreparedSmt) — no model call.
//   2. A numeric/physical check spec runs through the solver router
//      (conkay/select.js runSelected) or a solver chain
//      (conkay/compose/chain.js runChainAsync), compared against the
//      stated expectation within tolerance.
//   3. A formalisable claim with model use enabled goes through
//      reason-verify verifyClaim with the council off and persistence
//      off (this module writes the verdict in place itself).
//   4. Anything else — prose, philosophy, no formal content — is
//      not_checkable. It is never marked false for lacking a formal
//      reading. A formalisable claim with no formalisation and no model
//      use is unknown, not refuted.
//
// The batch is resumable: a state file records each DTU's content hash
// and verdict as the run proceeds, unchanged DTUs are skipped, identical
// claims are checked once, and per-run claim/cost caps bound the work
// that reaches a checker. Unknown-for-a-missing-checker results are not
// cached, so installing the checker and re-running retries them.

import { createHash } from "node:crypto";
import { readFile, writeFile, rename, readdir } from "node:fs/promises";
import path from "node:path";
import { classifyAmenable, provePreparedSmt } from "./proof-gate.js";

export const SCRUTINY_VERSION = 1;
export const VERDICTS = Object.freeze(["proved", "refuted", "unknown", "not_checkable"]);

// Cost units are an abstract budget: a checker run is 1, a model
// formalisation is 5. Caps default small so a first run is a probe.
export const COST = Object.freeze({ checker: 1, numeric: 1, model: 5 });

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, stable(value[k])]));
  }
  return value;
}

export function hashValue(value) {
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
}

/** Content hash of a DTU, excluding any prior scrutiny record. */
export function dtuHash(dtu) {
  const copy = JSON.parse(JSON.stringify(dtu || {}));
  if (copy.meta && typeof copy.meta === "object") delete copy.meta.scrutiny;
  return hashValue(copy);
}

/** Claims to scrutinise: stated claims, else invariants, else the summary. */
export function extractClaims(dtu) {
  const claims = (dtu?.core?.claims || []).map((c) => String(c || "").trim()).filter(Boolean);
  if (claims.length) return claims;
  const invariants = (dtu?.core?.invariants || []).map((c) => String(c || "").trim()).filter(Boolean);
  if (invariants.length) return invariants;
  const summary = String(dtu?.human?.summary || "").trim();
  return summary ? [summary] : [];
}

function preparedSmtFor(dtu, claim) {
  const m = dtu?.machine || {};
  const byClaim = m.scrutiny?.formalisationByClaim || m.formalisationByClaim || null;
  if (byClaim && typeof byClaim[claim] === "string") return byClaim[claim];
  for (const v of [m.scrutiny?.smt, m.scrutiny?.formalisation, m.smt, m.formalisation]) {
    if (typeof v === "string" && v.trim()) return v;
  }
  return null;
}

function numericSpecFor(dtu) {
  const m = dtu?.machine || {};
  const spec = m.scrutiny?.numericCheck || m.numericCheck || null;
  if (!spec || typeof spec !== "object") return null;
  if (Array.isArray(spec.chain) && spec.chain.length) return spec;
  if (typeof spec.solverId === "string" && spec.solverId) return spec;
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
  };
}

async function checkNumeric(spec, deps) {
  const expected = spec.expected || {};
  const tolerance = Number.isFinite(spec.tolerance) ? spec.tolerance : 1e-9;
  let outputs = null;
  let engine = null;
  let notComputed = null;
  if (Array.isArray(spec.chain)) {
    engine = "solver-chain";
    const runChainAsync = deps.runChainAsync
      || (await import("./conkay/compose/chain.js")).runChainAsync;
    const r = await runChainAsync(spec.chain, deps.chainOpts || {});
    outputs = {};
    for (const step of r?.steps || []) Object.assign(outputs, step?.outputs || {});
    if (!Object.keys(outputs).length) outputs = r?.outputs || null;
    notComputed = r?.notComputed || r?.reason
      || (r?.verdict === "NOT_COMPUTED" || r?.status === "NOT_COMPUTED" ? "not_computed" : null);
    if (r?.verdict === "FAIL") notComputed = null; // outputs decide below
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
    outputs = r?.outputs || null;
    notComputed = r?.notComputed || (r?.status === "NOT_COMPUTED" ? (r.reason || "not_computed") : null);
  }
  if (!outputs || notComputed) {
    return { verdict: "unknown", engine, reason: notComputed || "no_outputs", counterexample: null };
  }
  const mismatches = [];
  for (const [key, want] of Object.entries(expected)) {
    const got = outputs[key];
    if (!Number.isFinite(got) || !Number.isFinite(want)
      || Math.abs(got - want) > tolerance * Math.max(1, Math.abs(want))) {
      mismatches.push({ key, expected: want, actual: got ?? null });
    }
  }
  if (!Object.keys(expected).length) {
    return { verdict: "unknown", engine, reason: "no_expectation", counterexample: null, outputs };
  }
  return mismatches.length
    ? { verdict: "refuted", engine, reason: "expectation_mismatch", counterexample: mismatches, outputs }
    : { verdict: "proved", engine, reason: null, counterexample: null, outputs };
}

/**
 * Check one claim. deps inject every external surface for tests:
 * { z3Runner, verifyClaimFn, runSelected, runChainAsync, useModel, env }.
 * Returns a structured result plus `cost` and `cacheable`.
 */
export async function checkClaim(claim, dtu, deps = {}) {
  const out = baseResult(claim);
  const smt = preparedSmtFor(dtu, claim);
  if (smt) {
    const r = await provePreparedSmt(smt, { claim, z3Runner: deps.z3Runner, z3Path: deps.z3Path });
    out.formalisation = r.formalisation || smt;
    out.engine = r.engine || "z3";
    out.counterexample = r.counterexample ?? null;
    if (r.verdict === "proven") out.verdict = "proved";
    else if (r.verdict === "refuted") out.verdict = "refuted";
    else if (r.verdict === "unavailable") { out.verdict = "unknown"; out.reason = "checker_unavailable"; }
    else if (r.verdict === "unformalisable") { out.verdict = "not_checkable"; out.reason = "unformalisable"; }
    else { out.verdict = "unknown"; out.reason = r.verdict || "unknown"; }
    return { ...out, cost: COST.checker, cacheable: out.reason !== "checker_unavailable" };
  }

  const spec = numericSpecFor(dtu);
  if (spec) {
    const r = await checkNumeric(spec, deps);
    return {
      ...out, ...r, formalisation: JSON.stringify(spec),
      cost: COST.numeric, cacheable: r.verdict !== "unknown",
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
  const proof = r?.proof || {};
  out.formalisation = proof.formalisation || proof.smt || null;
  out.engine = proof.engine || proof.verifier || null;
  out.counterexample = proof.counterexample ?? null;
  if (proof.verdict === "proven" || r?.verdict === "proven") out.verdict = "proved";
  else if (proof.verdict === "refuted" || r?.verdict === "refuted") out.verdict = "refuted";
  else if (proof.verdict === "not_amenable" || proof.verdict === "unformalisable") {
    out.verdict = "not_checkable";
    out.reason = proof.verdict;
  } else {
    out.verdict = "unknown";
    out.reason = proof.verdict || r?.verdict || "unknown";
  }
  return {
    ...out, cost: COST.model,
    cacheable: out.verdict !== "unknown" || out.reason === "unknown",
  };
}

export function aggregateVerdict(results) {
  if (!results.length) return "not_checkable";
  if (results.some((r) => r.verdict === "refuted")) return "refuted";
  if (results.some((r) => r.verdict === "unknown")) return "unknown";
  if (results.some((r) => r.verdict === "proved")) return "proved";
  return "not_checkable";
}

/** Write a scrutiny record into a DTU object in place (private scope). */
export function applyScrutiny(dtu, record) {
  if (!dtu.meta || typeof dtu.meta !== "object") dtu.meta = {};
  dtu.meta.scrutiny = { ...record, scope: "private" };
  return dtu;
}

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, "utf8")); } catch { return fallback; }
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.tmp-${process.pid}`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(tmp, file);
}

export async function listSeedPacks(seedDir) {
  const manifest = await readJson(path.join(seedDir, "manifest.json"), null);
  if (manifest?.packs?.length) return manifest.packs.map((p) => p.file).filter(Boolean);
  const names = await readdir(seedDir);
  return names.filter((n) => n.endsWith(".json") && n !== "manifest.json").sort();
}

function claimCacheKey(claim, dtu) {
  return hashValue({
    v: SCRUTINY_VERSION,
    claim: claim.trim().replace(/\s+/g, " ").toLowerCase(),
    smt: preparedSmtFor(dtu, claim),
    numeric: numericSpecFor(dtu),
  });
}

/**
 * Run the batch over the seed packs.
 * opts: { seedDir, statePath, write, maxClaims, maxCost, useModel, deps,
 *         now } — caps bound claims sent to a checker/model and their cost;
 *         not_checkable claims are recorded without consuming either cap.
 */
export async function runScrutiny(opts = {}) {
  const seedDir = opts.seedDir;
  if (!seedDir) throw new Error("runScrutiny: seedDir required");
  const statePath = opts.statePath || path.join(seedDir, "scrutiny-state.json");
  const maxClaims = opts.maxClaims ?? 25;
  const maxCost = opts.maxCost ?? 25;
  const write = opts.write === true;
  const now = opts.now || (() => new Date().toISOString());
  const deps = { ...(opts.deps || {}), useModel: opts.useModel === true };

  const state = await readJson(statePath, { version: SCRUTINY_VERSION, dtus: {}, claims: {} });
  if (!state.dtus) state.dtus = {};
  if (!state.claims) state.claims = {};

  const summary = {
    packs: 0, dtus: 0, processed: 0, skippedUnchanged: 0, cacheHits: 0,
    dedupedClaims: 0, checkedClaims: 0, costUsed: 0, capped: false,
    verdicts: { proved: 0, refuted: 0, unknown: 0, not_checkable: 0 },
    results: [],
  };
  const claimMemo = new Map();
  let sinceSave = 0;
  const saveState = async (force = false) => {
    // Persist regularly so an interrupted run resumes near where it
    // stopped, without rewriting the whole state for every DTU.
    sinceSave += 1;
    if (!force && sinceSave < 25) return;
    sinceSave = 0;
    await writeJsonAtomic(statePath, state);
  };

  for (const packFile of await listSeedPacks(seedDir)) {
    const packPath = path.join(seedDir, packFile);
    const pack = await readJson(packPath, null);
    if (!Array.isArray(pack)) continue;
    summary.packs += 1;
    let packDirty = false;

    for (const dtu of pack) {
      summary.dtus += 1;
      const id = String(dtu?.id || "");
      const hash = dtuHash(dtu);
      const prior = id ? state.dtus[id] : null;
      if (prior && prior.hash === hash && prior.record) {
        summary.skippedUnchanged += 1;
        summary.cacheHits += 1;
        summary.verdicts[prior.record.verdict] = (summary.verdicts[prior.record.verdict] || 0) + 1;
        if (write && dtu.meta?.scrutiny?.hash !== hash) { applyScrutiny(dtu, prior.record); packDirty = true; }
        summary.results.push({ id, pack: packFile, verdict: prior.record.verdict, cached: true });
        continue;
      }
      if (dtu.meta?.scrutiny?.hash === hash && VERDICTS.includes(dtu.meta.scrutiny.verdict)) {
        summary.skippedUnchanged += 1;
        summary.cacheHits += 1;
        summary.verdicts[dtu.meta.scrutiny.verdict] += 1;
        if (id) state.dtus[id] = { hash, record: dtu.meta.scrutiny };
        summary.results.push({ id, pack: packFile, verdict: dtu.meta.scrutiny.verdict, cached: true });
        continue;
      }

      const claims = extractClaims(dtu);
      const results = [];
      let deferred = false;
      for (const claim of claims) {
        const key = claimCacheKey(claim, dtu);
        if (claimMemo.has(key)) {
          summary.dedupedClaims += 1;
          results.push({ ...claimMemo.get(key), claim });
          continue;
        }
        if (state.claims[key]) {
          summary.cacheHits += 1;
          summary.dedupedClaims += 1;
          claimMemo.set(key, state.claims[key]);
          results.push({ ...state.claims[key], claim });
          continue;
        }
        // Peek at routing cost before spending: not_checkable and
        // no-formalisation results are free and never hit the caps.
        const free = !preparedSmtFor(dtu, claim) && !numericSpecFor(dtu)
          && (!classifyAmenable(claim).amenable || !deps.useModel);
        if (!free) {
          const estCost = preparedSmtFor(dtu, claim) || numericSpecFor(dtu) ? COST.checker : COST.model;
          if (summary.checkedClaims >= maxClaims || summary.costUsed + estCost > maxCost) {
            summary.capped = true;
            deferred = true;
            break;
          }
        }
        const r = await checkClaim(claim, dtu, deps);
        const { cost, cacheable, ...record } = r;
        if (cost > 0) { summary.checkedClaims += 1; summary.costUsed += cost; }
        results.push(record);
        if (cacheable) {
          claimMemo.set(key, record);
          state.claims[key] = record;
        }
      }
      if (deferred) {
        // Leave this DTU unrecorded so the next run resumes exactly here.
        await saveState(true);
        if (write && packDirty) await writeJsonAtomic(packPath, pack);
        summary.results.push({ id, pack: packFile, verdict: null, deferred: true });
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
      summary.results.push({ id, pack: packFile, verdict, cached: false });
      // Cache the DTU only when every claim result is cacheable; an
      // unknown from a missing checker/formalisation must retry later.
      const retryable = results.some((r) => r.verdict === "unknown"
        && (r.reason === "checker_unavailable" || r.reason === "no_formalisation" || r.reason === "unavailable"));
      if (id && !retryable) state.dtus[id] = { hash, record };
      if (write) { applyScrutiny(dtu, record); packDirty = true; }
      await saveState();
    }
    if (write && packDirty) await writeJsonAtomic(packPath, pack);
  }
  await saveState(true);
  return summary;
}
