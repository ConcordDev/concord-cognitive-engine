// Dossier step 6 (S10, B7): follow notifications, private accounts with requests,
// DMs from people I follow by default, no achievement notices in Social.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  createPost, upsertProfile, followUser, getNotifications, createNotification,
  canViewPost, listFollowRequests, resolveFollowRequest, sendMessage, unfollowUser,
} from "../emergent/social-layer.js";
import { setSocialPreferences } from "../lib/social-loop.js";

let STATE;
beforeEach(() => {
  STATE = { dtus: new Map(), socialLens: {} };
  globalThis._concordSTATE = STATE;
  globalThis._concordSaveStateDebounced = () => {};
  for (const id of ["alice", "bob", "carol"]) upsertProfile(STATE, id, { displayName: id });
});

describe("notifications", () => {
  it("a follow creates a 'started following you' notification", () => {
    followUser(STATE, "bob", "alice");
    const n = getNotifications(STATE, "alice").notifications;
    assert.equal(n[0].type, "follow");
    assert.equal(n[0].content, "started following you");
  });
  it("achievement notices do not appear in Social", () => {
    createNotification(STATE, { userId: "alice", type: "achievement_unlocked", content: "Achievement unlocked: X. (+5 sparks)" });
    assert.equal(getNotifications(STATE, "alice").notifications.length, 0);
  });
});

describe("private account", () => {
  it("follow becomes a request; posts stay hidden until approved", () => {
    assert.equal(setSocialPreferences(STATE, "alice", { privateAccount: true }).privateAccount, true);
    const post = createPost(STATE, { userId: "alice", content: "hello", visibility: "public" }).post;
    const r = followUser(STATE, "bob", "alice");
    assert.equal(r.pending, true);
    assert.equal(canViewPost("bob", post, STATE), false);
    assert.equal(canViewPost("carol", post, STATE), false);
    assert.equal(listFollowRequests(STATE, "alice").requests.length, 1);
    assert.equal(getNotifications(STATE, "alice").notifications[0].type, "follow_request");
    assert.equal(resolveFollowRequest(STATE, "alice", "bob", true).ok, true);
    assert.equal(canViewPost("bob", post, STATE), true);
    assert.equal(canViewPost("carol", post, STATE), false);
    assert.equal(canViewPost("alice", post, STATE), true);
  });
  it("deny and cancel leave the requester out", () => {
    setSocialPreferences(STATE, "alice", { privateAccount: true });
    const post = createPost(STATE, { userId: "alice", content: "hi", visibility: "public" }).post;
    followUser(STATE, "bob", "alice");
    resolveFollowRequest(STATE, "alice", "bob", false);
    assert.equal(canViewPost("bob", post, STATE), false);
    followUser(STATE, "carol", "alice");
    assert.equal(unfollowUser(STATE, "carol", "alice").cancelledRequest, true);
    assert.equal(listFollowRequests(STATE, "alice").requests.length, 0);
  });
});

describe("messages", () => {
  it("default is People I follow: strangers become a request", () => {
    const r = sendMessage(STATE, { fromUserId: "bob", toUserId: "alice", content: "hi" });
    assert.equal(r.ok, true);
    assert.equal(getNotifications(STATE, "alice").notifications[0].type, "message_request");
    assert.equal(setSocialPreferences(STATE, "carol", {}).dmPolicy, "followers");
  });
});

describe("preferences read back", () => {
  it("GET preferences shows what was saved, and DM notices carry no ids", async () => {
    const { getSocialPreferences } = await import("../lib/social-loop.js");
    setSocialPreferences(STATE, "alice", { privateAccount: true, dmPolicy: "nobody" });
    const got = getSocialPreferences(STATE, "alice");
    assert.equal(got.privateAccount, true);
    assert.equal(got.dmPolicy, "nobody");
    sendMessage(STATE, { fromUserId: "bob", toUserId: "carol", content: "hi" });
    const text = getNotifications(STATE, "carol").notifications[0].content;
    assert.equal(text, "sent you a message request");
    assert.ok(!text.includes("bob"));
  });
});
