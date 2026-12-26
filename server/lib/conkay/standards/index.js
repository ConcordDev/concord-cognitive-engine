// server/lib/conkay/standards/index.js
//
// Standards / code-compliance packs v1 (NEXT-GEN-AUDIT item 9).
//
// Two catalogs already in the repo are unified, neither is retyped here:
//   A. Standards lens catalog — server/domains/standards.js: 6 entries
//      (IBC, ASCE 7, ACI 318, AISC 360, NFPA 70, Eurocode 2) with clause
//      references and coded threshold rules. That module exports only its
//      registrar, so the catalog is read back through its own read actions
//      (standards-list / standard-get / compliance-check) — the numbers
//      evaluated are exactly the lens's numbers, never a copy that can drift.
//   B. ConKay verified test standards —
//      server/lib/conkay/knowledge/standards.js: 40 designations whose
//      title/publisher page were checked on a recorded date. Designation
//      and title only; no procedure text, no edition, no jurisdiction is
//      recorded there, so none is invented here.
//
// A pack pins an edition and a jurisdiction and lists clauses. A clause is
// exactly one of:
//   - "threshold":   a coded rule that already exists in the standards
//                    lens (delegated to its compliance-check action);
//   - "solver-step": a coded check that already exists in compose/chain.js,
//                    judged on the demand/capacity margins of a real chain
//                    step result. Only mapped onto a code section where the
//                    chain check's own reference cites that code (today:
//                    joint.bolt-shear -> AISC 360 J3, whose reference is
//                    "AISC 360 Table J3.2 pattern"). Buckling / bending /
//                    pressure are screening checks with textbook references,
//                    NOT code formulas, so they live in a clearly labelled
//                    solver-screening pack that claims no edition or
//                    jurisdiction rather than being dressed as clauses of a
//                    code they do not implement;
//   - "domain-rule": a coded rule that already exists in another lens
//                    domain (today: electrical NEC calculators in
//                    server/domains/electrical.js, whose own comments
//                    cite NEC 310.16 / 314.16 / Chapter 9). Delegated
//                    through that domain's action, never retyped;
//                    stated fields are pre-validated here because the
//                    domain calculators default missing fields, and a
//                    defaulted input must never PASS a clause;
//   - "citation-only": the standard/section is cited and nothing is
//                    evaluated. It is labelled CITATION_ONLY in every
//                    result and can never produce PASS, whatever values
//                    are supplied.
//
// Evaluation is per clause: PASS / FAIL / CITATION_ONLY / NOT_CHECKED.
// Missing input is NOT_CHECKED, never a silent pass and never a fail
// invented from absence. The receipt pins pack id, edition, jurisdiction
// and clause ids and carries a sha256 digest (canonical sorted JSON, the
// receipts/attest.js scheme) over the full clause results, so a compliance
// file can be re-verified against the digest later.
//
// No clause text or threshold number originates in this file: titles,
// sections, editions, jurisdictions and thresholds all come from the two
// source catalogs or from compose/chain.js references at runtime.

import registerStandardsActions from "../../../domains/standards.js";
import registerElectricalActions from "../../../domains/electrical.js";
import { STANDARDS as KNOWLEDGE_STANDARDS } from "../knowledge/standards.js";
import { CHECKS, runChain } from "../compose/chain.js";
import { canonicalJson, sha256Hex, CANON } from "../../receipts/attest.js";

export const LENS_SOURCE = Object.freeze({
  source: "standards-lens",
  path: "server/domains/standards.js",
});
export const KNOWLEDGE_SOURCE = Object.freeze({
  source: "conkay-knowledge",
  path: "server/lib/conkay/knowledge/standards.js",
});

