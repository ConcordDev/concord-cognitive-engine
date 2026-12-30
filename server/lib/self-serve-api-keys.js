const READ_SCOPE = "concord:read";
const WRITE_SCOPE = "concord:write";
const ALLOWED_SCOPES = new Set([READ_SCOPE, WRITE_SCOPE]);

export const SELF_SERVE_API_KEY_LIMIT = 10;
export const SELF_SERVE_API_KEY_SCOPES = Object.freeze([READ_SCOPE, WRITE_SCOPE]);

export function normalizeSelfServeScopes(scopes) {
  if (scopes === undefined || scopes === null) {
    return { ok: true, scopes: [READ_SCOPE] };
  }
  if (!Array.isArray(scopes)) {
    return { ok: false, error: "invalid_scopes" };
  }
  const requested = new Set();
  for (const scope of scopes) {
    if (typeof scope !== "string" || !ALLOWED_SCOPES.has(scope)) {
      return { ok: false, error: "invalid_scopes" };
    }
    requested.add(scope);
  }
  if (requested.size === 0) return { ok: true, scopes: [READ_SCOPE] };
  if (requested.has(WRITE_SCOPE)) {
    return { ok: true, scopes: [READ_SCOPE, WRITE_SCOPE] };
  }
  return { ok: true, scopes: [READ_SCOPE] };
}

export function normalizeLegacyKeyScopes(scopes) {
  if (scopes === null) return { ok: false, error: "invalid_scopes" };
  // Keys issued before scoped self-service used an empty list for the
  // account's normal read/write access. Rotation preserves that access
  // explicitly instead of silently narrowing or broadening it.
  if (Array.isArray(scopes) && scopes.length === 0) {
    return { ok: true, scopes: [READ_SCOPE, WRITE_SCOPE] };
  }
  return normalizeSelfServeScopes(scopes);
}

export function isPersonSession(req) {
  return Boolean(req?.user?.id)
    && (req.authMethod === "cookie" || req.authMethod === "jwt");
}

export function publicApiKey(row) {
  return {
    id: row.id,
    keyPrefix: `${String(row.keyPrefix || "").replace(/\.\.\.$/, "")}...`,
    name: row.name,
    scopes: Array.isArray(row.scopes) ? [...row.scopes] : [],
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt || null,
  };
}

export function parseStoredApiKeyScopes(value) {
  if (Array.isArray(value)) {
    return value.every((scope) => typeof scope === "string") ? [...value] : null;
  }
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((scope) => typeof scope === "string") ? parsed : null;
  } catch {
    return null;
  }
}

export function apiKeyActorScopes(scopes) {
  const stored = parseStoredApiKeyScopes(scopes);
  if (stored === null) return [];
  if (stored.length === 0) return ["read", "write"];
  const actor = new Set();
  for (const scope of stored) {
    if (scope === READ_SCOPE || scope === "read") actor.add("read");
    if (scope === WRITE_SCOPE || scope === "write" || scope === "execute") {
      actor.add("read");
      actor.add("write");
    }
    if (scope === "*") {
      actor.add("read");
      actor.add("write");
      actor.add("*");
    }
  }
  return [...actor];
}

export function apiKeyCanWriteHttp(scopes) {
  return apiKeyActorScopes(scopes).includes("write");
}

export function normalizeLegacyPermissionScopes(permissions) {
  if (permissions === undefined || permissions === null) {
    return { ok: true, scopes: [READ_SCOPE, WRITE_SCOPE] };
  }
  if (!Array.isArray(permissions)) return { ok: false, error: "invalid_scopes" };
  const mapped = [];
  for (const permission of permissions) {
    if (permission === "read" || permission === READ_SCOPE) mapped.push(READ_SCOPE);
    else if (permission === "write" || permission === "execute" || permission === WRITE_SCOPE) mapped.push(WRITE_SCOPE);
    else return { ok: false, error: "invalid_scopes" };
  }
  return normalizeSelfServeScopes(mapped);
}
