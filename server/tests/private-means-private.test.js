// Things one member could read or change about another, found by using the
// live site as two different people. Each test is one of those: B tries what
// used to work, and A (or someone A added) still can.
//
// Run: cd server && node --test --import=./tests/preload/no-egress.mjs tests/private-means-private.test.js

import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import registerCollab from "../domains/collab.js";
import registerWhiteboard from "../domains/whiteboard.js";
import registerCouncil from "../domains/council.js";
import registerCode from "../domains/code.js";
import registerReflection from "../domains/reflection.js";
import { attachYjsSync, disposeDoc, getDoc } from "../lib/yjs-realtime.js";

const ACTIONS = new Map();
const register = (domain, name, fn) => ACTIONS.set(`${domain}.${name}`, fn);
for (const reg of [registerCollab, registerWhiteboard, registerCouncil, registerCode, registerReflection]) reg(register);
const call = (name, ctx, input = {}) => ACTIONS.get(name)(ctx, { id: null, data: input, meta: {} }, input);
// whiteboard share-board validates named participants against real
// accounts (AUDIT-2 pass 3), so the fixture seeds its TEST users.
let wbDb;
try { const { default: Database } = await import("better-sqlite3"); wbDb = new Database(":memory:"); }
catch { const { DatabaseSync } = await import("node:sqlite"); wbDb = new DatabaseSync(":memory:"); }
wbDb.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, is_active INTEGER DEFAULT 1)");
for (const [id, name] of [["user_a", "Ana"], ["user_b", "Bo"], ["user_c", "Cass"]]) wbDb.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run(id, name);
const who = (id, displayName) => ({ actor: { userId: id, displayName }, userId: id, db: wbDb });
const A = who("user_a", "Ana");
const B = who("user_b", "Bo");

beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
  globalThis._concordREALTIME = undefined;
});

describe("documents belong to the person who made them", () => {
  const doc = () => call("collab.docCreate", A, { title: "Divorce notes", text: "private words" }).result;

  it("a new document is not listed, read, changed or commented on by anyone else", () => {
    const { id } = doc();
    call("collab.addComment", A, { docId: id, text: "ask the lawyer" });
    call("collab.docSnapshot", A, { docId: id, label: "v1" });
    assert.deepEqual(call("collab.docList", B).result.documents, []);
    for (const [name, input] of [
      ["docState"], ["docSync"], ["docHistory"], ["docCrdtSnapshotList"], ["presenceState"], ["listComments"], ["getPermissions"],
      ["cursorUpdate", { cursor: 1 }], ["setFollow"], ["docOp", { type: "insert", pos: 0, text: "X" }],
      ["addComment", { text: "hi" }], ["docDelete"], ["setPermission", { userId: "user_b", tier: "edit" }],
    ]) {
      const got = call(`collab.${name}`, B, { docId: id, ...input });
      assert.deepEqual(got, { ok: false, error: "document not found" }, name);
    }
    assert.equal(call("collab.docState", A, { docId: id }).result.text, "private words");
  });

  it("a document from before, stored as open to everyone by default, is closed until its owner opens it", () => {
    const { id } = doc();
    const stored = globalThis._concordSTATE.collabLens.documents.get(id);
    stored.defaultTier = "edit";
    delete stored.openChosen;
    assert.equal(call("collab.docState", B, { docId: id }).ok, false);
    assert.equal(call("collab.getPermissions", A, { docId: id }).result.defaultTier, "none");
    call("collab.setPermission", A, { docId: id, isDefault: true, tier: "edit" });
    assert.equal(call("collab.docState", B, { docId: id }).result.canEdit, true);
  });

  it("someone added gets that much access, and loses it, live connection included, when removed", () => {
    const { id } = doc();
    call("collab.setPermission", A, { docId: id, userId: "user_b", tier: "view" });
    assert.equal(call("collab.docState", B, { docId: id }).result.canEdit, false);
    assert.equal(call("collab.docList", B).result.total, 1);

    const left = [];
    const sock = (userId) => ({ data: { userId }, leave: (room) => left.push([userId, room]) });
    globalThis._concordREALTIME = { io: {
      to: () => ({ emit() {} }),
      sockets: {
        adapter: { rooms: new Map([[`collab:doc:${id}`, new Set(["s1", "s2"])]]) },
        sockets: new Map([["s1", sock("user_a")], ["s2", sock("user_b")]]),
      },
    } };
    call("collab.setPermission", A, { docId: id, userId: "user_b", tier: "none" });
    assert.equal(call("collab.docState", B, { docId: id }).ok, false);
    assert.deepEqual(left, [["user_b", `collab:doc:${id}`]]);
  });

  it("people are added by username, and a name nobody has is refused", () => {
    const { id } = doc();
    const row = { id: "user_b", username: "Bo" };
    const db = { prepare: () => ({ get: (key) => ([row.id, "bo"].includes(key.toLowerCase()) ? { id: row.id } : undefined) }) };
    const ctx = { ...A, db };
    assert.match(call("collab.setPermission", ctx, { docId: id, userId: "nobody", tier: "view" }).error, /No account is called "nobody"/);
    call("collab.setPermission", ctx, { docId: id, userId: "bo", tier: "comment" });
    assert.equal(call("collab.docState", B, { docId: id }).result.canComment, true);
  });
});

