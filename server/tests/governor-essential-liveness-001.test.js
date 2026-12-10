// §6-flagged fixer-authored gate for FIX-world-observatory-001 (B6).
//
// The defect: on the live low-memory host the governor returns early on
// every non-boot tick (idle room OR low-memory pause) BEFORE kernelTick
// advances the tick counter and BEFORE tickAllRegistered dispatches — so
// the counter sits at 1 (boot tick only) and no module with frequency > 1
// is ever due. world-health-monitor (freq 960) and faction-strategy-cycle
// (freq 200) never fire; faction next_move_at froze ~901h ago and the
// monitor never heals the stuck rows. The lens faithfully reports the
// frozen state.
//
// The cure: runEssentialLivenessIfDue() runs those two modules on
// wall-clock cadence (monitor ~4h, faction cycle ~50min) so they cannot
// starve on a paused host. This gate pins that behaviour against a real
// in-memory DB: stuck rows heal, due factions advance, and a second
// immediate call re-runs neither module.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { up as up117 } from "../migrations/117_faction_strategy.js";
import {
  seedFactionStrategyState,
} from "../lib/embodied/faction-strategy.js";
import { detectPathologies } from "../lib/world-health.js";
import {
  runEssentialLivenessIfDue,
  runHeartbeatModuleNow,
  _resetEssentialLivenessForTest,
  registerHeartbeat,
  _resetHeartbeatRegistry,
} from "../emergent/heartbeat-registry.js";
import { registerWorldHealthMonitor, runWorldHealthMonitor } from "../emergent/world-health-monitor.js";
import { runFactionStrategyCycle } from "../emergent/faction-strategy-cycle.js";

const FACTIONS = [
  { id: "sandrun", stance: "expand", rival_factions: ["vessine"], allied_factions: ["fluxom"] },
  { id: "vessine", stance: "expand", rival_factions: ["sandrun"] },
  { id: "fluxom", stance: "consolidate", allied_factions: ["sandrun"] },
];

function setupDb() {
  const db = new Database(":memory:");
  up117(db);
  db.exec(`CREATE TABLE IF NOT EXISTS npc_stress (npc_id TEXT PRIMARY KEY, stress INTEGER, coping_trait TEXT, coping_until INTEGER, last_break_at INTEGER, last_decay_at INTEGER, updated_at INTEGER);`);
  db.exec(`CREATE TABLE IF NOT EXISTS health_check_log (id TEXT, pathology TEXT, category TEXT, disposition TEXT, subject_id TEXT, detail_json TEXT, checked_at INTEGER);`);
  seedFactionStrategyState(db, FACTIONS);
  return db;
}

function stuckRows(db, nowS) {
  return detectPathologies(db, nowS).filter((f) => f.pathology === "stuck_scheduler");
}

// Mirror server.js's registrations for the two liveness modules (the test
// process never boots server.js, so the registry starts empty). The monitor
// captures the per-test db in its handler closure, exactly as
// registerWorldHealthMonitor does at boot.
function registerModules(db) {
  _resetHeartbeatRegistry();
  _resetEssentialLivenessForTest();
  registerWorldHealthMonitor(registerHeartbeat, db);
  registerHeartbeat("faction-strategy-cycle", {
    frequency: 200,
    handler: runFactionStrategyCycle,
    worker: true,
  });
}

describe("FIX-world-observatory-001 — essential liveness cannot starve", () => {
  beforeEach(() => { _resetEssentialLivenessForTest(); });

  it("heals stuck faction schedulers (monitor leg)", async () => {
    const db = setupDb();
    registerModules(db);
    const nowS = Math.floor(Date.now() / 1000);
    // Age every faction ~900h past its next move — the live shape (B9: 901h).
    db.prepare(`UPDATE faction_strategy_state SET next_move_at = ?`).run(nowS - 900 * 3600);
    assert.equal(stuckRows(db, nowS).length, 3, "seeded rows read as stuck before the run");
    const ran = await runEssentialLivenessIfDue({ state: { settings: {} }, db });
    assert.ok(ran.some((r) => r.id === "world-health-monitor" && r.ok), "monitor ran");
    assert.equal(stuckRows(db, nowS).length, 0, "no stuck rows remain after the heal");
    const healed = db.prepare(`SELECT COUNT(*) AS n FROM health_check_log WHERE disposition = 'healed'`).get();
    assert.equal(healed.n, 3, "all three stuck rows logged healed");
    db.close();
  });

  it("advances due factions (strategy-cycle leg)", async () => {
    const db = setupDb();
    registerModules(db);
    const nowS = Math.floor(Date.now() / 1000);
    // Due for a move (past next_move_at) but inside the 24h stuck grace,
    // so the monitor has nothing to heal and the cycle must do the work.
    db.prepare(`UPDATE faction_strategy_state SET next_move_at = ?`).run(nowS - 100);
    const ran = await runEssentialLivenessIfDue({ state: { settings: {} }, db });
    assert.ok(ran.some((r) => r.id === "faction-strategy-cycle" && r.ok), "strategy cycle ran");
    const rows = db.prepare(`SELECT faction_id, next_move_at FROM faction_strategy_state`).all();
    assert.equal(rows.length, 3);
    for (const r of rows) {
      assert.ok(r.next_move_at > nowS, `${r.faction_id} next move pushed into the future`);
    }
    const logged = db.prepare(`SELECT COUNT(*) AS n FROM faction_strategy_log`).get();
    assert.equal(logged.n, 3, "one move logged per faction");
    db.close();
  });

  it("does not re-run either module inside its cadence window", async () => {
    const db = setupDb();
    registerModules(db);
    const nowS = Math.floor(Date.now() / 1000);
    db.prepare(`UPDATE faction_strategy_state SET next_move_at = ?`).run(nowS - 900 * 3600);
    const first = await runEssentialLivenessIfDue({ state: { settings: {} }, db, now: nowS * 1000 });
    assert.equal(first.length, 2, "both modules run on the first call");
    assert.ok(first.every((r) => r.ok), "both modules report ok on the first call");
    const healsAfterFirst = db.prepare(`SELECT COUNT(*) AS n FROM health_check_log`).get().n;
    const second = await runEssentialLivenessIfDue({ state: { settings: {} }, db, now: nowS * 1000 });
    assert.equal(second.length, 0, "neither module re-runs immediately");
    const healsAfterSecond = db.prepare(`SELECT COUNT(*) AS n FROM health_check_log`).get().n;
    assert.equal(healsAfterSecond, healsAfterFirst, "no duplicate heal rows");
    db.close();
  });
});

