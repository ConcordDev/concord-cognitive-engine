// Every job gets its own place on the clock, and groups of jobs can be switched off (heartbeat-registry.js, heartbeat-groups.js).

import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import {
  registerHeartbeat, tickAllRegistered, spreadHeartbeats, heartbeatClockSummary, listHeartbeatModules,
  runEssentialLivenessIfDue, _resetHeartbeatRegistry, _resetEssentialLivenessForTest,
} from "../emergent/heartbeat-registry.js";
import { HEARTBEAT_GROUPS, heartbeatGroupsOff, heartbeatJobHeld, heartbeatGroupOf, heartbeatGroupOn } from "../lib/heartbeat-groups.js";

const LAP = 14_400;
/** Run ticks 1..n and return { id: [ticks it ran on] } plus the tick each run was told. */
async function run(n, settings = {}) {
  const ran = {}, told = {};
  for (const m of listHeartbeatModules()) { ran[m.id] = []; told[m.id] = []; }
  run.log = (id, t, seen) => { ran[id].push(t); told[id].push(seen); };
  for (let t = 1; t <= n; t++) { run.now = t; await tickAllRegistered({ state: { settings }, db: null, tickCount: t }); }
  return { ran, told };
}
const job = (id, frequency, extra = {}) => registerHeartbeat(id, { frequency, handler: ({ tickCount }) => run.log(id, run.now, tickCount), ...extra });

describe("job clocks", () => {
  beforeEach(() => { _resetHeartbeatRegistry(); process.env.CONCORD_HEARTBEAT_YIELD = "0"; });
  after(() => { _resetHeartbeatRegistry(); delete process.env.CONCORD_HEARTBEAT_YIELD; });

  it("without a spread, jobs with the same frequency all land on the same tick", async () => {
    for (let i = 0; i < 20; i++) job(`j${i}`, 20);
    const { ran } = await run(40);
    for (const ticks of Object.values(ran)) assert.deepEqual(ticks, [20, 40]);
    assert.equal(heartbeatClockSummary().busiestTick, 20);
  });

  it("with a spread they take turns, and each still runs exactly as often", async () => {
    for (let i = 0; i < 20; i++) job(`j${i}`, 20);
    assert.equal(spreadHeartbeats().busiestTick, 1);
    const { ran } = await run(100);
    const perTick = {};
    for (const ticks of Object.values(ran)) {
      assert.equal(ticks.length, 5);
      for (let i = 1; i < ticks.length; i++) assert.equal(ticks[i] - ticks[i - 1], 20, "the gap between runs is unchanged");
      for (const t of ticks) perTick[t] = (perTick[t] || 0) + 1;
    }
    assert.equal(Math.max(...Object.values(perTick)), 1);
  });

  it("a job that counts ticks itself still sees multiples of its own frequency", async () => {
    job("a", 5); job("b", 5); job("feeds", 5);
    spreadHeartbeats();
    const { ran, told } = await run(200);
    for (const id of ["a", "b", "feeds"]) {
      assert.ok(told[id].every((t) => t % 5 === 0), id);
      assert.ok(told[id].includes(100), "an every-100th-tick feed inside the job still comes round");
    }
    assert.notDeepEqual(ran.a, ran.feeds);
  });

  it("a job that reads another's output keeps running on the same tick, right after it", async () => {
    const order = [];
    registerHeartbeat("writer", { frequency: 5, serial: true, handler: () => { order.push(["writer", run.now]); } });
    registerHeartbeat("reader", { frequency: 10, serial: true, sameTickAs: "writer", handler: () => { order.push(["reader", run.now]); } });
    for (let i = 0; i < 30; i++) registerHeartbeat(`other${i}`, { frequency: 10, handler: () => {} });
    spreadHeartbeats();
    await run(60);
    const reads = order.filter(([id]) => id === "reader");
    assert.equal(reads.length, 6);
    for (const [, t] of reads) {
      const w = order.findIndex(([id, at]) => id === "writer" && at === t);
      assert.ok(w >= 0 && w < order.findIndex(([id, at]) => id === "reader" && at === t), `tick ${t}`);
    }
  });

  it("hourly and slower jobs stay out of the first five minutes after a start", () => {
    for (let i = 0; i < 60; i++) job(`h${i}`, 240);
    spreadHeartbeats();
    assert.ok(listHeartbeatModules().every((m) => m.phase >= 20));
  });

  it("a job registered later is fitted in without moving the others", () => {
    for (let i = 0; i < 9; i++) job(`j${i}`, 10);
    spreadHeartbeats();
    const before = Object.fromEntries(listHeartbeatModules().map((m) => [m.id, m.phase]));
    job("late", 10);
    const now = Object.fromEntries(listHeartbeatModules().map((m) => [m.id, m.phase]));
    for (const id of Object.keys(before)) assert.equal(now[id], before[id]);
    assert.ok(!Object.values(before).includes(now.late), "it took the free slot");
    job("late", 10);
    assert.equal(listHeartbeatModules().find((m) => m.id === "late").phase, now.late, "registering again keeps the slot");
  });

  it("the plan is the same after every restart", () => {
    const plan = (ids) => { _resetHeartbeatRegistry(); for (const [id, f] of ids) job(id, f); spreadHeartbeats(); return Object.fromEntries(listHeartbeatModules().map((m) => [m.id, m.phase])); };
    const ids = [["a", 5], ["b", 5], ["c", 8], ["d", 240], ["e", 60], ["f", 60]];
    assert.deepEqual(plan(ids), plan([...ids].reverse()), "registration order does not matter");
  });

  it("a paused job stays paused", async () => {
    job("a", 5); job("b", 5);
    spreadHeartbeats();
    const { ran } = await run(50, { disabledHeartbeats: ["a"] });
    assert.equal(ran.a.length, 0);
    assert.equal(ran.b.length, 10);
  });
});

