// server/lib/conkay/education/labs.js
//
// ConKay Phase 2, NEXT-GEN-AUDIT item 12 — Education labs.
//
// Assignment = brief + LOCKED inputs (content-hashed; any edit to the
// locked set, the brief, the required checks or the criteria breaks the
// assignment hash and is refused) + required checks. A student works on
// a branch bound to the assignment (the branch itself is forked by the
// caller through nextgen/store.js forkDesign, migration 541 — this
// module records the binding shape, it does not fork). A submission
// carries the calc receipt (server/lib/receipts/, signature.digest)
// plus the check results read off that receipt. Autograde is a pure,
// transparent function of (assignment, submission): every point is a
// named component with its arithmetic shown. A passing grade can mint
// a certificate carrying the receipt digest; the certificate carries
// its own content digest so any later edit is detected.
//
// HONESTY LABELS / SEAMS (not faked):
// - Persistence: the durable STATE store (lib/conkay/durable/
//   state-store.js, conkayLens.labs) persists assignments/branches/
//   submissions/certificates through the snapshot, hash-validated on
//   hydrate. createMemoryStore() below remains the labelled
//   non-durable adapter for tests/dev. LMS enrolment join
//   (server/domains/education.js) is still not written — cohort
//   membership comes from submissions, not enrolment records.
// - Certificate digest is an UNSIGNED SHA-256 content digest: it
//   detects edits, it does not prove issuer identity. Signing seam:
//   receipts/attest.js Ed25519 over the same canonical body.
// - Autograde trusts the check results AS READ OFF the receipt by the
//   caller; it verifies the receipt digest is present and bound into
//   the certificate, but re-running solvers / verifying the receipt
//   signature (attest verify) is the caller's seam before grading.
// - Socratic defence (audit item 12) is NOT implemented here.

import crypto from "node:crypto";
import { canonicalStringify, sha256Hex } from "../nextgen/store.js";

export const LAB_SCHEMA = "conkay-education-lab/1";
export const CERTIFICATE_SCHEMA = "conkay-lab-certificate/1";

const invalid = (errors) => ({
  ok: false, error: "invalid",
  message: Array.isArray(errors) ? errors.join("; ") : String(errors),
  errors: Array.isArray(errors) ? errors : [String(errors)],
});
const refuse = (error, message) => ({ ok: false, error, message });
const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const cleanId = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const round4 = (v) => Math.round(v * 10000) / 10000;
const clone = (v) => JSON.parse(JSON.stringify(v ?? null));

export const lockedInputsHash = (lockedInputs) => sha256Hex(canonicalStringify(lockedInputs ?? {}));

/** Hash over everything the instructor fixed: brief, locked inputs, checks, criteria, weights. */
function assignmentHashOf(a) {
  return sha256Hex(canonicalStringify({
    schema: LAB_SCHEMA, id: a.id, title: a.title, brief: a.brief,
    instructorId: a.instructorId, lockedInputs: a.lockedInputs,
    requiredChecks: a.requiredChecks, criteria: a.criteria, weights: a.weights,
  }));
}

const DEFAULT_WEIGHTS = { lockedInputs: 20, requiredChecks: 40, margin: 20, mass: 20 };

/**
 * Create an assignment. requiredChecks: [{ id, label? }] — id is the
 * check identity a submission must report (solver/check name).
 * criteria: { minMargin?, maxMassKg?, passScore? } — margin is
 * capacity/demand - 1 (0.25 = 25% headroom). weights override the
 * default component points; components with no criterion are dropped
 * and the rest renormalized to 100 at grade time.
 */
