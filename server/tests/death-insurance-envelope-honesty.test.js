// Sealed Envelope honesty pins — wishes encrypted at rest, fail-closed,
// cross-user isolation, no money/legal-effect/automatic-release claims,
// metadata-only Inheritance handoff, Calendar reminder dedupe.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerInsuranceActions from "../domains/insurance.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(`insurance.${name}`);
  if (!fn) throw new Error(`insurance.${name} not registered`);
  return fn(ctx, input);
}
before(() => {
  globalThis._concordSaveStateDebounced = () => {};
  registerInsuranceActions(register);
});
beforeEach(() => {
  globalThis._concordSTATE = {};
  process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY = "test-envelope-key-not-a-real-secret";
  delete globalThis.__concordLensActions;
});
const A = { actor: { userId: "owner_a" } };
const B = { actor: { userId: "stranger_b" } };
const WISH = "TEST wishes: the blue folder goes to my sister. Fake test text only.";

describe("sealed envelope — encryption + isolation", () => {
  it("seals wishes encrypted: plaintext nowhere in STATE or get payload", async () => {
    const sealed = await call("envelope-wishes-seal", A, { text: WISH, confirm: true });
    assert.equal(sealed.ok, true);
    assert.equal(sealed.result.wishes.sealed, true);
    assert.equal(JSON.stringify(globalThis._concordSTATE, (k, v) => v instanceof Map ? [...v] : v).includes("blue folder"), false);
    const got = await call("envelope-get", A, {});
    assert.equal(JSON.stringify(got).includes("blue folder"), false);
    assert.equal(got.result.wishes.version, 1);
    assert.equal(got.result.checklist.wishesSealed, true);
  });
  it("fail-closed without encryption key: refuses, stores nothing", async () => {
    delete process.env.CONCORD_ENVELOPE_ENCRYPTION_KEY;
    const r = await call("envelope-wishes-seal", A, { text: WISH, confirm: true });
    assert.equal(r.ok, false);
    assert.match(r.error, /encryption_not_configured/);
    assert.match(r.message, /CONCORD_ENVELOPE_ENCRYPTION_KEY/);
    const got = await call("envelope-get", A, {});
    assert.equal(got.result.wishes.version, 0);
  });
  it("owner open requires explicit confirm; returns text; reseal audits", async () => {
    await call("envelope-wishes-seal", A, { text: WISH, confirm: true });
    const noConfirm = await call("envelope-wishes-open", A, {});
    assert.equal(noConfirm.ok, false);
    const opened = await call("envelope-wishes-open", A, { confirm: true });
    assert.equal(opened.result.text, WISH);
    const resealed = await call("envelope-wishes-reseal", A, { confirm: true });
    assert.equal(resealed.result.wishes.sealed, true);
    const got = await call("envelope-get", A, {});
    const events = got.result.audit.map((a) => a.event);
    assert.deepEqual(events.slice(-3), ["wishes_sealed", "wishes_opened_by_owner", "wishes_resealed"]);
    assert.equal(JSON.stringify(got.result.audit).includes("blue folder"), false);
  });
  it("cross-user: stranger gets own empty plan, cannot open/export owner's wishes", async () => {
    await call("envelope-wishes-seal", A, { text: WISH, confirm: true });
    await call("envelope-beneficiary-add", A, { name: "TEST Sister", group: "Family", contact: "sister@example.com", status: "confirmed" });
    const gotB = await call("envelope-get", B, {});
    assert.equal(gotB.result.beneficiaries.total, 0);
    assert.equal(gotB.result.wishes.version, 0);
    const openB = await call("envelope-wishes-open", B, { confirm: true });
    assert.equal(openB.ok, false);
    const expB = await call("envelope-export", B, { format: "json" });
    assert.equal(expB.result.content.includes("blue folder"), false);
    assert.equal(expB.result.content.includes("sister@example.com"), false);
    const anon = await call("envelope-get", { actor: {} }, {});
    assert.equal(anon.ok, false);
  });
  it("versions encrypted: second seal keeps v1, open returns latest", async () => {
    await call("envelope-wishes-seal", A, { text: WISH, confirm: true });
    await call("envelope-wishes-seal", A, { text: "TEST wishes v2 fake text", confirm: true });
    const got = await call("envelope-get", A, {});
    assert.equal(got.result.wishes.version, 2);
    assert.equal(got.result.wishes.versions.length, 2);
    const opened = await call("envelope-wishes-open", A, { confirm: true });
    assert.equal(opened.result.text, "TEST wishes v2 fake text");
  });
});

