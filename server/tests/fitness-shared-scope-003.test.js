// FIX-fitness-003 — most of Fitness belongs to one person, and a few things don't.
// The domain's own comments once claimed everything was private, and the form that
// started a club never said who could see it. Both now tell the truth.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const domain = readFileSync(join(root, "server", "domains", "fitness.js"), "utf8");
const clubs = readFileSync(join(root, "concord-frontend", "components", "fitness", "platform", "ClubRoom.tsx"), "utf8");

test("the parity comments state the real scoping split", () => {
  assert.doesNotMatch(domain, /clubs, challenges\. All STATE-backed, per-user/, "the false all-per-user claim is gone");
  assert.match(domain, /An open club can be found by anyone; a coach sees only what a member has switched on/, "the split is stated where the set is introduced");
});

test("a club says who can find it, on the form that starts one and the form that changes it", () => {
  assert.equal(clubs.match(/name="open"[^>]*\/>Anyone on Concord can find and join it/g)?.length, 2);
});
