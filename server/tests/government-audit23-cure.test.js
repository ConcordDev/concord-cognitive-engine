// Government AUDIT-23 cure pins (lens 23/50, send-back 2026-12-28).
// Nested allowlist deep scrub, permits-issue atomicity, terminal
// permit bypass, anon bench purity + export denylist, import
// minting downgrade + bad-date refusal. Each pin fails on 8f94560b6.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerGovernmentActions from "../domains/government.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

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
  priorKeys = [process.env.CONGRESS_GOV_API_KEY, process.env.DATA_GOV_API_KEY,
    process.env.STRIPE_SECRET_KEY];
  delete process.env.CONGRESS_GOV_API_KEY; delete process.env.DATA_GOV_API_KEY;
  delete process.env.STRIPE_SECRET_KEY;
});
afterEach(() => {
  globalThis.fetch = priorFetch;
  __setPublicFetchTestTransport(null);
  [process.env.CONGRESS_GOV_API_KEY, process.env.DATA_GOV_API_KEY,
    process.env.STRIPE_SECRET_KEY] = priorKeys;
  for (const k of ["CONGRESS_GOV_API_KEY", "DATA_GOV_API_KEY", "STRIPE_SECRET_KEY"]) {
    if (process.env[k] === undefined) delete process.env[k];
  }
});
const A = { actor: { userId: "vault-a" }, userId: "vault-a" };
const ANON = { actor: { userId: "anon" }, userId: "anon" };
const bucket = (key) => {
  const s = globalThis._concordSTATE.governmentLens
    || (globalThis._concordSTATE.governmentLens = {});
  if (!s[key]) s[key] = new Map();
  if (!s[key].has("vault-a")) s[key].set("vault-a", []);
  return s[key].get("vault-a");
};