export function createAssignment({ id, title, brief, instructorId, lockedInputs, requiredChecks, criteria = {}, weights } = {}) {
  const errors = [];
  const aid = cleanId(id) || `lab_${crypto.randomUUID()}`;
  if (!cleanId(title)) errors.push("title is required");
  if (!cleanId(brief)) errors.push("brief is required");
  if (!cleanId(instructorId)) errors.push("instructorId is required");
  if (!isObj(lockedInputs) || !Object.keys(lockedInputs).length) errors.push("lockedInputs must be a non-empty object");
  const checks = [];
  if (!Array.isArray(requiredChecks) || !requiredChecks.length) errors.push("requiredChecks must be a non-empty array");
  else {for (const c of requiredChecks) {
    const cid = cleanId(isObj(c) ? c.id : c);
    if (!cid) { errors.push("every required check needs an id"); continue; }
    if (checks.some((x) => x.id === cid)) { errors.push(`duplicate required check: ${cid}`); continue; }
    checks.push({ id: cid, ...(isObj(c) && cleanId(c.label) ? { label: cleanId(c.label) } : {}) });
  }}
  if (!isObj(criteria)) errors.push("criteria must be an object");
  const crit = {};
  if (criteria?.minMargin != null) {
    const v = finite(criteria.minMargin);
    if (v == null || v < 0) errors.push("criteria.minMargin must be a finite number >= 0"); else crit.minMargin = v;
  }
  if (criteria?.maxMassKg != null) {
    const v = finite(criteria.maxMassKg);
    if (v == null || v <= 0) errors.push("criteria.maxMassKg must be a finite number > 0"); else crit.maxMassKg = v;
  }
  const passScore = criteria?.passScore == null ? 70 : finite(criteria.passScore);
  if (passScore == null || passScore < 0 || passScore > 100) errors.push("criteria.passScore must be between 0 and 100");
  else crit.passScore = passScore;
  const w = { ...DEFAULT_WEIGHTS };
  if (weights != null) {
    if (!isObj(weights)) errors.push("weights must be an object");
    else {for (const k of Object.keys(DEFAULT_WEIGHTS)) {
      if (weights[k] == null) continue;
      const v = finite(weights[k]);
      if (v == null || v < 0) errors.push(`weights.${k} must be a finite number >= 0`); else w[k] = v;
    }}
  }
  if (errors.length) return invalid(errors);
  const assignment = {
    schema: LAB_SCHEMA, id: aid, title: title.trim(), brief: brief.trim(),
    instructorId: instructorId.trim(), lockedInputs: clone(lockedInputs),
    lockedInputsHash: lockedInputsHash(lockedInputs),
    requiredChecks: checks, criteria: crit, weights: w,
  };
  assignment.assignmentHash = assignmentHashOf(assignment);
  return { ok: true, assignment };
}

/** Recompute both hashes; any post-creation edit is tamper. */
export function verifyAssignment(assignment) {
  if (!isObj(assignment) || assignment.schema !== LAB_SCHEMA) return refuse("invalid", "not a lab assignment");
  if (lockedInputsHash(assignment.lockedInputs) !== assignment.lockedInputsHash) {
    return refuse("locked_inputs_tampered", "locked inputs no longer match their hash");
  }
  if (assignmentHashOf(assignment) !== assignment.assignmentHash) {
    return refuse("assignment_tampered", "assignment content no longer matches its hash");
  }
  return { ok: true };
}

/**
 * Bind a student branch to an assignment. The caller forks the design
 * (nextgen/store.js forkDesign) and passes the resulting ids; this
 * records the binding + a copy of the locked inputs the student starts
 * from. Refuses a tampered assignment.
 */
export function createStudentBranch(assignment, { studentId, branchDesignId, sourceDesignId = null, baseRevision = null } = {}) {
  const v = verifyAssignment(assignment);
  if (!v.ok) return v;
  const errors = [];
  if (!cleanId(studentId)) errors.push("studentId is required");
  if (!cleanId(branchDesignId)) errors.push("branchDesignId is required (fork via nextgen/store.js forkDesign first)");
  if (baseRevision != null && (!Number.isInteger(baseRevision) || baseRevision < 0)) errors.push("baseRevision must be an integer >= 0");
  if (errors.length) return invalid(errors);
  return {
    ok: true,
    branch: {
      schema: LAB_SCHEMA, assignmentId: assignment.id, assignmentHash: assignment.assignmentHash,
      studentId: studentId.trim(), branchDesignId: branchDesignId.trim(),
      sourceDesignId: cleanId(sourceDesignId), baseRevision,
      lockedInputs: clone(assignment.lockedInputs), lockedInputsHash: assignment.lockedInputsHash,
    },
  };
}

