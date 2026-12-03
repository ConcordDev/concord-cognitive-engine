// CC-MEM-04 pins: the seed store writes the signed-off seed only into cc_patterns
// as "__CONCORD__" rows, never as a DTU, and never anywhere the public lens-mirror
// path (syncDTUToLensArtifacts) reads. Flag off by default. The fixture is a tiny
// seed run through the real scrub (scrubSeed), not the real seed file, which never
// goes in git.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { ccDb } from "./_db.js";
import { createPatternMemory, SEED_OWNER } from "../../lib/concord-code/memory.js";
import { writeSeed, readSeedRecords, loadSeedFromStore, checkSeedFile, sha256Hex, SEED_SCRUB_VERSION } from "../../lib/concord-code/seed-store.js";
import { scrubSeed, SCRUB_VERSION, entropyFindings } from "../../../scripts/concord-code/seed-scrub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ON = { CONCORD_CODE_MEMORY_SEED: "1" };
const RAW = [
  { ticket_id: "FIX-cart-001", lens: "cart", severity: "P2", status: "VERIFIED", held: false, root_cause_group: "qty", title: "Cart total ignores quantity", fix_note: "The cart total summed prices only; it now multiplies price by qty for each line.", diff_summary: "lib/cart.js +1 -1", pin_test_paths: ["tests/cart.test.js"], signature: "0a1b2c3d4e5f60718293a4b5", fixed_commit: "abc1234" },
  { ticket_id: "FIX-auth-002", lens: "auth", severity: "P1", status: "VERIFIED", held: false, root_cause_group: "session", title: "Logout leaves the refresh cookie", fix_note: "Logout cleared the access cookie but not the refresh cookie; both are cleared now.", diff_summary: "routes/auth.js +2", pin_test_paths: ["tests/auth.test.js"], signature: "ffeeddccbbaa998877665544", fixed_commit: "def5678" },
];
function seedText(mutateHeader) {
  const r = scrubSeed(RAW);
  assert.equal(r.header.scrubbed, true, "fixture must pass the real scrub gate");
  const h = { ...r.header, ...(mutateHeader || {}) };
  return [JSON.stringify(h), ...r.records.map((x) => JSON.stringify(x))].join("\n") + "\n";
}

// Record every SQL statement the store prepares, to pin which tables it writes.
function recording(db) {
  const sql = [];
  const orig = db.prepare.bind(db);
  db.prepare = (s) => { sql.push(s); return orig(s); };
  return sql;
}

