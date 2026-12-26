// Dec 25 walk: a followed show's newest episode was two months old, because
// feeds were only read when someone pressed "Check the feed". A background
// heartbeat now refreshes shows not checked in a day, oldest first.
import { test } from "node:test";
import assert from "node:assert/strict";
import registerPodcastActions, { pickStaleShows, FEED_REFRESH_AFTER_MS } from "../domains/podcast.js";
import { listHeartbeatModules } from "../emergent/heartbeat-registry.js";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();

test("picks shows with a feed that weren't checked in a day, oldest first, up to the limit", () => {
  const shows = [
    { id: "fresh", feedUrl: "https://a.example/rss", lastRefreshedAt: ago(2) },
    { id: "old", feedUrl: "https://b.example/rss", lastRefreshedAt: ago(30) },
    { id: "never", feedUrl: "https://c.example/rss" },
    { id: "mine", feedUrl: "https://d.example/rss", isCreatorShow: true },
    { id: "nofeed" },
    { id: "tried", feedUrl: "https://e.example/rss", lastRefreshedAt: ago(48), lastRefreshAttemptAt: ago(1) },
  ];
  assert.deepEqual(pickStaleShows(shows, NOW, 5).map((s) => s.id), ["never", "old"]);
  assert.deepEqual(pickStaleShows(shows, NOW, 1).map((s) => s.id), ["never"]);
  assert.equal(FEED_REFRESH_AFTER_MS, 86_400_000);
});

test("the hourly podcast-feed-refresh heartbeat is registered", () => {
  registerPodcastActions(() => {});
  const mod = listHeartbeatModules().find((m) => m.id === "podcast-feed-refresh" || m.name === "podcast-feed-refresh");
  assert.ok(mod, "heartbeat registered");
});
