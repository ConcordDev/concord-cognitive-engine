// NT-courtship-export_nothing-108 pin: the shared Export read answered
// nothing-to-export while 3 courtships + 1 marriage were visible (B2 live
// walk, 2026-12-08 15:38-15:47 EST) — courtships live in the
// `player_courtship` table and marriages in `player_marriages`, which no
// export leg reached. The cure registers a lens export provider for
// 'courtship'. The provider's live behaviour was also exercised end to end
// in the stub-db harness (harness.mjs): 3 caller courtships + 1 marriage
// returned, the other user's excluded, JSON serialises.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const courtship = readFileSync(
  path.join(root, "server/domains/courtship.js"),
  "utf8",
);

function providerBody() {
  const start = courtship.indexOf('registerLensExportProvider("courtship"');
  assert.notEqual(start, -1, "no courtship export provider registered");
  // The provider callback ends at the closing of the register call: the
  // next top-level registration after it.
  const end = courtship.indexOf('register("courtship", "list"', start);
  assert.notEqual(end, -1);
  return courtship.slice(start, end);
}

test("a courtship export provider is registered", () => {
  assert.match(courtship, /import \{ registerLensExportProvider \} from "\.\.\/lib\/lens-export\.js";/);
  assert.match(courtship, /registerLensExportProvider\("courtship", \(ctx\) => \{/);
});

test("the provider reads the caller's courtships and marriages from the lib", () => {
  const body = providerBody();
  assert.match(body, /const db = ctx\?\.db;/);
  assert.match(body, /const userId = ctx\?\.actor\?\.userId \|\| ctx\?\.actor\?\.id \|\| null;/);
  assert.match(body, /listMyCourtships\(db, userId\)/);
  assert.match(body, /listMyMarriages\(db, userId, true\)/);
});

test("the provider returns nothing without a db or a caller", () => {
  const body = providerBody();
  assert.match(body, /if \(!db \|\| !userId\) return \[\];/);
});

test("courtship rows use the stable partner composite id and carry status", () => {
  const body = providerBody();
  assert.match(body, /id: `courtship:\$\{c\.partner_kind\}:\$\{c\.partner_id\}`/);
  assert.match(body, /type: "courtship"/);
  assert.match(body, /presentCourtship\(row, userId, db\)/);
});

test("marriage rows carry the table id and the partner name", () => {
  const body = providerBody();
  assert.match(body, /type: "marriage"/);
  assert.match(body, /title: row\.partner_name \? `Marriage to \$\{row\.partner_name\}` : "Marriage"/);
});
