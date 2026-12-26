
// WF-12 gate transition + Sere waystone. Destinations are the real
// canon worlds: the hub plus every content/world/*/meta.json
// world_id (pin re-reads those files). Server validation reuses
// canonicalWorldId (legacy "concordia" = hub). Sere is waystone-
// gated: travel there requires caller-supplied attunement evidence
// (waystoneAttuned === true); this module never invents
// attunement. Loading honesty: progress is completed named stages
// / total stages, labelled stage-progress — no fabricated percent
// of bytes/time. Actual world load is editor/runner work.
// Behind cf.hub.gateTransition (default OFF).
import { canonicalWorldId, HUB_WORLD_ID } from "./world-ids.js";
export const CANON_WORLD_IDS = Object.freeze([HUB_WORLD_ID,
  "concord-link-frontier", "crime", "cyber", "fantasy",
  "lattice-crucible", "sere", "sovereign-ruins", "superhero", "tunya"]);
export const GATE_STAGES = Object.freeze(
  ["validate-destination", "reserve-arrival", "load-world", "confirm-arrival"]);
const NEXT = Object.freeze({ idle: ["validating"],
  validating: ["loading", "failed"], loading: ["arrived", "failed"],
  arrived: [], failed: [] });
export function createGateTransition({ knownWorlds = CANON_WORLD_IDS } = {}) {
  let state = "idle", destination = null, stagesDone = [];
  const known = new Set(knownWorlds);
  return {
    get state() { return state; },
    get destination() { return destination; },
    begin({ toWorld, waystoneAttuned = false } = {}) {
      if (state !== "idle") return { ok: false, reason: "transition-in-progress", state };
      const dest = canonicalWorldId(String(toWorld || ""));
      if (!known.has(dest)) { state = "failed";
        return { ok: false, reason: "unknown-world", toWorld: dest, state }; }
      if (dest === "sere" && waystoneAttuned !== true) { state = "failed";
        return { ok: false, reason: "sere-waystone-unattuned", state,
          note: "attunement must be supplied by the waystone system; never assumed" }; }
      destination = dest; state = "validating";
      stagesDone = ["validate-destination"];
      return { ok: true, state, destination };
    },
    advance(stage) {
      if (state !== "validating" && state !== "loading")
        {return { ok: false, reason: "not-loading", state };}
      const expected = GATE_STAGES[stagesDone.length];
      if (stage !== expected)
        {return { ok: false, reason: "stage-out-of-order", expected, got: stage };}
      stagesDone.push(stage);
      state = stagesDone.length === GATE_STAGES.length ? "arrived" : "loading";
      return { ok: true, state, progress: this.progress() };
    },
    fail(reason = "load-failed") {
      if (!NEXT[state].includes("failed"))
        {return { ok: false, reason: "cannot-fail-from-state", state };}
      state = "failed"; return { ok: true, state, failReason: reason };
    },
    progress() {
      return { kind: "stage-progress", stagesDone: [...stagesDone],
        stagesTotal: GATE_STAGES.length,
        fraction: stagesDone.length / GATE_STAGES.length,
        note: "named stages only; not a byte/time percentage" };
    },
  };
}