/** Dedupe key: designation with case/punctuation/spacing removed. */
export function normalizeStandardKey(id) {
  return String(id ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// ── Source A: standards lens, read through its own actions ──────────────
let _lensHandlers = null;
function lensHandlers() {
  if (!_lensHandlers) {
    _lensHandlers = new Map();
    registerStandardsActions((domain, name, fn) => _lensHandlers.set(`${domain}:${name}`, fn));
  }
  return _lensHandlers;
}
function lensCall(name, params) {
  const fn = lensHandlers().get(`standards:${name}`);
  if (!fn) throw new Error(`standards lens action "${name}" not registered`);
  const out = fn({}, {}, params);
  if (!out?.ok) throw new Error(`standards lens ${name} failed: ${out?.error || "unknown"}`);
  return out.result;
}

// ── Domain-rule clauses: coded rules in other lens domains ──────────
let _electricalHandlers = null;
function electricalCall(name, params) {
  if (!_electricalHandlers) {
    _electricalHandlers = new Map();
    registerElectricalActions((domain, n, fn) => _electricalHandlers.set(`${domain}:${n}`, fn));
  }
  const fn = _electricalHandlers.get(`electrical:${name}`);
  if (!fn) throw new Error(`electrical action "${name}" not registered`);
  const out = fn({}, {}, params);
  if (!out?.ok) throw new Error(`electrical ${name} failed: ${out?.error || "unknown"}`);
  return out.result;
}

const AWG_LADDER = ["14", "12", "10", "8", "6", "4", "3", "2", "1", "1/0", "2/0", "3/0", "4/0"];
const BOX_AWG = ["18", "16", "14", "12", "10", "8", "6"];
const CONDUIT_SIZES = ["1/2", "3/4", "1", "1-1/4", "1-1/2", "2", "2-1/2", "3", "3-1/2", "4"];
const finitePos = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const nonNegInt = (v) => Number.isInteger(v) && v >= 0;

/**
 * Coded clauses delegated to server/domains/electrical.js. Each entry
 * cites its source action + the basis string that action itself
 * reports; no threshold number originates here. validate() refuses
 * unstated/defaultable fields so the domain's defaults can never
 * manufacture a PASS.
 */
export const DOMAIN_RULES = Object.freeze({
  "nfpa70.310.16.ampacity": {
    standardId: "NFPA70", section: "310.16",
    title: "Conductor ampacity at 75 °C copper (125% continuous)",
    source: { path: "server/domains/electrical.js", action: "electrical.wireSize", basis: "NEC Table 310.16 ampacity table in electrical.js (AMPACITY_75C), small conductors held to NEC 240.4(D)" },
    validate: (v) => {
      if (!finitePos(v?.loadAmps)) return "values.loadAmps (finite, > 0) is required";
      if (typeof v.continuous !== "boolean") return "values.continuous (boolean) must be stated — the 125% factor is never assumed";
      if (!AWG_LADDER.includes(String(v.conductorAwg))) return `values.conductorAwg must be one of ${AWG_LADDER.join(", ")}`;
      return null;
    },
    evaluate: (v) => {
      const r = electricalCall("wireSize", { loadAmps: v.loadAmps, continuous: v.continuous });
      // Past the table there is no wire to compare against, so nothing can pass.
      if (r.overRange) return { status: "FAIL", evidence: { designAmps: r.designAmps, conductorAwg: String(v.conductorAwg), note: r.message } };
      const required = String(r.ampacityRequiredWire).replace(" AWG", "");
      const pass = AWG_LADDER.indexOf(String(v.conductorAwg)) >= AWG_LADDER.indexOf(required);
      return { status: pass ? "PASS" : "FAIL",
        evidence: { designAmps: r.designAmps, ampacityRequiredWire: r.ampacityRequiredWire,
          ampacityOfRequiredWire: r.ampacityOfRequiredWire, conductorAwg: String(v.conductorAwg), basis: r.basis } };
    },
  },
  "nfpa70.314.16.box-fill": {
    standardId: "NFPA70", section: "314.16",
    title: "Box fill volume adequate",
    source: { path: "server/domains/electrical.js", action: "electrical.boxFill", basis: "NEC Table 314.16(B) volume allowances in electrical.js (BOX_FILL_VOL)" },
    validate: (v) => {
      if (!BOX_AWG.includes(String(v?.largestAwg))) return `values.largestAwg must be one of ${BOX_AWG.join(", ")}`;
      if (!nonNegInt(v.currentCarrying)) return "values.currentCarrying (integer >= 0) is required";
      if (!finitePos(v.boxVolumeCubicInches)) return "values.boxVolumeCubicInches (finite, > 0) is required";
      for (const f of ["groundConductors", "devices", "supportFittings"]) {
        if (v[f] != null && !nonNegInt(v[f])) return `values.${f} must be an integer >= 0`;
      }
      if (v.internalClamps != null && typeof v.internalClamps !== "boolean") return "values.internalClamps must be boolean";
      return null;
    },
    evaluate: (v) => {
      const r = electricalCall("boxFill", v);
      if (r.pass == null) return { status: "NOT_CHECKED", reason: r.verdict };
      return { status: r.pass ? "PASS" : "FAIL",
        evidence: { requiredBoxVolume: r.requiredBoxVolume, providedBoxVolume: r.providedBoxVolume,
          volumePerConductor: r.volumePerConductor, verdict: r.verdict } };
    },
  },
  "nfpa70.chapter9.conduit-fill": {
    standardId: "NFPA70", section: "Chapter 9",
    title: "Conduit fill within NEC limit",
    source: { path: "server/domains/electrical.js", action: "electrical.conduitFill", basis: "NEC Ch.9 Tables 1, 4, 5 areas/limits in electrical.js (THHN_AREA, CONDUIT_100PCT)" },
    validate: (v) => {
      if (!Array.isArray(v?.conductors) || !v.conductors.length) return "values.conductors [{awg, count}] is required";
      for (const c of v.conductors) {
        if (!AWG_LADDER.includes(String(c?.awg))) return `conductor awg must be one of ${AWG_LADDER.join(", ")} (no default gauge)`;
        if (!Number.isInteger(c.count) || c.count < 1) return "conductor count must be an integer >= 1";
      }
      if (!CONDUIT_SIZES.includes(String(v.conduitSize))) return `values.conduitSize must be one of ${CONDUIT_SIZES.join(", ")}`;
      return null;
    },
    evaluate: (v) => {
      const r = electricalCall("conduitFill", { conductors: v.conductors, conduitSize: String(v.conduitSize) });
      if (!r.requested) return { status: "NOT_CHECKED", reason: "conduitFill returned no requested-size result" };
      return { status: r.requested.pass ? "PASS" : "FAIL",
        evidence: { actualFillPercent: r.requested.actualFillPercent,
          allowedFillPercent: r.requested.allowedFillPercent, fillRule: r.fillRule,
          totalConductorArea: r.totalConductorArea } };
    },
  },
});

/** Lens catalog entries (with coded-rule metadata), counted at source. */
export function lensCatalog() {
  const { standards } = lensCall("standards-list", {});
  return standards.map((s) => {
    const { standard } = lensCall("standard-get", { id: s.id });
    return {
      key: normalizeStandardKey(s.id),
      id: s.id,
      code: s.code,
      org: s.org,
      title: s.title,
      discipline: s.discipline,
      editionYear: s.editionYear,
      jurisdictions: [...s.jurisdictions],
      clauses: s.clauses.map((c) => ({ ...c })),
      rules: (standard.rules || []).map((r) => ({ ...r })),
      provenance: [{ ...LENS_SOURCE, id: s.id }],
    };
  });
}

/** ConKay verified test standards, counted at source. Edition and
 *  jurisdiction are not recorded in that source and stay null here. */
export function knowledgeCatalog() {
  return Object.entries(KNOWLEDGE_STANDARDS).map(([designation, s]) => ({
    key: normalizeStandardKey(designation),
    id: designation,
    code: designation,
    org: null,
    title: s.title,
    discipline: null,
    editionYear: null,
    jurisdictions: null,
    clauses: [],
    rules: [],
    url: s.url,
    verified: s.verified,
    ...(s.note ? { note: s.note } : {}),
    provenance: [{ ...KNOWLEDGE_SOURCE, id: designation, url: s.url, verified: s.verified }],
  }));
}

/**
 * Unified catalog merging both sources with dedupe by normalized
 * designation. A duplicate merges provenance (and fills fields the first
 * source lacked); conflicting titles are recorded, not silently resolved.
 * Sources are injectable so the dedupe itself is testable; defaults are
 * the real catalogs.
 */
export function unifiedCatalog({ lens = lensCatalog(), knowledge = knowledgeCatalog() } = {}) {
  const byKey = new Map();
  let duplicatesMerged = 0;
  for (const entry of [...lens, ...knowledge]) {
    const existing = byKey.get(entry.key);
    if (!existing) {
      byKey.set(entry.key, { ...entry, provenance: [...entry.provenance] });
      continue;
    }
    duplicatesMerged += 1;
    existing.provenance.push(...entry.provenance);
    for (const field of ["org", "discipline", "editionYear", "jurisdictions", "url", "verified"]) {
      if (existing[field] == null && entry[field] != null) existing[field] = entry[field];
    }
    if (!existing.clauses?.length && entry.clauses?.length) existing.clauses = entry.clauses;
    if (!existing.rules?.length && entry.rules?.length) existing.rules = entry.rules;
    if (existing.title !== entry.title) {
      (existing.conflicts ??= []).push({ field: "title", kept: existing.title, other: entry.title, from: entry.provenance });
    }
  }
  const entries = [...byKey.values()];
  return {
    entries,
    counts: {
      standardsLens: lens.length,
      conkayKnowledge: knowledge.length,
      merged: entries.length,
      duplicatesMerged,
    },
    sources: [{ ...LENS_SOURCE }, { ...KNOWLEDGE_SOURCE }],
  };
}

let _catalog = null;
function catalog() {
  _catalog ??= unifiedCatalog();
  return _catalog;
}
export function findStandard(id) {
  const key = normalizeStandardKey(id);
  return catalog().entries.find((e) => e.key === key) || null;
}

// ── Pack definition ──────────────────────────────────────────────────────
const CLAUSE_KINDS = new Set(["threshold", "solver-step", "domain-rule", "citation-only"]);

function validateClause(clause, packId) {
  if (!clause?.id) throw new Error(`pack ${packId}: a clause has no id`);
  if (!CLAUSE_KINDS.has(clause.kind)) {
    throw new Error(`pack ${packId} clause ${clause.id}: kind must be one of ${[...CLAUSE_KINDS].join(", ")}`);
  }
  const std = clause.standardId ? findStandard(clause.standardId) : null;
  if (clause.standardId && !std) {
    throw new Error(`pack ${packId} clause ${clause.id}: standard "${clause.standardId}" is in neither source catalog — refusing to cite what the repo does not hold`);
  }
  if (std && clause.section && std.clauses.length && !std.clauses.some((c) => c.section === clause.section)) {
    throw new Error(`pack ${packId} clause ${clause.id}: section "${clause.section}" is not a clause reference recorded for ${std.code} in ${LENS_SOURCE.path}`);
  }
  if (clause.kind === "threshold") {
    if (!std) throw new Error(`pack ${packId} clause ${clause.id}: threshold clause needs standardId`);
    const rule = std.rules.find((r) => r.check === clause.rule);
    if (!rule) {
      throw new Error(`pack ${packId} clause ${clause.id}: no coded rule "${clause.rule}" for ${std.code} in ${LENS_SOURCE.path} (coded: ${std.rules.map((r) => r.check).join(", ") || "none"}) — make it citation-only instead of inventing a threshold`);
    }
    if (clause.section && clause.section !== rule.section) {
      throw new Error(`pack ${packId} clause ${clause.id}: rule ${rule.check} belongs to section ${rule.section}, not ${clause.section}`);
    }
    return { ...clause, section: rule.section, title: clause.title || rule.title, field: rule.field };
  }
  if (clause.kind === "solver-step") {
    const check = CHECKS[clause.check];
    if (!check) {
      throw new Error(`pack ${packId} clause ${clause.id}: unknown compose check "${clause.check}" (chainable: ${Object.keys(CHECKS).join(", ")})`);
    }
    if (clause.standardId && !clause.mappingNote) {
      throw new Error(`pack ${packId} clause ${clause.id}: mapping solver check ${clause.check} onto ${std.code} ${clause.section || ""} needs a mappingNote stating the relation — a screening formula is not silently a code clause`);
    }
    return { ...clause, title: clause.title || check.title, reference: check.reference, solver: check.solver };
  }
  if (clause.kind === "domain-rule") {
    const rule = DOMAIN_RULES[clause.rule];
    if (!rule) {
      throw new Error(`pack ${packId} clause ${clause.id}: no coded domain rule "${clause.rule}" (coded: ${Object.keys(DOMAIN_RULES).join(", ")}) — make it citation-only instead of inventing a rule`);
    }
    if (clause.standardId && clause.standardId !== rule.standardId) {
      throw new Error(`pack ${packId} clause ${clause.id}: domain rule ${clause.rule} belongs to ${rule.standardId}, not ${clause.standardId}`);
    }
    if (clause.section && clause.section !== rule.section) {
      throw new Error(`pack ${packId} clause ${clause.id}: domain rule ${clause.rule} belongs to section ${rule.section}, not ${clause.section}`);
    }
    return { ...clause, standardId: rule.standardId, section: rule.section,
      title: clause.title || rule.title, source: rule.source };
  }
  // citation-only
  if (!std) throw new Error(`pack ${packId} clause ${clause.id}: citation-only clause needs standardId`);
  const sectionTitle = clause.section ? std.clauses.find((c) => c.section === clause.section)?.title : null;
  return { ...clause, title: clause.title || sectionTitle || std.title };
}

/**
 * Define (validate + freeze) a pack. Edition and jurisdiction are pinned
 * and required; they must match the edition/jurisdictions recorded in the
 * source catalog for the pack's standard AND every standard its clauses
 * cite, so a pack cannot claim an edition the repo does not hold.
 */
export function definePack(def) {
  if (!def?.id) throw new Error("pack needs an id");
  if (def.edition == null || String(def.edition).trim() === "") throw new Error(`pack ${def.id}: edition must be pinned`);
  if (!def.jurisdiction || String(def.jurisdiction).trim() === "") throw new Error(`pack ${def.id}: jurisdiction must be pinned`);
  if (!Array.isArray(def.clauses) || !def.clauses.length) throw new Error(`pack ${def.id}: clauses required`);
  const std = def.standardId ? findStandard(def.standardId) : null;
  if (def.standardId && !std) throw new Error(`pack ${def.id}: standard "${def.standardId}" is in neither source catalog`);
  if (std?.editionYear != null && String(def.edition) !== String(std.editionYear)) {
    throw new Error(`pack ${def.id}: edition ${def.edition} does not match the ${std.code} edition recorded in ${LENS_SOURCE.path} (${std.editionYear}) — refusing to pin an edition the repo does not hold`);
  }
  if (std?.jurisdictions && !std.jurisdictions.includes(def.jurisdiction)) {
    throw new Error(`pack ${def.id}: jurisdiction ${def.jurisdiction} is not recorded for ${std.code} (${std.jurisdictions.join(", ")})`);
  }
  const clauses = def.clauses.map((c) => validateClause(c, def.id));
  // Edition/jurisdiction pinning covers the standards the CLAUSES cite,
  // not only a pack-level standardId: omitting standardId must not let a
  // pack claim "2099 / Mars" over AISC 360 clauses in its receipt.
  for (const clause of clauses) {
    const cited = clause.standardId ? findStandard(clause.standardId) : null;
    if (cited?.editionYear != null && String(def.edition) !== String(cited.editionYear)) {
      throw new Error(`pack ${def.id}: edition ${def.edition} does not match the ${cited.code} edition recorded in ${LENS_SOURCE.path} (${cited.editionYear}) cited by clause ${clause.id} — refusing to pin an edition the repo does not hold`);
    }
    if (cited?.jurisdictions && !cited.jurisdictions.includes(def.jurisdiction)) {
      throw new Error(`pack ${def.id}: jurisdiction ${def.jurisdiction} is not recorded for ${cited.code} (${cited.jurisdictions.join(", ")}) cited by clause ${clause.id}`);
    }
  }
  const ids = clauses.map((c) => c.id);
  if (new Set(ids).size !== ids.length) throw new Error(`pack ${def.id}: duplicate clause ids`);
  return Object.freeze({
    id: def.id,
    title: def.title || def.id,
    kind: def.kind || "standards",
    standardId: def.standardId || null,
    edition: String(def.edition),
    jurisdiction: String(def.jurisdiction),
    clauses: Object.freeze(clauses.map((c) => Object.freeze(c))),
  });
}

// ── Built-in packs, generated from the source catalogs ──────────────────
// Per lens standard: every coded rule becomes a threshold clause; every
// recorded clause section without a coded rule becomes citation-only.
// AISC 360 J3 additionally gets the one solver-step mapping whose own
// reference cites the code (joint.bolt-shear, AISC 360 Table J3.2 pattern).
function lensPacks() {
  return lensCatalog().map((std) => {
    const jurisdiction = std.jurisdictions[0];
    const clauses = [];
    for (const rule of std.rules) {
      clauses.push({ id: `${std.id}:${rule.section}:${rule.check}`, kind: "threshold", standardId: std.id, rule: rule.check });
    }
    if (std.id === "AISC360") {
      clauses.push({
        id: "AISC360:J3:joint.bolt-shear", kind: "solver-step", standardId: "AISC360", section: "J3",
        check: "joint.bolt-shear",
        mappingNote: "Screening only: compose/chain.js joint.bolt-shear cites 'AISC 360 Table J3.2 pattern, threads excluded' for φRn; bearing, tearout and block shear are not evaluated by this clause.",
      });
    }
    for (const [ruleId, rule] of Object.entries(DOMAIN_RULES)) {
      if (rule.standardId === std.id) {
        clauses.push({ id: `${std.id}:${rule.section}:${ruleId}`, kind: "domain-rule", standardId: std.id, rule: ruleId });
      }
    }
    const codedSections = new Set([
      ...std.rules.map((r) => r.section),
      ...Object.values(DOMAIN_RULES).filter((r) => r.standardId === std.id).map((r) => r.section),
    ]);
    for (const c of std.clauses) {
      if (!codedSections.has(c.section)) {
        clauses.push({ id: `${std.id}:${c.section}:citation`, kind: "citation-only", standardId: std.id, section: c.section });
      }
    }
    return definePack({
      id: `${std.id.toLowerCase()}-${std.editionYear}-${jurisdiction.toLowerCase()}`,
      title: `${std.code} ${std.editionYear} (${jurisdiction}) — ${std.title}`,
      standardId: std.id, edition: std.editionYear, jurisdiction, clauses,
    });
  });
}

function knowledgePack() {
  const entries = knowledgeCatalog();
  const verified = entries.map((e) => e.verified).sort();
  return definePack({
    id: "conkay-verified-test-standards",
    title: "ConKay verified test standards (citation only)",
    edition: `not recorded in source; designation/title verified ${verified[0]} to ${verified[verified.length - 1]}`,
    jurisdiction: "not recorded in source",
    clauses: entries.map((e) => ({ id: `${e.id}:citation`, kind: "citation-only", standardId: e.id })),
  });
}

// Buckling / bending / pressure solver checks have textbook references in
// compose/chain.js, not code-clause formulas. They are offered as a
// screening pack that claims no edition and no jurisdiction.
function screeningPack() {
  const checks = ["structural.buckling", "structural.plate-bending", "vessel.pressure", "joint.bolt-shear"];
  return definePack({
    id: "conkay-solver-screening",
    title: "ConKay solver screening (not a code compliance pack)",
    kind: "solver-screening",
    edition: "no code edition claimed; references are those recorded in server/lib/conkay/compose/chain.js",
    jurisdiction: "none claimed",
    clauses: checks.map((check) => ({ id: `screening:${check}`, kind: "solver-step", check })),
  });
}

let _packs = null;
export function listPacks() {
  _packs ??= [...lensPacks(), knowledgePack(), screeningPack()];
  return _packs;
}
/** Coded-clause census at source: threshold + domain-rule + solver-step vs citation-only. */
export function codedClauseCounts() {
  const counts = { threshold: 0, "domain-rule": 0, "solver-step": 0, "citation-only": 0, packs: 0 };
  for (const pack of listPacks()) {
    counts.packs += 1;
    for (const c of pack.clauses) counts[c.kind] += 1;
  }
  counts.coded = counts.threshold + counts["domain-rule"] + counts["solver-step"];
  return counts;
}

export function getPack(id) {
  return listPacks().find((p) => p.id === id) || null;
}

// ── Evaluation ───────────────────────────────────────────────────────────
function evaluateThreshold(clause, values) {
  const std = findStandard(clause.standardId);
  const base = { id: clause.id, kind: clause.kind, standardId: clause.standardId, section: clause.section, title: clause.title, field: clause.field };
  if (values?.[clause.field] == null) {
    return { ...base, status: "NOT_CHECKED", reason: `values.${clause.field} not provided — clause not checked, not passed` };
  }
  if (typeof values[clause.field] === "number" && !Number.isFinite(values[clause.field])) {
    return { ...base, status: "NOT_CHECKED", reason: `values.${clause.field} is not finite — clause not checked, not passed or failed on a NaN` };
  }
  const { results } = lensCall("compliance-check", { standardId: std.id, values });
  const r = results.find((x) => x.check === clause.rule);
  if (!r) return { ...base, status: "NOT_CHECKED", reason: `coded rule ${clause.rule} returned no result` };
  return {
    ...base, status: r.passed ? "PASS" : "FAIL",
    evidence: { expected: r.expected, actual: r.actual, source: { ...LENS_SOURCE, rule: clause.rule } },
  };
}

function evaluateSolverStep(clause, chainResult, chainError, stepMap) {
  const base = {
    id: clause.id, kind: clause.kind, check: clause.check, title: clause.title,
    reference: clause.reference, solver: clause.solver,
    ...(clause.standardId ? { standardId: clause.standardId, section: clause.section, mappingNote: clause.mappingNote } : {}),
  };
  if (chainError) return { ...base, status: "NOT_CHECKED", reason: chainError };
  const steps = chainResult?.steps || [];
  const wantedId = stepMap?.[clause.id] || clause.stepId || null;
  let step = wantedId ? steps.find((s) => s.id === wantedId) : null;
  if (wantedId && !step) return { ...base, status: "NOT_CHECKED", reason: `chain has no step "${wantedId}"` };
  if (step && step.check !== clause.check) {
    return { ...base, status: "NOT_CHECKED", reason: `step ${step.id} ran ${step.check}, not ${clause.check} — not evidence for this clause` };
  }
  if (!step) {
    const matches = steps.filter((s) => s.check === clause.check);
    if (!matches.length) return { ...base, status: "NOT_CHECKED", reason: `no chain step ran ${clause.check} — clause not checked, not passed` };
    if (matches.length > 1) {
      return { ...base, status: "NOT_CHECKED", reason: `${matches.length} chain steps ran ${clause.check} (${matches.map((s) => s.id).join(", ")}); name one via stepMap["${clause.id}"] — refusing to pick` };
    }
    [step] = matches;
  }
  if (step.status === "FAIL") {
    return { ...base, status: "FAIL", stepId: step.id, reason: `step ${step.id} verdict FAIL${step.reason ? `: ${step.reason}` : ""}`,
      evidence: { margins: step.margins || [], source: { path: "server/lib/conkay/compose/chain.js", check: clause.check, reference: clause.reference } } };
  }
  if (step.status !== "PASS" && step.status !== "WARN") {
    // ERROR / NOT_COMPUTED / anything else is not clause evidence, even
    // with plausible-looking margins attached.
    return { ...base, status: "NOT_CHECKED", stepId: step.id, reason: `step ${step.id} status ${step.status || "missing"}${step.reason ? `: ${step.reason}` : ""} — clause not checked, not passed` };
  }
  if (!step.margins?.length) {
    return { ...base, status: "NOT_CHECKED", stepId: step.id, reason: `step ${step.id} (${clause.check}) produced no demand/capacity margin — a bare step status is not clause evidence` };
  }
  // Margins must be finite, physical, and internally consistent: a NaN
  // utilization is not "<= 1", and utilization must be demand/capacity.
  for (const m of step.margins) {
    if (!Number.isFinite(m.demand) || !Number.isFinite(m.capacity) || !Number.isFinite(m.utilization)
        || m.capacity <= 0 || m.demand < 0
        || Math.abs(m.utilization - m.demand / m.capacity) > 1e-6 + 1e-6 * Math.abs(m.utilization)) {
      return { ...base, status: "NOT_CHECKED", stepId: step.id, reason: `step ${step.id} margin is non-finite, non-physical, or inconsistent (demand ${m.demand}, capacity ${m.capacity}, utilization ${m.utilization}) — clause not checked, not passed` };
    }
  }
  const failed = step.margins.some((m) => m.utilization > 1);
  return {
    ...base, status: failed ? "FAIL" : "PASS", stepId: step.id,
    evidence: {
      margins: step.margins,
      outputs: Object.fromEntries(Object.entries(step.outputs || {}).map(([k, v]) => [k, v.display ?? v.si])),
      notes: step.notes || [],
      source: { path: "server/lib/conkay/compose/chain.js", check: clause.check, reference: clause.reference },
    },
  };
}

function evaluateDomainRule(clause, values) {
  const rule = DOMAIN_RULES[clause.rule];
  const base = { id: clause.id, kind: clause.kind, standardId: clause.standardId,
    section: clause.section, title: clause.title, rule: clause.rule };
  const problem = rule.validate(values || {});
  if (problem) {
    return { ...base, status: "NOT_CHECKED", reason: `${problem} — clause not checked, not passed` };
  }
  try {
    const r = rule.evaluate(values);
    return { ...base, status: r.status, ...(r.reason ? { reason: r.reason } : {}),
      evidence: { ...(r.evidence || {}), source: { ...rule.source } } };
  } catch (e) {
    return { ...base, status: "NOT_CHECKED", reason: `domain rule ${clause.rule} failed: ${e.message} — clause not checked, not passed` };
  }
}

function evaluateCitationOnly(clause) {
  const std = findStandard(clause.standardId);
  return {
    id: clause.id, kind: clause.kind, standardId: clause.standardId,
    ...(clause.section ? { section: clause.section } : {}),
    title: clause.title, status: "CITATION_ONLY",
    reason: "citation only — no coded check exists in the repo for this clause; it is never evaluated and never passes",
    evidence: {
      citation: {
        code: std.code, title: std.title,
        ...(std.editionYear != null ? { editionYear: std.editionYear } : {}),
        ...(std.url ? { url: std.url, verified: std.verified } : {}),
        ...(clause.section ? { section: clause.section } : {}),
      },
      provenance: std.provenance,
    },
  };
}

/**
 * Evaluate a pack (id or definePack result) against stated `values`
 * (threshold clauses) and/or a chain — either a runChain `chainResult`
 * or `chainSteps` to run here. `stepMap` maps clause id -> chain step id
 * when several steps run the same check.
 *
 * Verdict: FAIL if any clause fails; INCOMPLETE if any coded clause was
 * not checked; CITATION_ONLY if nothing coded was evaluated;
 * PASS_WITH_CITATION_ONLY if every coded clause passed but citation-only
 * clauses remain unevaluated; PASS only when every clause is coded and
 * passed.
 */
export function evaluatePack(packOrId, { values = {}, chainResult = null, chainSteps = null, stepMap = {} } = {}) {
  const pack = typeof packOrId === "string" ? getPack(packOrId) : packOrId;
  if (!pack) throw new Error(`unknown standards pack "${packOrId}" (packs: ${listPacks().map((p) => p.id).join(", ")})`);

  let chain = chainResult, chainError = null;
  if (!chain && chainSteps) {
    chain = runChain(chainSteps);
    if (!chain.ok) {
      chainError = `chain did not run (${chain.error || (chain.errors || []).join("; ") || "invalid"}) — solver-step clauses not checked`;
      chain = null;
    }
  }

  const clauses = pack.clauses.map((clause) =>
    clause.kind === "threshold" ? evaluateThreshold(clause, values)
    : clause.kind === "domain-rule" ? evaluateDomainRule(clause, values)
    : clause.kind === "solver-step" ? evaluateSolverStep(clause, chain, chainError, stepMap)
    : evaluateCitationOnly(clause));

  const counts = { PASS: 0, FAIL: 0, CITATION_ONLY: 0, NOT_CHECKED: 0 };
  for (const c of clauses) counts[c.status] += 1;
  const coded = clauses.filter((c) => c.kind !== "citation-only").length;
  const verdict =
    counts.FAIL > 0 ? "FAIL"
    : counts.NOT_CHECKED > 0 ? "INCOMPLETE"
    : coded === 0 ? "CITATION_ONLY"
    : counts.CITATION_ONLY > 0 ? "PASS_WITH_CITATION_ONLY"
    : "PASS";

  const receiptBody = {
    type: "conkay.standards-pack-evaluation",
    version: 1,
    packId: pack.id,
    packTitle: pack.title,
    packKind: pack.kind,
    standardId: pack.standardId,
    edition: pack.edition,
    jurisdiction: pack.jurisdiction,
    clauseIds: clauses.map((c) => c.id),
    clauses,
    counts,
    verdict,
  };
  const receipt = {
    ...receiptBody,
    digestAlg: "sha256",
    canonical: CANON,
    digest: sha256Hex(canonicalJson(receiptBody)),
  };
  return { ok: true, pack: { id: pack.id, title: pack.title, kind: pack.kind, edition: pack.edition, jurisdiction: pack.jurisdiction }, verdict, counts, clauses, receipt };
}

/** Recompute a receipt digest; false on any tampering with the body. */
export function verifyReceipt(receipt) {
  if (!receipt?.digest) return false;
  const { digest, digestAlg, canonical, ...body } = receipt;
  return digestAlg === "sha256" && canonical === CANON && sha256Hex(canonicalJson(body)) === digest;
}
