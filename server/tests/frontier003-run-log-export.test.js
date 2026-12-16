// server/tests/frontier003-run-log-export.test.js
//
// FIX-frontier-003: Frontier's export said "Nothing to export" over
// runs the user had just completed — the engine shell kept no caller
// store, so the shared export had nothing to carry. The cure: a
// per-user frontier run log (server/domains/frontier.js) the panels
// record into, which the export's state leg surfaces as the lens's
// records. These pins hold the cure's shape: runs record caller-
// scoped, the export carries exactly the caller's runs, the cap
// evicts oldest first, and the wiring (domain registered, frontier
// out of the no-store set, panels recording) stands.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import registerFrontierActions, { FRONTIER_RUN_LOG_CAP, FRONTIER_RUN_PAYLOAD_CAP } from "../domains/frontier.js";
import { exportCallerLensState, isNoStoreDomain } from "../lib/lens-export.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");

function harness() {
  const actions = new Map();
  const register = (domain, name, fn) => actions.set(`${domain}.${name}`, fn);
  registerFrontierActions(register);
  globalThis._concordSTATE = {};
  return {
    run: (name, ctx, params) => actions.get(`frontier.${name}`)(ctx, null, params),
    state: globalThis._concordSTATE,
  };
}

const ctxFor = (userId) => ({ actor: { userId } });

test("recordRun stores a caller-scoped run; listRuns returns newest first", () => {
  const h = harness();
  const r1 = h.run("recordRun", ctxFor("u1"), { engineDomain: "mesh", macro: "consensusAppend", input: { v: 1 }, result: { ok: true, seq: 7 } });
  assert.equal(r1.ok, true);
  const r2 = h.run("recordRun", ctxFor("u1"), { engineDomain: "quantum", macro: "qecRunTrial", input: {}, result: { threshold: 0.01 } });
  assert.equal(r2.ok, true);
  const listed = h.run("listRuns", ctxFor("u1"));
  assert.equal(listed.total, 2);
  assert.equal(listed.runs[0].id, r2.id);
  assert.equal(listed.runs[0].title, "quantum.qecRunTrial");
  assert.equal(listed.runs[1].result.seq, 7);
});

test("the export's state leg carries exactly the caller's runs", () => {
  const h = harness();
  h.run("recordRun", ctxFor("u1"), { engineDomain: "mesh", macro: "consensusAppend", input: {}, result: { ok: true } });
  h.run("recordRun", ctxFor("u2"), { engineDomain: "crypto", macro: "paillierAggregate", input: {}, result: { ok: true } });
  const rows = exportCallerLensState(h.state, "frontier", ctxFor("u1"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "mesh.consensusAppend");
  assert.equal(rows[0].data.engineDomain, "mesh");
  const other = exportCallerLensState(h.state, "frontier", ctxFor("u2"));
  assert.equal(other.length, 1);
  assert.equal(other[0].title, "crypto.paillierAggregate");
  const nobody = exportCallerLensState(h.state, "frontier", ctxFor("u3"));
  assert.equal(nobody.length, 0);
});

test("the run log caps per user, oldest evicted first", () => {
  const h = harness();
  for (let i = 0; i < FRONTIER_RUN_LOG_CAP + 5; i += 1) {
    h.run("recordRun", ctxFor("u1"), { engineDomain: "sim", macro: "spikingNetworkSimulate", input: { i }, result: { i } });
  }
  const listed = h.run("listRuns", ctxFor("u1"));
  assert.equal(listed.total, FRONTIER_RUN_LOG_CAP);
  assert.equal(listed.runs[listed.runs.length - 1].input.i, 5);
  assert.equal(listed.runs[0].input.i, FRONTIER_RUN_LOG_CAP + 4);
});

test("recordRun caps stored input/result size (GB-1785)", () => {
  const h = harness();
  const big = "x".repeat(20000);
  const r = h.run("recordRun", ctxFor("u1"), { engineDomain: "sim", macro: "spikingNetworkSimulate", input: { blob: big }, result: { blob: big } });
  assert.equal(r.ok, true);
  const listed = h.run("listRuns", ctxFor("u1"));
  const rec = listed.runs[0];
  assert.equal(rec.input._truncated, true);
  assert.equal(rec.result._truncated, true);
  assert.ok(rec.input.preview.length <= FRONTIER_RUN_PAYLOAD_CAP);
  assert.ok(rec.result.preview.length <= FRONTIER_RUN_PAYLOAD_CAP);
  assert.ok(JSON.stringify(rec).length < FRONTIER_RUN_PAYLOAD_CAP * 3);
  const small = h.run("recordRun", ctxFor("u1"), { engineDomain: "mesh", macro: "consensusAppend", input: { v: 1 }, result: { ok: true } });
  assert.equal(small.ok, true);
  const after = h.run("listRuns", ctxFor("u1"));
  assert.deepEqual(after.runs[0].input, { v: 1 });
  assert.deepEqual(after.runs[0].result, { ok: true });
});

test("recordRun refuses without an actor or without engineDomain/macro", () => {
  const h = harness();
  assert.equal(h.run("recordRun", {}, { engineDomain: "mesh", macro: "x" }).ok, false);
  assert.equal(h.run("recordRun", ctxFor("u1"), { macro: "x" }).ok, false);
  assert.equal(h.run("recordRun", ctxFor("u1"), { engineDomain: "mesh" }).ok, false);
});

test("frontier is no longer a no-store domain, and the wiring stands", () => {
  assert.equal(isNoStoreDomain("frontier"), false);
  const index = readFileSync(path.join(REPO, "server/domains/index.js"), "utf8");
  assert.match(index, /import frontier from '\.\/frontier\.js'/);
  assert.match(index, /\n {2}frontier,\n/);
  const shell = readFileSync(path.join(REPO, "concord-frontend/components/frontier/FrontierEngineShell.tsx"), "utf8");
  assert.match(shell, /action: 'recordRun'/);
  assert.match(shell, /domain: 'frontier'/);
});

test("every frontier panel records its user runs (reopened proof)", () => {
  // The GB-1787 proof found lensRun panels' runs missing from the
  // export: only runFrontierMacro recorded. Every panel that calls a
  // macro must record — via runFrontierMacro or recordFrontierRun —
  // and mount-time fetches must not record as user runs.
  const shell = readFileSync(path.join(REPO, "concord-frontend/components/frontier/FrontierEngineShell.tsx"), "utf8");
  assert.match(shell, /export function recordFrontierRun/);
  const panelsDir = path.join(REPO, "concord-frontend/components/frontier/panels");
  for (const file of readdirSync(panelsDir)) {
    if (!file.endsWith(".tsx") || file.endsWith(".test.tsx")) continue;
    const src = readFileSync(path.join(panelsDir, file), "utf8");
    if (!/lensRun</.test(src) && !/runFrontierMacro</.test(src)) continue;
    assert.ok(
      /runFrontierMacro</.test(src) || /recordFrontierRun\(/.test(src),
      `${file} calls a macro without recording the run`,
    );
    if (/lensRun</.test(src)) {
      assert.match(src, /recordFrontierRun\(/, `${file} uses lensRun without recording`);
    }
  }
  const materials = readFileSync(path.join(panelsDir, "MaterialsDegradationPanel.tsx"), "utf8");
  assert.match(materials, /'degradationConstants', \{\}, \{ record: false \}/);
});
