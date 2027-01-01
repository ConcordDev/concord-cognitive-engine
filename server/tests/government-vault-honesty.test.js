// Government The Town Clerk's Vault honesty pins (approved concept, 2026-12-22). Practice space: nothing filed with any
// agency; register stamps derive from real record status; counts
// reconcile; export strips contact/payment secrets; import dedupes.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerGovernmentActions from "../domains/government.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`government.${name} not registered`);
  return await fn(ctx, { id: null, domain: "government", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerGovernmentActions(registerLensAction); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });
const A = { actor: { userId: "vault-a", username: "Ana TEST" }, userId: "vault-a" };
const B = { actor: { userId: "vault-b", username: "Ben TEST" }, userId: "vault-b" };
const ANON = { actor: {}, userId: null };

async function seed(ctx = A) {
  const dept = (await call("departments-add", ctx, { name: "Roads TEST", shortCode: "RD" })).result.department;
  await call("routing-rules-set", ctx, { category: "pothole", departmentId: dept.id });
  const sr1 = (await call("service-requests-create", ctx, { category: "pothole",
    description: "Pothole TEST Elm", lat: 41.7, lng: -73.93, address: "Elm TEST",
    reporterEmail: "ana@example.com" })).result.request;
  const sr2 = (await call("service-requests-create", ctx, { category: "noise_complaint",
    description: "Noise TEST", lat: 41.7, lng: -73.93 })).result.request;
  await call("service-requests-update-status", ctx, { id: sr2.id, status: "needs_more_info", note: "Which unit?" });
  const permit = (await call("permits-apply", ctx, { applicantName: "Ana TEST",
    applicantEmail: "ana@example.com", applicantPhone: "555-0100", kind: "fence",
    description: "Fence TEST side yard", siteAddress: "1 TEST Way", feeUsd: 25 })).result.permit;
  const foia = (await call("foia-create", ctx, { agency: "Town TEST", subject: "Minutes TEST",
    body: "Please share TEST minutes." })).result.request;
  const fine = (await call("fines-create", ctx, { payerName: "Ana TEST", reason: "Parking TEST",
    amountUsd: 40, caseNumber: "CASE-TEST-1" })).result.fine;
  const meeting = (await call("meetings-schedule", ctx, { title: "Council TEST",
    body: "city_council", scheduledAt: new Date(Date.now() + 86400000).toISOString(),
    location: "Hall TEST", agenda: ["Budget TEST"] })).result.meeting;
  const doc = (await call("documents-publish", ctx, { title: "Form TEST", category: "application_form",
    bodyText: "Practice form TEST body." })).result.document;
  await call("voter-registration-submit", ctx, { fullName: "Ana TEST",
    residentialAddress: "1 TEST Way", dateOfBirth: "1990-01-01", stateCode: "NY" });
  return { dept, sr1, sr2, permit, foia, fine, meeting, doc };
}

