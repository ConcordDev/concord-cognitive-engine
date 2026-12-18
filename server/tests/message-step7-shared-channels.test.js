// Messages dossier step 7: channels belong to their members, not to whoever made them.
import { describe, it, beforeEach, before } from "node:test";
import assert from "node:assert/strict";
import registerMessageActions from "../domains/message.js";

const ACTIONS = new Map();
function call(name, ctx, params = {}) { return ACTIONS.get(`message.${name}`)(ctx, {}, params); }
before(() => { registerMessageActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)); });
beforeEach(() => { globalThis._concordSTATE = {}; globalThis._concordSaveStateDebounced = () => {}; });
const A = { actor: { userId: "ana" }, userId: "ana" };
const B = { actor: { userId: "bea" }, userId: "bea" };
const C = { actor: { userId: "cam" }, userId: "cam" };

function general(ctx) { return call("channels-list", ctx).result.channels.find((c) => c.name === "general"); }

describe("shared channels with members", () => {
  it("#general is one channel for everyone, not one per person", () => {
    const ga = general(A), gb = general(B);
    assert.equal(ga.id, gb.id);
    call("messages-send", A, { channelId: ga.id, body: "hello team" });
    const seen = call("messages-list", B, { channelId: ga.id });
    assert.equal(seen.result.messages.length, 1);
    assert.equal(seen.result.messages[0].body, "hello team");
  });

  it("B sees A's post, thread reply, pin and file in a channel they share", () => {
    const ch = call("channels-create", A, { name: "launch", participants: ["bea"] }).result.channel;
    const m = call("messages-send", A, { channelId: ch.id, body: "kickoff notes" }).result.message;
    call("thread-reply", B, { channelId: ch.id, rootId: m.id, body: "on it" });
    call("pin-message", A, { channelId: ch.id, messageId: m.id });
    call("file-upload", A, { channelId: ch.id, name: "plan.pdf", sizeBytes: 10, dataUrl: "data:," });
    assert.equal(call("messages-list", B, { channelId: ch.id }).result.messages[0].body, "kickoff notes");
    assert.equal(call("thread-list", A, { rootId: m.id }).result.replies.length, 1, "A sees B's reply");
    assert.equal(call("pins-list", B, { channelId: ch.id }).result.count, 1);
    assert.equal(call("file-list", B, { channelId: ch.id }).result.files[0].name, "plan.pdf");
    assert.equal(call("messages-list", B, { channelId: ch.id }).result.messages[0].threadCount, 1);
  });

  it("a private channel is unreadable and unwritable to a non-member", () => {
    const ch = call("channels-create", A, { name: "secret", isPrivate: true, participants: ["bea"] }).result.channel;
    call("messages-send", A, { channelId: ch.id, body: "private" });
    assert.equal(call("messages-list", C, { channelId: ch.id }).ok, false);
    assert.equal(call("messages-send", C, { channelId: ch.id, body: "x" }).ok, false);
    assert.equal(call("pin-message", C, { channelId: ch.id, messageId: "m" }).ok, false);
    assert.equal(call("file-upload", C, { channelId: ch.id, name: "x", sizeBytes: 1, dataUrl: "data:," }).ok, false);
    assert.equal(call("channels-join", C, { channelId: ch.id }).ok, false, "a private channel can't be joined");
    assert.equal(call("channels-browse", C).result.channels.some((c) => c.id === ch.id), false);
  });

  it("a public channel can be found and joined, then you can post", () => {
    const ch = call("channels-create", A, { name: "open-house" }).result.channel;
    assert.equal(call("messages-send", C, { channelId: ch.id, body: "before joining" }).ok, false);
    assert.equal(call("channels-browse", C).result.channels.some((c) => c.id === ch.id), true);
    assert.equal(call("channels-join", C, { channelId: ch.id }).ok, true);
    assert.equal(call("messages-send", C, { channelId: ch.id, body: "hi" }).ok, true);
    assert.equal(call("channels-list", C).result.channels.some((c) => c.id === ch.id), true);
  });

  it("members can be added and the creator can remove them", () => {
    const ch = call("channels-create", A, { name: "team", isPrivate: true }).result.channel;
    assert.equal(call("channels-members-add", A, { channelId: ch.id, userIds: ["bea"] }).ok, true);
    assert.equal(call("messages-list", B, { channelId: ch.id }).ok, true);
    assert.equal(call("channels-members-remove", B, { channelId: ch.id, userId: "ana" }).ok, false);
    assert.equal(call("channels-members-remove", A, { channelId: ch.id, userId: "bea" }).ok, true);
    assert.equal(call("messages-list", B, { channelId: ch.id }).ok, false);
  });

  it("edit and delete reach the other members and only the sender may do them", () => {
    const ch = call("channels-create", A, { name: "ed", participants: ["bea"] }).result.channel;
    const m = call("messages-send", A, { channelId: ch.id, body: "v1" }).result.message;
    assert.equal(call("messages-edit", B, { channelId: ch.id, id: m.id, body: "hijack" }).ok, false);
    call("messages-edit", A, { channelId: ch.id, id: m.id, body: "v2" });
    assert.equal(call("messages-list", B, { channelId: ch.id }).result.messages[0].body, "v2");
    call("messages-delete", A, { channelId: ch.id, id: m.id });
    assert.equal(call("messages-list", B, { channelId: ch.id }).result.messages.length, 0);
  });

  it("new messages are announced to the other members, not only the sender", () => {
    const rooms = [];
    globalThis._concordREALTIME = { io: { to: (room) => ({ emit: (name) => rooms.push([room, name]) }) } };
    try {
      const ch = call("channels-create", A, { name: "rt", participants: ["bea"] }).result.channel;
      call("messages-send", A, { channelId: ch.id, body: "ping" });
      const news = rooms.filter(([, n]) => n === "message:new").map(([r]) => r).sort();
      assert.deepEqual(news, ["user:ana", "user:bea"]);
    } finally { delete globalThis._concordREALTIME; }
  });

  it("migrates older per-person channels into the shared store, once", () => {
    // State as the old code left it: a channel only inside ana's own maps.
    const STATE = globalThis._concordSTATE = {};
    const old = { id: "ch_old", name: "legacy", kind: "channel", isPrivate: false, topic: "", createdAt: "2026-01-01T00:00:00Z" };
    STATE.messageLens = { channels: new Map([["ana", [old]]]), messages: new Map([["ana", new Map([["ch_old", [{ id: "m1", body: "old post", senderId: "ana", ts: "2026-01-01T00:00:01Z" }]]])]]) };
    const first = call("messages-list", A, { channelId: "ch_old" });
    assert.equal(first.result.messages[0].body, "old post");
    call("channels-members-add", A, { channelId: "ch_old", userIds: ["bea"] });
    assert.equal(call("messages-list", B, { channelId: "ch_old" }).result.messages.length, 1);
    call("channels-list", A);
    assert.equal(call("messages-list", A, { channelId: "ch_old" }).result.messages.length, 1, "running again does not duplicate");
  });
});
