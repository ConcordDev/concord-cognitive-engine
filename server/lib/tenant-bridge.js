// server/lib/tenant-bridge.js
// Tenant-isolated tool bridge. Invariants:
//  - The tenant is derived ONLY from the presented token (stored as a
//    SHA-256 hash, compared in constant time); any tenant id claimed
//    in a payload that disagrees is rejected, never trusted.
//  - Tools run only if on BOTH the global registry and the tenant's
//    allowlist. Unknown/non-allowlisted tools are indistinguishable.
//  - Per-tenant rate (token bucket) and budget (units) limits.
//  - Handlers receive the authenticated tenant id and must scope any
//    resource access by it; the bridge also rejects resource ids
//    owned by another tenant when an owner resolver is supplied.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const hash = (s) => createHash("sha256").update(String(s)).digest();

export function createTenantBridge({ now = () => Date.now() } = {}) {
  const tenants = new Map(); // id -> tenant record (token hash only)
  const tools = new Map();   // name -> {handler, costUnits}
  let ownerResolver = null;

  return {
    registerTool(name, handler, { costUnits = 1 } = {}) {
      if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(name)) throw new Error("bad_tool_name");
      tools.set(name, { handler, costUnits });
    },
    setOwnerResolver(fn) { ownerResolver = fn; },
    listTools() { return [...tools.keys()]; },

    createTenant({ id, ownerId, allowlist = [], ratePerMinute = 60,
      budgetUnits = 10000 }) {
      if (!/^[A-Za-z0-9_-]{3,64}$/.test(id || "")) return { ok: false, reason: "bad_tenant_id" };
      if (tenants.has(id)) return { ok: false, reason: "tenant_exists" };
      // Allowlist shape is validated, never coerced: a string, a
      // non-string entry, or an oversized list refuses outright, and
      // an unregistered tool name refuses as unknown_tool instead of
      // silently granting nothing (a typo must not look like success).
      if (!Array.isArray(allowlist) || allowlist.length > 100
          || allowlist.some((t) => typeof t !== "string"
            || !/^[a-z][a-z0-9_.-]{1,63}$/.test(t))) {
        return { ok: false, reason: "bad_allowlist" };
      }
      const unknown = [...new Set(allowlist)].filter((t) => !tools.has(t));
      if (unknown.length) return { ok: false, reason: "unknown_tool", tools: unknown };
      if (!Number.isFinite(ratePerMinute) || !Number.isFinite(budgetUnits)) {
        return { ok: false, reason: "bad_limits" };
      }
      const token = randomBytes(32).toString("base64url");
      tenants.set(id, {
        id, ownerId, tokenHash: hash(token),
        allowlist: new Set(allowlist),
        ratePerMinute: Math.max(1, ratePerMinute | 0),
        budgetUnits: Math.max(0, budgetUnits | 0), usedUnits: 0,
        bucket: Math.max(1, ratePerMinute | 0), bucketAt: now(),
      });
      return { ok: true, tenantId: id, token }; // token shown once, never stored
    },

    revokeTenant(id, ownerId) {
      const t = tenants.get(id);
      if (!t || t.ownerId !== ownerId) return { ok: false, reason: "not_found" };
      tenants.delete(id);
      return { ok: true };
    },

    usage(id, ownerId) {
      const t = tenants.get(id);
      if (!t || t.ownerId !== ownerId) return { ok: false, reason: "not_found" };
      return { ok: true, tenantId: id, usedUnits: t.usedUnits,
        budgetUnits: t.budgetUnits, allowlist: [...t.allowlist] };
    },

    authenticate(token) {
      if (!token) return null;
      const presented = hash(token);
      for (const t of tenants.values()) {
        if (timingSafeEqual(presented, t.tokenHash)) return t;
      }
      return null;
    },

    async invoke({ token, tool, input = {} }) {
      const tenant = this.authenticate(token);
      if (!tenant) return { ok: false, reason: "unauthorized" };
      if (input && typeof input === "object" && input.tenantId != null
          && String(input.tenantId) !== tenant.id) {
        return { ok: false, reason: "cross_tenant_rejected" };
      }
      const entry = tools.get(tool);
      if (!entry || !tenant.allowlist.has(tool)) {
        return { ok: false, reason: "tool_not_allowed" };
      }
      if (ownerResolver && input?.resourceId != null) {
        const owner = await ownerResolver(String(input.resourceId));
        if (owner != null && String(owner) !== tenant.id) {
          return { ok: false, reason: "cross_tenant_rejected" };
        }
      }
      // Token bucket refill.
      const elapsedMin = (now() - tenant.bucketAt) / 60000;
      tenant.bucket = Math.min(tenant.ratePerMinute,
        tenant.bucket + elapsedMin * tenant.ratePerMinute);
      tenant.bucketAt = now();
      if (tenant.bucket < 1) return { ok: false, reason: "rate_limited" };
      if (tenant.usedUnits + entry.costUnits > tenant.budgetUnits) {
        return { ok: false, reason: "budget_exceeded" };
      }
      tenant.bucket -= 1;
      tenant.usedUnits += entry.costUnits;
      try {
        const result = await entry.handler({ tenantId: tenant.id, input });
        return { ok: true, tenantId: tenant.id, result };
      } catch {
        return { ok: false, reason: "tool_failed" }; // no internals leaked
      }
    },
    _tenants: tenants, // test/inspection hook; contains hashes only
  };
}
