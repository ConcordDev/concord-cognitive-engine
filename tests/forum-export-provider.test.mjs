// NT-forum-export_nothing-006 pin: the shared lens export must include
// the caller's forum records. Forum keeps topics/replies/categories/
// communities in "_shared" buckets, which the generic state exporter
// cannot read as a caller bucket; without a registered provider the
// shared Export as JSON reported nothing over a populated board
// (Review 3, live 7b05948273: 3 topics, 2 replies, 1 community).
import { test } from "node:test";
import assert from "node:assert/strict";

import registerForumActions from "../server/domains/forum.js";
import { collectLensExport, _clearLensExportProvidersForTests } from "../server/lib/lens-export.js";

function seedState() {
  const at = "2026-12-05T12:43:00.000Z";
  globalThis._concordSTATE = {
    forumLens: {
      categories: new Map([["_shared", [
        { id: "cat-mine", name: "My Category", authorId: "user-1", visibility: "public", createdAt: at },
        { id: "cat-other", name: "Other Category", authorId: "user-2", visibility: "public", createdAt: at },
        { id: "cat-private", name: "Private Category", authorId: "user-2", visibility: "private", memberIds: ["user-2"], createdAt: at },
      ]]]),
      subforums: new Map([["_shared", [
        { id: "sf-mine", slug: "mine", name: "My Community", authorId: "user-1", visibility: "public", rules: [], createdAt: at },
      ]]]),
      topics: new Map([["_shared", [
        { id: "top-mine", title: "My Topic", body: "hello", authorId: "user-1", categoryId: "cat-mine", subforumId: "sf-mine", tags: [], images: [], score: 1, createdAt: at, updatedAt: at },
        { id: "top-other", title: "Other Topic", body: "theirs", authorId: "user-2", categoryId: "cat-other", tags: [], images: [], score: 0, createdAt: at, updatedAt: at },
        { id: "top-private", title: "Private Topic", body: "hidden", authorId: "user-2", categoryId: "cat-private", tags: [], images: [], score: 0, createdAt: at, updatedAt: at },
      ]]]),
      posts: new Map([["_shared", [
        { id: "pst-mine", topicId: "top-mine", parentId: null, body: "my reply", authorId: "user-1", images: [], score: 0, createdAt: at },
        { id: "pst-other", topicId: "top-mine", parentId: null, body: "their reply", authorId: "user-2", images: [], score: 0, createdAt: at },
      ]]]),
      flags: new Map(),
      subscriptions: new Map(),
      notifications: new Map(),
      saves: new Map(),
      foldedIds: [],
    },
  };
}

const runMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: false, error: "unexpected_macro" };
};

test("shared forum export carries the caller's forum records", async () => {
  _clearLensExportProvidersForTests();
  seedState();
  registerForumActions(() => {});
  const out = await collectLensExport({
    runMacro,
    domain: "forum",
    ctx: { actor: { userId: "user-1" } },
  });
  assert.equal(out.ok, true);
  const ids = out.artifacts.map((r) => r.id).sort();
  assert.deepEqual(ids, ["cat-mine", "pst-mine", "sf-mine", "top-mine"]);
  assert.equal(out.sources.stateRecords, 4);
});

test("shared forum export excludes other authors and private records", async () => {
  _clearLensExportProvidersForTests();
  seedState();
  registerForumActions(() => {});
  const out = await collectLensExport({
    runMacro,
    domain: "forum",
    ctx: { actor: { userId: "user-1" } },
  });
  const ids = new Set(out.artifacts.map((r) => r.id));
  assert.equal(ids.has("top-other"), false);
  assert.equal(ids.has("pst-other"), false);
  assert.equal(ids.has("cat-other"), false);
  assert.equal(ids.has("top-private"), false);
});
