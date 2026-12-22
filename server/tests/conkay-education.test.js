// ConKay education labs (NEXT-GEN-AUDIT item 12): locked-input tamper
// refusal, hand-checked autograde pass/fail arithmetic, certificate
// verify/tamper, cohort margin-per-mass ranking.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createAssignment, verifyAssignment, createStudentBranch, makeSubmission,
  autograde, issueCertificate, verifyCertificate, rankCohort, createMemoryStore,
} from "../lib/conkay/education/labs.js";

const LOCKED = { loadN: 1000, spanMm: 500, material: "steel-a36" };
const assignment = () => {
  const r = createAssignment({
    id: "lab-bracket-1", title: "Bracket under load", instructorId: "prof-1",
    brief: "Design a bracket carrying the locked load over the locked span.",
    lockedInputs: LOCKED,
    requiredChecks: [{ id: "stress" }, { id: "deflection" }],
    criteria: { minMargin: 0.25, maxMassKg: 2, passScore: 70 },
  });
  assert.equal(r.ok, true, r.message);
  return r.assignment;
};
const receipt = (digestChar) => ({ receiptSchema: "concord-calc-receipt/3", signature: { digest: digestChar.repeat(64) } });
const submissionFor = (a, studentId, over = {}) => {
  const b = createStudentBranch(a, { studentId, branchDesignId: `dsg_${studentId}`, sourceDesignId: "dsg_template", baseRevision: 0 });
  assert.equal(b.ok, true, b.message);
  const s = makeSubmission(a, b.branch, {
    revision: 3, receipt: receipt("a"), massKg: 1.6, lockedInputsUsed: { ...LOCKED },
    checks: [
      { id: "stress", verdict: "PASS", margin: 0.5 },
      { id: "deflection", verdict: "PASS", margin: 0.3 },
    ],
    ...over,
  });
  assert.equal(s.ok, true, s.message);
  return s.submission;
};

test("assignment hashes locked inputs; any edit is tamper and refused", () => {
  const a = assignment();
  assert.match(a.lockedInputsHash, /^[0-9a-f]{64}$/);
  assert.equal(verifyAssignment(a).ok, true);
  // key order does not matter (canonical hash)
  const reordered = { ...a, lockedInputs: { material: "steel-a36", spanMm: 500, loadN: 1000 } };
  assert.equal(verifyAssignment(reordered).ok, true);
  const tamperedLocked = { ...a, lockedInputs: { ...LOCKED, loadN: 10 } };
  assert.equal(verifyAssignment(tamperedLocked).error, "locked_inputs_tampered");
  const tamperedBrief = { ...a, brief: "easier brief" };
  assert.equal(verifyAssignment(tamperedBrief).error, "assignment_tampered");
  // branch + grade both refuse a tampered assignment
  assert.equal(createStudentBranch(tamperedBrief, { studentId: "s1", branchDesignId: "d1" }).ok, false);
  assert.equal(autograde(tamperedBrief, submissionFor(a, "s1")).ok, false);
  // invalid shapes refused, not defaulted
  assert.equal(createAssignment({ title: "x", brief: "y", instructorId: "p", lockedInputs: {}, requiredChecks: ["stress"] }).ok, false);
  assert.equal(createAssignment({ title: "x", brief: "y", instructorId: "p", lockedInputs: LOCKED, requiredChecks: [] }).ok, false);
});

test("autograde PASS is hand-checked: all components full = 100", () => {
  const a = assignment();
  const g = autograde(a, submissionFor(a, "ada"));
  assert.equal(g.ok, true, g.message);
  // locked 20 + checks 40 + margin (worst 0.3 >= 0.25) 20 + mass (1.6 <= 2) 20
  assert.deepEqual(g.grade.components.map((c) => [c.name, c.points]), [
    ["lockedInputs", 20], ["requiredChecks", 40], ["margin", 20], ["mass", 20],
  ]);
  assert.equal(g.grade.score, 100);
  assert.equal(g.grade.verdict, "PASS");
  assert.equal(g.grade.minMargin, 0.3);
  assert.equal(g.grade.marginPerMass, 0.1875); // 0.3 / 1.6
  assert.deepEqual(g.grade.reasons, []);
});

