
// SY-G05 REST helper online re-check (pure policy over ConcordRest.Result
// shape: {ok,status,reason,body} — Aura/Net/ConcordRest.cs, which already
// answers no_gateway honestly with no session and sends nothing).
// This layer adds what ConcordRest lacks: which failures may retry, with
// what backoff, and what may queue offline. Endpoint inventory below is
// the client-called set, each pinned by test against its real route file
// so a renamed route fails the pin instead of silently 404ing in-world.
// Backoff numbers have no source value in tree: tuningPending proposal.
// Behind cf.net.restRetry (default OFF); flag off = single attempt, the
// current ConcordRest behaviour unchanged.
export const REST_TUNING = Object.freeze({
  maxAttempts: 3, baseDelayMs: 500, maxDelayMs: 8000, tuningPending: true,
});
export const ENDPOINT_INVENTORY = Object.freeze([
  { method: "GET", path: "/api/world/balances", routeFile: "server/routes/world.js", routeNeedle: '"/balances"' },
  { method: "GET", path: "/api/world/sim/inventory/:userId", routeFile: "server/routes/world.js", routeNeedle: '"/sim/inventory/:userId"' },
  { method: "GET", path: "/api/worlds/:worldId/quests/active", routeFile: "server/routes/worlds.js", routeNeedle: '"/:worldId/quests/active"' },
  { method: "GET", path: "/api/worlds/:worldId/reputation", routeFile: "server/routes/worlds.js", routeNeedle: "reputation" },
  { method: "GET", path: "/api/npc-shop/catalog", routeFile: "server/routes/npc-shop.js", routeNeedle: '"/catalog"' },
  { method: "POST", path: "/api/npc-shop/:npcId/buy", routeFile: "server/routes/npc-shop.js", routeNeedle: '"/:npcId/buy"' },
  { method: "POST", path: "/api/crafting/execute", routeFile: "server/routes/crafting.js", routeNeedle: '"/execute"' },
  { method: "GET", path: "/api/crafting/recipes", routeFile: "server/routes/crafting.js", routeNeedle: '"/recipes"' },
  { method: "POST", path: "/api/quests/interact", routeFile: "server/routes/quest-authority.js", routeNeedle: "interact" },
]);
const NEVER_RETRY = new Set(["no_gateway", "bad_path"]);
/** Classify one ConcordRest.Result. attempt is 1-based (attempts made). */
export function classifyRetry(result, { attempt = 1, method = "GET",
  idempotencyKey = null, tuning = REST_TUNING } = {}) {
  if (!result || typeof result !== "object") return { retry: false, reason: "no-result" };
  if (result.ok) return { retry: false, reason: "ok" };
  if (NEVER_RETRY.has(result.reason))
    {return { retry: false, reason: result.reason, offline: result.reason === "no_gateway" };}
  const status = Number(result.status) || 0;
  const transient = result.reason === "unreachable" || result.reason === "timeout"
    || status === 429 || status >= 500;
  if (!transient) return { retry: false, reason: result.reason || ("http_" + status) };
  const m = String(method).toUpperCase();
  if (m !== "GET" && m !== "HEAD" && !idempotencyKey)
    {return { retry: false, reason: "non-idempotent-no-key" };}
  if (attempt >= tuning.maxAttempts) return { retry: false, reason: "attempts-exhausted" };
  const delayMs = Math.min(tuning.maxDelayMs, tuning.baseDelayMs * 2 ** (attempt - 1));
  return { retry: true, reason: result.reason || ("http_" + status),
    delayMs, nextAttempt: attempt + 1, tuningPending: true };
}
/** Offline queue admission: only idempotent work may wait for a gateway.
 *  Anything else is refused by name — never silently dropped or replayed. */
export function admitOffline({ method = "GET", path = "", idempotencyKey = null } = {}) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//"))
    {return { queued: false, reason: "bad_path" };}
  const m = String(method).toUpperCase();
  if (m === "GET" || m === "HEAD" || idempotencyKey)
    {return { queued: true, reason: "idempotent", method: m, path };}
  return { queued: false, reason: "offline-not-queued-non-idempotent", method: m, path };
}
