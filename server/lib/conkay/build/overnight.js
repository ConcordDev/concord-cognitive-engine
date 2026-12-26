// server/lib/conkay/build/overnight.js
//
// Overnight inventions (wild sweep F1). A person picks sizes on a saved
// build that may change, with a lowest and highest value for each, and what
// matters — lighter, cheaper or stronger. ConKay tries versions in small
// saved steps while they are away; in the morning the best few are shown
// next to the starting design, with the checks each one passed, how many
// were tried, how many failed and the commonest reasons.
//
// Nothing here invents a number: every version is the person's design with
// only the chosen sizes changed (build/edit.js applyEdits), checked by the
// real solvers (build/size.js evaluate). Loads, safety factors and limits
// cannot change — they are not offered as variables, and every version is
// also refused if repair.js weakerThan says it weakened the question.
// "Cheaper" exists only when the design has the existing indicative
// material cost estimate for every part; an unpriced part means no cost
// goal, never a cost of zero. Money is off: the estimate is a comparison
// number from the material library, not a price to pay.
//
// The run is a person-triggered job, so CONCORD_AI_INTENSITY is read with
// daily-job.js semantics: "off" never runs, "idle" (the default) runs what
// somebody asked for. runDailyJob itself is not used — its per-day cap is
// for unattended daily jobs and would strand a run the person started.
// Every start, finish and cancel is recorded with autonomy/runs.js.
//
// Claude seams, named in the handoff:
//   planSearchPoints / candidateAt — replace the simple seeded search.
//   runVersion — send a version to a second machine (feature 7) later.
//   finalizeRun uncertainty — re-check finalists with heavier engines.

import crypto from "node:crypto";
import { listParameters, applyEdits } from "./edit.js";
import { evaluate } from "./size.js";
import { weakerThan, limitValue } from "./repair.js";
import { paretoFront } from "../optimize/pareto.js";
import { propagate } from "./uncertainty.js";
import { loadBuild, saveBuild, checkBuild } from "./index.js";
import { parseAmount } from "../units/universal.js";
import { autonomyLevel } from "../../autonomy/daily-job.js";
import { recordRun } from "../../autonomy/runs.js";
import { getMemoryPressureLevel } from "../../memory-pressure.js";
import { recordLineage, ensureWinnerLineage } from "./family-tree.js";

export const OVERNIGHT_GOALS = ["lighter", "cheaper", "stronger"];
export const OVERNIGHT_DEFAULT_CAP = 300;
export const OVERNIGHT_MAX_CAP = 1000;
export const OVERNIGHT_KEEP_OTHERS = 500;
const MAX_VARIABLES = 8;
// The worker shares one process with the live site, so it takes about a
// quarter of a core: one run per tick, up to this long, then it waits.
const STEP_BUDGET_MS = 250;
const LEASE_MS = 30_000; // a crashed stepper's run is claimable again after this
const OPEN_CLAIM_MS = 120_000;
export const OVERNIGHT_MAX_VARIABLES = 8;

/** Sizes that may change: cross-section geometry lengths. Spans/layout
 *  lengths stay as drawn (the same rule as the Size panel), and loads,
 *  safety factors, materials and conditions are never variables. */
export function overnightVariables(ir) {
  return listParameters(ir).filter((p) =>
    p.dim === "length" && p.path[0] === "geometry" && p.path[p.path.length - 1] !== "length");
}

/** A check's name in plain words for the morning screen. The raw solver
 *  name always travels beside it (secondary in the UI) — translation never
 *  replaces the evidence, it only leads with words a person can act on. */
export function plainCheckName(check) {
  const raw = String(check || "");
  const body = raw.includes(": ") ? raw.slice(raw.indexOf(": ") + 2) : raw;
  const rules = [
    [/von mises/i, "stress in the material (von Mises)"],
    [/bending stress/i, "bending stress against yielding"],
    [/deflection|displacement/i, "how much it bends (deflection)"],
    [/euler|buckl/i, "buckling under compression"],
    [/axial load/i, "push along the member against buckling"],
    [/shear/i, "shear strength"],
    [/hoop stress/i, "wall stress from pressure (hoop stress)"],
    [/peak temperature|hot face|temperature/i, "temperature limit"],
    [/stall angle/i, "wing sections below their stall angle"],
    [/lift at least/i, "lift against the weight it must carry"],
    [/centre of gravity|center of gravity/i, "centre of gravity inside the base"],
    [/mass.*at most|mass ≤|mass <=/i, "mass limit"],
    [/top speed/i, "top speed asked for"],
    [/minimum wall/i, "minimum wall thickness"],
    [/bend radius/i, "bend radius against thickness"],
    [/bolt-shear/i, "bolt shear strength"],
    [/current in each cell/i, "current in each cell against its rating"],
    [/pack voltage/i, "pack voltage at cut-off"],
    [/wire voltage drop/i, "voltage lost in the wire"],
    [/holds at least the required volume/i, "holds the volume asked for"],
    [/holds no more than/i, "holds no more than the limit"],
  ];
  for (const [re, plain] of rules) if (re.test(body)) return plain;
  return body.replace(/≤/g, "at most").replace(/≥/g, "at least")
    .replace(/<=/g, "at most").replace(/>=/g, "at least")
    .replace(/[_.]+/g, " ").trim() || raw;
}

const CONDITION_PATHS = ["aero", "cooling", "batteryPack", "conduction", "waterChemistry", "tipping"];

/** What will not change, shown on the start sheet in the person's words.
 *  Same source the enforcement reads: loads/safety/materials/conditions from
 *  listParameters, limits from the design's requirements (merged with the
 *  evaluated demands' limits by id, so a limit weakerThan enforces is a
 *  limit the sheet shows). */
export function willNotChange(ir, demands = null) {
  const out = [];
  const seen = new Set();
  const push = (entry) => { if (!seen.has(entry.id)) { seen.add(entry.id); out.push(entry); } };
  for (const p of listParameters(ir)) {
    if (p.path.includes("factorOfSafety")) push({ id: p.id, kind: "safety factor", label: `${p.nodeName} ${p.label}`, value: p.value });
    else if (p.path.includes("loadCases")) push({ id: p.id, kind: "load", label: `${p.nodeName} ${p.label}`, value: p.value });
    else if (p.dim === "material") push({ id: p.id, kind: "material", label: `${p.nodeName} ${p.label}`, value: p.value });
    else if (p.path[0] === "props" && CONDITION_PATHS.includes(p.path[1])) {
      push({ id: p.id, kind: "condition", label: `${p.nodeName} ${p.label}`, value: p.value });
    }
  }
  // Frame models without a stated safety factor are checked at factor 1
  // (demandsOf) — say so rather than leaving the sheet silent.
  for (const n of ir?.nodes || []) {
    const fm = n.props?.frameModel;
    if (fm && fm.factorOfSafety?.value == null) {
      push({ id: `${n.id}:props.frameModel.factorOfSafety.value`, kind: "safety factor", label: `${n.name || n.id} safety factor`, value: "1 (default — none stated)" });
    }
  }
  // Point loads stated at design level (demandsOf counts them in the total).
  for (const lc of ir?.loadCases || []) {
    for (const [i, l] of (lc.loads || []).entries()) {
      if (Number.isFinite(l.pointLoad)) push({ id: `loadCase:${lc.id}:${i}`, kind: "load", label: `${lc.id || "load case"}: point load on ${l.target}`, value: String(l.pointLoad) });
    }
  }
  const reqs = new Map();
  for (const r of ir?.requirements || []) if (r?.id) reqs.set(r.id, r);
  for (const l of demands?.limits || []) if (l?.id && !reqs.has(l.id)) reqs.set(l.id, l);
  for (const r of reqs.values()) {
    const bound = (v, word) => {
      if (v == null) return null;
      // A compiled bound is an SI number with a dimension: show the unit
      // word a person reads ("at most 20 kg"), never "20 (SI)".
      const UNIT_WORD = { mass: "kg", length: "m", force: "N", pressure: "Pa", stress: "Pa",
        energy: "J", power: "W", torque: "N·m", temperature: "K", area: "m²", volume: "m³",
        density: "kg/m³", velocity: "m/s", acceleration: "m/s²", angle: "rad", time: "s" };
      let text;
      if (typeof v === "object") {
        const si = limitValue(v);
        if (si != null && Number.isFinite(si)) {
          const unit = UNIT_WORD[v.dim] || (v.dim ? String(v.dim).replace(/_/g, " ") : "");
          text = unit ? `${Number(si.toPrecision(6))} ${unit}` : `${Number(si.toPrecision(6))}`;
        } else text = JSON.stringify(v);
      } else text = String(v);
      return `${word} ${text}`;
    };
    const parts = [bound(r.min, "at least"), bound(r.max, "at most")].filter(Boolean);
    push({
      id: `requirement:${r.id}`, kind: "limit",
      label: r.label || `limit ${r.id}`,
      value: parts.join(", ") || "as stated",
    });
  }
  return out;
}

