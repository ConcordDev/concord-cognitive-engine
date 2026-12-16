// server/lib/conkay/knowledge/connector-inventory.js
//
// Connector inventory for the ConKay research layer (CK-RS-03): which
// keyed services the connectors can use, answered BY ENV-VAR NAME ONLY.
//
// The rule this module exists to keep: availability is a boolean derived
// from a presence check (the variable is set and non-empty). A key's
// VALUE is never read into any output, logged, returned or stored --
// the inventory's output contains connector ids, env-var names and
// booleans, nothing else. Callers pass an env object (tests seed a fake
// one); the default is process.env.
//
// Scope: the sources the knowledge layer cites (sources.js) and the
// libraries the research connectors wrap (Sentinel plan SS2.2 table).
// Keyless services are listed too, available by construction, so a
// consumer sees the whole board in one read.

/**
 * Each entry: the connector id (matching sources.js where a registry
 * entry exists), the env-var names it can use, and whether any one of
 * them suffices ("any") or all are required ("all"). An empty envVars
 * list means the service is keyless.
 */
export const CONNECTOR_KEYS = [
  { id: "pubchem", envVars: [], mode: "any" },
  { id: "nist_webbook", envVars: [], mode: "any" },
  { id: "openstax", envVars: [], mode: "any" },
  { id: "open_meteo", envVars: [], mode: "any" },
  { id: "materials_project", envVars: ["MATERIALS_PROJECT_API_KEY"], mode: "all" },
  { id: "eia", envVars: ["EIA_API_KEY"], mode: "all" },
  { id: "nasa", envVars: ["NASA_API_KEY"], mode: "all" },
  { id: "web", envVars: ["BRAVE_API_KEY", "CONCORD_WEB_SEARCH_BING"], mode: "any" },
  // OpenAlex's mailto is a polite-pool contact, not a credential: the
  // connector works without it, so the service is keyless; the name is
  // recorded as optionalEnvVars and never gates availability.
  { id: "crossref_openalex", envVars: [], mode: "any", optionalEnvVars: ["OPENALEX_MAILTO"] },
];

const present = (env, name) => typeof env[name] === "string" && env[name].length > 0;

/**
 * The full inventory: one row per connector with its availability and
 * the NAMES of the variables present / missing. Values never appear.
 */
export function connectorInventory(env = process.env) {
  return CONNECTOR_KEYS.map((c) => {
    const presentNames = c.envVars.filter((n) => present(env, n));
    const missingNames = c.envVars.filter((n) => !present(env, n));
    const available = c.envVars.length === 0
      ? true
      : c.mode === "all"
        ? missingNames.length === 0
        : presentNames.length > 0;
    return {
      id: c.id,
      available,
      keyless: c.envVars.length === 0,
      envVars: [...c.envVars],
      present: presentNames,
      missing: missingNames,
      ...(c.optionalEnvVars ? { optionalEnvVars: [...c.optionalEnvVars], optionalPresent: c.optionalEnvVars.filter((n) => present(env, n)) } : {}),
    };
  });
}

/** The compact form: connector id -> availability boolean. */
export function connectorAvailability(env = process.env) {
  const out = {};
  for (const row of connectorInventory(env)) out[row.id] = row.available;
  return out;
}
