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
  _resetEssentialLivenessForTest,
  registerHeartbeat,
  _resetHeartbeatRegistry,
} from "../emergent/heartbeat-registry.js";
import { registerWorldHealthMonitor } from "../emergent/world-health-monitor.js";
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
