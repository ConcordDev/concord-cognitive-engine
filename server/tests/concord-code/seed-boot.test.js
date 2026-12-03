// CC-MEM-04 boot pins: the seed loads at boot only with CONCORD_CODE_MEMORY_SEED
// on, only for a seed listed in SIGNED_OFF_SEEDS (sha256 + signed-off name), and
// never as a DTU. The fixture is a tiny seed run through the real scrub; the real
// seed file never goes in git. A fixture registry stands in for the real entry.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ccDb } from "./_db.js";
import { SEED_OWNER } from "../../lib/concord-code/memory.js";
import { sha256Hex } from "../../lib/concord-code/seed-store.js";
import { bootSeedMemory, knownSeed, SIGNED_OFF_SEEDS } from "../../lib/concord-code/seed-boot.js";
import { scrubSeed } from "../../../scripts/concord-code/seed-scrub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const RAW = [
  { ticket_id: "FIX-cart-001", lens: "cart", status: "VERIFIED", root_cause_group: "qty", title: "Cart total ignores quantity", fix_note: "The cart total summed prices only; it now multiplies price by qty for each line.", signature: "0a1b2c3d4e5f60718293a4b5" },
  { ticket_id: "FIX-auth-002", lens: "auth", status: "VERIFIED", root_cause_group: "session", title: "Logout leaves the refresh cookie", fix_note: "Logout cleared the access cookie but not the refresh cookie; both are cleared now.", signature: "ffeeddccbbaa998877665544" },
];
const scrubbed = scrubSeed(RAW);
const TEXT = [JSON.stringify(scrubbed.header), ...scrubbed.records.map((x) => JSON.stringify(x))].join("\n") + "\n";
const SHA = sha256Hex(TEXT);
const REG = [{ sha256: SHA, signedOffBy: "Reviewer", records: 2, scrubVersion: "seed-scrub/1" }];
const env = (over = {}) => ({ CONCORD_CODE_MEMORY_SEED: "1", CONCORD_CODE_MEMORY_SEED_SHA256: SHA, CONCORD_CODE_MEMORY_SEED_SIGNED_OFF_BY: "Reviewer", CONCORD_CODE_MEMORY_SEED_FILE: "/seed/scrubbed.jsonl", ...over });

function reader(text = TEXT) {
  const calls = [];
  const fn = (p) => { calls.push(p); if (text === null) throw new Error("ENOENT"); return text; };
  fn.calls = calls;
  return fn;
}
function recording(db) {
  const sql = [];
  const orig = db.prepare.bind(db);
  db.prepare = (s) => { sql.push(s); return orig(s); };
  return sql;
}
const seedRows = (db) => db.prepare("SELECT COUNT(*) n FROM cc_patterns WHERE owner_id = ?").get(SEED_OWNER).n;