describe("seed store (CC-MEM-04)", () => {
  let prev;
  beforeEach(() => { prev = globalThis._concordSTATE; globalThis._concordSTATE = { dtus: new Map(), lensArtifacts: new Map() }; });
  afterEach(() => { globalThis._concordSTATE = prev; });

  test("flag off (the default): nothing is written or read", async () => {
    const db = await ccDb();
    const text = seedText();
    assert.equal(writeSeed(db, { text, signoffSha256: sha256Hex(text), signedOffBy: "Dutch", env: {} }).reason, "memory_seed_off");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cc_patterns").get().n, 0);
    assert.equal(readSeedRecords(db, { env: {} }).reason, "memory_seed_off");
  });

  test("the signed-off file writes cc_patterns rows only, owned by __CONCORD__, and no DTU anywhere", async () => {
    const db = await ccDb();
    db.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, data TEXT)");
    const text = seedText();
    const sql = recording(db);
    const r = writeSeed(db, { text, signoffSha256: sha256Hex(text), signedOffBy: "Dutch", env: ON, recheck: entropyFindings });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([r.records, r.written, r.alreadyPresent], [2, 2, 0]);
    const writes = sql.filter((s) => /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(s));
    assert.ok(writes.length > 0);
    for (const s of writes) assert.match(s, /^\s*INSERT INTO cc_patterns\b/, `unexpected write: ${s}`);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM dtus").get().n, 0, "no DTU row");
    assert.equal(globalThis._concordSTATE.dtus.size, 0, "no in-memory DTU");
    assert.equal(globalThis._concordSTATE.lensArtifacts.size, 0, "nothing on the lens-mirror path");
    const rows = db.prepare("SELECT id, owner_id, body_json FROM cc_patterns ORDER BY id").all();
    assert.deepEqual(rows.map((x) => [x.id, x.owner_id]), [["seed:FIX-auth-002", SEED_OWNER], ["seed:FIX-cart-001", SEED_OWNER]]);
    const body = JSON.parse(rows[1].body_json);
    assert.equal(body.signoffSha256, sha256Hex(text));
    assert.equal(body.signedOffBy, "Dutch");
    assert.equal("fixed_commit" in body || "diff_summary" in body || "pin_test_paths" in body, false, "only what retrieval needs is stored");
    const again = writeSeed(db, { text, signoffSha256: sha256Hex(text), signedOffBy: "Dutch", env: ON });
    assert.deepEqual([again.ok, again.written, again.alreadyPresent], [true, 0, 2], "idempotent");
  });

  test("a file that is not the signed-off one, or whose header fails the scrub gate, is refused", async () => {
    const db = await ccDb();
    const text = seedText();
    const w = (t, sha = sha256Hex(t), by = "Dutch") => writeSeed(db, { text: t, signoffSha256: sha, signedOffBy: by, env: ON }).reason;
    assert.equal(w(text, "0".repeat(64)), "not_the_signed_off_file");
    assert.equal(w(text + " ", sha256Hex(text)), "not_the_signed_off_file", "one changed byte is another file");
    assert.equal(w(text, "not-a-hash"), "signoff_sha256_required");
    assert.equal(w(text, undefined, ""), "signed_off_by_required");
    assert.equal(w(seedText({ scrubbed: false })), "not_scrubbed");
    assert.equal(w(seedText({ pass2Survivors: 1 })), "scrub_survivors");
    assert.equal(w(seedText({ scrubVersion: "seed-scrub/0" })), "scrub_version_mismatch");
    assert.equal(w(seedText({ count: 3 })), "count_mismatch");
    assert.equal(w(seedText({ kind: "something-else" })), "bad_header");
    const leaky = text.replace("for each line", "key AbC123dEf456GhI789jKl012MnO");
    assert.equal(writeSeed(db, { text: leaky, signoffSha256: sha256Hex(leaky), signedOffBy: "Dutch", env: ON, recheck: entropyFindings }).reason, "recheck_found_secrets");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cc_patterns").get().n, 0, "every refusal wrote nothing");
    assert.equal(SEED_SCRUB_VERSION, SCRUB_VERSION, "the store checks the scrub's own version");
    assert.equal(checkSeedFile(text, { signoffSha256: sha256Hex(text) }).ok, true);
  });

  test("a different seed already stored is refused, not replaced", async () => {
    const db = await ccDb();
    const a = seedText();
    assert.equal(writeSeed(db, { text: a, signoffSha256: sha256Hex(a), signedOffBy: "Dutch", env: ON }).ok, true);
    const b = a.replace("both are cleared now", "both cookies are cleared now");
    const r = writeSeed(db, { text: b, signoffSha256: sha256Hex(b), signedOffBy: "Dutch", env: ON });
    assert.equal(r.reason, "different_seed_present");
    assert.match(JSON.parse(db.prepare("SELECT body_json FROM cc_patterns WHERE id='seed:FIX-auth-002'").get().body_json).text, /both are cleared now/);
  });

  test("stored seed loads into the pattern memory as read-only evidence; private rows are not seed", async () => {
    const db = await ccDb();
    const text = seedText();
    writeSeed(db, { text, signoffSha256: sha256Hex(text), signedOffBy: "Dutch", env: ON });
    db.prepare("INSERT INTO cc_patterns (id, owner_id, signature, body_json) VALUES ('pm:u1:1', 'u1', 'x', '{}')").run();
    db.prepare("INSERT INTO cc_patterns (id, owner_id, signature, body_json) VALUES ('seed:FAKE', ?, 'x', '{\"text\":\"no signoff\"}')").run(SEED_OWNER);
    const mem = createPatternMemory();
    const l = loadSeedFromStore(db, mem, { env: ON });
    assert.deepEqual([l.ok, l.loaded, l.skippedUnsigned], [true, 2, 1]);
    const hits = mem.retrieve({ userId: "anyone", signature: "0a1b2c3d4e5f60718293a4b5" });
    assert.equal(hits[0].id, "seed:FIX-cart-001");
    assert.equal(hits[0].origin, "seed");
    assert.equal(mem.applyFeedback({ userId: "anyone", patternId: "seed:FIX-cart-001", event: "reopen" }).reason, "seed_read_only");
    assert.equal(loadSeedFromStore(db, createPatternMemory(), { env: {} }).reason, "memory_seed_off");
    assert.equal(globalThis._concordSTATE.dtus.size, 0);
  });

  test("the store's code names no DTU, mirror or in-memory state path", () => {
    const code = fs.readFileSync(path.join(here, "..", "..", "lib", "concord-code", "seed-store.js"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/.*$/gm, "");
    for (const banned of [/dtu/i, /lensArtifact/i, /_concordSTATE/, /syncDTU/i, /visibility/i, /publish/i, /marketplace/i, /\bSTATE\b/]) {
      assert.equal(banned.test(code), false, `seed-store.js code must not reference ${banned}`);
    }
  });

  test("the operator CLI refuses with the flag off, and writes with it on (temp DB, fixture file)", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-seed-"));
    try {
      const dbPath = path.join(dir, "c.db");
      const d = new Database(dbPath);
      (await import(path.join(here, "..", "..", "migrations", "523_concord_code_ledger.js"))).up(d);
      d.close();
      const text = seedText();
      const file = path.join(dir, "scrubbed.jsonl");
      fs.writeFileSync(file, text);
      const cli = path.join(here, "..", "..", "scripts", "concord-code-seed-write.mjs");
      const args = [cli, "--file", file, "--db", dbPath, "--signoff-sha256", sha256Hex(text), "--signed-off-by", "Dutch"];
      const base = { ...process.env };
      delete base.CONCORD_CODE_MEMORY_SEED;
      const off = spawnSync(process.execPath, args, { env: base, encoding: "utf8" });
      assert.equal(off.status, 3, off.stderr);
      assert.match(off.stderr, /memory_seed_off/);
      const on = spawnSync(process.execPath, args, { env: { ...base, ...ON }, encoding: "utf8" });
      assert.equal(on.status, 0, on.stderr);
      assert.match(on.stdout, /2 new/);
      const db2 = new Database(dbPath, { readonly: true });
      assert.equal(db2.prepare("SELECT COUNT(*) n FROM cc_patterns WHERE owner_id = ?").get(SEED_OWNER).n, 2);
      db2.close();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
