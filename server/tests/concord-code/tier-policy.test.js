// CC-PL-07 pins: TIER_POLICY menus, path deny list, and the executor gate.
// Negative pins from the plan: CHEAP calling run_shell / git_* / fetch gets
// disabled_tool; reading .env gets scope_denied even with the tool in the menu.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { memDb } from "../cockpit/_helpers.js";
import { runTool } from "../../lib/cockpit/executor.js";
import { TIER_POLICY, NEVER_TOOLS, MAX_MENU, tierGate, deniedPath, pathArgs } from "../../lib/concord-code/tier-policy.js";

const step = { id: "stp_1", seq: 0 };
const ticketRun = { id: "run_cc", userId: "u1", chatSessionId: null, surface: "code_ticket", budget: { stepWallMs: 5000 } };
const readSpec = () => ({ id: "x", risk: "read", idempotent: true, timeoutMs: 5000, fallbacks: [] });

async function run(call, { tier = "CHEAP", gate, surface = "code_ticket" } = {}) {
  let called = 0;
  const deps = { exec: async () => { called += 1; return { ok: true, result: { ok: 1 } }; }, getSpec: readSpec };
  if (gate !== null) deps.tierGate = gate || tierGate(tier);
  const r = await runTool({ db: memDb(), run: { ...ticketRun, surface }, step, call, deps });
  return { r, called };
}

describe("TIER_POLICY menus", () => {
  test("menus grow by tier, stay small, and hold no never-tool", () => {
    const { CHEAP, MID, STRONG } = TIER_POLICY;
    for (const t of CHEAP.tools) assert.ok(MID.tools.includes(t));
    for (const t of MID.tools) assert.ok(STRONG.tools.includes(t));
    for (const p of [CHEAP, MID, STRONG]) {
      assert.ok(p.tools.length <= MAX_MENU);
      for (const t of p.tools) assert.equal(NEVER_TOOLS.some((re) => re.test(t)), false, t);
    }
    assert.throws(() => { TIER_POLICY.CHEAP.tools.push("run_shell"); });
    assert.equal(CHEAP.tools.includes("run_typecheck"), false);
    assert.equal(MID.tools.includes("request_device_suite"), false);
  });
});

describe("executor gate (negative pins)", () => {
  for (const tool of ["run_shell", "shell", "git_push", "git_commit", "git", "fetch", "web_search", "browse_url", "run_lens_action", "lens:code.build"]) {
    test(`CHEAP calling ${tool} gets disabled_tool and exec never runs`, async () => {
      const { r, called } = await run({ tool, args: { url: "http://169.254.169.254/" } });
      assert.equal(r.ok, false);
      assert.equal(r.errorClass, "disabled_tool");
      assert.equal(called, 0);
    });
  }

  test("a tool from a higher tier is disabled at a lower one", async () => {
    assert.equal((await run({ tool: "run_typecheck", args: {} })).r.errorClass, "disabled_tool");
    assert.equal((await run({ tool: "request_device_suite", args: {} }, { tier: "MID" })).r.errorClass, "disabled_tool");
    assert.equal((await run({ tool: "request_device_suite", args: {} }, { tier: "STRONG" })).r.ok, true);
  });

  for (const p of [".env", ".env.local", "server/.env.production", "config/.ENV", "certs/server.pem", "deploy/id_rsa", "a/secrets/db.txt", ".git/config", ".npmrc", ".aws/credentials", "gcp-credentials.json", ".github/secrets/token", "../outside.js", "/etc/passwd", "~/.ssh/config", "C:/Windows/x"]) {
    test(`read_file on ${p} gets scope_denied even though read_file is in the menu`, async () => {
      const { r, called } = await run({ tool: "read_file", args: { path: p } });
      assert.equal(r.errorClass, "scope_denied");
      assert.equal(called, 0);
    });
  }

  test("paths inside arrays and patch headers are checked too", async () => {
    assert.equal((await run({ tool: "search_repo", args: { query: "x", paths: ["src/a.js", ".env"] } })).r.errorClass, "scope_denied");
    const patch = "--- a/src/a.js\n+++ b/src/a.js\n@@\n-x\n+y\n--- a/.env\n+++ b/.env\n@@\n+KEY=1\n";
    assert.equal((await run({ tool: "propose_patch", args: { patch } })).r.errorClass, "scope_denied");
  });

  test("an allowed tool on an ordinary path runs", async () => {
    const { r, called } = await run({ tool: "read_file", args: { path: "src/cart/total.js" } });
    assert.equal(r.ok, true);
    assert.equal(called, 1);
    assert.equal((await run({ tool: "read_file", args: { path: "src/environment.js" } })).r.ok, true, ".env rule does not catch environment.js");
    assert.equal((await run({ tool: "read_file", args: { path: "docs/keys.md" } })).r.ok, true);
  });

  test("a code_ticket run with no gate fails closed; an unknown tier fails closed", async () => {
    assert.equal((await run({ tool: "read_file", args: { path: "src/a.js" } }, { gate: null })).r.errorClass, "disabled_tool");
    assert.equal((await run({ tool: "read_file", args: { path: "src/a.js" } }, { tier: "ULTRA" })).r.errorClass, "disabled_tool");
  });

  test("other surfaces are unchanged when no gate is passed", async () => {
    const { r, called } = await run({ tool: "web_search", args: { query: "q" } }, { gate: null, surface: "chat" });
    assert.equal(r.ok, true);
    assert.equal(called, 1);
  });
});

describe("helpers", () => {
  test("pathArgs and deniedPath", () => {
    assert.deepEqual(pathArgs({ path: "a", files: ["b", 3], other: "c" }), ["a", "b"]);
    assert.deepEqual(pathArgs({ diff: "--- /dev/null\n+++ b/new.js\n" }), ["new.js"]);
    assert.equal(deniedPath("src/ok.js"), null);
    assert.equal(deniedPath(""), null);
    assert.equal(deniedPath("src/../../x"), "outside_repo");
    assert.equal(deniedPath("keys/signing.key"), "key_material");
  });
});