describe("seed memory at boot (CC-MEM-04)", () => {
  let prev;
  beforeEach(() => { prev = globalThis._concordSTATE; globalThis._concordSTATE = { dtus: new Map(), lensArtifacts: new Map() }; });
  afterEach(() => { globalThis._concordSTATE = prev; });

  test("flag off (the default): nothing is read, written or loaded", async () => {
    const db = await ccDb();
    const sql = recording(db);
    const read = reader();
    assert.equal(bootSeedMemory({ db, env: {}, readFile: read, registry: REG }).reason, "memory_seed_off");
    assert.equal(bootSeedMemory({ db, env: env({ CONCORD_CODE_MEMORY_SEED: "0" }), readFile: read, registry: REG }).reason, "memory_seed_off");
    assert.deepEqual([read.calls.length, sql.length], [0, 0]);
  });

  test("an unknown file is refused before it is read: wrong hash, wrong signer, or nothing configured", async () => {
    const db = await ccDb();
    const read = reader();
    assert.equal(bootSeedMemory({ db, env: env({ CONCORD_CODE_MEMORY_SEED_SHA256: "0".repeat(64) }), readFile: read, registry: REG }).reason, "unknown_seed");
    assert.equal(bootSeedMemory({ db, env: env({ CONCORD_CODE_MEMORY_SEED_SIGNED_OFF_BY: "Someone else" }), readFile: read, registry: REG }).reason, "unknown_seed");
    assert.equal(bootSeedMemory({ db, env: env(), readFile: read }).reason, "unknown_seed", "the fixture is not in the real registry");
    assert.equal(bootSeedMemory({ db, env: env({ CONCORD_CODE_MEMORY_SEED_SHA256: "" }), readFile: read, registry: REG }).reason, "seed_signoff_not_configured");
    assert.equal(read.calls.length, 0);
    assert.equal(seedRows(db), 0);
  });

  test("the known seed loads from its file, writes only cc_patterns rows, and creates no DTU", async () => {
    const db = await ccDb();
    db.exec("CREATE TABLE dtus (id TEXT PRIMARY KEY, data TEXT)");
    const sql = recording(db);
    const r = bootSeedMemory({ db, env: env(), readFile: reader(), registry: REG });
    assert.equal(r.ok, true, JSON.stringify({ ...r, memory: undefined }));
    assert.deepEqual([r.loaded, r.written], [2, 2]);
    for (const s of sql.filter((x) => /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(x))) assert.match(s, /^\s*INSERT INTO cc_patterns\b/, s);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM dtus").get().n, 0);
    assert.equal(globalThis._concordSTATE.dtus.size, 0);
    assert.equal(globalThis._concordSTATE.lensArtifacts.size, 0);
    const hit = r.memory.retrieve({ userId: "anyone", signature: "0a1b2c3d4e5f60718293a4b5" })[0];
    assert.deepEqual([hit.id, hit.origin], ["seed:FIX-cart-001", "seed"]);
    assert.equal(r.memory.applyFeedback({ userId: "anyone", patternId: hit.id, event: "reopen" }).reason, "seed_read_only");

    const again = bootSeedMemory({ db, env: env({ CONCORD_CODE_MEMORY_SEED_FILE: "" }), readFile: reader(null), registry: REG });
    assert.deepEqual([again.ok, again.loaded, again.written], [true, 2, 0], "the next boot loads from the store without the file");
  });

  test("a file whose bytes differ from the signed-off hash, a missing file, or an empty store is refused", async () => {
    const db = await ccDb();
    assert.equal(bootSeedMemory({ db, env: env(), readFile: reader(TEXT + " "), registry: REG }).reason, "not_the_signed_off_file");
    assert.equal(bootSeedMemory({ db, env: env(), readFile: reader(null), registry: REG }).reason, "seed_file_unreadable");
    assert.equal(bootSeedMemory({ db, env: env({ CONCORD_CODE_MEMORY_SEED_FILE: "" }), readFile: reader(), registry: REG }).reason, "seed_not_in_store");
    assert.equal(seedRows(db), 0);
  });

  test("a seed row signed off under any other hash blocks the load", async () => {
    const db = await ccDb();
    db.prepare("INSERT INTO cc_patterns (id, owner_id, signature, body_json) VALUES ('seed:X', ?, '', ?)").run(SEED_OWNER, JSON.stringify({ text: "t", signoffSha256: "1".repeat(64) }));
    assert.equal(bootSeedMemory({ db, env: env(), readFile: reader(), registry: REG }).reason, "unknown_seed_in_store");
    assert.equal(seedRows(db), 1);
  });

  test("the real registry holds exactly the seed Dutch signed off", () => {
    assert.equal(SIGNED_OFF_SEEDS.length, 1);
    assert.deepEqual([SIGNED_OFF_SEEDS[0].sha256, SIGNED_OFF_SEEDS[0].signedOffBy, SIGNED_OFF_SEEDS[0].records], ["af066cda46fabb46328a963fe16160ae7fb9e6a9922e203b5557da0ca708c1d8", "Dutch", 2321]);
    assert.ok(knownSeed("AF066CDA46FABB46328A963FE16160AE7FB9E6A9922E203B5557DA0CA708C1D8", "Dutch"));
    assert.equal(knownSeed(SIGNED_OFF_SEEDS[0].sha256, "dutch"), null, "the signer name must match exactly");
    assert.ok(Object.isFrozen(SIGNED_OFF_SEEDS) && Object.isFrozen(SIGNED_OFF_SEEDS[0]));
  });

  test("seed-boot.js names no DTU, mirror or shared-state path; server.js loads it at boot, guarded", () => {
    const code = fs.readFileSync(path.join(here, "..", "..", "lib", "concord-code", "seed-boot.js"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/.*$/gm, "");
    for (const banned of [/dtu/i, /lensArtifact/i, /_concordSTATE/, /syncDTU/i, /visibility/i, /publish/i, /marketplace/i, /\bSTATE\b/]) {
      assert.equal(banned.test(code), false, `seed-boot.js must not reference ${banned}`);
    }
    const src = fs.readFileSync(path.join(here, "..", "..", "server.js"), "utf8");
    const at = src.indexOf('(await import("./lib/concord-code/seed-boot.js")).bootSeedMemory({ db })');
    assert.ok(at > 0, "server.js calls bootSeedMemory at boot");
    assert.match(src.slice(at - 200, at), /try \{\s*const _ccSeed = $/, "inside a try so a failure cannot stop boot");
  });
});
