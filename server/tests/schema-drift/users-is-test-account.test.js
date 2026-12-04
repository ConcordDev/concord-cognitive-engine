// users.is_test_account is created by no migration, yet lib/verify-admins.js wrote it
// (guarded by a PRAGMA check), so the schema-drift gate reported two UPDATEs naming a
// column the table lacks. The flag also gates test-credit minting in production
// (economy/wallet-clarity.js), so an admin grant must not set it as a side effect.
// verify-admins now never reads or writes it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("the drift gate no longer reports users.is_test_account", () => {
  const out = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, "scripts", "verify-schema-drift.mjs"), "--json"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 }));
  assert.deepEqual(out.findings.filter((f) => f.table === "users" && f.column === "is_test_account"), []);
});
