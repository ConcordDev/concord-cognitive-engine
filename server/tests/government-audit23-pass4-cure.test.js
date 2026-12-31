// Government AUDIT-23 pass-4 cure pins (lens 23/50, send-back
// 2026-12-28). Terminal allowlists (bogus-status legacy rows),
// import asset stamp + secret URLs, export/redaction PII formats,
// key classes and sensitive key-names, anon tally/bench scrub,
// query/fragment secret URLs with benign queries preserved.
// Each pin fails on d15c0fa73. Fixtures are fake examples only.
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
const GUEST = { actor: { userId: "guest" }, userId: "guest" };
const bucket = (key) => {
  const s = globalThis._concordSTATE.governmentLens
    || (globalThis._concordSTATE.governmentLens = {});
  if (!s[key]) s[key] = new Map();
  if (!s[key].has("vault-a")) s[key].set("vault-a", []);
  return s[key].get("vault-a");
};

describe("government AUDIT-23 pass-4 cure", () => {
  it("terminal allowlist: bogus-status permit/SR/meeting legs refuse, mutate nothing; live legs work", async () => {
    bucket("permits").push({ id: "pbogus", recordNumber: "PB", kind: "fence",
      feeUsd: 25, paid: false, status: "bogus_status", inspectionIds: [] });
    let r = await call("permits-pay-fee", A, { id: "pbogus", method: "offline" });
    assert.equal(r.ok, false, `pay-fee bogus refused: ${JSON.stringify(r)}`);
    assert.equal(bucket("permits")[0].paid, false);
    r = await call("payments-checkout", A, { kind: "permit", refId: "pbogus" });
    assert.equal(r.ok, false, `checkout bogus refused: ${JSON.stringify(r)}`);
    bucket("payments").push({ id: "paybogus", kind: "permit", refId: "pbogus",
      amountUsd: 25, status: "pending" });
    r = await call("payments-create-intent", A, { paymentId: "paybogus" });
    assert.equal(r.ok, false);
    assert.notEqual(r.error, "stripe_not_configured", `create-intent bogus pre-Stripe: ${JSON.stringify(r)}`);
    r = await call("payments-confirm", A, { paymentId: "paybogus", paymentIntentId: "pi_test123" });
    assert.equal(r.ok, false);
    assert.notEqual(r.error, "stripe_not_configured", `confirm bogus pre-Stripe: ${JSON.stringify(r)}`);
    r = await call("inspections-schedule", A, { permitId: "pbogus", kind: "final", date: "2027-01-02" });
    assert.equal(r.ok, false, `schedule bogus refused: ${JSON.stringify(r)}`);
    bucket("inspections").push({ id: "ibogus", permitId: "pbogus", kind: "final",
      date: "2027-01-02", status: "scheduled", result: null });
    r = await call("inspections-complete", A, { id: "ibogus", result: "pass" });
    assert.equal(r.ok, false, `complete bogus refused: ${JSON.stringify(r)}`);
    assert.equal(bucket("inspections")[0].result, null);
    r = await call("permits-cancel", A, { id: "pbogus" });
    assert.equal(r.ok, false, `cancel bogus refused: ${JSON.stringify(r)}`);
    assert.equal(bucket("permits")[0].status, "bogus_status");

    bucket("departments").push({ id: "dept1", name: "DPW", categories: [] });
    bucket("serviceRequests").push({ id: "srbogus", referenceNumber: "SR-B",
      category: "pothole", description: "x", status: "bogus_status", updates: [] });
    r = await call("service-requests-assign", A, { id: "srbogus", departmentId: "dept1" });
    assert.equal(r.ok, false, `SR assign bogus refused: ${JSON.stringify(r)}`);
    r = await call("service-requests-update-status", A,
      { id: "srbogus", status: "closed_resolved", note: "FORGED-CLOSE" });
    assert.equal(r.ok, false, `SR close bogus refused: ${JSON.stringify(r)}`);
    assert.equal(bucket("serviceRequests")[0].status, "bogus_status");
    assert.equal(bucket("serviceRequests")[0].resolution, undefined);

    bucket("meetings").push({ id: "mtgbogus", title: "M", body: "city_council",
      scheduledAt: "2027-01-01T10:00:00Z", status: "bogus_status", agenda: [], minutes: "" });
    r = await call("meetings-publish-minutes", A, { id: "mtgbogus", minutes: "FORGED" });
    assert.equal(r.ok, false, `publish bogus refused: ${JSON.stringify(r)}`);
    r = await call("meetings-set-agenda", A, { id: "mtgbogus", agenda: ["Budget"] });
    assert.equal(r.ok, false, `set-agenda bogus refused: ${JSON.stringify(r)}`);
    assert.equal(bucket("meetings")[0].status, "bogus_status");

    // Live legs: issued final inspection completes, scheduled meeting
    // publishes, open SR assigns/closes, pending fine reaches Stripe leg.
    bucket("permits").push({ id: "pissued", recordNumber: "PI", kind: "fence",
      feeUsd: 25, paid: true, status: "issued", inspectionIds: [] });
    bucket("inspections").push({ id: "iissued", permitId: "pissued", kind: "final",
      date: "2027-01-02", status: "scheduled", result: null });
    r = await call("inspections-complete", A, { id: "iissued", result: "pass", notes: "ok" });
    assert.equal(r.ok, true, `issued final completes: ${JSON.stringify(r)}`);
    bucket("meetings").push({ id: "mtgok", title: "M2", body: "city_council",
      scheduledAt: "2027-01-01T10:00:00Z", status: "scheduled", agenda: [], minutes: "" });
    r = await call("meetings-publish-minutes", A, { id: "mtgok", minutes: "Motion carried." });
    assert.equal(r.ok, true, `scheduled publishes: ${JSON.stringify(r)}`);
    bucket("serviceRequests").push({ id: "srok", referenceNumber: "SR-OK",
      category: "pothole", description: "x", status: "submitted", updates: [] });
    r = await call("service-requests-assign", A, { id: "srok", departmentId: "dept1" });
    assert.equal(r.ok, true, `open SR assigns: ${JSON.stringify(r)}`);
    bucket("fines").push({ id: "fine1", payerName: "Ana", reason: "R", amountUsd: 10, paid: false });
    bucket("payments").push({ id: "paylive", kind: "fine", refId: "fine1", amountUsd: 10, status: "pending" });
    r = await call("payments-create-intent", A, { paymentId: "paylive" });
    assert.equal(r.error, "stripe_not_configured", JSON.stringify(r));
  });

  it("import: asset inspection stamp cleared+downgraded; secret URLs/agenda never travel; benign kept", async () => {
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      assets: [{ kind: "hydrant", label: "H1", lat: 1, lng: 2, condition: "broken",
        installedAt: "2020-01-01T00:00:00Z", lastInspectedAt: "2026-01-01T00:00:00Z",
        maintenanceLog: [{ work: "FORGED-MAINT", crew: "X", at: "2026-01-01T00:00:00Z" }] }],
      meetings: [
        { title: "M-secret", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
          status: "scheduled", virtualUrl: "https://example.com/meet?token=LEAK-QUERY-TOKEN",
          agenda: ["Budget"] },
        { title: "M-agenda", body: "city_council", scheduledAt: "2027-01-02T10:00:00Z",
          status: "scheduled", virtualUrl: "https://example.com/meet?page=2",
          agenda: ["Budget", "https://example.com/x?api_key=LEAK-AGENDA-KEY", "java\tscript:alert(1)"] },
      ],
      documents: [{ title: "DocQ", bodyText: "B", category: "policy",
        fileUrl: "https://example.com/f.pdf?token=LEAK-DOC-TOKEN",
        signatures: [{ signerName: "F", fingerprint: "sig-x" }] }],
    } };
    const r = await call("vault-import", A, { content: JSON.stringify(payload) });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.ok(r.result.downgraded >= 1, `asset stamp counted downgraded: ${JSON.stringify(r.result)}`);
    const board = (await call("vault-board", A)).result;
    const ex = await call("vault-export", A);
    const blob = JSON.stringify(board) + ex.result.content;
    assert.ok(!board.assets[0]?.lastInspectedAt,
      `lastInspectedAt cleared: ${JSON.stringify(board.assets)}`);
    assert.ok(!/FORGED-MAINT|LEAK-QUERY-TOKEN|LEAK-AGENDA-KEY|LEAK-DOC-TOKEN/.test(blob),
      "secret URLs/maintenance never travel board+export");
    assert.ok(!/java\s*script\s*:/i.test(blob.replace(/\t/g, "")),
      `tab-obfuscated javascript withheld: ${JSON.stringify(board.meetings)}`);
    assert.match(blob, /page=2/, "benign query virtualUrl kept");
    assert.match(blob, /Budget/, "clean agenda kept");
  });

  it("export_record + redaction_review catch pass-4 PII/secret formats, keys, key-names; guard rails hold", async () => {
    const cases = [
      ["slash SSN", { notes: "SSN 123/45/6789" }, /123\/45\/6789/],
      ["13-digit Visa", { notes: "card 4111111111111" }, /4111111111111/],
      ["underscore card", { notes: "card 4111_1111_1111_1111" }, /4111_1111/],
      ["phone (555)010-9999", { notes: "call (555)010-9999" }, /\(555\)010-9999/],
      ["labelled DOB 2-digit year", { notes: "DOB 05/01/90" }, /05\/01\/90/],
      ["labelled DOB single-digit ISO", { notes: "born 1990-5-1" }, /1990-5-1/],
      ["labelled DOB compact", { notes: "DOB 19900501" }, /19900501/],
      ["AWS session key ASIA", { notes: "key ASIAIOSFODNN7EXAMPLE" }, /ASIAIOSFODNN7/],
      ["Basic auth value", { notes: "Authorization Basic dXNlcjpwYXNzd29yZA==" }, /dXNlcjpwYXNz/],
      ["GitLab token", { notes: "glpat-1234567890abcdefghij" }, /glpat-/],
      ["npm token", { notes: "npm_1234567890abcdefghijklmnopqrstuv" }, /npm_1234/],
      ["Google OAuth ya29", { notes: "ya29.EXAMPLEtokenvalue123456" }, /ya29\./],
      ["query-token URL in notes", { notes: "link https://example.com/x?token=LEAKQTOKEN123" }, /LEAKQTOKEN123/],
      ["key private", { private: "LEAK-private" }, /LEAK-private/],
      ["key accessKey", { accessKey: "LEAK-accesskey" }, /LEAK-accesskey/],
      ["key securityAnswer", { securityAnswer: "LEAK-secans" }, /LEAK-secans/],
      ["key backupCode", { backupCode: "LEAK-backup" }, /LEAK-backup/],
      ["key mfa", { mfa: "LEAK-mfa" }, /LEAK-mfa/],
      ["key diagnosis", { diagnosis: "LEAK-diag" }, /LEAK-diag/],
      ["key creditScore", { creditScore: "LEAK-credit" }, /LEAK-credit/],
      ["key taxReturn", { taxReturn: "LEAK-taxret" }, /LEAK-taxret/],
      ["key nationalId", { nationalId: "LEAK-natid" }, /LEAK-natid/],
      ["key voterId", { voterId: "LEAK-voterid" }, /LEAK-voterid/],
      ["key swiftCode", { swiftCode: "LEAK-swift" }, /LEAK-swift/],
      ["key healthRecord", { healthRecord: "LEAK-health" }, /LEAK-health/],
      ["key wage", { wage: "LEAK-wage" }, /LEAK-wage/],
    ];
    for (const [name, data, pat] of cases) {
      const exp = await call("export_record", A, {},
        { id: "r", title: "R", meta: {}, data: { caseNumber: "A1", ...data } });
      assert.ok(exp.ok && !pat.test(JSON.stringify(exp.result)),
        `export ${name} withheld: ${exp.result?.content}`);
      const rr = await call("redaction_review", A, {},
        { id: "r", title: "Doc", meta: {}, data });
      assert.equal(rr.result?.status, "needs_redaction",
        `redaction ${name}: ${JSON.stringify(rr.result)}`);
    }
    // Sensitive values as key NAMES never export or review clean,
    // and the flagged path must not echo the sensitive key itself.
    const exp = await call("export_record", A, {},
      { id: "r", title: "R", meta: {}, data: { "party@example.com": "x", "123-45-6789": "y", caseNumber: "A1" } });
    assert.ok(exp.ok && !/party@example\.com|123-45-6789/.test(JSON.stringify(exp.result)),
      `export key-names withheld: ${exp.result?.content}`);
    assert.match(exp.result.content, /caseNumber: A1/);
    const rr = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {}, data: { "party@example.com": "x" } });
    assert.equal(rr.result?.status, "needs_redaction", JSON.stringify(rr.result));
    assert.ok(!/party@example\.com/.test(JSON.stringify(rr.result)),
      `redaction path does not echo sensitive key: ${JSON.stringify(rr.result)}`);
    // Guard rails: look-alike keys + recent record dates stay clean.
    const clean = { contactedAt: "2026-01-01", cancelledAt: "2026-01-02",
      author: "Ana", notes: "meeting 2026-06-01 budget" };
    const cleanRr = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {}, data: clean });
    assert.equal(cleanRr.result?.status, "clean", `guard rails clean: ${JSON.stringify(cleanRr.result)}`);
    const cleanExp = await call("export_record", A, {},
      { id: "r", title: "Budget 2026", meta: {}, data: { category: "roads", contactedAt: "2026-01-01" } });
    assert.match(cleanExp.result.content, /roads/);
    assert.match(cleanExp.result.content, /2026-01-01/);
  });

  it("anon tally echo scrubbed; every anon bench action withholds pass-4 shapes", async () => {
    for (const ctx of [ANON, GUEST]) {
      const r = await call("advocacy-bill-tally", ctx, { billId: "party@example.com 123-45-6789" });
      assert.ok(!/party@example\.com|123-45-6789/.test(JSON.stringify(r)),
        `anon tally scrubbed: ${JSON.stringify(r)}`);
      const clean = await call("advocacy-bill-tally", ctx, { billId: "HR-4821" });
      assert.equal(clean.result.billId, "HR-4821", "clean billId kept");
    }
    const sensTitle = "Case 123/45/6789 https://example.com/x?token=LEAKBENCH123";
    const bench = [
      ["budget_report", { budget: 100, spent: 10,
        lineItems: [{ category: "x 123/45/6789", budgeted: 5, spent: 1 }] }],
      ["citizen_impact_report", { affectedPopulation: 5, impactAreas: ["123/45/6789"],
        citizenImpact: "call (555)010-9999" }],
      ["compliance_check", { requirements: [{ name: "SSN 123/45/6789", met: false }] }],
      ["fee_collection_status", { feesCollected: 1, feesOwed: 1 }],
      ["fine_calculation", { baseFine: 10, violationCount: 1 }],
      ["milestone_update", { milestones: ["mail 123/45/6789"], currentMilestone: 0 }],
      ["permit_inspection_schedule", { stage: "final" }],
      ["docket_report", { caseId: "123/45/6789", parties: ["123/45/6789"],
        hearings: [{ date: "2027-01-01", title: "123/45/6789" }] }],
      ["schedule_hearing", { caseType: "civil", parties: ["123/45/6789"], location: "123/45/6789" }],
    ];
    for (const [name, data] of bench) {
      const r = await call(name, ANON, {}, { id: "r", title: sensTitle, meta: {}, data });
      assert.ok(!/123\/45\/6789|LEAKBENCH123|\(555\)010-9999/.test(JSON.stringify(r)),
        `anon ${name} scrubbed: ${JSON.stringify(r).slice(0, 300)}`);
    }
  });

  it("query/fragment secret URLs withheld board/export + refused on write; benign query kept", async () => {
    const urls = [
      "https://example.com/meet?token=LEAKURL1",
      "https://example.com/meet?api_key=LEAKURL2",
      "https://example.com/meet#access_token=LEAKURL3",
      "https://example.com/meet?sig=LEAKURL4&expires=999",
      "https://example.com/ok?page=2",
      "https://example.com/ok",
    ];
    urls.forEach((u, i) => {
      bucket("meetings").push({ id: `m${i}`, title: `M${i}`, body: "city_council",
        scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: u,
        agenda: ["Budget", "https://example.com/x?token=LEAKAGENDA1", " javascript :alert(1)"],
        status: "scheduled" });
      bucket("documents").push({ id: `d${i}`, title: `D${i}`, category: "policy",
        bodyText: "B", fileUrl: u, signatures: [] });
    });
    const board = (await call("vault-board", A)).result;
    const ex = await call("vault-export", A);
    for (const [name, blob] of [["board", JSON.stringify(board)], ["export", ex.result.content]]) {
      assert.ok(!/LEAKURL[1-4]|LEAKAGENDA1/.test(blob), `${name} no query/fragment secrets`);
      assert.ok(!/javascript\s*:/i.test(blob), `${name} no spaced javascript agenda`);
      assert.match(blob, /https:\/\/example\.com\/ok/, `${name} plain https kept`);
      assert.match(blob, /page=2/, `${name} benign query kept`);
      assert.match(blob, /Budget/, `${name} clean agenda kept`);
    }
    let r = await call("meetings-schedule", A, { title: "M", body: "city_council",
      scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: "https://example.com/meet?token=LEAKW1" });
    assert.equal(r.ok, false, `meeting query-token refused: ${JSON.stringify(r)}`);
    r = await call("documents-publish", A, { title: "D", category: "policy", bodyText: "B",
      fileUrl: "https://example.com/f?api_key=LEAKW2" });
    assert.equal(r.ok, false, `document query-key refused: ${JSON.stringify(r)}`);
    r = await call("service-requests-create", A, { category: "pothole", description: "x",
      lat: 1, lng: 2, photoUrls: ["https://example.com/p?token=LEAKW3"] });
    assert.equal(r.ok, false, `SR photo query-token refused: ${JSON.stringify(r)}`);
    r = await call("meetings-schedule", A, { title: "M2", body: "city_council",
      scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: "https://example.com/meet?page=2" });
    assert.equal(r.ok, true, `benign-query virtualUrl kept: ${JSON.stringify(r)}`);
  });
});
