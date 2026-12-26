// server/lib/concordia-system-consumer.js
//
// Concordia integration consumer: the ONE authenticated dispatch path for
// headless Concordia systems (combat/gear/quest/hub/economy/adventure/MMO).
// Gateway (`concordia:system` on /unity-ws + /godot-ws) and the concordia
// lens domain both call dispatch() here, so a system is "wired" only when a
// real consumer request can reach its module behaviour through this path.
//
// Rules enforced here, not per-adapter:
//  * flag-gated: a system whose cf.* flag is not advertised true is refused
//    with flag_off and its module code never runs (legacy paths untouched).
//  * master-gated on the gateway path: dispatch(..., requireMasterFlag)
//    also requires cf.net.systemClient advertised true server-side, so a
//    modified client cannot dispatch while the master gate is off
//    (Pass 3, re-audit-2 defect 3). Internal lens-domain dispatch does
//    not pass requireMasterFlag; per-system flags still apply there.
//  * authenticated userId is injected by the consumer; payload userId is
//    never trusted (adapters receive ctx.userId, input is data only).
//  * money off: any result claiming ccMoved/moneyMoved > 0 is refused as
//    money_off_guard. Sparks (in-game) movement is the module's own pinned
//    business; Concord Coin movement is not available in this pass.
//  * results are JSON-sanitized (Map/Set/BigInt/Date/circular) so a module
//    returning live objects cannot break the gateway frame.
//  * per-(system,user,world) state Map for stateful adapters, forgotten on
//    disconnect via forgetUser().

function sanitize(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return null;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Map) {
    const out = {};
    for (const [k, v] of value) out[String(k)] = sanitize(v, seen);
    return out;
  }
  if (value instanceof Set) return [...value].map((v) => sanitize(v, seen));
  if (Array.isArray(value)) return value.map((v) => sanitize(v, seen));
  if (typeof value === "object") {
    if (seen.has(value)) return "[circular]";
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "function" || typeof v === "symbol" || v === undefined) continue;
      out[k] = sanitize(v, seen);
    }
    seen.delete(value);
    return out;
  }
  return value;
}

function moneyMovedIn(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object") return 0;
  if (seen.has(value)) return 0;
  seen.add(value);
  let worst = 0;
  for (const [k, v] of Object.entries(value)) {
    if ((k === "ccMoved" || k === "moneyMoved") && typeof v === "number" && v > worst) worst = v;
    else if (v && typeof v === "object") worst = Math.max(worst, moneyMovedIn(v, seen));
  }
  return worst;
}

export function createConcordiaSystemConsumer() {
  const systems = new Map(); // id -> {id,ticket,flag,phase,operations}
  const states = new Map(); // system|user|world -> Map

  function register(system) {
    if (!system?.id || typeof system.id !== "string") throw new Error("concordia-system: id required");
    if (systems.has(system.id)) throw new Error(`concordia-system: duplicate system ${system.id}`);
    if (!system.operations || typeof system.operations !== "object") {
      throw new Error(`concordia-system: ${system.id} operations required`);
    }
    for (const [name, op] of Object.entries(system.operations)) {
      if (typeof op?.run !== "function") {
        throw new Error(`concordia-system: ${system.id}.${name} run() required`);
      }
    }
    systems.set(system.id, Object.freeze({ ...system }));
    return system.id;
  }

  function catalog() {
    return [...systems.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => ({
        id: s.id,
        ticket: s.ticket ?? null,
        flag: s.flag ?? null,
        phase: s.phase ?? null,
        actions: Object.keys(s.operations).sort(),
      }));
  }

  function stateFor(systemId, userId, worldId) {
    const key = `${systemId}|${userId ?? ""}|${worldId ?? ""}`;
    let st = states.get(key);
    if (!st) { st = new Map(); states.set(key, st); }
    return st;
  }

  function forgetUser(userId) {
    let removed = 0;
    for (const key of [...states.keys()]) {
      if (key.split("|")[1] === String(userId ?? "")) { states.delete(key); removed++; }
    }
    return removed;
  }

  async function dispatch({ db = null, userId = null, worldId = null, system: systemId, action, input = {}, flags = {}, requireMasterFlag = false } = {}) {
    const system = systems.get(systemId);
    if (!system) return { ok: false, reason: "unknown_system", system: systemId ?? null };
    const op = system.operations[action];
    if (!op) {
      return { ok: false, reason: "unknown_action", system: systemId, action: action ?? null,
        actions: Object.keys(system.operations).sort() };
    }
    if (requireMasterFlag && flags?.["cf.net.systemClient"] !== true) {
      return { ok: false, reason: "flag_off", system: systemId, action,
        flag: "cf.net.systemClient", legacy: true };
    }
    if (system.flag && flags?.[system.flag] !== true) {
      return { ok: false, reason: "flag_off", system: systemId, action, flag: system.flag, legacy: true };
    }
    if (!userId) return { ok: false, reason: "auth_required", system: systemId, action };
    const safeInput = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const ctx = {
      db,
      userId,
      worldId: worldId ?? safeInput.worldId ?? null,
      flags,
      state: stateFor(systemId, userId, worldId ?? safeInput.worldId ?? null),
      now: Date.now(),
    };
    let raw;
    try {
      raw = await op.run(ctx, safeInput);
    } catch (e) {
      return { ok: false, reason: "system_failed", system: systemId, action,
        error: String(e?.message || e) };
    }
    const moved = moneyMovedIn(raw);
    if (moved > 0) {
      return { ok: false, reason: "money_off_guard", system: systemId, action,
        ccMoved: 0, moneyMoved: 0, refusedMoved: moved,
        note: "money off / CC record-only in this pass; module result refused" };
    }
    const clean = sanitize(raw);
    if (clean && typeof clean === "object" && !Array.isArray(clean) && "ok" in clean) {
      return { ...clean, system: systemId, action };
    }
    return { ok: true, system: systemId, action, result: clean };
  }

  return { register, catalog, dispatch, forgetUser, _systems: systems };
}

const shared = createConcordiaSystemConsumer();
export const registerConcordiaSystem = shared.register;
export const concordiaSystemCatalog = shared.catalog;
export const dispatchConcordiaSystem = shared.dispatch;
export const forgetConcordiaSystemUser = shared.forgetUser;
export { sanitize as sanitizeConcordiaResult };
