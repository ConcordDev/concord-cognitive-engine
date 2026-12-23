// Concord Local lens workspace binding pins — bind validation
// (grant ∩ lens ∩ policy, exec gates), scoped executor (spoof
// stripping, cross-lens isolation, stale never reroutes), package
// writer (traversal/never-list/duplicates, propose-only partial
// reporting), routes, and the code/writing/conkay domain actions.
// Mock grants/executors via _setBindingDepsForTests; no deps needed.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  _resetBindingsForTests,
  _setBindingDepsForTests,
  bindWorkspace,
  bindingFor,
  bindingStatus,
  declareLensWorkspaceNeed,
  executorForBinding,
  hydrateBindings,
  LENS_WORKSPACE_NEEDS,
  listBindings,
  sanitizeBindingRecord,
  serializeBindings,
  unbindWorkspace,
} from "../lib/concord-local/bindings.js";
import {
  _resetPackageProvidersForTests,
  packageFromProvider,
  proposePackage,
  registerPackageProvider,
  validatePackage,
} from "../lib/concord-local/package.js";
import { validateLocalExecCommand } from "../lib/concord-local/lens-actions.js";
import { mountConcordLocal } from "../routes/concord-local.js";
import registerCodeActions from "../domains/code.js";
import registerCreativeWritingActions from "../domains/creativewriting.js";
import registerConkayDesignActions from "../domains/conkay-design.js";

// ── Mock world ───────────────────────────────────────────────────────
let world;
function resetWorld() {
  _resetBindingsForTests();
  _resetPackageProvidersForTests();
  delete globalThis._concordSTATE;
  world = {
    policy: { maxGrantMode: "read+write", execAllowed: true, pairingAllowed: true, workspaceRoots: { mode: "any", roots: [] } },
    tier1: {
      alice: [
        { id: "ws_browser", name: "alice-repo", mode: "read+write" },
        { id: "ws_copy", name: "alice-copy", mode: "read+propose", source: "imported-copy" },
        { id: "ws_readonly", name: "alice-docs", mode: "read" },
      ],
      bob: [{ id: "ws_bob", name: "bob-repo", mode: "read+write" }],
    },
    tier2: {
      alice: [
        { id: "ws_dev", name: "alice-dev", mode: "read+write", exec: true, deviceId: "dev_alice", deviceName: "Alice Mac", online: true, paused: false, blocked: null },
        { id: "ws_dev_noexec", name: "alice-notes", mode: "read+propose", exec: false, deviceId: "dev_alice", deviceName: "Alice Mac", online: true, paused: false, blocked: null },
      ],
      bob: [
        { id: "ws_bob_dev", name: "bob-dev", mode: "read+write", exec: true, deviceId: "dev_bob", deviceName: "Bob Mac", online: true, paused: false, blocked: null },
      ],
    },
    calls: [],
    failOnPath: null,
  };
  const mockExecutor = (tag) => ({
    execute: async (tool, input, context) => {
      world.calls.push({ tag, tool, input, context });
      if (tool === "file_write" && world.failOnPath === input.path) {
        return { ok: false, tool, code: "mode_read_only", error: "refused by mock device" };
      }
      if (tool === "file_read" && input.op === "list") {
        return { ok: true, tool, op: "list", entries: [
          { name: "ch1.md", path: "ch1.md" }, { name: "notes.txt", path: "notes.txt" },
          { name: "src", path: "src" },
        ] };
      }
      if (tool === "file_write") return { ok: true, tool, op: "propose", proposalId: `prop_${input.path}` };
      return { ok: true, tool, op: input.op || "exec", content: "hello", exitCode: 0 };
    },
  });
  _setBindingDepsForTests({
    tier1Grants: (u) => world.tier1[u] || [],
    tier2Grants: (u) => world.tier2[u] || [],
    tier1Executor: () => mockExecutor("tier1"),
    tier2Executor: () => mockExecutor("tier2"),
    policy: () => world.policy,
  });
}
beforeEach(resetWorld);
afterEach(() => { _resetBindingsForTests(); delete globalThis._concordSTATE; });

const bindCodeTier2 = (over = {}) => bindWorkspace({
  userId: "alice", lensId: "code", tier: 2, workspaceId: "ws_dev",
  deviceId: "dev_alice", mode: "read+write", exec: true, ...over,
});

