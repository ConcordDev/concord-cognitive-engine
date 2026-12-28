import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateClientsRegistry, publicStatus, parseStatusSnapshot } from "../lib/client-registry.js";
import { cpSync, mkdtempSync, readFileSync as readTmp, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decideAction, checkOnce, parseWatchdogArgs } from "../../ops/client-hosting/watchdog.mjs";
import registerClientStatus from "../domains/client-status.js";
import { validateClientsRegistry as validateVendored }
  from "../../ops/client-hosting/client-registry.mjs";

test("registry validation: example passes, dupes/bad ids fail", () => {
  const example = JSON.parse(readFileSync(
    new URL("../../ops/client-hosting/clients.example.json", import.meta.url), "utf8"));
  assert.equal(validateClientsRegistry(example).ok, true);
  assert.equal(validateClientsRegistry({ clients: [
    { id: "a-shop", container: "a-shop" }, { id: "a-shop", container: "b" }] }).ok, false);
  assert.equal(validateClientsRegistry({ clients: [{ id: "Bad Id!", container: "x" }] }).ok, false);
  assert.equal(validateClientsRegistry({}).ok, false);
});

test("public status aggregates without identities", () => {
  const clients = [{ id: "one", enabled: true }, { id: "two", enabled: true }];
  const s = publicStatus(clients, { one: "up", two: "down" });
  assert.equal(s.state, "degraded");
  assert.ok(!JSON.stringify(s).includes("one"));
  assert.equal(publicStatus([], {}).state, "no_services");
  assert.equal(publicStatus(clients, {}).state, "unknown", "unchecked is not an outage");
});

test("watchdog: restart, repeat-crash alert, dry-run touches nothing", async () => {
  assert.equal(decideAction({ running: true }).action, "none");
  assert.equal(decideAction({ running: false, restarts: [] }).action, "restart");
  const now = Date.now();
  assert.equal(decideAction({ running: false, now,
    restarts: [now - 1, now - 2, now - 3] }).action, "alert");
  const calls = [];
  const results = await checkOnce({ apply: false,
    clients: [{ id: "one", container: "one", enabled: true }],
    run: async (...a) => { calls.push(a); return { stdout: "false\n" }; },
    log: () => {} });
  assert.equal(results[0].action, "restart");
  assert.equal(results[0].dryRun, true);
  assert.equal(calls.length, 1); // inspect only, no restart in dry-run
});

test("client_status domain: public counts and state probe, no identities", () => {
  const actions = new Map();
  registerClientStatus((d, a, fn) => actions.set(`${d}.${a}`, fn));
  globalThis._concordSTATE = { clientHosting: {
    clients: [{ id: "one", enabled: true }, { id: "two", enabled: true }],
    healthById: { one: "up", two: "down" }, checkedAt: "2026-12-28T00:00:00Z",
  } };
  try {
    const pub = actions.get("client_status.public")();
    assert.equal(pub.state, "degraded");
    assert.equal(pub.servicesUp, 1);
    assert.ok(!JSON.stringify(pub).includes("one"));
    const probe = actions.get("client_status.state")();
    assert.deepEqual(probe, { ok: true, state: "degraded", checkedAt: "2026-12-28T00:00:00Z" });
  } finally { delete globalThis._concordSTATE; }
});


test("watchdog: inspect error is unknown (no restart), isolated per client, exec timed", async () => {
  const calls = [];
  const results = await checkOnce({ apply: true, log: () => {},
    clients: [{ id: "one", container: "one", enabled: true },
              { id: "two", container: "two", enabled: true }],
    run: async (cmd, args, opts) => { calls.push([cmd, args, opts]);
      if (args[0] === "inspect" && args.at(-1) === "one") throw new Error("daemon down");
      return { stdout: "false\n" }; } });
  assert.equal(results[0].health, "unknown");
  assert.equal(results[0].action, "error");
  assert.equal(results[1].action, "restart");
  assert.ok(calls.some(([, a]) => a[0] === "restart" && a[1] === "two"));
  assert.ok(!calls.some(([, a]) => a[0] === "restart" && a[1] === "one"));
  assert.ok(calls.every(([, , o]) => o && o.timeout > 0), "every exec carries a timeout");
});