describe("live editing follows the same rules", async () => {
  // Loaded by name so this file still runs, and fails test by test, without it.
  const access = await import("../lib/doc-access.js").catch(() => ({}));
  function connect(userId) {
    let onConnection;
    const io = { on: (_e, fn) => { onConnection = fn; }, to: () => ({ emit() {} }) };
    const db = { prepare: () => ({ get: (id) => (id === "wr_1" ? { 1: 1 } : undefined) }) };
    attachYjsSync(io, { levelFor: (q) => access.liveDocLevel({ ...q, state: globalThis._concordSTATE, db }) });
    const handlers = new Map(); const direct = []; const relayed = [];
    onConnection({
      id: `s_${userId}`, data: { userId },
      on: (e, fn) => handlers.set(e, fn), emit: (e, p) => direct.push([e, p]), to: () => ({ emit: (e, p) => relayed.push([e, p]) }),
    });
    return { send: (e, p) => handlers.get(e)(p), direct, relayed };
  }
  const edit = (text) => { const d = new Y.Doc(); d.getText("content").insert(0, text); return Buffer.from(Y.encodeStateAsUpdate(d)).toString("base64"); };

  it("a stranger can't read, change or watch a document by knowing its id; a viewer can read but not change it", () => {
    const { id } = call("collab.docCreate", A, { title: "T", text: "" }).result;
    const doc = { scope: "collab:doc", docId: id };
    connect("user_a").send("yjs:update", { ...doc, update: edit("secret") });
    assert.equal(getDoc("collab:doc", id).getText("content").toString(), "secret");

    const stranger = connect("user_b");
    for (const e of ["yjs:sync-request", "yjs:awareness-request"]) stranger.send(e, doc);
    stranger.send("yjs:update", { ...doc, update: edit("graffiti") });
    stranger.send("yjs:awareness-update", { ...doc, clientId: 1, update: edit("x") });
    assert.deepEqual([stranger.direct, stranger.relayed], [[], []]);

    call("collab.setPermission", A, { docId: id, userId: "user_b", tier: "view" });
    const viewer = connect("user_b");
    viewer.send("yjs:sync-request", doc);
    assert.equal(viewer.direct[0][0], "yjs:sync-state");
    viewer.send("yjs:update", { ...doc, update: edit("graffiti") });
    assert.equal(getDoc("collab:doc", id).getText("content").toString(), "secret");
    disposeDoc("collab:doc", id);
  });

  it("nothing is served without an account, for an unknown kind of document, or with no access rule set", () => {
    const { id } = call("collab.docCreate", A, { title: "T", text: "" }).result;
    const guest = connect(undefined);
    guest.send("yjs:sync-request", { scope: "collab:doc", docId: id });
    const owner = connect("user_a");
    owner.send("yjs:sync-request", { scope: "made:up", docId: id });
    assert.deepEqual([guest.direct, owner.direct], [[], []]);
    let onConnection; const direct = []; const on = new Map();
    attachYjsSync({ on: (_e, fn) => { onConnection = fn; } });
    onConnection({ data: { userId: "user_a" }, on: (e, fn) => on.set(e, fn), emit: (e) => direct.push(e) });
    on.get("yjs:sync-request")({ scope: "collab:doc", docId: id });
    assert.deepEqual(direct, []);
  });

  it("a contract opens for its owner and people on its linked document, and nobody else", () => {
    const linked = call("collab.docCreate", A, { title: "Redline", text: "" }).result.id;
    globalThis._concordSTATE.lawLens = { contracts: new Map([["user_a", [{ id: "c1", collabDocId: linked }]]]) };
    const level = (userId) => access.liveDocLevel({ state: globalThis._concordSTATE, scope: "law:contract", docId: "c1", userId });
    assert.deepEqual([level("user_a"), level("user_b")], ["edit", null]);
    call("collab.setPermission", A, { docId: linked, userId: "user_b", tier: "edit" });
    assert.equal(level("user_b"), "edit");
  });

  it("a shared code session is for people who joined it, polling included", () => {
    globalThis._concordSTATE = {};
    const project = call("code.projects-create", A, { name: "P" }).result.project;
    const { code } = call("code.liveshare-start", A, { projectId: project.id }).result.session;
    call("code.liveshare-edit", A, { code, path: "a.js", content: "const key = 1" });
    const room = (userId) => access.docRoomAllowed({ state: globalThis._concordSTATE, room: `code:liveshare:${code}`, userId });
    assert.equal(call("code.liveshare-poll", B, { code }).error, "not a participant");
    assert.equal(room("user_b"), false);
    call("code.liveshare-join", B, { code });
    assert.equal(call("code.liveshare-poll", B, { code }).ok, true);
    assert.equal(room("user_b"), true);
  });

  it("the realtime room of a document or a private room needs the same access as opening it", () => {
    const { id } = call("collab.docCreate", A, { title: "T", text: "" }).result;
    const opened = call("collab.room-open", A, { title: "Family", note: "for us" });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    const { roomId } = opened.result;
    const may = (userId, room) => access.docRoomAllowed({ state: globalThis._concordSTATE, room, userId });
    for (const room of [`collab:doc:${id}`, `collab:room:${roomId}`]) {
      assert.deepEqual([may("user_a", room), may("user_b", room), may(undefined, room)], [true, false, false], room);
    }
    assert.equal(may("user_b", "world:hub"), true);
  });
});

