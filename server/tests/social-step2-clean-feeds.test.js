// Dossier step 2 (B4, FIX-feed-007, S8, FIX-feed-001): fixture and test
// content stays out of public discovery; private posts never trend;
// exports carry the caller's own records only.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  createPost, upsertProfile, canonicalSocial, getTrendingContent, getExploreFeed, getForYouFeed, addReaction, discoverUsers,
} from "../emergent/social-layer.js";
import { isFixtureText, isFixtureHandle, setTestAccount } from "../lib/social-fixtures.js";
import { peopleToFollow } from "../lib/social-welcome.js";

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

describe("Dec 25 walk: probes and QA accounts", () => {
  it("catches the probe posts the walk saw on a new account's Home", () => {
    assert.equal(isFixtureText("builder02 export probe"), true);
    assert.equal(isFixtureText("P5ESHARE215302 — sharing the Settings lens (Pair5 probe, will delete)"), true);
    assert.equal(isFixtureText('New event: "<script>alert(1)</script>"'), true);
    assert.equal(isFixtureText("PR2 Review 2026-10-30 — PR2-UNIQUE-STRING-1030"), true);
    assert.equal(isFixtureText("I will delete the old draft tomorrow"), false);
  });

  it("knows QA and builder handles, not ordinary names", () => {
    for (const h of ["Tester", "builder02", "builder10", "zukotest3"]) assert.equal(isFixtureHandle(h), true, h);
    for (const h of ["Testarossa", "Dizzy", "the_builder", "Buildersmith"]) assert.equal(isFixtureHandle(h), false, h);
  });

  it("QA accounts are not suggested to follow and their posts stay out of Explore", () => {
    upsertProfile(STATE, "b02", { displayName: "builder02", isPublic: true });
    upsertProfile(STATE, "carol", { displayName: "carol", isPublic: true });
    createPost(STATE, { userId: "b02", content: "a normal looking post", visibility: "public" });
    createPost(STATE, { userId: "carol", content: "carol's real post", visibility: "public" });
    const explore = ids(getExploreFeed(STATE, {}).posts);
    assert.ok(explore.includes("carol's real post"));
    assert.ok(!explore.includes("a normal looking post"));
    const people = peopleToFollow(STATE, { viewerId: "alice" }).people.map((p) => p.userId);
    assert.ok(people.includes("carol"));
    assert.ok(!people.includes("b02"));
    // discoverUsers ranks on tags shared with the viewer's DTUs.
    STATE.dtus.set("d1", { id: "d1", author: "alice", tags: ["synth"] });
    for (const id of ["b02", "carol"]) canonicalSocial(STATE).profiles.get(id).specialization = ["synth"];
    const discovered = discoverUsers(STATE, "alice").suggestions.map((u) => u.userId);
    assert.ok(discovered.includes("carol"));
    assert.ok(!discovered.includes("b02"));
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