/** Receipt digest: signed calc receipts carry signature.digest; bare digest accepted; else hash the receipt body. */
export function receiptDigestOf(receipt) {
  if (!isObj(receipt)) return null;
  const d = receipt.signature?.digest || receipt.digest;
  if (typeof d === "string" && /^[0-9a-f]{64}$/i.test(d)) return d.toLowerCase();
  return sha256Hex(canonicalStringify(receipt));
}

/** Margin of one reported check: capacity/demand - 1 when both are
 *  reported (it outranks a stated margin — a stated margin of 10 next to
 *  demand 100 / capacity 1 is a contradiction, not headroom), else the
 *  explicit margin, else null (unknown, never invented). */
export function checkMargin(check) {
  const demand = finite(check?.demand), capacity = finite(check?.capacity);
  if (demand != null && capacity != null && demand > 0) return capacity / demand - 1;
  return finite(check?.margin);
}

/**
 * Submission shape bound to (assignment, student branch, revision,
 * receipt). checks: [{ id, verdict|status: "PASS"|"FAIL"|..., margin?
 * | demand+capacity }]. lockedInputsUsed is what the student's run
 * actually used — autograde hashes it against the locked set.
 */
export function makeSubmission(assignment, branch, { revision, receipt, checks, massKg = null, lockedInputsUsed } = {}) {
  const v = verifyAssignment(assignment);
  if (!v.ok) return v;
  const errors = [];
  if (!isObj(branch) || branch.assignmentHash !== assignment.assignmentHash) errors.push("branch is not bound to this assignment");
  if (!Number.isInteger(revision) || revision < 0) errors.push("revision must be an integer >= 0");
  const receiptDigest = receiptDigestOf(receipt);
  if (!receiptDigest) errors.push("receipt is required (the autograde is by receipt)");
  if (!Array.isArray(checks)) errors.push("checks must be an array");
  else {
    const seen = new Set();
    for (const c of checks) {
      const cid = cleanId(c?.id);
      if (cid && seen.has(cid)) errors.push(`duplicate check reported: ${cid}`);
      if (cid) seen.add(cid);
    }
  }
  if (massKg != null && (finite(massKg) == null || massKg <= 0)) errors.push("massKg must be a finite number > 0");
  if (!isObj(lockedInputsUsed)) errors.push("lockedInputsUsed must be an object (what the run actually used)");
  if (errors.length) return invalid(errors);
  return {
    ok: true,
    submission: {
      schema: LAB_SCHEMA, assignmentId: assignment.id, assignmentHash: assignment.assignmentHash,
      studentId: branch.studentId, branchDesignId: branch.branchDesignId, revision,
      receiptDigest, checks: clone(checks), massKg,
      lockedInputsUsed: clone(lockedInputsUsed),
      lockedInputsUsedHash: lockedInputsHash(lockedInputsUsed),
    },
  };
}

/**
 * Autograde by receipt. Components (default weights, renormalized to
 * 100 over applicable components):
 *  - lockedInputs (20): all-or-nothing hash equality with the locked set.
 *  - requiredChecks (40): per required check, half its share for being
 *    present, half for verdict PASS.
 *  - margin (20, if criteria.minMargin): full at/above minMargin on the
 *    WORST required-check margin, proportional below, 0 at margin <= 0
 *    or when a required margin is unknown.
 *  - mass (20, if criteria.maxMassKg): full at/under, else maxMass/mass
 *    proportional; 0 when mass not reported.
 * PASS additionally GATES on: locked inputs unchanged, every required
 * check present and PASS, margin/mass criteria met, score >= passScore.
 * A high score can never buy past a failed gate (e.g. tampered inputs).
 */
