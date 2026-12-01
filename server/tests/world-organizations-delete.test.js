// FIX-emergency-services-002 — an agency's creator (org leader) had no way
// to delete their own agency: leaveOrganization refuses the leader
// ("leader_cannot_leave") and no delete path existed. deleteOrganization is
// leader-only and dissolves the org row + every membership.
//
// Run: node --test server/tests/world-organizations-delete.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  createOrganization, joinOrganization, leaveOrganization,
  deleteOrganization, getOrganization, getOrgMembers,
} from "../lib/world-organizations.js";

function freshDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE world_organizations (
      id TEXT PRIMARY KEY, name TEXT, type TEXT, description TEXT,
      leader_id TEXT, district_id TEXT, purpose TEXT, recruit_criteria TEXT,
      revenue_split_json TEXT, treasury REAL, dtu_count INTEGER,
      headquarters_json TEXT, stats_json TEXT, created_at TEXT
    );
    CREATE TABLE org_members (
      org_id TEXT, user_id TEXT, role TEXT, joined_at TEXT,
      PRIMARY KEY (org_id, user_id)
    );
  `);
  return db;
}

function seed() {
  const db = freshDb();
  const created = createOrganization(db, { name: "CB1451 Test Agency", type: "department", leaderId: "chief-1" });
  assert.equal(created.ok, true);
  const orgId = created.organization.id;
  const joined = joinOrganization(db, orgId, "member-1", "member");
  assert.equal(joined.ok, true);
  return { db, orgId };
}

test("a non-leader member cannot delete the agency", () => {
  const { db, orgId } = seed();
  const r = deleteOrganization(db, orgId, "member-1");
  assert.equal(r.ok, false);
  assert.equal(r.error, "leader_only");
  assert.ok(getOrganization(db, orgId), "org survives a refused delete");
});

test("a non-member cannot delete the agency", () => {
  const { db, orgId } = seed();
  const r = deleteOrganization(db, orgId, "stranger-9");
  assert.equal(r.ok, false);
  assert.equal(r.error, "leader_only");
  assert.ok(getOrganization(db, orgId));
});

test("deleting a missing org reports org_not_found", () => {
  const { db } = seed();
  const r = deleteOrganization(db, "org_does_not_exist", "chief-1");
  assert.equal(r.ok, false);
  assert.equal(r.error, "org_not_found");
});

test("the leader deletes their own agency: org row and memberships are gone", () => {
  const { db, orgId } = seed();
  assert.equal(getOrgMembers(db, orgId).length, 2);
  const r = deleteOrganization(db, orgId, "chief-1");
  assert.equal(r.ok, true);
  assert.equal(getOrganization(db, orgId), null);
  assert.equal(getOrgMembers(db, orgId).length, 0);
});

test("regression: the leader still cannot LEAVE (that rule is unchanged)", () => {
  const { db, orgId } = seed();
  const r = leaveOrganization(db, orgId, "chief-1");
  assert.equal(r.ok, false);
  assert.equal(r.error, "leader_cannot_leave");
});

test("regression: a member can still leave", () => {
  const { db, orgId } = seed();
  const r = leaveOrganization(db, orgId, "member-1");
  assert.equal(r.ok, true);
  assert.equal(getOrgMembers(db, orgId).length, 1);
});
