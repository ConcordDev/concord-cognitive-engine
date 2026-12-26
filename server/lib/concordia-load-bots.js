
// MU-01 load bots + capacity numbers. LOCAL in-process TEST
// harness ONLY: bots are simulated peers in this process
// exercising WF-09 AOI + WF-10 validation derivations. Never
// prod, never external, hard caps on bots/ticks (rate bounded).
// Numbers returned are MEASURED from the actual run (elapsed,
// ops) with conditions labelled; capacity is explicitly NOT
// claimed — single-Node in-process numbers do not establish
// production capacity (plan risk #10). Report script:
// scripts/concordia/mu-01-load-report.mjs. Behind cf.net.loadBots.
import { visiblePeers } from "./concordia-aoi-interest.js";
import { validateMove } from "./concordia-movement-authority.js";
import { sampleRenderedHeight } from "./world-terrain.js";
export const LOAD_CAPS = Object.freeze({ maxBots: 500, maxTicks: 200,
  scope: "local in-process TEST harness only; never prod/external" });
export function runLoadBots({ bots = 50, ticks = 20, seed = 1 } = {}) {
  if (!Number.isInteger(bots) || bots < 1 || bots > LOAD_CAPS.maxBots)
    {return { ok: false, reason: "bots-out-of-bounds", caps: LOAD_CAPS };}
  if (!Number.isInteger(ticks) || ticks < 1 || ticks > LOAD_CAPS.maxTicks)
    {return { ok: false, reason: "ticks-out-of-bounds", caps: LOAD_CAPS };}
  // Deterministic LCG placement (TEST data, labelled) in 512m box.
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const peers = Array.from({ length: bots }, (_, i) => ({
    userId: `test-bot:${i}`, x: rnd() * 512 - 256, z: rnd() * 512 - 256 }));
  const t0 = performance.now();
  let aoiChecks = 0, visibleTotal = 0, movesAccepted = 0, movesRejected = 0;
  for (let tick = 0; tick < ticks; tick++) {
    for (const p of peers) {
      const v = visiblePeers({ observerId: p.userId,
        observerPos: p, peers, enabled: true });
      aoiChecks++; visibleTotal += v.visible.length;
      const next = { x: p.x + 1, y: sampleRenderedHeight(p.x + 1, p.z),
        z: p.z };
      const r = validateMove({ prev: { ...p, y: next.y }, next,
        dtMs: 1000, seq: tick + 1, lastSeq: tick, enabled: true });
      if (r.ok) { movesAccepted++; p.x = next.x; } else movesRejected++;
    }
  }
  const elapsedMs = performance.now() - t0;
  return { ok: true, scope: LOAD_CAPS.scope, testData: true,
    conditions: { bots, ticks, seed, boxM: 512, aoiCellM: 64,
      runtime: `node ${process.version}`, platform: process.platform,
      arch: process.arch },
    measured: { elapsedMs: Math.round(elapsedMs * 100) / 100,
      aoiChecks, visibleTotal,
      avgVisiblePerCheck: visibleTotal / aoiChecks,
      movesAccepted, movesRejected,
      opsPerSec: Math.round((aoiChecks + movesAccepted + movesRejected)
        / (elapsedMs / 1000)) },
    capacityClaim: null,
    capacityNote: "NOT claimed: in-process derivation cost only; " +
      "production capacity needs a real gateway load test (Ramaj/runner)" };
}
