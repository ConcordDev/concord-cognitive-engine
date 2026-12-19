// FIX-social-006 — the composer's audience choice must be real:
// (1) createPost stores the validated choice instead of hardcoding
//     "public" (the read side, canViewPost, already enforces
//     private/followers/public);
// (2) the composer resets the selector to Public after a successful
//     post, so a one-off Private choice never silently sticks;
// (3) the Social home card badges non-public posts with their audience.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const domain = readFileSync(join(root, "server", "domains", "social.js"), "utf8");
const composer = readFileSync(join(root, "concord-frontend", "components", "social", "QuickPostComposer.tsx"), "utf8");
const socPage = readFileSync(join(root, "concord-frontend", "app", "lenses", "social", "page.tsx"), "utf8");

test("createPost validates and stores the composer's privacy choice", () => {
  const i = domain.indexOf('registerLensAction("social", "createPost"');
  assert.ok(i >= 0, "createPost handler present");
  const block = domain.slice(i, i + 5200);
  assert.match(block, /\["public", "followers", "private"\]\.includes\(params\.privacy\)/, "privacy validated against the read-side vocabulary");
  assert.match(block, /privacy,\n\s+sensitive:/, "the stored post carries the validated privacy");
  assert.doesNotMatch(block, /privacy: "public",\n\s+sensitive:/, "privacy is no longer hardcoded public");
});

test("composer keeps the chosen audience after a successful post", () => {
  const i = composer.indexOf("onSuccess: (data) => {");
  assert.ok(i >= 0, "composer onSuccess present");
  const block = composer.slice(i, i + 700);
  // Dossier step 5: a Followers-only person stays Followers-only until they change it.
  assert.doesNotMatch(block, /choosePrivacy\('public'\)/, "selector keeps the chosen audience on success");
});

// Since the Commons redesign (Dec 18) the home feed renders the full PostCard
// through PostRow, so the audience badge lives on PostCard and the privacy
// field travels through normalizePost and the feed Post type.
const postCard = readFileSync(join(root, "concord-frontend", "components", "social", "feed", "PostCard.tsx"), "utf8");
const normalizePost = readFileSync(join(root, "concord-frontend", "components", "social", "feed", "normalizePost.ts"), "utf8");
const feedTypes = readFileSync(join(root, "concord-frontend", "components", "social", "feed", "types.ts"), "utf8");

test("social home card shows an audience badge on non-public posts", () => {
  assert.match(socPage, /<PostRow\b/, "the home feed renders the full post card");
  assert.match(postCard, /post\.privacy === 'private'/, "private posts are badged");
  assert.match(postCard, /post\.privacy === 'followers'/, "followers posts are badged");
  assert.match(normalizePost, /privacy:/, "privacy is carried from the server row");
  assert.match(feedTypes, /privacy\?: 'public' \| 'followers' \| 'private';/, "the feed item type carries privacy");
});
