// FIX-sub-worlds-008 + NT-sub-worlds-export_nothing-280 pin: the shared
// Export read answered nothing-to-export while 5 worlds were visible under
// "My Worlds" (B2 live walk, 2026-12-08 15:38-15:47 EST) — "My Worlds" is
// the caller's union across three populations (store worlds, world-creator
// drafts, worlds-table rows), but the generic panel-state leg reads only
// the STATE Map bucket, which was empty for the caller. The cure registers
// a lens export provider for 'sub-worlds' returning the same union the
// list action returns. The provider's live behaviour was also exercised
// end to end in the stub-db harness (harness.mjs): 1 store world + 1 own
// draft + 1 own table row returned, the other user's rows and the
// store-backed table row excluded, JSON serialises. The harness caught a
// duplicate the provider alone would have shipped: the generic state leg
// also exports the store world, with id null (world records carry
// world_id, not id), which the dedup cannot match — so the cure also
// carries a one-line shared fix in lens-export.js (rowFromRecord falls
// back to world_id), pinned below.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const subworlds = readFileSync(
  path.join(root, "server/domains/sub-worlds.js"),
  "utf8",
);
const lensExport = readFileSync(
  path.join(root, "server/lib/lens-export.js"),
  "utf8",
);

function providerBody() {
  const start = subworlds.indexOf('registerLensExportProvider("sub-worlds"');
  assert.notEqual(start, -1, "no sub-worlds export provider registered");
  // The provider callback ends at the closing of the register call: the
  // next top-level registration after it.
  const end = subworlds.indexOf('registerLensAction("sub_worlds", "list"', start);
  assert.notEqual(end, -1);
  return subworlds.slice(start, end);
}

test("a sub-worlds export provider is registered under the route slug", () => {
  assert.match(subworlds, /import \{ registerLensExportProvider \} from "\.\.\/lib\/lens-export\.js";/);
  assert.match(subworlds, /registerLensExportProvider\("sub-worlds", \(ctx\) => \{/);
  assert.doesNotMatch(subworlds, /registerLensExportProvider\("sub_worlds"/);
});

test("the provider returns the same union the list action returns", () => {
  const body = providerBody();
  assert.match(body, /for \(const w of userWorlds\(s, me\)\)/);
  assert.match(body, /for \(const \{ creatorId, draft \} of creatorDrafts\(\)\)/);
  assert.match(body, /for \(const row of tableWorldRows\(ctx\)\)/);
});

test("the provider dedups exactly like the list action", () => {
  const body = providerBody();
  assert.match(body, /if \(storeIds\.has\(row\.id\) \|\| claimedMints\.has\(row\.id\)\) continue;/);
  assert.match(body, /if \(row\.created_by !== me\) continue;/);
  assert.match(body, /if \(creatorId !== me\) continue;/);
});

test("the provider returns nothing without state or a caller", () => {
  const body = providerBody();
  assert.match(body, /const s = getState\(\);/);
  assert.match(body, /if \(!s\) return \[\];/);
  assert.match(body, /if \(!me \|\| me === "anon"\) return \[\];/);
});

test("rows carry the world shape through the domain view functions", () => {
  const body = providerBody();
  assert.match(body, /const v = publicView\(w, me\);/);
  assert.match(body, /const v = draftView\(s, creatorId, draft, me\);/);
  assert.match(body, /const v = tableView\(s, row, me\);/);
  assert.match(body, /id: v\.world_id,/);
});

test("the shared leg falls back to world_id, so the provider's world dedups the state-leg copy", () => {
  // The harness caught this: without the fallback the state leg exported
  // the store world a second time with id null, which the dedup cannot
  // match (null ids always pass). With the fallback the state-leg row
  // carries the world_id and the dedup drops it.
  assert.match(lensExport, /id: rec\.id \?\? rec\.world_id \?\? null,/);
});
