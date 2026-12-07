// FIX-agents-015 leg 2 — fork.instantiate_preview resolves DTUs from the
// canonical store, not only the legacy table.
//
// dtu.create commits through pipelineCommitDTU/upsertDTU into STATE.dtus,
// whose write-through SQLite table is `dtu_store` (lib/dtu-store.js); the
// legacy `dtus` table only holds guided/skill/starter rows. The fork
// existence check + sandbox read used to query `dtus` alone, so a real,
// canonically-minted DTU id — the kind /api/dtus lists — was refused as
// dtu_not_found. These tests fail on the pre-fix build (dtu_not_found for
// the canonical-only id) and pass with the dtu_store fallback in place.

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import * as mig351 from "../migrations/351_fork_objects.js";
import registerForkActions from "../domains/fork.js";
import { shapeLensRunHttp } from "../lib/lens-run-http.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`${name} not registered`);
  return fn(ctx, { id: null, domain: "fork", type: "domain_action", data: params, meta: {} }, params);
}

let db;
function ctxFor(userId) {
  return { db, actor: { userId }, userId };
}

beforeEach(() => {
  ACTIONS.clear();
  registerForkActions(register);
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
      scopes TEXT NOT NULL DEFAULT '["read","write"]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_active INTEGER NOT NULL DEFAULT 1, is_agent INTEGER DEFAULT 0, agent_kind TEXT, agent_created_at TEXT
    );
    CREATE TABLE agent_identities (
      agent_id TEXT PRIMARY KEY, user_id TEXT, world_id TEXT, given_name TEXT NOT NULL,
      naming_origin TEXT NOT NULL DEFAULT 'self_named', core_values_json TEXT NOT NULL DEFAULT '[]',
      drive_profile_json TEXT NOT NULL DEFAULT '{}', identity_dtu_id TEXT,
      status TEXT NOT NULL DEFAULT 'active', deposit_sparks INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), last_evolved_at INTEGER,
      last_reviewed_at INTEGER, value_drift REAL DEFAULT 0, drift_flagged_at INTEGER
    );
    CREATE TABLE dtus (
      id TEXT PRIMARY KEY, owner_user_id TEXT, title TEXT NOT NULL DEFAULT 'Untitled',
      body_json TEXT NOT NULL DEFAULT '{}', tags_json TEXT NOT NULL DEFAULT '[]',
      visibility TEXT NOT NULL DEFAULT 'private', tier TEXT NOT NULL DEFAULT 'regular',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE dtu_store (
      id TEXT PRIMARY KEY, title TEXT, tier TEXT DEFAULT 'regular',
      scope TEXT DEFAULT 'global', tags TEXT DEFAULT '[]', source TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      data TEXT NOT NULL, owner_user_id TEXT, visibility TEXT DEFAULT 'private'
    );
  `);
  mig351.up(db);
  const now = new Date().toISOString();
  db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?,?,?,?,?)")
    .run("u_owner", "owner", "owner@x.test", "x", now);
  // Canonical-only DTU: lives in dtu_store, never in the legacy dtus table —
  // exactly the shape dtu.create commits (full DTU object in `data`).
  db.prepare(
    "INSERT INTO dtu_store (id, title, tier, owner_user_id, visibility, created_at, updated_at, data) VALUES (?,?,?,?,?,?,?,?)",
  ).run(
    "dtu_canon_agt", "Canonical note", "regular", "u_owner", "private", now, now,
    JSON.stringify({
      id: "dtu_canon_agt", title: "Canonical note", tags: ["agents"], tier: "regular",
      human: { summary: "canonical summary", bullets: [], examples: [] },
      ownerId: "u_owner",
    }),
  );
  // Legacy-only DTU, for the precedence case below.
  db.prepare(
    "INSERT INTO dtus (id, owner_user_id, title, body_json, tags_json) VALUES (?,?,?,?,?)",
  ).run("dtu_legacy_agt", "u_owner", "Legacy note", JSON.stringify({ summary: "legacy summary" }), JSON.stringify(["agents"]));
});

afterEach(() => { try { db?.close(); } catch { /* intentional */ } });

describe("agents-015 fork.instantiate_preview canonical store", () => {
  it("a DTU that exists only in dtu_store previews (not dtu_not_found)", () => {
    const r = call("fork.instantiate_preview", ctxFor("u_owner"), {
      dtuIds: ["dtu_canon_agt"],
    });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.equal(r.result.dtuCount, 1);
    assert.equal(r.result.dtus.length, 1);
    assert.equal(r.result.dtus[0].id, "dtu_canon_agt");
    assert.equal(r.result.dtus[0].title, "Canonical note");
    assert.equal(r.result.dtus[0].summary, "canonical summary");
  });

  it("an id in neither table still refuses with dtu_not_found", () => {
    const r = call("fork.instantiate_preview", ctxFor("u_owner"), {
      dtuIds: ["dtu_nope_agt015"],
    });
    assert.equal(r.ok, false);
    assert.equal(r.error, "dtu_not_found");
    assert.equal(shapeLensRunHttp(r).status, 404);
  });

  it("an id in both tables resolves from the legacy dtus row first", () => {
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO dtu_store (id, title, tier, owner_user_id, visibility, created_at, updated_at, data) VALUES (?,?,?,?,?,?,?,?)",
    ).run(
      "dtu_legacy_agt", "Canonical twin", "regular", "u_owner", "private", now, now,
      JSON.stringify({ id: "dtu_legacy_agt", title: "Canonical twin", tags: [], human: { summary: "canonical twin" }, ownerId: "u_owner" }),
    );
    const r = call("fork.instantiate_preview", ctxFor("u_owner"), {
      dtuIds: ["dtu_legacy_agt"],
    });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.equal(r.result.dtus[0].title, "Legacy note");
    assert.equal(r.result.dtus[0].summary, "legacy summary");
  });
});
