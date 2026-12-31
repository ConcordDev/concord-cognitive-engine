// Government AUDIT-23 pass-8 cure pins (lens 23/50, send-back
// 2026-12-28). Structural: plural stemming + abbreviation tokens
// + PII combos in the shared label classifier, backtick/escaped
// assignment syntax, canonical vendor shapes, and a metadata-
// suffix exemption (count/milestone/method/metrics/policy/notes/
// flow/santa/public+key) that never exempts secret-shaped values.
// Benign near-misses (passage, basicInfo, hashBrown, keystone,
// authors, codeReviews, tokenCounts) stay clean. Each pin fails
// on 80f71e6d7. Fake fixtures only.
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
async function assertClean(data, nm) {
  const rr = await call("redaction_review", A, {},
    { id: "r", title: "Doc", meta: {}, data });
  assert.equal(rr.result?.status, "clean",
    `${nm} clean: ${JSON.stringify(rr.result)}`);
}

describe("government AUDIT-23 pass-8 cure", () => {
  it("abbreviation + plural + PII-combo labels withheld; benign near-misses clean", async () => {
    await assertWithheld([
      ["creds", { notes: "creds: LEAKCRED8abcdefghij" }, /LEAKCRED8/],
      ["apiCreds", { notes: "apiCreds=LEAKACRED8abcdefghij" }, /LEAKACRED8/],
      ["pass", { notes: "pass: LEAKPASS8abcdefghij" }, /LEAKPASS8/],
      ["dbPass", { notes: "dbPass: LEAKDBP8abcdefghij" }, /LEAKDBP8/],
      ["userPass", { notes: "userPass=LEAKUP8abcdefghij" }, /LEAKUP8/],
      ["smtpPass", { notes: "smtpPass: LEAKSMTP8abcdefghij" }, /LEAKSMTP8/],
      ["authz", { notes: "authz: LEAKAUTHZ8abcdefghij" }, /LEAKAUTHZ8/],
      ["authn", { notes: "authn=LEAKAUN8abcdefghij" }, /LEAKAUN8/],
      ["basic", { notes: "basic: LEAKBASIC8abcdefghij" }, /LEAKBASIC8/],
      ["passHash", { notes: "passHash: LEAKPH8abcdefghij" }, /LEAKPH8/],
      ["keystore", { notes: "keystore: LEAKKS8abcdefghij" }, /LEAKKS8/],
      ["salt", { notes: "salt: LEAKSALT8abcdefghij" }, /LEAKSALT8/],
      ["nonce", { notes: "nonce: LEAKNONCE8abcdefghij" }, /LEAKNONCE8/],
      ["prose creds are", { notes: "the creds are LEAKPROSE8abcdefghij ok" }, /LEAKPROSE8/],
      ["backupCodes", { notes: "backupCodes: LEAKBC8abcdefghij" }, /LEAKBC8/],
      ["verificationCodes", { notes: "verificationCodes=LEAKVC8abcdefghij" }, /LEAKVC8/],
      ["inviteCodes", { notes: "inviteCodes: LEAKIC8abcdefghij" }, /LEAKIC8/],
      ["accessTokens", { notes: "accessTokens: LEAKAT8abcdefghij" }, /LEAKAT8/],
      ["apiKeys", { notes: "apiKeys: LEAKAKS8abcdefghij" }, /LEAKAKS8/],
      ["passwords", { notes: "passwords: LEAKPWS8abcdefghij" }, /LEAKPWS8/],
      ["sessions", { notes: "sessions: LEAKSESS8abcdefghij" }, /LEAKSESS8/],
      ["cookies", { notes: "cookies: LEAKCOOK8abcdefghij" }, /LEAKCOOK8/],
      ["securityQuestions", { notes: "securityQuestions: LEAKSQ8abcdefghij" }, /LEAKSQ8/],
      ["salaries", { notes: "salaries: LEAKSAL8abcdefghij" }, /LEAKSAL8/],
      ["creditHistory", { notes: "creditHistory: LEAKCH8abcdefghij" }, /LEAKCH8/],
      ["faceEmbedding", { notes: "faceEmbedding: LEAKFE8abcdefghij" }, /LEAKFE8/],
      ["voicePrint", { notes: "voicePrint: LEAKVP8abcdefghij" }, /LEAKVP8/],
      ["geoLocation", { notes: "geoLocation: LEAKGEO8abcdefghij" }, /LEAKGEO8/],
      ["latitude", { notes: "latitude: LEAKLAT8abcdefghij" }, /LEAKLAT8/],
      ["longitude", { notes: "longitude: LEAKLNG8abcdefghij" }, /LEAKLNG8/],
      ["payRate", { notes: "payRate: LEAKPR8abcdefghij" }, /LEAKPR8/],
      ["pensionAmount", { notes: "pensionAmount: LEAKPEN8abcdefghij" }, /LEAKPEN8/],
      ["filingStatus", { notes: "filingStatus: LEAKFS8abcdefghij" }, /LEAKFS8/],
      ["motherName", { notes: "motherName: LEAKMN8abcdefghij" }, /LEAKMN8/],
      ["deathCertificate", { notes: "deathCertificate: LEAKDC8abcdefghij" }, /LEAKDC8/],
      ["custodyRecord", { notes: "custodyRecord: LEAKCR8abcdefghij" }, /LEAKCR8/],
      // passport alone was already a PII token; an office suffix
      // does not exempt it.
      ["passportOffice key", { passportOffice: "LEAKPO8" }, /LEAKPO8/],
    ]);
    await assertClean({ passage: "north", basicInfo: "posted",
      hashBrown: "menu", keystone: "arch", authors: "Ana",
      milestones: "Q3", codeReviews: "done", tokenCounts: 3,
      secretary: "Jo", author: "Ana", contactedAt: "2026-01-01",
      keynote: "Talk", tokenType: "bearer", codeName: "Falcon",
      ticketType: "general",
      notes: "passage: north basicInfo: posted hashBrown: menu "
        + "keystone: arch authors: Ana milestones: Q3 "
        + "codeReviews: done tokenCounts: 3 budget page 2" },
      "benign near-miss + plural controls");
  });

  it("backtick/escaped/fullwidth/zero-width syntax + vendor shapes withheld; near-misses clean", async () => {
    await assertWithheld([
      ["backtick label", { notes: "`password` = LEAKBT8abcdefghij" }, /LEAKBT8/],
      ["escaped json", { notes: "{\\\"password\\\":\\\"LEAKJS8abcdefghij\\\"}" }, /LEAKJS8/],
      ["fullwidth colon", { notes: "password\uFF1ALEAKFW8abcdefghij" }, /LEAKFW8/],
      ["fullwidth equals", { notes: "password\uFF1DLEAKFW28abcdefghij" }, /LEAKFW28/],
      ["zwsp label", { notes: "pass\u200Bword: LEAKZW8abcdefghij" }, /LEAKZW8/],
      ["Vault hvs.", { notes: "key hvs.LEAKHVS8abcdefghijklmnopqrstuv" }, /LEAKHVS8/],
      ["age", { notes: "key AGE-SECRET-KEY-1LEAKAGE8ABCDEFGHIJKLMNOPQRSTUV" }, /LEAKAGE8/],
      ["PGP block", { notes: "-----BEGIN PGP PRIVATE KEY BLOCK----- LEAKPGP8" }, /LEAKPGP8/],
      ["Atlassian", { notes: "key ATCTT3xFfGN0LEAKATL8abcdefghijklmnopqrstuv" }, /LEAKATL8/],
      ["Razorpay", { notes: "key rzp_live_LEAKRZP8abcdefghijkl" }, /LEAKRZP8/],
      ["Flutterwave", { notes: "key FLWSECK_TEST-LEAKFLW8abcdefghijklmnopqrstuv" }, /LEAKFLW8/],
      ["Sentry", { notes: "key sntrys_eyJLEAKSEN8abcdefghijklmnopqrstuv" }, /LEAKSEN8/],
      ["GitLab glrt-", { notes: "key glrt-LEAKGLR8abcdefghijklmnopqrstuv" }, /LEAKGLR8/],
      ["DO doo_v1_", { notes: "key doo_v1_LEAKDOO8abcdefghijklmnopqrstuvwx" }, /LEAKDOO8/],
      ["Xendit", { notes: "key xnd_development_LEAKXND8abcdefghijklmnopqrst" }, /LEAKXND8/],
      ["Pulumi pul-", { notes: "key pul-LEAKPUL8abcdefghijklmnopqrstuv" }, /LEAKPUL8/],
      ["Doppler dp.st.", { notes: "key dp.st.LEAKDOP8abcdefghijklmnopqrstuv" }, /LEAKDOP8/],
      ["PostHog phx_", { notes: "key phx_LEAKPHX8abcdefghijklmnopqrstuvwx" }, /LEAKPHX8/],
      ["Grafana glc_", { notes: "key glc_LEAKGLC8abcdefghijklmnopqrstuvwx" }, /LEAKGLC8/],
      ["1Password ops_eyJ", { notes: "key ops_eyJLEAKOPS8abcdefghijklmnopqrstuv" }, /LEAKOPS8/],
      ["Braintree", { notes: "key access_token$production$LEAKBR8abcdefghij" }, /LEAKBR8/],
      ["Facebook", { notes: "key EAACEdEose0cBALEAKFB8abcdefghijklmnopqrstuv" }, /LEAKFB8/],
      ["LaunchDarkly api-", { notes: "key api-LEAKLDA8-1234-5678-90ab-cdef12345678" }, /LEAKLDA8/],
    ]);
    await assertClean({ notes: "hvs.abc pul-1 dp.st.abc "
      + "AGE-SECRET-KEY-1ABC sntrys_abc phx_123 glrt-1 rzp_live_short "
      + "glc_12 ops_eyJshort budget page 2" },
      "vendor near-miss short forms");
  });

  it("sensitive keys withheld; metadata-suffix keys/assignments clean; secret values under benign labels still redact", async () => {
    const keys = ["creds", "pass", "authz", "basic", "keystore",
      "backupCodes", "creditHistory", "latitude", "geoLocation",
      "faceEmbedding", "salaries", "salt", "nonce", "tokenCountValue"];
    await assertWithheld(keys.map((k, i) =>
      [`key ${k}`, { [k]: `LEAK-k8${i}` }, new RegExp(`LEAK-k8${i}\\b`)]));
    const benign = { tokenCount: 42, keyMilestone: "Q3",
      authMethod: "sso", sessionCount: 7, keyMetrics: "up",
      secretSanta: "gift", passwordPolicy: "strong",
      cookiePolicy: "posted", sessionNotes: "brief",
      authFlow: "redirect", publicKey: "ssh-ed25519 AAAA",
      codeReview: "done", page: 2,
      notes: "tokenCount: 42 sessionCount: 7 codeReview: done "
        + "passwordPolicy: strong cookiePolicy: posted "
        + "authMethod: sso keyMilestone: Q3 budget 2026-06-01 page 2" };
    await assertClean(benign, "metadata keys + assignments");
    for (const [k, v] of Object.entries(benign)) {
      // Numeric metadata (tokenCount: 42) was reviewed and is
      // clean, not "unchecked"; only an empty record is.
      await assertClean({ [k]: v }, `metadata key ${k}`);
    }
    const empty = await call("redaction_review", A, {},
      { id: "r", title: "Doc", meta: {}, data: {} });
    assert.equal(empty.result?.status, "unchecked",
      "empty record still unchecked");
    // The exemption is for the label, never the value: a
    // secret-shaped value under a benign metadata label (or in
    // assignment text) still flags/withholds.
    await assertWithheld([
      ["secret value under tokenCount",
        { tokenCount: "hvs.LEAKBV8abcdefghijklmnopqrstuv" }, /LEAKBV8/],
      ["secret value in tokenCount assignment",
        { notes: "tokenCount: sk_live_LEAKBV9abcdefghij" }, /LEAKBV9/],
      ["secret value under publicKey",
        { publicKey: "AGE-SECRET-KEY-1LEAKBV10ABCDEFGHIJKLMNOPQRST" },
        /LEAKBV10/],
    ]);
    // Known sensitive combos are not metadata: blood/insurance
    // keep flagging despite type/policy suffixes.
    await assertWithheld([
      ["bloodType still", { bloodType: "LEAK-blood8" }, /LEAK-blood8/],
      ["insurancePolicy still", { insurancePolicy: "LEAK-ins8" }, /LEAK-ins8/],
    ]);
  });

  it("abbrev/plural URL params withheld board/export/agenda, refused write, not carried import; metadata params kept", async () => {
    await assertWithheld([
      ["freetext creds", { notes: "see https://example.com/x?creds=LEAKFU8a" }, /LEAKFU8a/],
      ["freetext pass", { notes: "see https://example.com/x?pass=LEAKFU8b" }, /LEAKFU8b/],
      ["freetext backupCodes", { notes: "see https://example.com/x?backupCodes=LEAKFU8c" }, /LEAKFU8c/],
    ]);
    const params = ["creds", "pass", "authz", "backupCodes",
      "verificationCodes", "salt", "nonce", "apiCreds", "dbPass",
      "securityQuestions"];
    const benign = ["monkey", "keynote", "author", "page",
      "tokenType", "codeName", "ticketType", "tokenCount",
      "keyMilestone", "authMethod", "sessionCount", "codeReview",
      "client_id", "code_challenge", "state"];
    const urls = params.map((p, i) => `https://example.com/m?${p}=LEAKP8_${i}`);
    benign.forEach((p, i) => urls.push(`https://example.com/ok?${p}=keep${i}`));
    urls.forEach((u, i) => {
      bucket("meetings").push({ id: "m" + i, title: "M" + i, body: "city_council",
        scheduledAt: "2027-01-01T10:00:00Z", virtualUrl: u,
        agenda: ["Budget", "see https://example.com/x?creds=LEAKAGENDA8"],
        status: "scheduled" });
      bucket("documents").push({ id: "d" + i, title: "D" + i, category: "policy",
        bodyText: "B", fileUrl: u, signatures: [] });
    });
    const board = JSON.stringify((await call("vault-board", A)).result);
    const exb = (await call("vault-export", A)).result.content;
    for (const [nm, b] of [["board", board], ["export", exb]]) {
      assert.ok(!/LEAKP8_\d+|LEAKAGENDA8/.test(b), `${nm} no secret params`);
      benign.forEach((p, i) => assert.ok(b.includes(`${p}=keep${i}`),
        `${nm} benign ${p} kept`));
    }
    for (let i = 0; i < params.length; i++) {
      const r = await call("meetings-schedule", A,
        { title: "Mw", body: "city_council", scheduledAt: "2027-01-01T10:00:00Z",
          virtualUrl: `https://example.com/m?${params[i]}=LEAKW8` });
      assert.equal(r.ok, false, `write refuses ${params[i]}`);
    }
    const rd = await call("documents-publish", A,
      { title: "Dw", category: "policy", bodyText: "B",
        fileUrl: "https://example.com/f?creds=LEAKW8d" });
    assert.equal(rd.ok, false, "documents-publish refuses creds fileUrl");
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
        virtualUrl: "https://example.com/m?creds=LEAKIMPORT8a",
        agenda: ["ok", "https://example.com/x?backupCodes=LEAKIMPORT8b"] }],
      documents: [{ title: "Di", bodyText: "B", category: "policy",
        fileUrl: "https://example.com/f?pass=LEAKIMPORT8c" }],
    } };
    await call("vault-import", A, { content: JSON.stringify(payload) });
    const blob = JSON.stringify((await call("vault-board", A)).result)
      + ((await call("vault-export", A)).result?.content || "");
    assert.ok(!/LEAKIMPORT8/.test(blob), "import secret params not carried");
  });

  it("anon/guest tally + all 11 bench actions never echo new shapes", async () => {
    bucket("permits", "anon").push({ id: "pa", recordNumber: "PA",
      kind: "fence", feeUsd: 1, paid: false, status: "applied" });
    for (const ctx of [ANON, GUEST]) {
      const board = await call("vault-board", ctx);
      assert.equal(board.result?.counts?.permits, 0,
        `anon board empty ${ctx.actor.userId}`);
      const r = await call("advocacy-bill-tally", ctx,
        { billId: "hvs.LEAKTALLY8abcdefghijklmnopqrstuv" });
      assert.ok(!/LEAKTALLY8/.test(JSON.stringify(r)),
        `tally ${ctx.actor.userId} no echo: ${JSON.stringify(r)}`);
      const ex = await call("vault-export", ctx);
      assert.equal(ex.ok, false, `anon export refused ${ctx.actor.userId}`);
    }
    const sens = "Case creds: LEAKBENCH8a "
      + "hvs.LEAKBENCH8babcdefghijklmnopqrstuv "
      + "https://example.com/x?creds=LEAKBENCH8c backupCodes: LEAKBENCH8d";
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
      assert.ok(!/LEAKBENCH8/.test(JSON.stringify(r)),
        `anon ${nm} scrubbed: ${JSON.stringify(r).slice(0, 240)}`);
    }
  });
});
