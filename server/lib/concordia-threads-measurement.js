
// PF-05 threads spike — headless measurement harness (Phase 5).
// Acceptance was "gain measured vs embed breakage"; the original
// slice shipped gated header config only, nothing measured. This
// module measures everything measurable headless and names the rest:
//   * header set correctness: gate OFF emits {} (legacy serving
//     unchanged, deploy decision still owed — nothing here is wired
//     into server.js/CDN), gate ON emits exactly the COOP/COEP pair;
//   * local TEST SharedArrayBuffer availability + Atomics operation
//     in THIS process (Node), labelled local/TEST — it is not a
//     browser gain measurement and claims no Unity WebGL speedup;
//   * embed-breakage surface classification over caller-supplied
//     REAL route/file surfaces (the pin derives them from tree
//     files): under COEP require-corp, cross-origin subresources
//     without CORP/CORS break, same-origin iframe embeds survive,
//     and a route already sending CORP cross-origin is named.
// Browser crossOriginIsolated state, real embed breakage in a
// browser, and any multithreaded gain remain proof-blocked-browser/
// deploy: emitting the headers is a deploy decision, default OFF.
// Library row: not registered in the consumer catalog (deploy-gate
// probe, same class as concordia-threads-spike). Behind the same
// cf.perf.threadsSpike flag conceptually; no runtime path calls it.
import { COOP_COEP_HEADERS, threadHeaders, detectThreads, DEPLOY_GATE }
  from "./concordia-threads-spike.js";

export function measureHeaderGate() {
  const off = threadHeaders({ enabled: false });
  const on = threadHeaders({ enabled: true });
  return {
    label: "local TEST header-gate measurement; nothing emitted",
    gateDefault: "off",
    emittedByDefault: Object.keys(off).length,
    offHeaders: off,
    onHeaders: on,
    onIsExactPair: JSON.stringify(on) === JSON.stringify(COOP_COEP_HEADERS),
    deployGate: DEPLOY_GATE,
    remainder: "emitting COOP/COEP from server/CDN is a deploy decision (default OFF); browser isolation + embed breakage proof-blocked-browser/deploy",
  };
}

/** Local in-process SAB/Atomics probe. env injectable for pins. */
export function measureSharedArrayBuffer(env = globalThis) {
  const sab = typeof env.SharedArrayBuffer === "function";
  let atomicsOk = false, counterAfter = null, byteLength = null;
  if (sab && typeof env.Atomics?.add === "function") {
    const buf = new env.SharedArrayBuffer(4);
    const view = new Int32Array(buf);
    env.Atomics.add(view, 0, 41);
    counterAfter = env.Atomics.add(view, 0, 1) + 1;
    atomicsOk = counterAfter === 42;
    byteLength = buf.byteLength;
  }
  return {
    label: "local TEST in-process measurement (Node); NOT a browser/Unity gain measurement",
    sharedArrayBuffer: sab,
    atomicsOk,
    counterAfter,
    byteLength,
    crossOriginIsolated: env.crossOriginIsolated ?? null,
    detect: detectThreads(env),
    detectIsolated: detectThreads({
      crossOriginIsolated: true,
      SharedArrayBuffer: env.SharedArrayBuffer,
    }),
    gainClaimed: false,
    remainder: "multithreaded gain in Unity WebGL under COOP/COEP is unmeasured; needs browser + deploy decision",
  };
}

/**
 * Classify real embed surfaces under COEP require-corp.
 * surfaces: [{id, kind, crossOrigin, corp}] derived by the caller
 * from actual tree files/routes; nothing is invented here.
 */
export function classifyEmbedSurfaces(surfaces = []) {
  const rows = surfaces.map((s) => {
    let verdict, reason;
    if (s.crossOrigin === null || s.crossOrigin === undefined) {
      verdict = "unknown-origin-needs-audit";
      reason = "dynamic src; origin not statically known, COEP impact cannot be claimed either way";
    } else if (!s.crossOrigin) {
      verdict = "survives";
      reason = "same-origin surface; COEP require-corp does not block it";
    } else if (s.corp === "cross-origin" || s.corp === "same-site") {
      verdict = "survives-with-corp";
      reason = `cross-origin surface already sends CORP ${s.corp}`;
    } else {
      verdict = "would-break";
      reason = "cross-origin subresource without CORP/CORS is blocked by COEP require-corp";
    }
    return { id: s.id, kind: s.kind ?? null, crossOrigin: s.crossOrigin ?? null,
      corp: s.corp ?? null, verdict, reason };
  });
  return {
    label: "local TEST classification over real tree surfaces; browser breakage not observed",
    rows,
    counts: {
      surfaces: rows.length,
      survives: rows.filter((r) => r.verdict === "survives").length,
      survivesWithCorp: rows.filter((r) => r.verdict === "survives-with-corp").length,
      wouldBreak: rows.filter((r) => r.verdict === "would-break").length,
      unknownOrigin: rows.filter((r) => r.verdict === "unknown-origin-needs-audit").length,
    },
    remainder: "actual embed breakage must be observed in a browser with headers emitted (deploy decision, default OFF)",
  };
}

export function measureThreadsSpike({ surfaces = [], env = globalThis } = {}) {
  return {
    ticket: "PF-05",
    acceptance: "gain measured vs embed breakage",
    headers: measureHeaderGate(),
    sharedArrayBuffer: measureSharedArrayBuffer(env),
    embeds: classifyEmbedSurfaces(surfaces),
    verdict: "partial",
    remainder: "browser gain + real embed breakage unmeasured; header emission is a deploy decision, gate default OFF, nothing emitted",
  };
}
