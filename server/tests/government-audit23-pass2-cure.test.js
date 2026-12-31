// Government AUDIT-23 pass-2 cure pins (lens 23/50, send-back
// 2026-12-28). Terminal inspection-complete + already-paid payment
// legs, import completed/pass stamp downgrade, export_record /
// redaction_review / docket PII formats, board/export javascript:
// URL scrub. Each pin fails on 4420c6bd5.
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
let priorKeys;
beforeEach(() => {
  globalThis._concordSTATE = {}; delete globalThis.__concordLensActions;
  priorKeys = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
});
afterEach(() => {
  if (priorKeys === undefined) delete process.env.STRIPE_SECRET_KEY;
  else process.env.STRIPE_SECRET_KEY = priorKeys;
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

describe("government AUDIT-23 pass-2 cure", () => {
  it("inspections-complete refuses denied/cancelled permits; issued final still completes", async () => {
    const mk = async () => (await call("permits-apply", A,
      { applicantName: "Ana", applicantEmail: "a@example.com", kind: "fence", feeUsd: 25 })).result.permit;
    for (const end of ["permits-deny", "permits-cancel"]) {
      const p = await mk();
      const insp = (await call("inspections-schedule", A,
        { permitId: p.id, kind: "framing", date: "2027-01-02" })).result.inspection;
      await call(end, A, { id: p.id, reason: "zoning" });
      const r = await call("inspections-complete", A, { id: insp.id, result: "pass" });
      assert.equal(r.ok, false, `${end} complete refused: ${JSON.stringify(r)}`);
      const now = (await call("inspections-list", A)).result.inspections
        .find((i) => i.id === insp.id);
      assert.equal(now.status, "scheduled", "refused complete must not mutate");
      assert.equal(now.result ?? null, null);
    }
    const p = await mk();
    await call("permits-pay-fee", A, { id: p.id, method: "offline" });
    await call("permits-approve", A, { id: p.id });
    await call("permits-issue", A, { id: p.id, validForDays: 30 });
    const insp = (await call("inspections-schedule", A,
      { permitId: p.id, kind: "final", date: "2027-01-02" })).result.inspection;
    const done = await call("inspections-complete", A, { id: insp.id, result: "pass" });
    assert.equal(done.ok, true, `issued final inspection completes: ${JSON.stringify(done)}`);
  });

  it("create-intent + confirm refuse already-paid permit/fine before any Stripe leg", async () => {
    const p = (await call("permits-apply", A,
      { applicantName: "Ana", applicantEmail: "a@example.com", kind: "fence", feeUsd: 25 })).result.permit;
    const co = (await call("payments-checkout", A, { kind: "permit", refId: p.id })).result.payment;
    await call("permits-pay-fee", A, { id: p.id, method: "offline" });
    const intent = await call("payments-create-intent", A, { paymentId: co.id });
    assert.equal(intent.ok, false);
    assert.match(intent.error, /already paid/i,
      `intent already-paid, not stripe_not_configured: ${JSON.stringify(intent)}`);
    const conf = await call("payments-confirm", A,
      { paymentId: co.id, paymentIntentId: "pi_test123" });
    assert.equal(conf.ok, false);
    assert.match(conf.error, /already paid/i, JSON.stringify(conf));
    bucket("fines").push({ id: "fine1", payerName: "Ana", reason: "R", amountUsd: 10,
      paid: true, paidAt: "2026-01-01T00:00:00Z" });
    bucket("payments").push({ id: "payfine", kind: "fine", refId: "fine1",
      amountUsd: 10, status: "pending" });
    const fineConf = await call("payments-confirm", A,
      { paymentId: "payfine", paymentIntentId: "pi_test123" });
    assert.equal(fineConf.ok, false);
    assert.match(fineConf.error, /already paid/i, JSON.stringify(fineConf));
    const fineIntent = await call("payments-create-intent", A, { paymentId: "payfine" });
    assert.equal(fineIntent.ok, false);
    assert.match(fineIntent.error, /already paid/i, JSON.stringify(fineIntent));
  });

  it("import completed/pass inspection downgrades; denied-permit inspection refused", async () => {
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      permits: [
        { id: "old1", recordNumber: "PMT-LIVE", kind: "fence", status: "applied",
          paid: false, feeUsd: 25, applicantName: "Ana" },
        { id: "old2", recordNumber: "PMT-DENIED", kind: "fence", status: "denied",
          paid: false, feeUsd: 25, applicantName: "Ana",
          deniedAt: "2026-01-01T00:00:00Z", denialReason: "z" },
        { id: "old3", recordNumber: "PMT-REVIEW", kind: "fence", status: "under_review",
          paid: true, feeUsd: 25, applicantName: "Ana",
          paidAt: "2026-01-01T00:00:00Z" },
      ],
      inspections: [
        { permitId: "old1", kind: "final", date: "2027-01-02", status: "completed",
          result: "pass", completedAt: "2026-01-03T00:00:00Z",
          inspectorName: "Forged Inspector" },
        { permitId: "old2", kind: "final", date: "2027-01-03", status: "completed",
          result: "pass", completedAt: "2026-01-03T00:00:00Z" },
        { permitId: "old2", kind: "framing", date: "2027-01-04", status: "scheduled" },
      ],
    } };
    const r = await call("vault-import", A, { content: JSON.stringify(payload) });
    assert.equal(r.ok, true, JSON.stringify(r));
    const board = (await call("vault-board", A)).result;
    assert.equal(board.inspections.length, 1,
      `denied-permit inspections refused: ${JSON.stringify(board.inspections)}`);
    const insp = board.inspections[0];
    assert.equal(insp.status, "scheduled", "completed stamp never imports");
    assert.equal(insp.result ?? null, null, "pass stamp never imports");
    assert.equal(insp.completedAt ?? null, null);
    assert.doesNotMatch(JSON.stringify(board), /Forged Inspector/);
    const review = board.permits.find((p) => p.recordNumber === "PMT-REVIEW");
    assert.equal(review.status, "applied", "under_review progress stamp never imports");
    assert.equal(review.paid, false);
    assert.ok(r.result.downgraded >= 1, `downgraded=${r.result.downgraded}`);
    assert.match(r.result.note, /downgrad/i);
  });

  it("export_record scrubs title, spaced/grouped PII formats, widened key classes", async () => {
    const cases = [
      ["title SSN", { id: "r", title: "Case 123-45-6789", meta: {}, data: { caseNumber: "A1" } }, /123-45-6789/],
      ["title email", { id: "r", title: "Contact a@example.com", meta: {}, data: { caseNumber: "A1" } }, /a@example\.com/],
      ["spaced SSN", { notes: "SSN 123 45 6789" }, /123 45 6789/],
      ["dashed card", { notes: "card 4111-1111-1111-1111" }, /4111-1111/],
      ["spaced card", { notes: "card 4111 1111 1111 1111" }, /4111 1111/],
      ["phone", { notes: "call 555-010-9999" }, /555-010-9999/],
      ["unlabelled ISO DOB", { notes: "resident 1990-05-01 on file" }, /1990-05-01/],
      ["born month-name DOB", { notes: "born May 1, 1990" }, /May 1, 1990/],
      ["key pwd", { pwd: "LEAK-pwd" }, /LEAK-pwd/],
      ["key cvv", { cvv: "LEAK-cvv" }, /LEAK-cvv/],
      ["key iban", { iban: "LEAK-iban" }, /LEAK-iban/],
      ["key ein", { ein: "LEAK-ein" }, /LEAK-ein/],
      ["key cell", { cell: "555-010-1111" }, /555-010-1111/],
      ["key telephone", { telephone: "555-010-2222" }, /555-010-2222/],
      ["key sshKey", { sshKey: "LEAK-ssh" }, /LEAK-ssh/],
      ["key seedPhrase", { seedPhrase: "LEAK-seed" }, /LEAK-seed/],
      ["key otp", { otp: "LEAK-otp" }, /LEAK-otp/],
      ["key contact", { contact: "555-010-3333" }, /555-010-3333/],
    ];
    for (const [name, artOrData, pat] of cases) {
      const art = artOrData.data ? artOrData
        : { id: "r", title: "R", meta: {}, data: { caseNumber: "A1", ...artOrData } };
      const r = await call("export_record", A, {}, art);
      assert.equal(r.ok, true, name);
      assert.doesNotMatch(r.result.content, pat, `${name} withheld from content`);
      assert.doesNotMatch(JSON.stringify(r.result), pat, `${name} withheld everywhere`);
      assert.ok(r.result.withheldSensitiveFields >= 1, `${name} counted withheld`);
    }
    // Guard rails: recent record dates + contactedAt/cancelledAt keys
    // (token look-alikes of contact/cell) still export.
    const okExp = await call("export_record", A, {}, { id: "r9", title: "Record", meta: {},
      data: { caseNumber: "A-9", submittedAt: "2026-01-15",
        contactedAt: "2026-01-16", cancelledAt: "2026-01-17" } });
    assert.match(okExp.result.content, /submittedAt: 2026-01-15/);
    assert.match(okExp.result.content, /contactedAt: 2026-01-16/);
    assert.match(okExp.result.content, /cancelledAt: 2026-01-17/);
  });

  it("redaction_review recurses nested keys and scans every string field", async () => {
    const cases = [
      ["nested apiSecret", { nested: { apiSecret: "x" }, content: "hello" }],
      ["summary SSN", { summary: "SSN 123-45-6789" }],
      ["title-field SSN", { title: "SSN 123-45-6789", content: "hello" }],
      ["phone in content", { content: "call 555-010-9999" }],
      ["dashed card in content", { content: "card 4111-1111-1111-1111" }],
      ["spaced SSN in content", { content: "SSN 123 45 6789" }],
      ["key pwd", { pwd: "x", content: "hello" }],
      ["key iban", { iban: "x", content: "hello" }],
      ["nested array phone", { parties: [{ note: "call 555-010-9999" }] }],
    ];
    for (const [name, data] of cases) {
      const r = await call("redaction_review", A, {},
        { id: "r", title: "Doc", meta: {}, data });
      assert.equal(r.result.status, "needs_redaction",
        `${name}: ${JSON.stringify(r.result)}`);
    }
    const nested = await call("redaction_review", A, {}, { id: "r", title: "Doc", meta: {},
      data: { nested: { apiSecret: "x" }, content: "hello" } });
    assert.ok(nested.result.sensitiveFields.some((f) => /apiSecret/.test(f)),
      JSON.stringify(nested.result));
    const clean = await call("redaction_review", A, {}, { id: "r", title: "Doc", meta: {},
      data: { content: "Public meeting was held at noon.", contactedAt: "2026-01-16" } });
    assert.equal(clean.result.status, "clean", JSON.stringify(clean.result));
    const empty = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {}, data: {} });
    assert.equal(empty.result.status, "unchecked");
  });

  it("docket_report scrubs sensitive free-text in projected hearing fields", async () => {
    const r = await call("docket_report", ANON, {}, { id: "c", title: "Case", meta: {},
      data: { caseId: "CV-1", status: "active",
        hearings: [{ date: "2027-02-01", type: "status",
          title: "mail party@example.com", location: "Room 4", status: "scheduled" }],
        parties: ["City"] } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.doesNotMatch(JSON.stringify(r), /party@example\.com/);
    assert.equal(r.result.hearings[0].location, "Room 4");
  });

  it("board/export scrub javascript: virtualUrl/fileUrl from legacy rows; https kept", async () => {
    bucket("meetings").push({ id: "m1", title: "M", body: "city_council",
      scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: "javascript:alert(2)",
      agenda: [], status: "scheduled" });
    bucket("meetings").push({ id: "m2", title: "M2", body: "city_council",
      scheduledAt: "2027-01-02T10:00:00Z", virtualUrl: "https://example.com/meet",
      agenda: [], status: "scheduled" });
    bucket("documents").push({ id: "doc1", title: "D", category: "policy", bodyText: "B",
      fileUrl: "javascript:alert(1)", requiresSignature: true, signatures: [] });
    bucket("documents").push({ id: "doc2", title: "D2", category: "policy", bodyText: "B",
      fileUrl: "https://example.com/doc.pdf", requiresSignature: true, signatures: [] });
    const board = (await call("vault-board", A)).result;
    const ex = await call("vault-export", A);
    for (const blob of [JSON.stringify(board), ex.result.content]) {
      assert.doesNotMatch(blob, /javascript:/i);
      assert.match(blob, /https:\/\/example\.com\/meet/);
      assert.match(blob, /https:\/\/example\.com\/doc\.pdf/);
    }
    assert.equal(board.meetings[0].virtualUrl ?? "", "");
    assert.equal(board.documents[0].fileUrl ?? "", "");
  });
});
