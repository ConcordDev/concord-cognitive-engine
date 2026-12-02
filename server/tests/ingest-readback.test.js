// FIX-ingest-001 pin: title-less ingest vs the pipeline dedup gate (leg 1)
// and read-back of committed DTUs that live only in the SQL store (leg 2).
//
// The fake dtu.create below models the two live behaviours proven on
// 2026-11-29 (builder05, direct API):
//  - pipelineCommitDTU's dedup gate refuses an exact-title dupe for
//    non-user/import sources ({ok:false, error:"duplicate_blocked"}), and
//    the corpus already holds the constant generated title
//    "Ingested chunk 1";
//  - a committed DTU lands in the SQL `dtus` table (what /api/dtus serves)
//    while the reader process's in-memory STATE.dtus never sees it
//    (multi-process serving), so map-only readers answer empty/404.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const { default: registerIngestActions } = await import("../domains/ingest.js");

const ACTIONS = new Map();
before(() => { registerIngestActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)); });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; });

const call = (name, ctx, params = {}) => ACTIONS.get(`ingest.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);

// ── Fake SQL `dtus` table ──────────────────────────────────────────────────
function makeDb(rows) {
  return {
    rows,
    prepare(sql) {
      if (/WHERE owner_user_id IN \(/.test(sql)) return { all: (...args) => rows.filter((r) => args.includes(r.owner_user_id) || args.includes(r.creator_id)) };
      if (/WHERE owner_user_id = \?/.test(sql)) return { all: (uid) => rows.filter((r) => r.owner_user_id === uid) };
      if (/WHERE id = \?/.test(sql)) return { get: (id) => rows.find((r) => r.id === id) || null };
      throw new Error("unexpected SQL: " + sql);
    },
  };
}

// ── Fake dtu.create with the real dedup gate + SQL-only commit ─────────────
function makeWorld() {
  const rows = [];
  const corpusTitles = new Set(["Ingested chunk 1"]); // held by an earlier ingest, another owner
  let seq = 0;
  const macro = {
    async run(domain, action, input) {
      assert.equal(domain, "dtu"); assert.equal(action, "create");
      if (corpusTitles.has(input.title)) return { ok: false, error: "duplicate_blocked" };
      corpusTitles.add(input.title);
      const id = `dtu_fake_${++seq}`;
      rows.push({
        id,
        owner_user_id: this._uid,
        title: input.title,
        tags_json: JSON.stringify(input.tags || []),
        lens_id: input.domain || null,
        body_json: JSON.stringify({ content: input.content || "" }),
        visibility: "private",
        tier: "regular",
        created_at: new Date().toISOString(),
      });
      return { ok: true, dtu: { id, title: input.title } };
    },
  };
  return { rows, macro };
}

function memberCtx(world, userId = "u1", withDb = true) {
  const macro = { run: (d, a, i) => world.macro.run(d, a, i) };
  world.macro._uid = userId;
  return { actor: { userId, role: "member" }, userId, db: withDb ? makeDb(world.rows) : undefined, macro };
}

const TEXT_A = "The harbour ledger records four ferry crossings before noon, each carrying freight and mail between the two piers, filed under the vessel name for audit.";
const TEXT_B = "A completely different document about mountain weather stations and their winter maintenance rotations across the northern range.";

describe("FIX-ingest-001 leg 1: title-less ingest vs the dedup gate", () => {
  it("creates a title-less ingest even though the corpus holds the constant generated title", async () => {
    const world = makeWorld();
    const ctx = memberCtx(world);
    const out = await call("ingestText", ctx, { text: TEXT_A, chunkSize: 500, chunkOverlap: 50 });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.result.createdCount, 1);
    assert.equal(out.result.failures, 0);
    assert.match(world.rows[0].title, /^Ingested chunk 1 · ing_/);
  });

  it("two title-less ingests of different texts both succeed", async () => {
    const world = makeWorld();
    const ctx = memberCtx(world);
    const a = await call("ingestText", ctx, { text: TEXT_A });
    const b = await call("ingestText", ctx, { text: TEXT_B });
    assert.equal(a.ok, true); assert.equal(b.ok, true);
    assert.equal(world.rows.length, 2);
    assert.notEqual(world.rows[0].title, world.rows[1].title);
  });
});

describe("FIX-ingest-001 leg 2: read-back from the SQL store", () => {
  it("listIngested returns a DTU that exists only in SQL", async () => {
    const world = makeWorld();
    const ctx = memberCtx(world);
    await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const out = await call("listIngested", ctx, {});
    assert.equal(out.ok, true);
    assert.equal(out.result.total, 1);
    assert.equal(out.result.dtus[0].title, "Harbour notes");
    assert.match(out.result.dtus[0].preview, /harbour ledger/);
  });

  it("getIngested resolves a SQL-only DTU with its text", async () => {
    const world = makeWorld();
    const ctx = memberCtx(world);
    const made = await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const id = made.result.created[0].dtuId;
    const out = await call("getIngested", ctx, { dtuId: id });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.result.title, "Harbour notes");
    assert.match(out.result.content, /harbour ledger/);
  });

  it("owner scoping holds on the SQL path", async () => {
    const world = makeWorld();
    const ctx1 = memberCtx(world, "u1");
    const made = await call("ingestText", ctx1, { text: TEXT_A, title: "U1 notes" });
    const id = made.result.created[0].dtuId;
    const ctx2 = memberCtx(world, "u2");
    const list = await call("listIngested", ctx2, {});
    assert.equal(list.result.total, 0);
    const got = await call("getIngested", ctx2, { dtuId: id });
    assert.equal(got.ok, false);
    assert.equal(got.error, "Ingested DTU not found");
  });

  it("marker scoping holds on the SQL path (non-ingested rows stay invisible)", async () => {
    const world = makeWorld();
    world.rows.push({ id: "dtu_other", owner_user_id: "u1", title: "A note", tags_json: "[]", lens_id: "notes", body_json: JSON.stringify({ content: "x" }), visibility: "private", tier: "regular", created_at: new Date().toISOString() });
    const ctx = memberCtx(world);
    const out = await call("listIngested", ctx, {});
    assert.equal(out.result.total, 0);
  });

  it("repeat ingest of the same text dedupes against the SQL record", async () => {
    const world = makeWorld();
    const ctx = memberCtx(world);
    await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const again = await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes again" });
    assert.equal(again.ok, true);
    assert.equal(again.result.dedupedCount, 1);
    assert.equal(world.rows.length, 1);
  });

  it("no-db fallback: the in-memory path still lists (non-regression)", async () => {
    const world = makeWorld();
    globalThis._concordSTATE.dtus.set("dtu_mem", { id: "dtu_mem", title: "Mem ingest", ownerId: "u1", domain: "ingest", tags: ["ingested"], content: "in memory", createdAt: new Date().toISOString() });
    const ctx = memberCtx(world, "u1", false);
    const out = await call("listIngested", ctx, {});
    assert.equal(out.result.total, 1);
    assert.equal(out.result.dtus[0].title, "Mem ingest");
  });
});

// ── Leg 2 under the PROD identity mismatch (circle-back 2026-12-02) ────────
// Live proof: the session's caller id is the account UUID (/api/auth/me),
// while the DTU an ingest creates carries the USERNAME form as its owner
// (dtu.get). The first leg-2 cure matched only the UUID, so in prod the
// list read zero rows, getIngested 404'd its own creates, and a repeat
// ingest duplicated instead of deduping. This ctx reproduces that shape:
// creates stamp the username; the reader carries the UUID + the username
// on its actor, exactly as makeCtx builds it.
function prodCtx(world, { uuid = "uuid-63751ea3", name = "builder05" } = {}) {
  const macro = { run: (d, a, i) => world.macro.run(d, a, i) };
  world.macro._uid = name; // the create path stamps the username form
  return { actor: { userId: uuid, username: name, role: "member" }, userId: uuid, db: makeDb(world.rows), macro };
}

describe("FIX-ingest-001 leg 2 under the prod identity mismatch", () => {
  it("listIngested returns a DTU stamped with the username form, read by the UUID caller", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const out = await call("listIngested", ctx, {});
    assert.equal(out.ok, true);
    assert.equal(out.result.total, 1);
    assert.equal(out.result.dtus[0].title, "Harbour notes");
  });

  it("getIngested resolves its own create under the mismatch", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    const made = await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const out = await call("getIngested", ctx, { dtuId: made.result.created[0].dtuId });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.match(out.result.content, /harbour ledger/);
  });

  it("repeat ingest dedupes under the mismatch (no duplicate stacking)", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    await call("ingestText", ctx, { text: TEXT_A });
    const again = await call("ingestText", ctx, { text: TEXT_A });
    assert.equal(again.ok, true);
    assert.equal(again.result.dedupedCount, 1);
    assert.equal(world.rows.length, 1);
  });

  it("a creator_id-shaped row (owner_user_id null) is read back too", async () => {
    const world = makeWorld();
    world.rows.push({ id: "dtu_pipe", owner_user_id: null, creator_id: "builder05", title: "Pipeline ingest", tags_json: JSON.stringify(["ingested"]), lens_id: "ingest", body_json: JSON.stringify({ content: "pipeline text" }), visibility: "private", tier: "regular", created_at: new Date().toISOString() });
    const ctx = prodCtx(world);
    const out = await call("listIngested", ctx, {});
    assert.equal(out.result.total, 1);
    assert.equal(out.result.dtus[0].title, "Pipeline ingest");
  });

  it("cross-user scoping still holds under the mismatch", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    const made = await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const other = prodCtx(world, { uuid: "uuid-99999", name: "someoneelse" });
    const list = await call("listIngested", other, {});
    assert.equal(list.result.total, 0);
    const got = await call("getIngested", other, { dtuId: made.result.created[0].dtuId });
    assert.equal(got.ok, false);
    assert.equal(got.error, "Ingested DTU not found");
  });
});
