// P0-08 pin — ledger.mjs + heartbeat.mjs against plan §13 and row 917's
// acceptance: "a test builder appends ledger events and heartbeats;
// after 30 min quiet FLAGS/<builder>.stalled appears and the bridge is
// notified".
//
// MODEL STATED ON ITS FACE: a temp ledger dir stands in for
// ~/.zuko/concordia-ledger and a temp file for the bridge channel (the
// CONCORDIA_LEDGER_BRIDGE seam); time is injected, so the 30-minute
// quiet is simulated, not waited. The host wiring (a real 60 s beat
// loop, the real bridge file) is the seam's other side and is not
// claimed by this pin.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendEvent, readEvents, unionLedger, unionEvents, ticketState, builderFile } from "./ledger.mjs";
import { beat, checkStalls, flagFile, QUIET_MS } from "./heartbeat.mjs";

let dir, bridge;
const t0 = Date.parse("2026-12-03T00:00:00.000Z");
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-pin-"));
  bridge = path.join(dir, "bridge.txt");
});

describe("the union ledger (S13)", () => {
  it("a test builder appends events to its own file; a second builder never overwrites it", () => {
    appendEvent({ builder: "test-a", ticket: "P0-99", event: "claimed" }, { dir, now: t0 });
    appendEvent({ builder: "test-a", ticket: "P0-99", event: "pr_open", sha: "abc123" }, { dir, now: t0 + 1000 });
    appendEvent({ builder: "test-b", ticket: "P0-98", event: "claimed" }, { dir, now: t0 + 2000 });
    assert.equal(fs.readFileSync(builderFile(dir, "test-a"), "utf8").trim().split("\n").length, 2);
    assert.equal(fs.readFileSync(builderFile(dir, "test-b"), "utf8").trim().split("\n").length, 1);
    assert.equal(readEvents(dir).length, 3);
  });
  it("the union de-duplicates on (ticket, event, ts) and ticket state is the latest event", () => {
    const rec = { builder: "test-a", ticket: "P0-99", event: "claimed" };
    appendEvent(rec, { dir, now: t0 });
    fs.appendFileSync(builderFile(dir, "test-a"), JSON.stringify({ ts: new Date(t0).toISOString(), ...rec }) + "\n"); // exact duplicate line
    appendEvent({ builder: "test-a", ticket: "P0-99", event: "merged", sha: "def456" }, { dir, now: t0 + 5000 });
    const union = unionLedger(dir);
    assert.equal(union.length, 2);
    assert.equal(ticketState(union, "P0-99").event, "merged");
    assert.equal(ticketState(union, "P0-99").sha, "def456");
  });
  it("blocked demands its reason (die loudly) and unknown events are refused", () => {
    assert.throws(() => appendEvent({ builder: "t", ticket: "P0-1", event: "blocked" }, { dir, now: t0 }), /reason/);
    assert.throws(() => appendEvent({ builder: "t", ticket: "P0-1", event: "vanished" }, { dir, now: t0 }), /unknown/);
    appendEvent({ builder: "t", ticket: "P0-1", event: "blocked", evidence: "waiting on Q16" }, { dir, now: t0 });
    assert.equal(ticketState(unionLedger(dir), "P0-1").evidence, "waiting on Q16");
  });
});

describe("heartbeats and the stall flag (row 917's acceptance)", () => {
  it("after 30 min quiet the flag appears and the bridge is notified — once", () => {
    beat("test-a", { dir, now: t0 });
    const early = checkStalls({ dir, now: t0 + QUIET_MS - 1000, bridgePath: bridge });
    assert.deepEqual(early.raised, []);
    const stalled = checkStalls({ dir, now: t0 + QUIET_MS + 60_000, bridgePath: bridge });
    assert.deepEqual(stalled.raised, ["test-a"]);
    assert.ok(fs.existsSync(flagFile(dir, "test-a")), "FLAGS/test-a.stalled exists");
    assert.match(fs.readFileSync(bridge, "utf8"), /STALLED: test-a/);
    const again = checkStalls({ dir, now: t0 + QUIET_MS + 120_000, bridgePath: bridge });
    assert.deepEqual(again.raised, []);
    assert.equal(fs.readFileSync(bridge, "utf8").match(/STALLED/g).length, 1);
  });
  it("a fresh heartbeat clears the flag and the recovery is posted", () => {
    beat("test-a", { dir, now: t0 });
    checkStalls({ dir, now: t0 + QUIET_MS + 1000, bridgePath: bridge });
    assert.ok(fs.existsSync(flagFile(dir, "test-a")));
    beat("test-a", { dir, now: t0 + QUIET_MS + 2000 });
    const after = checkStalls({ dir, now: t0 + QUIET_MS + 3000, bridgePath: bridge });
    assert.deepEqual(after.cleared, ["test-a"]);
    assert.ok(!fs.existsSync(flagFile(dir, "test-a")));
    assert.match(fs.readFileSync(bridge, "utf8"), /RECOVERED: test-a/);
  });
});

describe("P0-08 batch-1 hardening", () => {
  it("builder/ticket ids cannot traverse paths", () => {
    assert.throws(() => appendEvent({ builder: "../evil", ticket: "P0-1", event: "claimed" }, { dir, now: t0 }), /builder/);
    assert.throws(() => appendEvent({ builder: "ok", ticket: "../evil", event: "claimed" }, { dir, now: t0 }), /ticket/);
    assert.throws(() => beat("../evil", { dir, now: t0 }), /builder/);
    assert.ok(!fs.existsSync(path.join(dir, "..", "evil.json")));
  });
  it("union dedupe key cannot collide across field boundaries", () => {
    const a={ticket:"P0-1",event:"claimed",ts:"2026-01-01T00:00:00.000Z",builder:"x"};
    const b={ticket:"P0-1claimed",event:"",ts:"2026-01-01T00:00:00.000Z",builder:"y"};
    assert.equal(unionEvents([a,b]).length,2);
  });
  it("ticketState is latest by ts even when input is unsorted", () => {
    const ev=[{ticket:"P0-1",event:"merged",ts:"2026-01-02T00:00:00.000Z"},{ticket:"P0-1",event:"claimed",ts:"2026-01-01T00:00:00.000Z"}];
    assert.equal(ticketState(ev,"P0-1").event,"merged");
  });
});