const scoreOf = (goal, r) => goal === "lighter" ? r.mass : goal === "cheaper" ? r.costUsd : r.worst;

/** Validate a start request against the design as it stands. Pure. */
export function validateOvernightSettings(ir, input = {}) {
  const errors = [];
  const goal = String(input.goal || "lighter");
  if (!OVERNIGHT_GOALS.includes(goal)) errors.push(`goal must be one of ${OVERNIGHT_GOALS.join(", ")}`);
  const cap = input.cap == null ? OVERNIGHT_DEFAULT_CAP : Math.round(Number(input.cap));
  if (!(cap >= 1 && cap <= OVERNIGHT_MAX_CAP)) errors.push(`versions to try: between 1 and ${OVERNIGHT_MAX_CAP}`);
  const seed = input.seed == null || input.seed === "" ? null : Math.round(Number(input.seed));
  if (seed != null && !Number.isFinite(seed)) errors.push("seed must be a whole number");
  const allowed = new Map(overnightVariables(ir).map((p) => [p.id, p]));
  const asked = Array.isArray(input.variables) ? input.variables : [];
  if (!asked.length) errors.push("tick at least one size that may change");
  if (asked.length > MAX_VARIABLES) errors.push(`at most ${MAX_VARIABLES} sizes may change in one run`);
  const seen = new Set();
  const variables = [];
  for (const v of asked) {
    const p = allowed.get(String(v?.id));
    if (!p) { errors.push(`"${v?.id}" is not a size that may change on this design (loads, safety factors, materials and spans never change)`); continue; }
    if (seen.has(p.id)) { errors.push(`${p.nodeName} ${p.label} is listed twice`); continue; }
    seen.add(p.id);
    const lo = parseAmount(v.min, { expectDim: "length" });
    const hi = parseAmount(v.max, { expectDim: "length" });
    const cur = parseAmount(p.value, { expectDim: "length" });
    if (!lo.ok || !hi.ok || !(lo.si > 0) || !(hi.si > lo.si)) {
      errors.push(`${p.nodeName} ${p.label}: give a lowest and highest size, lowest below highest, both more than zero`);
      continue;
    }
    if (hi.si / lo.si > 1000) { errors.push(`${p.nodeName} ${p.label}: that range spans more than 1000× — narrow it so the search means something`); continue; }
    variables.push({
      id: p.id, node: p.node, nodeName: p.nodeName, label: p.label,
      current: p.value, currentSi: cur.ok ? cur.si : null,
      min: String(v.min), max: String(v.max), minSi: lo.si, maxSi: hi.si,
    });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, settings: { goal, cap, seed, variables } };
}

// ── the simple seeded search (Claude: replace this) ─────────────────────────
// Phase 1 spreads points across the ranges (Latin hypercube in log space,
// sizes are geometric), phase 2 tries closer around the best few so far.
// Same settings + seed + results always give the same next version, which
// is what makes a run resumable after a restart: the cursor and the phase-2
// centres are saved on the run row, everything else is recomputed.

function rng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const phaseOneCount = (cap) => (cap <= 3 ? cap : Math.ceil(cap * 0.6));

/** The phase-1 spread, as SI values per variable. Deterministic. */
export function planSearchPoints(settings) {
  const n = phaseOneCount(settings.cap);
  const rand = rng(settings.seed);
  const dims = settings.variables.map((v) => {
    const perm = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    return { v, perm, jitter: Array.from({ length: n }, () => rand()) };
  });
  const points = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) { // the starting sizes, clamped into the ranges, are version 0
      points.push(settings.variables.map((v) => Math.min(v.maxSi, Math.max(v.minSi, v.currentSi ?? v.minSi))));
      continue;
    }
    points.push(dims.map(({ v, perm, jitter }) => {
      const u = (perm[i] + jitter[i]) / n;
      return Math.exp(Math.log(v.minSi) + u * (Math.log(v.maxSi) - Math.log(v.minSi)));
    }));
  }
  return points;
}

/** SI values for version `index`. Phase 2 needs the saved centres. */
export function candidateAt(settings, centers, index) {
  const spread = planSearchPoints(settings);
  if (index < spread.length) return spread[index];
  const j = index - spread.length;
  const pool = centers?.length ? centers : [settings.variables.map((v) => v.currentSi ?? v.minSi)];
  const center = pool[j % pool.length];
  const rand = rng(settings.seed * 7919 + index * 104729);
  const shrink = 0.35 * 0.7 ** Math.floor(j / pool.length);
  return settings.variables.map((v, d) => {
    const g = (rand() + rand() + rand() - 1.5) / 1.5; // ≈ normal, −1..1
    const logRange = Math.log(v.maxSi) - Math.log(v.minSi);
    const x = Math.exp(Math.log(center[d]) + g * shrink * logRange);
    return Math.min(v.maxSi, Math.max(v.minSi, x));
  });
}

/**
 * Try one version: the design with only the chosen sizes changed, checked
 * by the real solvers. Claude seam: a second machine can run this later
 * (feature 7); it must return this same shape and never a guessed number.
 */
export function runVersion({ ir, settings, values, originalDemands }) {
  const edits = settings.variables.map((v, i) => ({ id: v.id, value: `${Number(values[i].toPrecision(9))} m` }));
  const ed = applyEdits(ir, edits);
  if (!ed.ok) return { passed: false, reason: `could not be built: ${ed.errors.join("; ")}`, failing: [], checks: [], mass: null, costUsd: null, worst: null, edits };
  const r = evaluate(ed.ir, { receipt: true, cost: true, demands: true });
  if (!r.ok) return { passed: false, reason: `did not compile: ${(r.errors || []).join("; ")}`, failing: [], checks: [], mass: null, costUsd: null, worst: null, edits };
  const weaker = weakerThan(
    { ...originalDemands, solvers: new Set(originalDemands.solvers) },
    { ...r.demands, solvers: new Set(r.demands.solvers) },
  );
  let passed = r.feasible && !weaker;
  let reason = null;
  if (weaker) { passed = false; reason = `refused: ${weaker}`; }
  else if (!r.checks.length) { passed = false; reason = "no checks ran on this version, so nothing passed"; }
  else if (!r.feasible) reason = r.failing.map((f) => `${f.check} at ${f.utilization * 100 >= 10000 ? "over 10,000" : Math.round(f.utilization * 100)} % of its limit`).join("; ");
  else if (settings.goal === "cheaper" && r.costUsd == null) { passed = false; reason = `no material cost estimate for ${r.notPriced.join(", ") || "a part"}, so cheaper cannot be judged`; }
  return {
    passed, reason, edits, ir: ed.ir,
    mass: r.mass, costUsd: r.costUsd, notPriced: r.notPriced, worst: r.worst,
    failing: r.failing, checks: r.checks, receipt: r.receipt,
    score: passed ? scoreOf(settings.goal, r) : null,
  };
}

// ── stored runs ──────────────────────────────────────────────────────────────

