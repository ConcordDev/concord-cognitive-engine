import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

describe("Messages attachments", () => {
  let run, id;
  beforeEach(async () => {
    globalThis._concordSTATE = {};
    const reg = new Map();
    const mod = await import("../domains/message.js");
    mod.default((d, n, h) => reg.set(`${d}.${n}`, h));
    run = (n, user, params) => reg.get(`message.${n}`)({ actor: { userId: user, displayName: user }, db: null }, {}, params);
    id = run("channels-create", "alice", { name: "crew", kind: "group_dm", participants: ["bob"] }).result.channel.id;
  });

  it("an uploaded file keeps its own name and rides on the message as a file card", () => {
    const up = run("file-upload", "alice", { channelId: id, name: "Trip budget.xlsx", sizeBytes: 2048, dataUrl: "data:text/plain;base64,QQ==" });
    assert.equal(up.ok, true);
    const sent = run("messages-send", "alice", { channelId: id, body: "", attachments: [{ kind: "file", id: up.result.file.id }] });
    assert.equal(sent.ok, true, JSON.stringify(sent));
    const list = run("messages-list", "bob", { channelId: id });
    const att = list.result.messages[0].attachments[0];
    assert.equal(att.name, "Trip budget.xlsx");
    assert.equal(att.fileKind, "document");
    assert.equal(att.sizeBytes, 2048);
    assert.equal(att.dataUrl, undefined); // content is fetched on demand, not carried in every message
  });

  it("a made-up file id or extra fields are dropped, and an empty message is refused", () => {
    const bad = run("messages-send", "alice", { channelId: id, body: "hi", attachments: [{ kind: "file", id: "nope", name: "evil.exe" }, { kind: "x", y: 1 }] });
    assert.equal(bad.ok, true);
    assert.deepEqual(bad.result.message.attachments, []);
    assert.equal(run("messages-send", "alice", { channelId: id, body: "", attachments: [] }).ok, false);
  });

  it("a DTU can be shared as a pointer with a clipped title", () => {
    const sent = run("messages-send", "alice", { channelId: id, body: "look", attachments: [{ kind: "dtu", id: "dtu_1", title: "x".repeat(500) }] });
    assert.equal(sent.result.message.attachments[0].title.length, 200);
  });

  it("only members can fetch a file's content", () => {
    const up = run("file-upload", "alice", { channelId: id, name: "a.txt", sizeBytes: 3, dataUrl: "data:text/plain;base64,QQ==" });
    assert.equal(run("file-get", "bob", { channelId: id, id: up.result.file.id }).ok, true);
    assert.equal(run("file-get", "mallory", { channelId: id, id: up.result.file.id }).ok, false);
  });
});

describe("Messages voice notes", () => {
  it("a recorded note is kept as audio so it can be played back", async () => {
    globalThis._concordSTATE = {};
    const reg = new Map();
    const mod = await import("../domains/message.js");
    mod.default((d, n, h) => reg.set(`${d}.${n}`, h));
    const run = (n, user, params) => reg.get(`message.${n}`)({ actor: { userId: user }, db: null }, {}, params);
    const id = run("channels-create", "alice", { name: "voice", kind: "group_dm", participants: ["bob"] }).result.channel.id;
    const up = run("file-upload", "alice", { channelId: id, name: "Voice note.webm", sizeBytes: 900, mimeType: "audio/webm", dataUrl: "data:audio/webm;base64,QQ==" });
    assert.equal(up.result.file.fileKind, "audio");
    const sent = run("messages-send", "alice", { channelId: id, body: "see you at five", attachments: [{ kind: "file", id: up.result.file.id }] });
    assert.equal(sent.result.message.attachments[0].fileKind, "audio");
  });
});

describe("Messages scheduled send", () => {
  it("schedule then cancel leaves nothing queued", async () => {
    globalThis._concordSTATE = {};
    const reg = new Map();
    const mod = await import("../domains/message.js");
    mod.default((d, n, h) => reg.set(`${d}.${n}`, h));
    const run = (n, user, params) => reg.get(`message.${n}`)({ actor: { userId: user }, db: null }, {}, params);
    const id = run("channels-create", "alice", { name: "later", kind: "group_dm", participants: ["bob"] }).result.channel.id;
    const s = run("schedule-send", "alice", { channelId: id, body: "tomorrow", sendAt: new Date(Date.now() + 3600e3).toISOString() });
    assert.equal(s.ok, true);
    assert.equal(run("schedule-list", "alice", {}).result.scheduled.length, 1);
    assert.equal(run("schedule-cancel", "bob", { id: s.result.scheduled.id }).ok, false); // someone else can't cancel it
    assert.equal(run("schedule-cancel", "alice", { id: s.result.scheduled.id }).ok, true);
    assert.equal(run("schedule-list", "alice", {}).result.scheduled.length, 0);
  });
});
