// Multi-part assemblies need the old 180 s planner window. The default is
// 180000 ms; CONKAY_BUILD_PLANNER_TIMEOUT_MS overrides it at process start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLANNER_TIMEOUT_MS, plannerTimeoutMs } from "../lib/conkay/build/planner.js";

const PLANNER = join(dirname(fileURLToPath(import.meta.url)), "..", "lib", "conkay", "build", "planner.js");

test("default planner timeout is 180000 ms", () => {
  assert.equal(plannerTimeoutMs({}), 180000);
  assert.equal(PLANNER_TIMEOUT_MS, 180000);
});

test("CONKAY_BUILD_PLANNER_TIMEOUT_MS overrides the default", () => {
  assert.equal(plannerTimeoutMs({ CONKAY_BUILD_PLANNER_TIMEOUT_MS: "90000" }), 90000);
  assert.equal(plannerTimeoutMs({ CONKAY_BUILD_PLANNER_TIMEOUT_MS: "0" }), 180000);
  assert.equal(plannerTimeoutMs({ CONKAY_BUILD_PLANNER_TIMEOUT_MS: "nope" }), 180000);

  const r = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { PLANNER_TIMEOUT_MS } from ${JSON.stringify(PLANNER)}; console.log(PLANNER_TIMEOUT_MS);`], {
    env: { ...process.env, CONKAY_BUILD_PLANNER_TIMEOUT_MS: "120000" },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "120000");
});
