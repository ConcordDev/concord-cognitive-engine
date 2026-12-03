// Collab room archive — the D1 lifecycle remainder (FIX-collab-001).
// A room's lifecycle: open -> active <-> archived -> closed. Archiving
// (migration 522's archived_at) freezes the room without destroying it:
// reads stand for the owner and accepted members with the flag showing,
// every write verb refuses with room_archived, and room-close keeps its
// delete semantics entire — including on an archived room.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerCollabActions from "../domains/collab.js";
import { up as roomsUp } from "../migrations/463_collab_rooms.js";
import { up as membersUp } from "../migrations/508_collab_room_members.js";
import { up as archiveUp } from "../migrations/522_collab_room_archive.js";
import { initArtifactAclTable } from "../lib/artifact-acl.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`collab.${name}`);
  assert.ok(fn, `collab.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

let db;
before(() => { registerCollabActions(register); });
beforeEach(() => {
  db = new Database(":memory:");
  roomsUp(db);
  membersUp(db);
  archiveUp(db);
  initArtifactAclTable(db);
  globalThis._concordSTATE = { db, collabLens: {} };
  globalThis._concordSaveStateDebounced = () => {};
});

const owner = () => ({ actor: { userId: "user_owner", name: "Owner" }, userId: "user_owner", db });
const member = () => ({ actor: { userId: "user_member", name: "Member" }, userId: "user_member", db });
const stranger = () => ({ actor: { userId: "user_stranger", name: "Stranger" }, userId: "user_stranger", db });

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
}

describe("collab room archive (D1 lifecycle remainder)", () => {
  it("archiving freezes every write verb and keeps reads standing, flagged", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "comment");
    const arc = call("room-archive", owner(), { id });
    assert.equal(arc.ok, true, JSON.stringify(arc));
    assert.ok(arc.result.archivedAt);

    assert.equal(call("room-update", owner(), { id, note: "new note" }).error, "room_archived");
    assert.equal(call("room-invite", owner(), { id, inviteeId: "user_stranger" }).error, "room_archived");
    assert.equal(call("room-comment-add", member(), { id, text: "still here?" }).error, "room_archived");
    assert.equal(call("room-presence-update", member(), { id }).error, "room_archived");
    assert.equal(call("room-member-remove", owner(), { id, userId: "user_member" }).error, "room_archived");

    const ownerDetail = call("room-detail", owner(), { id });
    assert.equal(ownerDetail.ok, true);
    assert.equal(ownerDetail.result.archived, true);
    const memberDetail = call("room-detail", member(), { id });
    assert.equal(memberDetail.ok, true);
    assert.equal(memberDetail.result.archived, true);
    assert.equal(memberDetail.result.shared, true);
    const comments = call("room-comment-list", member(), { id });
    assert.equal(comments.ok, true);

    const ownerList = call("room-list", owner(), {});
    assert.equal(ownerList.result.rooms.find((r) => r.id === id)?.archived, true);
    const memberList = call("room-list", member(), {});
    assert.equal(memberList.result.rooms.find((r) => r.id === id)?.archived, true);
  });

  it("a pending invite cannot be answered into an archived room", () => {
    const id = openRoom(owner());
    const inv = call("room-invite", owner(), { id, inviteeId: "user_member" });
    assert.equal(inv.ok, true);
    assert.equal(call("room-archive", owner(), { id }).ok, true);
    const res = call("room-invite-respond", member(), { inviteId: inv.result.invite.id, accept: true });
    assert.equal(res.error, "room_archived");
  });

  it("the archived state survives a restart through the SQL read-back", () => {
    const id = openRoom(owner());
    assert.equal(call("room-archive", owner(), { id }).ok, true);
    globalThis._concordSTATE = { db, collabLens: {} };
    const detail = call("room-detail", owner(), { id });
    assert.equal(detail.ok, true);
    assert.equal(detail.result.archived, true);
    assert.equal(call("room-update", owner(), { id, note: "x" }).error, "room_archived");
  });

  it("unarchive restores writes; the state errors are named both ways", () => {
    const id = openRoom(owner());
    assert.equal(call("room-unarchive", owner(), { id }).error, "room_not_archived");
    assert.equal(call("room-archive", owner(), { id }).ok, true);
    assert.equal(call("room-archive", owner(), { id }).error, "room_archived");
    const un = call("room-unarchive", owner(), { id });
    assert.equal(un.ok, true, JSON.stringify(un));
    const upd = call("room-update", owner(), { id, note: "back in business" });
    assert.equal(upd.ok, true, JSON.stringify(upd));
    const detail = call("room-detail", owner(), { id });
    assert.equal(detail.result.archived, undefined);
  });

  it("room-close on an archived room still purges both stores entire", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "view");
    assert.equal(call("room-archive", owner(), { id }).ok, true);
    const closed = call("room-close", owner(), { id });
    assert.equal(closed.ok, true, JSON.stringify(closed));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM collab_rooms WHERE id = ?").get(id).n, 0);
    globalThis._concordSTATE = { db, collabLens: {} };
    assert.equal(call("room-detail", owner(), { id }).error, "room_not_found");
    assert.equal(call("room-list", owner(), {}).result.count, 0);
  });

  it("archive refusals: a member's is named, a stranger's leaks nothing", () => {
    const id = openRoom(owner());
    inviteAndAccept(id, "view");
    assert.equal(call("room-archive", member(), { id }).error, "only the owner can archive the room");
    assert.equal(call("room-archive", stranger(), { id }).error, "room_not_found");
    assert.equal(call("room-unarchive", member(), { id }).error, "only the owner can unarchive the room");
  });
});
