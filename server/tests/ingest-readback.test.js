// FIX-ingest-001 pin: title-less ingest vs the pipeline dedup gate (leg 1)
// and read-back of the caller's own ingested DTUs (leg 2).
//
// STORE TOPOLOGY MODELLED — stated on the pin's face, because both earlier
// leg-2 cures passed pins whose model of prod was incomplete in exactly
// the dimension that mattered (circle-backs 2026-12-02):
//  - dtu.create commits through pipelineCommitDTU into the serving
//    process's in-memory map AND the platform's canonical DTU store —
//    the store the dtu macros serve (and behind them the DTU sidecar),
//    which is what /api/dtus reads. Live proof: a just-created DTU
//    resolves through /api/dtus/<id> while the lens read nothing.
//  - The SQLite `dtus` table holds ONLY raw-SQL writers' rows;
//    dtu.create records never land in it. (The previous pin pushed the
//    fake creates into the fake SQLite table — the one-store model that
//    let the deployed rebuild pass 13/13 and fail live.)
//  - The reader process's in-memory map is a DIFFERENT map from the
//    creator's: creates never land in it here.
// So in this rig a created DTU exists ONLY in the fake macro store. The
// readers can find it only by sourcing through the dtu macros, unioned
// with the map and shadow sources for their own shapes.
//
// IDENTITY MODEL: prod form — creates stamp the USERNAME form as owner
// (dtu.get live: ownerId "builder05"); the caller ctx carries the UUID
// as actor.userId plus the username as actor.username (makeCtx's shape).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const { default: registerIngestActions } = await import("../domains/ingest.js");

const ACTIONS = new Map();
before(() => { registerIngestActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)); });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; });

