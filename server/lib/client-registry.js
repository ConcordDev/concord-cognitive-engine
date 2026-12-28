// server/lib/client-registry.js
// clients.json registry validation (schema: ops/client-hosting/
// clients.schema.json). Registry holds operational metadata only —
// never secrets, never payment data.
//
// STRICT: wrong types, unknown keys, and duplicate ids/containers (and
// duplicate ports among enabled clients) are errors, never silently
// clamped, defaulted, or coerced — a typo'd registry must refuse loudly
// before anything acts on it. The bootstrap script's embedded validator
// enforces the identical rules before its first mutation; keep the two
// in parity; ops/client-hosting/client-registry.mjs is a vendored
// copy for the deployed watchdog (parity-pinned in tests). Disabled
// clients are validated too: a broken entry must
// not arm itself the day someone flips enabled=true.
const ID = /^[a-z0-9][a-z0-9-]{1,62}$/;
const CLIENT_KEYS = new Set(["id", "container", "port", "enabled",
  "memoryMb", "cpus", "healthPath"]);
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

export function validateClientsRegistry(input) {
  if (!isPlainObject(input) || !Array.isArray(input.clients)) {
    return { ok: false, errors: ["clients_array_required"] };
  }
  const errors = [];
  for (const key of Object.keys(input)) {
    if (key !== "clients") errors.push(`unknown_key:${key}`);
  }
  const seenIds = new Set();
  const seenContainers = new Set();
  const seenPorts = new Set(); // enabled clients only: two live probes
  // on one host port would read each other's health.
  const clients = input.clients.map((c, i) => {
    const at = `clients[${i}]`;
    if (!isPlainObject(c)) {
      errors.push(`${at}.not_an_object`);
      return { id: undefined, container: undefined, port: null,
        enabled: false, memoryMb: 1024, cpus: 1, healthPath: "/health" };
    }
    for (const key of Object.keys(c)) {
      if (!CLIENT_KEYS.has(key)) errors.push(`${at}.unknown_key:${key}`);
    }
    if (typeof c.id !== "string" || !ID.test(c.id)) errors.push(`${at}.id_invalid`);
    else if (seenIds.has(c.id)) errors.push(`${at}.id_duplicate`);
    else seenIds.add(c.id);
    if (typeof c.container !== "string" || !ID.test(c.container)) {
      errors.push(`${at}.container_invalid`);
    } else if (seenContainers.has(c.container)) {
      errors.push(`${at}.container_duplicate`);
    } else seenContainers.add(c.container);
    if (c.enabled !== undefined && typeof c.enabled !== "boolean") {
      errors.push(`${at}.enabled_not_boolean`);
    }
    const enabled = c.enabled !== false;
    let port = null;
    if (c.port !== undefined && c.port !== null) {
      if (!Number.isInteger(c.port) || c.port < 1024 || c.port > 65535) {
        errors.push(`${at}.port_invalid`);
      } else {
        port = c.port;
        if (enabled) {
          if (seenPorts.has(port)) errors.push(`${at}.port_duplicate`);
          else seenPorts.add(port);
        }
      }
    }
    let memoryMb = 1024;
    if (c.memoryMb !== undefined) {
      if (!Number.isInteger(c.memoryMb) || c.memoryMb < 128 || c.memoryMb > 65536) {
        errors.push(`${at}.memoryMb_invalid`);
      } else memoryMb = c.memoryMb;
    }
    let cpus = 1;
    if (c.cpus !== undefined) {
      if (typeof c.cpus !== "number" || !Number.isFinite(c.cpus)
          || c.cpus < 0.1 || c.cpus > 64) {
        errors.push(`${at}.cpus_invalid`);
      } else cpus = c.cpus;
    }
    let healthPath = "/health";
    if (c.healthPath !== undefined) {
      if (typeof c.healthPath !== "string" || c.healthPath.length > 200
          || !/^\/\S*$/.test(c.healthPath)) {
        errors.push(`${at}.healthPath_invalid`);
      } else healthPath = c.healthPath;
    }
    return { id: c.id, container: c.container, port, enabled,
      memoryMb, cpus, healthPath };
  });
  return errors.length ? { ok: false, errors } : { ok: true, clients };
}

/** Public status: aggregate counts only, no client identities. */
export function publicStatus(clients, healthById = {}) {
  const enabled = clients.filter((c) => c.enabled);
  const up = enabled.filter((c) => healthById[c.id] === "up").length;
  const down = enabled.filter((c) => healthById[c.id] === "down").length;
  return {
    state: enabled.length === 0 ? "no_services"
      : down === 0 && up === enabled.length ? "operational"
      : up === 0 && down === 0 ? "unknown" // nothing checked yet / stale
      : up === 0 ? "outage" : "degraded",
    servicesTotal: enabled.length, servicesUp: up, servicesDown: down,
    servicesUnknown: enabled.length - up - down,
  };
}

/** Snapshot older than this decays to unknown health (watchdog ticks 60s). */
export const STATUS_STALE_MS = 5 * 60 * 1000;
/** Clock-skew allowance for a snapshot stamped slightly in the future. */
export const STATUS_FUTURE_SKEW_MS = 60 * 1000;

/**
 * Validate a watchdog status snapshot (ops/client-hosting/watchdog.mjs
 * writes it; the client_status domain reads it). Returns
 * {clients, healthById, checkedAt, stale} or null when malformed.
 * Stale snapshots keep their checkedAt but every health decays to
 * "unknown" — a dead watchdog must not freeze services as "up". A
 * checkedAt far in the future (watchdog clock jumped, then it died)
 * decays the same way instead of reading fresh until that future
 * arrives; a stamp within the skew allowance is clamped to now.
 */
export function parseStatusSnapshot(input, now = Date.now()) {
  if (!isPlainObject(input) || !Array.isArray(input.clients)
      || input.clients.length > 10000
      || !isPlainObject(input.healthById)
      || typeof input.checkedAt !== "string") return null;
  const checkedMs = Date.parse(input.checkedAt);
  if (!Number.isFinite(checkedMs)) return null;
  const clients = [];
  const seen = new Set();
  for (const c of input.clients) {
    if (!isPlainObject(c) || typeof c.id !== "string" || !ID.test(c.id)
        || seen.has(c.id)
        || (c.enabled !== undefined && typeof c.enabled !== "boolean")) return null;
    seen.add(c.id);
    clients.push({ id: c.id, enabled: c.enabled !== false });
  }
  const futureMs = checkedMs - now;
  const stale = now - checkedMs > STATUS_STALE_MS
    || futureMs > STATUS_FUTURE_SKEW_MS;
  const healthById = {};
  for (const c of clients) {
    const h = input.healthById[c.id];
    healthById[c.id] = !stale && (h === "up" || h === "down") ? h : "unknown";
  }
  return { clients, healthById,
    checkedAt: new Date(futureMs > 0 && futureMs <= STATUS_FUTURE_SKEW_MS
      ? now : checkedMs).toISOString(), stale };
}