describe("needs registry", () => {
  it("built-ins: code exec, conkay/writing no exec, all read+write cap", () => {
    assert.equal(LENS_WORKSPACE_NEEDS.code.execAllowed, true);
    assert.equal(LENS_WORKSPACE_NEEDS.code.maxMode, "read+write");
    assert.equal(LENS_WORKSPACE_NEEDS.conkay_design.execAllowed, false);
    assert.equal(LENS_WORKSPACE_NEEDS.conkay.execAllowed, false);
    assert.equal(LENS_WORKSPACE_NEEDS["creative-writing"].execAllowed, false);
    assert.ok(!LENS_WORKSPACE_NEEDS["creative-writing"].tools.includes("code_execute"));
  });
  it("generic declare works; built-ins cannot be widened by redeclaration", () => {
    const n = declareLensWorkspaceNeed("data", { label: "Data", maxMode: "read", tools: ["file_read"] });
    assert.equal(n.maxMode, "read");
    assert.throws(() => declareLensWorkspaceNeed("code", { maxMode: "read+write", execAllowed: true, tools: ["code_execute"] }));
    assert.throws(() => declareLensWorkspaceNeed("x", { maxMode: "root" }));
  });
});

describe("bindWorkspace validation", () => {
  it("binds code to tier2 exec grant; status carries live tier label", () => {
    const r = bindCodeTier2();
    assert.equal(r.ok, true);
    assert.equal(r.binding.tierLabel, "Tier 2 — paired device");
    assert.equal(r.binding.grantPresent, true);
    assert.equal(r.binding.effectiveExec, true);
    assert.equal(bindingStatus({ userId: "alice", lensId: "code" }).binding.workspaceId, "ws_dev");
  });
  it("anon and unknown lens refused", () => {
    assert.equal(bindWorkspace({ userId: "anon", lensId: "code", tier: 1, workspaceId: "ws_browser" }).code, "auth_required");
    assert.equal(bindWorkspace({ userId: "alice", lensId: "nope", tier: 1, workspaceId: "ws_browser" }).code, "unknown_lens");
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 3, workspaceId: "ws_browser" }).code, "invalid_tier");
  });
  it("binding spoof: another user's grant/device is not found", () => {
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 1, workspaceId: "ws_bob" }).code, "grant_not_found");
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 2, workspaceId: "ws_bob_dev", deviceId: "dev_bob" }).status, 404);
    // Own grant id but someone else's device id: still not found.
    assert.equal(bindCodeTier2({ deviceId: "dev_bob" }).code, "grant_not_found");
    // Tier mismatch: browser grant claimed as tier 2.
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 2, workspaceId: "ws_browser" }).code, "grant_not_found");
    // Imported copy claimed as live tier 1.
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 1, workspaceId: "ws_copy" }).code, "grant_not_found");
    const copy = bindWorkspace({ userId: "alice", lensId: "code", tier: 0.5, workspaceId: "ws_copy" });
    assert.equal(copy.ok, true);
    assert.match(copy.binding.tierLabel, /imported copies \(not live\)/);
  });
  it("mode escalation above grant / lens / policy refused distinctly", () => {
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 1, workspaceId: "ws_readonly", mode: "read+write" }).code, "mode_exceeds_grant");
    declareLensWorkspaceNeed("data", { maxMode: "read", tools: ["file_read"] });
    assert.equal(bindWorkspace({ userId: "alice", lensId: "data", tier: 1, workspaceId: "ws_browser", mode: "read+propose" }).code, "mode_exceeds_lens");
    world.policy.maxGrantMode = "read+propose";
    assert.equal(bindCodeTier2().code, "mode_exceeds_policy");
    // Default mode is the capped minimum, not the requested fantasy.
    const capped = bindWorkspace({ userId: "alice", lensId: "code", tier: 2, workspaceId: "ws_dev", deviceId: "dev_alice" });
    assert.equal(capped.binding.mode, "read+propose");
    assert.equal(capped.binding.exec, false);
  });
  it("exec gates: tier1, writing/conkay lens, no-exec grant, policy", () => {
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 1, workspaceId: "ws_browser", exec: true }).code, "exec_requires_tier2");
    assert.equal(bindWorkspace({ userId: "alice", lensId: "creative-writing", tier: 2, workspaceId: "ws_dev", deviceId: "dev_alice", exec: true }).code, "exec_not_allowed_for_lens");
    assert.equal(bindWorkspace({ userId: "alice", lensId: "conkay_design", tier: 2, workspaceId: "ws_dev", deviceId: "dev_alice", exec: true }).code, "exec_not_allowed_for_lens");
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 2, workspaceId: "ws_dev_noexec", deviceId: "dev_alice", exec: true }).code, "exec_not_granted");
    world.policy.execAllowed = false;
    assert.equal(bindCodeTier2().code, "exec_disabled_by_policy");
  });
  it("unbind + list isolation per user", () => {
    bindCodeTier2();
    bindWorkspace({ userId: "bob", lensId: "code", tier: 2, workspaceId: "ws_bob_dev", deviceId: "dev_bob", exec: true });
    const alice = listBindings({ userId: "alice" });
    assert.equal(alice.bindings.length, 1);
    assert.ok(alice.availableGrants.every((g) => !g.workspaceId.includes("bob")));
    assert.ok(alice.needs.some((n) => n.lensId === "code"));
    assert.equal(unbindWorkspace({ userId: "alice", lensId: "code" }).removed, true);
    assert.equal(bindingFor("alice", "code"), null);
    assert.ok(bindingFor("bob", "code")); // bob untouched
  });
  it("persistence: serialize/hydrate round-trip, snapshot cannot widen", () => {
    bindCodeTier2();
    const snap = serializeBindings();
    _resetBindingsForTests();
    _setBindingDepsForTests({
      tier1Grants: (u) => world.tier1[u] || [], tier2Grants: (u) => world.tier2[u] || [],
      tier1Executor: () => null, tier2Executor: () => null, policy: () => world.policy,
    });
    assert.equal(hydrateBindings(snap), 1);
    assert.equal(bindingFor("alice", "code").workspaceId, "ws_dev");
    // Forged snapshot: exec on writing lens + junk rows dropped/narrowed.
    const forged = sanitizeBindingRecord({
      userId: "alice", lensId: "creative-writing", tier: 2, workspaceId: "ws_dev",
      deviceId: "dev_alice", mode: "read+write", exec: true,
    });
    assert.equal(forged.exec, false);
    assert.equal(sanitizeBindingRecord({ userId: "anon", lensId: "code", tier: 2, workspaceId: "x", mode: "read" }), null);
    assert.equal(sanitizeBindingRecord({ userId: "alice", lensId: "code", tier: 9, workspaceId: "x", mode: "read" }), null);
  });
  it("STATE mirror: bind persists into concordLocalBindings", () => {
    globalThis._concordSTATE = {};
    bindCodeTier2();
    assert.equal(globalThis._concordSTATE.concordLocalBindings.length, 1);
    assert.equal(globalThis._concordSTATE.concordLocalBindings[0].lensId, "code");
  });
});