describe("government town clerk vault honesty", () => {
  it("board register stamps derive from status and counts reconcile; isolation; anon empty", async () => {
    const { sr1, permit } = await seed();
    assert.equal(sr1.status, "assigned", "routing rule auto-assigns");
    const board = (await call("vault-board", A, {})).result;
    assert.equal(board.viewer.signedIn, true);
    assert.match(board.sandboxNote, /not an official government site/i);
    assert.match(board.sandboxNote, /nothing here is filed/i);
    const byKind = Object.fromEntries(board.register.map((e) => [e.kind + ":" + e.recordNo, e]));
    assert.equal(board.register.find((e) => e.kind === "service_request" && e.title.includes("Pothole")).stamp, "In review");
    assert.equal(board.register.find((e) => e.title.includes("Noise")).stamp, "Waiting on you");
    assert.equal(board.register.find((e) => e.kind === "permit").stamp, "Waiting on you",
      "applied + unpaid fee waits on the applicant, never In review");
    assert.equal(board.register.find((e) => e.kind === "foia").stamp, "Waiting on you");
    assert.match(board.register.find((e) => e.kind === "foia").subtitle, /draft/i);
    assert.equal(board.register.find((e) => e.kind === "fine").stamp, "Waiting on you");
    assert.equal(board.register.find((e) => e.kind === "document").stamp, "Waiting on you");
    const q = board.queue;
    assert.equal(q.received + q.inReview + q.waiting + q.closed, board.register.length,
      "queue stamps sum to register total");
    assert.equal(board.counts.register, board.register.length);
    assert.equal(board.counts.serviceRequests, 2);
    assert.equal(board.counts.permits, 1);
    assert.equal(board.books.caseFiles, board.register.length);
    assert.equal(board.books.requests311, 2);
    // Registration summary never carries DOB/address/name.
    assert.equal(board.registration.stateCode, "NY");
    assert.doesNotMatch(JSON.stringify(board.registration), /1990|TEST Way|Ana/);
    // Permit contact details stripped from board register detail.
    assert.doesNotMatch(JSON.stringify(board.register), /ana@example\.com|555-0100/);
    assert.ok(permit.recordNumber.startsWith("PMT-"));
    const boardB = (await call("vault-board", B, {})).result;
    assert.equal(boardB.register.length, 0, "other actor sees none of A's practice records");
    const anon = (await call("vault-board", ANON, {})).result;
    assert.equal(anon.viewer.signedIn, false);
    assert.equal(anon.register.length, 0);
    assert.equal(anon.counts.register, 0);
  });

  it("overdue inspection flag agrees with stamp; failed inspection flagged; paid permit moves to review", async () => {
    const { permit } = await seed();
    await call("permits-pay-fee", A, { id: permit.id, method: "offline" });
    let board = (await call("vault-board", A, {})).result;
    assert.equal(board.register.find((e) => e.kind === "permit").stamp, "In review",
      "offline fee recorded -> under review; no card charged claim");
    const insp = (await call("inspections-schedule", A, { permitId: permit.id, kind: "framing",
      date: "2020-01-02", inspectorName: "Insp TEST" })).result.inspection;
    board = (await call("vault-board", A, {})).result;
    const entry = board.register.find((e) => e.kind === "inspection");
    assert.equal(entry.overdue, true, "past scheduled inspection is overdue");
    assert.equal(entry.stamp, "In review", "overdue flag and stamp agree, not Closed");
    await call("inspections-complete", A, { id: insp.id, result: "fail", notes: "Rail TEST loose" });
    board = (await call("vault-board", A, {})).result;
    const done = board.register.find((e) => e.kind === "inspection");
    assert.equal(done.stamp, "Closed");
    assert.equal(done.overdue, false);
    assert.match(done.flag || "", /fail/i);
  });

  it("export is practice-copy aggregates/records without secrets; import dedupes", async () => {
    await seed();
    const ex = await call("vault-export", A, {});
    assert.equal(ex.ok, true, JSON.stringify(ex));
    const payload = JSON.parse(ex.result.content);
    assert.equal(payload.kind, "concord-townclerk-vault");
    assert.match(payload.provenance, /practice/i);
    assert.match(payload.provenance, /not filed/i);
    assert.doesNotMatch(ex.result.content, /ana@example\.com|555-0100|1990-01-01|stripe|client_secret/i);
    const first = await call("vault-import", B, { content: ex.result.content });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.ok(first.result.added >= 6, `added=${first.result.added}`);
    const second = await call("vault-import", B, { content: ex.result.content });
    assert.equal(second.result.added, 0, "same vault file twice adds nothing");
    assert.equal(second.result.deduped, true);
    const boardB = (await call("vault-board", B, {})).result;
    assert.equal(boardB.counts.serviceRequests, 2);
    assert.equal(boardB.counts.permits, 1);
    assert.equal(boardB.counts.foia, 1);
    const bad = await call("vault-import", B, { content: JSON.stringify({ kind: "nope" }) });
    assert.equal(bad.ok, false);
  });

  it("calendar hearing reminder confirmed once and deduped; unknown meeting refused", async () => {
    const { meeting } = await seed();
    let created = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create",
      async () => { created++; return { ok: true, result: { id: "ev1" } }; }]]);
    const c1 = await call("vault-calendar", A, { meetingId: meeting.id });
    assert.equal(c1.result.confirmed, true, JSON.stringify(c1));
    assert.equal(created, 1);
    const c2 = await call("vault-calendar", A, { meetingId: meeting.id });
    assert.equal(c2.result.deduped, true);
    assert.equal(created, 1);
    const bad = await call("vault-calendar", A, { meetingId: "mtg_missing" });
    assert.equal(bad.ok, false);
  });
});
