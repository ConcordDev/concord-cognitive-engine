/**
 * Insurance Policy Folder honesty pins (Tier 2 redesign, 2026-12-23).
 * Recorded-only semantics: no invented dates/kind/amounts/status, no
 * coverage determination, no advice/pricing/quotes, no predicted payout,
 * countdowns that agree with their dates, per-user isolation.
 */
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerInsuranceActions from "../domains/insurance.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`insurance.${name}`);
  assert.ok(fn, `insurance.${name} not registered`);
  return fn(ctx, params);
}
before(() => { registerInsuranceActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const DAY = 86400000;
const dayStr = (offsetDays) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

describe("policy-add: empty means unrecorded, never invented", () => {
  it("omitted kind/dates/premium/deductible stay null; status is dates_unrecorded, not active", () => {
    const r = call("policy-add", ctxA, { carrier: "Acme", policyNumber: "P-1" });
    assert.equal(r.ok, true);
    const p = r.result.policy;
    assert.equal(p.kind, null);
    assert.equal(p.effectiveDate, null);
    assert.equal(p.renewalDate, null);
    assert.equal(p.annualPremium, null);
    assert.equal(p.deductible, null);
    assert.equal(p.status, "dates_unrecorded");
  });
  it("expired recorded period is never active; future start is not_yet_started", () => {
    const expired = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-old", kind: "home",
      effectiveDate: dayStr(-400), renewalDate: dayStr(-10),
    }).result.policy;
    assert.equal(expired.status, "expired");
    const future = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-new", kind: "travel",
      effectiveDate: dayStr(30), renewalDate: dayStr(60),
    }).result.policy;
    assert.equal(future.status, "not_yet_started");
    const current = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-now", kind: "auto",
      effectiveDate: dayStr(-30), renewalDate: dayStr(30),
    }).result.policy;
    assert.equal(current.status, "active");
    // List re-derives the same way.
    const list = call("policy-list", ctxA, {}).result.policies;
    assert.equal(list.find((p) => p.policyNumber === "P-old").status, "expired");
  });
  it("user-recorded lapsed stays lapsed even inside recorded dates", () => {
    const p = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-lapse", kind: "auto",
      effectiveDate: dayStr(-30), renewalDate: dayStr(30),
    }).result.policy;
    const up = call("policy-update", ctxA, { id: p.id, status: "lapsed" });
    assert.equal(up.result.policy.status, "lapsed");
    assert.equal(call("policy-detail", ctxA, { id: p.id }).result.policy.status, "lapsed");
  });
  it("policy-update can clear a date back to unrecorded and validates real dates", () => {
    const p = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-edit", kind: "auto",
      effectiveDate: dayStr(-30), renewalDate: dayStr(30), annualPremium: 900,
    }).result.policy;
    const cleared = call("policy-update", ctxA, { id: p.id, renewalDate: "", annualPremium: "" });
    assert.equal(cleared.result.policy.renewalDate, null);
    assert.equal(cleared.result.policy.annualPremium, null);
    assert.equal(call("policy-update", ctxA, { id: p.id, renewalDate: "2026-02-30" }).ok, false);
    assert.equal(call("policy-update", ctxA, { id: p.id, kind: "spaceship" }).ok, false);
  });
});

describe("claim-file / claim-update: recorded only, no predicted payout", () => {
  it("defaults are recorded, not submitted; incident/submitted dates unrecorded when omitted", () => {
    const c = call("claim-file", ctxA, { carrier: "Acme", description: "Water damage" }).result.claim;
    assert.equal(c.status, "recorded");
    assert.equal(c.incidentDate, null);
    assert.equal(c.submittedDate, null);
    assert.equal(c.claimAmount, null);
    assert.equal(c.payoutAmount ?? null, null);
    assert.deepEqual(c.checklist, {
      incidentRecorded: false, documentsGathered: false,
      sentToInsurer: false, decisionRecorded: false,
    });
  });
  it("marking paid without a user-recorded payout invents nothing", () => {
    const p = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-claim", kind: "auto", deductible: 500,
      effectiveDate: dayStr(-30), renewalDate: dayStr(30),
    }).result.policy;
    const c = call("claim-file", ctxA, {
      carrier: "Acme", description: "Bumper", claimAmount: 2000, policyId: p.id,
      incidentDate: dayStr(-5),
    }).result.claim;
    assert.equal(c.checklist.incidentRecorded, true);
    const paid = call("claim-update", ctxA, { id: c.id, status: "paid" });
    assert.equal(paid.result.claim.status, "paid");
    assert.equal(paid.result.claim.payoutAmount ?? null, null);
    // A payout the user records is stored as their record.
    const recorded = call("claim-update", ctxA, { id: c.id, payoutAmount: 1500 });
    assert.equal(recorded.result.claim.payoutAmount, 1500);
  });
  it("checklist steps are user-marked; submitted date only as user record", () => {
    const c = call("claim-file", ctxA, { carrier: "Acme", description: "Roof" }).result.claim;
    const up = call("claim-update", ctxA, {
      id: c.id,
      checklist: { documentsGathered: true, sentToInsurer: true },
      submittedDate: dayStr(-2),
      outcomeNote: "Insurer letter received (recorded by me)",
    });
    assert.equal(up.result.claim.checklist.documentsGathered, true);
    assert.equal(up.result.claim.checklist.sentToInsurer, true);
    assert.equal(up.result.claim.checklist.decisionRecorded, false);
    assert.equal(up.result.claim.submittedDate, dayStr(-2));
    assert.match(up.result.claim.outcomeNote, /recorded by me/);
    assert.equal(call("claim-update", ctxA, { id: c.id, submittedDate: "whenever" }).ok, false);
  });
});