test("watchdog: restart/webhook failure does not stop other clients or burn alert suppression", async () => {
  const now = Date.now();
  const history = new Map([["one", [now - 1, now - 2, now - 3]]]);
  const alerts = new Map();
  let fetches = 0;
  const base = { apply: true, now, history, alerts, log: () => {},
    webhook: "https://example.invalid/hook",
    clients: [{ id: "one", container: "one", enabled: true },
              { id: "two", container: "two", enabled: true }],
    run: async (cmd, args) => {
      if (args[0] === "restart") throw new Error("restart failed");
      return { stdout: "false\n" }; } };
  const r1 = await checkOnce({ ...base,
    fetchFn: async () => { fetches++; return { ok: false, status: 500 }; } });
  assert.equal(r1.length, 2, "second client still processed after webhook failure");
  assert.ok(r1[0].error, "webhook failure recorded on the client result");
  assert.ok(r1[1].error, "restart failure recorded, not thrown");
  const r2 = await checkOnce({ ...base,
    fetchFn: async () => { fetches++; return { ok: true, status: 200 }; } });
  assert.equal(fetches, 2, "failed alert is retried, not suppressed");
  const r3 = await checkOnce({ ...base, now: now + 1000,
    fetchFn: async () => { fetches++; return { ok: true, status: 200 }; } });
  // Client one's delivered alert is suppressed; the third fetch is
  // client two's third FAILED restart crossing the alert threshold.
  assert.equal(fetches, 3, "one suppressed, two alerts on third failed restart");
  assert.equal(r3[0].action, "alert");
  const r4 = await checkOnce({ ...base, now: now + 2000,
    fetchFn: async () => { fetches++; return { ok: true, status: 200 }; } });
  assert.equal(fetches, 3, "both delivered alerts suppress repeats");
  assert.equal(r4[1].action, "alert");
});

test("watchdog: healthPath/port probe decides up vs down for a running container", async () => {
  const probed = [];
  const mk = (status) => checkOnce({ apply: false, log: () => {},
    clients: [{ id: "one", container: "one", enabled: true, port: 18080, healthPath: "/healthz" }],
    run: async () => ({ stdout: "true\n" }),
    fetchFn: async (url) => { probed.push(url); return { ok: status === 200, status }; } });
  assert.equal((await mk(200))[0].health, "up");
  const down = await mk(503);
  assert.equal(down[0].health, "down");
  assert.equal(down[0].action, "restart", "running but unhealthy still restarts");
  assert.deepEqual(probed, ["http://127.0.0.1:18080/healthz", "http://127.0.0.1:18080/healthz"]);
});

test("status wire: watchdog writes snapshot, server domain reads it, stale goes unknown", async () => {
  const dir = mkdtempSync(join(tmpdir(), "client-status-"));
  const statusPath = join(dir, "state", "status.json");
  const now = Date.now();
  await checkOnce({ apply: false, now, statusPath, log: () => {},
    clients: [{ id: "one", container: "one", enabled: true },
              { id: "two", container: "two", enabled: true },
              { id: "off", container: "off", enabled: false }],
    run: async (cmd, args) => ({ stdout: args.at(-1) === "one" ? "true\n" : "false\n" }) });
  const snap = JSON.parse(readTmp(statusPath, "utf8"));
  assert.equal(snap.checkedAt, new Date(now).toISOString());
  assert.equal(snap.healthById.one, "up");
  assert.equal(snap.healthById.two, "down");

  const actions = new Map();
  registerClientStatus((d, a, fn) => actions.set(`${d}.${a}`, fn));
  process.env.CLIENT_HOSTING_STATUS_FILE = statusPath;
  delete globalThis._concordSTATE;
  try {
    const pub = actions.get("client_status.public")();
    assert.equal(pub.state, "degraded");
    assert.equal(pub.servicesTotal, 2);
    assert.ok(!JSON.stringify(pub).includes("one"), "identities stay on disk");
    // Stale snapshot: health must decay to unknown, not freeze as up/down.
    writeFileSync(statusPath, JSON.stringify({ ...snap,
      checkedAt: new Date(now - 60 * 60 * 1000).toISOString() }));
    const stale = actions.get("client_status.public")();
    assert.equal(stale.servicesUnknown, 2);
    assert.equal(stale.stale, true);
  } finally { delete process.env.CLIENT_HOSTING_STATUS_FILE; }
  assert.equal(parseStatusSnapshot({ nope: true }), null);
  assert.equal(parseStatusSnapshot(null), null);
});

