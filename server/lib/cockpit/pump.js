// Background driver for due runs (CKPT-09). Does nothing unless the RUNS flag is on.
import { cockpitFlag } from "./flags.js";
import { tablesReady, findDueRuns, getRun } from "./run-store.js";
import { driveRun } from "./engine.js";

/**
 * @param {{ hooks?: Array<(a:{db:object, now:number})=>unknown> }} a  hooks run first on every tick
 *   (Concord Code's lane runtime sweeps claims and starts ticket runs here). A hook that
 *   throws or rejects is skipped; it never stops the pump.
 * @returns {Promise<number>} number of runs ticked
 */
export async function pumpOnce({ db, makeDeps, owner, limit = 3, hooks = [] }) {
  for (const hook of hooks) {
    try { await hook({ db, now: Math.floor(Date.now() / 1000) }); } catch { /* a hook never stops the pump */ }
  }
  let n = 0;
  for (const id of findDueRuns(db, Math.floor(Date.now() / 1000), limit)) {
    try {
      const run = getRun(db, id);
      if (!run) continue;
      await driveRun({ db, runId: id, owner, deps: makeDeps(run), deadlineMs: Date.now() + 20000, maxTicks: 5 });
      n += 1;
    } catch { /* one run's failure never stops the pump */ }
  }
  return n;
}

export function startCockpitPump({ db, makeDeps, intervalMs = 5000, hooks = [] }) {
  if (!cockpitFlag("RUNS") || !tablesReady(db)) return { stop() {} };
  if (process.env.NODE_ENV === "test" || process.env.CONCORD_NO_LISTEN === "true") return { stop() {} };
  const owner = `pump:${process.pid}`;
  let busy = false;
  const handle = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      let pressured = false;
      try {
        const { getPressureStrikes } = await import("../request-admission.js");
        pressured = Number(getPressureStrikes?.()) > 0;
      } catch { /* admission module optional */ }
      if (!pressured) await pumpOnce({ db, makeDeps, owner, hooks });
    } catch { /* the pump never throws */ } finally { busy = false; }
  }, intervalMs);
  if (typeof handle.unref === "function") handle.unref();
  return { stop() { clearInterval(handle); } };
}