export function autograde(assignment, submission) {
  const v = verifyAssignment(assignment);
  if (!v.ok) return v;
  if (!isObj(submission) || submission.assignmentHash !== assignment.assignmentHash
      || submission.assignmentId !== assignment.id) {
    return refuse("submission_not_bound", "submission is not bound to this assignment");
  }
  if (!cleanId(submission.studentId) || !/^[0-9a-f]{64}$/.test(submission.receiptDigest || "")) {
    return refuse("invalid", "submission needs studentId and a receipt digest");
  }
  const reasons = [];
  // Duplicate reports of one check: the worst stands. A FAIL followed by
  // a PASS for the same check id must not launder into a PASS (Map
  // last-wins would do exactly that).
  const byId = new Map();
  for (const c of submission.checks || []) {
    const cid = cleanId(c?.id);
    if (!cid) continue;
    if (!byId.has(cid)) byId.set(cid, []);
    byId.get(cid).push(c);
  }
  const lockedOk = lockedInputsHash(submission.lockedInputsUsed) === assignment.lockedInputsHash
    && submission.lockedInputsUsedHash === assignment.lockedInputsHash;
  if (!lockedOk) reasons.push("locked inputs were changed");

  const perCheck = assignment.requiredChecks.map((req) => {
    const reports = byId.get(req.id) || [];
    const verdicts = reports.map((c) => String(c.verdict || c.status || "").toUpperCase());
    const verdict = !reports.length ? null
      : verdicts.every((v) => v === "PASS") ? "PASS" : (verdicts.find((v) => v !== "PASS") || null);
    const margins = reports.map(checkMargin).filter((m) => m != null);
    const margin = margins.length ? Math.min(...margins) : null;
    if (!reports.length) reasons.push(`required check missing: ${req.id}`);
    else if (verdict !== "PASS") reasons.push(`required check not PASS: ${req.id} (${verdict || "no verdict"})`);
    if (reports.length > 1) reasons.push(`required check reported ${reports.length} times: ${req.id} (worst report stands)`);
    return { id: req.id, present: reports.length > 0, verdict, margin: margin == null ? null : round4(margin) };
  });
  const checksFraction = perCheck.reduce(
    (s, c) => s + (c.present ? 0.5 : 0) + (c.verdict === "PASS" ? 0.5 : 0), 0) / perCheck.length;
  const margins = perCheck.map((c) => c.margin);
  const minMarginSeen = margins.every((m) => m != null) ? Math.min(...margins) : null;

  const components = [];
  const add = (name, weight, fraction, detail) => components.push({
    name, weight, fraction: round4(fraction), detail,
  });
  add("lockedInputs", assignment.weights.lockedInputs, lockedOk ? 1 : 0,
    lockedOk ? "locked-input hash matches the assignment" : "locked-input hash differs — tampered or re-entered inputs");
  add("requiredChecks", assignment.weights.requiredChecks, checksFraction,
    `${perCheck.filter((c) => c.present).length}/${perCheck.length} present, ${perCheck.filter((c) => c.verdict === "PASS").length}/${perCheck.length} PASS (half share presence, half PASS)`);
  let marginOk = true, massOk = true;
  // A known negative margin is a failed check whatever the verdict field
  // claims, even when the assignment sets no minMargin criterion.
  const negativeMargin = perCheck.find((c) => c.margin != null && c.margin < 0);
  if (negativeMargin) {
    marginOk = false;
    reasons.push(`required check margin negative: ${negativeMargin.id} (${negativeMargin.margin}) — capacity below demand cannot pass`);
  }
  if (assignment.criteria.minMargin != null) {
    const need = assignment.criteria.minMargin;
    marginOk = minMarginSeen != null && minMarginSeen >= need;
    if (!marginOk) {reasons.push(minMarginSeen == null
      ? "a required check reports no margin" : `worst margin ${round4(minMarginSeen)} below required ${need}`);}
    add("margin", assignment.weights.margin,
      minMarginSeen == null || minMarginSeen <= 0 ? 0 : Math.min(1, minMarginSeen / need),
      `worst required-check margin ${minMarginSeen == null ? "unknown" : round4(minMarginSeen)} vs required ${need}`);
  }
  if (assignment.criteria.maxMassKg != null) {
    const cap = assignment.criteria.maxMassKg, mass = finite(submission.massKg);
    massOk = mass != null && mass > 0 && mass <= cap;
    if (!massOk) {reasons.push(mass == null ? "mass not reported"
      : mass <= 0 ? `mass ${mass} kg is not a physical mass` : `mass ${mass} kg above cap ${cap} kg`);}
    add("mass", assignment.weights.mass, mass == null || mass <= 0 ? 0 : Math.min(1, cap / mass),
      `mass ${mass == null ? "not reported" : `${mass} kg`} vs cap ${cap} kg`);
  }
  const totalWeight = components.reduce((s, c) => s + c.weight, 0) || 1;
  for (const c of components) c.points = round4((c.weight / totalWeight) * 100 * c.fraction);
  const score = round4(components.reduce((s, c) => s + c.points, 0));
  const gatesOk = lockedOk && perCheck.every((c) => c.present && c.verdict === "PASS") && marginOk && massOk;
  const pass = gatesOk && score >= assignment.criteria.passScore;
  if (gatesOk && !pass) reasons.push(`score ${score} below pass score ${assignment.criteria.passScore}`);
  return {
    ok: true,
    grade: {
      schema: LAB_SCHEMA, assignmentId: assignment.id, assignmentHash: assignment.assignmentHash,
      studentId: submission.studentId, branchDesignId: submission.branchDesignId,
      revision: submission.revision, receiptDigest: submission.receiptDigest,
      verdict: pass ? "PASS" : "FAIL", pass, score, passScore: assignment.criteria.passScore,
      components, checks: perCheck,
      minMargin: minMarginSeen == null ? null : round4(minMarginSeen),
      massKg: finite(submission.massKg),
      marginPerMass: minMarginSeen != null && finite(submission.massKg) > 0
        ? round4(minMarginSeen / submission.massKg) : null,
      reasons,
    },
  };
}