test("watchdog main args: status file + apply/once parsed, alerts threaded", () => {
  assert.deepEqual(parseWatchdogArgs(["--registry", "c.json", "--apply", "--status-file", "s.json"]),
    { registryPath: "c.json", apply: true, once: false, statusPath: "s.json" });
  const src = readFileSync(new URL("../../ops/client-hosting/watchdog.mjs", import.meta.url), "utf8");
  assert.match(src, /checkOnce\(\{[^}]*alerts/, "main threads the alerts map across ticks");
  assert.match(src, /checkOnce\(\{[^}]*statusPath/, "main threads the status path");
});

test("registry strict: types, unknown keys, duplicate containers/ports rejected", () => {
  const ok = (clients) => validateClientsRegistry({ clients }).ok;
  assert.equal(ok([{ id: "a-shop", container: "a-shop" }]), true, "minimal valid");
  assert.equal(ok([{ id: "a-shop", container: "a-shop", port: null }]), true);
  // Duplicate container under different ids: watchdog would restart/probe
  // the same container for two clients.
  assert.equal(ok([{ id: "a-shop", container: "same" },
                   { id: "b-shop", container: "same" }]), false, "duplicate container");
  assert.equal(ok([{ id: "a-shop", container: "same", enabled: false },
                   { id: "b-shop", container: "same" }]), false,
    "duplicate container counts even when one is disabled");
  assert.equal(ok([{ id: "a-shop", container: "aa", port: 18080 },
                   { id: "b-shop", container: "bb", port: 18080 }]), false,
    "duplicate enabled port");
  assert.equal(ok([{ id: "a-shop", container: "aa", port: 18080, enabled: false },
                   { id: "b-shop", container: "bb", port: 18080 }]), true,
    "disabled client may share a port with an enabled one");
  // Wrong types must reject, never silently clamp/default/coerce.
  for (const bad of [
    { enabled: "false" }, { enabled: 0 }, { port: "18080" }, { port: 18080.5 },
    { port: 80 }, { port: true }, { memoryMb: "1024" }, { memoryMb: 1024.5 },
    { memoryMb: 64 }, { memoryMb: 999999 }, { memoryMb: NaN }, { memoryMb: true },
    { cpus: "1" }, { cpus: 0 }, { cpus: 100 }, { cpus: Infinity },
    { healthPath: "health" }, { healthPath: "/a b" }, { healthPath: 42 },
    { healthPath: `/${"x".repeat(200)}` }, { bogus: 1 },
    // JS \s includes U+FEFF (BOM); length is UTF-16 code units, so
    // "/" + 100 astral chars is 201 units, over the 200 cap. The
    // bootstrap Python validator must match both (pinned there).
    { healthPath: "/\uFEFF" },
    { healthPath: `/${"\u{1F600}".repeat(100)}` },
    { id: 42 }, { container: null },
  ]) {
    assert.equal(ok([{ id: "a-shop", container: "a-shop", ...bad }]), false,
      `reject ${JSON.stringify(bad)}`);
  }
  // Python-only whitespace (U+001C/U+0085) is JS \S, and astral
  // chars at the UTF-16 boundary (199/200 units) fit the cap.
  for (const healthPath of ["/\u001C", "/\u0085",
      `/${"\u{1F600}".repeat(99)}`, `/${"\u{1F600}".repeat(99)}a`]) {
    assert.equal(ok([{ id: "a-shop", container: "a-shop", healthPath }]), true,
      `accept ${JSON.stringify(healthPath)}`);
  }
  // Integral floats in the JSON text (18080.0, 1.808e4) parse to
  // plain integers here; the bootstrap Python validator must accept
  // them too (pinned there with raw JSON text).
  assert.equal(ok([{ id: "a-shop", container: "aa",
    port: JSON.parse("18080.0"), memoryMb: JSON.parse("1024.0") }]), true,
    "integral-float port/memoryMb are integers in JS");
  // Disabled clients are validated too — a typo must not arm itself later.
  assert.equal(ok([{ id: "a-shop", container: "a-shop", enabled: false, cpus: "x" }]), false);
  assert.equal(ok(["nope"]), false);
  assert.equal(ok([null]), false);
  assert.equal(ok([["a-shop"]]), false);
  assert.equal(validateClientsRegistry({ clients: [], bogus: 1 }).ok, false,
    "unknown top-level key");
  assert.equal(validateClientsRegistry({ clients: "x" }).ok, false);
  assert.equal(validateClientsRegistry([]).ok, false);
});

test("status snapshot: future checkedAt never freezes health as up", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  const snap = (checkedAt) => parseStatusSnapshot({
    checkedAt, clients: [{ id: "one", enabled: true }],
    healthById: { one: "up" } }, now);
  const future = snap(new Date(now + 60 * 60 * 1000).toISOString());
  assert.ok(future === null || (future.stale && future.healthById.one === "unknown"),
    "far-future stamp decays to unknown, not fresh-up for an hour");
  const skew = snap(new Date(now + 30 * 1000).toISOString());
  assert.equal(skew.stale, false, "small clock skew tolerated");
  assert.equal(skew.healthById.one, "up");
  assert.ok(Date.parse(skew.checkedAt) <= now, "skewed stamp clamped to now");
  assert.equal(parseStatusSnapshot({ checkedAt: now, clients: [], healthById: {} }, now),
    null, "checkedAt must be a string");
  assert.equal(parseStatusSnapshot({ checkedAt: new Date(now).toISOString(),
    clients: [{ id: "one" }, { id: "one" }], healthById: {} }, now), null,
    "duplicate snapshot ids rejected");
  assert.equal(parseStatusSnapshot({ checkedAt: new Date(now).toISOString(),
    clients: [], healthById: [] }, now), null, "healthById must be an object");
});

test("watchdog: bounded concurrency, order preserved, completion stamp", async () => {
  const mkClients = (n) => Array.from({ length: n }, (_, i) =>
    ({ id: `c-${i}`, container: `c-${i}`, enabled: true }));
  let inFlight = 0; let maxInFlight = 0;
  const slowInspect = async () => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 25));
    inFlight--;
    return { stdout: "true\n" };
  };
  const results = await checkOnce({ apply: false, log: () => {},
    clients: mkClients(12), concurrency: 4, run: slowInspect });
  assert.ok(maxInFlight <= 4, `concurrency bounded (saw ${maxInFlight})`);
  assert.ok(maxInFlight >= 2, `checks actually overlap (saw ${maxInFlight})`);
  assert.deepEqual(results.map((r) => r.id), mkClients(12).map((c) => c.id),
    "result order matches registry order");
  inFlight = 0; maxInFlight = 0;
  await checkOnce({ apply: false, log: () => {},
    clients: mkClients(20), run: slowInspect });
  assert.ok(maxInFlight <= 8, `default concurrency bounded (saw ${maxInFlight})`);
  assert.ok(maxInFlight >= 2, "default is not sequential");

  // checkedAt is when the tick COMPLETED, not when it started: a slow
  // tick must not publish a snapshot that is already ageing.
  const dir = mkdtempSync(join(tmpdir(), "client-status-stamp-"));
  const statusPath = join(dir, "status.json");
  const start = Date.parse("2026-12-28T12:00:00Z");
  let fakeNow = start;
  await checkOnce({ apply: false, now: start, clock: () => fakeNow,
    statusPath, log: () => {},
    clients: [{ id: "one", container: "one", enabled: true }],
    run: async () => { fakeNow = start + 45_000; return { stdout: "true\n" }; } });
  const snap = JSON.parse(readTmp(statusPath, "utf8"));
  assert.equal(snap.checkedAt, new Date(start + 45_000).toISOString(),
    "snapshot stamped at completion");
});

