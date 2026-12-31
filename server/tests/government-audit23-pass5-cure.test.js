// Government AUDIT-23 pass-5 cure pins (lens 23/50, send-back
// 2026-12-28). Canonical secret/PII shapes (sk-ant/sk-proj/SG./
// IBAN), x-api-key + oauth-code URLs in free text, compensation/
// bloodType/prescription/insurancePolicy key classes, secret-
// shaped key-names, anon tally/bench echo, and secret query
// params (x-api-key/code/otp/jwt/aws_secret_access_key/
// PHPSESSID) on board/export/agenda/write/import with benign
// queries preserved. Each pin fails on c5f6d7644. Fake fixtures.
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
const bucket = (key, uid = "vault-a") => {
  const s = globalThis._concordSTATE.governmentLens
    || (globalThis._concordSTATE.governmentLens = {});
  if (!s[key]) s[key] = new Map();
  if (!s[key].has(uid)) s[key].set(uid, []);
  return s[key].get(uid);
};
const SK = "sk-ant-api03-1234567890abcdefghij";

describe("government AUDIT-23 pass-5 cure", () => {
  it("export/redaction: canonical secret values, IBAN, secret URLs, key classes withheld; guard rails clean", async () => {
    const cases = [
      ["Anthropic sk-ant", { notes: `key ${SK}` }, /sk-ant-/],
      ["OpenAI sk-proj", { notes: "key sk-proj-1234567890abcdefghij" }, /sk-proj-/],
      ["SendGrid SG.", { notes: "SG.1234567890abcdefghij.1234567890abcdefghijklmnopqrstuvwxyzABCDE" }, /SG\.1234/],
      ["IBAN value", { notes: "IBAN GB29NWBK60161331926819" }, /GB29NWBK/],
      ["x-api-key URL", { notes: "link https://example.com/x?x-api-key=LEAKXAPI9" }, /LEAKXAPI9/],
      ["oauth code URL", { notes: "link https://example.com/cb?code=LEAKCODE9&state=x" }, /LEAKCODE9/],
      ["key compensation", { compensation: "LEAK-comp" }, /LEAK-comp/],
      ["key bloodType", { bloodType: "LEAK-blood" }, /LEAK-blood/],
      ["key prescription", { prescription: "LEAK-rx" }, /LEAK-rx/],
      ["key insurancePolicy", { insurancePolicy: "LEAK-ins" }, /LEAK-ins/],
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
    const r = await call("export_record", A, {},
      { id: "r", title: "R", meta: {}, data: { [SK]: "x", caseNumber: "A1" } });
    assert.ok(r.ok && !/sk-ant-/.test(JSON.stringify(r.result)),
      `secret-shaped key-name withheld: ${r.result?.content}`);
    const clean = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {},
        data: { contactedAt: "2026-01-01", author: "Ana", notes: "budget 2026-06-01" } });
    assert.equal(clean.result?.status, "clean",
      `guard rails clean: ${JSON.stringify(clean.result)}`);
  });

  it("anon tally + bench never echo sk-ant / x-api-key shapes", async () => {
    bucket("permits", "anon").push({ id: "pa", recordNumber: "PA", kind: "fence",
      feeUsd: 1, paid: false, status: "applied" });
    for (const ctx of [ANON, GUEST]) {
      const r = await call("advocacy-bill-tally", ctx, { billId: SK });
      assert.ok(!/sk-ant-/.test(JSON.stringify(r)),
        `anon tally no echo: ${JSON.stringify(r)}`);
    }
    const sens = `Case ${SK} https://example.com/x?x-api-key=LEAKBENCH9`;
    for (const [nm, data] of [
      ["budget_report", { budget: 100, spent: 10, lineItems: [{ category: sens, budgeted: 5, spent: 1 }] }],
      ["citizen_impact_report", { affectedPopulation: 5, impactAreas: [sens], citizenImpact: sens }],
      ["compliance_check", { requirements: [{ name: sens, met: false }] }],
      ["fee_collection_status", { feesCollected: 1, feesOwed: 1 }],
      ["fine_calculation", { baseFine: 10, violationCount: 1 }],
      ["permit_inspection_schedule", { stage: "final" }],
      ["docket_report", { caseId: sens, parties: [sens], hearings: [{ date: "2027-01-01", title: sens }] }],
      ["schedule_hearing", { caseType: "civil", parties: [sens], location: sens }],
      ["permitTimeline", { permitType: "fence" }],
    ]) {
      const r = await call(nm, ANON, {}, { id: sens, title: sens, meta: { status: sens }, data });
      assert.ok(!/sk-ant-|LEAKBENCH9/.test(JSON.stringify(r)),
        `anon ${nm} scrubbed: ${JSON.stringify(r).slice(0, 240)}`);
    }
  });

  it("secret query params withheld on legacy board/export/agenda, refused on write + import; benign kept", async () => {
    const urls = [
      "https://example.com/m?x-api-key=LEAKURLX1",
      "https://example.com/cb?code=LEAKURLX2&state=ok",
      "https://example.com/m?otp=LEAKURLX3",
      "https://example.com/m?jwt=LEAKURLX4",
      "https://example.com/m?aws_secret_access_key=LEAKURLX5",
      "https://example.com/m?PHPSESSID=LEAKURLX6",
      "https://example.com/ok?page=2",
    ];
    urls.forEach((u, i) => {
      bucket("meetings").push({ id: "m" + i, title: "M" + i, body: "city_council",
        scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: u,
        agenda: ["Budget", "https://example.com/x?x-api-key=LEAKAGENDAX"], status: "scheduled" });
      bucket("documents").push({ id: "d" + i, title: "D" + i, category: "policy",
        bodyText: "B", fileUrl: u, signatures: [] });
    });
    const board = JSON.stringify((await call("vault-board", A)).result);
    const exb = (await call("vault-export", A)).result.content;
    for (const [nm, b] of [["board", board], ["export", exb]]) {
      assert.ok(!/LEAKURLX[1-6]|LEAKAGENDAX/.test(b), `${nm} no secret params`);
      assert.ok(/page=2/.test(b), `${nm} benign ?page=2 kept`);
    }
    for (const u of urls.slice(0, 6)) {
      const r = await call("meetings-schedule", A,
        { title: "Mw", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: u });
      assert.equal(r.ok, false, `write refuses ${u.split("?")[1].split("=")[0]}`);
    }
    const ok = await call("meetings-schedule", A,
      { title: "Mok", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
        virtualUrl: "https://example.com/m?page=2" });
    assert.equal(ok.ok, true, `benign write kept: ${JSON.stringify(ok)}`);

    globalThis._concordSTATE = {};
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      meetings: [
        { title: "Mx", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
          status: "scheduled", virtualUrl: "https://example.com/m?x-api-key=LEAKXAPI1",
          agenda: ["Budget"] },
        { title: "Ma", body: "city_council", scheduledAt: "2027-01-02T10:00:00Z",
          status: "scheduled",
          agenda: ["ok", "https://example.com/x?x-api-key=LEAKXAPI2",
            "https://example.com/x?code=LEAKCODE1"] },
      ],
      documents: [{ title: "DocX", bodyText: "B", category: "policy",
        fileUrl: "https://example.com/f?x-api-key=LEAKXAPI3", signatures: [] }],
    } };
    await call("vault-import", A, { content: JSON.stringify(payload) });
    const blob = JSON.stringify((await call("vault-board", A)).result)
      + ((await call("vault-export", A)).result?.content || "");
    assert.ok(!/LEAKXAPI[123]|LEAKCODE1/.test(blob), "import secret URLs not carried");
  });
});
