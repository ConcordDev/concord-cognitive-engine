// The launcher a person runs on their second computer, started as a real process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/conkay-engine-host.mjs", import.meta.url));
const TOKEN = "a-test-token-of-more-than-24-characters";
const env = (extra) => ({ ...process.env, CONKAY_ENGINE_RPC_TOKEN: "", CONKAY_ENGINE_HOST_PORT: "0", ...extra });

test("it will not start without a long token", () => {
  for (const t of ["", "short"]) {
    const r = spawnSync(process.execPath, [SCRIPT], { env: env({ CONKAY_ENGINE_RPC_TOKEN: t }), encoding: "utf8", timeout: 30_000 });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /at least 24/);
  }
});

test("it listens on this machine only by default, answers the token, refuses others and stops cleanly", async (t) => {
  const child = spawn(process.execPath, [SCRIPT], { env: env({ CONKAY_ENGINE_RPC_TOKEN: TOKEN }), stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  const line = await new Promise((ok, no) => { child.stdout.once("data", (d) => ok(String(d))); child.once("exit", () => no(new Error("the host stopped"))); });
  const at = line.match(/on 127\.0\.0\.1:(\d+)/);
  assert.ok(at, line);
  const get = (token) => fetch(`http://127.0.0.1:${at[1]}/engines`, { headers: { authorization: `Bearer ${token}`, connection: "close" } });
  assert.equal((await get("wrong")).status, 401);
  const ok = await get(TOKEN);
  assert.equal(ok.status, 200);
  assert.ok(Array.isArray((await ok.json()).engines));
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  assert.equal(await gone, 0);
});