test("watchdog: restart failures enter crash history and trigger the alert", async () => {
  const now = Date.now();
  const history = new Map(); const alerts = new Map();
  let fetches = 0; let restartAttempts = 0;
  const tick = () => checkOnce({ apply: true, now, history, alerts, log: () => {},
    webhook: "https://example.invalid/hook",
    clients: [{ id: "one", container: "one", enabled: true }],
    fetchFn: async () => { fetches++; return { ok: true, status: 200 }; },
    run: async (cmd, args) => {
      if (args[0] === "restart") { restartAttempts++; throw new Error("docker restart refused"); }
      return { stdout: "false\n" };
    } });
  const r1 = await tick();
  assert.match(r1[0].error, /restart_failed/);
  assert.equal((history.get("one") || []).length, 1,
    "failed restart recorded in crash history");
  await tick();
  assert.equal(fetches, 0, "no alert before the repeat threshold");
  const r3 = await tick();
  assert.equal((history.get("one") || []).length, 3);
  assert.equal(fetches, 1, "third failed restart alerts in the same tick");
  assert.match(r3[0].error, /restart_failed/);
  const r4 = await tick();
  assert.equal(r4[0].action, "alert", "threshold reached: alert path, no more restarts");
  assert.equal(restartAttempts, 3, "restart not retried past the threshold");
  assert.equal(fetches, 1, "delivered alert suppresses repeats");
});

