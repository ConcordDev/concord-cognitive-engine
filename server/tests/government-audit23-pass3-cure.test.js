// Government AUDIT-23 pass-3 cure pins (lens 23/50, send-back
// 2026-12-28). Terminal/payment fail-closed on missing or
// non-scheduled/non-pending rows, import forged-text downgrade,
// export/redaction PII formats + key classes, anon bench scrub on
// every sibling, credential-bearing URL + agenda scheme scrub.
// Each pin fails on b649e64d9. Secret-shaped fixtures are fake
// examples (example.com / EXAMPLE markers), never real credentials.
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

describe("government AUDIT-23 pass-3 cure", () => {
  it("inspections-complete fails closed: orphan permit + non-scheduled status refused, no mutation", async () => {
    bucket("inspections").push({ id: "orphan1", permitId: "ghost-permit", kind: "final",
      date: "2027-01-02", status: "scheduled", result: null });
    const orphan = await call("inspections-complete", A, { id: "orphan1", result: "pass" });
    assert.equal(orphan.ok, false, `orphan complete refused: ${JSON.stringify(orphan)}`);
    assert.equal(bucket("inspections")[0].status, "scheduled", "refused complete must not mutate");
    bucket("permits").push({ id: "plive", recordNumber: "PL", kind: "fence", feeUsd: 25,
      paid: true, status: "approved", inspectionIds: [] });
    for (const status of ["cancelled", "completed", "bogus"]) {
      bucket("inspections").push({ id: `insp-${status}`, permitId: "plive", kind: "final",
        date: "2027-01-02", status, result: null });
      const r = await call("inspections-complete", A, { id: `insp-${status}`, result: "pass" });
      assert.equal(r.ok, false, `${status} inspection refused: ${JSON.stringify(r)}`);
      assert.equal(bucket("inspections").find((i) => i.id === `insp-${status}`).status, status);
    }
    // Scheduled on a live permit still completes.
    bucket("inspections").push({ id: "insp-ok", permitId: "plive", kind: "final",
      date: "2027-01-02", status: "scheduled", result: null });
    const ok = await call("inspections-complete", A, { id: "insp-ok", result: "pass" });
    assert.equal(ok.ok, true, `scheduled completes: ${JSON.stringify(ok)}`);
  });

  it("payments-create-intent fails closed before Stripe: orphan/bogus target + non-pending refused as such", async () => {
    bucket("payments").push({ id: "payOrphan", kind: "permit", refId: "ghost",
      amountUsd: 25, status: "pending" });
    const orphan = await call("payments-create-intent", A, { paymentId: "payOrphan" });
    assert.equal(orphan.ok, false);
    assert.match(orphan.error, /no longer exists|not found/i,
      `orphan target, not stripe_not_configured: ${JSON.stringify(orphan)}`);
    bucket("payments").push({ id: "payBogus", kind: "bribe", refId: "x",
      amountUsd: 25, status: "pending" });
    const bogus = await call("payments-create-intent", A, { paymentId: "payBogus" });
    assert.equal(bogus.ok, false);
    assert.match(bogus.error, /no longer exists|not found/i, JSON.stringify(bogus));
    bucket("fines").push({ id: "fineUnpaid", payerName: "Ana", reason: "R2",
      amountUsd: 10, paid: false });
    for (const status of ["succeeded", "refunded", "failed"]) {
      bucket("payments").push({ id: `pay-${status}`, kind: "fine", refId: "fineUnpaid",
        amountUsd: 10, status });
      const r = await call("payments-create-intent", A, { paymentId: `pay-${status}` });
      assert.equal(r.ok, false, `${status} refused`);
      assert.match(r.error, /not pending|already/i,
        `${status} pre-Stripe: ${JSON.stringify(r)}`);
    }
    // A pending payment on a live unpaid target still reaches the
    // honest not-configured leg (record only, nothing minted).
    bucket("payments").push({ id: "payLive", kind: "fine", refId: "fineUnpaid",
      amountUsd: 10, status: "pending" });
    const live = await call("payments-create-intent", A, { paymentId: "payLive" });
    assert.equal(live.error, "stripe_not_configured", JSON.stringify(live));
  });

  it("import downgrade clears forged inspection notes; denialReason only on denied permits", async () => {
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      permits: [
        { id: "c1", recordNumber: "PMT-CANCELLED", kind: "fence", status: "cancelled",
          feeUsd: 25, applicantName: "Ana", cancelledAt: "2026-01-01T00:00:00Z",
          denialReason: "forged-denial-on-cancelled" },
        { id: "c2", recordNumber: "PMT-APPLIED", kind: "fence", status: "applied",
          feeUsd: 25, applicantName: "Ana", denialReason: "forged-denial-on-applied" },
        { id: "c3", recordNumber: "PMT-DENIED", kind: "fence", status: "denied",
          feeUsd: 25, applicantName: "Ana", deniedAt: "2026-01-01T00:00:00Z",
          denialReason: "zoning setback" },
      ],
      inspections: [
        { permitId: "c2", kind: "final", date: "2027-01-02", status: "completed",
          result: "fail", completedAt: "2026-01-03T00:00:00Z",
          inspectorName: "Forged Inspector", notes: "FORGED-NOTE passed in spirit" },
        { permitId: "c2", kind: "framing", date: "2027-01-05", status: "scheduled",
          notes: "bring ladder" },
      ],
    } };
    const r = await call("vault-import", A, { content: JSON.stringify(payload) });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    const board = (await call("vault-board", A)).result;
    const blob = JSON.stringify(board);
    assert.ok(!blob.includes("FORGED-NOTE"), "forged notes cleared on stamp downgrade");
    assert.ok(!blob.includes("forged-denial"), "denialReason not carried onto applied/cancelled");
    assert.ok(blob.includes("zoning setback"), "denied permit keeps its denial reason");
    assert.ok(blob.includes("bring ladder"), "scheduled inspection notes restore");
    const downgraded = board.inspections.find((i) => i.kind === "final");
    assert.equal(downgraded.status, "scheduled");
    assert.equal(downgraded.notes ?? "", "");
  });

  it("export_record + redaction_review catch widened PII/secret formats and key classes; guard rails hold", async () => {
    const cases = [
      ["dotted card", { notes: "card 4111.1111.1111.1111" }, /4111\.1111/],
      ["diners card 4-6-4", { notes: "card 3056 930902 5904" }, /3056 930902/],
      ["19-digit card", { notes: "card 4111111111111111110" }, /4111111111111111110/],
      ["10-digit phone bare", { notes: "call 5550109999" }, /5550109999/],
      ["intl phone +44", { notes: "call +44 20 7946 0958" }, /7946 0958/],
      ["US dashed DOB", { notes: "resident 05-01-1990 on file" }, /05-01-1990/],
      ["slash ISO DOB", { notes: "resident 1990/05/01 on file" }, /1990\/05\/01/],
      ["underscore SSN", { notes: "SSN 123_45_6789" }, /123_45_6789/],
      ["stripe secret value", { notes: "key sk_live_EXAMPLEsecretvalue" }, /sk_live_/],
      ["aws key value", { notes: "key AKIAIOSFODNN7EXAMPLE" }, /AKIAIOSFODNN7/],
      ["bearer token", { notes: "Authorization Bearer abcDEF123456token" }, /abcDEF123456/],
      ["key passphrase", { passphrase: "LEAK-passphrase" }, /LEAK-passphrase/],
      ["key mnemonic", { mnemonic: "LEAK-mnemonic" }, /LEAK-mnemonic/],
      ["key totp", { totp: "LEAK-totp" }, /LEAK-totp/],
      ["key encryptionKey", { encryptionKey: "LEAK-enckey" }, /LEAK-enckey/],
      ["key recoveryPhrase", { recoveryPhrase: "LEAK-recovery" }, /LEAK-recovery/],
      ["key mothersMaidenName", { mothersMaidenName: "LEAK-maiden" }, /LEAK-maiden/],
      ["key biometric", { biometric: "LEAK-bio" }, /LEAK-bio/],
      ["key income", { income: "LEAK-income" }, /LEAK-income/],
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
    // Guard rails: look-alike keys + recent record dates stay clean.
    const clean = { contactedAt: "2026-01-01", cancelledAt: "2026-01-02",
      author: "Ana", meetingDate: "2027-01-02", summary: "Budget review" };
    const rr = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {}, data: clean });
    assert.equal(rr.result?.status, "clean", `guard rails clean: ${JSON.stringify(rr.result)}`);
    const exp = await call("export_record", A, {},
      { id: "r", title: "R", meta: {}, data: clean });
    assert.match(exp.result.content, /contactedAt: 2026-01-01/);
    assert.match(exp.result.content, /meetingDate: 2027-01-02/);
  });

  it("anon bench scrub: every sibling withholds sensitive title/free-text; clean text kept", async () => {
    const titleArt = (data) => ({ id: "r", title: "Case 123-45-6789 party@example.com",
      meta: {}, data });
    const bench = [
      ["budget_report", titleArt({ budget: 100, spent: 10,
        lineItems: [{ category: "mail party@example.com", budgeted: 5, spent: 1 }] })],
      ["citizen_impact_report", titleArt({ affectedPopulation: 5,
        impactAreas: ["mail party@example.com"], citizenImpact: "call 555-010-9999" })],
      ["compliance_check", titleArt({ requirements: [{ name: "SSN 123-45-6789", met: false }] })],
      ["compliance_check", titleArt({ requirements: [] })],
      ["fee_collection_status", titleArt({ feesCollected: 1, feesOwed: 1 })],
      ["fee_collection_status", titleArt({})],
      ["fee_collection_status", titleArt({ fees: [{ amount: 2, paid: 1 }] })],
      ["fine_calculation", titleArt({ baseFine: 10, violationCount: 1 })],
      ["milestone_update", titleArt({ milestones: ["mail party@example.com"], currentMilestone: 1 })],
      ["permit_inspection_schedule", titleArt({ stage: "final" })],
      ["schedule_hearing", { id: "r", title: "T", meta: {}, data: { caseType: "civil",
        parties: ["mail party@example.com"], location: "SSN 123-45-6789" } }],
      ["resourceStaging", { id: "r", title: "T", meta: {}, data: {
        zones: [{ id: "z1", name: "mail party@example.com", population: 5 }],
        resources: [{ name: "call 555-010-9999", quantity: 1, zone: "z1", type: "SSN 123-45-6789" }],
        type: "mail party@example.com", activationLevel: "SSN 123-45-6789" } }],
      ["retentionCheck", { id: "123-45-6789", title: "T", meta: {}, data: {
        retentionYears: 7, date: "2020-01-01", classification: "mail party@example.com" } }],
      ["permitTimeline", { id: "123-45-6789", title: "T", meta: {}, data: { type: "building" } }],
      ["violationEscalation", { id: "123-45-6789", title: "T",
        meta: { status: "mail party@example.com" }, data: {} }],
    ];
    for (const [name, art] of bench) {
      const r = await call(name, ANON, {}, art);
      assert.ok(!/123-45-6789|party@example\.com|555-010-9999/.test(JSON.stringify(r)),
        `anon ${name} scrubbed: ${JSON.stringify(r).slice(0, 300)}`);
    }
    // milestone_update is a write-shape action: signed-in caller gets
    // the same scrub, clean milestone names still project.
    const ms = await call("milestone_update", A, {},
      titleArt({ milestones: ["mail party@example.com", "Foundation poured"], currentMilestone: 2 }));
    assert.ok(!/123-45-6789|party@example\.com/.test(JSON.stringify(ms)),
      `milestone scrubbed: ${JSON.stringify(ms)}`);
    assert.equal(ms.result.currentName, "Foundation poured");
    const clean = await call("budget_report", ANON, {},
      { id: "r", title: "Roads budget", meta: {}, data: { budget: 100, spent: 10,
        lineItems: [{ category: "asphalt", budgeted: 5, spent: 1 }] } });
    assert.equal(clean.result.entity, "Roads budget");
    assert.equal(clean.result.byCategory.asphalt, 1);
  });

  it("board/export reject credential-bearing URLs and agenda scheme strings; plain http(s) kept", async () => {
    const urls = ["https://user:pass@example.com/meet", "http://user@example.com/meet",
      "http://example.com/ok", "https://example.com/ok"];
    urls.forEach((u, i) => {
      bucket("meetings").push({ id: `m${i}`, title: `M${i}`, body: "city_council",
        scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: u,
        agenda: ["Budget review", "javascript:alert(9)", "  data:text/html;base64,AAAA"],
        status: "scheduled" });
      bucket("documents").push({ id: `d${i}`, title: `D${i}`, category: "policy",
        bodyText: "B", fileUrl: u, signatures: [] });
    });
    const board = (await call("vault-board", A)).result;
    const ex = await call("vault-export", A);
    for (const [name, blob] of [["board", JSON.stringify(board)], ["export", ex.result.content]]) {
      assert.ok(!/user:pass@|user@example\.com/.test(blob), `${name} no embedded credentials`);
      assert.ok(!/javascript:|data:text/i.test(blob), `${name} no agenda scheme strings`);
      assert.match(blob, /http:\/\/example\.com\/ok/, `${name} http kept`);
      assert.match(blob, /https:\/\/example\.com\/ok/, `${name} https kept`);
      assert.match(blob, /Budget review/, `${name} clean agenda kept`);
    }
    // Write paths refuse credential URLs too (fail closed at entry).
    const mtg = await call("meetings-schedule", A, { title: "M", body: "city_council",
      scheduledAt: "2027-02-01T10:00:00Z", virtualUrl: "https://user:pass@example.com/meet" });
    assert.equal(mtg.ok, false, `meeting credential URL refused: ${JSON.stringify(mtg)}`);
  });
});
