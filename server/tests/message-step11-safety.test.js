import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { listReports } from "../lib/content-moderation.js";

describe("Messages safety", () => {
  let run;
  beforeEach(async () => {
    globalThis._concordSTATE = {};
    const reg = new Map();
    const mod = await import("../domains/message.js");
    mod.default((d, n, h) => reg.set(`${d}.${n}`, h));
    run = (n, user, params) => reg.get(`message.${n}`)({ actor: { userId: user, displayName: user }, db: null }, {}, params);
  });
  const block = (blocker, target) => {
    const S = globalThis._concordSTATE;
    S.socialLens = S.socialLens || { moderation: new Map() };
    S.socialLens.moderation.set(blocker, { muted: new Set(), blocked: new Set([target]) });
  };

  it("a blocked person can't be added to a new group, in either direction", () => {
    block("bob", "alice");
    const r = run("channels-create", "alice", { name: "trip", kind: "group_dm", participants: ["bob"] });
    assert.equal(r.ok, false);
    assert.match(r.error, /can't be added/);
    const r2 = run("channels-create", "bob", { name: "trip2", kind: "group_dm", participants: ["alice"] });
    assert.equal(r2.ok, false);
  });

  it("a blocked person can't be added to an existing group", () => {
    const made = run("channels-create", "alice", { name: "crew", kind: "group_dm", participants: ["carol"] });
    assert.equal(made.ok, true);
    block("bob", "alice");
    const add = run("channels-members-add", "alice", { channelId: made.result.channel.id, userIds: ["bob"] });
    assert.equal(add.ok, false);
    // someone who blocked a member of the group can't be pulled in next to them
    block("dave", "carol");
    const add2 = run("channels-members-add", "alice", { channelId: made.result.channel.id, userIds: ["dave"] });
    assert.equal(add2.ok, false);
  });

  it("reporting a message creates a record; your own message and outsiders are refused", () => {
    const made = run("channels-create", "alice", { name: "crew2", kind: "group_dm", participants: ["bob"] });
    const id = made.result.channel.id;
    const sent = run("messages-send", "alice", { channelId: id, body: "rude thing" });
    const mid = sent.result.message.id;
    const bad = run("message-report", "bob", { channelId: id, messageId: mid, reason: "nonsense" });
    assert.equal(bad.ok, false);
    assert.equal(run("message-report", "alice", { channelId: id, messageId: mid, reason: "spam" }).ok, false);
    assert.equal(run("message-report", "mallory", { channelId: id, messageId: mid, reason: "spam" }).ok, false);
    const ok = run("message-report", "bob", { channelId: id, messageId: mid, reason: "harassment" });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    const mine = listReports(globalThis._concordSTATE, {});
    assert.ok(JSON.stringify(mine).includes(mid));
  });
});

describe("Messages members list", () => {
  it("members can see who is in a conversation; outsiders can't", async () => {
    globalThis._concordSTATE = {};
    const reg = new Map();
    const mod = await import("../domains/message.js");
    mod.default((d, n, h) => reg.set(`${d}.${n}`, h));
    const run = (n, user, params) => reg.get(`message.${n}`)({ actor: { userId: user }, db: null }, {}, params);
    const made = run("channels-create", "alice", { name: "crew3", kind: "group_dm", participants: ["bob"] });
    const id = made.result.channel.id;
    const ok = run("channels-members", "bob", { channelId: id });
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.result.members.map((m) => m.id).sort(), ["alice", "bob"]);
    assert.equal(run("channels-members", "mallory", { channelId: id }).ok, false);
  });
});
