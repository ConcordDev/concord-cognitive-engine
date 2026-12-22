// Dossier step 7 (B5, B6): one community system with Public / Invite-only / Private,
// join and leave, invites by name, members by name, owner-only delete.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerForumActions from "../domains/forum.js";
import { upsertProfile } from "../emergent/social-layer.js";

const ACTIONS = new Map();
before(() => { registerForumActions((d, n, fn) => ACTIONS.set(n, fn)); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  for (const [id, name] of [["u_owner", "Olive"], ["u_ben", "Ben"], ["u_cy", "Cy"]]) {
    upsertProfile(globalThis._concordSTATE, id, { displayName: name, username: name });
  }
});
const ctx = (id) => ({ actor: { userId: id }, userId: id });
const call = (name, id, params = {}) => ACTIONS.get(name)(ctx(id), { data: {} }, params);

describe("community access", () => {
  it("public: anyone sees it and joins", () => {
    const sf = call("subforum-create", "u_owner", { name: "Open Mic", access: "public" }).result.subforum;
    assert.equal(call("subforum-join", "u_ben", { id: sf.id }).ok, true);
    const row = call("subforum-list", "u_ben").result.subforums.find((x) => x.id === sf.id);
    assert.equal(row.access, "public");
    assert.equal(row.isMember, true);
    assert.equal(row.memberCount, 2);
  });
  it("invite-only: visible, joining needs an invite", () => {
    const sf = call("subforum-create", "u_owner", { name: "Club", access: "invite" }).result.subforum;
    assert.equal(call("subforum-list", "u_ben").result.subforums.some((x) => x.id === sf.id), true);
    assert.equal(call("subforum-join", "u_ben", { id: sf.id }).ok, false);
    assert.equal(call("subforum-invite", "u_owner", { id: sf.id, username: "Ben" }).ok, true);
    assert.equal(call("subforum-join", "u_ben", { id: sf.id }).ok, true);
  });
  it("private: hidden until invited", () => {
    const sf = call("subforum-create", "u_owner", { name: "Secret", access: "private" }).result.subforum;
    assert.equal(call("subforum-list", "u_ben").result.subforums.some((x) => x.id === sf.id), false);
    assert.equal(call("subforum-join", "u_ben", { id: sf.id }).ok, false);
    call("subforum-invite", "u_owner", { id: sf.id, username: "Ben" });
    assert.equal(call("subforum-list", "u_ben").result.subforums.some((x) => x.id === sf.id), true);
    assert.equal(call("subforum-join", "u_ben", { id: sf.id }).ok, true);
  });
  it("only owner or a moderator can invite; a stranger cannot", () => {
    const sf = call("subforum-create", "u_owner", { name: "Club2", access: "invite" }).result.subforum;
    assert.equal(call("subforum-invite", "u_ben", { id: sf.id, username: "Cy" }).ok, false);
  });
});

describe("members, moderators, leaving, deleting", () => {
  it("members come back by name with roles, never ids", () => {
    const sf = call("subforum-create", "u_owner", { name: "Names" }).result.subforum;
    call("subforum-join", "u_ben", { id: sf.id });
    const m = call("subforum-members", "u_owner", { id: sf.id }).result.members;
    assert.deepEqual(m.map((x) => x.name).sort(), ["Ben", "Olive"]);
    assert.equal(m.find((x) => x.name === "Olive").role, "owner");
  });
  it("a moderator can edit rules and invite, but not delete", () => {
    const sf = call("subforum-create", "u_owner", { name: "Mods2", access: "invite" }).result.subforum;
    assert.equal(call("subforum-add-mod", "u_owner", { id: sf.id, moderator: "Ben" }).ok, true);
    assert.equal(call("subforum-update-rules", "u_ben", { id: sf.id, rules: ["Be kind"] }).ok, true);
    assert.equal(call("subforum-invite", "u_ben", { id: sf.id, username: "Cy" }).ok, true);
    assert.equal(call("subforum-delete", "u_ben", { id: sf.id }).ok, false);
    assert.equal(call("subforum-delete", "u_owner", { id: sf.id }).ok, true);
  });
  it("adding a moderator needs a real person", () => {
    const sf = call("subforum-create", "u_owner", { name: "Real" }).result.subforum;
    assert.equal(call("subforum-add-mod", "u_owner", { id: sf.id, moderator: "Nobody Here" }).ok, false);
  });
  it("the owner cannot leave; a member can", () => {
    const sf = call("subforum-create", "u_owner", { name: "Leave" }).result.subforum;
    call("subforum-join", "u_ben", { id: sf.id });
    assert.equal(call("subforum-leave", "u_owner", { id: sf.id }).ok, false);
    assert.equal(call("subforum-leave", "u_ben", { id: sf.id }).ok, true);
    assert.equal(call("subforum-list", "u_ben").result.subforums.find((x) => x.id === sf.id).isMember, false);
  });
});
