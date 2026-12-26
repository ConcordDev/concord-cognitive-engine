// What ConKay remembers of its engine runs: bounded, survives a restart, and
// the same solve asked for twice at once runs once. Real child processes.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineEngine, _clearEngines } from "../../../lib/conkay/engines/manifest.js";
import { runEngine, engineCacheStats, _clearEngineCache } from "../../../lib/conkay/engines/run-engine.js";
import { createSolveCache, solveCacheConfig, kernelSettingsKey } from "../../../lib/conkay/engines/solve-cache.js";

const dir = mkdtempSync(join(tmpdir(), "solve-cache-test-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const pass = (y, extra = {}) => ({ status: "PASS", outputs: { y, list: [1, 2] }, runtimeMs: 5, ...extra });
const cfg = (over = {}) => () => ({ maxEntries: 100, maxBytes: 1e6, ttlMs: 1000, diskDir: null, diskMaxFiles: 100, diskMaxBytes: 1e6, ...over });

const kernel = join(dir, "kernel.cjs"), counter = join(dir, "runs.txt");
writeFileSync(kernel, `
let raw = ""; process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => {
  const fs = require("node:fs"), { op, request } = JSON.parse(raw);
  if (op === "double") fs.appendFileSync(${JSON.stringify(counter)}, "x");
  setTimeout(() => {
    if (request.fail) { process.stderr.write("boom"); process.exit(3); }
    process.stdout.write(JSON.stringify(op === "health" ? { ok: true } : { y: request.x * 2, list: [1] }));
  }, 80);
});`);
const runs = () => readFileSync(counter, "utf8").length;
function engine() {
  writeFileSync(counter, "");
  _clearEngines(); _clearEngineCache();
  defineEngine({ id: "memo-engine", version: "1.0.0", licence: "MIT", linkMode: "process", envVar: "MEMO_ENGINE_BIN", defaultPath: process.execPath,
    healthOp: "health", ops: ["health", "double"], kernel, installHint: "test fixture", footprint: { threads: 1 },
    opSchemas: { double: { request: { x: "number" }, result: { y: "number" } } } });
}

test("the least recently used result goes first, by count and by size", async () => {
  const c = createSolveCache({ config: cfg({ maxEntries: 2 }) });
  await c.set("a", pass(1)); await c.set("b", pass(2));
  assert.equal((await c.get("a")).outputs.y, 1); // a is now the fresher of the two
  await c.set("c", pass(3));
  assert.equal(await c.get("b"), null, "b was used least recently");
  assert.equal((await c.get("a")).outputs.y, 1);
  assert.equal(c.stats().evicted, 1);

  const small = createSolveCache({ config: cfg({ maxBytes: 300 }) });
  for (let i = 0; i < 20; i++) await small.set(`k${i}`, pass(i));
  assert.ok(small.stats().bytes <= 300 && small.stats().entries >= 1, JSON.stringify(small.stats()));
  await small.set("huge", pass(1, { note: "x".repeat(1000) }));
  assert.equal(await small.get("huge"), null, "one result bigger than the whole budget isn't kept");
});

test("a result is good for its time and no longer; only PASS is kept", async () => {
  let t = 1_000_000;
  const c = createSolveCache({ config: cfg(), now: () => t });
  await c.set("a", pass(1));
  t += 1000; assert.ok(await c.get("a"));
  t += 1; assert.equal(await c.get("a"), null);
  await c.set("f", { status: "FAIL" }); await c.set("n", { status: "NOT_COMPUTED" });
  assert.equal(await c.get("f"), null); assert.equal(await c.get("n"), null);
});

test("one caller changing its copy never changes the next caller's", async () => {
  const c = createSolveCache({ config: cfg() });
  await c.set("a", pass(1));
  (await c.get("a")).outputs.list.push(99);
  assert.deepEqual((await c.get("a")).outputs.list, [1, 2]);
});

test("a second process finds the first one's results on disk, within their time", async () => {
  const diskDir = join(dir, "disk-a");
  let t = Date.now();
  const make = () => createSolveCache({ config: cfg({ diskDir, ttlMs: 60_000 }), now: () => t });
  await make().set("a", pass(7));
  const after = make();
  assert.equal((await after.get("a")).outputs.y, 7);
  assert.equal(after.stats().diskHits, 1);
  await after.get("a");
  assert.equal(after.stats().memoryHits, 1, "read from disk once, then from memory");
  t += 60_001;
  assert.equal(await make().get("a"), null);
});

test("a damaged file, a file for another solve or changed engine settings is a miss, never an answer", async () => {
  const diskDir = join(dir, "disk-b");
  const make = () => createSolveCache({ config: cfg({ diskDir, ttlMs: 60_000 }) });
  await make().set("a", pass(7));
  const file = join(diskDir, readdirSync(diskDir)[0]), good = readFileSync(file, "utf8");
  writeFileSync(file, good.slice(0, 20)); assert.equal(await make().get("a"), null);
  writeFileSync(file, good.replace('"key":"a"', '"key":"b"')); assert.equal(await make().get("a"), null);
  writeFileSync(file, good); assert.ok(await make().get("a"));
  process.env.CONKAY_TEST_REFERENCE = "73.1";
  try { assert.equal(await make().get("a"), null, "a new recorded reference is a new solve"); } finally { delete process.env.CONKAY_TEST_REFERENCE; }
  assert.equal(kernelSettingsKey({ CONKAY_ENGINE_RPC_TOKEN: "s" }), kernelSettingsKey({}), "the token is not part of the key");
});

test("the folder stays within its limits, and leaves files it didn't write alone", async () => {
  const diskDir = join(dir, "disk-c");
  const c = createSolveCache({ config: cfg({ diskDir, ttlMs: 60_000, diskMaxFiles: 3 }) });
  for (let i = 0; i < 8; i++) await c.set(`k${i}`, pass(i));
  writeFileSync(join(diskDir, "notes.txt"), "mine");
  await c.sweep();
  const left = readdirSync(diskDir);
  assert.equal(left.filter((f) => f.endsWith(".json")).length, 3);
  assert.ok(left.includes("notes.txt"));
});

test("a folder that can't be written costs nothing but the memory of it", async () => {
  const blocked = join(dir, "a-file"); writeFileSync(blocked, "");
  const c = createSolveCache({ config: cfg({ diskDir: join(blocked, "sub"), ttlMs: 60_000 }) });
  await c.set("a", pass(1));
  assert.equal((await c.get("a")).outputs.y, 1);
});

test("settings: a day, 2000 results and DATA_DIR by default; tests never write to disk unasked", () => {
  const d = solveCacheConfig({ DATA_DIR: "/srv/d" });
  assert.deepEqual([d.maxEntries, d.ttlMs, d.diskDir], [2000, 86_400_000, "/srv/d/cache/conkay-solves"]);
  assert.equal(solveCacheConfig({ CONKAY_SOLVE_CACHE_DISK: "0" }).diskDir, null);
  assert.equal(solveCacheConfig({ NODE_ENV: "test" }).diskDir, null);
});

test("six people asking for the same solve at once is one engine run", async () => {
  engine();
  const all = await Promise.all(Array.from({ length: 6 }, () => runEngine("memo-engine", "double", { x: 21 })));
  assert.equal(runs(), 1);
  assert.ok(all.every((r) => r.status === "PASS" && r.outputs.y === 42));
  assert.equal(all.filter((r) => r.joined).length, 5);
  all[1].outputs.list.push(5);
  assert.deepEqual(all[2].outputs.list, [1], "each has their own copy");
  assert.equal((await runEngine("memo-engine", "double", { x: 21 })).cached, true);
  assert.equal(runs(), 1);
  assert.equal(engineCacheStats().running, 0);
});

test("different solves, fresh runs and different time limits are not joined; a failure isn't remembered", async () => {
  engine();
  await Promise.all([runEngine("memo-engine", "double", { x: 1 }), runEngine("memo-engine", "double", { x: 2 })]);
  assert.equal(runs(), 2);
  await Promise.all([1, 2].map(() => runEngine("memo-engine", "double", { x: 1 }, { fresh: true })));
  assert.equal(runs(), 4);
  await Promise.all([9000, 8000].map((timeoutMs) => runEngine("memo-engine", "double", { x: 3 }, { timeoutMs })));
  assert.equal(runs(), 6);
  const failed = await Promise.all([1, 2].map(() => runEngine("memo-engine", "double", { x: 1, fail: true })));
  assert.ok(failed.every((r) => r.status === "FAIL"));
  assert.equal(runs(), 7, "joined while running");
  await runEngine("memo-engine", "double", { x: 1, fail: true });
  assert.equal(runs(), 8, "then tried again");
});

test("runEngine keeps answers over a restart", async () => {
  engine();
  process.env.CONKAY_SOLVE_CACHE_DIR = join(dir, "disk-run");
  try {
    await runEngine("memo-engine", "double", { x: 5 });
    _clearEngineCache(); // what a restart does to memory
    const r = await runEngine("memo-engine", "double", { x: 5 });
    assert.equal(r.cached, true); assert.equal(r.outputs.y, 10); assert.equal(runs(), 1);
  } finally { delete process.env.CONKAY_SOLVE_CACHE_DIR; }
});