describe("job groups", () => {
  beforeEach(() => { _resetHeartbeatRegistry(); _resetEssentialLivenessForTest(); process.env.CONCORD_HEARTBEAT_YIELD = "0"; });
  after(() => { _resetHeartbeatRegistry(); _resetEssentialLivenessForTest(); delete process.env.CONCORD_HEARTBEAT_YIELD; });

  it("no job is listed in two groups", () => {
    const all = Object.values(HEARTBEAT_GROUPS).flatMap((g) => g.jobs.trim().split(/\s+/));
    assert.equal(new Set(all).size, all.length);
  });

  it("jobs that only make sense inside Concordia wait for one of its sets", () => {
    assert.deepEqual(["embodied-dream-cycle", "world-health-monitor", "faction-strategy-cycle"].map(heartbeatGroupOf), ["world-minds", "world-people", "world-realms"]);
  });

  it("\"world\" off, as saved before it was split, still holds back all of Concordia, and the sets come on one at a time", () => {
    const sets = Object.keys(HEARTBEAT_GROUPS).filter((g) => g.startsWith("world-"));
    assert.equal(sets.length, 5);
    assert.deepEqual([...heartbeatGroupsOff({ heartbeatGroupsOff: ["world", "money"] })].sort(), [...sets, "money"].sort());
    const off = heartbeatGroupsOff({ heartbeatGroupsOff: sets.filter((g) => g !== "world-people") });
    assert.equal(heartbeatJobHeld("aging-cycle", off), false);
    assert.equal(heartbeatJobHeld("war-skirmish-cycle", off), true);
  });

  it("only the groups that are on run; an unlisted job waits until nothing is held back", async () => {
    for (const id of ["realtime-feeds", "scheduled-posts", "wallet-schedule-sweep", "unlisted-job"]) job(id, 2);
    spreadHeartbeats();
    const feedsOnly = { heartbeatGroupsOff: ["people", "upkeep", "world", "thinking", "money"] };
    let r = (await run(20, feedsOnly)).ran;
    assert.deepEqual(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.length])), { "realtime-feeds": 10, "scheduled-posts": 0, "wallet-schedule-sweep": 0, "unlisted-job": 0 });
    r = (await run(20, {})).ran;
    assert.ok(Object.values(r).every((v) => v.length === 10), "no groups off: everything runs, as before");
  });

  it("a job marked neverDisable is still held when its group is off", async () => {
    job("pay-cycle", 1, { neverDisable: true });
    assert.equal((await run(5, { heartbeatGroupsOff: ["money"] })).ran["pay-cycle"].length, 0);
  });

  it("the always-on pair respects its group too", async () => {
    let ran = 0;
    registerHeartbeat("faction-strategy-cycle", { frequency: 200, handler: () => { ran++; } });
    await runEssentialLivenessIfDue({ state: { settings: { heartbeatGroupsOff: ["world"] } }, db: null });
    assert.equal(ran, 0);
    await runEssentialLivenessIfDue({ state: { settings: {} }, db: null });
    assert.equal(ran, 1);
  });

  it("bad settings never hold anything back", () => {
    for (const s of [undefined, null, {}, { heartbeatGroupsOff: "money" }, { heartbeatGroupsOff: ["nope"] }]) assert.equal(heartbeatGroupsOff(s).size, 0);
    assert.equal(heartbeatGroupOn(undefined, "money"), true);
    assert.equal(heartbeatJobHeld("anything", new Set()), false);
    assert.equal(heartbeatGroupOf("wallet-schedule-sweep"), "money");
  });

  it("the lap covers every frequency a job can use here", () => {
    for (const f of [1, 2, 3, 4, 5, 6, 8, 10, 16, 20, 24, 30, 40, 50, 60, 80, 100, 120, 180, 200, 240, 360, 480, 720, 960, 1440, 2880]) assert.equal(LAP % f, 0, String(f));
  });
});
