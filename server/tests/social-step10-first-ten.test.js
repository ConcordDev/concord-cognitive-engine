// Dossier step 10: the first-ten-minutes answers are saved for real and the panel retires.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { upsertProfile, createPost, followUser, canViewPost, canonicalSocial } from "../emergent/social-layer.js";
import { setSocialPreferences, getSocialPreferences } from "../lib/social-loop.js";
import { welcomeState } from "../lib/social-welcome.js";

let STATE;
beforeEach(() => {
  STATE = { dtus: new Map() };
  globalThis._concordSTATE = STATE;
  globalThis._concordSaveStateDebounced = () => {};
  upsertProfile(STATE, "new1", { displayName: "New" });
  upsertProfile(STATE, "ben", { displayName: "Ben" });
});

describe("first ten minutes", () => {
  it("a brand-new account is not onboarded; answering the two questions finishes it", () => {
    assert.equal(welcomeState(STATE, "new1").onboardingDone, false);
    const saved = setSocialPreferences(STATE, "new1", { privateAccount: true, dmPolicy: "nobody", onboardingDone: true });
    assert.equal(saved.ok, true);
    assert.equal(welcomeState(STATE, "new1").onboardingDone, true);
    const got = getSocialPreferences(STATE, "new1");
    assert.equal(got.privateAccount, true);
    assert.equal(got.dmPolicy, "nobody");
  });
  it("'Only people I approve' really hides posts from people who do not follow", () => {
    setSocialPreferences(STATE, "new1", { privateAccount: true, onboardingDone: true });
    const post = createPost(STATE, { userId: "new1", content: "hello", visibility: "public" }).post;
    assert.equal(canViewPost("ben", post, STATE), false);
  });
  it("an older account or one with a post skips the panel", () => {
    canonicalSocial(STATE).profiles.get("ben").createdAt = "2020-01-01T00:00:00.000Z";
    assert.equal(welcomeState(STATE, "ben").onboardingDone, true);
    createPost(STATE, { userId: "new1", content: "first", visibility: "public" });
    assert.equal(welcomeState(STATE, "new1").onboardingDone, true);
  });
});
