// The real server warns at startup when saved bring-your-own keys no longer
// open (here: a row encrypted under a different JWT_SECRET). Boots server.js,
// writes such a row into its live database, and waits for the warning.
// Every secret and key here is a test dummy.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { armOrphanGuard } from "./lib/e2e-orphan-guard.js";
import { encryptKey } from "../lib/byo-crypto.js";

const SERVER = join(dirname(fileURLToPath(import.meta.url)), "..", "server.js");
const PORT = 19700 + Math.floor(Math.random() * 200);
const KEY = "sk-test-boot-warning-0000000000";
const SERVER_SECRET = "test-jwt-secret-SERVER-SERVER-SERVER-SERVER-SERVER";
const OTHER_SECRET = "test-jwt-secret-OTHER-OTHER-OTHER-OTHER-OTHER-OTHER";
let proc = null;
let dataDir = null;

after(() => {
  try { proc?.kill("SIGKILL"); } catch { /* gone */ }
  try { if (dataDir) rmSync(dataDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

describe("server startup BYO key check", () => {
  it("logs byo_keys_undecryptable with counts only", async () => {
    dataDir = mkdtempSync(join(tmpdir(), "concord-byo-bootcheck-"));
    proc = spawn(process.execPath, [SERVER], {
      env: {
        ...process.env,
        PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: "e2e-test", AUTH_MODE: "hybrid",
        CONCORD_NO_LISTEN: "false", CONCORD_LOAD_SHED_ENABLED: "0", CONCORD_SEED_FRESH: "1",
        JWT_SECRET: SERVER_SECRET, CONCORD_BYO_KEY_CHECK_DELAY_MS: "25000",
        OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", DB_PATH: "", STATE_PATH: "",
        CONCORD_BYOK_KEYS: "", CONCORD_BYOK_ACTIVE_KEY_ID: "", CONCORD_BYOK_LEGACY_JWT_SECRET: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    armOrphanGuard(proc, dataDir);
    let out = "";
    proc.stdout.on("data", (d) => { out += d; });
    proc.stderr.on("data", (d) => { out += d; });

    let ready = false;
    for (let i = 0; i < 180 && !ready; i++) {
      try { ready = (await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok; } catch { /* not up */ }
      if (!ready) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.equal(ready, true, "server did not become ready");

    // A key wrapped under a secret the server doesn't have.
    process.env.JWT_SECRET = OTHER_SECRET;
    for (const k of ["CONCORD_BYOK_KEYS", "CONCORD_BYOK_ACTIVE_KEY_ID", "CONCORD_BYOK_LEGACY_JWT_SECRET"]) delete process.env[k];
    const cipher = await encryptKey("stranded_user", KEY);
    const db = new Database(join(dataDir, "concord.db"));
    db.prepare("INSERT INTO user_brain_overrides (user_id, brain_slot, provider, model_id, encrypted_key, active) VALUES ('stranded_user', 'conscious', 'openai', 'gpt-4o', ?, 1)").run(cipher);
    db.close();

    let line = null;
    for (let i = 0; i < 90 && !line; i++) {
      // structuredLog lines read: [time] [LEVEL] event {json}
      line = out.split("\n").find((l) => /\] byo_keys_undecryptable \{/.test(l)) || null;
      if (!line) await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(line, "the server must warn about the key that no longer opens");
    const entry = JSON.parse(line.slice(line.indexOf("{")));
    assert.match(line, /\[WARN\] byo_keys_undecryptable /);
    assert.equal(entry.undecryptable, 1);
    for (const s of [KEY, cipher, "stranded_user", SERVER_SECRET, OTHER_SECRET]) {
      assert.ok(!out.includes(s), "nothing secret or identifying may reach the log");
    }
  }, { timeout: 290000 });
});