test("autograde FAIL arithmetic: partial components, gates named", () => {
  const a = assignment();
  const sub = submissionFor(a, "ben", {
    massKg: 4, // cap/mass = 2/4 = 0.5 -> 10 pts
    checks: [
      { id: "stress", verdict: "PASS", margin: 0.1 },
      { id: "deflection", verdict: "FAIL", margin: -0.1 }, // worst margin <= 0 -> 0 margin pts
    ],
  });
  const g = autograde(a, sub).grade;
  // locked 20 + checks (stress full share 20 + deflection presence-only 10) 30 + margin 0 + mass 10 = 60
  assert.deepEqual(g.components.map((c) => [c.name, c.points]), [
    ["lockedInputs", 20], ["requiredChecks", 30], ["margin", 0], ["mass", 10],
  ]);
  assert.equal(g.score, 60);
  assert.equal(g.verdict, "FAIL");
  assert.ok(g.reasons.some((r) => r.includes("deflection")));
  assert.ok(g.reasons.some((r) => r.includes("margin")));
  assert.ok(g.reasons.some((r) => r.includes("mass")));
});

test("tampered locked inputs fail the gate even at score 80; missing check named", () => {
  const a = assignment();
  const cheat = submissionFor(a, "eve", { lockedInputsUsed: { ...LOCKED, loadN: 100 } });
  const g = autograde(a, cheat).grade;
  assert.equal(g.score, 80); // 0 + 40 + 20 + 20
  assert.equal(g.verdict, "FAIL"); // gate, not score, decides
  assert.ok(g.reasons.includes("locked inputs were changed"));

  const missing = submissionFor(a, "fay", { checks: [{ id: "stress", verdict: "PASS", demand: 100, capacity: 150 }] });
  const gm = autograde(a, missing).grade;
  assert.equal(gm.checks[0].margin, 0.5); // capacity/demand - 1
  assert.equal(gm.verdict, "FAIL");
  assert.ok(gm.reasons.some((r) => r.includes("missing: deflection")));

  // submission bound to another assignment is refused outright
  const other = { ...assignment(), id: "lab-other" };
  assert.equal(autograde(other, submissionFor(a, "ada")).ok, false);
});

test("certificate carries receipt digest + student/rev; verify detects tamper", () => {
  const a = assignment();
  const sub = submissionFor(a, "ada");
  const grade = autograde(a, sub).grade;
  const issued = issueCertificate(a, sub, grade, { issuedAt: "2026-12-21T00:00:00.000Z" });
  assert.equal(issued.ok, true, issued.message);
  const cert = issued.certificate;
  assert.equal(cert.receiptDigest, "a".repeat(64));
  assert.equal(cert.studentId, "ada");
  assert.equal(cert.revision, 3);
  assert.equal(cert.assignmentId, "lab-bracket-1");
  assert.equal(verifyCertificate(cert, { assignment: a, submission: sub }).ok, true);
  // edited score / student break the digest
  assert.equal(verifyCertificate({ ...cert, score: 100, studentId: "mallory" }).error, "certificate_tampered");
  assert.equal(verifyCertificate({ ...cert, receiptDigest: "b".repeat(64) }).error, "certificate_tampered");
  // genuine cert against the wrong submission mismatches
  assert.equal(verifyCertificate(cert, { submission: submissionFor(a, "ben") }).error, "certificate_mismatch");
  // no certificate for a failing grade
  const failSub = submissionFor(a, "ben", { massKg: 9 });
  assert.equal(issueCertificate(a, failSub, autograde(a, failSub).grade).error, "not_passing");
});

test("cohort ranking by margin-per-mass; unrankable listed, not dropped", () => {
  const a = assignment();
  const ada = autograde(a, submissionFor(a, "ada")).grade; // 0.3/1.6 = 0.1875
  const cy = autograde(a, submissionFor(a, "cy", {
    massKg: 2, checks: [
      { id: "stress", verdict: "PASS", margin: 0.9 },
      { id: "deflection", verdict: "PASS", margin: 0.6 },
    ],
  })).grade; // 0.6/2 = 0.3
  const noMass = autograde(a, submissionFor(a, "dee", { massKg: null })).grade;
  const { ranking } = rankCohort([ada, cy, noMass]);
  assert.deepEqual(ranking.map((r) => [r.studentId, r.rank]), [["cy", 1], ["ada", 2], ["dee", null]]);
  assert.equal(ranking[0].marginPerMass, 0.3);
});

