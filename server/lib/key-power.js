// What an access key may do.
//
// A key signs in as its account but never brings the account's owner powers along. It acts as
// an ordinary member, limited to its own scopes. The one exception is a key made with the
// admin scope, which no page or API can hand out: only scripts/mint-mcp-token.mjs does.
//
// Some code looks the role up again by user id, long after sign-in. It must use accountRole(),
// which remembers that the work was started by a limited key.
import { AsyncLocalStorage } from "node:async_hooks";
import { apiKeyActorScopes, apiKeyCanWriteHttp, parseStoredApiKeyScopes } from "./self-serve-api-keys.js";

export const ADMIN_SCOPE = "concord:admin";
const ORDINARY_ROLES = new Set(["member", "user", "viewer", "agent", "guest"]);
const limits = new AsyncLocalStorage();

export function keyHasAdmin(scopes) {
  const stored = parseStoredApiKeyScopes(scopes) || [];
  return stored.includes("*") || stored.includes(ADMIN_SCOPE);
}

const ordinary = (role) => (ORDINARY_ROLES.has(role) ? role : "member");

/** The role a key acts with, given its account's role. */
export const keyRole = (role, scopes) => (keyHasAdmin(scopes) ? role : ordinary(role));

/** The account as this key may use it. Always a copy, so the stored account is never changed. */
export function keyUser(user, scopes) {
  if (keyHasAdmin(scopes)) return { ...user };
  return { ...user, role: ordinary(user.role), scopes: apiKeyActorScopes(scopes), limitedKey: true };
}

/** Run `fn`, and everything it starts, without owner powers. */
export const withoutOwnerPowers = (fn) => limits.run(true, fn);

/** A role as far as the current caller may use it. */
export const allowedRole = (role) => (limits.getStore() ? ordinary(role) : role);

/** An account's role from the database, as far as the current caller may use it. */
export function accountRole(db, userId, fallback = "member") {
  const role = db?.prepare("SELECT role FROM users WHERE id = ?").get(userId)?.role;
  return role ? allowedRole(String(role)) : fallback;
}

/** Why this key may not make this request, or null when it may. */
export function keyRefusal(req, scopes) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return null;
  if (req.path !== "/mcp" && !req.path.startsWith("/mcp/") && !apiKeyCanWriteHttp(scopes)) return "api_key_read_only";
  // The password, two-step sign-in and session list belong to the person, not to a key.
  return !keyHasAdmin(scopes) && /^\/api\/auth\//i.test(req.path) ? "person_session_required" : null;
}
