// server/lib/admin-heartbeat.js
//
// Admin-tier switch for the governor heartbeat (founder ruling GB-0344). STATE.settings.heartbeatEnabled
// was only writable by owner-only routes (POST /api/settings, /api/sovereign/decree), so the admin seat had
// no sanctioned way to turn it back on after the memory watchdog's pause had been persisted.
//
//   GET  /api/admin/heartbeat   read-only view
//   POST /api/admin/heartbeat   { enabled: boolean, groups?: string[] }
//
// `groups` picks which kinds of job run (lib/heartbeat-groups.js), so they can come back one at a time:
// { enabled: true, groups: ["feeds"] }, then ["feeds","people"], and so on; "all" means every group
// but "parked", which has to be named. Switching on after a pause without saying which groups also holds
// back "money": payments that came due while the jobs were off would otherwise all go out in the first
// few minutes.
//
// Both behind requireRole("owner","admin","founder") (sovereign passes inside requireRole). The other four
// background flags (autogen/dream/evolution/synth) stay owner-only. A write clears any watchdog pause record
// for heartbeatEnabled (an explicit write supersedes the pause), is persisted immediately, and audit-logged.

import { heartbeatOffReason } from "./consolidation-clock.js";
import { expandHeartbeatGroups, HEARTBEAT_GROUPS, HEARTBEAT_GROUP_NAMES, HEARTBEAT_GROUPS_HELD_BACK, heartbeatGroupsOff } from "./heartbeat-groups.js";

const groupView = (settings) => {
  const off = heartbeatGroupsOff(settings);
  return Object.fromEntries(HEARTBEAT_GROUP_NAMES.map((g) => [g, { on: !off.has(g), label: HEARTBEAT_GROUPS[g].label }]));
};

export function mountAdminHeartbeatRoutes(app, {
  requireRole, getState, save, clearMemoryPause, persistableSettings, log = () => {},
  // Live dispatcher control (server.js). The setting alone cannot start the registry dispatcher on a running
  // process: _startGovernorHeartbeat() ran once at boot and returned heartbeat_disabled. Optional so the route
  // still works against a bare STATE (tests, minimal builds); defaults report "not running".
  startDispatcher = () => ({ ok: false, reason: "no_dispatcher" }),
  stopDispatcher = () => ({ ok: true, stopped: false }),
  dispatcherStatus = () => ({ running: false, intervalMs: null }),
  consolidation = () => ({}),
  clocks = () => null,
  // Whether another machine runs the heartbeat, and how it is doing (lib/heartbeat-lease.js).
  remote = () => ({ mode: "local" }),
}) {
  const gate = requireRole("owner", "admin", "founder");

  const view = (STATE) => ({
    current: STATE.settings?.heartbeatEnabled ?? null,
    persisted: persistableSettings(STATE)?.heartbeatEnabled ?? null,
    memoryPaused: Object.keys(STATE._memoryPausedFeatures || {}),
    dispatcher: dispatcherStatus(),
    offReason: heartbeatOffReason(STATE),
    groups: groupView(STATE.settings),
    clocks: clocks(),
    ...consolidation(),
    remote: remote(),
  });

  app.get("/api/admin/heartbeat", gate, (req, res) => {
    try {
      return res.json({ ok: true, ...view(getState()) });
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  app.post("/api/admin/heartbeat", gate, (req, res) => {
    try {
      const enabled = req.body?.enabled;
      if (typeof enabled !== "boolean") {
        return res.status(400).json({ ok: false, error: "enabled (boolean) required" });
      }
      let groups = req.body?.groups;
      if (groups === "all") groups = HEARTBEAT_GROUP_NAMES.filter((g) => g !== "parked");
      if (Array.isArray(groups)) groups = expandHeartbeatGroups(groups);
      if (groups !== undefined && (!Array.isArray(groups) || groups.some((g) => !HEARTBEAT_GROUPS[g]))) {
        return res.status(400).json({ ok: false, error: `groups must be "all" or a list of: ${HEARTBEAT_GROUP_NAMES.join(", ")}` });
      }
      const STATE = getState();
      if (!STATE.settings) STATE.settings = {};
      const previous = STATE.settings.heartbeatEnabled ?? null;
      if (groups) STATE.settings.heartbeatGroupsOff = HEARTBEAT_GROUP_NAMES.filter((g) => !groups.includes(g));
      else if (enabled && previous === false && !Array.isArray(STATE.settings.heartbeatGroupsOff)) STATE.settings.heartbeatGroupsOff = [...HEARTBEAT_GROUPS_HELD_BACK];
      STATE.settings.heartbeatEnabled = enabled;
      clearMemoryPause(STATE, ["heartbeatEnabled"]);
      save();
      // Make it real: start the dispatcher (idempotent — no second timer) or stop it (clearInterval), not just
      // flip the flag the tick checks.
      let dispatcherResult;
      try { dispatcherResult = enabled ? startDispatcher() : stopDispatcher(); }
      catch (e) { dispatcherResult = { ok: false, error: String(e?.message || e) }; }
      log("warn", "admin_heartbeat_toggle", { by: req.user?.username || req.user?.id || null, role: req.user?.role || null, previous, current: enabled, groupsOff: [...heartbeatGroupsOff(STATE.settings)], dispatcherRunning: dispatcherStatus().running });
      const dispatcher = dispatcherStatus();
      if (enabled && !dispatcher.running && dispatcherResult?.reason) dispatcher.reason = dispatcherResult.reason;
      return res.json({ ok: true, previous, current: enabled, memoryPaused: Object.keys(STATE._memoryPausedFeatures || {}), groups: groupView(STATE.settings), dispatcher });
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });
}