describe("executorForBinding", () => {
  it("forces workspaceId, strips approval + spoofed routing fields", async () => {
    bindCodeTier2();
    const ex = executorForBinding("alice", "code");
    const r = await ex.execute("file_write", {
      op: "write", path: "a.js", content: "x",
      workspaceId: "ws_bob_dev", deviceId: "dev_bob", lensId: "creative-writing",
      userId: "bob", approval: true, approvedBy: "alice", approval_token: "tok", actor: "alice",
    }, { userId: "bob", lensId: "creative-writing" });
    assert.equal(r.ok, true);
    assert.equal(r.proposed, true);
    assert.equal(r.applied, false); // propose-only even in read+write
    const call = world.calls.at(-1);
    assert.equal(call.input.workspaceId, "ws_dev");
    assert.equal(call.input.op, "propose");
    for (const k of ["deviceId", "lensId", "userId", "approval", "approvedBy", "approval_token", "actor"]) {
      assert.equal(call.input[k], undefined, k);
    }
    assert.equal(call.context.lensId, "code");
    assert.equal(call.context.userId, undefined);
  });
  it("cross-lens leak: code binding never serves writing and vice versa", async () => {
    bindCodeTier2();
    assert.equal(executorForBinding("alice", "creative-writing"), undefined);
    bindWorkspace({ userId: "alice", lensId: "creative-writing", tier: 1, workspaceId: "ws_browser" });
    const writing = executorForBinding("alice", "creative-writing");
    const execTry = await writing.execute("code_execute", { command: ["npm", "test"] });
    assert.equal(execTry.ok, false);
    assert.equal(execTry.code, "tool_not_allowed_for_lens");
    const read = await writing.execute("file_read", { op: "read", path: "ch1.md", lensId: "code", workspaceId: "ws_dev" });
    assert.equal(read.ok, true);
    assert.equal(world.calls.at(-1).tag, "tier1"); // writing stayed on its own grant
    assert.equal(world.calls.at(-1).input.workspaceId, "ws_browser");
  });
  it("write in read mode refused; grant downgrade narrows live", async () => {
    bindWorkspace({ userId: "alice", lensId: "code", tier: 1, workspaceId: "ws_readonly", mode: "read" });
    const ex = executorForBinding("alice", "code");
    const r = await ex.execute("file_write", { op: "propose", path: "a", content: "x" });
    assert.equal(r.code, "mode_read_only");
    // Downgrade a read+write grant under an existing binding.
    bindWorkspace({ userId: "alice", lensId: "creative-writing", tier: 1, workspaceId: "ws_browser", mode: "read+write" });
    const w = executorForBinding("alice", "creative-writing");
    world.tier1.alice.find((g) => g.id === "ws_browser").mode = "read";
    assert.equal((await w.execute("file_write", { path: "ch.md", content: "x" })).code, "mode_read_only");
    assert.equal(bindingFor("alice", "creative-writing").effectiveMode, "read");
  });
  it("exec refused in tier1 binding and when policy/grant exec removed live", async () => {
    bindWorkspace({ userId: "alice", lensId: "code", tier: 1, workspaceId: "ws_browser" });
    assert.equal((await executorForBinding("alice", "code").execute("code_execute", { command: ["npm", "test"] })).code, "exec_not_allowed");
    bindCodeTier2();
    const ex = executorForBinding("alice", "code");
    assert.equal((await ex.execute("code_execute", { command: ["npm", "test"] })).ok, true);
    world.tier2.alice[0].exec = false;
    assert.equal((await ex.execute("code_execute", { command: ["npm", "test"] })).code, "exec_not_allowed");
    world.tier2.alice[0].exec = true;
    world.policy.execAllowed = false;
    assert.equal((await ex.execute("code_execute", { command: ["npm", "test"] })).code, "exec_not_allowed");
  });
  it("stale binding labelled and refuses, never reroutes", async () => {
    bindCodeTier2();
    const ex = executorForBinding("alice", "code");
    world.tier2.alice = world.tier2.alice.filter((g) => g.id !== "ws_dev");
    const status = bindingFor("alice", "code");
    assert.equal(status.stale, true);
    assert.equal(status.grantPresent, false);
    assert.match(status.staleReason, /will not reroute/);
    const r = await ex.execute("file_read", { op: "list", path: "" });
    assert.equal(r.code, "stale_binding");
    assert.equal(world.calls.length, 0); // no fallback call to another grant
  });
  it("unbound/rebound wrapper refuses instead of serving the new target", async () => {
    bindCodeTier2();
    const ex = executorForBinding("alice", "code");
    bindWorkspace({ userId: "alice", lensId: "code", tier: 1, workspaceId: "ws_browser" });
    assert.equal((await ex.execute("file_read", { op: "list" })).code, "binding_changed");
    unbindWorkspace({ userId: "alice", lensId: "code" });
    assert.equal(executorForBinding("alice", "code"), undefined);
  });
});

