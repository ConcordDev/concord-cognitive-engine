// server/lib/conkay/nextgen/research-wiring.js
//
// Production caller for the research runner (NEXT-GEN-AUDIT item 3):
// runResearch (research/runner.js) had no production caller, so a
// material/property number could reach a solver with no locator, tier,
// or evidence hash behind it. This module is that caller, plus the
// gate every researched number must pass before it may enter solver
// input:
//
//   researchSourcedValue(...)  retrieve -> propose -> literal refind
//                              -> crosscheck -> sanity (runResearch),
//                              enrich the outcome into a claim carrying
//                              locator + tier + evidence_sha, persist
//                              it to conkay_research_claims (migration
//                              541) when a db is given, and report the
//                              gate verdict alongside it.
//   requireSourcedInput(claim) the gate: status "sourced" AND a
//                              locator AND a known tier AND a 64-hex
//                              evidence_sha AND a finite value+unit,
//                              or a refusal naming every missing piece.
//                              Conflict / unverified / rejected claims
//                              never pass, however complete they look.
//
// Seams are injected (retrieve / propose / reconcile), so tests run on
// mocks with no network. The DEFAULT seams are deliberately empty:
// none of the knowledge connectors is guaranteed offline-safe --
// OpenStax fetches a book on cache miss, scholarly/web/NIST/PubChem
// need a guarded getter or search transport -- so a caller that
// injects nothing gets an honest "unverified, no candidates" outcome
// the gate refuses, never a fabricated number and never a surprise
// network call. makeConnectorRetrieve() wires the real connectors
// when the caller supplies their transports (lookup / get / search),
// isolating each connector's failure so one dead source cannot sink
// the others; every doc it returns still has to survive literal
// refind + crosscheck inside runResearch.

import { randomUUID } from "node:crypto";
import { runResearch } from "../research/runner.js";
import { literalRefind } from "../research/extract.js";
import { isTierA } from "../research/crosscheck.js";
import { SOURCES } from "../knowledge/sources.js";
import { openstaxEvidence } from "../knowledge/connectors/openstax.js";
import { crossrefEvidence, openalexEvidence } from "../knowledge/connectors/scholarly.js";
import { webEvidence } from "../knowledge/connectors/web.js";

export const RESEARCH_WIRING_VERSION = "1.0.0";

/** Tiers a claim may carry. "A" = crosscheck's tier-A sources; "B" = any other registered source. */
export const CLAIM_TIERS = Object.freeze(["A", "B"]);

/**
 * Tier for a sourceId, or null when the source is not registered --
 * an unregistered source earns no tier, so its claim cannot pass the
 * gate. Tier-A membership is crosscheck.js's list, not re-decided here.
 */
export function tierForSource(sourceId) {
  if (!sourceId || typeof sourceId !== "string") return null;
  if (isTierA(sourceId)) return "A";
  return Object.prototype.hasOwnProperty.call(SOURCES, sourceId) ? "B" : null;
}

const SHA256_HEX = /^[0-9a-f]{64}$/i;
const nonEmpty = (v) => typeof v === "string" && v.trim().length > 0;

/** Normalise a tier spelling ("a", "tier_a", "tier-A") to "A"/"B", else null. */
export function normalizeTier(tier) {
  if (!nonEmpty(tier)) return null;
  const t = tier.trim().toUpperCase().replace(/^TIER[-_ ]?/, "");
  return CLAIM_TIERS.includes(t) ? t : null;
}

/**
 * The sourced-input gate. A researched number may enter solver input
 * only as a claim with status "sourced", a locator, a known tier, a
 * 64-hex evidence_sha, and a finite value with a unit.
 * Returns { ok: true, input: { value, unit, locator, tier,
 * evidence_sha, sourceId } } or { ok: false, reason:
 * "unsourced_input", missing: [...names...], refusal } where the
 * refusal sentence names every missing piece. Accepts evidenceSha /
 * sha256 as aliases for evidence_sha on the way in; the canonical
 * name out is evidence_sha (migration 541's column).
 */
export function requireSourcedInput(claim) {
  const c = claim && typeof claim === "object" ? claim : {};
  const missing = [];
  if (typeof c.value !== "number" || !Number.isFinite(c.value)) missing.push("value");
  if (!nonEmpty(c.unit)) missing.push("unit");
  if (!nonEmpty(c.locator)) missing.push("locator");
  const tier = normalizeTier(c.tier);
  if (!tier) missing.push("tier");
  const evidenceSha = c.evidence_sha ?? c.evidenceSha ?? c.sha256 ?? null;
  if (!nonEmpty(evidenceSha) || !SHA256_HEX.test(evidenceSha.trim())) missing.push("evidence_sha");
  if (c.status !== "sourced") missing.push(`status:sourced (got ${c.status ?? "none"})`);
  if (missing.length) {
    return {
      ok: false,
      reason: "unsourced_input",
      missing,
      refusal: `refused as solver input: researched number is missing ${missing.join(", ")} -- only a sourced claim with locator, tier, and evidence_sha may enter a solver`,
    };
  }
  return {
    ok: true,
    input: {
      value: c.value,
      unit: c.unit.trim(),
      locator: c.locator.trim(),
      tier,
      evidence_sha: evidenceSha.trim().toLowerCase(),
      sourceId: c.sourceId ?? null,
    },
  };
}