/** Certificate for a PASSING grade only; carries receipt + assignment digests, student, branch, revision. */
export function issueCertificate(assignment, submission, grade, { issuedAt } = {}) {
  const v = verifyAssignment(assignment);
  if (!v.ok) return v;
  if (!isObj(grade) || grade.pass !== true || grade.verdict !== "PASS") {
    return refuse("not_passing", "certificates are issued only for a passing grade");
  }
  if (grade.assignmentHash !== assignment.assignmentHash
      || grade.receiptDigest !== submission?.receiptDigest
      || grade.studentId !== submission?.studentId
      || grade.revision !== submission?.revision) {
    return refuse("grade_not_bound", "grade does not match this assignment/submission");
  }
  // Re-grade here: a hand-written { pass: true, score: 100 } grade object
  // bound to a failing submission must not mint a certificate. The
  // certificate carries the recomputed numbers, not the caller's.
  const regraded = autograde(assignment, submission);
  if (!regraded.ok) return regraded;
  if (!regraded.grade.pass) {
    return refuse("not_passing", "re-grading this submission does not pass — certificates are issued only for a passing grade");
  }
  if (grade.score !== regraded.grade.score) {
    return refuse("grade_not_bound", "grade score does not match the recomputed grade for this submission");
  }
  const body = {
    schema: CERTIFICATE_SCHEMA, assignmentId: assignment.id, assignmentHash: assignment.assignmentHash,
    title: assignment.title, studentId: submission.studentId,
    branchDesignId: submission.branchDesignId, revision: submission.revision,
    receiptDigest: submission.receiptDigest, score: regraded.grade.score,
    minMargin: regraded.grade.minMargin, massKg: regraded.grade.massKg,
    issuedAt: cleanId(issuedAt) || new Date().toISOString(),
    attestation: "unsigned-content-digest", // seam: receipts/attest.js Ed25519
  };
  return { ok: true, certificate: { ...body, certificateDigest: sha256Hex(canonicalStringify(body)) } };
}

