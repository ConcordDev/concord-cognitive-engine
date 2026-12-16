// foundry-collab-user-010.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-foundry-010 — collab_add granted ANY string as a collaborator:
// the walk added 'not-a-real-user-zzz' and the panel answered
// "Collaborator added." and listed the bogus id as EDITOR. The
// handler now resolves the grantee against the users table (the
// philosophy channel-collaborator-add form, via
// lib/user-identity.js) and refuses with reason "user_not_found".
// On the pristine handler the bogus add succeeds and this test
// fails. Harness mirrors foundry-domain-macros.test.js.
//
// Run: node --test server/tests/foundry-collab-user-010.test.js

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerFoundryMacros from "../domains/foundry.js";
import { up as up191 } from "../migrations/191_foundry_worlds.js";
import { up as up192 } from "../migrations/192_foundry_phase7.js";

function collectMacros() {
  const map = new Map();
  registerFoundryMacros((domain, name, handler) => { map.set(name, handler); });
  return map;
}

let db, macros;
function call(name, ctx, input = {}) {
  const fn = macros.get(name);
  if (!fn) throw new Error(`foundry.${name} not registered`);
  return fn(ctx, input);
}
const ctxFor = (userId) => ({ db, actor: userId ? { userId } : undefined });

const OWNER = "user_owner";
const REAL = "user_real";

beforeEach(() => {
  db = new Database(":memory:");
  up191(db);
  up192(db);
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT);`);
  db.prepare(`INSERT INTO users (id, username) VALUES (?, ?)`).run(OWNER, "owner");
  db.prepare(`INSERT INTO users (id, username) VALUES (?, ?)`).run(REAL, "realperson");
  macros = collectMacros();
  globalThis._concordSTATE = {};
});

describe("FIX-foundry-010 — collab_add validates the grantee exists", () => {
  it("refuses a fabricated user id and grants a real one", () => {
    const w = call("create", ctxFor(OWNER), { name: "B6 foundry probe" });
    assert.equal(w.ok, true);
    const worldId = w.world?.id || w.id;
    assert.ok(worldId, "world created");

    const bogus = call("collab_add", ctxFor(OWNER), { id: worldId, userId: "not-a-real-user-zzz", role: "editor" });
    assert.equal(bogus.ok, false);
    assert.equal(bogus.reason, "user_not_found");

    const real = call("collab_add", ctxFor(OWNER), { id: worldId, userId: REAL, role: "editor" });
    assert.equal(real.ok, true);
    assert.equal(real.collaborator.userId, REAL);
    assert.equal(real.collaborator.role, "editor");
  });
});
