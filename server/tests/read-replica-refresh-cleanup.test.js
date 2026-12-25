// A read replica (CONCORD_READ_REPLICA=1) opens the database read-only. The six-hourly
// purge of expired refresh families wrote to it anyway, which threw from a timer and
// took the process down. The primary still purges; the replica leaves it alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import Database from "better-sqlite3";

const src = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const start = src.indexOf("class SqliteRefreshFamilies {");
const body = src.slice(start, src.indexOf("\nconst _REFRESH_FAMILIES", start));
// The real class, given the one module constant it reads.
const familiesFor = (READ_REPLICA) => runInNewContext(`${body}\nSqliteRefreshFamilies;`, { READ_REPLICA });

test("the primary purges expired refresh families; a read replica skips it without throwing", () => {
  const dir = mkdtempSync(join(tmpdir(), "refresh-families-"));
  const file = join(dir, "t.db"), DAY = 24 * 60 * 60 * 1000;
  const primaryDb = new Database(file);
  let replicaDb;
  try {
    const primary = new (familiesFor(false))(primaryDb);
    primary.set("old", { userId: "u1", currentJti: "a", rotatedAt: Date.now() - 31 * DAY });
    primary.set("new", { userId: "u1", currentJti: "b", rotatedAt: Date.now() });

    replicaDb = new Database(file, { readonly: true });
    const replica = new (familiesFor(true))(replicaDb);
    assert.doesNotThrow(() => replica.cleanup());
    assert.ok(replica.has("old"), "the replica reads; it does not delete");

    primary.cleanup();
    assert.equal(primary.has("old"), false);
    assert.equal(primary.has("new"), true);
  } finally {
    replicaDb?.close();
    primaryDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
