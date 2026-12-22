// Dossier S11: posting hours are counted in UTC, so the server's own time zone never decides them.
import { it } from "node:test";
import assert from "node:assert/strict";
import { upsertProfile, createPost, getCreatorAnalyticsView, canonicalSocial } from "../emergent/social-layer.js";

it("counts the hour in UTC and says so", () => {
  const STATE = { dtus: new Map() };
  globalThis._concordSTATE = STATE;
  globalThis._concordSaveStateDebounced = () => {};
  upsertProfile(STATE, "ana", { displayName: "Ana" });
  const post = createPost(STATE, { userId: "ana", content: "evening note", visibility: "public" }).post;
  canonicalSocial(STATE).posts.get(post.id).createdAt = "2026-12-01T23:30:00.000Z";
  const view = getCreatorAnalyticsView(STATE, "ana");
  assert.deepEqual(view.bestPostingHours, [{ hour: 23, score: 1 }]);
  assert.equal(view.bestPostingHoursBasis, "utc");
});