describe("package writer", () => {
  it("validates manifest with per-file + manifest hashes", () => {
    const v = validatePackage({ name: "pkg", files: [{ path: "a/b.md", content: "hi" }, { path: "c.json", content: "{}" }] });
    assert.equal(v.ok, true);
    assert.match(v.manifest.manifestHash, /^[0-9a-f]{64}$/);
    assert.match(v.manifest.files[0].sha256, /^[0-9a-f]{64}$/);
    // Realization shape {path:text} accepted.
    assert.equal(validatePackage({ name: "pkg", files: { "README.md": "x" } }).ok, true);
  });
  it("path traversal / absolute / never-list / duplicates / case-fold refused", () => {
    const bad = (path) => validatePackage({ name: "p", files: [{ path, content: "x" }] });
    assert.equal(bad("../evil.txt").errors[0].code, "path_traversal");
    assert.equal(bad("a/../../evil.txt").ok, false);
    assert.equal(bad("/etc/passwd").errors[0].code, "path_not_relative");
    assert.equal(bad("C:\\evil.txt").ok, false);
    assert.equal(bad(".env").errors[0].code, "never_listed");
    assert.equal(bad("config/.env.local").ok, false);
    assert.equal(bad(".ssh/id_rsa").ok, false);
    assert.equal(bad("certs/server.pem").ok, false);
    assert.equal(bad("a/.git/config").ok, false);
    assert.equal(bad(".env ").ok, false);
    assert.equal(bad("foo.pem.").ok, false);
    const dup = validatePackage({ name: "p", files: [{ path: "a.md", content: "1" }, { path: "a.md", content: "2" }] });
    assert.equal(dup.errors[0].code, "duplicate_path");
    const fold = validatePackage({ name: "p", files: [{ path: "Readme.md", content: "1" }, { path: "README.md", content: "2" }] });
    assert.equal(fold.errors[0].code, "duplicate_path_case_fold");
    assert.equal(validatePackage({ name: "p", files: [{ path: "a.bin", content: "a\0b" }] }).errors[0].code, "non_text_content");
    assert.equal(validatePackage({ name: "p", files: [{ path: "big.txt", content: "x".repeat(1024 * 1024 + 1) }] }).errors[0].code, "file_too_large");
  });
  it("proposePackage sequential, stops on failure, never claims applied", async () => {
    bindWorkspace({ userId: "alice", lensId: "conkay_design", tier: 1, workspaceId: "ws_browser" });
    const ex = executorForBinding("alice", "conkay_design");
    world.failOnPath = "b.md";
    const r = await proposePackage(ex, { name: "pkg", files: [
      { path: "a.md", content: "1" }, { path: "b.md", content: "2" }, { path: "c.md", content: "3" },
    ] });
    assert.equal(r.ok, false);
    assert.equal(r.status, "partial");
    assert.equal(r.applied, false);
    assert.deepEqual(r.results.map((x) => x.status), ["proposed", "failed", "not_attempted"]);
    world.failOnPath = null;
    const ok = await proposePackage(ex, { name: "pkg", files: [{ path: "a.md", content: "1" }] });
    assert.equal(ok.status, "proposed");
    assert.equal(ok.applied, false);
    assert.match(ok.note, /Nothing has been applied/);
    const invalid = await proposePackage(ex, { name: "pkg", files: [{ path: "../x", content: "1" }] });
    assert.equal(invalid.status, "invalid");
  });
  it("provider seam registers and validates", async () => {
    registerPackageProvider("conkay_design", async ({ designId }) => ({
      name: `pkg-${designId}`, files: { "README.md": "# hi" },
    }));
    const r = await packageFromProvider("conkay_design", { designId: "d1" });
    assert.equal(r.ok, true);
    assert.equal(r.manifest.name, "pkg-d1");
    assert.equal((await packageFromProvider("code", {})).code, "no_package_provider");
  });
});

