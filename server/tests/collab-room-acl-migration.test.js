// The Collab migration (FIX-collab-001; Lead determination, fleet log
// 38,193) — room admission and levels resolve through the platform ACL
// (artifact-acl, kind "collab-room"), not the domain-local membership
// rows alone. These pins cover: acceptance issues the platform grant;
// admission follows the platform (an out-of-band revoke ends access and
// lazy adoption never resurrects it); a pre-migration accepted row with
// no grant history is adopted into a grant at first access; decline
// grants nothing; removal revokes; the comment tier maps to a view
// grant with the discussion capability carried on the row; and with no
// artifact_grants table the row alone decides, as before the migration.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerCollabActions from "../domains/collab.js";
import { up as roomsUp } from "../migrations/463_collab_rooms.js";
import { up as membersUp } from "../migrations/508_collab_room_members.js";
import { initArtifactAclTable, createArtifactAcl } from "../lib/artifact-acl.js";
import { COLLAB_ROOM_ACL_KIND } from "../lib/collab-acl.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`collab.${name}`);
  assert.ok(fn, `collab.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

let db;
let aclReady = true;
before(() => { registerCollabActions(register); });
beforeEach(() => {
  db = new Database(":memory:");
  roomsUp(db);
  membersUp(db);
  if (aclReady) initArtifactAclTable(db);
  globalThis._concordSTATE = { db, collabLens: {} };
  globalThis._concordSaveStateDebounced = () => {};
});

const owner = () => ({ actor: { userId: "user_owner", name: "Owner" }, userId: "user_owner", db });
const member = () => ({ actor: { userId: "user_member", name: "Member" }, userId: "user_member", db });

function openRoom(ctx) {
  const created = call("room-open", ctx, { title: "Jam room", note: "shared note" });
  assert.equal(created.ok, true);
  return created.result.roomId;
}
function inviteAndAccept(roomId, tier = "comment") {
  const inv = call("room-invite", owner(), { id: roomId, inviteeId: "user_member", tier });
  assert.equal(inv.ok, true, JSON.stringify(inv));
  const res = call("room-invite-respond", member(), { inviteId: inv.result.invite.id, accept: true });
  assert.equal(res.ok, true, JSON.stringify(res));
  return res;
}
function activeGrant(roomId, userId) {
  return db.prepare(
    "SELECT * FROM artifact_grants WHERE artifact_kind = ? AND artifact_id = ? AND grantee_id = ? AND revoked_at IS NULL",
  ).get(COLLAB_ROOM_ACL_KIND, roomId, userId);
}

describe("collab room platform-ACL migration", () => {
  it("acceptance issues a platform grant at the mapped level (comment -> view)", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "comment");
    const grant = activeGrant(id, "user_member");
    assert.ok(grant, "grant exists after accept");
    assert.equal(grant.level, "view");
    assert.equal(grant.owner_id, "user_owner");
    const detail = call("room-detail", member(), { id });
    assert.equal(detail.ok, true);
    assert.equal(detail.result.myTier, "comment");
  });

  it("acceptance at edit issues an edit grant and edit behaviour follows", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "edit");
    assert.equal(activeGrant(id, "user_member")?.level, "edit");
    const upd = call("room-update", member(), { id, note: "member edit" });
    assert.equal(upd.ok, true, JSON.stringify(upd));
  });

  it("admission follows the platform: an out-of-band revoke ends access and is never resurrected by adoption", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "edit");
    assert.equal(call("room-detail", member(), { id }).ok, true);
    const acl = createArtifactAcl(db, {});
    const res = acl.revoke({ kind: COLLAB_ROOM_ACL_KIND, id, granteeId: "user_member", byUserId: "user_owner" });
    assert.equal(res.ok, true, JSON.stringify(res));
    // The membership row still says accepted — the platform decides now.
    assert.equal(call("room-detail", member(), { id }).error, "room_not_found");
    // A second access must not re-adopt (grant history exists).
    assert.equal(call("room-detail", member(), { id }).error, "room_not_found");
    assert.equal(activeGrant(id, "user_member"), undefined);
  });

  it("a pre-migration accepted row (no grant history) is adopted into a grant at first access", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "comment");
    // Simulate the pre-migration world: accepted row, grant history wiped.
    db.prepare("DELETE FROM artifact_grants WHERE artifact_kind = ?").run(COLLAB_ROOM_ACL_KIND);
    assert.equal(activeGrant(id, "user_member"), undefined);
    const detail = call("room-detail", member(), { id });
    assert.equal(detail.ok, true);
    assert.equal(detail.result.myTier, "comment");
    const grant = activeGrant(id, "user_member");
    assert.ok(grant, "adoption re-issued the grant");
    assert.equal(grant.level, "view");
  });

  it("a declined invite holds no grant and no access", () => {
    const id = openRoom(owner());
    const inv = call("room-invite", owner(), { id, inviteeId: "user_member" });
    const dec = call("room-invite-respond", member(), { inviteId: inv.result.invite.id, accept: false });
    assert.equal(dec.ok, true);
    assert.equal(activeGrant(id, "user_member"), undefined);
    assert.equal(call("room-detail", member(), { id }).error, "room_not_found");
  });

  it("member removal revokes the platform grant", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "view");
    assert.ok(activeGrant(id, "user_member"));
    const rm = call("room-member-remove", owner(), { id, userId: "user_member" });
    assert.equal(rm.ok, true, JSON.stringify(rm));
    assert.equal(activeGrant(id, "user_member"), undefined);
    const row = db.prepare(
      "SELECT revoked_at FROM artifact_grants WHERE artifact_kind = ? AND artifact_id = ? AND grantee_id = ?",
    ).get(COLLAB_ROOM_ACL_KIND, id, "user_member");
    assert.ok(row?.revoked_at, "grant stands revoked, not deleted");
  });

  it("the comment capability rides the row on a view grant: comment allowed, update refused", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "comment");
    const add = call("room-comment-add", member(), { id, text: "hello room" });
    assert.equal(add.ok, true, JSON.stringify(add));
    const upd = call("room-update", member(), { id, note: "should not land" });
    assert.equal(upd.ok, false);
  });

  it("with no artifact_grants table, the row alone decides (pre-migration behaviour)", () => {
    aclReady = false;
    try {
      const id = openRoom(owner());
      inviteAndAccept(id, "comment");
      const detail = call("room-detail", member(), { id });
      assert.equal(detail.ok, true);
      assert.equal(detail.result.myTier, "comment");
    } finally {
      aclReady = true;
    }
  });
});
