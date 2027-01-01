// Estate Box honesty pins — record only, one document one state, counts
// reconcile, private contacts masked/excluded, wishes version only on
// record, Calendar reminder deduped, no legal-effect claims in payloads.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerInheritanceActions from "../domains/inheritance.js";
import { collectLensExport } from "../lib/lens-export.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`inheritance.${name}`);
  if (!fn) throw new Error(`inheritance.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerInheritanceActions(register); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });

const A = { actor: { userId: "user_a" } };
const B = { actor: { userId: "user_b" } };

describe("estate box — documents", () => {
  it("values are stripped, never stored; counts reconcile; missing separate", () => {
    const r = call("box_add_document", A, { name: "TEST will copy", source: "Scanned copy", value: 500000, valueCc: 99, price: 1, amount: 2 });
    assert.equal(r.ok, true);
    assert.equal("value" in r.result.document, false);
    assert.equal("valueCc" in r.result.document, false);
    call("box_add_document", A, { name: "TEST deed", source: "Original at home", state: "needs_check" });
    call("box_add_missing", A, { name: "executor contact sheet" });
    const o = call("box_overview", A).result;
    assert.equal(o.documentTotal, 2);
    assert.equal(o.laneCounts.gathered + o.laneCounts.needs_check + o.laneCounts.signed + o.laneCounts.stored, o.documentTotal);
    assert.equal(o.missing.length, 1);
    assert.equal(o.missingCountsInLanes, false);
    assert.equal(JSON.stringify(o).includes("500000"), false);
  });

  it("one document one state; signed needs a recorded date, stored needs a place", () => {
    const d = call("box_add_document", A, { name: "TEST papers", source: "On your computer" }).result.document;
    assert.equal(call("box_move_document", A, { documentId: d.id, toState: "signed" }).ok, false);
    assert.equal(call("box_move_document", A, { documentId: d.id, toState: "stored" }).ok, false);
    assert.equal(call("box_move_document", A, { documentId: d.id, toState: "gathered" }).ok, false);
    const signed = call("box_move_document", A, { documentId: d.id, toState: "signed", signedDate: "2026-12-01" });
    assert.equal(signed.ok, true);
    assert.equal(signed.result.document.signedBasis, "user-recorded");
    const stored = call("box_move_document", A, { documentId: d.id, toState: "stored", storageLocation: "Home file box (your words)" });
    assert.equal(stored.ok, true);
    const o = call("box_overview", A).result;
    assert.equal(o.documents.filter((x) => x.id === d.id).length, 1);
    assert.equal(o.laneCounts.stored, 1);
    assert.equal(o.laneCounts.gathered, 0);
  });

  it("cross-user isolation: B sees an empty box, cannot move A's document", () => {
    const d = call("box_add_document", A, { name: "TEST private doc", source: "Scanned copy" }).result.document;
    assert.equal(call("box_overview", B).result.documentTotal, 0);
    assert.equal(call("box_move_document", B, { documentId: d.id, toState: "needs_check" }).ok, false);
    assert.equal(call("box_overview", {}).ok, false);
  });

  it("fulfilling a missing slot removes it from missing, adds one document", () => {
    const m = call("box_add_missing", A, { name: "executor contact sheet" }).result.missingItem;
    const r = call("box_add_document", A, { name: "Executor contact sheet", source: "On your computer", missingId: m.id });
    assert.equal(r.ok, true);
    const o = call("box_overview", A).result;
    assert.equal(o.missing.length, 0);
    assert.equal(o.documentTotal, 1);
  });
});

describe("estate box — assets, executors, wishes", () => {
  it("asset aggregate is counts only; value stripped", () => {
    call("box_add_asset_record", A, { label: "TEST house", category: "Home and property", value: 123456, valueCc: 5 });
    call("box_add_asset_record", A, { label: "TEST keepsake", category: "Keepsakes" });
    const o = call("box_overview", A).result;
    assert.equal(o.assetTotal, 2);
    assert.deepEqual(o.assetsByCategory["Home and property"], { count: 1 });
    assert.equal(JSON.stringify(o.assets).includes("123456"), false);
    assert.equal(o.assets.every((a) => !("valueCc" in a) && !("value" in a)), true);
  });

  it("executor contact masked in overview and excluded from export; counts reconcile", () => {
    call("box_add_executor", A, { name: "TEST Executor One", role: "executor", contact: "secret-contact@example.test", status: "confirmed" });
    call("box_add_executor", A, { name: "TEST Backup", role: "backup", contact: "555-0100", status: "needs_check" });
    const o = call("box_overview", A).result;
    assert.equal(o.executorCounts.total, 2);
    assert.equal(o.executorCounts.confirmed + o.executorCounts.needsCheck, 2);
    assert.equal(JSON.stringify(o).includes("secret-contact@example.test"), false);
    assert.equal(JSON.stringify(o).includes("555-0100"), false);
    const ex = call("box_export", A).result;
    assert.equal(ex.json.includes("secret-contact"), false);
    assert.equal(ex.csv.includes("555-0100"), false);
    assert.equal(call("box_overview", B).result.executorCounts.total, 0);
  });

  it("wishes version stamps only when recorded; body owner-only, not in overview/export", () => {
    assert.equal(call("box_overview", A).result.wishes.latestVersion, null);
    const w1 = call("box_record_wishes", A, { title: "TEST wishes", body: "TEST private wishes body" });
    assert.equal(w1.result.version, 1);
    const w2 = call("box_record_wishes", A, { title: "TEST wishes", body: "TEST revised body" });
    assert.equal(w2.result.version, 2);
    const o = call("box_overview", A).result;
    assert.equal(o.wishes.latestVersion, 2);
    assert.equal(JSON.stringify(o).includes("private wishes body"), false);
    assert.equal(call("box_get_wishes", A, { version: 1 }).result.wishes.body, "TEST private wishes body");
    assert.equal(call("box_get_wishes", B, { version: 1 }).ok, false);
    assert.equal(call("box_export", A).result.json.includes("private wishes body"), false);
  });

  it("overview carries no legal-effect claim and names money-off basis", () => {
    const o = call("box_overview", A).result;
    assert.equal(o.legalEffect, "none");
    assert.equal(o.moneyOff, true);
    assert.match(o.honestyNote, /not legal advice/i);
    assert.match(o.honestyNote, /Nothing moves or is paid/i);
  });
});

describe("estate box — review reminder + timeline + export", () => {
  it("Calendar reminder server-confirmed once, deduped on re-send same date", async () => {
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", (ctx, _a, params) => {
      calls += 1;
      return { ok: true, result: { event: { id: `evt_${calls}`, title: params.title, start: params.start } } };
    }]]);
    const r1 = await call("box_schedule_review", A, { date: "2027-01-15" });
    assert.equal(r1.ok, true);
    assert.equal(r1.result.review.reminderStatus, "calendar-confirmed");
    const r2 = await call("box_schedule_review", A, { date: "2027-01-15" });
    assert.equal(r2.result.deduped, true);
    assert.equal(calls, 1);
    const o = call("box_overview", A).result;
    assert.equal(o.review.date, "2027-01-15");
    assert.equal(o.timeline.some((e) => e.kind === "review"), true);
  });

  it("without Calendar dispatch, review is a record only — never claimed reminded", async () => {
    const r = await call("box_schedule_review", A, { date: "2027-02-01" });
    assert.equal(r.ok, true);
    assert.equal(r.result.review.reminderStatus, "record-only");
    assert.equal(r.result.review.calendarEventId, null);
  });

  it("timeline is real recorded events in order; export has provenance, no values", () => {
    // Long enough that a random id or a timestamp can't contain it by chance ("777" did, now and then).
    call("box_add_document", A, { name: "TEST doc", source: "Scanned copy", value: 7770123456789 });
    call("box_record_wishes", A, { body: "TEST body" });
    const o = call("box_overview", A).result;
    assert.equal(o.timeline.length >= 2, true);
    assert.equal(o.timeline.every((e, i, arr) => i === 0 || arr[i - 1].time <= e.time), true);
    const ex = call("box_export", A).result;
    assert.match(ex.json, /provenance/);
    assert.equal(/7,?770,?123,?456,?789/.test(ex.json + ex.csv), false);
    assert.match(ex.csv, /document/);
  });
});

describe("estate box — AUDIT-1 send-back pins", () => {
  it("P1 failed box_update_document is atomic: nothing mutates on refusal", () => {
    const d = call("box_add_document", A, { name: "TEST deed", source: "Original at home", state: "signed", signedDate: "2026-12-01" }).result.document;
    const r = call("box_update_document", A, { documentId: d.id, name: "RENAMED", source: "Changed", notes: "changed", signedDate: "" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "missing_record_detail");
    const after = call("box_overview", A).result.documents.find((x) => x.id === d.id);
    assert.equal(after.name, "TEST deed");
    assert.equal(after.source, "Original at home");
    assert.equal(after.notes, "");
    assert.equal(after.signedDate, "2026-12-01");
    assert.equal(after.state, "signed");
    // Stored lane: clearing the stated place likewise refuses atomically.
    call("box_move_document", A, { documentId: d.id, toState: "stored", storageLocation: "TEST home file box" });
    const r2 = call("box_update_document", A, { documentId: d.id, name: "RENAMED2", storageLocation: "" });
    assert.equal(r2.ok, false);
    const after2 = call("box_overview", A).result.documents.find((x) => x.id === d.id);
    assert.equal(after2.name, "TEST deed");
    assert.equal(after2.storageLocation, "TEST home file box");
    // A valid update still applies.
    const ok = call("box_update_document", A, { documentId: d.id, name: "TEST deed v2" });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.document.name, "TEST deed v2");
  });

  it("P1 legacy list_executors masks contact and owner assertion is not consent", () => {
    call("box_add_executor", A, { name: "TEST Executor One", role: "executor", contact: "secret@example.test", status: "confirmed" });
    const list = call("list_executors", A).result;
    assert.equal(JSON.stringify(list).includes("secret@example.test"), false);
    assert.equal(list.executors[0].contact, undefined);
    assert.match(list.executors[0].contactMasked, /•••@example\.test/);
    assert.notEqual(list.executors[0].consentStatus, "accepted");
    assert.equal(list.executors[0].boxStatus, "confirmed");
    assert.equal(list.consentSummary.accepted, 0);
    assert.equal(list.fullyConsented, false);
    assert.equal(call("estate_overview", A).result.executorsConsented, 0);
    assert.equal(call("box_overview", A).result.executors[0].consentStatus, null);
    // Toggling box status never manufactures consent either.
    const id = list.executors[0].id;
    call("box_update_executor", A, { executorId: id, status: "needs_check" });
    call("box_update_executor", A, { executorId: id, status: "confirmed" });
    assert.notEqual(call("list_executors", A).result.executors[0].consentStatus, "accepted");
    // AUDIT-2: an executor with no invited user id has nobody who can
    // consent — the owner cannot respond on their behalf.
    const legacy = call("assign_executor", A, { name: "TEST Legacy", role: "trustee" }).result.executor;
    assert.equal(legacy.consentStatus, "pending");
    const resp = call("respond_executor_consent", A, { executorId: legacy.id, decision: "accepted" });
    assert.equal(resp.ok, false, "owner self-respond must be refused");
    assert.equal(call("list_executors", A).result.consentSummary.accepted, 0);
  });

  it("P2 reminder date change moves the Calendar event, never orphans it", async () => {
    const creates = []; const updates = []; const deletes = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", (ctx, _a, params) => { creates.push(params); return { ok: true, result: { event: { id: `evt_${creates.length}`, title: params.title, start: params.start } } }; }],
      ["calendar.events-update", (ctx, _a, params) => { updates.push(params); return { ok: true, result: { event: { id: params.id, start: params.start } } }; }],
      ["calendar.events-delete", (ctx, _a, params) => { deletes.push(params); return { ok: true, result: { deleted: true } }; }],
    ]);
    const r1 = await call("box_schedule_review", A, { date: "2027-01-15" });
    assert.equal(r1.result.review.calendarEventId, "evt_1");
    const same = await call("box_schedule_review", A, { date: "2027-01-15" });
    assert.equal(same.result.deduped, true);
    assert.equal(creates.length, 1);
    const moved = await call("box_schedule_review", A, { date: "2027-01-22" });
    assert.equal(moved.ok, true);
    assert.equal(moved.result.review.date, "2027-01-22");
    assert.equal(moved.result.review.calendarEventId, "evt_1");
    assert.equal(moved.result.review.reminderStatus, "calendar-confirmed");
    assert.equal(creates.length, 1, "date change must not create a second event");
    assert.equal(updates.length, 1);
    assert.equal(updates[0].id, "evt_1");
    assert.match(updates[0].start, /^2027-01-22/);
    assert.equal(deletes.length, 0);
  });

  it("P2 reminder move falls back to delete+create; if old event cannot be removed, nothing changes", async () => {
    let creates = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", () => { creates += 1; return { ok: true, result: { event: { id: `evt_${creates}` } } }; }],
      ["calendar.events-update", () => ({ ok: false, error: "event not found" })],
      ["calendar.events-delete", () => ({ ok: true, result: { deleted: true } })],
    ]);
    await call("box_schedule_review", A, { date: "2027-01-15" });
    const moved = await call("box_schedule_review", A, { date: "2027-02-01" });
    assert.equal(moved.ok, true);
    assert.equal(moved.result.review.calendarEventId, "evt_2");
    assert.equal(creates, 2);
    // Now the old event can neither be updated nor deleted: refuse, keep old review.
    globalThis.__concordLensActions.set("calendar.events-delete", () => ({ ok: false, error: "blocked" }));
    const refused = await call("box_schedule_review", A, { date: "2027-03-01" });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /nothing was changed/i);
    const o = call("box_overview", A).result;
    assert.equal(o.review.date, "2027-02-01");
    assert.equal(o.review.calendarEventId, "evt_2");
    assert.equal(creates, 2, "no second event created behind the refusal");
  });

  it("P2 timeline counts the review once (real event only, no synthetic duplicate)", async () => {
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", () => ({ ok: true, result: { event: { id: "evt_1" } } })],
    ]);
    await call("box_schedule_review", A, { date: "2027-01-15" });
    const o = call("box_overview", A).result;
    const reviews = o.timeline.filter((e) => e.kind === "review");
    assert.equal(reviews.length, 1);
    assert.match(reviews[0].label, /2027-01-15/);
    assert.equal(o.timeline.some((e) => e.id === "review-date"), false);
    const ex = call("box_export", A).result;
    assert.equal(JSON.parse(ex.json).timeline.filter((e) => e.kind === "review").length, 1);
  });

  it("P3 impossible calendar dates are refused everywhere, leap day accepted", async () => {
    assert.equal(call("box_add_document", A, { name: "TEST bad", state: "signed", signedDate: "2026-02-31" }).ok, false);
    assert.equal(call("box_overview", A).result.documentTotal, 0);
    const d = call("box_add_document", A, { name: "TEST papers" }).result.document;
    assert.equal(call("box_move_document", A, { documentId: d.id, toState: "signed", signedDate: "2026-02-31" }).ok, false);
    assert.equal(call("box_overview", A).result.documents[0].state, "gathered");
    assert.equal(call("box_move_document", A, { documentId: d.id, toState: "signed", signedDate: "2024-02-29" }).ok, true);
    assert.equal(call("box_update_document", A, { documentId: d.id, signedDate: "2026-04-31" }).ok, false);
    assert.equal(call("box_overview", A).result.documents[0].signedDate, "2024-02-29");
    assert.equal((await call("box_schedule_review", A, { date: "2026-02-31" })).ok, false);
    assert.equal(call("box_overview", A).result.review.date, null);
  });

  it("P3 generic lens export matches box basis: box-only data present, names withheld", async () => {
    call("box_add_document", A, { name: "TEST will copy", source: "Scanned copy" });
    call("box_add_missing", A, { name: "executor contact sheet" });
    call("box_record_wishes", A, { title: "TEST wishes", body: "TEST private wishes body" });
    call("box_add_executor", A, { name: "TEST Executor One", contact: "secret@example.test", status: "confirmed" });
    call("add_beneficiary", A, { name: "TEST Named Person", relationship: "family", sharePct: 0 });
    await call("box_schedule_review", A, { date: "2027-01-15" });
    const out = await collectLensExport({
      runMacro: async () => ({ ok: true, artifacts: [] }),
      domain: "inheritance", ctx: A,
    });
    assert.equal(out.ok, true);
    // AUDIT-2: the WHOLE collector output (provider + state + DTU legs)
    // must match the box basis — no raw state-leg rows beside the
    // sanitized provider row.
    const whole = JSON.stringify(out);
    assert.equal(whole.includes("secret@example.test"), false, "raw contact in generic export");
    assert.equal(whole.includes("private wishes body"), false, "wishes body in generic export");
    assert.equal(whole.includes("TEST Named Person"), false, "beneficiary name in generic export");
    assert.equal(whole.includes("TEST Executor One"), false, "executor name in generic export");
    const rows = (out.artifacts || []).filter((r) => r.type === "estate");
    assert.equal(out.artifacts.length, rows.length, "no extra raw rows beside the provider row");
    assert.equal(rows.length, 1, JSON.stringify(out).slice(0, 400));
    const data = rows[0].data;
    assert.equal(data.documents.length, 1);
    assert.equal(data.missing.length, 1);
    assert.equal(data.wishes.latestVersion, 1);
    assert.equal(data.review.date, "2027-01-15");
    const text = JSON.stringify(rows);
    assert.equal(text.includes("TEST Named Person"), false, "beneficiary name withheld like box export");
    assert.equal(text.includes("TEST Executor One"), false);
    assert.equal(text.includes("secret@example.test"), false);
    assert.equal(text.includes("private wishes body"), false);
    assert.notEqual(data.executors[0].consentStatus, "accepted");
  });
});

describe("estate box — AUDIT-2 send-back pins", () => {
  const C = { actor: { userId: "user_c" } };

  it("P1 consent is recorded only by the invited executor (owner/stranger refused)", () => {
    const ex = call("assign_executor", A, { name: "TEST Invited", role: "executor", executorUserId: "user_b" }).result.executor;
    // Owner cannot manufacture the invited executor's consent.
    const byOwner = call("respond_executor_consent", A, { estateUserId: "user_a", executorId: ex.id, decision: "accepted" });
    assert.equal(byOwner.ok, false, "owner respond for invited executor must be refused");
    // A stranger with the ids cannot either.
    const byStranger = call("respond_executor_consent", C, { estateUserId: "user_a", executorId: ex.id, decision: "accepted" });
    assert.equal(byStranger.ok, false, "stranger respond must be refused");
    // Refusals changed nothing.
    let list = call("list_executors", A).result;
    assert.equal(list.consentSummary.accepted, 0);
    assert.equal(list.consentSummary.pending, 1);
    assert.equal(list.fullyConsented, false);
    assert.equal(call("estate_overview", A).result.executorsConsented, 0);
    // The invited executor themselves can respond.
    const byInvited = call("respond_executor_consent", B, { estateUserId: "user_a", executorId: ex.id, decision: "accepted" });
    assert.equal(byInvited.ok, true, JSON.stringify(byInvited));
    assert.equal(byInvited.result.executor.consentStatus, "accepted");
    assert.equal(byInvited.result.allExecutorsConsented, true);
    list = call("list_executors", A).result;
    assert.equal(list.consentSummary.accepted, 1);
    assert.equal(list.fullyConsented, true);
    // Decline by the invited executor also records; owner cannot flip it back.
    const ex2 = call("assign_executor", A, { name: "TEST Backup Invited", role: "backup", executorUserId: "user_b" }).result.executor;
    assert.equal(call("respond_executor_consent", B, { estateUserId: "user_a", executorId: ex2.id, decision: "declined" }).ok, true);
    assert.equal(call("respond_executor_consent", A, { estateUserId: "user_a", executorId: ex2.id, decision: "accepted" }).ok, false);
    assert.equal(call("list_executors", A).result.consentSummary.declined, 1);
  });

  it("P1 no invited user id → nobody can record consent (owner note stays boxStatus)", () => {
    const ex = call("assign_executor", A, { name: "TEST Uninvited", role: "executor" }).result.executor;
    assert.equal(call("respond_executor_consent", A, { executorId: ex.id, decision: "accepted" }).ok, false);
    assert.equal(call("respond_executor_consent", B, { estateUserId: "user_a", executorId: ex.id, decision: "accepted" }).ok, false);
    const list = call("list_executors", A).result;
    assert.equal(list.consentSummary.accepted, 0);
    assert.equal(list.fullyConsented, false);
  });

  it("minor residual (named): seeded legacy accepted with no respondedAt/boxStatus still reads accepted", () => {
    // Indistinguishable from real pre-box consent, so it is accepted as
    // legacy truth and named here + in the code comment — NOT manufactured
    // by any current write path (pins above).
    const ex = call("assign_executor", A, { name: "TEST Legacy Seeded", role: "executor" }).result.executor;
    const rec = globalThis._concordSTATE.inheritanceEstates.get("user_a").executors.find((x) => x.id === ex.id);
    rec.consentStatus = "accepted"; rec.respondedAt = null; delete rec.boxStatus;
    assert.equal(call("list_executors", A).result.executors[0].consentStatus, "accepted");
  });

  it("P2 full generic collector carries no raw contact/wishes/will/values/beneficiary", async () => {
    call("add_beneficiary", A, { name: "TEST Secret Beneficiary", relationship: "family", sharePct: 37 });
    call("add_asset", A, { label: "TEST house", category: "property", valueCc: 777123 });
    call("author_will", A, { title: "TEST will", body: "TEST secret will body" });
    call("box_add_executor", A, { name: "TEST Secret Executor", contact: "secret@example.test", status: "confirmed" });
    call("box_record_wishes", A, { title: "TEST wishes", body: "TEST secret wishes body" });
    call("box_add_document", A, { name: "TEST will copy", source: "Scanned copy" });
    // A notice addressed to A (raw state leg used to carry notice messages).
    call("assign_executor", A, { name: "TEST Self Notice", role: "witness", executorUserId: "user_a" });
    const runMacro = async (domain, action) =>
      domain === "dtu" ? { ok: true, dtus: [] } : { ok: true, artifacts: [] };
    const out = await collectLensExport({ runMacro, domain: "inheritance", ctx: A });
    assert.equal(out.ok, true);
    const whole = JSON.stringify(out);
    for (const secret of ["secret@example.test", "secret wishes body", "secret will body",
      "TEST Secret Beneficiary", "TEST Secret Executor", "777123", "sharePct", "valueCc",
      "inheritanceEstates", "inheritanceNotices", "invited as witness"]) {
      assert.equal(whole.includes(secret), false, `generic export leaked: ${secret}`);
    }
    // Exactly the one sanitized provider row; sanitized content still present.
    assert.equal(out.artifacts.length, 1, JSON.stringify(out).slice(0, 600));
    assert.equal(out.artifacts[0].type, "estate");
    assert.equal(out.artifacts[0].data.documents.length, 1);
    assert.equal(out.artifacts[0].data.wishes.latestVersion, 1);
    assert.equal(out.sources.stateRecords, 1);
    // Another user exports nothing of A's.
    const outB = await collectLensExport({ runMacro, domain: "inheritance", ctx: B });
    assert.equal(JSON.stringify(outB).includes("secret"), false);
    assert.equal(outB.artifacts.length, 0);
  });
});
