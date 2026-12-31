// Government AUDIT-23 pass-7 cure pins (lens 23/50, send-back
// 2026-12-28). Structural tokenized label matching: assignment /
// header / cookie labels, vendor prefixes + national IDs,
// sensitive keys, secret URL params (incl. percent-encoded
// names), anon tally/bench inheritance. Benign look-alikes
// (secretary, tokenType, codeName, monkey, short prefixes)
// stay clean. Each pin fails on a00f02990. Fake fixtures only.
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
async function assertWithheld(cases) {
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
}

describe("government AUDIT-23 pass-7 cure", () => {
  it("export/redaction: tokenized assignment/header/cookie/prose labels withheld; benign labels clean", async () => {
    await assertWithheld([
      ["access_token", { notes: "access_token=LEAKAT7abcdefghij" }, /LEAKAT7/],
      ["refresh_token", { notes: "refresh_token: LEAKRT7abcdefghij" }, /LEAKRT7/],
      ["secret_key", { notes: "secret_key = LEAKSK7abcdefghij" }, /LEAKSK7/],
      ["api_secret", { notes: "api_secret=LEAKAS7abcdefghij" }, /LEAKAS7/],
      ["app_secret", { notes: "app_secret: LEAKAPP7abcdefghij" }, /LEAKAPP7/],
      ["webhook_secret", { notes: "webhook_secret=LEAKWH7abcdefghij" }, /LEAKWH7/],
      ["signing_secret", { notes: "signing_secret=LEAKSS7abcdefghij" }, /LEAKSS7/],
      ["JWT_SECRET", { notes: "JWT_SECRET=LEAKJWT7abcdefghij" }, /LEAKJWT7/],
      ["SESSION_SECRET", { notes: "SESSION_SECRET=LEAKSES7abcdefghij" }, /LEAKSES7/],
      ["ENCRYPTION_KEY", { notes: "ENCRYPTION_KEY=LEAKENC7abcdefghij" }, /LEAKENC7/],
      ["SIGNING_KEY", { notes: "SIGNING_KEY=LEAKSGN7abcdefghij" }, /LEAKSGN7/],
      ["MASTER_KEY", { notes: "MASTER_KEY=LEAKMST7abcdefghij" }, /LEAKMST7/],
      ["DATABASE_PASSWORD", { notes: "DATABASE_PASSWORD=LEAKDBP7abcdefghij" }, /LEAKDBP7/],
      ["dbPassword", { notes: "dbPassword: LEAKDBPW7abcdefghij" }, /LEAKDBPW7/],
      ["myApiKey", { notes: "myApiKey: LEAKMYAPI7abcdefghij" }, /LEAKMYAPI7/],
      ["cookie session", { notes: "session=LEAKSESS7abcdefghij; theme=dark" }, /LEAKSESS7/],
      ["connect.sid", { notes: "connect.sid=LEAKSID7abcdefghij" }, /LEAKSID7/],
      ["JSESSIONID", { notes: "JSESSIONID=LEAKJSESS7abcdefghij" }, /LEAKJSESS7/],
      ["remember_token", { notes: "remember_token=LEAKREM7abcdefghij" }, /LEAKREM7/],
      ["auth=", { notes: "auth=LEAKAUTH7abcdefghij" }, /LEAKAUTH7/],
      ["jwt=", { notes: "jwt=LEAKJWTV7abcdefghij" }, /LEAKJWTV7/],
      ["passcode", { notes: "passcode: LEAKPC7abcdefghij" }, /LEAKPC7/],
      ["passphrase", { notes: "passphrase: LEAKPP7abcdefghij" }, /LEAKPP7/],
      ["private_key_id", { notes: "private_key_id = LEAKPKID7abcdefghij" }, /LEAKPKID7/],
      ["aws_secret_access_key", { notes: "aws_secret_access_key = LEAKAWS7abcdefghij" }, /LEAKAWS7/],
      ["X-Consumer-Key", { notes: "X-Consumer-Key: LEAKXCK7abcdefghij" }, /LEAKXCK7/],
      ["X-Master-Key", { notes: "X-Master-Key: LEAKXMK7abcdefghij" }, /LEAKXMK7/],
      ["X-License-Key", { notes: "X-License-Key: LEAKXLK7abcdefghij" }, /LEAKXLK7/],
      ["prose password is", { notes: "the password is LEAKPROSE7abcdefghij for the vault" }, /LEAKPROSE7/],
      ["Azure SAS sig", { notes: "sv=2021-06-08&ss=b&srt=sco&sp=rwdlac&sig=LEAKSAS7abcdefghij%3D" }, /LEAKSAS7/],
      ["json ethnicity", { notes: "{\"ethnicity\":\"LEAKJSONETH7\"}" }, /LEAKJSONETH7/],
      ["labelled religion", { notes: "religion: LEAKREL7 on intake form" }, /LEAKREL7/],
      ["labelled home address", { notes: "home address: 742 LEAKADDR7 Street" }, /LEAKADDR7/],
    ]);
    const clean = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {},
        data: { contactedAt: "2026-01-01", author: "Ana", cancelledAt: "2026-02-01",
          secretary: "Jo", keyboardLayout: "qwerty", monkeyBusiness: "none",
          notes: "budget 2026-06-01 page 2 monkey turkey hockey secretary: Jo "
            + "tokenType: oauth codeName: Alpha ticketType: general "
            + "authProvider: city keynote: speech" } });
    assert.equal(clean.result?.status, "clean",
      `guard rails clean: ${JSON.stringify(clean.result)}`);
  });

  it("export/redaction: vendor prefixes + national IDs withheld; short-prefix near-misses clean", async () => {
    await assertWithheld([
      ["figd_", { notes: "key figd_LEAKFIG7abcdefghijklmnopqrstuv" }, /LEAKFIG7/],
      ["GOCSPX-", { notes: "key GOCSPX-LEAKGOC7abcdefghijklmnopqrst" }, /LEAKGOC7/],
      ["refresh 1//", { notes: "key 1//0LEAKGRF7abcdefghijklmnopqrstuvwx" }, /LEAKGRF7/],
      ["dckr_pat_", { notes: "key dckr_pat_LEAKDCK7abcdefghijklmnop" }, /LEAKDCK7/],
      ["pypi-", { notes: "key pypi-AgEIcHlwaS5vcmcLEAKPYPI7abcdefghij" }, /LEAKPYPI7/],
      ["HRKU-", { notes: "key HRKU-LEAKHRK7-1234-5678-90ab-cdef12345678" }, /LEAKHRK7/],
      ["NRAK-", { notes: "key NRAK-LEAKNRK7abcdefghijklmnopqrstuv" }, /LEAKNRK7/],
      ["glsa_", { notes: "key glsa_LEAKGLS7abcdefghijklmnopqrstuv" }, /LEAKGLS7/],
      ["CFPAT-", { notes: "key CFPAT-LEAKCFP7abcdefghijklmnopqrst" }, /LEAKCFP7/],
      ["ck_", { notes: "key ck_LEAKWCK7abcdefghijklmnopqrstuvwx" }, /LEAKWCK7/],
      ["cs_", { notes: "key cs_LEAKWCS7abcdefghijklmnopqrstuvwx" }, /LEAKWCS7/],
      ["access-production-", { notes: "key access-production-LEAKPLD7-1234-5678-90ab" }, /LEAKPLD7/],
      ["A21AA", { notes: "key A21AALEAKPPAL7abcdefghijklmnopqrstuv" }, /LEAKPPAL7/],
      ["dt0c01.", { notes: "key dt0c01.LEAKDYN7abcdefghijklmnopqrstuv" }, /LEAKDYN7/],
      ["sec-c-", { notes: "key sec-c-LEAKPUB7-1234-5678-90ab-cdef12345678" }, /LEAKPUB7/],
      ["secret_ legacy", { notes: "key secret_LEAKNOT7abcdefghijklmnopqrstuvwx" }, /LEAKNOT7/],
      ["sb_secret_", { notes: "key sb_secret_LEAKSBS7abcdefghijklmnopqrst" }, /LEAKSBS7/],
      ["sk_", { notes: "key sk_LEAKSKV7abcdefghijklmnopqrstuvwx" }, /LEAKSKV7/],
      ["re_", { notes: "key re_LEAKRES7abcdefghijklmnopqrstuvwx" }, /LEAKRES7/],
      ["pcsk_", { notes: "key pcsk_LEAKPIN7abcdefghijklmnopqrstuv" }, /LEAKPIN7/],
      ["lsv2_pt_", { notes: "key lsv2_pt_LEAKLSM7abcdefghijklmnopqrst" }, /LEAKLSM7/],
      ["pscale_tkn_", { notes: "key pscale_tkn_LEAKPSC7abcdefghijklmnop" }, /LEAKPSC7/],
      ["rnd_", { notes: "key rnd_LEAKRND7abcdefghijklmnopqrstuv" }, /LEAKRND7/],
      ["nfp_", { notes: "key nfp_LEAKNTL7abcdefghijklmnopqrstuvwx" }, /LEAKNTL7/],
      ["fw_", { notes: "key fw_LEAKFRW7abcdefghijklmnopqrstuvwx" }, /LEAKFRW7/],
      ["csk-", { notes: "key csk-LEAKCER7abcdefghijklmnopqrstuvwx" }, /LEAKCER7/],
      ["sdk-", { notes: "key sdk-LEAKLDK7-1234-5678-90ab-cdef12345678" }, /LEAKLDK7/],
      ["pk_", { notes: "key pk_LEAKCLK7abcdefghijklmnopqrstuvwx" }, /LEAKCLK7/],
      ["private_", { notes: "key private_LEAKIMK7abcdefghijklmnopqrstuv" }, /LEAKIMK7/],
      ["secret-token-", { notes: "key secret-token-live-LEAKSTY7abcdefghijkl" }, /LEAKSTY7/],
      ["Discord bot", { notes: "bot MTIzNDU2Nzg5MDEyMzQ1Njc4OTA.Gabc" + "de.LEAKDISC7abcdefghijklmnopqrstu" }, /LEAKDISC7/],
      ["Mailgun key-", { notes: "key key-"+"0123456789abcd" + "ef0123456789abcdef" }, /key-0123456789abcdef/],
      ["BTC bc1q", { notes: "wallet bc1qleakbtc7abcdefghijklmnopqrstuvwx12" }, /leakbtc7/],
      ["Canada SIN", { notes: "SIN 046 454 286 on file" }, /046 454 286/],
      ["UK NI", { notes: "NI AB123456C on file" }, /AB123456C/],
    ]);
    const clean = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {},
        data: { notes: "sk_short re_entry pk_123 fw_12 rnd_abc123 sdk-1.2 "
          + "ck_short cs_9 private_notes secret_token_count budget page 2" } });
    assert.equal(clean.result?.status, "clean",
      `short-prefix near-misses clean: ${JSON.stringify(clean.result)}`);
  });

  it("export/redaction: sensitive key classes withheld; benign keys clean", async () => {
    const keys = ["signingKey", "masterKey", "serviceKey", "decryptionKey",
      "consumerKey", "connectionString", "dsn", "databaseUrl", "healthStatus",
      "patientId", "politicalAffiliation", "unionMembership", "votingHistory",
      "registeredVoter", "race", "genderIdentity", "veteranStatus",
      "pregnancyStatus", "arrestRecord", "convictionHistory", "loanBalance",
      "mortgageBalance", "debtAmount", "taxBracket", "vin", "guardianName",
      "faceId", "dnaProfile", "currentLocation", "gpsCoordinates", "itin"];
    await assertWithheld(keys.map((k, i) => [`key ${k}`, { [k]: `LEAK-k${i}` }, new RegExp(`LEAK-k${i}\\b`)]));
    const clean = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {},
        data: { secretary: "Jo", author: "Ana", contactedAt: "2026-01-01",
          keyboardLayout: "qwerty", monkeyBusiness: "none", keynote: "speech" } });
    assert.equal(clean.result?.status, "clean",
      `benign keys clean: ${JSON.stringify(clean.result)}`);
  });

  it("secret URL params withheld board/export/agenda, refused write, not carried import; benign kept; free-text encoded scrubbed", async () => {
    await assertWithheld([
      ["freetext consumerKey", { notes: "see https://example.com/x?consumerKey=LEAKFU2" }, /LEAKFU2/],
      ["freetext clientKey", { notes: "see https://example.com/x?clientKey=LEAKFU3" }, /LEAKFU3/],
      ["freetext licenseKey", { notes: "see https://example.com/x?licenseKey=LEAKFU4" }, /LEAKFU4/],
      ["freetext decryptionKey", { notes: "see https://example.com/x?decryptionKey=LEAKFU5" }, /LEAKFU5/],
      ["freetext tenantKey", { notes: "see https://example.com/x?tenantKey=LEAKFU6" }, /LEAKFU6/],
      ["freetext %61ccessKey", { notes: "see https://example.com/x?%61ccessKey=LEAKFU7" }, /LEAKFU7/],
      ["freetext access%4bey", { notes: "see https://example.com/x?access%4bey=LEAKFU8" }, /LEAKFU8/],
      ["freetext accessKey%3D", { notes: "see https://example.com/x?accessKey%3DLEAKFU9" }, /LEAKFU9/],
      ["freetext passcode", { notes: "see https://example.com/x?passcode=LEAKFU10" }, /LEAKFU10/],
    ]);
    const params = ["passcode", "passphrase", "inviteCode", "accessCode",
      "loginCode", "deviceCode", "userCode", "oneTimeCode", "otpCode",
      "codeVerifier", "code_verifier", "oauthVerifier", "oauth_verifier",
      "serviceTicket", "SAMLRequest", "saml", "pin", "mfaCode", "totpCode",
      "rememberMe"];
    const benign = ["monkey", "turkey", "hockey", "donkey", "keynote",
      "author", "page", "keyboard", "tokenType", "authProvider", "codeName",
      "ticketType"];
    const urls = params.map((p, i) => `https://example.com/m?${p}=LEAKP7_${i}`);
    benign.forEach((p, i) => urls.push(`https://example.com/ok?${p}=keep${i}`));
    urls.forEach((u, i) => {
      bucket("meetings").push({ id: "m" + i, title: "M" + i, body: "city_council",
        scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: u,
        agenda: ["Budget", "see https://example.com/x?passcode=LEAKAGENDA7"],
        status: "scheduled" });
      bucket("documents").push({ id: "d" + i, title: "D" + i, category: "policy",
        bodyText: "B", fileUrl: u, signatures: [] });
    });
    const board = JSON.stringify((await call("vault-board", A)).result);
    const exb = (await call("vault-export", A)).result.content;
    for (const [nm, b] of [["board", board], ["export", exb]]) {
      assert.ok(!/LEAKP7_\d+|LEAKAGENDA7/.test(b), `${nm} no secret params`);
      benign.forEach((p, i) => assert.ok(b.includes(`${p}=keep${i}`),
        `${nm} benign ${p} kept`));
    }
    for (let i = 0; i < params.length; i++) {
      const r = await call("meetings-schedule", A,
        { title: "Mw", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
          virtualUrl: `https://example.com/m?${params[i]}=LEAKW7` });
      assert.equal(r.ok, false, `write refuses ${params[i]}`);
    }
    const rd = await call("documents-publish", A,
      { title: "Dw", category: "policy", bodyText: "B",
        fileUrl: "https://example.com/f?passcode=LEAKW7d" });
    assert.equal(rd.ok, false, "documents-publish refuses passcode fileUrl");
    for (const p of benign) {
      const r = await call("meetings-schedule", A,
        { title: "Mok", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
          virtualUrl: `https://example.com/m?${p}=keep` });
      assert.equal(r.ok, true, `write benign ${p} kept: ${JSON.stringify(r)}`);
    }
    globalThis._concordSTATE = {};
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      meetings: [{ title: "Mi", body: "city_council",
        scheduledAt: "2027-01-01T10:00:00Z", status: "scheduled",
        virtualUrl: "https://example.com/m?passcode=LEAKIMPORT7a",
        agenda: ["ok", "https://example.com/x?inviteCode=LEAKIMPORT7b"] }],
      documents: [{ title: "Di", bodyText: "B", category: "policy",
        fileUrl: "https://example.com/f?serviceTicket=LEAKIMPORT7c" }],
    } };
    await call("vault-import", A, { content: JSON.stringify(payload) });
    const blob = JSON.stringify((await call("vault-board", A)).result)
      + ((await call("vault-export", A)).result?.content || "");
    assert.ok(!/LEAKIMPORT7/.test(blob), "import secret params not carried");
  });

  it("anon/guest tally + all 11 bench actions never echo new shapes", async () => {
    bucket("permits", "anon").push({ id: "pa", recordNumber: "PA",
      kind: "fence", feeUsd: 1, paid: false, status: "applied" });
    for (const ctx of [ANON, GUEST]) {
      const r = await call("advocacy-bill-tally", ctx,
        { billId: "figd_LEAKTALLY7abcdefghijklmnopqrstuv" });
      assert.ok(!/LEAKTALLY7/.test(JSON.stringify(r)),
        `tally ${ctx.actor.userId} no echo: ${JSON.stringify(r)}`);
    }
    const sens = "Case access_token = LEAKBENCH7a "
      + "figd_LEAKBENCH7babcdefghijklmnopqrstuv "
      + "https://example.com/x?consumerKey=LEAKBENCH7c";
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
      const r = await call(nm, ANON, {},
        { id: sens, title: sens, meta: { status: sens }, data });
      assert.ok(!/LEAKBENCH7/.test(JSON.stringify(r)),
        `anon ${nm} scrubbed: ${JSON.stringify(r).slice(0, 240)}`);
    }
  });
});
