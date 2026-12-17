// One Workshop: the unified passage-anchored comment store used by both
// poetry poems and creative-writing scenes (lib/writing-comments.js).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerPoetryActions from "../domains/poetry.js";
import registerCwActions from "../domains/creativewriting.js";
import { useFeedFetchStub } from "./lib/feed-fetch-stub.js";
import { serializeLensState, hydrateLensState } from "../lib/lens-state-persistence.js";

useFeedFetchStub();
const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(domain, name, ctx, params = {}) {
  const fn = ACTIONS.get(`${domain}.${name}`);
  assert.ok(fn, `${domain}.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
const po = (n, c, p) => call("poetry", n, c, p);
const cw = (n, c, p) => call("creative-writing", n, c, p);

before(() => { registerPoetryActions(register); registerCwActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const A = { actor: { userId: "user_a" }, userId: "user_a" };
const B = { actor: { userId: "user_b" }, userId: "user_b" };
const POEM = "An old silent pond\nA frog jumps into the pond\nSplash silence again";
const SCENE = "The door opened slowly. Mara stepped inside and listened.";

function poem(ctx = A, body = POEM) {
  return po("poem-create", ctx, { title: "Pond", body }).result.poem;
}
function scene(ctx = A, content = SCENE) {
  const pid = cw("project-create", ctx, { title: "Tower" }).result.project.id;
  const cid = cw("chapter-add", ctx, { projectId: pid, title: "Ch" }).result.chapter.id;
  const sid = cw("scene-add", ctx, { projectId: pid, chapterId: cid }).result.scene.id;
  cw("scene-write", ctx, { sceneId: sid, content });
  return sid;
}
const sel = (text, q) => { const start = text.indexOf(q); return { start, end: start + q.length, quote: q }; };

describe("anchored comments", () => {
  it("owner adds a passage comment on a scene with author and time", () => {
    const sid = scene();
    const r = cw("comment-add", A, { targetKind: "scene", targetId: sid, body: "tighten", anchor: sel(SCENE, "Mara stepped inside") });
    assert.equal(r.ok, true);
    const c = r.result.comment;
    assert.equal(c.anchor.quote, "Mara stepped inside");
    assert.equal(c.anchorState, "ok");
    assert.equal(c.authorId, "user_a");
    assert.equal(c.ownerId, "user_a");
    assert.ok(!Number.isNaN(Date.parse(c.createdAt)));
    const l = cw("comment-list", A, { targetKind: "scene", targetId: sid });
    assert.equal(l.result.count, 1);
    assert.equal(l.result.comments[0].anchor.start, SCENE.indexOf("Mara"));
  });
  it("derives the quote from offsets when only start/end are sent", () => {
    const p = poem();
    const r = po("comment-add", A, { poemId: p.id, body: "nice", anchor: { start: 0, end: 3 } });
    assert.equal(r.result.comment.anchor.quote, "An ");
  });
  it("rejects an empty selection anchor and an empty body", () => {
    const p = poem();
    assert.equal(po("comment-add", A, { poemId: p.id, body: "x", anchor: { start: 3, end: 3 } }).ok, false);
    assert.equal(po("comment-add", A, { poemId: p.id, body: "   " }).ok, false);
  });
  it("a whole-target comment has no anchor", () => {
    const p = poem();
    const c = po("comment-add", A, { poemId: p.id, body: "overall" }).result.comment;
    assert.equal(c.anchor, null);
    assert.equal(c.anchorState, "none");
  });
  it("sanitises control characters and caps the body", () => {
    const p = poem();
    const c = po("comment-add", A, { poemId: p.id, body: "hi\u0000\u0007 there\u202e" + "x".repeat(5000) }).result.comment;
    assert.ok([...c.body.slice(0, 20)].every((ch) => ch.charCodeAt(0) > 8 && ch !== "\u202e"));
    assert.equal(c.body.startsWith("hi there"), true);
    assert.ok(c.body.length <= 2000);
  });
});

describe("ownership (two accounts)", () => {
  it("a stranger cannot read, add or delete on an unshared poem or any scene", () => {
    const p = poem(); const sid = scene();
    const pc = po("comment-add", A, { poemId: p.id, body: "mine" }).result.comment;
    const sc = cw("comment-add", A, { targetKind: "scene", targetId: sid, body: "mine" }).result.comment;
    assert.equal(po("comment-list", B, { poemId: p.id }).ok, false);
    assert.equal(po("comment-add", B, { poemId: p.id, body: "intrude" }).ok, false);
    assert.equal(po("comment-delete", B, { poemId: p.id, id: pc.id }).ok, false);
    assert.equal(cw("comment-list", B, { targetKind: "scene", targetId: sid }).ok, false);
    assert.equal(cw("comment-add", B, { targetKind: "scene", targetId: sid, body: "intrude" }).ok, false);
    assert.equal(cw("comment-delete", B, { id: sc.id }).ok, false);
    assert.equal(cw("scene-comment-list", B, { sceneId: sid }).result.count, 0);
    assert.equal(po("comment-list", A, { poemId: p.id }).result.count, 1);
    assert.equal(cw("comment-list", A, { targetKind: "scene", targetId: sid }).result.count, 1);
  });
  it("a shared reader can read and add; unsharing cuts them off", () => {
    const p = poem();
    const sh = po("workshop-share", A, { poemId: p.id }).result.share;
    assert.equal(po("comment-add", B, { poemId: p.id, body: "from B", anchor: sel(POEM, "frog") }).ok, true);
    const l = po("comment-list", A, { poemId: p.id });
    assert.equal(l.result.count, 1);
    assert.equal(l.result.comments[0].authorId, "user_b");
    assert.equal(po("comment-list", B, { poemId: p.id }).ok, true);
    po("workshop-unshare", A, { id: sh.id });
    assert.equal(po("comment-list", B, { poemId: p.id }).ok, false);
  });
  it("author deletes own; owner deletes anyone's; reader cannot delete the owner's", () => {
    const p = poem(); po("workshop-share", A, { poemId: p.id });
    const own = po("comment-add", A, { poemId: p.id, body: "owner note" }).result.comment;
    const b1 = po("comment-add", B, { poemId: p.id, body: "b1" }).result.comment;
    const b2 = po("comment-add", B, { poemId: p.id, body: "b2" }).result.comment;
    assert.equal(po("comment-delete", B, { poemId: p.id, id: own.id }).ok, false);
    assert.equal(po("comment-delete", B, { poemId: p.id, id: b1.id }).ok, true);
    assert.equal(po("comment-delete", A, { poemId: p.id, id: b2.id }).ok, true);
    assert.equal(po("comment-list", A, { poemId: p.id }).result.count, 1);
  });
  it("input.userId / ownerId / authorId are ignored", () => {
    const p = poem(); po("workshop-share", A, { poemId: p.id });
    const c = po("comment-add", B, { poemId: p.id, body: "x", userId: "user_a", ownerId: "user_b", authorId: "user_a" }).result.comment;
    assert.equal(c.authorId, "user_b");
    assert.equal(c.ownerId, "user_a");
  });
  it("anonymous callers cannot read or write", () => {
    const p = poem();
    const anon = { actor: { userId: "anon" } };
    assert.equal(po("comment-add", anon, { poemId: p.id, body: "x" }).ok, false);
    assert.equal(po("comment-list", anon, { poemId: p.id }).ok, false);
  });
});

describe("anchors survive edits honestly", () => {
  it("re-finds the quote after text is inserted before it", () => {
    const sid = scene();
    cw("comment-add", A, { targetKind: "scene", targetId: sid, body: "c", anchor: sel(SCENE, "listened") });
    cw("scene-write", A, { sceneId: sid, content: "Prologue line. " + SCENE });
    const c = cw("comment-list", A, { targetKind: "scene", targetId: sid }).result.comments[0];
    assert.equal(c.anchorState, "moved");
    assert.equal(c.anchor.start, ("Prologue line. " + SCENE).indexOf("listened"));
  });
  it("reports a changed passage, keeping the old quote, when it is gone", () => {
    const sid = scene();
    cw("comment-add", A, { targetKind: "scene", targetId: sid, body: "c", anchor: sel(SCENE, "listened") });
    cw("scene-write", A, { sceneId: sid, content: "Totally different text." });
    const c = cw("comment-list", A, { targetKind: "scene", targetId: sid }).result.comments[0];
    assert.equal(c.anchorState, "changed");
    assert.equal(c.anchor.quote, "listened");
  });
  it("never attaches to the wrong text at stale offsets", () => {
    const p = poem();
    po("comment-add", A, { poemId: p.id, body: "c", anchor: sel(POEM, "frog") });
    po("poem-update", A, { id: p.id, body: "XXXXXXXXXXXXXXXXXXXXXXXX\n" + POEM.replace("frog", "toad") });
    const c = po("comment-list", A, { poemId: p.id }).result.comments[0];
    assert.equal(c.anchorState, "changed");
  });
});

describe("back-compat and migration", () => {
  it("scene-comment-* old macro names still work on the unified store", () => {
    const sid = scene();
    const c = cw("scene-comment-add", A, { sceneId: sid, body: "tighten this beat", anchor: "listened" }).result.comment;
    assert.equal(c.sceneId, sid);
    assert.equal(cw("scene-comment-list", A, { sceneId: sid }).result.count, 1);
    assert.equal(cw("comment-list", A, { targetKind: "scene", targetId: sid }).result.comments[0].anchor.quote, "listened");
    cw("scene-comment-delete", A, { id: c.id });
    assert.equal(cw("scene-comment-list", A, { sceneId: sid }).result.count, 0);
    assert.equal(cw("scene-comment-add", A, { sceneId: "nope", body: "x" }).error, "scene not found");
  });
  it("workshop-critique writes the unified store and workshop-detail reads it", () => {
    const p = poem();
    const sh = po("workshop-share", A, { poemId: p.id }).result.share;
    const r = po("workshop-critique", B, { id: sh.id, lineIndex: 1, comment: "Lovely", kind: "praise", criticName: "B" });
    assert.equal(r.ok, true);
    const d = po("workshop-detail", B, { id: sh.id }).result.share.critiques;
    assert.equal(d.length, 1);
    assert.equal(d[0].lineIndex, 1);
    assert.equal(po("comment-list", A, { poemId: p.id }).result.comments[0].anchor.quote, "A frog jumps into the pond");
    assert.equal(po("workshop-list", B, {}).result.shares[0].critiqueCount, 1);
  });
  it("migrates legacy rows once (idempotent) and a deleted one stays deleted", () => {
    const sid = scene(); const p = poem();
    const sh = po("workshop-share", A, { poemId: p.id }).result.share;
    const S = globalThis._concordSTATE;
    S.writingLens.comments.set("user_a", [{ id: "cmt_old", sceneId: sid, projectId: "x", body: "old note", anchor: "listened", resolved: false, createdAt: "2024-01-01T00:00:00.000Z" }]);
    const share = S.poetryLens.workshop.get(sh.id);
    share.critiques.push({ id: "crit_old", lineIndex: 0, comment: "old crit", kind: "question", criticId: "user_b", criticName: "Bea", createdAt: "2024-01-02T00:00:00.000Z" });
    const l1 = cw("comment-list", A, { targetKind: "scene", targetId: sid });
    assert.equal(l1.result.count, 1);
    assert.equal(l1.result.comments[0].id, "cmt_old");
    assert.equal(l1.result.comments[0].createdAt, "2024-01-01T00:00:00.000Z");
    assert.equal(po("comment-list", A, { poemId: p.id }).result.count, 1);
    assert.equal(po("comment-list", A, { poemId: p.id }).result.count, 1);
    assert.equal(cw("comment-list", A, { targetKind: "scene", targetId: sid }).result.count, 1);
    assert.equal(po("comment-list", A, { poemId: p.id }).result.comments[0].authorName, "Bea");
    cw("comment-delete", A, { id: "cmt_old" });
    assert.equal(cw("comment-list", A, { targetKind: "scene", targetId: sid }).result.count, 0);
  });
});

describe("restart", () => {
  it("a scene comment survives a save and reload of server state", () => {
    const sid = scene();
    assert.equal(cw("comment-add", A, { targetKind: "scene", targetId: sid, body: "keep me", anchor: sel(SCENE, "Mara stepped inside") }).ok, true);
    const saved = JSON.parse(JSON.stringify(serializeLensState(globalThis._concordSTATE)));
    const fresh = { dtus: new Map() };
    hydrateLensState(fresh, saved);
    globalThis._concordSTATE = fresh;
    const r = cw("comment-list", A, { targetKind: "scene", targetId: sid });
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.comments.map((c) => c.body), ["keep me"]);
  });
});
