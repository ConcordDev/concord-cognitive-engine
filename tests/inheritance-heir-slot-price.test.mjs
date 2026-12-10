// FIX-inheritance-003 pin: a 0 CC heir-slot price must be refused
// visibly and create no listing. Review 3's proof (live 47484886bd)
// created price-0 listings in both methods with no visible refusal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p, enc = "utf8") => readFileSync(path.join(REPO, p), enc);

test("the price helper and form refuse 0 visibly", () => {
  const shared = read("concord-frontend/components/inheritance/inheritance-shared.ts");
  assert.match(shared, /n <= 0/);
  assert.doesNotMatch(shared, /0 is a real price/);

  const ctx = read("concord-frontend/components/inheritance/EstateContext.tsx");
  assert.match(ctx, /Slot price must be above 0 CC/);
  assert.doesNotMatch(ctx, /0 is allowed/);

  const panel = read("concord-frontend/components/inheritance/MarketPanel.tsx");
  assert.match(panel, /min=\{1\}/);
  assert.match(panel, /\{priceInvalid && <p role="alert"/);
  assert.match(panel, /Slot price must be above 0 CC/);
});

test("the server refuses a zero heir-slot price before insert", () => {
  const server = read("server/server.js", "latin1");
  const start = server.indexOf('register("inheritance", "open_listing"');
  assert.notEqual(start, -1);
  const openListing = server.slice(start, start + 1800);
  assert.match(openListing, /_hp <= 0/);
  assert.doesNotMatch(openListing, /_hp < 0/);
});