describe("government AUDIT-23 cure", () => {
  it("board/export deep-scrub nested arrays field-by-field", async () => {
    bucket("departments").push({ id: "d1", name: "Roads", shortCode: "DPW", head: "H",
      categories: ["pothole", { apiSecret: "LEAK-CAT" }, "bogus-cat", 42],
      email: "dept@example.com", createdAt: "2026-01-01T00:00:00Z" });
    bucket("serviceRequests").push({ id: "sr1", referenceNumber: "SR-1", category: "pothole",
      description: "P", lat: 1, lng: 2, address: "", status: "submitted", priority: "medium",
      createdAt: "2026-01-01T00:00:00Z",
      updates: [{ kind: "assigned", departmentId: "d1", departmentName: "Roads",
          at: "2026-01-02T00:00:00Z", reporterEmail: "r@example.com",
          apiSecret: "LEAK-UPD", dateOfBirth: "1990-01-01" },
        { kind: "in_progress", note: "crew dispatched", at: "2026-01-03T00:00:00Z" },
        "junk", { note: { nested: "LEAK-UPD2" } }] });
    bucket("permits").push({ id: "p1", recordNumber: "PMT-1", kind: "fence", description: "",
      applicantName: "Ana", siteAddress: "", feeUsd: 25, paid: false, status: "applied",
      inspectionIds: ["insp1", { secret: "LEAK-INSP" }, 7],
      submittedAt: "2026-01-01T00:00:00Z" });
    bucket("assets").push({ id: "a1", kind: "sign", label: "L", lat: 1, lng: 2,
      installedAt: null, lastInspectedAt: null, condition: "good",
      addedAt: "2026-01-01T00:00:00Z",
      maintenanceLog: [{ id: "m1", work: "repainted", crew: "Crew 2", condition: "fair",
        at: "2026-01-02T00:00:00Z", contactPhone: "555-010-9999", stripeSecret: "LEAK-MAINT" }] });
    bucket("meetings").push({ id: "mt1", title: "Council", body: "city_council",
      scheduledAt: "2027-01-01T10:00:00Z", location: "", virtualUrl: "",
      agenda: ["Budget", { secret: "LEAK-AGENDA" }, 9], minutes: "", status: "scheduled",
      createdAt: "2026-01-01T00:00:00Z" });
    bucket("documents").push({ id: "doc1", title: "Doc", category: "policy", bodyText: "B",
      fileUrl: "", requiresSignature: true, publishedAt: "2026-01-01T00:00:00Z",
      signatures: [null, { signerName: "Ana", signerEmail: "ana@example.com",
        signedAt: "2026-01-02T00:00:00Z", fingerprint: "sig-1234abcd", extra: "LEAK-SIG" }] });
    const board = (await call("vault-board", A)).result;
    const ex = await call("vault-export", A);
    for (const blob of [JSON.stringify(board), ex.result.content]) {
      assert.doesNotMatch(blob, /LEAK-|r@example\.com|dept@example\.com|ana@example\.com|1990-01-01|555-010-9999|bogus-cat/);
    }
    assert.deepEqual(board.departments[0].categories, ["pothole"]);
    assert.equal(board.serviceRequests[0].updates.length, 2);
    assert.equal(board.serviceRequests[0].updates[0].departmentName, "Roads");
    assert.equal(board.serviceRequests[0].updates[1].note, "crew dispatched");
    assert.deepEqual(board.permits[0].inspectionIds, ["insp1"]);
    assert.equal(board.assets[0].maintenanceLog[0].work, "repainted");
    assert.deepEqual(board.meetings[0].agenda, ["Budget"]);
    assert.equal(board.documents[0].signatures.length, 1);
    assert.equal(board.documents[0].signatures[0].signerName, "Ana");
  });

  it("permits-issue refused validForDays leaves permit approved; valid retry issues", async () => {
    const permit = (await call("permits-apply", A,
      { applicantName: "Ana", applicantEmail: "a@example.com", kind: "fence", feeUsd: 25 })).result.permit;
    await call("permits-pay-fee", A, { id: permit.id, method: "offline" });
    await call("permits-approve", A, { id: permit.id });
    for (const bad of ["bogus", 0, 3651, 1.5]) {
      assert.equal((await call("permits-issue", A, { id: permit.id, validForDays: bad })).ok, false);
      const now = (await call("permits-list", A)).result.permits.find((p) => p.id === permit.id);
      assert.equal(now.status, "approved", `refused issue (${bad}) must not mutate`);
      assert.equal(now.issuedAt, undefined);
      assert.equal(now.expiresAt, undefined);
    }
    const issued = await call("permits-issue", A, { id: permit.id, validForDays: 30 });
    assert.equal(issued.ok, true, JSON.stringify(issued));
    assert.equal(issued.result.permit.status, "issued");
    assert.ok(issued.result.permit.expiresAt);
  });

  it("terminal permit cannot checkout, confirm, create intent, or schedule inspection", async () => {
    const mk = async () => (await call("permits-apply", A,
      { applicantName: "Ana", applicantEmail: "a@example.com", kind: "fence", feeUsd: 25 })).result.permit;
    const denied = await mk();
    await call("permits-deny", A, { id: denied.id, reason: "zoning" });
    const cancelled = await mk();
    await call("permits-cancel", A, { id: cancelled.id });
    for (const p of [denied, cancelled]) {
      assert.equal((await call("payments-checkout", A, { kind: "permit", refId: p.id })).ok, false,
        `${p.status} checkout refused`);
      assert.equal((await call("inspections-schedule", A,
        { permitId: p.id, kind: "framing", date: "2027-01-02" })).ok, false,
        `${p.status} inspection refused`);
      // Seeded pending ledger row (created before denial): confirm + intent refuse.
      bucket("payments").push({ id: `pay_${p.status}`, kind: "permit", refId: p.id,
        amountUsd: 25, status: "pending", createdAt: new Date().toISOString() });
      assert.equal((await call("payments-confirm", A,
        { paymentId: `pay_${p.status}`, paymentIntentId: "pi_test123" })).ok, false,
        `${p.status} confirm refused`);
      assert.equal((await call("payments-create-intent", A,
        { paymentId: `pay_${p.status}` })).ok, false, `${p.status} intent refused`);
      const pay = bucket("payments").find((x) => x.id === `pay_${p.status}`);
      assert.equal(pay.status, "pending");
    }
    assert.equal((await call("inspections-list", A)).result.inspections.length, 0);
    // Issued-unpaid (legacy/imported anomaly): checkout refused explicitly.
    bucket("permits").push({ id: "p_issued_unpaid", recordNumber: "PMT-LEG", kind: "fence",
      feeUsd: 25, paid: false, status: "issued", inspectionIds: [],
      submittedAt: "2026-01-01T00:00:00Z" });
    assert.equal((await call("payments-checkout", A,
      { kind: "permit", refId: "p_issued_unpaid" })).ok, false, "issued checkout refused");
    // Inspection on an issued permit stays allowed (final inspection).
    assert.equal((await call("inspections-schedule", A,
      { permitId: "p_issued_unpaid", kind: "final", date: "2027-01-02" })).ok, true);
  });

  it("anon bench: violationEscalation pure, docket projected, export denylist widened", async () => {
    const art = { id: "v1", title: "Violation", meta: { status: "open" },
      data: { complianceDeadline: "2020-01-01", severity: "high" } };
    const before = JSON.stringify(art);
    const esc = await call("violationEscalation", ANON, {}, art);
    assert.equal(esc.ok, true);
    assert.equal(esc.result.escalated, true);
    assert.equal(esc.result.currentStatus, "escalated");
    assert.equal(JSON.stringify(art), before, "artifact must not mutate (anon or anyone)");

    const docket = await call("docket_report", ANON, {}, { id: "c1", title: "Case", meta: {},
      data: { caseId: "CV-1", status: "active",
        hearings: [{ date: "2027-02-01", type: "status", location: "Room 4",
          apiSecret: "LEAK-DOCKET", partyEmail: "party@example.com" }],
        parties: [{ name: "City", email: "city@example.com" }] } });
    assert.equal(docket.ok, true);
    assert.doesNotMatch(JSON.stringify(docket), /LEAK-DOCKET|party@example\.com|city@example\.com/);
    assert.equal(docket.result.hearings[0].date, "2027-02-01");
    assert.equal(docket.result.hearings[0].location, "Room 4");

    assert.equal((await call("export_record", ANON, {}, { id: "r0", title: "R", meta: {},
      data: { caseNumber: "A-0" } })).ok, false, "anon export_record stays write-shape refused");
    const exp = await call("export_record", A, {}, { id: "r1", title: "Record", meta: {},
      data: { caseNumber: "A-1", apiCredential: "LEAK-CRED", privateKey: "LEAK-KEY",
        mobile: "555-010-7777", passportNumber: "LEAK-PASS",
        notes: "SSN 123456789 DOB 1990-05-01 on file" } });
    assert.equal(exp.ok, true);
    assert.doesNotMatch(exp.result.content, /LEAK-|555-010-7777|123456789|1990-05-01/);
    assert.match(exp.result.content, /caseNumber: A-1/);
    assert.ok(exp.result.withheldSensitiveFields >= 5,
      `withheld=${exp.result.withheldSensitiveFields}`);

    const red = await call("redaction_review", A, {}, { id: "r2", title: "Doc", meta: {},
      data: { apiCredential: "x", privateKey: "y", mobile: "z", passportNumber: "w",
        content: "SSN 123456789 DOB 1990-05-01" } });
    assert.equal(red.result.status, "needs_redaction");
    assert.ok(red.result.sensitiveFields.length >= 4, JSON.stringify(red.result));
    assert.ok(red.result.inlinePiiMatches >= 2, JSON.stringify(red.result));
  });

  it("import downgrades paid/issued/approved/signed/minutes minting; bad dates + agenda cap refuse rows", async () => {
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      permits: [
        { recordNumber: "PMT-FORGE", kind: "fence", status: "issued", paid: true, feeUsd: 25,
          applicantName: "Ana", issuedAt: "2026-01-01T00:00:00Z", expiresAt: "2999-01-01T00:00:00Z",
          paidAt: "2026-01-01T00:00:00Z", approvedAt: "2026-01-01T00:00:00Z" },
        { recordNumber: "PMT-BADDATE", kind: "fence", status: "issued", paid: true, feeUsd: 25,
          applicantName: "Ana", issuedAt: "not-a-date" },
        { recordNumber: "PMT-BADPAID", kind: "fence", status: "applied", paid: true, feeUsd: 25,
          applicantName: "Ana", paidAt: "bogus" },
        { recordNumber: "PMT-DENIED", kind: "fence", status: "denied", paid: false, feeUsd: 25,
          applicantName: "Ana", deniedAt: "2026-01-01T00:00:00Z", denialReason: "zoning" },
      ],
      fines: [
        { reason: "F1", caseNumber: "C-FORGE", amountUsd: 40, paid: true, payerName: "Ana",
          paidAt: "2026-01-01T00:00:00Z", issuedAt: "2026-01-01T00:00:00Z" },
        { reason: "F2", caseNumber: "C-BAD", amountUsd: 40, paid: true, payerName: "Ana",
          paidAt: "bogus", issuedAt: "2026-01-01T00:00:00Z" },
      ],
      documents: [{ title: "Doc", bodyText: "B", category: "policy",
        signatures: [{ signerName: "Forged Name", signedAt: "2026-01-01T00:00:00Z",
          fingerprint: "sig-deadbeef" }] }],
      meetings: [
        { title: "M-forge", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
          status: "minutes_published", minutes: "fake minutes",
          minutesPublishedAt: "2026-01-01T00:00:00Z",
          agenda: Array.from({ length: 200 }, (_, i) => `item ${i}`) },
        { title: "M-minutes", body: "city_council", scheduledAt: "2027-02-01T10:00:00Z",
          status: "minutes_published", minutes: "draft minutes text",
          minutesPublishedAt: "2026-01-01T00:00:00Z", agenda: ["Budget"] },
        { title: "M-baddate", body: "city_council", scheduledAt: "2027-03-01T10:00:00Z",
          status: "scheduled", createdAt: "bogus" },
      ],
      inspections: [{ permitId: "nope", kind: "framing", date: "2027-01-02",
        status: "completed", result: "pass", completedAt: "bogus" }],
      assets: [{ kind: "sign", label: "L-bad", lat: 1, lng: 2, lastInspectedAt: "bogus" }],
    } };
    const r = await call("vault-import", A, { content: JSON.stringify(payload) });
    assert.equal(r.ok, true, JSON.stringify(r));
    const board = (await call("vault-board", A)).result;
    const forge = board.permits.find((p) => p.recordNumber === "PMT-FORGE");
    assert.ok(forge, "record content preserved, stamps downgraded");
    assert.equal(forge.status, "applied");
    assert.equal(forge.paid, false);
    assert.equal(forge.issuedAt ?? null, null);
    assert.equal(forge.expiresAt ?? null, null);
    assert.equal(board.permits.some((p) => p.recordNumber === "PMT-BADDATE"), false,
      "invalid issuedAt refuses the row");
    assert.equal(board.permits.some((p) => p.recordNumber === "PMT-BADPAID"), false,
      "invalid paidAt refuses the row");
    const denied = board.permits.find((p) => p.recordNumber === "PMT-DENIED");
    assert.equal(denied.status, "denied", "denied restores as-is (no privilege minted)");
    const fine = board.fines.find((f) => f.caseNumber === "C-FORGE");
    assert.equal(fine.paid, false);
    assert.equal(board.fines.some((f) => f.caseNumber === "C-BAD"), false);
    assert.equal(board.documents[0].signatures.length, 0, "unverifiable signatures dropped");
    assert.equal(board.meetings.some((m) => m.title === "M-forge"), false,
      "agenda over 50 refuses the row");
    const mtg = board.meetings.find((m) => m.title === "M-minutes");
    assert.equal(mtg.status, "scheduled", "minutes_published downgraded");
    assert.equal(mtg.minutesPublishedAt ?? null, null);
    assert.equal(board.meetings.some((m) => m.title === "M-baddate"), false);
    assert.equal(board.assets.length, 0, "invalid lastInspectedAt refuses the row");
    assert.ok(r.result.downgraded >= 3, `downgraded=${r.result.downgraded}`);
    assert.match(r.result.note, /downgrad/i);
  });

  it("open-data firstResourceUrl http(s) only; bills error names bills", async () => {
    process.env.DATA_GOV_API_KEY = "test-key";
    __setPublicFetchTestTransport(async () => ({ ok: true, json: async () => ({
      result: { count: 2, results: [
        { id: "a", name: "a", title: "A", organization: { title: "Org" }, notes: "",
          resources: [{ url: "javascript:alert(1)", format: "CSV" }] },
        { id: "b", name: "b", title: "B", organization: { title: "Org" }, notes: "",
          resources: [{ url: "https://example.com/b.csv", format: "CSV" }] },
      ] } }) }));
    const search = await call("open-data-search", A, { query: "parks" });
    assert.equal(search.ok, true, JSON.stringify(search));
    assert.equal(search.result.results[0].firstResourceUrl, null);
    assert.equal(search.result.results[1].firstResourceUrl, "https://example.com/b.csv");

    process.env.CONGRESS_GOV_API_KEY = "test-key";
    globalThis.fetch = async () => ({ ok: false, status: 403,
      json: async () => ({ error: { message: "bad key" } }) });
    const bills = await call("bills-list", A, {});
    assert.equal(bills.ok, false);
    assert.match(bills.error, /Bills lookup/);
    assert.doesNotMatch(bills.error, /Representatives/);
  });
});
