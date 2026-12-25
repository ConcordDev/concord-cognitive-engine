// The older XP-bounty routes in server.js: the poster comes from the session,
// only the claimer submits, only the poster (or an operator) completes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const route = (method, path) => {
  const at = src.indexOf(`app.${method}("${path}"`);
  assert.ok(at > 0, `${method} ${path} exists`);
  return src.slice(at, src.indexOf("\n});", at));
};

test("posting a bounty needs a sign-in and records the caller as the poster", () => {
  const r = route("post", "/api/bounties");
  assert.match(r, /if \(!userId\) return res\.status\(401\)/);
  assert.match(r, /createBounty\(\{ \.\.\.\(req\.body \|\| \{\}\), title, createdBy: userId \}\)/);
  assert.doesNotMatch(r, /createBounty\(req\.body\)/);
});

test("only the person who claimed a bounty can submit to it", () => {
  const r = route("post", "/api/bounties/:id/submit");
  assert.match(r, /if \(!userId\) return res\.status\(401\)/);
  assert.match(r, /bounty\.claimedBy !== userId\) return res\.status\(403\)/);
  assert.ok(r.indexOf("status(403)") < r.indexOf("submitBounty("), "checks before it changes anything");
});

test("only the poster or an operator can accept or reject the work", () => {
  const r = route("post", "/api/bounties/:id/complete");
  assert.match(r, /if \(!userId\) return res\.status\(401\)/);
  assert.match(r, /bounty\.createdBy !== userId && !isOperatorRole\(req\.user\?\.role\)/);
  assert.ok(r.indexOf("status(403)") < r.indexOf("completeBounty("), "checks before it changes anything");
});
