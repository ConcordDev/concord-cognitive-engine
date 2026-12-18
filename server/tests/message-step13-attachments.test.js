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
