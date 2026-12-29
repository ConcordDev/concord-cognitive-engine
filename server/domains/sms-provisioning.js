// server/domains/sms-provisioning.js — status + dry-run planning only.
// Live provisioning/sending stays behind SMS_PROVISIONING_ENABLED and
// operator credentials; this surface never enables it.
import { smsConfig, provisionNumber, buildBrandRegistration,
  buildCampaignRegistration } from "../lib/sms-provisioning.js";
import { actorId, guardAnonWrites, isAdmin } from "../lib/lens-authz.js";

export default function registerSmsProvisioning(register) {
  register = guardAnonWrites(register);
  register("sms_provisioning", "status", (ctx) => {
    if (!actorId(ctx)) return { ok: false, reason: "auth_required" };
    const cfg = smsConfig();
    return { ok: true, provider: cfg.provider, configured: cfg.configured,
      enabled: cfg.enabled, missing: cfg.missing };
  }, { note: "SMS provider config status (names only, never values)." });
  register("sms_provisioning", "plan-number", async (ctx, _a, params = {}) => {
    if (!isAdmin(ctx)) return { ok: false, reason: "admin_required" };
    // env override forces dry-run regardless of process env.
    return provisionNumber({ env: { ...process.env, SMS_PROVISIONING_ENABLED: "false" },
      areaCode: params.areaCode, country: params.country });
  }, { note: "Dry-run number provisioning plan (admin, never live here)." });
  register("sms_provisioning", "validate-brand", (ctx, _a, params = {}) => {
    if (!actorId(ctx)) return { ok: false, reason: "auth_required" };
    const r = buildBrandRegistration(params);
    return r.ok ? { ok: true, valid: true } : { ok: false, errors: r.errors };
  }, { note: "Validate an A2P brand payload shape; nothing submitted/stored." });
  register("sms_provisioning", "validate-campaign", (ctx, _a, params = {}) => {
    if (!actorId(ctx)) return { ok: false, reason: "auth_required" };
    return buildCampaignRegistration(params);
  }, { note: "Validate an A2P campaign payload; nothing submitted." });
}
