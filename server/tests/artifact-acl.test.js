import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import {
  initArtifactAclTable,
  createArtifactAcl,
  ARTIFACT_ACL_LEVELS,
} from "../lib/artifact-acl.js";

// Platform ACL: one model for every lens artifact kind. Owners are
// resolved through an injected resolver over this fixture map, standing
// in for the per-kind owner lookups the wiring follow-ups will supply.
const OWNERS = new Map([
  ["board:board-1", "alice"],
  ["map:map-1", "alice"],
  ["dtu:dtu-1", "bob"],
]);

describe("artifact-acl", () => {
  let db;
  let acl;

  beforeEach(() => {
    db = new Database(":memory:");
    initArtifactAclTable(db);
    acl = createArtifactAcl(db, {
      resolveOwner: (kind, id) => OWNERS.get(`${kind}:${id}`) ?? null,
    });
  });

  it("initArtifactAclTable is idempotent", () => {
    assert.equal(initArtifactAclTable(db), true);
    assert.equal(initArtifactAclTable(db), true);
  });

  it("owner has full access without any grant", () => {
    assert.equal(acl.levelFor("board", "board-1", "alice"), "owner");
    assert.equal(acl.canView("board", "board-1", "alice"), true);
    assert.equal(acl.canEdit("board", "board-1", "alice"), true);
  });

  it("non-grantee is denied read and write", () => {
    assert.equal(acl.levelFor("board", "board-1", "carol"), null);
    assert.equal(acl.canView("board", "board-1", "carol"), false);
    assert.equal(acl.canEdit("board", "board-1", "carol"), false);
  });

  it("view grant allows read but denies write", () => {
    const res = acl.grant({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      level: ARTIFACT_ACL_LEVELS.VIEW,
      byUserId: "alice",
    });
    assert.equal(res.ok, true);
    assert.equal(res.grant.level, "view");
    assert.equal(acl.canView("board", "board-1", "carol"), true);
    assert.equal(acl.canEdit("board", "board-1", "carol"), false);
  });

  it("edit grant allows read and write", () => {
    acl.grant({
      kind: "map",
      id: "map-1",
      granteeId: "carol",
      level: ARTIFACT_ACL_LEVELS.EDIT,
      byUserId: "alice",
    });
    assert.equal(acl.levelFor("map", "map-1", "carol"), "edit");
    assert.equal(acl.canView("map", "map-1", "carol"), true);
    assert.equal(acl.canEdit("map", "map-1", "carol"), true);
  });

  it("grants are per-artifact: a board grant does not leak to the map", () => {
    acl.grant({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      level: "edit",
      byUserId: "alice",
    });
    assert.equal(acl.levelFor("map", "map-1", "carol"), null);
    assert.equal(acl.levelFor("dtu", "dtu-1", "carol"), null);
  });

  it("non-owner cannot grant", () => {
    const res = acl.grant({
      kind: "board",
      id: "board-1",
      granteeId: "dave",
      level: "view",
      byUserId: "carol",
    });
    assert.deepEqual(res, { ok: false, error: "not_owner" });
    assert.equal(acl.levelFor("board", "board-1", "dave"), null);
  });

  it("non-owner cannot revoke", () => {
    acl.grant({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      level: "view",
      byUserId: "alice",
    });
    const res = acl.revoke({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      byUserId: "dave",
    });
    assert.deepEqual(res, { ok: false, error: "not_owner" });
    assert.equal(acl.canView("board", "board-1", "carol"), true);
  });

  it("grant on an unknown artifact is denied as not found", () => {
    const res = acl.grant({
      kind: "board",
      id: "nope",
      granteeId: "carol",
      level: "view",
      byUserId: "alice",
    });
    assert.deepEqual(res, { ok: false, error: "artifact_not_found" });
    assert.equal(acl.levelFor("board", "nope", "carol"), null);
  });

  it("granting the owner themself is rejected", () => {
    const res = acl.grant({
      kind: "board",
      id: "board-1",
      granteeId: "alice",
      level: "view",
      byUserId: "alice",
    });
    assert.deepEqual(res, { ok: false, error: "self_grant" });
  });

  it("invalid level is rejected", () => {
    const res = acl.grant({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      level: "admin",
      byUserId: "alice",
    });
    assert.deepEqual(res, { ok: false, error: "invalid_level" });
  });

  it("revoked grant denies read and write immediately", () => {
    acl.grant({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      level: "edit",
      byUserId: "alice",
    });
    assert.equal(acl.canEdit("board", "board-1", "carol"), true);
    const res = acl.revoke({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      byUserId: "alice",
    });
    assert.equal(res.ok, true);
    assert.ok(res.grant.revokedAt);
    assert.equal(acl.levelFor("board", "board-1", "carol"), null);
    assert.equal(acl.canView("board", "board-1", "carol"), false);
    assert.equal(acl.canEdit("board", "board-1", "carol"), false);
  });

  it("revoking with no active grant reports no_active_grant", () => {
    const res = acl.revoke({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      byUserId: "alice",
    });
    assert.deepEqual(res, { ok: false, error: "no_active_grant" });
  });

  it("re-grant after revoke works (revoked rows do not block)", () => {
    acl.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "view", byUserId: "alice" });
    acl.revoke({ kind: "board", id: "board-1", granteeId: "carol", byUserId: "alice" });
    const res = acl.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "edit", byUserId: "alice" });
    assert.equal(res.ok, true);
    assert.equal(acl.canEdit("board", "board-1", "carol"), true);
  });

  it("re-grant updates the level in place (one active grant)", () => {
    acl.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "view", byUserId: "alice" });
    const res = acl.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "edit", byUserId: "alice" });
    assert.equal(res.ok, true);
    assert.equal(res.updated, true);
    const list = acl.listGrants("board", "board-1", "alice");
    assert.equal(list.ok, true);
    assert.equal(list.grants.length, 1);
    assert.equal(list.grants[0].level, "edit");
  });

  it("listGrants is owner-only", () => {
    acl.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "view", byUserId: "alice" });
    assert.deepEqual(acl.listGrants("board", "board-1", "carol"), {
      ok: false,
      error: "not_owner",
    });
  });

  it("listSharedWith shows a grantee their active grants only", () => {
    acl.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "view", byUserId: "alice" });
    acl.grant({ kind: "dtu", id: "dtu-1", granteeId: "carol", level: "edit", byUserId: "bob" });
    acl.grant({ kind: "map", id: "map-1", granteeId: "carol", level: "view", byUserId: "alice" });
    acl.revoke({ kind: "map", id: "map-1", granteeId: "carol", byUserId: "alice" });
    const res = acl.listSharedWith("carol");
    assert.equal(res.ok, true);
    assert.deepEqual(
      res.grants.map((g) => `${g.artifactKind}:${g.artifactId}:${g.level}`).sort(),
      ["board:board-1:view", "dtu:dtu-1:edit"]
    );
  });

  it("ownership transfer moves grant control to the new owner", () => {
    acl.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "view", byUserId: "alice" });
    OWNERS.set("board:board-1", "dave");
    try {
      // Old owner can no longer grant or revoke.
      assert.deepEqual(
        acl.grant({ kind: "board", id: "board-1", granteeId: "erin", level: "view", byUserId: "alice" }),
        { ok: false, error: "not_owner" }
      );
      // The existing grant still serves the grantee.
      assert.equal(acl.canView("board", "board-1", "carol"), true);
      // New owner holds owner level and can revoke.
      assert.equal(acl.levelFor("board", "board-1", "dave"), "owner");
      const res = acl.revoke({ kind: "board", id: "board-1", granteeId: "carol", byUserId: "dave" });
      assert.equal(res.ok, true);
      assert.equal(acl.canView("board", "board-1", "carol"), false);
    } finally {
      OWNERS.set("board:board-1", "alice");
    }
  });

  it("without a resolver the manager fails closed", () => {
    const closed = createArtifactAcl(db, {});
    const res = closed.grant({
      kind: "board",
      id: "board-1",
      granteeId: "carol",
      level: "view",
      byUserId: "alice",
    });
    assert.deepEqual(res, { ok: false, error: "artifact_not_found" });
    assert.equal(closed.levelFor("board", "board-1", "alice"), null);
  });

  it("GB-1690: hasAnyGrants tracks grant/revoke exactly, and the owner answer is never skipped", () => {
    OWNERS.set("board:board-1", "alice");
    assert.equal(acl.hasAnyGrants("board"), false);
    // The owner answer is computed before the any-grants check: with an
    // empty grants table the owner still resolves as owner, a stranger
    // as null — the skip removes only the grant SELECT.
    assert.equal(acl.levelFor("board", "board-1", "alice"), "owner");
    assert.equal(acl.levelFor("board", "board-1", "carol"), null);
    const g = acl.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "view", byUserId: "alice" });
    assert.equal(g.ok, true);
    assert.equal(acl.hasAnyGrants("board"), true);
    assert.equal(acl.levelFor("board", "board-1", "carol"), "view");
    // A second manager on the same db shares the cache (no stale skip).
    const other = createArtifactAcl(db, { resolveOwner: (kind, id) => OWNERS.get(`${kind}:${id}`) ?? null });
    assert.equal(other.hasAnyGrants("board"), true);
    assert.equal(other.levelFor("board", "board-1", "carol"), "view");
    const r = acl.revoke({ kind: "board", id: "board-1", granteeId: "carol", byUserId: "alice" });
    assert.equal(r.ok, true);
    assert.equal(acl.hasAnyGrants("board"), false);
    assert.equal(other.hasAnyGrants("board"), false);
    assert.equal(acl.levelFor("board", "board-1", "carol"), null);
    assert.equal(acl.levelFor("board", "board-1", "alice"), "owner");
  });

  it("GB-1708: a grant made through another handle (the replica case) is seen within the false TTL; true is sticky but never admits on its own", async () => {
    // Two handles on ONE file db stand in for the writer and replica
    // processes: a grant through handle B cannot touch manager A's
    // in-process cache, so A's cached false must expire and re-probe.
    const dir = mkdtempSync(join(tmpdir(), "artifact-acl-ttl-"));
    const file = join(dir, "acl.db");
    const resolver = (kind, id) => OWNERS.get(`${kind}:${id}`) ?? null;
    const dbA = new Database(file);
    const dbB = new Database(file);
    try {
      initArtifactAclTable(dbA);
      // A fake clock: real time made "still inside the TTL" race a slow CI
      // runner (the file-db grant alone can take longer than the TTL).
      let clock = 1_000_000;
      const now = () => clock;
      const a = createArtifactAcl(dbA, { resolveOwner: resolver, anyGrantsFalseTtlMs: 60, now });
      const b = createArtifactAcl(dbB, { resolveOwner: resolver, anyGrantsFalseTtlMs: 60, now });
      assert.equal(a.hasAnyGrants("board"), false); // probed + cached false
      const g = b.grant({ kind: "board", id: "board-1", granteeId: "carol", level: "view", byUserId: "alice" });
      assert.equal(g.ok, true);
      clock += 59;
      assert.equal(a.hasAnyGrants("board"), false); // still inside the TTL
      clock += 2; // past the TTL
      assert.equal(a.hasAnyGrants("board"), true); // re-probed, now sticky
      assert.equal(a.levelFor("board", "board-1", "carol"), "view");
      // A revoke through B leaves A's true sticky — but levelFor answers
      // from the table itself, so the stale true admits nobody.
      const rv = b.revoke({ kind: "board", id: "board-1", granteeId: "carol", byUserId: "alice" });
      assert.equal(rv.ok, true);
      assert.equal(a.hasAnyGrants("board"), true);
      assert.equal(a.levelFor("board", "board-1", "carol"), null);
    } finally {
      dbA.close();
      dbB.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