describe("whiteboards", () => {
  it("nobody can replace someone's shared board by re-sharing under its id", () => {
    call("whiteboard.share-board", A, { sharedId: "plan", title: "Plan", scene: { elements: [{ id: "e1" }] } });
    assert.equal(call("whiteboard.share-board", B, { sharedId: "plan", title: "Mine now" }).ok, false);
    const board = globalThis._concordSTATE.whiteboardLens.sharedBoards.get("plan");
    assert.deepEqual([board.ownerId, board.title, board.scene.elements.length], ["user_a", "Plan", 1]);
    assert.equal(call("whiteboard.share-board", A, { sharedId: "plan", title: "Plan 2" }).ok, true);
  });

  it("only people on the board can see, start or stop its timer", () => {
    call("whiteboard.share-board", A, { sharedId: "plan", title: "Plan" });
    assert.equal(call("whiteboard.timer-start", A, { boardId: "plan", minutes: 5, label: "Layoffs" }).ok, true);
    assert.deepEqual(call("whiteboard.timer-get", B, { boardId: "plan" }).result, { active: false });
    assert.equal(call("whiteboard.timer-stop", B, { boardId: "plan" }).ok, false);
    assert.equal(call("whiteboard.timer-start", B, { boardId: "plan", minutes: 1 }).ok, false);
    assert.equal(call("whiteboard.timer-get", A, { boardId: "plan" }).result.label, "Layoffs");
  });

  it("a comment, reaction or cursor carries the account's own name", () => {
    call("whiteboard.share-board", A, { sharedId: "plan", title: "Plan", userIds: ["user_b"] });
    const forged = { boardId: "plan", authorName: "Ana", name: "Ana" };
    assert.equal(call("whiteboard.comments-add", B, { ...forged, elementId: "e1", body: "I quit" }).result.comment.authorName, "Bo");
    assert.equal(call("whiteboard.reaction-send", B, { ...forged, emoji: "🎉", x: 1, y: 1 }).result.reaction.authorName, "Bo");
    assert.equal(call("whiteboard.presence-ping", B, { ...forged, x: 1, y: 1 }).result.presence.name, "Bo");
  });
});

