// Messages dossier step 8: mentions by user id; Activity shows who, where and the current text; search needs no index step.
import { describe, it, beforeEach, before } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import registerMessageActions from "../domains/message.js";

const ACTIONS = new Map();
before(() => { registerMessageActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)); });
let db, A, B, C;
const call = (name, ctx, params = {}) => ACTIONS.get(`message.${name}`)(ctx, {}, params);

beforeEach(async () => {
  globalThis._concordSTATE = {}; globalThis._concordSaveStateDebounced = () => {};
  db = new Database(":memory:"); await runMigrations(db);
  for (const [id, u] of [["id_ana", "ana"], ["id_bea", "bea"], ["id_cam", "cam"]]) {
    db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'x', unixepoch())").run(id, u, `${u}@example.test`);
  }
  A = { db, actor: { userId: "id_ana", username: "ana" }, userId: "id_ana" };
  B = { db, actor: { userId: "id_bea", username: "bea" }, userId: "id_bea" };
  C = { db, actor: { userId: "id_cam", username: "cam" }, userId: "id_cam" };
});

describe("mentions and activity by user id", () => {
  it("@bea lands in Bea's Activity with who, where and the message, and opens it", () => {
    const ch = call("channels-create", A, { name: "launch", participants: ["id_bea"] }).result.channel;
    const m = call("messages-send", A, { channelId: ch.id, body: "@bea can you own the checklist?" }).result.message;
    assert.deepEqual(m.mentionIds, ["id_bea"]);
    const feed = call("activity-feed", B).result.mentions;
    assert.equal(feed.length, 1);
    assert.equal(feed[0].messageId, m.id);
    assert.equal(feed[0].channelId, ch.id);
    assert.equal(feed[0].channelName, "launch");
    assert.equal(feed[0].body, "@bea can you own the checklist?");
  });

  it("Activity shows the message as it reads after an edit, and drops it after a delete", () => {
    const ch = call("channels-create", A, { name: "ed", participants: ["id_bea"] }).result.channel;
    const m = call("messages-send", A, { channelId: ch.id, body: "@bea v1" }).result.message;
    call("messages-edit", A, { channelId: ch.id, id: m.id, body: "@bea v2" });
    const row = call("activity-feed", B).result.mentions[0];
    assert.equal(row.body, "@bea v2");
    assert.equal(row.edited, true);
    call("messages-delete", A, { channelId: ch.id, id: m.id });
    assert.equal(call("activity-feed", B).result.mentions.length, 0);
  });

  it("you are not notified of mentioning yourself, and outsiders are not notified", () => {
    const ch = call("channels-create", A, { name: "priv", isPrivate: true, participants: ["id_bea"] }).result.channel;
    call("messages-send", A, { channelId: ch.id, body: "note to @ana and @cam" });
    assert.equal(call("activity-feed", A).result.mentions.length, 0);
    assert.equal(call("activity-feed", C).result.mentions.length, 0, "cam is not in the private channel");
  });

  it("another person's Activity can't be read by naming their handle", () => {
    const r = call("activity-feed", B, { handle: "ana" });
    assert.equal(r.ok, false);
  });

  it("search finds messages with no separate index step", () => {
    const ch = call("channels-create", A, { name: "docs", participants: ["id_bea"] }).result.channel;
    call("messages-send", A, { channelId: ch.id, body: "quarterly budget draft attached" });
    const hits = call("search-messages", B, { query: "quarterly budget" });
    assert.equal(hits.ok, true);
    assert.equal(hits.result.hits.length, 1);
  });
});
