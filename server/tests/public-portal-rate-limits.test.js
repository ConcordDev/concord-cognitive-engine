// The pages a client or customer opens without an account can write, so each of
// those writes needs its own low limit — an unlisted name silently falls back to
// the 6000/min default.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkRateLimit } from "../rateLimit.js";

const src = readFileSync(new URL("../server.js", import.meta.url), "utf8");

test("every sign-in-free consulting and booking write is rate-limited", () => {
  const routes = [...src.matchAll(/app\.(?:post|put|patch|delete)\("(\/api\/(?:consulting\/portal|services\/booking)\/[^"]*)",\s*([^\n]*)/g)];
  assert.equal(routes.length, 3);
  for (const [, path, rest] of routes) assert.match(rest, /^perEndpointRateLimit\("write\.(consulting-portal|services-booking)"\)/, path);
});

for (const [name, max] of [["write.consulting-portal", 30], ["write.services-booking", 20]]) {
  test(`${name} refuses a flood after ${max} a minute`, () => {
    for (let i = 0; i < max; i++) assert.equal(checkRateLimit("flooder", name).allowed, true);
    assert.equal(checkRateLimit("flooder", name).allowed, false);
    assert.equal(checkRateLimit("someone-else", name).allowed, true);
  });
}
