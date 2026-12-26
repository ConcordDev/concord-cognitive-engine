// server/lib/sovereignty-record.js
//
// The ONE sovereignty record, and the audit derived from the SAME
// enforcement record the monitor displays.
//
// Why this module exists (Pair 2 Batch 1, Lock repair set F1 + F3):
//
// F1 — the sovereignty routes (setup / preferences / status / chat
// resolve) read and wrote the record on the AUTH.users in-memory map.
// Under the database-backed server that map is never loaded
// (loadAuthData skips when the DB is present; AuthDB keeps accounts in
// SQLite), so every pre-existing account missed the map: setup and
// preferences returned 404 ("User not found") and status silently
// served defaults. The platform's persisted per-user record is
// STATE.users — the substrate export already read sovereignty from
// there and found nothing, because nothing ever wrote it there. The
// record now lives on STATE.users (created on first write), with the
// legacy AUTH.users object honoured as a read fallback and kept in
// step as a write mirror when present.
//
// F3 — POST /api/sovereignty/audit called runMacro("audit", "run"),
// but the audit domain registers no "run" action, so every audit fell
// into the route's catch branch: four hardcoded environment probes
// (ENCRYPTION_KEY env var, llmDefault setting, ...). The monitor
// meanwhile displays the ethos invariant record. Two different
// records, two different verdicts, one lens: "Audit failed
// (cloud_opt_in, encryption_at_rest)" beside "9/9 enforced, 100%".
// The audit now derives its checks FROM the ethos invariant list —
// the monitor's own source — so an audit disagreeing with its
// monitor is not a state this code can render. Whether the ethos
// constants themselves tell the truth stays the founder-visible
// question it always was (§8 Q1); this repair is the agreement.

export const SOVEREIGNTY_DEFAULTS = Object.freeze({
  mode: null,
  selectedDomains: [],
  globalAssistConsent: "ask",
  setupCompleted: false,
});

// The lock threshold the lens displays (subtitle, gauge marker,
// "70% min" scale). Stated here once so the machine-readable status
// (lock.status) quotes the same number the surface shows.
export const SOVEREIGNTY_LOCK_THRESHOLD_PCT = 70;

function freshDefaults() {
  return { ...SOVEREIGNTY_DEFAULTS, selectedDomains: [] };
}

/**
 * Read a user's sovereignty record.
 * Order: the persisted platform record (STATE.users) -> the legacy
 * auth-map record -> defaults. Never throws; a missing user is a
 * defaults read, not an error (existence is the routes' AuthDB check).
 */
export function readSovereignty(state, authUsers, userId) {
  if (!userId) return freshDefaults();
  const platformUser = state?.users?.get?.(userId);
  if (platformUser?.sovereignty) return platformUser.sovereignty;
  const legacyUser = authUsers?.get?.(userId);
  if (legacyUser?.sovereignty) return legacyUser.sovereignty;
  return freshDefaults();
}

/**
 * Write a user's sovereignty record onto the persisted platform
 * record, creating the STATE.users entry when absent, and mirror it
 * onto the legacy auth-map object when one is present. Returns the
 * record written. Persistence itself is the caller's saveState call,
 * the same as every other STATE mutation.
 */
export function writeSovereignty(state, authUsers, userId, record) {
  if (!state?.users || typeof state.users.set !== "function") {
    throw new Error("sovereignty store unavailable");
  }
  let platformUser = state.users.get(userId);
  if (!platformUser) {
    platformUser = { id: userId };
    state.users.set(userId, platformUser);
  }
  platformUser.sovereignty = record;
  const legacyUser = authUsers?.get?.(userId);
  if (legacyUser) legacyUser.sovereignty = record;
  return record;
}

/**
 * The audit's checks, derived from the ethos invariant list — the
 * exact array GET /api/sovereignty/status serves the monitor. Each
 * invariant becomes one check named by the invariant's own name, so
 * a failed audit names the same invariants the monitor shows as
 * violated, and a fully-enforced record passes whole.
 */
// The two ethos lines that are only true while the shared AI runs locally.
export const LOCAL_ONLY_INVARIANTS = Object.freeze(["LOCAL_FIRST_DEFAULT", "CLOUD_LLM_OPT_IN_ONLY"]);
const CLOUD_NOTE = "Not in effect right now: Concord's shared AI runs on a cloud model from an outside provider, so what you send it leaves Concord's servers. This turns back on when the shared AI runs locally again.";

/**
 * Lock used to show every ethos line as "enforced" by construction. The two
 * local-only lines are false while the shared AI runs in the cloud, so they
 * read "warning" with the plain reason instead.
 */
export function withCloudTruth(invariants, sharedAiInCloud) {
  const list = Array.isArray(invariants) ? invariants : [];
  if (!sharedAiInCloud) return list;
  return list.map((inv) => (LOCAL_ONLY_INVARIANTS.includes(inv?.name) ? { ...inv, status: "warning", description: CLOUD_NOTE } : inv));
}

export function auditChecksFromInvariants(invariants) {
  const list = Array.isArray(invariants) ? invariants : [];
  return list.map((inv) => ({
    name: String(inv?.name || inv?.id || "invariant").toLowerCase(),
    passed: inv?.status === "enforced",
    detail: inv?.description || inv?.name || "",
  }));
}

/**
 * The machine-readable Lock status the Ask reaches for (lock.status):
 * the lens's own displayed numbers, from the same invariant list.
 */
export function lockStatusSummary(invariants, sovereignty) {
  const list = Array.isArray(invariants) ? invariants : [];
  const enforced = list.filter((i) => i?.status === "enforced").length;
  const warning = list.filter((i) => i?.status === "warning").length;
  const violated = list.filter((i) => i?.status === "violated").length;
  const total = list.length;
  const enforcementRatePct = total > 0 ? Math.round((enforced / total) * 100) : 0;
  return {
    totalInvariants: total,
    enforced,
    warning,
    violated,
    enforcementRatePct,
    lockThresholdPct: SOVEREIGNTY_LOCK_THRESHOLD_PCT,
    aboveThreshold: enforcementRatePct >= SOVEREIGNTY_LOCK_THRESHOLD_PCT,
    mode: sovereignty?.mode ?? null,
    globalAssistConsent: sovereignty?.globalAssistConsent || "ask",
    setupCompleted: Boolean(sovereignty?.setupCompleted),
  };
}
