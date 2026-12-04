// server/domains/frontier.js
//
// FIX-frontier-003: the Frontier lens is an engine shell — its ten
// engines register macros under their own domains (materials,
// engineering, robotics, quantum, audit, mesh, markets, crypto, sim)
// and their results lived only in panel state, so the lens export
// honestly found nothing ("Nothing to export") over work the user had
// just run. This domain gives Frontier the caller store it lacked: a
// per-user run log. The panels record each completed run here (via
// runFrontierMacro in FrontierEngineShell), and the shared export's
// state leg carries the log as the lens's records — the run results
// download. The log is capped per user, oldest evicted first.

import { guardAnonWrites } from "../lib/lens-authz.js";

export const FRONTIER_RUN_LOG_CAP = 200;

export default function registerFrontierActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  function getState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.frontierLens || typeof STATE.frontierLens !== "object") STATE.frontierLens = {};
    const s = STATE.frontierLens;
    if (!(s.runs instanceof Map)) {
      // Persistence revives Maps as plain objects ({ userId: [runs] });
      // re-wrap, keeping only array buckets.
      const revived = s.runs && typeof s.runs === "object" ? s.runs : {};
      s.runs = new Map(Object.entries(revived).filter(([, v]) => Array.isArray(v)));
    }
    if (typeof s.seq !== "number") s.seq = 0;
    return s;
  }
  function save() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  function actorId(ctx) {
    return ctx?.actor?.userId || ctx?.userId || null;
  }

  registerLensAction("frontier", "recordRun", (ctx, _a, params = {}) => {
    const s = getState();
    if (!s) return { ok: false, error: "state_unavailable" };
    const userId = actorId(ctx);
    if (!userId) return { ok: false, error: "actor_required" };
    const engineDomain = typeof params.engineDomain === "string" ? params.engineDomain.slice(0, 64) : "";
    const macro = typeof params.macro === "string" ? params.macro.slice(0, 128) : "";
    if (!engineDomain || !macro) return { ok: false, error: "engineDomain and macro required" };
    s.seq += 1;
    const rec = {
      id: `frun_${s.seq}`,
      title: `${engineDomain}.${macro}`,
      engineDomain,
      macro,
      input: params.input ?? null,
      result: params.result ?? null,
      createdAt: new Date().toISOString(),
    };
    const list = s.runs.get(userId) || [];
    list.push(rec);
    while (list.length > FRONTIER_RUN_LOG_CAP) list.shift();
    s.runs.set(userId, list);
    save();
    return { ok: true, id: rec.id, count: list.length };
  });

  registerLensAction("frontier", "listRuns", (ctx) => {
    const s = getState();
    if (!s) return { ok: false, error: "state_unavailable" };
    const userId = actorId(ctx);
    if (!userId) return { ok: false, error: "actor_required" };
    const list = s.runs.get(userId) || [];
    return { ok: true, runs: [...list].reverse(), total: list.length };
  });
}
