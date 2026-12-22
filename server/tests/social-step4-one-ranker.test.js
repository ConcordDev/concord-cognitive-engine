// Dossier step 4 (S6, S7): For You has one ranker, and Not interested can be undone.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPost, upsertProfile } from "../emergent/social-layer.js";
import { forYouFeed, feedbackPost } from "../lib/social-feeds.js";

let STATE;
beforeEach(() => {
  STATE = { dtus: new Map(), socialLens: {} };
  globalThis._concordSTATE = STATE;
  globalThis._concordSaveStateDebounced = () => {};
  for (const id of ["alice", "bob"]) upsertProfile(STATE, id, { displayName: id });
});

describe("For You", () => {
  it("a hidden post stays hidden, and Undo brings it back", () => {
    const made = createPost(STATE, { userId: "alice", content: "hello world", visibility: "public" });
    const id = made.post.id;
    assert.ok(forYouFeed(STATE, "bob").posts.some((p) => p.id === id));
    assert.equal(feedbackPost(STATE, "bob", { postId: id, action: "not-interested" }).ok, true);
    assert.ok(!forYouFeed(STATE, "bob").posts.some((p) => p.id === id));
    assert.equal(feedbackPost(STATE, "bob", { postId: id, action: "undo-not-interested" }).ok, true);
    assert.ok(forYouFeed(STATE, "bob").posts.some((p) => p.id === id));
  });
  it("show-less can be undone too", () => {
    const id = createPost(STATE, { userId: "alice", content: "again", visibility: "public" }).post.id;
    feedbackPost(STATE, "bob", { postId: id, action: "less" });
    assert.ok(!forYouFeed(STATE, "bob").posts.some((p) => p.id === id));
    feedbackPost(STATE, "bob", { postId: id, action: "undo-less" });
    assert.ok(forYouFeed(STATE, "bob").posts.some((p) => p.id === id));
  });
  it("the older /api/social/feed/foryou route uses the same ranker", () => {
    const src = readFileSync(new URL("../server.js", import.meta.url), "utf8");
    assert.match(src, /res\.json\(socialForYouFeed\(STATE, userId,/);
    assert.match(src, /res\.json\(socialFollowingFeed\(STATE, userId,/);
    assert.ok(!/res\.json\(getForYouFeed\(/.test(src));
  });
});