describe("no advice / pricing / coverage determination surfaces", () => {
  it("coverage-analyze refuses instead of scoring or recommending", () => {
    const r = call("coverage-analyze", ctxA, {});
    assert.equal(r.ok, false);
    assert.match(String(r.message || r.error), /not advice|recorded/i);
    assert.equal(JSON.stringify(r).includes("monthlyCostToFix"), false);
    assert.equal(JSON.stringify(r).includes("recommended"), false);
  });
  it("coverageGap speaks recorded-period language only", () => {
    const r = call("coverageGap", ctxA, {
      artifact: { data: { policies: [
        { type: "auto", effectiveDate: dayStr(-30), renewalDate: dayStr(30) },
        { type: "home", effectiveDate: dayStr(-400), renewalDate: dayStr(-10) },
        { type: "health" },
      ] } },
    });
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.recordedCurrentTypes, ["auto"]);
    assert.ok(r.result.typesWithNoCurrentRecord.includes("home"));
    assert.ok(r.result.typesWithNoCurrentRecord.includes("health"));
    assert.match(r.result.note, /No cover recorded here/);
    assert.equal("coveredTypes" in r.result, false);
    assert.equal("gaps" in r.result, false);
  });
  it("premium-schedule invents no next due date without recorded payments", () => {
    const p = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-sched", kind: "auto", annualPremium: 1200,
      effectiveDate: dayStr(-90), renewalDate: dayStr(275),
    }).result.policy;
    const s = call("premium-schedule", ctxA, { policyId: p.id, frequency: "monthly" });
    assert.equal(s.result.nextDueDate, null);
    assert.match(s.result.basis, /no recorded payments/i);
    call("payment-log", ctxA, { policyId: p.id, amount: 100, date: dayStr(-10) });
    const s2 = call("premium-schedule", ctxA, { policyId: p.id, frequency: "monthly" });
    assert.ok(s2.result.nextDueDate > dayStr(-10));
    assert.match(s2.result.basis, /recorded payment/i);
  });
});

describe("folder-summary: counts reconcile, countdown agrees with date", () => {
  it("aggregates policies/documents/claims/reminders with named missing documents", () => {
    const p1 = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-1", kind: "health",
      effectiveDate: dayStr(-347), renewalDate: dayStr(18),
    }).result.policy;
    const p2 = call("policy-add", ctxA, {
      carrier: "Acme", policyNumber: "P-2", kind: "devices".slice(0, 0) || "pet",
      effectiveDate: dayStr(-30), renewalDate: dayStr(90),
    }).result.policy;
    call("policy-document-add", ctxA, { policyId: p1.id, title: "Policy document", source: "on_your_computer" });
    call("claim-file", ctxA, { carrier: "Acme", description: "Clinic visit", policyId: p1.id });
    const sum = call("folder-summary", ctxA, {});
    assert.equal(sum.ok, true);
    const r = sum.result;
    assert.equal(r.today, dayStr(0));
    assert.equal(r.counts.policies, 2);
    assert.equal(r.counts.documents, 1);
    assert.equal(r.counts.claims, 1);
    assert.equal(r.nextRenewal.policyId, p1.id);
    assert.equal(r.nextRenewal.renewalDate, dayStr(18));
    assert.equal(r.nextRenewal.daysUntil, 18);
    // Missing documents name their policy; gathered carry source tags.
    assert.equal(r.missingDocuments.length, 1);
    assert.equal(r.missingDocuments[0].policyId, p2.id);
    assert.match(r.missingDocuments[0].label, /P-2/);
    assert.equal(r.documents[0].source, "on_your_computer");
    assert.equal(r.documents[0].policyNumber, "P-1");
    assert.match(r.note, /not advice/i);
  });
  it("per-user isolation: B sees none of A's folder, cannot touch A's records", () => {
    const p = call("policy-add", ctxA, { carrier: "Acme", policyNumber: "P-secret", kind: "auto" }).result.policy;
    const c = call("claim-file", ctxA, { carrier: "Acme", description: "Secret claim" }).result.claim;
    const sumB = call("folder-summary", ctxB, {}).result;
    assert.equal(sumB.counts.policies, 0);
    assert.equal(sumB.counts.claims, 0);
    assert.equal(call("policy-detail", ctxB, { id: p.id }).ok, false);
    assert.equal(call("policy-update", ctxB, { id: p.id, carrier: "Hijack" }).ok, false);
    assert.equal(call("claim-update", ctxB, { id: c.id, status: "paid" }).ok, false);
    assert.equal(call("policy-document-add", ctxB, { policyId: p.id, title: "Hijack" }).ok, false);
    assert.equal(call("reminder-create", ctxB, { title: "Hijack", policyId: p.id }).ok, false);
  });
  it("renewals-due countdown matches its date and excludes unrecorded dates", () => {
    call("policy-add", ctxA, { carrier: "Acme", policyNumber: "P-soon", kind: "auto", effectiveDate: dayStr(-350), renewalDate: dayStr(10) });
    call("policy-add", ctxA, { carrier: "Acme", policyNumber: "P-nodate", kind: "home" });
    const due = call("renewals-due", ctxA, {}).result.due;
    assert.equal(due.length, 1);
    assert.equal(due[0].daysUntil, 10);
    assert.equal(due[0].renewalDate, dayStr(10));
  });
});
