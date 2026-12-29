// server/emergent/maintenance-rollover-cycle.js
// Scheduler for Concord Box / org maintenance agreements: rolls each
// active agreement through its elapsed periods (one sequential month
// at a time, term/paid-scope/bank-cap gates in commercial-invoicing).
// Money OFF posture unchanged — rollover grants banked minutes inside
// an already-paid term, it never charges. Kill-switch:
// CONCORD_MAINTENANCE_ROLLOVER=0. Heartbeat: freq 240 (~1h), global.
import { runMaintenanceRolloverCycle } from "../economy/commercial-invoicing.js";

export function runMaintenanceRolloverHeartbeat({ db } = {}) {
  try {
    if (process.env.CONCORD_MAINTENANCE_ROLLOVER === "0") {
      return { ok: true, rolled: 0, agreements: 0, skipped: {}, disabled: true };
    }
    if (!db) return { ok: false, error: "no_db", rolled: 0, agreements: 0, skipped: {} };
    return runMaintenanceRolloverCycle(db);
  } catch (e) {
    return { ok: false, error: String(e?.message || e), rolled: 0, agreements: 0, skipped: {} };
  }
}
