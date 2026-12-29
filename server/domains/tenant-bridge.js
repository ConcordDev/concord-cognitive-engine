// server/domains/tenant-bridge.js
// Owner creates tenants + allowlists; invocation is token-authenticated
// (tenant derived from token only). Built-in tools are read-only and
// tenant-scoped; wiring additional lens tools requires an explicit
// allowlist review per tool (named for the security audit).
import { createTenantBridge } from "../lib/tenant-bridge.js";
import { actorId, guardAnonWrites } from "../lib/lens-authz.js";

function bridge() {
  globalThis._concordSTATE ||= {};
  if (!globalThis._concordSTATE.tenantBridge) {
    const b = createTenantBridge();
    b.registerTool("tenant.echo", ({ tenantId, input }) => ({
      tenantId, echo: String(input?.message ?? "").slice(0, 500) }));
    b.registerTool("tenant.ping", ({ tenantId }) => ({ tenantId, pong: true }));
    globalThis._concordSTATE.tenantBridge = b;
  }
  return globalThis._concordSTATE.tenantBridge;
}

export default function registerTenantBridge(register) {
  register = guardAnonWrites(register);
  register("tenant_bridge", "create-tenant", (ctx, _a, params = {}) => {
    const ownerId = actorId(ctx);
    if (!ownerId) return { ok: false, reason: "auth_required" };
    return bridge().createTenant({ id: params.tenantId, ownerId,
      allowlist: params.allowlist, ratePerMinute: params.ratePerMinute,
      budgetUnits: params.budgetUnits });
  }, { note: "Create a tenant; token returned once, stored hashed." });
  register("tenant_bridge", "revoke-tenant", (ctx, _a, params = {}) => {
    const ownerId = actorId(ctx);
    if (!ownerId) return { ok: false, reason: "auth_required" };
    return bridge().revokeTenant(String(params.tenantId || ""), ownerId);
  }, { note: "Revoke the caller's tenant and its token." });
  register("tenant_bridge", "usage", (ctx, _a, params = {}) => {
    const ownerId = actorId(ctx);
    if (!ownerId) return { ok: false, reason: "auth_required" };
    return bridge().usage(String(params.tenantId || ""), ownerId);
  }, { note: "Tenant usage/budget for the owning account only." });
  register("tenant_bridge", "tools", () => ({ ok: true, tools: bridge().listTools() }),
    { note: "Registered bridge tools (allowlist still applies per tenant)." });
  register("tenant_bridge", "invoke", async (_ctx, _a, params = {}) => {
    // Token is the credential; actor identity is deliberately ignored
    // so a signed-in user cannot borrow another tenant's scope.
    return bridge().invoke({ token: params.token, tool: params.tool,
      input: params.input || {} });
  }, { note: "Invoke an allowlisted tool as the token's tenant only." });
}
