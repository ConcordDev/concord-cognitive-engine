// Vendored registry validator for the deployed watchdog.
//
// The systemd units run /opt/client-hosting/watchdog.mjs from a bare
// copy of ops/client-hosting/ — there is no repo (and no
// ../../server/lib/) on the node, so the validator the watchdog needs
// ships beside it. This is a verbatim copy of validateClientsRegistry
// from server/lib/client-registry.js; the parity pin in
// server/tests/client-registry.test.js deep-compares the two over a
// corpus so they cannot drift silently. The bootstrap script's
// embedded Python validator enforces the same rules pre-mutation.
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
