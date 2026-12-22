// #3095 rework — fork preview must not disclose a DTU its caller may not
// read. The agents-015 leg-2 cure made canonically-minted DTUs resolvable
// through resolveDtuRow, but instantiate_preview checked existence only:
// any signed-in user could preview ANY DTU by id — title, summary and
// content — including another user's private DTU. The gate is now owner
// OR public at all three read sites (instantiate_preview, the sandbox's
// readDtu, mergeBackDryRun); an unreadable id refuses as dtu_not_found,
// so the refusal never confirms the id exists at all.
//
// These tests fail on the #3095 build (the stranger previews the private
// DTU) and pass with the readability gate in place.

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import * as mig351 from "../migrations/351_fork_objects.js";
import registerForkActions from "../domains/fork.js";
import { instantiateForkSandbox, mergeBackDryRun } from "../lib/lattice-fork.js";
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
  for (const [id, username] of [["u_owner", "owner"], ["u_stranger", "stranger"]]) {
    db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?,?,?,?,?)")
      .run(id, username, `${username}@x.test`, "x", now);
  }
  const canon = (id, title, owner, visibility) => {
    db.prepare(
      "INSERT INTO dtu_store (id, title, tier, owner_user_id, visibility, created_at, updated_at, data) VALUES (?,?,?,?,?,?,?,?)",
    ).run(
      id, title, "regular", owner, visibility, now, now,
      JSON.stringify({
        id, title, tags: ["agents"], tier: "regular",
        human: { summary: `${title} summary`, bullets: [], examples: [] },
        ownerId: owner,
      }),
    );
  };
  // The owner's private canonical DTU — the leak's target.
  canon("dtu_priv_canon", "Private canonical note", "u_owner", "private");
  // The owner's public canonical DTU — a stranger may preview it.
  canon("dtu_pub_canon", "Public canonical note", "u_owner", "public");
  // The owner's private legacy DTU — the same hole in the old table.
  db.prepare(
    "INSERT INTO dtus (id, owner_user_id, title, body_json, tags_json, visibility) VALUES (?,?,?,?,?,?)",
  ).run("dtu_priv_legacy", "u_owner", "Private legacy note", JSON.stringify({ summary: "private legacy summary" }), JSON.stringify(["agents"]), "private");
});

afterEach(() => { try { db?.close(); } catch { /* intentional */ } });

describe("agents-015 #3095 rework — fork preview readability", () => {
  it("a stranger cannot preview another user's private canonical DTU", () => {
    const r = call("fork.instantiate_preview", ctxFor("u_stranger"), {
      dtuIds: ["dtu_priv_canon"],
    });
    assert.equal(r.ok, false, JSON.stringify(r).slice(0, 300));
    assert.equal(r.error, "dtu_not_found");
    assert.equal(shapeLensRunHttp(r).status, 404);
    // No fork object is minted for a refused preview.
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fork_objects").get().n, 0);
  });

  it("a stranger CAN preview a public canonical DTU", () => {
    const r = call("fork.instantiate_preview", ctxFor("u_stranger"), {
      dtuIds: ["dtu_pub_canon"],
    });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.equal(r.result.dtuCount, 1);
    assert.equal(r.result.dtus[0].id, "dtu_pub_canon");
  });

  it("the owner can still preview their own private canonical DTU", () => {
    const r = call("fork.instantiate_preview", ctxFor("u_owner"), {
      dtuIds: ["dtu_priv_canon"],
    });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.equal(r.result.dtus[0].id, "dtu_priv_canon");
  });

  it("a stranger cannot preview another user's private LEGACY DTU either", () => {
    const r = call("fork.instantiate_preview", ctxFor("u_stranger"), {
      dtuIds: ["dtu_priv_legacy"],
    });
    assert.equal(r.ok, false);
    assert.equal(r.error, "dtu_not_found");
  });

  it("the sandbox readDtu refuses a private DTU smuggled into a pre-fix fork", () => {
    // A fork minted before the gate, citing the owner's private DTU but
    // owned by the stranger — the read must still refuse it.
    db.prepare(
      "INSERT INTO fork_objects (id, owner_user_id, source_user_id, dtu_ids_json, dtu_count, temperament_snapshot_json, status) VALUES (?,?,?,?,?,?,?)",
    ).run("fork_smuggled", "u_stranger", "u_owner", JSON.stringify(["dtu_priv_canon", "dtu_pub_canon"]), 2, "{}", "draft");
    const sandbox = instantiateForkSandbox("fork_smuggled", db, "u_stranger");
    assert.equal(sandbox.ok, true);
    assert.equal(sandbox.readDtu("dtu_priv_canon").ok, false);
    assert.equal(sandbox.readDtu("dtu_priv_canon").error, "not_found");
    assert.equal(sandbox.readDtu("dtu_pub_canon").ok, true);
    assert.equal(sandbox.readDtu("dtu_pub_canon").dtu.id, "dtu_pub_canon");
  });

  it("mergeBackDryRun refuses an edit on a DTU its caller may not read", () => {
    db.prepare(
      "INSERT INTO fork_objects (id, owner_user_id, source_user_id, dtu_ids_json, dtu_count, temperament_snapshot_json, status) VALUES (?,?,?,?,?,?,?)",
    ).run("fork_smuggled", "u_stranger", "u_owner", JSON.stringify(["dtu_priv_canon", "dtu_pub_canon"]), 2, "{}", "draft");
    const r = mergeBackDryRun("fork_smuggled", { dtu_priv_canon: { title: "Stolen edit" }, dtu_pub_canon: { title: "Public edit" } }, db, "u_stranger");
    assert.equal(r.ok, true);
    const byId = new Map(r.reports.map((x) => [x.dtuId, x]));
    assert.equal(byId.get("dtu_priv_canon").ok, false);
    assert.equal(byId.get("dtu_priv_canon").error, "dtu_not_found");
    assert.equal(byId.get("dtu_pub_canon").ok, true);
  });
});