describe("sealed envelope — money/legal/trigger honesty", () => {
  it("amount/premium/payout/share fields stripped, never stored", async () => {
    const r = await call("envelope-beneficiary-add", A, { name: "TEST Charity", group: "Charity", status: "needs-check", amount: 50000, premium: 99, payout: 1, sharePct: 40 });
    assert.equal(r.ok, true);
    const stored = JSON.stringify(globalThis._concordSTATE, (k, v) => v instanceof Map ? [...v] : v);
    assert.equal(/50000|sharePct|premium|payout/.test(stored), false);
    assert.equal(r.result.beneficiaries.total, 1);
    assert.equal(r.result.beneficiaries.groups[0].needsCheck, 1);
  });
  it("beneficiary aggregate reconciles; contact masked in get, excluded from export", async () => {
    await call("envelope-beneficiary-add", A, { name: "TEST One", group: "Family", contact: "one@example.com", status: "confirmed" });
    await call("envelope-beneficiary-add", A, { name: "TEST Two", group: "Family", contact: "two@example.com", status: "confirmed" });
    await call("envelope-beneficiary-add", A, { name: "TEST Org", group: "Charity", status: "needs-check" });
    const got = await call("envelope-get", A, {});
    assert.equal(got.result.beneficiaries.total, 3);
    assert.equal(got.result.beneficiaries.groups.reduce((a, g) => a + g.count, 0), 3);
    assert.equal(JSON.stringify(got).includes("one@example.com"), false);
    const exp = await call("envelope-export", A, { format: "csv" });
    assert.equal(exp.result.content.includes("example.com"), false);
    assert.match(exp.result.content, /"Family","2","2","0"/);
  });
  it("trigger: refused without confirmer; recorded process releases/delivers nothing", async () => {
    await call("envelope-wishes-seal", A, { text: WISH, confirm: true });
    const early = await call("envelope-trigger-record", A, { confirm: true });
    assert.equal(early.ok, false);
    await call("envelope-confirmer-set", A, { name: "TEST Confirmer", relationship: "friend", contact: "c@example.com" });
    const r = await call("envelope-trigger-record", A, { confirm: true, note: "TEST recorded confirmation" });
    assert.equal(r.ok, true);
    assert.equal(r.result.trigger.released, false);
    assert.equal(r.result.trigger.delivered, false);
    assert.match(r.result.trigger.note, /nothing is released or delivered automatically/i);
    const got = await call("envelope-get", A, {});
    assert.equal(got.result.wishes.sealed, true);
    assert.match(got.result.honesty.notLegal, /not a will/i);
    assert.match(got.result.honesty.noAutoDetect, /cannot detect or verify/i);
  });
  it("checklist states agree: review date only when set; documents X of Y named missing", async () => {
    let got = await call("envelope-get", A, {});
    assert.equal(got.result.checklist.reviewDateSet, false);
    assert.equal(got.result.review.date, null);
    await call("envelope-document-add", A, { label: "Policy document", source: "on-your-computer", status: "missing" });
    await call("envelope-document-add", A, { label: "Signed wishes page", source: "on-your-computer", status: "gathered" });
    await call("envelope-review-set", A, { date: "2027-01-15" });
    got = await call("envelope-get", A, {});
    assert.equal(got.result.documents.gathered, 1);
    assert.equal(got.result.documents.total, 2);
    assert.deepEqual(got.result.documents.missing, ["Policy document"]);
    assert.equal(got.result.checklist.reviewDateSet, true);
    assert.equal(got.result.review.date, "2027-01-15");
    assert.match(got.result.nextStep, /Policy document/);
  });
});

describe("sealed envelope — ecosystem transfer", () => {
  it("Inheritance handoff metadata-only, idempotent, verified in estate record", async () => {
    await call("envelope-beneficiary-add", A, { name: "TEST Sister", group: "Family", contact: "sister@example.com", status: "confirmed" });
    await call("envelope-wishes-seal", A, { text: WISH, confirm: true });
    await call("envelope-document-add", A, { label: "Policy document", source: "on-your-computer", status: "gathered" });
    const first = await call("envelope-send-inheritance", A, {});
    assert.equal(first.ok, true);
    assert.equal(first.result.deduped, false);
    const estate = globalThis._concordSTATE.inheritanceEstates.get("owner_a");
    assert.equal(estate.sealedEnvelopeSummary.beneficiaryTotal, 1);
    assert.equal(estate.sealedEnvelopeSummary.wishesSealed, true);
    const blob = JSON.stringify(estate.sealedEnvelopeSummary);
    assert.equal(blob.includes("blue folder"), false);
    assert.equal(blob.includes("sister@example.com"), false);
    assert.equal(blob.includes("TEST Sister"), false);
    const second = await call("envelope-send-inheritance", A, {});
    assert.equal(second.result.deduped, true);
    assert.equal(second.result.summary.version, first.result.summary.version);
  });
  it("Calendar reminder server-confirmed and deduped; honest when unavailable", async () => {
    await call("envelope-review-set", A, { date: "2027-01-15" });
    const noCal = await call("envelope-review-reminder", A, {});
    assert.equal(noCal.ok, true);
    assert.equal(noCal.result.calendarConfirmed, false);
    const created = [];
    globalThis.__concordLensActions = new Map([["calendar.events-create", (ctx, _a, params) => {
      created.push(params);
      return { ok: true, result: { event: { id: "evt_test_1", title: params.title, start: params.start } } };
    }]]);
    const r = await call("envelope-review-reminder", A, {});
    assert.equal(r.result.calendarConfirmed, true);
    assert.equal(r.result.eventId, "evt_test_1");
    const again = await call("envelope-review-reminder", A, {});
    assert.equal(again.result.deduped, true);
    assert.equal(created.length, 1);
    assert.match(created[0].title, /Review your sealed envelope plan/);
  });
  it("export excludes sealed content by default; decrypted export needs explicit confirm + warning", async () => {
    await call("envelope-wishes-seal", A, { text: WISH, confirm: true });
    const plain = await call("envelope-export", A, { format: "json" });
    assert.equal(plain.result.content.includes("blue folder"), false);
    assert.equal(plain.result.includesSealedContent, false);
    const refused = await call("envelope-export", A, { format: "json", includeWishes: true });
    assert.equal(refused.ok, false);
    const full = await call("envelope-export", A, { format: "json", includeWishes: true, confirmDecrypted: true });
    assert.equal(full.result.content.includes("blue folder"), true);
    assert.match(full.result.warning, /decrypted/i);
  });
});
