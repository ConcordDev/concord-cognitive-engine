// Government Town Clerk's Vault hardening pins (lens 23/50).
// Signed-out/anon privacy, strict no-coercion inputs, terminal
// transitions, external plain errors, bench honesty, import
// allowlist, export secret strip, refund only on Stripe proof.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerGovernmentActions from "../domains/government.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}, artifact = null) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`government.${name} not registered`);
  return await fn(ctx, artifact || { id: "x", title: "T", data: input?.data || {}, meta: {} }, input);
}
before(() => { registerGovernmentActions(registerLensAction); });
let priorFetch; let priorKeys;
beforeEach(() => {
  globalThis._concordSTATE = {}; delete globalThis.__concordLensActions;
  priorFetch = globalThis.fetch;
  priorKeys = [process.env.CONGRESS_GOV_API_KEY, process.env.GOOGLE_CIVIC_API_KEY,
    process.env.DATA_GOV_API_KEY, process.env.STRIPE_SECRET_KEY];
  delete process.env.CONGRESS_GOV_API_KEY; delete process.env.GOOGLE_CIVIC_API_KEY;
  delete process.env.DATA_GOV_API_KEY; delete process.env.STRIPE_SECRET_KEY;
});
afterEach(() => {
  globalThis.fetch = priorFetch;
  [process.env.CONGRESS_GOV_API_KEY, process.env.GOOGLE_CIVIC_API_KEY,
    process.env.DATA_GOV_API_KEY, process.env.STRIPE_SECRET_KEY] = priorKeys;
  for (const k of ["CONGRESS_GOV_API_KEY", "GOOGLE_CIVIC_API_KEY", "DATA_GOV_API_KEY", "STRIPE_SECRET_KEY"]) {
    if (process.env[k] === undefined) delete process.env[k];
  }
});
const A = { actor: { userId: "vault-a" }, userId: "vault-a" };
const ANON = { actor: { userId: "anon" }, userId: "anon" };
const GUEST = { actor: {}, userId: null };