// FIX-world-observatory-001 RETURN (B6, §6-flagged fixer-authored gate).
//
// B9's re-review FAILING (dossier 8422, walk 21:41-21:45 ET live on main
// 1f83bfc5e9): 93 stuck schedulers, ~917h overdue, unchanged from the
// morning FAILING — the first cure did not hold live. The tab reads live
// (world-overview.js calls detectPathologies(db) fresh per request on the
// shared DB file), the cure code IS live (buildSha 1f83bfc5e9, process
// started ~21:28 ET), and the boot tick (~21:29) should have run both
// liveness modules (the last-run map starts empty, so both are due).
//
// The structural defect: runEssentialLivenessIfDue stamped _essentialLastRun
// BEFORE the run, and runHeartbeatModuleNow returned ok:true unconditionally
// (_runOne swallows errors) — so a failed first attempt consumed the full
// 4h/50min cadence windows with no signal, and the rows stayed stuck until
// 01:28 (monitor) / 22:18 (cycle). The return cure stamps last-run only on
// a real success, retries a failed module on a short 60s backoff, and
// reports the module's actual outcome (including the monitor's healed
// count) instead of a fabricated ok.
describe("FIX-world-observatory-001 return — a failed first run must not consume the cadence", () => {
  beforeEach(() => { _resetEssentialLivenessForTest(); });

  it("retries a failed monitor on the next tick and heals (no 4h lockout)", async () => {
    const db = setupDb();
    const nowS = Math.floor(Date.now() / 1000);
    db.prepare(`UPDATE faction_strategy_state SET next_move_at = ?`).run(nowS - 900 * 3600);
    assert.equal(stuckRows(db, nowS).length, 3, "seeded rows read as stuck before the run");
    // BOTH liveness modules fail once (the live shape: the boot attempt did
    // not heal — and the cycle would also have advanced the stuck rows, so
    // a single-module failure cannot isolate the monitor's retry). Then
    // both succeed, exactly as the real handlers do.
    let monitorAttempts = 0;
    let cycleAttempts = 0;
    _resetHeartbeatRegistry();
    _resetEssentialLivenessForTest();
    registerHeartbeat("world-health-monitor", {
      frequency: 960,
      handler: () => {
        monitorAttempts += 1;
        if (monitorAttempts === 1) throw new Error("simulated boot failure");
        return runWorldHealthMonitor({ db });
      },
    });
    registerHeartbeat("faction-strategy-cycle", {
      frequency: 200,
      handler: (ctx) => {
        cycleAttempts += 1;
        if (cycleAttempts === 1) throw new Error("simulated boot failure");
        return runFactionStrategyCycle(ctx);
      },
      worker: true,
    });
    const first = await runEssentialLivenessIfDue({ state: { settings: {} }, db, now: nowS * 1000 });
    assert.equal(first.length, 2, "the loop attempts both modules on the first call");
    const monitorFirst = first.find((r) => r.id === "world-health-monitor");
    assert.equal(monitorFirst.ok, false, "the failed monitor reports ok:false, not a fabricated ok");
    assert.match(monitorFirst.error, /simulated boot failure/, "the failure reason is carried");
    assert.equal(first.find((r) => r.id === "faction-strategy-cycle").ok, false, "the failed cycle reports ok:false");
    assert.equal(stuckRows(db, nowS).length, 3, "nothing healed after the failed attempt");
    // 61s later — inside the 4h/50min cadences, past the 60s retry backoff.
    const second = await runEssentialLivenessIfDue({ state: { settings: {} }, db, now: (nowS + 61) * 1000 });
    const monitorSecond = second.find((r) => r.id === "world-health-monitor");
    assert.ok(monitorSecond, "the monitor is retried inside its cadence window after a failure");
    assert.equal(monitorSecond.ok, true, "the retried monitor reports ok:true");
    assert.equal(monitorSecond.healed, 3, "the retried run reports the healed count");
    assert.ok(second.some((r) => r.id === "faction-strategy-cycle" && r.ok), "the retried cycle runs too");
    assert.equal(stuckRows(db, nowS).length, 0, "no stuck rows remain after the retried heal");
    db.close();
  });

  it("runHeartbeatModuleNow reports a failing module instead of ok:true", async () => {
    const db = setupDb();
    _resetHeartbeatRegistry();
    _resetEssentialLivenessForTest();
    registerHeartbeat("boom-module", {
      frequency: 1,
      handler: () => { throw new Error("boom"); },
    });
    const r = await runHeartbeatModuleNow("boom-module", { state: {}, db });
    assert.equal(r.ok, false, "a throwing module reports ok:false");
    assert.match(r.error, /boom/, "the error is carried, not swallowed");
    const unknown = await runHeartbeatModuleNow("no-such-module", { state: {}, db });
    assert.equal(unknown.ok, false, "an unknown module reports ok:false");
    db.close();
  });
});