test("watchdog deployed layout: bare copy of ops/client-hosting runs --once standalone", () => {
  // The units ExecStart /opt/client-hosting/watchdog.mjs: whatever the
  // operator copies from ops/client-hosting/ must run with NO repo
  // around it (no ../../server import to resolve).
  const bare = mkdtempSync(join(tmpdir(), "watchdog-bare-"));
  cpSync(new URL("../../ops/client-hosting", import.meta.url).pathname,
    bare, { recursive: true });
  writeFileSync(join(bare, "clients.json"), JSON.stringify({ clients: [
    { id: "example-shop", container: "example-shop", enabled: false }] }));
  const r = spawnSync(process.execPath,
    [join(bare, "watchdog.mjs"), "--registry", join(bare, "clients.json"),
     "--once", "--status-file", join(bare, "state", "status.json")],
    { encoding: "utf8", timeout: 30000, cwd: bare });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const snap = JSON.parse(readTmp(join(bare, "state", "status.json"), "utf8"));
  assert.deepEqual(snap.clients, [{ id: "example-shop", enabled: false }]);
});

test("vendored watchdog validator is in exact parity with the server validator", () => {
  const corpus = [
    { clients: [{ id: "a-shop", container: "a-shop" }] },
    { clients: [{ id: "a-shop", container: "aa", port: 18080, enabled: false,
        memoryMb: 512, cpus: 0.5, healthPath: "/healthz" }] },
    { clients: [] }, { clients: [], bogus: 1 }, { clients: "x" }, null, [],
    { clients: [{ id: "a-shop\n", container: "aa" }] },
    { clients: [{ id: "a-shop", container: "aa\n" }] },
    { clients: [{ id: "a-shop", container: "aa", healthPath: "/health\n" }] },
    { clients: [{ id: "a-shop", container: "aa", healthPath: "/\uFEFF" }] },
    { clients: [{ id: "a-shop", container: "aa", healthPath: "/\u001C" }] },
    { clients: [{ id: "a-shop", container: "aa",
        healthPath: `/${"\u{1F600}".repeat(100)}` }] },
    { clients: [{ id: "a-shop", container: "same" },
                { id: "b-shop", container: "same" }] },
    { clients: [{ id: "a-shop", container: "aa", enabled: "false" }] },
    { clients: [{ id: "a-shop", container: "aa", port: "18080" }] },
    { clients: [{ id: "a-shop", container: "aa", cpus: true }] },
    { clients: [{ id: "a-shop", container: "aa", memoryMb: 1024.5 }] },
    { clients: [{ id: "a-shop", container: "aa", bogus: 1 }] },
    { clients: ["nope"] },
  ];
  for (const input of corpus) {
    assert.deepEqual(validateVendored(input), validateClientsRegistry(input),
      `parity for ${JSON.stringify(input)}`);
  }
});
