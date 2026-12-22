// NT-tournaments-export_nothing-140 pin: the shared Export read answered
// nothing-to-export while 9 tournaments were listed (B2 live walk,
// 2026-12-08 15:38-15:47 EST) — tournaments live in the
// `bracket_tournaments` table (or the in-memory fallback Map), which no
// export leg reached. The cure registers a lens export provider for
// 'tournaments' reading the domain's own store selector. The provider's
// live behaviour was also exercised end to end in the stub-db harness
// (harness.mjs): the DB-backed path returns the caller's 2 tournaments
// (pristine: 0), the in-memory path returns the same 2 with no duplicates
// against the state leg, the other user's excluded, JSON serialises.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tournaments = readFileSync(
  path.join(root, "server/domains/tournaments.js"),
  "utf8",
);

function providerBody() {
  const start = tournaments.indexOf('registerLensExportProvider("tournaments"');
  assert.notEqual(start, -1, "no tournaments export provider registered");
  // The provider callback ends at the closing of the register call: the
  // next top-level statement after it.
  const end = tournaments.indexOf("// ─── in-memory fallback state", start);
  assert.notEqual(end, -1);
  return tournaments.slice(start, end);
}

test("a tournaments export provider is registered", () => {
  assert.match(tournaments, /import \{ registerLensExportProvider \} from "\.\.\/lib\/lens-export\.js";/);
  assert.match(tournaments, /registerLensExportProvider\("tournaments", \(ctx\) => \{/);
});

test("the provider reads the caller's tournaments through the domain store selector", () => {
  const body = providerBody();
  assert.match(body, /const userId = ctx\?\.actor\?\.userId \|\| ctx\?\.actor\?\.id \|\| null;/);
  assert.match(body, /const st = store\(ctx\);/);
  assert.match(body, /st\.listForUser\(userId\)\.map\(\(t\) => \{/);
});

test("the provider returns nothing without a caller", () => {
  const body = providerBody();
  assert.match(body, /if \(!userId\) return \[\];/);
});

test("rows carry the tournament shape through the domain view", () => {
  const body = providerBody();
  assert.match(body, /const v = publicView\(t\);/);
  assert.match(body, /id: v\.id,/);
  assert.match(body, /type: "tournament",/);
  assert.match(body, /title: v\.title \|\| "Untitled tournament",/);
  assert.match(body, /data: v,/);
});
