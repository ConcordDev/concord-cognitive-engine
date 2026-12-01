// FIX-timeline-007 — the timeline lens export must carry the caller's
// own posts. Before the fix the domain registered no export provider
// and its posts live in a structural STATE Map the generic state
// reader skips, so the bulk export reported total 0 ("Nothing to
// export yet") while the caller's posts filled the feed.
//
// Harness: the REAL domain module + the REAL lib/lens-export.js.
// globalThis._concordSTATE.timelineLens.posts is seeded with the
// caller's two posts and another author's post. collectLensExport
// runs with a stub runMacro (empty artifact list, empty DTU list) so
// every exported row can only have come from the provider.
import test from "node:test";
import assert from "node:assert/strict";

import registerTimelineActions from "../domains/timeline.js";
import {
  collectLensExport,
  hasLensExportProvider,
  _clearLensExportProvidersForTests,
} from "../lib/lens-export.js";

const CALLER = "user_caller";
const OTHER = "user_other";

function seedState() {
  const posts = new Map();
  posts.set(CALLER, [
    { id: "pst_1", authorId: CALLER, content: "First caller post", media: [], privacy: "public", replyGate: "anyone", citedDtuId: null, taggedUserIds: [], sharedFrom: null, createdAt: "2026-11-29T10:00:00.000Z" },
    { id: "pst_2", authorId: CALLER, content: "Second caller post with media", media: [{ url: "https://example.com/a.png" }], privacy: "friends", replyGate: "friends", citedDtuId: "dtu_abc", taggedUserIds: [OTHER], sharedFrom: null, createdAt: "2026-11-29T11:00:00.000Z", editedAt: "2026-11-29T11:30:00.000Z" },
  ]);
  posts.set(OTHER, [
    { id: "pst_9", authorId: OTHER, content: "Someone else's post", media: [], privacy: "public", replyGate: "anyone", citedDtuId: null, taggedUserIds: [], sharedFrom: null, createdAt: "2026-11-29T09:00:00.000Z" },
  ]);
  globalThis._concordSTATE = {
    timelineLens: {
      posts,
      comments: new Map(), reactions: new Map(), commentReactions: new Map(),
      albums: new Map(), profiles: new Map(), notifs: new Map(), mutes: new Map(),
      reports: [],
    },
  };
}

const runMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [] };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: true };
};

function setup() {
  _clearLensExportProvidersForTests();
  seedState();
  registerTimelineActions(() => {});
}

test("the timeline domain registers an export provider", () => {
  setup();
  assert.equal(hasLensExportProvider("timeline"), true);
});

test("the export carries exactly the caller's own posts", async () => {
  setup();
  const out = await collectLensExport({
    runMacro, domain: "timeline",
    ctx: { actor: { userId: CALLER } }, limit: 1000,
  });
  assert.equal(out.ok, true);
  assert.equal(out.total, 2);
  const byId = Object.fromEntries(out.artifacts.map((r) => [r.id, r]));
  assert.equal(byId.pst_1.data.content, "First caller post");
  assert.equal(byId.pst_2.data.content, "Second caller post with media");
  assert.equal(byId.pst_2.data.mediaCount, 1);
  assert.equal(byId.pst_2.data.citedDtuId, "dtu_abc");
  assert.equal(byId.pst_9, undefined);
  assert.equal(out.sources.stateRecords, 2);
});

test("an anonymous caller exports no posts", async () => {
  setup();
  const out = await collectLensExport({
    runMacro, domain: "timeline",
    ctx: { actor: { userId: "anon" } }, limit: 1000,
  });
  assert.equal(out.ok, true);
  assert.equal(out.total, 0);
});
