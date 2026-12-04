// MST-W1-23 (CB-0797) — hub export provider: actor-stamped rows in the
// shared STATE.hubActivity log are the caller's content. Before the
// provider was registered, collectLensExport("hub", caller) returned
// total 0 while the caller's own events sat in the log (the filed
// exercise, ~/workspace/b6-v1/w123-hub-exercise3.log). This suite boots
// the real server so the domain's real registration is what runs.
//
// Fixer-authored gate evidence (BUILDER-RULES §6 flag, as with the
// ticket's other suites).
import { test } from "node:test";
import assert from "node:assert/strict";
import { macroRuntime } from "./depth/_harness.js";
import { collectLensExport } from "../lib/lens-export.js";

const CALLER = "hub-caller-1";
const STRANGER = "hub-stranger-9";
const AT = "2026-11-17T10:00:00.000Z";

function seed(STATE) {
  STATE.hubActivity = [
    { id: "hub_a1", districtId: "d1", kind: "note", actor: CALLER, summary: "caller event one", source: "recorded", at: AT, ts: 1 },
    { id: "hub_a2", districtId: "d1", kind: "note", actor: CALLER, summary: "caller event two", source: "recorded", at: AT, ts: 2 },
    { id: "hub_a3", districtId: "d2", kind: "note", actor: STRANGER, summary: "stranger event", source: "recorded", at: AT, ts: 3 },
    { id: "hub_a4", districtId: "d2", kind: "note", actor: null, summary: "unattributed event", source: "recorded", at: AT, ts: 4 },
  ];
}

test("hub export: the caller's actor-stamped events export; nobody else's ride", async () => {
  const { STATE, runMacro } = await macroRuntime("w123-hub-provider");
  seed(STATE);
  const collect = (ctx) => collectLensExport({ runMacro, domain: "hub", ctx, limit: 50 });

  const mine = await collect({ actor: { userId: CALLER } });
  assert.equal(mine.ok, true);
  assert.equal(mine.total, 2, "exactly the caller's two events");
  assert.equal(mine.sources.stateRecords, 2);
  const titles = (mine.artifacts || []).map((r) => r.title).sort();
  assert.deepEqual(titles, ["caller event one", "caller event two"]);

  const theirs = await collect({ actor: { userId: STRANGER } });
  assert.equal(theirs.total, 1);
  assert.equal(theirs.artifacts[0].title, "stranger event");

  const anon = await collect({ actor: {} });
  assert.equal(anon.total, 0, "anonymous gets nothing");

  const nobody = await collect({ actor: { userId: "hub-nobody" } });
  assert.equal(nobody.total, 0, "a caller with no events gets an honest zero");
});

test("hub export: an empty log is a quiet zero, never an error", async () => {
  const { STATE, runMacro } = await macroRuntime("w123-hub-empty");
  STATE.hubActivity = [];
  const out = await collectLensExport({ runMacro, domain: "hub", ctx: { actor: { userId: CALLER } }, limit: 50 });
  assert.equal(out.ok, true);
  assert.equal(out.total, 0);
});
