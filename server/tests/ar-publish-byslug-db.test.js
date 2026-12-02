// Pin test: ar.publishBySlug must read through the same store split the
// writes use (FIX-ar-004). publishScene/sceneSave land in the ar_* tables
// when a DB is attached (migration 332); publishBySlug previously scanned
// only the in-memory arState() buckets, so every live share link answered
// "publish not found" in production while the no-DB unit tests stayed
// green. These cases run the public read against a real DB, including
// after a simulated restart (in-memory state wiped).
//
// Run: node --test server/tests/ar-publish-byslug-db.test.js

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as migrate332 } from "../migrations/332_ar_scenes.js";
import registerArActions from "../domains/ar.js";

const ACTIONS = new Map();
registerArActions((domain, name, fn) => ACTIONS.set(`${domain}.${name}`, fn));
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`ar.${name}`);
  if (!fn) throw new Error(`ar.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

function freshDb() {
  const db = new Database(":memory:");
  migrate332(db);
  return db;
}

const sampleScene = {
  name: "Storefront AR", anchor: "plane",
  objects: [
    { id: "o1", name: "Sign", kind: "model" },
    { id: "o2", name: "Counter", kind: "primitive" },
  ],
  behaviors: [],
};

describe("ar.publishBySlug against the DB-backed store (FIX-ar-004)", () => {
  let db;
  beforeEach(() => { db = freshDb(); if (globalThis._concordSTATE) delete globalThis._concordSTATE.arLens; });
  afterEach(() => { db.close(); if (globalThis._concordSTATE) delete globalThis._concordSTATE.arLens; });

  function publishAsAuthor() {
    const ctxA = { db, userId: "author", actor: { userId: "author" } };
    const sid = call("sceneSave", ctxA, { scene: sampleScene }).result.scene.id;
    const pub = call("publishScene", ctxA, { sceneId: sid });
    assert.equal(pub.ok, true);
    return pub.result.publish.slug;
  }

  it("resolves a published slug for a different (public) reader", () => {
    const slug = publishAsAuthor();
    const ctxB = { db, userId: "reader", actor: { userId: "reader" } };
    const r = call("publishBySlug", ctxB, { slug });
    assert.equal(r.ok, true, "public read resolves the slug");
    assert.equal(r.result.scene.name, "Storefront AR");
    assert.equal(r.result.scene.objects.length, 2);
    assert.equal(r.result.publish.slug, slug);
  });

  it("still resolves after a restart (in-memory state wiped)", () => {
    const slug = publishAsAuthor();
    delete globalThis._concordSTATE.arLens; // process restart
    const ctxB = { db, userId: "reader", actor: { userId: "reader" } };
    const r = call("publishBySlug", ctxB, { slug });
    assert.equal(r.ok, true, "slug resolves from the DB alone");
    assert.equal(r.result.scene.objects.length, 2);
  });

  it("the author can resolve their own slug through the DB store", () => {
    const slug = publishAsAuthor();
    const ctxA = { db, userId: "author", actor: { userId: "author" } };
    const r = call("publishBySlug", ctxA, { slug });
    assert.equal(r.ok, true);
    assert.equal(r.result.scene.name, "Storefront AR");
  });
  // NOTE: a fully anonymous ctx ({ db } with no user) is refused by
  // guardAnonWrites (auth_required) before the action runs — that
  // classification is the authz wrapper's call, unchanged by this fix;
  // the live /ar/view page calls publishBySlug under a session.

  it("still answers 'publish not found' for an unknown slug", () => {
    publishAsAuthor();
    const ctxB = { db, userId: "reader", actor: { userId: "reader" } };
    const r = call("publishBySlug", ctxB, { slug: "missing" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "publish not found");
  });

  it("still answers 'this link has expired' for an expired publish", () => {
    const slug = publishAsAuthor();
    const row = db.prepare("SELECT id, data_json FROM ar_publishes").get();
    const rec = JSON.parse(row.data_json);
    rec.expiresAt = new Date(Date.now() - 1000).toISOString();
    db.prepare("UPDATE ar_publishes SET data_json = ? WHERE id = ?").run(JSON.stringify(rec), row.id);
    delete globalThis._concordSTATE.arLens;
    const ctxB = { db, userId: "reader", actor: { userId: "reader" } };
    const r = call("publishBySlug", ctxB, { slug });
    assert.equal(r.ok, false);
    assert.equal(r.error, "this link has expired");
  });

  it("keeps working with no DB attached (in-memory fallback)", () => {
    const ctxA = { userId: "author", actor: { userId: "author" } };
    const ctxB = { userId: "reader", actor: { userId: "reader" } };
    const sid = call("sceneSave", ctxA, { scene: sampleScene }).result.scene.id;
    const slug = call("publishScene", ctxA, { sceneId: sid }).result.publish.slug;
    const r = call("publishBySlug", ctxB, { slug });
    assert.equal(r.ok, true);
    assert.equal(r.result.scene.objects.length, 2);
  });
});