describe("routes", () => {
  function mockApp() {
    const routes = new Map();
    const app = {};
    for (const m of ["get", "post", "delete", "put"]) {
      app[m] = (path, ...handlers) => routes.set(`${m} ${path}`, handlers.at(-1));
    }
    mountConcordLocal(app, { requireAuth: () => (_req, _res, next) => next() });
    return routes;
  }
  const call = async (routes, key, { user, params = {}, body = {} } = {}) => {
    let status = 200; let payload = null;
    const res = { status(s) { status = s; return this; }, json(p) { payload = p; return this; } };
    await routes.get(key)({ user, params, body, headers: {}, query: {} }, res);
    return { status, payload };
  };
  it("bindings CRUD + package route, auth user only", async () => {
    const routes = mockApp();
    const alice = { id: "alice" };
    let r = await call(routes, "get /api/local/bindings", { user: alice });
    assert.equal(r.payload.ok, true);
    assert.ok(r.payload.needs.length >= 4);
    assert.ok(r.payload.availableGrants.some((g) => g.workspaceId === "ws_dev"));
    r = await call(routes, "post /api/local/bindings", { user: alice, body: {
      lensId: "code", tier: 2, workspaceId: "ws_dev", deviceId: "dev_alice", mode: "read+write", exec: true, userId: "bob",
    } });
    assert.equal(r.payload.binding.userId, "alice"); // body userId ignored
    r = await call(routes, "post /api/local/bindings/:lensId/package", {
      user: alice, params: { lensId: "code" },
      body: { name: "pkg", files: [{ path: "a.md", content: "x" }] },
    });
    assert.equal(r.status, 200);
    assert.equal(r.payload.applied, false);
    assert.equal(r.payload.status, "proposed");
    r = await call(routes, "post /api/local/bindings/:lensId/package", {
      user: alice, params: { lensId: "creative-writing" },
      body: { name: "pkg", files: [{ path: "a.md", content: "x" }] },
    });
    assert.equal(r.status, 409);
    assert.equal(r.payload.code, "binding_not_found");
    r = await call(routes, "delete /api/local/bindings/:lensId", { user: alice, params: { lensId: "code" } });
    assert.equal(r.payload.removed, true);
    r = await call(routes, "get /api/local/bindings", { user: null });
    assert.equal(r.payload.code, "auth_required");
  });
});