describe("government vault hardening", () => {
  it("anon/guest identity never reads legacy anon bucket, board or export", async () => {
    globalThis._concordSTATE = {
      governmentLens: {
        departments: new Map([["anon", [{ id: "d1", name: "Legacy TEST", email: "l@example.com" }]]]),
        voterRegistrations: new Map([["anon", { status: "submitted", stateCode: "NY",
          fullName: "Legacy TEST", residentialAddress: "1 TEST Way", dateOfBirth: "1990-01-01" }]]),
      },
      govLens: { foiaRequests: new Map([["anon", [{ id: "f1", agency: "A", subject: "S", body: "B" }]]]) },
    };
    for (const ctx of [ANON, GUEST]) {
      const board = (await call("vault-board", ctx)).result;
      assert.equal(board.viewer.signedIn, false);
      assert.equal(board.register.length, 0);
      assert.equal(board.departments.length, 0);
      assert.equal((await call("vault-export", ctx)).ok, false);
      assert.equal((await call("departments-list", ctx)).result.departments.length, 0);
      assert.equal((await call("foia-list", ctx)).result.requests.length, 0);
      assert.equal((await call("voter-registration-status", ctx)).result.registration, null);
      assert.equal((await call("dashboard-summary", ctx)).result.departmentCount, 0);
      assert.equal((await call("payments-list", ctx)).result.payments.length, 0);
      assert.equal((await call("vault-calendar", ctx, { meetingId: "m1" })).ok, false);
      assert.equal((await call("notifications-emit", ctx,
        { subjectKind: "permit", subjectId: "p1", message: "fake" })).ok, false);
      assert.equal((await call("documents-sign", ctx,
        { id: "d1", signerName: "Ana", signerEmail: "a@example.com", typedSignature: "Ana" })).ok, false);
    }
  });

  it("strict coords/enums/dates/amounts refuse coercion, nothing stored", async () => {
    for (const p of [
      { category: "pothole", description: "P", lat: "", lng: "" },
      { category: "pothole", description: "P", lat: 91, lng: 0 },
      { category: "pothole", description: "P", lat: 0, lng: -181 },
      { category: "pothole", description: "P", lat: "41.7abc", lng: 0 },
      { category: "pothole", description: "P", lat: 1, lng: 2, priority: "bogus" },
      { category: "pothole", description: 42, lat: 1, lng: 2 },
    ]) assert.equal((await call("service-requests-create", A, p)).ok, false, JSON.stringify(p));
    assert.equal((await call("service-requests-list", A)).result.total, 0);
    assert.equal((await call("meetings-schedule", A,
      { title: "M", body: "city_council", scheduledAt: "2026-02-30T10:00:00Z" })).ok, false);
    assert.equal((await call("meetings-schedule", A,
      { title: "M", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z", agenda: [123] })).ok, false);
    assert.equal((await call("assets-add", A,
      { kind: "sign", label: "L", lat: 999, lng: 0 })).ok, false);
    assert.equal((await call("assets-add", A,
      { kind: "sign", label: "L", lat: 1, lng: 2, condition: "bogus" })).ok, false);
    assert.equal((await call("documents-publish", A,
      { title: "D", category: "policy", bodyText: "B", requiresSignature: "false" })).ok, false);
    assert.equal((await call("voter-registration-submit", A,
      { fullName: "A", residentialAddress: "1 Way", dateOfBirth: "1990-02-30", stateCode: "NY" })).ok, false);
    assert.equal((await call("voter-registration-submit", A,
      { fullName: "A", residentialAddress: "1 Way", dateOfBirth: "1990-01-01", stateCode: "XX" })).ok, false);
    assert.equal((await call("fines-create", A,
      { payerName: "A", reason: "R", amountUsd: "40abc" })).ok, false);
    assert.equal((await call("permits-apply", A,
      { applicantName: "A", applicantEmail: "a@example.com", kind: "fence", feeUsd: -1 })).ok, false);
  });

  it("terminal transitions refuse; closed SR, issued/denied permit, completed inspection", async () => {
    const sr = (await call("service-requests-create", A,
      { category: "pothole", description: "P", lat: 1, lng: 2 })).result.request;
    await call("service-requests-update-status", A, { id: sr.id, status: "closed_resolved" });
    assert.equal((await call("service-requests-update-status", A,
      { id: sr.id, status: "submitted" })).ok, false, "closed SR does not reopen");
    const dept = (await call("departments-add", A, { name: "Roads TEST" })).result.department;
    assert.equal((await call("departments-add", A, { name: "roads test" })).ok, false, "duplicate dept");
    assert.equal((await call("service-requests-assign", A,
      { id: sr.id, departmentId: dept.id })).ok, false, "closed SR not assignable");
    await call("routing-rules-set", A, { category: "pothole", departmentId: dept.id });
    await call("departments-delete", A, { id: dept.id });
    const sr2 = (await call("service-requests-create", A,
      { category: "pothole", description: "P2", lat: 1, lng: 2 })).result.request;
    assert.equal(sr2.assignedDepartmentId, null, "deleted dept rule does not auto-assign");
    assert.equal(sr2.status, "submitted");

    const permit = (await call("permits-apply", A,
      { applicantName: "Ana", applicantEmail: "a@example.com", kind: "fence", feeUsd: 25 })).result.permit;
    assert.equal((await call("inspections-schedule", A,
      { permitId: permit.id, kind: "framing", date: "2026-02-30" })).ok, false);
    const insp = (await call("inspections-schedule", A,
      { permitId: permit.id, kind: "framing", date: "2027-01-02" })).result.inspection;
    await call("inspections-complete", A, { id: insp.id, result: "pass" });
    assert.equal((await call("inspections-complete", A,
      { id: insp.id, result: "fail" })).ok, false, "completed inspection does not flip");
    await call("permits-pay-fee", A, { id: permit.id, method: "offline" });
    await call("permits-approve", A, { id: permit.id });
    assert.equal((await call("permits-approve", A, { id: permit.id })).ok, false);
    assert.equal((await call("permits-issue", A, { id: permit.id, validForDays: "abc" })).ok, false);
    await call("permits-issue", A, { id: permit.id, validForDays: 30 });
    assert.equal((await call("permits-deny", A, { id: permit.id, reason: "no" })).ok, false,
      "issued permit cannot be denied after");
    assert.equal((await call("permits-cancel", A, { id: permit.id })).ok, false);
  });

  it("document sign validates email and refuses duplicate signer", async () => {
    const doc = (await call("documents-publish", A,
      { title: "D", category: "policy", bodyText: "B" })).result.document;
    assert.equal((await call("documents-sign", A,
      { id: doc.id, signerName: "Ana", signerEmail: "not-email", typedSignature: "Ana" })).ok, false);
    assert.equal((await call("documents-sign", A,
      { id: doc.id, signerName: "Ana", signerEmail: "a@example.com", typedSignature: "Ana" })).ok, true);
    assert.equal((await call("documents-sign", A,
      { id: doc.id, signerName: "Ana", signerEmail: "a@example.com", typedSignature: "Ana" })).ok, false);
  });

  it("external inputs strict before network; errors plain, no env/IP leak", async () => {
    globalThis.fetch = async () => { throw new Error("Hostname x resolves to private IP 10.0.0.9"); };
    const cases = [
      ["representatives-find", { state: "XX" }],
      ["bills-list", { limit: "abc" }],
      ["bills-list", { limit: 0 }],
      ["bills-list", { congress: 9999 }],
      ["alerts-current", { lat: 999, lng: 999 }],
      ["alerts-current", { lat: "", lng: "" }],
      ["budget-breakdown", { scope: "bogus", year: 2025 }],
      ["budget-breakdown", { scope: "federal", year: "abc" }],
      ["budget-breakdown", { scope: "federal", year: 2026.5 }],
      ["elections-upcoming", { stateCode: "XX" }],
      ["polling-place-lookup", { address: "1 Way", electionId: "../../etc" }],
      ["open-data-search", { query: "" }],
    ];
    for (const [name, p] of cases) {
      const r = await call(name, A, p);
      assert.equal(r.ok, false, `${name} ${JSON.stringify(p)} -> ${JSON.stringify(r)}`);
      assert.doesNotMatch(JSON.stringify(r), /API_KEY|env var|10\.0\.0\.9|private IP/);
    }
    const alerts = await call("alerts-current", A, { lat: 41.7, lng: -73.9 });
    assert.equal(alerts.ok, false);
    assert.doesNotMatch(JSON.stringify(alerts), /10\.0\.0\.9|private IP|hostname/i);
    const reps = await call("representatives-find", A, { state: "NY" });
    assert.equal(reps.ok, false);
    assert.doesNotMatch(JSON.stringify(reps), /API_KEY|env var/);
  });

  it("bench calculators refuse fabricated defaults and invalid inputs", async () => {
    const art = (data) => ({ id: "x", title: "T", data, meta: {} });
    const bad = [
      ["permitTimeline", { applicationDate: "2026-02-30", approvalDate: "2026-01-01", type: "building" }],
      ["permitTimeline", { applicationDate: "2026-02-01", approvalDate: "2026-01-01", type: "building" }],
      ["permitTimeline", { type: "bogus" }],
      ["violationEscalation", { complianceDeadline: "garbage" }],
      ["violationEscalation", { severity: "bogus" }],
      ["resourceStaging", { zones: [{ id: "z", population: "abc" }], resources: [] }],
      ["resourceStaging", { zones: [{ id: "z", population: 10, riskLevel: "bogus" }], resources: [] }],
      ["retentionCheck", { retentionYears: "abc", date: "2020-01-01" }],
      ["retentionCheck", { retentionYears: 7, date: "garbage" }],
      ["budget_report", { budget: "abc", spent: 1 }],
      ["budget_report", { budget: 100, spent: -1 }],
      ["citizen_impact_report", { affectedPopulation: "abc" }],
      ["citizen_impact_report", { affectedPopulation: -5 }],
      ["docket_report", { hearings: [{ date: "garbage" }] }],
      ["fee_collection_status", { feesCollected: "abc", feesOwed: 1 }],
      ["fee_collection_status", { feesCollected: 0, feesOwed: -5 }],
      ["fine_calculation", {}],
      ["fine_calculation", { baseFine: -100, violationCount: 1 }],
      ["fine_calculation", { baseFine: 100, violationCount: "abc" }],
      ["milestone_update", { milestones: ["a"], currentMilestone: 99 }],
      ["milestone_update", { milestones: ["a"], currentMilestone: "abc" }],
      ["permit_fee_estimate", { valuation: -1, type: "building" }],
      ["permit_fee_estimate", { valuation: 1000, type: "bogus" }],
      ["permit_inspection_schedule", { stage: "bogus" }],
      ["schedule_hearing", { caseType: "bogus" }],
    ];
    for (const [name, data] of bad) {
      const r = await call(name, A, {}, art(data));
      assert.equal(r.ok, false, `${name} ${JSON.stringify(data)} -> ${JSON.stringify(r)}`);
    }
    const final = await call("permit_inspection_schedule", A, {}, art({ stage: "final" }));
    assert.equal(final.ok, true);
    assert.equal(final.result.nextInspection, null, "final stage does not wrap to footing");
    const red = await call("redaction_review", A, {}, art({}));
    assert.equal(red.result.status, "unchecked", "empty record is not cleared");
    const exp = await call("export_record", A, {}, art(
      { caseNumber: "A-1", ssn: "123-45-6789", email: "a@example.com", note: "call 555-010-1234" }));
    assert.doesNotMatch(exp.result.content, /123-45-6789|a@example\.com|OFFICIAL RECORD/);
    assert.match(exp.result.content, /practice/i);
    const dash = await call("dashboard-summary", A);
    assert.equal(dash.result.avgResolutionDays, null, "no resolved SRs is not 0 days");
  });

  it("import allowlists fields, validates rows, refuses silent cap; export strips legacy extras", async () => {
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      departments: [{ name: "D1", email: "secret@example.com", categories: "bogus", extraSecret: "LEAK" }],
      serviceRequests: [{ description: "SR", referenceNumber: "SR-1", category: "pothole",
        status: "closed_resolved", lat: 1, lng: 2, reporterName: "Ana", extraSecret: "LEAK" }],
      permits: [{ recordNumber: "PMT-1", kind: "fence", status: "issued", paid: true,
        feeUsd: -5, applicantName: "Ana", extraSecret: "LEAK" }],
      fines: [{ reason: "F", caseNumber: "C1", amountUsd: -10, paid: true, payerName: "Ana" }],
      meetings: [{ title: "M", body: "city_council", scheduledAt: "garbage",
        status: "minutes_published", minutes: "fake" }],
      documents: [{ title: "Doc", bodyText: "B", category: "bogus",
        signatures: [{ signerName: "Ana", signerEmail: "a@example.com", fingerprint: "sig-fake" }] }],
      assets: [{ kind: "bogus", label: "L", lat: 999, lng: 999 }],
      advocacy: [{ billId: "HR1", stance: "bogus", channel: "bogus", message: "m" }],
      foia: [{ subject: "S", agency: "A", body: "B", status: "submitted", extraSecret: "LEAK" }],
      routingRules: [{ category: "bogus", departmentName: "D1" }],
      inspections: [],
    } };
    const r = await call("vault-import", A, { content: JSON.stringify(payload) });
    assert.equal(r.ok, true, JSON.stringify(r));
    const board = (await call("vault-board", A)).result;
    assert.doesNotMatch(JSON.stringify(board), /LEAK|secret@example\.com|a@example\.com/);
    assert.equal(board.permits.length, 0, "negative-fee issued permit row refused");
    assert.equal(board.fines.length, 0);
    assert.equal(board.meetings.length, 0);
    assert.equal(board.assets.length, 0);
    assert.equal(board.advocacy.length, 0);
    assert.equal(board.documents.length, 0);
    const ex = await call("vault-export", A);
    assert.doesNotMatch(ex.result.content, /LEAK|secret@example\.com/);
    const big = { kind: "concord-townclerk-vault", version: 1, records: {
      departments: Array.from({ length: 501 }, (_, i) => ({ name: `Dept${i}` })) } };
    assert.equal((await call("vault-import", A, { content: JSON.stringify(big) })).ok, false,
      "over-cap section refuses, never silently truncates");
    assert.equal((await call("vault-import", A,
      { content: JSON.stringify({ kind: "concord-townclerk-vault", records: { departments: "nope" } }) })).ok,
      false, "non-array section refuses");
    // Legacy row with extra secret field already in state: board/export strip it.
    globalThis._concordSTATE.governmentLens.serviceRequests.get("vault-a")
      .push({ id: "sr_legacy", referenceNumber: "SR-LEG", category: "pothole",
        description: "Legacy", status: "submitted", lat: 1, lng: 2,
        reporterEmail: "legacy@example.com", extraSecret: "LEAKLEGACY", createdAt: new Date().toISOString() });
    const board2 = (await call("vault-board", A)).result;
    assert.doesNotMatch(JSON.stringify(board2), /LEAKLEGACY|legacy@example\.com/);
    const ex2 = await call("vault-export", A);
    assert.doesNotMatch(ex2.result.content, /LEAKLEGACY|legacy@example\.com/);
  });

  it("refund marks refunded only after Stripe refund proof; duplicate checkout refused", async () => {
    const permit = (await call("permits-apply", A,
      { applicantName: "Ana", applicantEmail: "a@example.com", kind: "fence", feeUsd: 25 })).result.permit;
    const co = await call("payments-checkout", A, { kind: "permit", refId: permit.id });
    assert.equal(co.ok, true);
    assert.equal((await call("payments-checkout", A,
      { kind: "permit", refId: permit.id })).ok, false, "second pending checkout refused");
    // Legacy succeeded payment with no PaymentIntent: no fake refund.
    globalThis._concordSTATE.governmentLens.payments.get("vault-a")
      .push({ id: "pay_legacy", kind: "permit", refId: permit.id, amountUsd: 25, status: "succeeded" });
    const legacy = await call("payments-refund", A, { paymentId: "pay_legacy" });
    assert.equal(legacy.ok, false);
    assert.equal((await call("payments-list", A)).result.payments
      .find((p) => p.id === "pay_legacy").status, "succeeded");
    // With PI + Stripe refund success proof it refunds.
    const pay = globalThis._concordSTATE.governmentLens.payments.get("vault-a")
      .find((p) => p.id === co.result.payment.id);
    pay.status = "succeeded"; pay.stripePaymentIntentId = "pi_test123";
    process.env.STRIPE_SECRET_KEY = "sk_test_vault";
    let refundBody = "";
    globalThis.fetch = async (url, opts) => {
      assert.match(String(url), /api\.stripe\.com\/v1\/refunds/);
      refundBody = String(opts?.body || "");
      return { ok: true, json: async () => ({ id: "re_test123", status: "succeeded" }) };
    };
    const refunded = await call("payments-refund", A, { paymentId: pay.id, reason: "duplicate" });
    assert.equal(refunded.ok, true, JSON.stringify(refunded));
    assert.equal(refunded.result.payment.status, "refunded");
    assert.match(refundBody, /payment_intent=pi_test123/);
  });
});
