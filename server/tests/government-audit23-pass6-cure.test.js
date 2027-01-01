// Government AUDIT-23 pass-6 cure pins (lens 23/50, send-back
// 2026-12-28). Labelled secret assignments, cookie/AccountKey,
// Slack webhook, vendor keys (Linear/Notion/Airtable/Supabase/
// Databricks/Shopify), EIN/MBI values, sensitive key classes,
// anon bench on those shapes, and canonical secret query params
// (accessKey/csrf/ticket/assertion/authCode/.../samlResponse)
// on board/export/agenda/write/import, benign queries preserved.
// Each pin fails on 60177c971. Fake fixtures only.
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
const bucket = (key, uid = "vault-a") => {
  const s = globalThis._concordSTATE.governmentLens
    || (globalThis._concordSTATE.governmentLens = {});
  if (!s[key]) s[key] = new Map();
  if (!s[key].has(uid)) s[key].set(uid, []);
  return s[key].get(uid);
};

describe("government AUDIT-23 pass-6 cure", () => {
  it("export/redaction: labelled assignments, webhook, vendor keys, EIN/MBI, sensitive keys withheld; guard rails clean", async () => {
    const cases = [
      ["labelled password", { notes: "password: LEAKPWASSIGN9" }, /LEAKPWASSIGN9/],
      ["labelled api_key", { notes: "api_key = LEAKAPIASSIGN9" }, /LEAKAPIASSIGN9/],
      ["cookie header", { notes: "Cookie: sessionid=LEAKCOOKIE9; theme=dark" }, /LEAKCOOKIE9/],
      ["Azure AccountKey", { notes: "DefaultEndpointsProtocol=https;AccountName=vault;AccountKey=LEAKAZUREKEY9==;EndpointSuffix=core.windows.net" }, /LEAKAZUREKEY9/],
      ["Slack webhook", { notes: "hook https://hooks.slack.com/services/T00000000/B00000000/LEAKSLACKHOOK9" }, /LEAKSLACKHOOK9/],
      ["Linear lin_api", { notes: "key lin_api_LEAKLINEAR9abcdefghijklmnop" }, /LEAKLINEAR9/],
      ["Notion ntn_", { notes: "key ntn_1234567890LEAKNOTION9abcdefghij" }, /LEAKNOTION9/],
      ["Airtable pat", { notes: "key pat1234567890abcd.LEAKAIRTABLE9abcdefghijklmnopqrstuv" }, /LEAKAIRTABLE9/],
      ["Supabase sbp_", { notes: "key sbp_LEAKSUPABASE9abcdefghijklmnop" }, /LEAKSUPABASE9/],
      ["Databricks dapi", { notes: "key dapiLEAKDATABRICKS9abcdefghijklmnop" }, /LEAKDATABRICKS9/],
      ["Shopify shpca_", { notes: "key shpca_LEAKSHOPIFY9abcdefghijklmnop" }, /LEAKSHOPIFY9/],
      ["EIN dashed", { notes: "EIN 47-1234567 on file" }, /47-1234567/],
      ["Medicare MBI", { notes: "MBI 1EG4-TE5-MK72" }, /1EG4-TE5-MK72/],
      ["ETH address", { notes: "wallet 0x1234567890abcdef1234567890abcdef12345678" }, /0x1234567890abcdef/],
      ["key ethnicity", { ethnicity: "LEAK-eth" }, /LEAK-eth/],
      ["key religion", { religion: "LEAK-rel" }, /LEAK-rel/],
      ["key sexualOrientation", { sexualOrientation: "LEAK-so" }, /LEAK-so/],
      ["key disabilityStatus", { disabilityStatus: "LEAK-dis" }, /LEAK-dis/],
      ["key immigrationStatus", { immigrationStatus: "LEAK-imm" }, /LEAK-imm/],
      ["key criminalRecord", { criminalRecord: "LEAK-crim" }, /LEAK-crim/],
      ["key mentalHealth", { mentalHealth: "LEAK-mh" }, /LEAK-mh/],
      ["key geneticData", { geneticData: "LEAK-gen" }, /LEAK-gen/],
      ["key spouseName", { spouseName: "LEAK-spouse" }, /LEAK-spouse/],
      ["key nextOfKin", { nextOfKin: "LEAK-kin" }, /LEAK-kin/],
      ["key employeeId", { employeeId: "LEAK-emp" }, /LEAK-emp/],
      ["key studentId", { studentId: "LEAK-stu" }, /LEAK-stu/],
      ["key housingStatus", { housingStatus: "LEAK-house" }, /LEAK-house/],
    ];
    for (const [nm, data, pat] of cases) {
      const r = await call("export_record", A, {},
        { id: "r", title: "R", meta: {}, data: { caseNumber: "A1", ...data } });
      assert.ok(r.ok && !pat.test(JSON.stringify(r.result)),
        `export ${nm} withheld: ${r.result?.content}`);
      const rr = await call("redaction_review", A, {},
        { id: "r", title: "Doc", meta: {}, data });
      assert.equal(rr.result?.status, "needs_redaction",
        `redaction ${nm}: ${JSON.stringify(rr.result)}`);
    }
    const clean = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {},
        data: { contactedAt: "2026-01-01", author: "Ana", notes: "budget 2026-06-01 page 2" } });
    assert.equal(clean.result?.status, "clean",
      `guard rails clean: ${JSON.stringify(clean.result)}`);
  });

  it("anon bench never echoes assignment/vendor/webhook/accessKey shapes", async () => {
    const sens = "Case password: LEAKBENCH6A lin_api_LEAKBENCH6Babcdefghij "
      + "https://hooks.slack.com/services/T00000000/B00000000/LEAKBENCH6C "
      + "https://example.com/x?accessKey=LEAKBENCH6D";
    for (const [nm, data] of [
      ["budget_report", { budget: 100, spent: 10, lineItems: [{ category: sens, budgeted: 5, spent: 1 }] }],
      ["citizen_impact_report", { affectedPopulation: 5, impactAreas: [sens], citizenImpact: sens }],
      ["compliance_check", { requirements: [{ name: sens, met: false }] }],
      ["fee_collection_status", { feesCollected: 1, feesOwed: 1 }],
      ["fine_calculation", { baseFine: 10, violationCount: 1 }],
      ["milestone_update", { milestones: [sens], currentMilestone: 0 }],
      ["permit_inspection_schedule", { stage: "final" }],
      ["docket_report", { caseId: sens, parties: [sens], hearings: [{ date: "2027-01-01", title: sens }] }],
      ["schedule_hearing", { caseType: "civil", parties: [sens], location: sens }],
      ["permitTimeline", { permitType: "fence" }],
      ["retentionCheck", { retentionYears: 5 }],
    ]) {
      const r = await call(nm, ANON, {}, { id: sens, title: sens, meta: { status: sens }, data });
      assert.ok(!/LEAKBENCH6[ABCD]/.test(JSON.stringify(r)),
        `anon ${nm} scrubbed: ${JSON.stringify(r).slice(0, 240)}`);
    }
  });

  it("canonical secret query params withheld on legacy board/export/agenda, refused on write + import; benign kept", async () => {
    const params = ["accessKey", "csrf", "xsrf", "ticket", "assertion", "authCode",
      "verificationCode", "signingKey", "masterKey", "serviceKey", "encryptionKey",
      "anonKey", "refresh", "magicLink", "resetCode", "private_token",
      "client_assertion", "samlResponse"];
    const urls = params.map((p, i) => `https://example.com/m?${p}=LEAKP6_${i}`);
    urls.push("https://example.com/ok?page=2");
    urls.forEach((u, i) => {
      bucket("meetings").push({ id: "m" + i, title: "M" + i, body: "city_council",
        scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: u,
        agenda: ["Budget", "see https://example.com/x?accessKey=LEAKAGENDA6"], status: "scheduled" });
      bucket("documents").push({ id: "d" + i, title: "D" + i, category: "policy",
        bodyText: "B", fileUrl: u, signatures: [] });
    });
    const board = JSON.stringify((await call("vault-board", A)).result);
    const exb = (await call("vault-export", A)).result.content;
    for (const [nm, b] of [["board", board], ["export", exb]]) {
      assert.ok(!/LEAKP6_\d+|LEAKAGENDA6/.test(b), `${nm} no secret params`);
      assert.ok(/page=2/.test(b), `${nm} benign ?page=2 kept`);
    }
    for (let i = 0; i < params.length; i++) {
      const r = await call("meetings-schedule", A,
        { title: "Mw", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: urls[i] });
      assert.equal(r.ok, false, `write refuses ${params[i]}`);
    }
    const ok = await call("meetings-schedule", A,
      { title: "Mok", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
        virtualUrl: "https://example.com/m?page=2" });
    assert.equal(ok.ok, true, `benign write kept: ${JSON.stringify(ok)}`);

    globalThis._concordSTATE = {};
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      meetings: [{ title: "Mi", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
        status: "scheduled", virtualUrl: "https://example.com/m?accessKey=LEAKIMPORT6",
        agenda: ["ok", "https://example.com/x?csrf=LEAKIMPORT7"] }],
      documents: [{ title: "Di", bodyText: "B", category: "policy",
        fileUrl: "https://example.com/f?ticket=LEAKIMPORT8" }],
    } };
    await call("vault-import", A, { content: JSON.stringify(payload) });
    const blob = JSON.stringify((await call("vault-board", A)).result)
      + ((await call("vault-export", A)).result?.content || "");
    assert.ok(!/LEAKIMPORT[678]/.test(blob), "import secret params not carried");
  });
});