test("memory store is labelled non-durable and round-trips shapes", () => {
  const store = createMemoryStore();
  assert.equal(store.kind, "in-memory");
  assert.equal(store.durable, false);
  const a = assignment();
  store.putAssignment(a);
  const sub = submissionFor(a, "ada");
  store.putSubmission(sub);
  const cert = issueCertificate(a, sub, autograde(a, sub).grade).certificate;
  store.putCertificate(cert);
  assert.equal(store.getAssignment(a.id).assignmentHash, a.assignmentHash);
  assert.equal(store.getSubmission(a.id, "ada", 3).receiptDigest, sub.receiptDigest);
  assert.equal(store.listSubmissions(a.id).length, 1);
  assert.equal(verifyCertificate(store.getCertificate(cert.certificateDigest)).ok, true);
});

test("adversarial: duplicate check reports, contradictory margin, negative mass cannot buy PASS", () => {
  const a = assignment();
  // FAIL then PASS for the same check: worst report stands (direct
  // submission object, bypassing makeSubmission's duplicate refusal).
  const dup = submissionFor(a, "mallory");
  dup.checks = [
    { id: "stress", verdict: "FAIL", margin: -0.5 },
    { id: "stress", verdict: "PASS", margin: 0.9 },
    { id: "deflection", verdict: "PASS", margin: 0.9 },
  ];
  assert.equal(autograde(a, dup).grade.verdict, "FAIL");
  assert.equal(makeSubmission(a,
    createStudentBranch(a, { studentId: "m", branchDesignId: "d" }).branch,
    { revision: 1, receipt: receipt("a"), massKg: 1, lockedInputsUsed: { ...LOCKED },
      checks: dup.checks }).ok, false);

  // Stated margin 10 next to demand 100 / capacity 1: computed margin wins.
  const lying = submissionFor(a, "mallory2", { checks: [
    { id: "stress", verdict: "PASS", margin: 10, demand: 100, capacity: 1 },
    { id: "deflection", verdict: "PASS", margin: 0.9 },
  ] });
  const lg = autograde(a, lying).grade;
  assert.equal(lg.verdict, "FAIL");
  assert.ok(lg.minMargin < 0);

  // Negative mass is not under the cap.
  const negMass = submissionFor(a, "mallory3");
  negMass.massKg = -100;
  assert.equal(autograde(a, negMass).grade.verdict, "FAIL");
});

test("adversarial: PASS verdict with negative margin fails even with no minMargin criterion", () => {
  const r = createAssignment({
    id: "lab-nocrit", title: "t", brief: "b", instructorId: "p",
    lockedInputs: LOCKED, requiredChecks: [{ id: "stress" }], criteria: {},
  });
  const a = r.assignment;
  const b = createStudentBranch(a, { studentId: "s", branchDesignId: "d" }).branch;
  const s = makeSubmission(a, b, {
    revision: 1, receipt: receipt("a"), lockedInputsUsed: { ...LOCKED },
    checks: [{ id: "stress", verdict: "PASS", margin: -0.9 }],
  }).submission;
  assert.equal(autograde(a, s).grade.verdict, "FAIL");
});

test("adversarial: forged passing grade object cannot mint a certificate", () => {
  const a = assignment();
  const failing = submissionFor(a, "ben", { massKg: 9 }); // over mass cap
  assert.equal(autograde(a, failing).grade.pass, false);
  const forged = {
    pass: true, verdict: "PASS", assignmentHash: a.assignmentHash,
    receiptDigest: failing.receiptDigest, studentId: failing.studentId,
    revision: failing.revision, score: 100, minMargin: 1, massKg: 1,
  };
  assert.equal(issueCertificate(a, failing, forged).error, "not_passing");
  // A genuine passing grade still certifies, with recomputed numbers.
  const passing = submissionFor(a, "ada");
  const issued = issueCertificate(a, passing, autograde(a, passing).grade);
  assert.equal(issued.ok, true);
  assert.equal(issued.certificate.score, 100);
});