describe("council audit trail", () => {
  it("never says who voted or how, for new ballots and for rows from before votes were secret", () => {
    call("council.member-join", A);
    const { proposal } = call("council.proposal-create", A, { title: "Roof", description: "fix" }).result;
    call("council.proposal-update", A, { id: proposal.id, status: "voting" });
    call("council.proposal-vote", A, { id: proposal.id, choice: "oppose" });
    globalThis._concordSTATE.councilLens.audit.get("_shared").push({
      id: "old1", timestamp: "2026-01-01T00:00:00Z", authorId: "user_c", actor: "Cass", action: "Voted", target: proposal.id, details: "Cass voted support", category: "vote",
    });
    const rows = call("council.audit-list", B).result.entries;
    const votes = rows.filter((e) => e.category === "vote");
    assert.equal(votes.length, 2);
    for (const v of votes) assert.deepEqual([v.actor, v.action, v.details], ["A member", "Ballot cast", "A ballot was cast"]);
    assert.equal(/Cass|support|oppose|authorId|user_/.test(JSON.stringify(votes)), false);
    assert.equal(rows.find((e) => e.action === "Created proposal").actor, "Ana");
  });

  it("nobody types rows into it; council actions write them", () => {
    assert.equal(call("council.audit-append", B, { action: "Impeached the chair" }).ok, false);
    call("council.member-join", B);
    assert.equal(call("council.audit-append", B, { action: "Noted" }).ok, false, "a member cannot type a row either");
    const { proposal } = call("council.proposal-create", B, { title: "Benches", description: "two more" }).result;
    const row = call("council.audit-list", B).result.entries.find((e) => e.target === proposal.id);
    assert.equal(row.actor, "Bo");
  });
});

describe("a locked journal entry", () => {
  const lock = () => {
    const { id } = call("reflection.entry-create", A, { text: "the thing I never said", title: "Dad" }).result.entry;
    call("reflection.entry-encrypt", A, { entryId: id, key: "passphrase" });
    return globalThis._concordSTATE.reflectionLens.entries.get("user_a").find((e) => e.id === id);
  };

  it("is really encrypted: the same words never store the same way, and nothing about the passphrase is kept", () => {
    const one = lock(); const two = lock();
    assert.notEqual(one.cipherText, two.cipherText);
    assert.equal(one.keyFingerprint, undefined);
    const open = (key) => call("reflection.entry-decrypt", A, { entryId: one.id, key });
    assert.equal(open("wrong-one").error, "incorrect key");
    assert.deepEqual([open("passphrase").result.text, open("passphrase").result.title], ["the thing I never said", "Dad"]);
  });

  it("an entry locked the old way still opens", () => {
    const entry = lock(); const key = "passphrase";
    const xor = [...entry.id].map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ key.charCodeAt(i % key.length))).join("");
    Object.assign(entry, { cipherText: Buffer.from(xor, "utf8").toString("base64"), cipherTitle: null });
    assert.equal(call("reflection.entry-decrypt", A, { entryId: entry.id, key }).result.text, entry.id);
  });
});