/**
 * Default seams: no evidence, no proposals. Honest and offline-safe
 * (see header) -- the outcome is unverified and the gate refuses.
 * A production caller injects real seams, e.g. retrieve from
 * makeConnectorRetrieve() and propose from the cheap brain.
 */
export const defaultRetrieve = async () => [];
export const defaultPropose = async () => [];

/**
 * A retrieve seam over the existing knowledge connectors, for callers
 * who supply the transports those connectors require:
 *   lookup     OpenStax textbookLookup-compatible fn (tier A docs)
 *   get        guarded getter for Crossref/OpenAlex (DOI locators)
 *   search + fetchPage   web search/fetch pair (tier B docs)
 * Only the connectors whose transport was supplied run. Each is
 * failure-isolated: a throwing connector contributes no docs and is
 * named in the returned seam's `failures` after the call, never
 * silently dressed as an empty-but-successful retrieval of the rest.
 * Docs are deduped by locator+sha256. Nothing here decides a value:
 * runResearch's refind/crosscheck/sanity still have the last word.
 */
export function makeConnectorRetrieve({ query = null, lookup = null, get = null, search = null, fetchPage = null, webLimit = 3 } = {}) {
  const failures = [];
  const retrieve = async (ctx = {}) => {
    failures.length = 0;
    const q = ctx.query || query || [ctx.subject, ctx.property].filter(Boolean).join(" ");
    if (!nonEmpty(q)) return [];
    const jobs = [];
    if (typeof lookup === "function") {
      jobs.push(["openstax", async () => {
        const res = await openstaxEvidence(q, { lookup });
        if (!res.ok) throw new Error(res.error || "openstax lookup failed");
        return res.evidence || [];
      }]);
    }
    if (typeof get === "function") {
      jobs.push(["crossref", async () => {
        const res = await crossrefEvidence(q, get);
        return res.ok && res.evidence ? [res.evidence] : [];
      }]);
      jobs.push(["openalex", async () => {
        const res = await openalexEvidence(q, get);
        return res.ok && res.evidence ? [res.evidence] : [];
      }]);
    }
    if (typeof search === "function" && typeof fetchPage === "function") {
      jobs.push(["web", async () => {
        const res = await webEvidence(q, { search, fetchPage, limit: webLimit });
        return res.evidence || [];
      }]);
    }
    const settled = await Promise.allSettled(jobs.map(([, fn]) => fn()));
    const docs = [];
    const seen = new Set();
    settled.forEach((r, i) => {
      if (r.status === "rejected") {
        failures.push({ connector: jobs[i][0], error: r.reason instanceof Error ? r.reason.message : String(r.reason) });
        return;
      }
      for (const doc of r.value || []) {
        if (!doc || !nonEmpty(doc.excerpt) || !nonEmpty(doc.locator)) continue;
        const key = `${doc.locator}\n${doc.sha256 || ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        docs.push(doc);
      }
    });
    return docs;
  };
  retrieve.failures = failures;
  return retrieve;
}

/** Persist one claim to conkay_research_claims (migration 541). Returns the row id. */
export function persistResearchClaim(db, { userId, claim, detail = {}, now = () => new Date().toISOString(), id = randomUUID() } = {}) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("persistResearchClaim: db with prepare() is required");
  if (!nonEmpty(userId)) throw new TypeError("persistResearchClaim: userId is required (conkay_research_claims.user_id is NOT NULL)");
  if (!claim || !nonEmpty(claim.subject) || !nonEmpty(claim.property) || !nonEmpty(claim.status)) {
    throw new TypeError("persistResearchClaim: claim.subject, claim.property, and claim.status are required");
  }
  db.prepare(`INSERT INTO conkay_research_claims
      (id, user_id, subject, property, value, unit, locator, tier, evidence_sha, status, detail_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id, userId, claim.subject, claim.property,
      typeof claim.value === "number" && Number.isFinite(claim.value) ? claim.value : null,
      claim.unit ?? null, claim.locator ?? null, normalizeTier(claim.tier),
      claim.evidence_sha ?? claim.evidenceSha ?? null, claim.status,
      JSON.stringify(detail ?? {}), now(),
    );
  return id;
}

/**
 * Run research for one missing value and return a gate-checked claim.
 *
 * { db, userId, subject, property, unit, materialClass, query,
 *   retrieve, propose, reconcile, now, id }
 * retrieve/propose/reconcile default to the empty offline-safe seams.
 * When db is given the claim is persisted (userId then required --
 * failing loud beats silently dropping the record). The claim is
 * enriched from the evidence doc the outcome cites: evidence_sha is
 * that doc's sha256 (null when the doc carries none, so the gate
 * refuses rather than inventing a hash), tier is tierForSource of
 * the cited source, and unit is re-read from the excerpt by literal
 * refind so a proposal in a different unit is never relabelled.
 * Conflict claims carry no single value/locator -- the interval and
 * review ride in detail -- and unverified/rejected claims keep their
 * status, so requireSourcedInput refuses all three by name.
 *
 * Returns { claim, outcome, stepsRun, gate, persistedId }.
 */
export async function researchSourcedValue({
  db = null, userId = null, subject, property, unit = null, materialClass = null, query = null,
  retrieve = defaultRetrieve, propose = defaultPropose, reconcile = null,
  now = () => new Date().toISOString(), id = undefined,
} = {}) {
  if (!nonEmpty(subject)) throw new TypeError("researchSourcedValue: subject is required");
  if (!nonEmpty(property)) throw new TypeError("researchSourcedValue: property is required");
  if (db && !nonEmpty(userId)) throw new TypeError("researchSourcedValue: userId is required when db is given (claims persist per user)");

  let docs = [];
  const capturingRetrieve = async () => {
    docs = (await retrieve({ subject, property, unit, query })) || [];
    return docs;
  };
  const { outcome, stepsRun } = await runResearch({
    subject, property, unit, materialClass,
    retrieve: capturingRetrieve, propose, reconcile,
  });

  const docFor = (locator, sourceId) =>
    docs.find((d) => d.locator === locator && (!sourceId || d.sourceId === sourceId))
    || docs.find((d) => d.locator === locator)
    || null;

  let claim;
  if (outcome.status === "sourced") {
    const doc = docFor(outcome.locator, outcome.sourceId);
    const refound = doc ? literalRefind({ value: outcome.value, unit: null, locator: outcome.locator }, [doc]) : { ok: false };
    claim = {
      subject, property,
      value: outcome.value,
      unit: (refound.ok && refound.unit) || unit || null,
      locator: outcome.locator ?? null,
      tier: tierForSource(outcome.sourceId),
      evidence_sha: doc && nonEmpty(doc.sha256) ? doc.sha256 : null,
      status: "sourced",
      sourceId: outcome.sourceId ?? null,
      basis: outcome.basis ?? null,
    };
  } else if (outcome.status === "conflict") {
    claim = {
      subject, property, value: null, unit: unit || null,
      locator: null, tier: null, evidence_sha: null,
      status: "conflict", sourceId: null, basis: outcome.basis ?? null,
    };
  } else {
    // unverified_single_source / rejected: keep whatever candidate the
    // outcome names, under its true status, so the gate refuses it.
    const cand = outcome.candidate || null;
    const doc = cand ? docFor(cand.locator, cand.sourceId) : null;
    claim = {
      subject, property,
      value: cand && typeof cand.value === "number" ? cand.value : null,
      unit: (cand && cand.unit) || unit || null,
      locator: cand?.locator ?? null,
      tier: cand ? tierForSource(cand.sourceId) : null,
      evidence_sha: doc && nonEmpty(doc.sha256) ? doc.sha256 : null,
      status: outcome.status,
      sourceId: cand?.sourceId ?? null,
      basis: outcome.basis ?? outcome.reason ?? null,
    };
  }

  const detail = {
    basis: claim.basis,
    sourceId: claim.sourceId,
    stepsRun: stepsRun.map((s) => s.key),
    ...(outcome.interval ? { interval: outcome.interval } : {}),
    ...(outcome.review ? { review: outcome.review } : {}),
    ...(outcome.rejected ? { rejected: outcome.rejected } : {}),
    ...(outcome.candidate ? { candidate: outcome.candidate } : {}),
    ...(outcome.reconciled ? { reconciled: true } : {}),
    ...(retrieve.failures?.length ? { retrieveFailures: [...retrieve.failures] } : {}),
  };

  const persistedId = db
    ? persistResearchClaim(db, { userId, claim, detail, now, ...(id ? { id } : {}) })
    : null;

  return { claim, outcome, stepsRun, gate: requireSourcedInput(claim), persistedId };
}
