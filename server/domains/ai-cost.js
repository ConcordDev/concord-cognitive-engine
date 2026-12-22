// server/domains/ai-cost.js
//
// Admin surface for the AI cost controls (lib/ai-cost-settings.js). The
// settings live in the database, so a change here applies on the next check
// in every process, with no deploy. Admin/owner only: checked here, since
// this domain is not in the server.js ACL matrix.
//
//   ai_cost.settings      every setting with its effective value and default
//   ai_cost.set_setting   { key, value } -> stored, or refused (unknown key / invalid value)
//   ai_cost.status        the effective caps (and where each number came from) and today's use
//   ai_cost.allowance_usage  the daily AI allowance: pools, biggest users and features today

import { listSettings, setSetting, isPrivilegedActor } from "../lib/ai-cost-settings.js";
import { idleCapStatus } from "../lib/idle-budget.js";
import { freeBrainStatus } from "../lib/free-brain-budget.js";
import { aiAllowanceUsage } from "../lib/ai-allowance.js";

const denied = { ok: false, error: "admin_only" };

export default function registerAiCostActions(registerLensAction) {
  registerLensAction("ai_cost", "settings", async (ctx) => {
    if (!isPrivilegedActor(ctx)) return denied;
    return { ok: true, result: { settings: listSettings(ctx?.db) } };
  });

  registerLensAction("ai_cost", "set_setting", async (ctx, _artifact, params = {}) => {
    if (!isPrivilegedActor(ctx)) return denied;
    const r = setSetting(ctx?.db, String(params.key || ""), params.value, ctx?.actor?.userId || null);
    return r.ok ? { ok: true, result: r } : { ok: false, error: r.reason };
  });

  registerLensAction("ai_cost", "status", async (ctx) => {
    if (!isPrivilegedActor(ctx)) return denied;
    return { ok: true, result: { citizenIdle: idleCapStatus(ctx?.db), consciousFree: freeBrainStatus(ctx?.db) } };
  });

  registerLensAction("ai_cost", "allowance_usage", async (ctx) => {
    if (!isPrivilegedActor(ctx)) return denied;
    try { return { ok: true, result: aiAllowanceUsage(ctx?.db) }; } catch { return { ok: false, error: "ai_allowance_unavailable" }; }
  });

}