/** Verify a certificate's content digest; optionally cross-check against assignment/submission. */
export function verifyCertificate(certificate, { assignment, submission } = {}) {
  if (!isObj(certificate) || certificate.schema !== CERTIFICATE_SCHEMA
      || typeof certificate.certificateDigest !== "string") {
    return refuse("invalid", "not a lab certificate");
  }
  const { certificateDigest, ...body } = certificate;
  if (sha256Hex(canonicalStringify(body)) !== certificateDigest) {
    return refuse("certificate_tampered", "certificate content no longer matches its digest");
  }
  if (assignment && (certificate.assignmentId !== assignment.id
      || certificate.assignmentHash !== assignment.assignmentHash)) {
    return refuse("certificate_mismatch", "certificate is for a different assignment");
  }
  if (submission && (certificate.receiptDigest !== submission.receiptDigest
      || certificate.studentId !== submission.studentId
      || certificate.revision !== submission.revision)) {
    return refuse("certificate_mismatch", "certificate does not match this submission");
  }
  return { ok: true, certificateDigest };
}

/**
 * Cohort ranking by margin-per-mass (worst margin / mass kg), best
 * first; ties share a rank. Entries: grades from autograde(). Failing
 * or unrankable (no margin/mass) entries are listed after, unranked —
 * never silently dropped. Optional feature; pass { passingOnly: true }
 * to rank only PASS grades.
 */
export function rankCohort(grades, { passingOnly = false } = {}) {
  const rows = (Array.isArray(grades) ? grades : []).map((g) => ({
    studentId: g?.studentId ?? null, verdict: g?.verdict ?? null, score: g?.score ?? null,
    minMargin: g?.minMargin ?? null, massKg: g?.massKg ?? null,
    marginPerMass: g?.marginPerMass ?? null, receiptDigest: g?.receiptDigest ?? null,
  }));
  const rankable = rows.filter((r) => r.marginPerMass != null && (!passingOnly || r.verdict === "PASS"))
    .sort((a, b) => b.marginPerMass - a.marginPerMass);
  const unranked = rows.filter((r) => !rankable.includes(r));
  let rank = 0, prev = null;
  rankable.forEach((r, i) => { if (r.marginPerMass !== prev) { rank = i + 1; prev = r.marginPerMass; } r.rank = rank; });
  return { ok: true, ranking: [...rankable, ...unranked.map((r) => ({ ...r, rank: null }))] };
}

/**
 * In-memory store-adapter SHAPE (labelled, non-durable) for tests/dev.
 * Production persistence is the durable STATE store (see header).
 */
export function createMemoryStore() {
  const assignments = new Map(), submissions = new Map(), certificates = new Map();
  const key = (a, s, r) => `${a}:${s}:${r}`;
  return {
    kind: "in-memory", durable: false,
    putAssignment: (a) => { assignments.set(a.id, clone(a)); return { ok: true }; },
    getAssignment: (id) => clone(assignments.get(id) ?? null),
    putSubmission: (s) => { submissions.set(key(s.assignmentId, s.studentId, s.revision), clone(s)); return { ok: true }; },
    getSubmission: (assignmentId, studentId, revision) =>
      clone(submissions.get(key(assignmentId, studentId, revision)) ?? null),
    listSubmissions: (assignmentId) =>
      [...submissions.values()].filter((s) => s.assignmentId === assignmentId).map(clone),
    putCertificate: (c) => { certificates.set(c.certificateDigest, clone(c)); return { ok: true }; },
    getCertificate: (digest) => clone(certificates.get(digest) ?? null),
  };
}
