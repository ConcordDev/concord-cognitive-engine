// Concord Code feature flags. Copied from the cockpit pattern (lib/cockpit/flags.js),
// not imported, because cockpitFlag prefixes CONCORD_COCKPIT_. Every flag is OFF by
// default; nothing reads CONCORD_CODE_* directly except through codeFlag().
const NAMES = Object.freeze([
  "PIPELINE", "PLANNER", "LANES", "REVERIFY", "RUNNER", "MEMORY_SEED", "MEMORY_PRIVATE", "METRICS",
]);

/**
 * @param {string} name one of CODE_FLAG_NAMES
 * @param {Record<string,string|undefined>} [env]
 */
export function codeFlag(name, env = process.env) {
  if (!NAMES.includes(name)) return false;
  const v = String(env?.[`CONCORD_CODE_${name}`] ?? "0").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on";
}

export const CODE_FLAG_NAMES = NAMES;
