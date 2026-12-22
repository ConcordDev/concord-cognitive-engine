import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { attachWebRTCSignalling } from "../lib/webrtc-signalling.js";

describe("Messages huddles", () => {
  let run, id;
  beforeEach(async () => {
    globalThis._concordSTATE = {};
    const reg = new Map();
    const mod = await import("../domains/message.js");
    mod.default((d, n, h) => reg.set(`${d}.${n}`, h));
    run = (n, user, params) => reg.get(`message.${n}`)({ actor: { userId: user, displayName: user }, db: null }, {}, params);
    id = run("channels-create", "alice", { name: "crew", kind: "group_dm", participants: ["bob"] }).result.channel.id;
  });

  it("a huddle one person starts is visible to the others, who can join and see each other", () => {
    const h = run("huddle-start", "alice", { channelId: id, mode: "audio" });
    assert.equal(h.ok, true, JSON.stringify(h));
    const seen = run("huddle-list", "bob", { channelId: id, liveOnly: true });
    assert.equal(seen.result.huddles.length, 1);
    assert.equal(run("huddle-join", "bob", { huddleId: h.result.huddle.id }).ok, true);
    assert.equal(run("huddle-list", "alice", { channelId: id }).result.huddles[0].participants.length, 2);
  });

  it("outsiders can't see, join or end it, and only the host ends it", () => {
    const h = run("huddle-start", "alice", { channelId: id });
    const hid = h.result.huddle.id;
    assert.equal(run("huddle-list", "mallory", { channelId: id }).result.huddles.length, 0);
    assert.equal(run("huddle-join", "mallory", { huddleId: hid }).ok, false);
    assert.equal(run("huddle-end", "bob", { huddleId: hid }).ok, false);
    assert.equal(run("huddle-end", "alice", { huddleId: hid }).ok, true);
  });

  it("the call signalling lets only members into a live huddle room", () => {
    const h = run("huddle-start", "alice", { channelId: id });
    const room = `huddle:${h.result.huddle.id}`;
    const handlers = {};
    const sockets = [];
    const mk = (userId) => {
      const joined = new Set();
      const s = {
        id: `sock_${userId}`, data: { userId }, rooms: joined, emitted: [],
        on: (e, fn) => { handlers[`${userId}:${e}`] = fn; },
        join: (r) => joined.add(r), leave: (r) => joined.delete(r),
        emit(e, p) { this.emitted.push([e, p]); },
        to: () => ({ emit() {} }),
      };
      sockets.push(s); return s;
    };
    const io = { on: (_e, fn) => { for (const u of ["bob", "mallory"]) fn(mk(u)); }, to: () => ({ emit() {} }), sockets: { adapter: { rooms: new Map() } } };
    attachWebRTCSignalling(io);
    handlers["bob:webrtc:join"]({ visitId: room });
    handlers["mallory:webrtc:join"]({ visitId: room });
    assert.ok(sockets[0].rooms.has(`webrtc:${room}`), "a member joins");
    assert.ok(!sockets[1].rooms.has(`webrtc:${room}`), "an outsider does not");
    assert.ok(sockets[1].emitted.some(([e]) => e === "webrtc:denied"));
  });
});