describe("domain actions", () => {
  function capture(registerFn) {
    const actions = new Map();
    registerFn((domain, name, fn) => actions.set(`${domain}.${name}`, fn));
    return actions;
  }
  const ctxAlice = { actor: { userId: "alice" } };
  const ctxAnon = { actor: { userId: "anon" } };

  it("code local-* actions + exec allowlist shapes", async () => {
    bindCodeTier2();
    const actions = capture(registerCodeActions);
    for (const n of ["local-status", "local-tree", "local-read", "local-search", "local-propose", "local-exec"]) {
      assert.ok(actions.has(`code.${n}`), n);
    }
    const status = await actions.get("code.local-status")(ctxAlice, {}, {});
    assert.equal(status.result.bound, true);
    assert.equal(status.result.exec.allowed, true);
    assert.equal((await actions.get("code.local-tree")(ctxAlice, {}, {})).ok, true);
    assert.equal((await actions.get("code.local-read")(ctxAnon, {}, { path: "a.js" })).code, "auth_required");
    const exec = await actions.get("code.local-exec")(ctxAlice, {}, { command: ["git", "status", "--short"] });
    assert.equal(exec.ok, true);
    assert.match(exec.result.tierLabel, /Tier 2/);
    for (const badCmd of [
      "git status", ["git", "push"], ["git", "diff", "--output=/tmp/x"],
      ["git", "log", "--", "../secret"], ["npm", "install"], ["node", "x.js"],
      ["git", "-c", "core.pager=evil", "status"], ["npm", "test", "--prefix", "/etc"],
    ]) {
      const r = await actions.get("code.local-exec")(ctxAlice, {}, { command: badCmd });
      assert.equal(r.ok, false, JSON.stringify(badCmd));
      assert.equal(r.code, "exec_not_allowlisted", JSON.stringify(badCmd));
    }
    assert.equal(validateLocalExecCommand(["git", "log", "--oneline", "-n", "5"]).ok, true);
    assert.equal(validateLocalExecCommand(["npm", "test"]).ok, true);
  });

  it("writing local-* chapter .md only, list filters", async () => {
    bindWorkspace({ userId: "alice", lensId: "creative-writing", tier: 1, workspaceId: "ws_browser" });
    const actions = capture(registerCreativeWritingActions);
    const list = await actions.get("creative-writing.local-list")(ctxAlice, {}, {});
    assert.equal(list.ok, true);
    assert.deepEqual(list.result.entries.map((e) => e.path), ["ch1.md"]);
    assert.equal(list.result.totalEntries, 3);
    assert.equal((await actions.get("creative-writing.local-read")(ctxAlice, {}, { path: "ch1.md" })).ok, true);
    assert.equal((await actions.get("creative-writing.local-read")(ctxAlice, {}, { path: "notes.txt" })).code, "chapter_md_only");
    assert.equal((await actions.get("creative-writing.local-propose")(ctxAlice, {}, { path: "ch2.md", content: "# Two" })).ok, true);
    assert.equal((await actions.get("creative-writing.local-propose")(ctxAnon, {}, { path: "ch2.md", content: "x" })).code, "auth_required");
    // No exec action exists on writing at all.
    assert.equal(actions.has("creative-writing.local-exec"), false);
  });

  it("conkay export-local guards: anon, not-found design, no binding", async () => {
    const actions = capture(registerConkayDesignActions);
    assert.ok(actions.has("conkay_design.export-local"));
    const db = { prepare: () => ({ get: (id) => (id === "d1" ? { id: "d1", owner_id: "alice", name: "Bracket" } : null) }) };
    assert.equal((await actions.get("conkay_design.export-local")({ ...ctxAnon, db }, {}, { designId: "d1" })).code, "auth_required");
    assert.equal((await actions.get("conkay_design.export-local")({ ...ctxAlice, db }, {}, { designId: "nope" })).error, "design not found");
    // Someone else's design reads as not found.
    assert.equal((await actions.get("conkay_design.export-local")({ actor: { userId: "bob" }, db }, {}, { designId: "d1" })).error, "design not found");
    assert.equal((await actions.get("conkay_design.export-local")({ ...ctxAlice, db }, {}, { designId: "d1" })).code, "binding_not_found");
  });
});