const hasTables = (db) => {
  try { return !!db?.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='conkay_overnight_runs'").get(); }
  catch { return false; }
};
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const now = () => Date.now();

// Migration 555 is still unmerged in this sweep; pass 2 amended it with the
// lease/fingerprint/claim columns and the one-active index. A database that
// already ran the pass-1 form (dev walk DB) is upgraded in place here,
// idempotently, so no second migration number is spent. If legacy duplicate
// active runs block the one-active index, the index is skipped and the
// start transaction's own active check still holds in-process; the handoff
// names this rather than hiding it.
const TABLE_INFO = Object.freeze({
  conkay_overnight_runs: "PRAGMA table_info(conkay_overnight_runs)",
  conkay_overnight_versions: "PRAGMA table_info(conkay_overnight_versions)",
});
const COLUMN_UPGRADES = Object.freeze([
  ["conkay_overnight_runs", "fingerprint", "ALTER TABLE conkay_overnight_runs ADD COLUMN fingerprint TEXT"],
  ["conkay_overnight_runs", "lease_owner", "ALTER TABLE conkay_overnight_runs ADD COLUMN lease_owner TEXT"],
  ["conkay_overnight_runs", "lease_until", "ALTER TABLE conkay_overnight_runs ADD COLUMN lease_until INTEGER"],
  ["conkay_overnight_versions", "opening_claim", "ALTER TABLE conkay_overnight_versions ADD COLUMN opening_claim TEXT"],
  ["conkay_overnight_versions", "opening_claim_until", "ALTER TABLE conkay_overnight_versions ADD COLUMN opening_claim_until INTEGER"],
]);
const ensured = new WeakSet();
export function ensureOvernightSchema(db) {
  if (!db || ensured.has(db) || !hasTables(db)) return;
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  // Every statement is a whole literal: no table or column name is
  // spliced into SQL text.
  const cols = (table) => new Set(db.prepare(TABLE_INFO[table]).all().map((c) => c.name));
  for (const [table, col, sql] of COLUMN_UPGRADES) {
    if (cols(table).has(col)) continue;
    try {
      db.exec(sql);
    } catch (e) {
      // Two processes upgrading a pass-1 DB at once can both pass the
      // column check; the loser's ALTER throws duplicate-column. That is
      // the upgrade landing, not a failure — anything else still throws.
      if (!/duplicate column|already exists/i.test(String(e?.message || e))) throw e;
    }
  }
  try {
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_conkay_overnight_one_active ON conkay_overnight_runs(owner_id) WHERE status IN ('running','paused')");
  } catch (e) {
    // Legacy duplicate active runs block the index: skip it, say so in
    // the log (never silently), and let the start transaction's own
    // active check hold. Any other index error is a real failure.
    if (!/unique constraint|already exists/i.test(String(e?.message || e))) throw e;
    console.warn(`[conkay-overnight] one-active index skipped (legacy duplicate active runs): ${e.message}`);
  }
  upgradeLegacyTerminalRuns(db);
  ensured.add(db);
}

function runRow(db, id, ownerId) {
  const row = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ? AND owner_id = ?").get(String(id || ""), String(ownerId || ""));
  return row || null;
}

// Failure reasons are stored as { counts, pruned, closest, prunedVersions,
// prunedPassed }: counts is always recomputed from the kept version rows
// plus the pruned baseline (the reasons of rows pruning removed), so the
// sum reconciles with the true failed total even after pruning, and a
// concurrent step can never increment from a stale snapshot. Legacy rows
// stored a plain { reason: count } object; that reads as counts with an
// empty baseline, and the first pass-2 write recomputes it from rows.
function parseReasons(json) {
  const raw = parse(json, {});
  if (raw && typeof raw === "object" && ("counts" in raw || "pruned" in raw)) {
    return {
      counts: raw.counts || {}, pruned: raw.pruned || {}, closest: raw.closest || {},
      prunedVersions: raw.prunedVersions || 0, prunedPassed: raw.prunedPassed || 0,
      baselineUnknown: raw.baselineUnknown || 0, legacy: false,
    };
  }
  return { counts: raw && typeof raw === "object" ? raw : {}, pruned: {}, closest: {}, prunedVersions: 0, prunedPassed: 0, baselineUnknown: 0, legacy: true };
}

function failureReasonKey(result) {
  if (result.failing?.length) return result.failing.map((f) => f.check).sort().join("; ");
  return String(result.reason || "failed").slice(0, 200);
}

/** Recompute counts + reasons + closest from kept rows plus pruned baseline. */
function recomputeTotals(db, row) {
  const stored = parseReasons(row.failure_reasons_json);
  const rows = db.prepare("SELECT passed, failing_json, reason FROM conkay_overnight_versions WHERE run_id = ?").all(row.id);
  // Legacy prune (pass 1) removed rows without a baseline: infer it from
  // the stored true totals so recomputation never undercounts.
  const prunedVersions = Math.max(stored.prunedVersions, (row.tried || 0) - rows.length, 0);
  const keptPassed = rows.filter((r) => r.passed).length;
  const prunedPassed = Math.max(stored.prunedPassed, (row.passed || 0) - keptPassed, 0);
  const counts = { ...stored.pruned };
  const closest = { ...stored.closest };
  for (const r of rows) {
    if (r.passed) continue;
    const failing = parse(r.failing_json, []);
    const key = failureReasonKey({ failing, reason: r.reason });
    counts[key] = (counts[key] || 0) + 1;
    const utils = failing.map((f) => f.utilization).filter((u) => Number.isFinite(u));
    if (utils.length) {
      const worst = Math.max(...utils);
      if (closest[key] == null || worst < closest[key]) closest[key] = worst;
    }
  }
  const tried = rows.length + prunedVersions;
  const passed = keptPassed + prunedPassed;
  const failed = tried - passed;
  // Versions pruned before a baseline was kept (pass-1 legacy) have no
  // recoverable reason. Name that remainder instead of inventing one:
  // counts + baselineUnknown always reconciles with the true failed total.
  const counted = Object.values(counts).reduce((n, c) => n + c, 0);
  const baselineUnknown = Math.max(0, failed - counted);
  return {
    tried, passed, failed,
    reasons: { counts, pruned: stored.pruned, closest, prunedVersions, prunedPassed, baselineUnknown },
  };
}

/** One-time upgrade for terminal runs written before reasons were
 *  recomputed from rows: a pass-1 row can carry plain-object counts that
 *  disagree with its own failed total (audit probe: 999 vs 433). Recompute
 *  from kept rows + pruned baseline where derivable; the unrecoverable
 *  pruned remainder is stored as baselineUnknown and named in the view.
 *  Idempotent: an upgraded row's counts + baselineUnknown equals failed,
 *  so a second ensure (any connection) rewrites nothing. */
function upgradeLegacyTerminalRuns(db) {
  const rows = db.prepare(
    "SELECT * FROM conkay_overnight_runs WHERE status IN ('done','cancelled','failed')").all();
  for (const row of rows) {
    const stored = parseReasons(row.failure_reasons_json);
    const counted = Object.values(stored.counts).reduce((n, c) => n + c, 0);
    if (!stored.legacy && counted + (stored.baselineUnknown || 0) === (row.failed || 0)) continue;
    const totals = recomputeTotals(db, row);
    db.prepare("UPDATE conkay_overnight_runs SET tried = ?, passed = ?, failed = ?, failure_reasons_json = ? WHERE id = ?")
      .run(totals.tried, totals.passed, totals.failed, JSON.stringify(totals.reasons), row.id);
  }
}

const withPlainChecks = (checks) => (Array.isArray(checks)
  ? checks.map((c) => ({ ...c, plain: c.plain || plainCheckName(c.check) }))
  : checks);

export function runView(db, row) {
  const kept = db.prepare("SELECT COUNT(*) AS n FROM conkay_overnight_versions WHERE run_id = ?").get(row.id).n;
  const stored = parseReasons(row.failure_reasons_json);
  // Plain words lead, raw solver name secondary, count and the closest a
  // version with this reason came (lowest worst-check use) retained.
  const byPlain = new Map();
  for (const [rawReason, count] of Object.entries(stored.counts)) {
    const plain = [...new Set(rawReason.split("; ").map((part) => plainCheckName(part)))].join("; ");
    const key = `${plain}\n${rawReason}`;
    const prev = byPlain.get(key);
    const closestUtilization = stored.closest[rawReason] ?? null;
    if (prev) {
      prev.count += count;
      if (closestUtilization != null && (prev.closestUtilization == null || closestUtilization < prev.closestUtilization)) prev.closestUtilization = closestUtilization;
    } else {
      byPlain.set(key, { reason: plain, rawReason, count, closestUtilization });
    }
  }
  const reasons = [...byPlain.values()].sort((a, b) => b.count - a.count);
  if (stored.baselineUnknown > 0) {
    reasons.push({
      reason: "versions pruned before their reason was kept (older run format)",
      rawReason: "legacy pruned baseline unknown",
      count: stored.baselineUnknown, closestUtilization: null,
    });
  }
  const original = parse(row.original_json, null);
  if (original) {
    original.checks = withPlainChecks(original.checks);
    original.failing = withPlainChecks(original.failing);
  }
  const winners = parse(row.winners_json, null);
  if (Array.isArray(winners)) {
    // openedBuildId's single source of truth is the version row. The copy
    // inside winners_json went stale when two different winners were
    // opened concurrently (stale-snapshot overwrite, audit defect 1), so
    // the view always derives it from the rows.
    const opened = new Map(db.prepare(
      "SELECT id, opened_build_id FROM conkay_overnight_versions WHERE run_id = ? AND opened_build_id IS NOT NULL")
      .all(row.id).map((r) => [r.id, r.opened_build_id]));
    for (const w of winners) {
      w.checks = withPlainChecks(w.checks);
      w.openedBuildId = opened.get(w.versionId) || null;
    }
  }
  return {
    id: row.id, buildId: row.build_id, designName: row.design_name,
    goal: row.goal, seed: row.seed, cap: row.cap, status: row.status,
    settings: parse(row.settings_json, {}),
    original,
    tried: row.tried, passed: row.passed, failed: row.failed,
    failureReasons: reasons,
    winners,
    // Never "already the best" when nothing passed (legacy rows included).
    originalBest: !!row.original_best && (row.passed || 0) > 0 && Array.isArray(winners) && winners.length > 0,
    message: row.message,
    keptVersions: kept,
    createdAt: row.created_at, updatedAt: row.updated_at,
    startedAt: row.started_at, finishedAt: row.finished_at,
    intensity: autonomyLevel(),
  };
}

/** What the start sheet needs: sizes that may change, what will not, goals. */
export function overnightPrepare(db, { userId, buildId }) {
  ensureOvernightSchema(db);
  const b = loadBuild(db, buildId, userId);
  if (!b) return { ok: false, error: "not_found", message: "That build was not found in your account." };
  if (!b.plan?.ir) return { ok: false, error: "no_plan", message: "This build has no design yet; ask Kay to plan it first." };
  const ir = b.plan.ir;
  const original = evaluate(ir, { cost: true, demands: true });
  const active = hasTables(db)
    ? db.prepare("SELECT * FROM conkay_overnight_runs WHERE owner_id = ? AND status IN ('running','paused') ORDER BY created_at DESC LIMIT 1").get(String(userId))
    : null;
  return {
    ok: true,
    buildId: b.id,
    designName: ir.design?.name || b.brief,
    variables: overnightVariables(ir).map((p) => ({ id: p.id, node: p.node, nodeName: p.nodeName, label: p.label, value: p.value })),
    maxVariables: OVERNIGHT_MAX_VARIABLES,
    willNotChange: willNotChange(ir, original.ok ? original.demands : null),
    goals: OVERNIGHT_GOALS.map((g) => ({
      id: g,
      available: g !== "cheaper" || (original.ok && original.costUsd != null),
      ...(g === "cheaper" && !(original.ok && original.costUsd != null)
        ? { why: `no material cost estimate for ${(original.notPriced || []).join(", ") || "this design"}, so cheaper cannot be judged` } : {}),
    })),
    original: original.ok ? { feasible: original.feasible, massKg: original.mass, costUsd: original.costUsd, worstUtilization: original.worst, checks: original.checks.length } : null,
    // The owner's one active run, on whichever design it belongs to. The
    // panel must never render it as this design's run; buildId says whose.
    activeRun: active ? runView(db, active) : null,
    intensity: autonomyLevel(),
  };
}

/** Canonical fingerprint of a start payload, for idempotency. The seed
 *  counts only when the person set one: a fresh-seed retry with the same
 *  key and the same ask is the same press, not a different run. */
function startFingerprint(buildId, settings, seedWasSet) {
  return JSON.stringify({
    buildId: String(buildId), goal: settings.goal, cap: settings.cap,
    seed: seedWasSet ? settings.seed : null,
    variables: settings.variables.map((v) => [v.id, v.minSi, v.maxSi]).sort(),
  });
}
function priorFingerprint(row) {
  if (row.fingerprint) return row.fingerprint;
  const settings = parse(row.settings_json, {});
  return startFingerprint(row.build_id, { goal: row.goal, cap: row.cap, seed: row.seed, variables: settings.variables || [] }, false);
}

export function startOvernightRun(db, { userId, buildId, input = {}, idempotencyKey = null, startWorker = true }) {
  if (!hasTables(db)) return { ok: false, error: "not_ready", message: "Overnight runs are not set up on this server yet (migration 555 has not run)." };
  ensureOvernightSchema(db);
  if (autonomyLevel() === "off") {
    return { ok: false, error: "autonomy_off", message: "Concord is set to do nothing by itself (CONCORD_AI_INTENSITY=off), so an overnight run cannot start. The owner can change that setting." };
  }
  const b = loadBuild(db, buildId, userId);
  if (!b) return { ok: false, error: "not_found", message: "That build was not found in your account." };
  if (!b.plan?.ir) return { ok: false, error: "no_plan", message: "This build has no design yet; ask Kay to plan it first." };
  const v = validateOvernightSettings(b.plan.ir, input);
  if (!v.ok) return { ok: false, error: "invalid_settings", errors: v.errors, message: v.errors.join("; ") };
  const seedWasSet = v.settings.seed != null;
  // Fresh stored seed per run unless the person set one: "improve again"
  // with the same ranges explores new versions, and the seed that was used
  // is on the run row and shown, so the run stays reproducible by name.
  if (!seedWasSet) v.settings.seed = crypto.randomInt(1, 2_147_483_647);
  const fingerprint = startFingerprint(b.id, v.settings, seedWasSet);
  const original = evaluate(b.plan.ir, { receipt: true, cost: true, demands: true });
  if (!original.ok) return { ok: false, error: "compile", errors: original.errors, message: `The starting design did not compile: ${(original.errors || []).join("; ")}` };
  if (v.settings.goal === "cheaper" && original.costUsd == null) {
    return { ok: false, error: "no_cost_estimate", message: `Cheaper cannot be judged: no material cost estimate for ${original.notPriced.join(", ") || "this design"}. Pick lighter or stronger, or give those materials a sourced cost.` };
  }
  const id = `ovn_${crypto.randomBytes(8).toString("hex")}`;
  const ts = now();
  const originalJson = {
    feasible: original.feasible, massKg: original.mass, costUsd: original.costUsd,
    worstUtilization: original.worst, checks: withPlainChecks(original.checks), failing: withPlainChecks(original.failing),
    demands: original.demands, receipt: original.receipt,
    score: original.feasible && original.checks.length ? scoreOf(v.settings.goal, original) : null,
  };
  // Check-then-insert inside one immediate transaction, so two processes
  // pressing Start at once cannot both create a run: the idempotency key
  // and the one-active partial unique index are the backstop, and a
  // constraint conflict is turned into the honest answer, never a throw.
  let outcome;
  try {
    outcome = db.transaction(() => {
      if (idempotencyKey) {
        const prior = db.prepare("SELECT * FROM conkay_overnight_runs WHERE owner_id = ? AND idempotency_key = ?").get(String(userId), String(idempotencyKey));
        if (prior) {
          if (priorFingerprint(prior) !== fingerprint) {
            return { ok: false, error: "idempotency_key_reused", message: "That start key was already used for a different run (different design, goal or ranges), so nothing was started. Press Start again to mint a fresh key." };
          }
          return { ok: true, run: runView(db, prior), alreadyStarted: true };
        }
      }
      const active = db.prepare("SELECT * FROM conkay_overnight_runs WHERE owner_id = ? AND status IN ('running','paused') ORDER BY created_at DESC LIMIT 1").get(String(userId));
      if (active) {
        return { ok: false, error: "active_run_exists", runId: active.id, message: `One overnight run at a time: "${active.design_name || "a design"}" is ${active.status} (${active.tried} of ${active.cap} versions tried). Pause, cancel or let it finish first.` };
      }
      db.prepare(`INSERT INTO conkay_overnight_runs
        (id, owner_id, build_id, design_name, goal, seed, cap, status, settings_json, base_ir_json, original_json, idempotency_key, fingerprint, created_at, updated_at, started_at, heartbeat_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, String(userId), b.id, b.plan.ir.design?.name || null, v.settings.goal, v.settings.seed, v.settings.cap,
          JSON.stringify(v.settings), JSON.stringify(b.plan.ir), JSON.stringify(originalJson),
          idempotencyKey ? String(idempotencyKey) : null, fingerprint, ts, ts, ts, ts);
      return { ok: true, run: runView(db, runRow(db, id, userId)), created: true };
    }).immediate();
  } catch (e) {
    if (!/constraint/i.test(String(e?.message || e))) throw e;
    // Lost a cross-process race: answer from the row that won.
    if (idempotencyKey) {
      const prior = db.prepare("SELECT * FROM conkay_overnight_runs WHERE owner_id = ? AND idempotency_key = ?").get(String(userId), String(idempotencyKey));
      if (prior) {
        if (priorFingerprint(prior) !== fingerprint) {
          return { ok: false, error: "idempotency_key_reused", message: "That start key was already used for a different run (different design, goal or ranges), so nothing was started. Press Start again to mint a fresh key." };
        }
        return { ok: true, run: runView(db, prior), alreadyStarted: true };
      }
    }
    const active = db.prepare("SELECT * FROM conkay_overnight_runs WHERE owner_id = ? AND status IN ('running','paused') ORDER BY created_at DESC LIMIT 1").get(String(userId));
    if (active) return { ok: false, error: "active_run_exists", runId: active.id, message: `One overnight run at a time: "${active.design_name || "a design"}" is ${active.status} (${active.tried} of ${active.cap} versions tried). Pause, cancel or let it finish first.` };
    throw e;
  }
  if (outcome.created) {
    try { recordRun(db, { job: "conkay-overnight", actorId: String(userId), status: "started", outputId: id, detail: { buildId: b.id, goal: v.settings.goal, cap: v.settings.cap, seed: v.settings.seed } }); } catch { /* the run row is the record that matters */ }
    if (startWorker) ensureOvernightWorker(db); // tests step by hand instead
  }
  const { created, ...rest } = outcome;
  return rest;
}

/** Keep every winner and at most 500 other versions (the best-scoring).
 *  Removed rows fold into the pruned baseline first, so true totals and
 *  failure-reason counts survive pruning. Runs on finalize, cancel and
 *  fail — the bound holds however a run ends. */
export function pruneVersions(db, runId) {
  ensureOvernightSchema(db);
  return db.transaction(() => {
    const row = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(runId);
    if (!row) return 0;
    const others = db.prepare("SELECT id, passed, failing_json, reason FROM conkay_overnight_versions WHERE run_id = ? AND is_winner = 0 ORDER BY passed DESC, score IS NULL, score ASC, idx ASC").all(runId);
    const drop = others.slice(OVERNIGHT_KEEP_OTHERS);
    if (!drop.length) return 0;
    const stored = parseReasons(row.failure_reasons_json);
    const pruned = { ...stored.pruned };
    let prunedPassed = stored.prunedPassed;
    for (const r of drop) {
      if (r.passed) prunedPassed += 1;
      else {
        const key = failureReasonKey({ failing: parse(r.failing_json, []), reason: r.reason });
        pruned[key] = (pruned[key] || 0) + 1;
      }
    }
    const del = db.prepare("DELETE FROM conkay_overnight_versions WHERE id = ?");
    for (const r of drop) del.run(r.id);
    const fresh = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(runId);
    const totals = recomputeTotals(db, {
      ...fresh,
      failure_reasons_json: JSON.stringify({
        ...stored, pruned,
        prunedVersions: stored.prunedVersions + drop.length, prunedPassed,
      }),
    });
    db.prepare("UPDATE conkay_overnight_runs SET tried = ?, passed = ?, failed = ?, failure_reasons_json = ?, updated_at = ? WHERE id = ?")
      .run(totals.tried, totals.passed, totals.failed, JSON.stringify(totals.reasons), now(), runId);
    return drop.length;
  })();
}

const pctText = (x) => (x * 100 >= 10000 ? "over 10,000 %" : `${Math.round(x * 100)} %`);

/** Why a winner won, goal first. The person's goal leads; other deltas are
 *  honest context after it, never a heavier-by-901 % headline on a stronger
 *  run. Percentages are omitted when they would mislead (tiny original). */
function whyLines(goal, original, r, checks) {
  const why = [];
  const massLine = () => {
    if (original.massKg == null || r.mass_kg == null || Math.abs(r.mass_kg - original.massKg) <= 1e-9) return null;
    const d = original.massKg - r.mass_kg;
    const pct = original.massKg > 0 ? Math.abs((d / original.massKg) * 100) : null;
    return `${d > 0 ? "lighter" : "heavier"} by ${Math.abs(d).toPrecision(3)} kg${pct != null && pct <= 200 ? ` (${pct.toPrecision(3)} %)` : ""} than the starting design`;
  };
  const costLine = () => {
    if (original.costUsd == null || r.cost_usd == null || Math.abs(r.cost_usd - original.costUsd) <= 1e-9) return null;
    const d = original.costUsd - r.cost_usd;
    return `material estimate $${r.cost_usd.toFixed(2)} against $${original.costUsd.toFixed(2)} — ${d > 0 ? `$${d.toFixed(2)} less` : `$${Math.abs(d).toFixed(2)} more`} (indicative library prices, not a quote)`;
  };
  const strengthLine = () => {
    if (r.worst_utilization == null) return null;
    const closest = checks.length ? [...checks].sort((a, b) => b.utilization - a.utilization)[0] : null;
    const name = closest ? ` (${plainCheckName(closest.check)})` : "";
    if (original.worstUtilization != null && Number.isFinite(original.worstUtilization)) {
      const better = r.worst_utilization < original.worstUtilization - 1e-9;
      const worse = r.worst_utilization > original.worstUtilization + 1e-9;
      return `closest check${name} uses ${pctText(r.worst_utilization)} of its limit, against ${pctText(original.worstUtilization)} for the starting design${better ? " — more headroom" : worse ? " — less headroom" : ""}`;
    }
    return `closest check${name} uses ${pctText(r.worst_utilization)} of its limit`;
  };
  const byGoal = {
    lighter: [massLine, strengthLine, costLine],
    cheaper: [costLine, massLine, strengthLine],
    stronger: [strengthLine, massLine, costLine],
  }[goal] || [massLine, strengthLine, costLine];
  for (const make of byGoal) { const line = make(); if (line) why.push(line); }
  if (checks.length) why.push(checks.length === 1 ? "passed the 1 check we ran" : `passed the ${checks.length} checks we ran`);
  return why;
}

async function finalizeRun(db, row, leaseToken, { onFinalist = null } = {}) {
  const settings = parse(row.settings_json, {});
  const original = parse(row.original_json, {});
  const passedRows = db.prepare("SELECT * FROM conkay_overnight_versions WHERE run_id = ? AND passed = 1 ORDER BY score ASC, idx ASC").all(row.id);
  const objectives = [
    { name: "mass", sense: "min" }, { name: "worst", sense: "min" },
    ...(passedRows.length && passedRows.every((r) => r.cost_usd != null) ? [{ name: "cost", sense: "min" }] : []),
  ];
  const candidates = passedRows.map((r) => ({ id: r.id, objectives: { mass: r.mass_kg, worst: r.worst_utilization, cost: r.cost_usd } }));
  const front = new Set(paretoFront(candidates, objectives).map((c) => c.id));
  // The person's goal ranks the winners; the Pareto front is shown as
  // information (onParetoFront), never allowed to outrank the goal.
  const ordered = [...passedRows].sort((a, b) => (a.score - b.score) || (front.has(b.id) - front.has(a.id)) || (a.idx - b.idx));
  const winners = [];
  for (const r of ordered) {
    const values = parse(r.values_json, []);
    if (winners.some((w) => w.values.every((x, i) => Math.abs(x - values[i]) <= 1e-6 * Math.max(1, Math.abs(x))))) continue;
    winners.push({ row: r, values });
    if (winners.length === 3) break;
  }
  const baseIr = parse(row.base_ir_json, null);
  const winnerViews = [];
  for (const [wi, { row: r, values }] of winners.entries()) {
    // Yield between finalists and re-check the world: a pause/cancel (or a
    // lost lease) during the scatter recheck wins over finalize, and the
    // uncertainty work is chunked instead of one unbounded block.
    if (wi > 0) await new Promise((res) => { setImmediate(res); });
    if (onFinalist) await onFinalist(wi);
    const live = db.prepare("SELECT status, lease_owner FROM conkay_overnight_runs WHERE id = ?").get(row.id);
    if (!live || live.status !== "running" || (leaseToken && live.lease_owner !== leaseToken)) {
      return runView(db, db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(row.id));
    }
    renewLease(db, row.id, leaseToken);
    const edits = parse(r.settings_json, []);
    // Uncertainty on the finalists (build/uncertainty.js). Claude seam:
    // re-checking finalists with the heavier engines belongs here.
    let uncertainty = null;
    const ed = applyEdits(baseIr, edits);
    if (ed.ok) {
      try {
        const u = await propagate(ed.ir, { samples: 100, seed: settings.seed });
        uncertainty = u.ok
          ? { samples: u.samples, probabilityAnyNotMet: u.probabilityAnyNotMet, warnings: u.warnings, method: u.method }
          : { unavailable: u.error };
      } catch (e) { uncertainty = { unavailable: String(e?.message || e) }; }
    }
    const checks = withPlainChecks(parse(r.checks_json, []));
    winnerViews.push({
      versionId: r.id, idx: r.idx, edits, values,
      massKg: r.mass_kg, costUsd: r.cost_usd, worstUtilization: r.worst_utilization,
      score: r.score, checks, uncertainty,
      why: whyLines(settings.goal, original, r, checks),
      openedBuildId: r.opened_build_id || null,
      onParetoFront: front.has(r.id),
    });
  }
  const fresh = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(row.id);
  const totals = recomputeTotals(db, fresh);
  const bestScore = winnerViews.length ? Math.min(...winnerViews.map((w) => w.score)) : null;
  const originalBest = !!(passedRows.length > 0 && original.feasible && original.score != null && bestScore != null && original.score <= bestScore * (1 + 1e-9));
  const message = !passedRows.length
    ? `Nothing passed: ${totals.tried} versions tried, every one failed a check or was refused. The commonest reasons are listed; widen the ranges or change the design and try again.`
    : originalBest
      ? "The starting design is already the best of everything tried on this goal. The closest versions are shown; opening one would not improve it."
      : `${totals.passed} of ${totals.tried} versions passed the checks we ran. The best ${winnerViews.length === 1 ? "one is" : `${winnerViews.length} are`} below.`;
  const ts = now();
  // Guard on still-running AND still holding the lease: exactly one
  // finalize lands, so exactly one autonomy "done" record is written.
  const landed = db.transaction(() => {
    const upd = leaseToken
      ? db.prepare("UPDATE conkay_overnight_runs SET status = 'done', winners_json = ?, original_best = ?, message = ?, finished_at = ?, updated_at = ?, heartbeat_at = ?, tried = ?, passed = ?, failed = ?, failure_reasons_json = ? WHERE id = ? AND status = 'running' AND lease_owner = ?")
        .run(JSON.stringify(winnerViews), originalBest ? 1 : 0, message, ts, ts, ts, totals.tried, totals.passed, totals.failed, JSON.stringify(totals.reasons), row.id, leaseToken)
      : db.prepare("UPDATE conkay_overnight_runs SET status = 'done', winners_json = ?, original_best = ?, message = ?, finished_at = ?, updated_at = ?, heartbeat_at = ?, tried = ?, passed = ?, failed = ?, failure_reasons_json = ? WHERE id = ? AND status = 'running'")
        .run(JSON.stringify(winnerViews), originalBest ? 1 : 0, message, ts, ts, ts, totals.tried, totals.passed, totals.failed, JSON.stringify(totals.reasons), row.id);
    if (!upd.changes) return false;
    const mark = db.prepare("UPDATE conkay_overnight_versions SET is_winner = 1 WHERE id = ?");
    for (const w of winnerViews) mark.run(w.versionId);
    return true;
  })();
  if (!landed) return runView(db, db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(row.id));
  pruneVersions(db, row.id);
  try { recordRun(db, { job: "conkay-overnight", actorId: row.owner_id, status: "done", outputId: row.id, detail: { tried: totals.tried, passed: totals.passed, winners: winnerViews.length, originalBest } }); } catch { /* run row stands */ }
  return runView(db, db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(row.id));
}

// ── single-flight stepping ───────────────────────────────────────────────────
// Two guards, because ticks overlap in one process and instances overlap
// across processes: an in-process set (same db handle) and a DB lease
// (lease_owner/lease_until, claimed with one conditional UPDATE). A step
// that cannot claim returns the run view with waiting:"already_running"
// and touches nothing. The lease renews per version/finalist and is
// released in a finally; a crashed stepper's lease expires in LEASE_MS.

const stepping = new WeakMap(); // db -> Set<runId>

function claimLease(db, runId, token) {
  const ts = now();
  const r = db.prepare(`UPDATE conkay_overnight_runs SET lease_owner = ?, lease_until = ?, heartbeat_at = ?
    WHERE id = ? AND status = 'running' AND (lease_until IS NULL OR lease_until < ? OR lease_owner = ?)`)
    .run(token, ts + LEASE_MS, ts, runId, ts, token);
  return r.changes === 1;
}
function renewLease(db, runId, token) {
  if (!token) return true;
  const ts = now();
  return db.prepare("UPDATE conkay_overnight_runs SET lease_until = ?, heartbeat_at = ? WHERE id = ? AND lease_owner = ?")
    .run(ts + LEASE_MS, ts, runId, token).changes === 1;
}
function releaseLease(db, runId, token) {
  if (!token) return;
  try {
    db.prepare("UPDATE conkay_overnight_runs SET lease_owner = NULL, lease_until = NULL, heartbeat_at = ? WHERE id = ? AND lease_owner = ?")
      .run(now(), runId, token);
  } catch { /* expiry is the backstop */ }
}

/**
 * One small step of a run: try versions until the time budget is spent,
 * saving after each one and yielding between them, so the server never
 * blocks and a restart picks up at next_index. One slow version cannot be
 * interrupted (the solvers are synchronous) — the budget is checked
 * before starting each version after the first, and finalize is its own
 * step when the budget is already spent, so a step is at most one version
 * plus bookkeeping past its budget. Returns the run view.
 * onVersionComputed/onFinalist are test seams (cancel/pause mid-flight).
 */
export async function stepOvernightRun(db, runId, { budgetMs = STEP_BUDGET_MS, maxVersions = Infinity, ignoreIntensity = false, onVersionComputed = null, onFinalist = null } = {}) {
  ensureOvernightSchema(db);
  const row0 = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(String(runId));
  if (!row0 || row0.status !== "running") return row0 ? runView(db, row0) : null;
  if (!ignoreIntensity && autonomyLevel() === "off") return { ...runView(db, row0), waiting: "autonomy_off" };
  let inFlight = stepping.get(db);
  if (!inFlight) { inFlight = new Set(); stepping.set(db, inFlight); }
  if (inFlight.has(row0.id)) return { ...runView(db, row0), waiting: "already_running" };
  const token = `lease_${crypto.randomBytes(8).toString("hex")}`;
  if (!claimLease(db, row0.id, token)) {
    const fresh = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(row0.id);
    return fresh ? { ...runView(db, fresh), waiting: "already_running" } : null;
  }
  inFlight.add(row0.id);
  try {
    let current = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(row0.id);
    const settings = parse(current.settings_json, {});
    const original = parse(current.original_json, {});
    const baseIr = parse(current.base_ir_json, null);
    let centers = parse(current.centers_json, null);
    const deadline = Date.now() + budgetMs;
    let doneThisStep = 0;
    while (current.next_index < settings.cap && doneThisStep < maxVersions && current.status === "running") {
      if (doneThisStep > 0 && Date.now() >= deadline) break;
      if (current.next_index >= phaseOneCount(settings.cap) && !centers) {
        // Phase-2 centres: best passing versions by goal score; when
        // nothing passed, the closest to passing (lowest worst-check use),
        // never arbitrary first rows.
        const best = db.prepare(`SELECT values_json FROM conkay_overnight_versions WHERE run_id = ?
          ORDER BY passed DESC, score IS NULL, score ASC, worst_utilization IS NULL, worst_utilization ASC, idx ASC LIMIT 3`).all(current.id);
        centers = best.map((r) => parse(r.values_json, []));
        db.prepare("UPDATE conkay_overnight_runs SET centers_json = ? WHERE id = ? AND lease_owner = ?")
          .run(JSON.stringify(centers), current.id, token);
      }
      const index = current.next_index;
      const values = candidateAt(settings, centers, index);
      const result = runVersion({ ir: baseIr, settings, values, originalDemands: original.demands });
      if (onVersionComputed) await onVersionComputed(index, result);
      const ts = now();
      // Insert + totals in one transaction, whatever the status now is: a
      // version that was really tried is counted honestly even when the
      // person cancelled while it computed. Counts/reasons are recomputed
      // from rows + pruned baseline inside the transaction; the cursor
      // only ever moves forward.
      const settled = db.transaction(() => {
        const ins = db.prepare(`INSERT OR IGNORE INTO conkay_overnight_versions
          (id, run_id, idx, settings_json, values_json, passed, mass_kg, cost_usd, worst_utilization, score, reason, failing_json, checks_json, receipt_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(`ovv_${crypto.randomBytes(8).toString("hex")}`, current.id, index,
            JSON.stringify(result.edits), JSON.stringify(values), result.passed ? 1 : 0,
            result.mass, result.costUsd, result.worst, result.score, result.reason,
            JSON.stringify(result.failing || []), JSON.stringify(result.checks || []),
            result.receipt ? JSON.stringify(result.receipt) : null, ts);
        const fresh = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(current.id);
        const totals = recomputeTotals(db, fresh);
        const message = fresh.status === "cancelled"
          ? `Cancelled after ${totals.tried} of ${fresh.cap} versions (${totals.passed} passed, ${totals.failed} failed). The starting design is unchanged.`
          : fresh.message;
        db.prepare(`UPDATE conkay_overnight_runs SET next_index = MAX(next_index, ?), tried = ?, passed = ?, failed = ?,
          failure_reasons_json = ?, message = ?, updated_at = ?, heartbeat_at = ?,
          lease_until = CASE WHEN lease_owner = ? THEN ? ELSE lease_until END
          WHERE id = ?`)
          .run(index + 1, totals.tried, totals.passed, totals.failed,
            JSON.stringify(totals.reasons), message, ts, ts, token, ts + LEASE_MS, current.id);
        return { inserted: ins.changes === 1, status: fresh.status };
      })();
      doneThisStep += 1;
      current = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(current.id);
      if (current.status !== "running") {
        // Cancelled/failed while a version computed: the insert above may
        // have landed after the terminal prune, so re-apply the bound.
        if (current.status === "cancelled" || current.status === "failed") pruneVersions(db, current.id);
        return runView(db, db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(current.id));
      }
      if (current.lease_owner !== token) return { ...runView(db, current), waiting: "already_running" };
      if (Date.now() >= deadline) break;
      await new Promise((r) => { setImmediate(r); }); // yield: never block the server
      current = db.prepare("SELECT * FROM conkay_overnight_runs WHERE id = ?").get(current.id);
    }
    if (current.next_index >= settings.cap && current.status === "running") {
      // Finalize is chunked work of its own; if this step already spent
      // its budget trying versions, the next tick finalizes.
      if (doneThisStep > 0 && Date.now() >= deadline) return runView(db, current);
      return await finalizeRun(db, current, token, { onFinalist });
    }
    return runView(db, current);
  } finally {
    inFlight.delete(row0.id);
    releaseLease(db, row0.id, token);
  }
}

export function getOvernightRun(db, { userId, runId }) {
  if (!hasTables(db)) return { ok: false, error: "not_ready", message: "Overnight runs are not set up on this server yet." };
  const row = runRow(db, runId, userId);
  if (!row) return { ok: false, error: "not_found", message: "That overnight run was not found in your account." };
  return { ok: true, run: runView(db, row) };
}

export function listOvernightRuns(db, { userId, buildId = null, limit = 50 }) {
  if (!hasTables(db)) return { ok: true, runs: [] };
  const rows = buildId
    ? db.prepare("SELECT * FROM conkay_overnight_runs WHERE owner_id = ? AND build_id = ? ORDER BY created_at DESC LIMIT ?").all(String(userId), String(buildId), Math.min(100, Math.max(1, limit | 0)))
    : db.prepare("SELECT * FROM conkay_overnight_runs WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?").all(String(userId), Math.min(100, Math.max(1, limit | 0)));
  return { ok: true, runs: rows.map((r) => runView(db, r)) };
}

function setStatus(db, { userId, runId, from, to }) {
  if (!hasTables(db)) return { ok: false, error: "not_ready", message: "Overnight runs are not set up on this server yet." };
  ensureOvernightSchema(db);
  const row = runRow(db, runId, userId);
  if (!row) return { ok: false, error: "not_found", message: "That overnight run was not found in your account." };
  if (!from.includes(row.status)) return { ok: false, error: "wrong_status", message: `This run is ${row.status}; it cannot be ${to === "paused" ? "paused" : to === "running" ? "resumed" : "cancelled"} now.` };
  const ts = now();
  // Conditional on the status we read: a finalize landing in between wins,
  // and this control answers from the real status instead of overwriting.
  const upd = db.prepare("UPDATE conkay_overnight_runs SET status = ?, updated_at = ?, finished_at = ? WHERE id = ? AND status = ?")
    .run(to, ts, to === "cancelled" ? ts : row.finished_at, row.id, row.status);
  if (!upd.changes) {
    const fresh = runRow(db, runId, userId);
    return { ok: false, error: "wrong_status", message: `This run is ${fresh?.status}; it cannot be ${to === "paused" ? "paused" : to === "running" ? "resumed" : "cancelled"} now.` };
  }
  if (to === "cancelled") {
    // Bound kept versions however the run ends; totals/reasons stay true
    // through the pruned baseline. A version still computing in a stepper
    // inserts after this and re-applies the bound (stepOvernightRun).
    pruneVersions(db, row.id);
    const fresh = runRow(db, runId, userId);
    const message = `Cancelled after ${fresh.tried} of ${fresh.cap} versions (${fresh.passed} passed, ${fresh.failed} failed). The starting design is unchanged.`;
    db.prepare("UPDATE conkay_overnight_runs SET message = ? WHERE id = ? AND status = 'cancelled'").run(message, row.id);
    try { recordRun(db, { job: "conkay-overnight", actorId: String(userId), status: "cancelled", outputId: row.id, detail: { tried: fresh.tried, cap: fresh.cap } }); } catch { /* run row stands */ }
  }
  if (to === "running") ensureOvernightWorker(db);
  return { ok: true, run: runView(db, runRow(db, runId, userId)) };
}

export const pauseOvernightRun = (db, a) => setStatus(db, { ...a, from: ["running"], to: "paused" });
export const resumeOvernightRun = (db, a) => setStatus(db, { ...a, from: ["paused"], to: "running" });
export const cancelOvernightRun = (db, a) => setStatus(db, { ...a, from: ["running", "paused"], to: "cancelled" });

/** Mark a run failed from the worker: status, prune bound, and the
 *  autonomy record every other ending writes. Exactly one caller lands
 *  the status change, so exactly one "failed" record is written. */
export function failOvernightRun(db, runId, error) {
  ensureOvernightSchema(db);
  const reason = String(error?.message || error || "unknown error");
  const upd = db.prepare("UPDATE conkay_overnight_runs SET status = 'failed', message = ?, finished_at = ?, updated_at = ?, lease_owner = NULL, lease_until = NULL WHERE id = ? AND status = 'running'")
    .run(`The run stopped on an error: ${reason}`, now(), now(), runId);
  if (!upd.changes) return false;
  pruneVersions(db, runId);
  const row = db.prepare("SELECT owner_id, tried, cap FROM conkay_overnight_runs WHERE id = ?").get(runId);
  try {
    recordRun(db, { job: "conkay-overnight", actorId: row?.owner_id || "system", status: "failed", outputId: runId, detail: { reason, tried: row?.tried, cap: row?.cap } });
  } catch { /* run row stands */ }
  return true;
}

/** Open a winner as a NEW saved build. The original is never changed.
 *  One build only, even under concurrent presses (button + Kay, two
 *  tabs): the first caller claims the version row conditionally, losers
 *  wait for the winner's build and return it. A claim whose owner died
 *  expires and can be taken over; a failed save clears its own claim.
 *  The pre-save renew's change count is checked: if a slow check outlived
 *  the claim and another caller took over, this caller saves NOTHING —
 *  it returns the takeover's build, or waits and re-claims if the
 *  takeover died. openedBuildId lives only on the version row; runView
 *  derives the winners' copies from there (no winners_json maintenance).
 *  _testHooks.beforeSave is a test seam for the slow-check expiry path;
 *  the lens actions never pass it. */
export async function openOvernightWinner(db, { userId, runId, versionId, _testHooks = null }) {
  if (!hasTables(db)) return { ok: false, error: "not_ready", message: "Overnight runs are not set up on this server yet." };
  ensureOvernightSchema(db);
  const row = runRow(db, runId, userId);
  if (!row) return { ok: false, error: "not_found", message: "That overnight run was not found in your account." };
  const readVersion = () => db.prepare("SELECT * FROM conkay_overnight_versions WHERE id = ? AND run_id = ?").get(String(versionId || ""), row.id);
  let version = readVersion();
  if (!version || !version.is_winner) return { ok: false, error: "not_a_winner", message: "Only a winning version from this run can be opened as a new design." };
  const already = (v) => {
    if (!v?.opened_build_id) return null;
    const existing = loadBuild(db, v.opened_build_id, userId);
    return existing ? { ok: true, buildId: existing.id, alreadyOpened: true, name: existing.plan?.ir?.design?.name || null } : null;
  };
  const doneAlready = already(version);
  if (doneAlready) { try { ensureWinnerLineage(db, doneAlready.buildId); } catch { /* derived on tree read */ } return doneAlready; }

  const token = `open_${crypto.randomBytes(8).toString("hex")}`;
  const claimDeadline = Date.now() + OPEN_CLAIM_MS + 30_000;
  const clearClaim = () => {
    try {
      db.prepare("UPDATE conkay_overnight_versions SET opening_claim = NULL, opening_claim_until = NULL WHERE id = ? AND opening_claim = ?")
        .run(version.id, token);
    } catch { /* claim expiry is the backstop */ }
  };
  for (;;) {
    // Claim, waiting out a live claim held by another caller.
    for (;;) {
      const ts = now();
      const claimed = db.prepare(`UPDATE conkay_overnight_versions SET opening_claim = ?, opening_claim_until = ?
        WHERE id = ? AND opened_build_id IS NULL AND (opening_claim IS NULL OR opening_claim_until IS NULL OR opening_claim_until < ?)`)
        .run(token, ts + OPEN_CLAIM_MS, version.id, ts);
      if (claimed.changes === 1) break;
      version = readVersion();
      const winner = already(version);
      if (winner) return winner;
      if (Date.now() >= claimDeadline) {
        return { ok: false, error: "opening_in_progress", message: "This winner is already being opened as a new design. Give it a moment and press again — opening twice never makes two builds." };
      }
      await new Promise((r) => { setTimeout(r, 25); });
    }
    try {
      version = readVersion();
      const winner = already(version);
      if (winner) { clearClaim(); return winner; }
      const original = loadBuild(db, row.build_id, userId);
      const baseIr = parse(row.base_ir_json, null);
      const ed = applyEdits(baseIr, parse(version.settings_json, []));
      if (!ed.ok) { clearClaim(); return { ok: false, error: "invalid_edit", errors: ed.errors, message: ed.errors.join("; ") }; }
      const ir = { ...ed.ir, design: { ...ed.ir.design, name: `${ed.ir.design?.name || "design"} — overnight winner` } };
      const plan = { ir, summary: original?.plan?.summary || "", questions: [], assumptions: original?.plan?.assumptions || [], sources: original?.plan?.sources || [] };
      const ran = await checkBuild(ir, { text: original?.brief || "", plan, settle: false });
      if (!ran.ok) { clearClaim(); return { ok: false, error: "compile", errors: ran.errors, message: `The winning version did not compile on reopening: ${(ran.errors || []).join("; ")}` }; }
      if (_testHooks?.beforeSave) await _testHooks.beforeSave();
      // Renew before saving so a slow check cannot let the claim lapse and
      // a second build slip in beside this one — and CHECK it landed. A
      // renew that touches 0 rows means the claim expired during the check
      // and another caller owns it now: save nothing, return their build
      // if it landed, otherwise loop back to wait/re-claim.
      const renewed = db.prepare("UPDATE conkay_overnight_versions SET opening_claim_until = ? WHERE id = ? AND opening_claim = ? AND opened_build_id IS NULL")
        .run(now() + OPEN_CLAIM_MS, version.id, token);
      if (!renewed.changes) {
        version = readVersion();
        const takeover = already(version);
        if (takeover) return takeover;
        if (Date.now() >= claimDeadline) {
          return { ok: false, error: "opening_in_progress", message: "This winner is already being opened as a new design. Give it a moment and press again — opening twice never makes two builds." };
        }
        continue;
      }
      // Renew -> save -> record is synchronous from here: no await, so no
      // in-process caller can interleave inside the claim window.
      const result = { ok: true, summary: plan.summary, ir, plan, report: ran.report };
      const buildId = saveBuild(db, {
        userId, brief: `${original?.brief || ir.design.name}\n(overnight winner from run ${row.id}, version ${version.idx + 1} of ${row.cap}; the starting design was not changed)`,
        answers: original?.answers || [], result,
      });
      if (!buildId) { clearClaim(); return { ok: false, error: "save_failed", message: "The new design could not be saved." }; }
      const landed = db.prepare("UPDATE conkay_overnight_versions SET opened_build_id = ?, opening_claim = NULL, opening_claim_until = NULL WHERE id = ? AND opening_claim = ? AND opened_build_id IS NULL")
        .run(buildId, version.id, token);
      if (!landed.changes) {
        // Cross-process takeover inside the synchronous window (claim had
        // expired and been re-claimed between renew and record). Return
        // the recorded winner; the unrecorded save is the named cost of
        // that window, bounded by the renewed 120 s claim.
        const winner2 = already(readVersion());
        if (winner2) return winner2;
      }
      // F2 structured lineage: the winner's parent is the starting design,
      // derived overnight from this run/version. Best-effort beside the
      // opened-state row (the source of truth for "already opened"): a
      // database without migration 556 yet derives it on first tree read
      // via ensureWinnerLineage, so a missing table never fails the open.
      try {
        recordLineage(db, {
          childBuildId: buildId, parentBuildId: row.build_id,
          parentOwnerId: userId, copiedBy: userId,
          sourceKind: "overnight_winner", runId: row.id, versionId: version.id,
        });
      } catch { /* derived on first family-tree read */ }
      return { ok: true, buildId, name: ir.design.name, headline: ran.report.headline, artifact: ran.artifact ? { ...ran.artifact, buildId, report: ran.report, summary: plan.summary } : null };
    } catch (e) {
      clearClaim();
      throw e;
    }
  }
}

// ── worker ───────────────────────────────────────────────────────────────────
// One interval per database, unref'd so it never keeps a process alive.
// Ticks are single-flight (a slow version can outlive the 1 s
// interval; overlapping ticks were audit defect 1), and each run step
// additionally holds the DB lease, so a second instance cannot step the
// same run either. A run whose heartbeat is stale (server restarted)
// simply continues from its saved cursor once its lease expires.

const workers = new WeakMap(); // db -> { timer, ticking }

export async function tickOvernightWorker(db) {
  const state = workers.get(db);
  if (state?.ticking) return { skipped: "tick_in_flight" };
  if (state) state.ticking = true;
  try {
    if (!hasTables(db) || autonomyLevel() === "off") return { skipped: "off_or_not_ready" };
    // A run is saved after every version, so waiting out a short-of-memory
    // spell loses nothing.
    if (getMemoryPressureLevel() !== "normal") return { skipped: "memory_pressure" };
    ensureOvernightSchema(db);
    const rows = db.prepare("SELECT id FROM conkay_overnight_runs WHERE status = 'running' ORDER BY heartbeat_at ASC, updated_at ASC LIMIT 1").all();
    for (const r of rows) {
      try { await stepOvernightRun(db, r.id, { budgetMs: STEP_BUDGET_MS }); }
      catch (e) { failOvernightRun(db, r.id, e); }
    }
    return { stepped: rows.length };
  } catch {
    return { skipped: "tick_error" }; // a tick never throws into the server
  } finally {
    if (state) state.ticking = false;
  }
}

export function ensureOvernightWorker(db) {
  if (!db || workers.has(db)) return;
  const state = { timer: null, ticking: false };
  workers.set(db, state);
  state.timer = setInterval(() => { void tickOvernightWorker(db); }, 1000);
  state.timer.unref?.();
  setImmediate(() => { void tickOvernightWorker(db); });
}
