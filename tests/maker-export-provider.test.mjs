// NT-maker-export_nothing-127 pin: the shared Export read answered
// nothing-to-export while a bench make was visible (B2 live walk,
// 2026-12-08 15:38-15:47 EST) — makes live in the `maker_pieces` table,
// which no export leg reached. The cure registers a lens export provider
// for 'maker'. The provider's live behaviour was also exercised end to
// end in the stub-db harness (harness.mjs): 2 caller makes returned, the
// other user's excluded, JSON serialises.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const maker = readFileSync(
  path.join(root, "server/domains/maker.js"),
  "utf8",
);

function providerBody() {
  const start = maker.indexOf('registerLensExportProvider("maker"');
  assert.notEqual(start, -1, "no maker export provider registered");
  // The provider callback ends at the closing of the register call: the
  // next top-level registration after it.
  const end = maker.indexOf('register("maker", "create"', start);
  assert.notEqual(end, -1);
  return maker.slice(start, end);
}

test("a maker export provider is registered", () => {
  assert.match(maker, /import \{ registerLensExportProvider \} from "\.\.\/lib\/lens-export\.js";/);
  assert.match(maker, /registerLensExportProvider\("maker", \(ctx\) => \{/);
});

test("the provider reads the caller's own makes from maker_pieces", () => {
  const body = providerBody();
  assert.match(body, /const db = ctx\?\.db;/);
  assert.match(body, /const userId = ctx\?\.actor\?\.userId \|\| ctx\?\.actor\?\.id \|\| null;/);
  assert.match(body, /SELECT \* FROM maker_pieces WHERE user_id = \? ORDER BY updated_at DESC LIMIT 500/);
});

test("the provider returns nothing without a db or a caller", () => {
  const body = providerBody();
  assert.match(body, /if \(!db \|\| !userId\) return \[\];/);
});

test("rows carry the make shape from maker.list", () => {
  const body = providerBody();
  assert.match(body, /type: "make"/);
  assert.match(body, /title: r\.name \|\| "Untitled make"/);
  assert.match(body, /data: \{ name: r\.name, spec: r\.spec \|\| "" \}/);
});

test("legacy App Maker records stay out of the maker export", () => {
  const body = providerBody();
  assert.match(body, /Legacy App Maker records stay out/);
  assert.doesNotMatch(body, /appMakerLens/);
});
