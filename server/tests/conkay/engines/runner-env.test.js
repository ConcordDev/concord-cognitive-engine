// The runner starts each engine with a short list of variables. Tools such as OpenMPI
// need a home and a temp directory to start at all, so those two are on it; nothing
// else from the server's own environment is.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runProcessKernel } from "../../../lib/conkay/engines/run-engine.js";

const dir = mkdtempSync(join(tmpdir(), "runner-env-"));
const kernel = join(dir, "kernel.cjs");
writeFileSync(kernel, `
const { HOME = null, TMPDIR = null, RUNNER_ENV_SECRET = null } = process.env;
process.stdin.resume().on("end", () => process.stdout.write(JSON.stringify({ HOME, TMPDIR, RUNNER_ENV_SECRET })));
`);
test.after(() => rmSync(dir, { recursive: true, force: true }));

const entry = { id: "env-fixture", version: "1", envVar: "ENV_FIXTURE_BIN", defaultPath: process.execPath, ops: ["env"], kernel, installHint: "" };

async function seenWith(vars) {
  const keep = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const put = (from) => { for (const [k, v] of Object.entries(from)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  put(vars);
  try {
    const r = await runProcessKernel(entry, "env", {});
    assert.equal(r.status, "PASS", r.reason);
    return r.outputs;
  } finally { put(keep); }
}

test("an engine is given HOME and TMPDIR, and none of the server's other variables", async () => {
  assert.deepEqual(await seenWith({ HOME: dir, TMPDIR: dir, RUNNER_ENV_SECRET: "keep-out" }), { HOME: dir, TMPDIR: dir, RUNNER_ENV_SECRET: null });
});

test("one the server doesn't have is left unset, not blank", async () => {
  assert.deepEqual(await seenWith({ HOME: dir, TMPDIR: undefined }), { HOME: dir, TMPDIR: null, RUNNER_ENV_SECRET: null });
});