const call = (name, ctx, params = {}) => ACTIONS.get(`ingest.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);

// ── Fake SQLite shadow table (raw-SQL writers' rows only) ─────────────────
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

// ── Fake canonical store + dtu macros ─────────────────────────────────────
// dtu.create: the pipeline title-dedup gate (the corpus already holds the
// constant generated title "Ingested chunk 1" from another owner), then
// the commit lands ONLY in the macro store, in the canonical record shape
// (content/domain/tags/ownerId at top level, as /api/dtus serves them).
// dtu.list / dtu.get: the platform's visibility model — the caller sees
// their own records (matched on either identity form) plus other users'
// public/published ones; other users' private records are not surfaced.
function makeWorld() {
  const macroStore = new Map();
  const shadowRows = [];
  const corpusTitles = new Set(["Ingested chunk 1"]);
  let seq = 0;
  const world = { macroStore, shadowRows, caller: { uuid: "uuid-63751ea3", name: "builder05" } };
  const callerForms = () => [world.caller.uuid, world.caller.name];
  const visibleToCaller = (d) => callerForms().includes(d.ownerId) || d.visibility === "public" || d.visibility === "published";
  world.macro = {
    async run(domain, action, input = {}) {
      assert.equal(domain, "dtu");
      if (action === "create") {
        if (corpusTitles.has(input.title)) return { ok: false, error: "duplicate_blocked" };
        corpusTitles.add(input.title);
        const id = `dtu_fake_${++seq}`;
        macroStore.set(id, {
          id,
          title: input.title,
          content: input.content || "",
          domain: input.domain || "ingest",
          tags: Array.isArray(input.tags) ? input.tags : ["ingested"],
          ownerId: world.caller.name, // the create path stamps the username form
          visibility: "private",
          createdAt: new Date(Date.now() + seq).toISOString(),
        });
        return { ok: true, dtu: { id, title: input.title } };
      }
      if (action === "list") {
        let rows = [...macroStore.values()];
        if (input.domain) rows = rows.filter((d) => d.domain === String(input.domain));
        rows = rows.filter(visibleToCaller);
        const limit = Number(input.limit) || 50;
        return { ok: true, dtus: rows.slice(0, limit), total: rows.length };
      }
      if (action === "get") {
        const d = macroStore.get(String(input.id || ""));
        if (!d || !visibleToCaller(d)) return { ok: false, error: "DTU not found" };
        return { ok: true, dtu: d };
      }
      throw new Error("unexpected macro action: " + action);
    },
  };
  return world;
}

function prodCtx(world, { uuid = "uuid-63751ea3", name = "builder05", withDb = true } = {}) {
  world.caller = { uuid, name };
  return {
    actor: { userId: uuid, username: name, role: "member" },
    userId: uuid,
    db: withDb ? makeDb(world.shadowRows) : undefined,
    macro: { run: (d, a, i) => world.macro.run(d, a, i) },
  };
}

const TEXT_A = "The harbour ledger records four ferry crossings before noon, each carrying freight and mail between the two piers, filed under the vessel name for audit.";
const TEXT_B = "A completely different document about mountain weather stations and their winter maintenance rotations across the northern range.";

describe("FIX-ingest-001 leg 1: title-less ingest vs the dedup gate", () => {
  it("creates a title-less ingest even though the corpus holds the constant generated title", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    const out = await call("ingestText", ctx, { text: TEXT_A, chunkSize: 500, chunkOverlap: 50 });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.result.createdCount, 1);
    assert.equal(out.result.failures, 0);
    assert.match([...world.macroStore.values()][0].title, /^Ingested chunk 1 · ing_/);
  });

  it("two title-less ingests of different texts both succeed", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    const a = await call("ingestText", ctx, { text: TEXT_A });
    const b = await call("ingestText", ctx, { text: TEXT_B });
    assert.equal(a.ok, true); assert.equal(b.ok, true);
    assert.equal(world.macroStore.size, 2);
    const titles = [...world.macroStore.values()].map((d) => d.title);
    assert.notEqual(titles[0], titles[1]);
  });
});

describe("FIX-ingest-001 leg 2: read-back in the two-store world", () => {
  it("listIngested returns a DTU that exists only in the macro store", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const out = await call("listIngested", ctx, {});
    assert.equal(out.ok, true);
    assert.equal(out.result.total, 1);
    assert.equal(out.result.dtus[0].title, "Harbour notes");
    assert.match(out.result.dtus[0].preview, /harbour ledger/);
  });

  it("getIngested resolves a macro-store-only DTU with its text", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    const made = await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const id = made.result.created[0].dtuId;
    const out = await call("getIngested", ctx, { dtuId: id });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.result.title, "Harbour notes");
    assert.match(out.result.content, /harbour ledger/);
  });

  it("repeat ingest of the same text dedupes against the macro-store record", async () => {
    const world = makeWorld();
    const ctx = prodCtx(world);
    await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes" });
    const again = await call("ingestText", ctx, { text: TEXT_A, title: "Harbour notes again" });
    assert.equal(again.ok, true);
    assert.equal(again.result.dedupedCount, 1);
    assert.equal(world.macroStore.size, 1);
  });

  it("cross-user scoping holds: another caller sees none of it", async () => {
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

  it("another user's PUBLIC ingested DTU is not listed as the caller's own", async () => {
    const world = makeWorld();
    world.macroStore.set("dtu_pub", { id: "dtu_pub", title: "Public ingest", content: "shared text", domain: "ingest", tags: ["ingested"], ownerId: "someoneelse", visibility: "public", createdAt: new Date().toISOString() });
    const ctx = prodCtx(world);
    const out = await call("listIngested", ctx, {});
    assert.equal(out.result.total, 0);
  });

  it("marker scoping holds: a non-ingested macro-store record stays invisible", async () => {
    const world = makeWorld();
    world.macroStore.set("dtu_note", { id: "dtu_note", title: "A note", content: "x", domain: "notes", tags: [], ownerId: "builder05", visibility: "private", createdAt: new Date().toISOString() });
    const ctx = prodCtx(world);
    const out = await call("listIngested", ctx, {});
    assert.equal(out.result.total, 0);
  });
});

describe("FIX-ingest-001 leg 2: the other sources still contribute (non-regression)", () => {
  it("a raw-SQL shadow row (SQLite source) is read back", async () => {
    const world = makeWorld();
    world.shadowRows.push({ id: "dtu_pipe", owner_user_id: null, creator_id: "builder05", title: "Pipeline ingest", tags_json: JSON.stringify(["ingested"]), lens_id: "ingest", body_json: JSON.stringify({ content: "pipeline text" }), visibility: "private", tier: "regular", created_at: new Date().toISOString() });
    const ctx = prodCtx(world);
    const out = await call("listIngested", ctx, {});
    assert.equal(out.result.total, 1);
    assert.equal(out.result.dtus[0].title, "Pipeline ingest");
  });

  it("an in-memory-map record is read back with no db on the ctx", async () => {
    const world = makeWorld();
    globalThis._concordSTATE.dtus.set("dtu_mem", { id: "dtu_mem", title: "Mem ingest", ownerId: "builder05", domain: "ingest", tags: ["ingested"], content: "in memory", createdAt: new Date().toISOString() });
    const ctx = prodCtx(world, { withDb: false });
    const out = await call("listIngested", ctx, {});
    assert.equal(out.result.total, 1);
    assert.equal(out.result.dtus[0].title, "Mem ingest");
  });
});
