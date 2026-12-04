// Concord Code feature flags. Copied from the cockpit pattern (lib/cockpit/flags.js),
// not imported, because cockpitFlag prefixes CONCORD_COCKPIT_. Every flag is OFF by
// default; nothing reads CONCORD_CODE_* directly except through codeFlag().
const NAMES = Object.freeze([
  "PIPELINE", "PLANNER", "LANES", "REVERIFY", "RUNNER", "MEMORY_SEED", "MEMORY_PRIVATE", "METRICS",
  // Ask streams its answer over SSE (POST /api/concord-code/ask/stream).
  "ASK_STREAM",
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

// Owner preview: one switch that turns Concord Code on for the owner's own account
// only, without turning it on for anyone else. It needs BOTH:
//   CONCORD_CODE_OWNER_PREVIEW = 1|true|on
//   FOUNDER_USER_ID            = the owner's user id (the same variable that already
//                                names the founder for seed custody, dtu-ownership.js)
// With either missing, nobody gets the preview. The preview turns on every
// request-scoped flag for that one user. It does not turn on MEMORY_SEED, which is
// loaded once at boot for the whole process and stays env-only. The device-runner kill
// switch (CONCORD_CODE_DEVICE_RUNNER_DISABLED, runner-policy.js) still wins.
const PREVIEW_NAMES = Object.freeze(NAMES.filter((n) => n !== "MEMORY_SEED"));
const NOT_OWNER_IDS = new Set(["", "anon", "system", "concord_system", "oracle_system"]);

/** The owner's user id when the owner preview is on, else null. */
export function ownerPreviewUserId(env = process.env) {
  const v = String(env?.CONCORD_CODE_OWNER_PREVIEW ?? "0").trim().toLowerCase();
  if (!(v === "1" || v === "true" || v === "on")) return null;
  const id = String(env?.FOUNDER_USER_ID ?? "").trim();
  return NOT_OWNER_IDS.has(id) ? null : id;
}

/**
 * A flag as it applies to one signed-in user: on when it is on for everyone
 * (codeFlag), or when the owner preview is on and this user is the owner.
 * @param {string} name one of CODE_FLAG_NAMES
 * @param {string|number|null|undefined} userId
 * @param {Record<string,string|undefined>} [env]
 */
export function codeFlagFor(name, userId, env = process.env) {
  if (codeFlag(name, env)) return true;
  if (!PREVIEW_NAMES.includes(name) || userId == null) return false;
  const owner = ownerPreviewUserId(env);
  return owner !== null && String(userId) === owner;
}

/** True when some user (everyone, or the owner in preview) can have this flag on. Process-wide loops use it. */
export function codeFlagForAnyone(name, env = process.env) {
  return codeFlag(name, env) || (PREVIEW_NAMES.includes(name) && ownerPreviewUserId(env) !== null);
}
