// Dossier step 2 (B4, FIX-feed-007, S8, FIX-feed-001): fixture and test
// content stays out of public discovery; private posts never trend;
// exports carry the caller's own records only.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  createPost, upsertProfile, canonicalSocial, getTrendingContent, getExploreFeed, getForYouFeed, addReaction,
} from "../emergent/social-layer.js";
import { isFixtureText, setTestAccount } from "../lib/social-fixtures.js";

let STATE;
beforeEach(() => {
  STATE = { dtus: new Map(), socialLens: {} };
  globalThis._concordSTATE = STATE;
  globalThis._concordSaveStateDebounced = () => {};
  for (const id of ["alice", "bob", "qa1"]) upsertProfile(STATE, id, { displayName: id });
});

const ids = (rows) => rows.map((p) => p.content);

describe("fixture text", () => {
  it("catches builder markers and raw markup, not ordinary posts", () => {
    assert.equal(isFixtureText("PR4 publish test 2026-11-01"), true);
    assert.equal(isFixtureText("B4P7 training-room probe"), true);
    assert.equal(isFixtureText("<script>alert(1)</script>"), true);
    assert.equal(isFixtureText("I'm testing a new synth patch today"), false);
    assert.equal(isFixtureText("Beat 7 is ready"), false);
  });
});

describe("public discovery", () => {
  it("hides fixture posts and flagged test accounts from Explore, For You and Trending", () => {
    createPost(STATE, { userId: "alice", content: "real beat from alice", visibility: "public" });
    createPost(STATE, { userId: "bob", content: "PR4 publish test 2026-11-01", visibility: "public" });
    createPost(STATE, { userId: "qa1", content: "perfectly normal words", visibility: "public" });
    setTestAccount(canonicalSocial(STATE), "qa1", true);
    for (const feed of [
      getExploreFeed(STATE, {}).posts,
      getForYouFeed(STATE, "alice", {}).posts,
      getTrendingContent(STATE, { viewerId: "alice" }).content,
    ]) {
      const text = ids(feed);
      assert.ok(text.includes("real beat from alice"));
      assert.ok(!text.includes("PR4 publish test 2026-11-01"), JSON.stringify(text));
      assert.ok(!text.includes("perfectly normal words"));
    }
  });

  it("a private post never trends, not even for its author", () => {
    const p = createPost(STATE, { userId: "alice", content: "my private note", visibility: "private" });
    addReaction(STATE, { postId: p.post?.id || p.id, userId: "alice", type: "like" });
    const mine = getTrendingContent(STATE, { viewerId: "alice" }).content;
    assert.ok(!ids(mine).includes("my private note"));
  });

  it("an author still sees their own fixture-looking post in their own For You", () => {
    createPost(STATE, { userId: "bob", content: "B4P7 training-room probe", visibility: "public" });
    assert.ok(ids(getForYouFeed(STATE, "bob", {}).posts).includes("B4P7 training-room probe"));
  });
});
