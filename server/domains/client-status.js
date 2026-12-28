// server/domains/client-status.js — public aggregate status only.
// No client identities, containers, ports, or host details leave here.
//
// Data path: the ops watchdog (ops/client-hosting/watchdog.mjs) writes
// a status snapshot JSON each tick; when CLIENT_HOSTING_STATUS_FILE
// points at it, this domain reads + validates it per call (stale
// snapshots decay to unknown). Without the env var it falls back to
// in-process state (tests / embedded use); with the env var set, a
// missing/malformed snapshot is honestly "no services reporting",
// never masked by stale in-process state.
import { readFileSync } from "node:fs";
import { publicStatus, parseStatusSnapshot } from "../lib/client-registry.js";

function currentState() {
  const path = process.env.CLIENT_HOSTING_STATUS_FILE;
  if (path) {
    try {
      const snap = parseStatusSnapshot(JSON.parse(readFileSync(path, "utf8")));
      if (snap) return snap;
    } catch { /* fall through to honest empty below */ }
    return { clients: [], healthById: {}, checkedAt: null, stale: true };
  }
  const state = globalThis._concordSTATE?.clientHosting || {};
  return { clients: state.clients || [], healthById: state.healthById || {},
    checkedAt: state.checkedAt || null, stale: false };
}

export default function registerClientStatus(register) {
  register("client_status", "public", () => {
    const state = currentState();
    return { ok: true, ...publicStatus(state.clients, state.healthById),
      checkedAt: state.checkedAt, stale: state.stale };
  }, { note: "Aggregate service status for the public status page." });
  // Lightweight probe for uptime checks: the aggregate state and when it
  // was last checked, nothing else. Same no-identities rule as public.
  register("client_status", "state", () => {
    const state = currentState();
    const { state: aggregate } = publicStatus(state.clients, state.healthById);
    return { ok: true, state: aggregate, checkedAt: state.checkedAt };
  }, { note: "Aggregate state only, for uptime probes." });
}
