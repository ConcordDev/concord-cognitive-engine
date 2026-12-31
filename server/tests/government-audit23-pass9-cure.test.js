// Government AUDIT-23 pass-9 cure pins (lens 23/50, send-back
// 2026-12-28). Structural: assignment values are rescanned for
// inner labelled assignments regardless of outer label/metadata
// exemption; common syntax (XML element, CSV header+row, CLI
// space form, curl -u, netrc, multipart field, SQL column list)
// classifies through the shared label classifier; bare
// credential-hash shapes (bcrypt/argon2/apr1/sha512crypt/
// md5crypt) flag with format floors; -ses->-sis stemming and
// locationHistory/hivStatus/kerberosTicket combos classify.
// Benign outer+inner, syntax, and dollar-amount controls stay
// clean. Each pin fails on 174cae861. Fake fixtures only.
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

describe("government AUDIT-23 pass-9 cure", () => {
  it("inner labelled assignments scanned regardless of outer label; benign outer+inner clean", async () => {
    await assertWithheld([
      ["budget session", { notes: "budget: session=LEAKBUD9abcdefghij" }, /LEAKBUD9/],
      ["budget creds", { notes: "budget: creds=LEAKBCR9abcdefghij" }, /LEAKBCR9/],
      ["notes session", { notes: "notes: session=LEAKNSE9abcdefghij" }, /LEAKNSE9/],
      ["cookiePolicy session", { notes: "cookiePolicy: session=LEAKCPS9abcdefghij" }, /LEAKCPS9/],
      ["authMethod session", { notes: "authMethod: session=LEAKAMS9abcdefghij" }, /LEAKAMS9/],
      ["sessionNotes session", { notes: "sessionNotes: session=LEAKSNS9abcdefghij" }, /LEAKSNS9/],
      ["tokenCount creds", { notes: "tokenCount: creds=LEAKTCC9abcdefghij" }, /LEAKTCC9/],
      ["deep nest", { notes: "budget: notes: creds=LEAKDEEP9abcdefghij" }, /LEAKDEEP9/],
      ["inner colon", { notes: "budget: session: LEAKINCOL9abcdefghij" }, /LEAKINCOL9/],
      ["inner ssn", { notes: "agenda: ssn=LEAKISSN9abcdefghij" }, /LEAKISSN9/],
    ]);
    await assertClean({ notes: "budget: city=Hall" }, "benign budget city");
    await assertClean({ notes: "notes: tokenCount=42" }, "benign inner tokenCount");
    await assertClean({ notes: "cookiePolicy: flavor=oat" }, "benign cookiePolicy flavor");
    await assertClean({ notes: "tokenCount: sessionCount=3" }, "benign inner sessionCount");
    await assertClean({ notes: "sessionNotes: agenda=budget" }, "benign sessionNotes agenda");
    await assertClean({ notes: "budget: total=100 sessionCount: 7" }, "benign totals");
  });

  it("common syntax variants withheld via classifier; benign syntax clean", async () => {
    await assertWithheld([
      ["XML password element", { notes: "<password>LEAKXML9abcdefghij</password>" }, /LEAKXML9/],
      ["XML apiKey element", { notes: "<apiKey>LEAKXAK9abcdefghij</apiKey>" }, /LEAKXAK9/],
      ["XML ssn element", { notes: "<ssn>LEAKXSSN9abcdefghij</ssn>" }, /LEAKXSSN9/],
      ["CSV password column", { notes: "name,password\nAna,LEAKCSV9abcdefghij" }, /LEAKCSV9/],
      ["CSV ssn column", { notes: "name,ssn\nAna,LEAKCSSN9abcdefghij" }, /LEAKCSSN9/],
      ["CLI --password space", { notes: "deploy --password LEAKCLI9abcdefghij --env prod" }, /LEAKCLI9/],
      ["CLI --api-key space", { notes: "deploy --api-key LEAKCAK9abcdefghij --env prod" }, /LEAKCAK9/],
      ["CLI --session space", { notes: "deploy --session LEAKCSE9abcdefghij --env prod" }, /LEAKCSE9/],
      ["CLI --session= form", { notes: "deploy --session=LEAKCEQ9abcdefghij --env prod" }, /LEAKCEQ9/],
      ["curl -u", { notes: "curl -u admin:LEAKCURL9abcdefghij https://example.com" }, /LEAKCURL9/],
      ["curl --user", { notes: "curl --user admin:LEAKCUSR9abcdefghij https://example.com" }, /LEAKCUSR9/],
      ["netrc", { notes: "machine api.example.com login ana password LEAKNET9abcdefghij" }, /LEAKNET9/],
      ["multipart password", { notes: "Content-Disposition: form-data; name=\"password\"\n\nLEAKMP9abcdefghij" }, /LEAKMP9/],
      ["multipart apiKey", { notes: "Content-Disposition: form-data; name=\"apiKey\"\n\nLEAKMPAK9abcdefghij" }, /LEAKMPAK9/],
      ["SQL insert password", { notes: "INSERT INTO users (name,password) VALUES ('Ana','LEAKSQL9abcdefghij')" }, /LEAKSQL9/],
      ["SQL insert ssn", { notes: "INSERT INTO t (password,ssn) VALUES ('x','LEAKSQLS9abcdefghij')" }, /LEAKSQLS9/],
    ]);
    await assertClean({ notes: "<name>Ana</name><city>Hall</city>" }, "benign XML");
    await assertClean({ notes: "<tokenCount>42</tokenCount>" }, "benign XML tokenCount");
    await assertClean({ notes: "name,city\nAna,Hall" }, "benign CSV");
    await assertClean({ notes: "name,tokenCount\nAna,42" }, "benign CSV tokenCount");
    await assertClean({ notes: "deploy --env prod --format json --token-count 42" }, "benign CLI");
    await assertClean({ notes: "curl https://example.com/status" }, "benign curl");
    await assertClean({ notes: "machine learning login page password policy posted" }, "benign netrc-like prose");
    await assertClean({ notes: "Content-Disposition: form-data; name=\"city\"\n\nHall" }, "benign multipart");
    await assertClean({ notes: "INSERT INTO t (name,city) VALUES ('Ana','Hall')" }, "benign SQL");
    await assertClean({ notes: "INSERT INTO t (name,tokenCount) VALUES ('Ana','42')" }, "benign SQL tokenCount");
  });

  it("bare credential hashes withheld; benign dollar amounts clean", async () => {
    await assertWithheld([
      ["bcrypt", { notes: "hash $2b$12$LEAKBC9abcdefghijklmnopqrstuvwx" }, /LEAKBC9/],
      ["argon2id", { notes: "$argon2id$v=19$m=65536$LEAKAR9abcdefghij" }, /LEAKAR9/],
      ["htpasswd apr1", { notes: "ana:$apr1$xyz$LEAKAPR9abcdefghij" }, /LEAKAPR9/],
      ["sha512crypt", { notes: "$6$saltstring$LEAKSH9abcdefghijklmnopqrstuv" }, /LEAKSH9/],
      ["md5crypt", { notes: "$1$salt$LEAKMD9abcdefghijklm" }, /LEAKMD9/],
      ["Mapbox sk.eyJ", { notes: "sk.eyJ1IjoiYSJ9.LEAKMB9abcdefghijklmnopqrstuv" }, /LEAKMB9/],
    ]);
    await assertClean({ notes: "budget $2.50 and $6 fee, $1,000 total, $12.99 each" }, "benign dollars");
    await assertClean({ notes: "price $100, was $250" }, "benign prices");
  });

  it("diagnoses stemming + locationHistory/hivStatus/kerberosTicket classify as assignments and keys", async () => {
    await assertWithheld([
      ["diagnoses", { notes: "diagnoses: LEAKDIA9abcdefghij" }, /LEAKDIA9/],
      ["locationHistory", { notes: "locationHistory: LEAKLH9abcdefghij" }, /LEAKLH9/],
      ["hivStatus", { notes: "hivStatus: LEAKHIV9abcdefghij" }, /LEAKHIV9/],
      ["kerberosTicket", { notes: "kerberosTicket: LEAKKER9abcdefghij" }, /LEAKKER9/],
    ]);
    for (const k of ["diagnoses", "locationHistory", "hivStatus", "kerberosTicket"]) {
      const rr = await call("redaction_review", A, {},
        { id: "r", title: "Doc", meta: {}, data: { [k]: "LEAKKEY9val" } });
      assert.equal(rr.result?.status, "needs_redaction", `key ${k}: ${JSON.stringify(rr.result)}`);
    }
    await assertClean({ notes: "classes: yoga, locationName: City Hall" }, "benign classes/locationName");
  });

  it("anon/guest tally + bench never echo new shapes; URL params withheld/refused/not carried", async () => {
    for (const ctx of [ANON, GUEST]) {
      const r = await call("advocacy-bill-tally", ctx,
        { billId: "budget: session=LEAKTALLY9abcdefghij" });
      assert.ok(!/LEAKTALLY9/.test(JSON.stringify(r)), `tally ${ctx.actor.userId}`);
    }
    const sens = "budget: session=LEAKBENCH9a <password>LEAKBENCH9b</password> $2b$12$LEAKBENCH9cabcdefghijklmnopqrstuv";
    for (const [nm, data] of [
      ["budget_report", { budget: 100, spent: 10, lineItems: [{ category: sens, budgeted: 5, spent: 1 }] }],
      ["docket_report", { caseId: sens, parties: [sens], hearings: [{ date: "2027-01-01", title: sens }] }],
      ["schedule_hearing", { caseType: "civil", parties: [sens], location: sens }],
    ]) {
      const r = await call(nm, ANON, {}, { id: sens, title: sens, meta: { status: sens }, data });
      assert.ok(!/LEAKBENCH9/.test(JSON.stringify(r)), `anon ${nm}: ${JSON.stringify(r).slice(0, 200)}`);
    }
    // diagnoses/locationHistory URL params: legacy withheld, write refused, import not carried
    bucket("meetings").push({ id: "m9", title: "M9", body: "city_council",
      scheduledAt: "2027-01-01T10:00:00Z",
      virtualUrl: "https://example.com/m?diagnoses=LEAKURL9a",
      agenda: ["Budget", "see https://example.com/x?locationHistory=LEAKURL9b"],
      status: "scheduled" });
    const board = JSON.stringify((await call("vault-board", A)).result);
    const exb = (await call("vault-export", A)).result.content;
    assert.ok(!/LEAKURL9/.test(board + exb), "legacy diagnoses/locationHistory params withheld");
    const w = await call("meetings-schedule", A, { title: "Mw", body: "city_council",
      scheduledAt: "2027-01-01T10:00:00Z",
      virtualUrl: "https://example.com/m?hivStatus=LEAKW9" });
    assert.equal(w.ok, false, `write refuses hivStatus: ${JSON.stringify(w).slice(0, 160)}`);
    globalThis._concordSTATE = {};
    const payload = { kind: "concord-townclerk-vault", version: 1, records: {
      meetings: [{ title: "Mi", body: "city_council",
        scheduledAt: "2027-01-01T10:00:00Z", status: "scheduled",
        virtualUrl: "https://example.com/m?kerberosTicket=LEAKIMP9a", agenda: ["ok"] }],
    } };
    await call("vault-import", A, { content: JSON.stringify(payload) });
    const blob = JSON.stringify((await call("vault-board", A)).result)
      + ((await call("vault-export", A)).result?.content || "");
    assert.ok(!/LEAKIMP9/.test(blob), "import kerberosTicket param not carried");
  });
});
