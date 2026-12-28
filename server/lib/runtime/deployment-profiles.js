// server/lib/runtime/deployment-profiles.js
//
// Deployment profiles — local / cloud-hybrid / air-gapped.
//
// CONCORD_AIRGAP=1 is the hard override: it forces the airgapped profile
// (cloudProviders:false, local-only worker allowlist) regardless of the
// saved profile, and the egress guard in lib/airgap.js enforces zero
// non-local egress for the whole process. reapplyDeploymentProfileOnBoot()
// is called from server.js after migrations so a saved profile's runtime
// effects (worker allowlist, autonomous gate, marathon default) survive a
// restart instead of silently reverting to process defaults.

import { getConfig, setConfig } from "./runtime-config.js";
import { isAirgapEnabled } from "../airgap.js";

export const PROFILES = Object.freeze({
  local: {
    id: "local",
    label: "Local-first",
    enforceAutonomous: false,
    workerAllowlist: "wr-mistral,wr-groq,wr-cerebras,oc-,ollama",
    marathonDefault: false,
    cloudProviders: false,
  },
  hybrid: {
    id: "hybrid",
    label: "Cloud hybrid",
    enforceAutonomous: true,
    workerAllowlist: "wr-groq,wr-mistral,wr-cerebras,wr-gemini,oc-,ollama",
    marathonDefault: true,
    cloudProviders: true,
  },
  airgapped: {
    id: "airgapped",
    label: "Air-gapped",
    enforceAutonomous: false,
    workerAllowlist: "oc-,ollama,local",
    marathonDefault: false,
    cloudProviders: false,
  },
});

export function getActiveProfile(db) {
  if (isAirgapEnabled()) return PROFILES.airgapped;
  const id = getConfig(db, "deployment.profile", null)
    || process.env.CONCORD_DEPLOYMENT_PROFILE
    || "local";
  return PROFILES[id] || PROFILES.local;
}

export function applyDeploymentProfile(db, profileId = "local") {
  // Under air-gap the profile is not operator-negotiable: applying any
  // other profile would re-enable cloud workers against the kill-switch.
  const effectiveId = isAirgapEnabled() ? "airgapped" : profileId;
  const profile = PROFILES[effectiveId];
  if (!profile) return { ok: false, reason: "unknown_profile", profileId };

  setConfig(db, "deployment.profile", effectiveId);
  setConfig(db, "auth_gate.enforce_autonomous", profile.enforceAutonomous);
  setConfig(db, "mission.marathon_default", profile.marathonDefault);
  setConfig(db, "deployment.cloud_providers", profile.cloudProviders);

  if (profile.workerAllowlist) {
    process.env.CONCORD_DILA_WORKER_ALLOWLIST = profile.workerAllowlist;
  }

  return { ok: true, profile, ...(effectiveId !== profileId ? { forced: "airgap" } : {}) };
}

/**
 * Boot hook: re-apply the saved deployment profile (or the forced
 * airgapped profile under CONCORD_AIRGAP=1) so its runtime effects are
 * live in this process. Safe with a null db (JSON-fallback deploys): the
 * env-side effects still apply.
 */
export function reapplyDeploymentProfileOnBoot(db) {
  const active = getActiveProfile(db);
  return applyDeploymentProfile(db, active.id);
}

export function profileSummary(db) {
  const active = getActiveProfile(db);
  return {
    ok: true,
    profile: active.id,
    label: active.label,
    enforceAutonomous: active.enforceAutonomous,
    marathonDefault: active.marathonDefault,
    cloudProviders: active.cloudProviders,
    airgap: isAirgapEnabled(),
  };
}
