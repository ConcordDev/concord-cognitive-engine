
// PF-05 threads spike (COOP/COEP). Unity WebGL multithreading
// needs cross-origin isolation: COOP same-origin + COEP
// require-corp unlock SharedArrayBuffer. This slice is the
// gated config + detection code only: flag OFF returns no
// headers (legacy serving unchanged); flag ON returns the exact
// pair. Deploy wiring (emitting these from server.js / CDN) is
// gated and NOT done here — COEP require-corp can break
// cross-origin embeds, so it ships only with a deploy decision.
// Detection reads an injected env; absence falls back to
// single-thread, named. Behind cf.perf.threadsSpike (default OFF).
export const COOP_COEP_HEADERS = Object.freeze({
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
});
export function threadHeaders({ enabled = false } = {}) {
  return enabled ? { ...COOP_COEP_HEADERS } : {};
}
export function detectThreads(env = {}) {
  const isolated = env.crossOriginIsolated === true;
  const sab = typeof env.SharedArrayBuffer === "function";
  if (isolated && sab) {return { threads: true,
    reason: "crossOriginIsolated + SharedArrayBuffer present",
    mode: "multithreaded" };}
  return { threads: false, mode: "single-thread-fallback",
    reason: !isolated
      ? "not cross-origin isolated (COOP/COEP headers not in effect)"
      : "SharedArrayBuffer unavailable despite isolation" };
}
export const DEPLOY_GATE = Object.freeze({
  wiredIntoServer: false,
  note: "headers are config code only in this slice; emitting them is a deploy decision (COEP can break cross-origin embeds) — gated, not silently shipped" });
