// Concord Local lens workspace binding — a lens (Code, ConKay, Writing…)
// bound to ONE granted workspace of ONE user, at a mode no wider than
// grant ∩ lens cap ∩ institution policy, with exec only when tier 2 +
// grant exec + lens allows + policy allows all hold.
//
// The binding is the routing authority: executorForBinding() returns a
// scoped wrapper that forces workspaceId to the bound grant, strips
// approval/spoofed routing fields, refuses tools the lens does not
// allow, and re-validates the live grant on every call. A binding for
// lens A can never serve lens B (the wrapper captures its lens and
// refuses if the stored binding changed under it). A stale binding
// (grant revoked/gone/device offline) is labelled stale and refuses —
// it is never silently rerouted to another grant or device.
//
// Persistence mirrors devices: records live in
// STATE.concordLocalBindings (server.js serialize/hydrate allowlist),
// sanitized on the way back in; the in-memory map is authoritative
// while running and mirrored best-effort into STATE.

import { effectivePolicy, GRANT_MODES, mergePolicyCaps } from "./policy.js";
import { orgPolicyCapsForUser } from "./orgs.js";
import { latestWatchSeq, watchEventsSince } from "./watch.js";
import { executorForUserGrant, tier1GrantsForUser } from "./tier1-relay.js";
import { executorForDeviceGrant, tier2GrantsForUser } from "./tier2-registry.js";

export const BINDING_TIERS = Object.freeze([2, 1, 0.5]);
export const TIER_LABELS = Object.freeze({
  2: "Tier 2 — paired device",
  1: "Tier 1 — browser folder grant",
  0.5: "Tier 0.5 — imported copies (not live)",
});
const ALL_TOOLS = ["file_read", "file_write", "code_execute", "data_analyze"];
const modeRank = (m) => GRANT_MODES.indexOf(m);
const minMode = (...modes) => modes.filter((m) => GRANT_MODES.includes(m))
  .sort((a, b) => modeRank(a) - modeRank(b))[0] ?? "read";
const fail = (status, code, error) => ({ ok: false, status, code, error });
const nowMs = (now) => (typeof now === "number" && Number.isFinite(now) ? now : Date.now());
const iso = (ms) => new Date(ms).toISOString();
const ANON_IDS = new Set(["anon", "anonymous", "guest"]);
const realUserId = (userId) => {
  if (userId == null) return null;
  const s = String(userId);
  return !s || ANON_IDS.has(s.toLowerCase()) ? null : s;
};

// ── Lens workspace needs registry ────────────────────────────────────
const BUILTIN_NEEDS = {
  code: {
    lensId: "code", label: "Code", maxMode: "read+write", execAllowed: true,
    tools: ["file_read", "file_write", "code_execute"],
    purpose: "Open a real repo: read/search the tree, propose edits as diffs, run allowlisted git/npm-test commands on a paired device.",
  },
  conkay_design: {
    lensId: "conkay_design", label: "ConKay", maxMode: "read+write", execAllowed: false,
    tools: ["file_read", "file_write"],
    purpose: "Write the Realization Package (text files) into a bound project folder as proposals; read datasheets back.",
  },
  conkay: {
    lensId: "conkay", label: "ConKay", maxMode: "read+write", execAllowed: false,
    tools: ["file_read", "file_write"],
    purpose: "Alias of conkay_design for surfaces that name the lens 'conkay'.",
  },
  analytics: {
    lensId: "analytics", label: "Analytics", maxMode: "read", execAllowed: false,
    tools: ["file_read", "data_analyze"],
    purpose: "Data analysis in place: CSV/JSON profiled on the device/browser, aggregates only return — raw rows never leave.",
  },
  classroom: {
    lensId: "classroom", label: "Classroom", maxMode: "read+write", execAllowed: false,
    tools: ["file_read", "file_write", "data_analyze"],
    purpose: "Assignment workspace: teacher pack installed as proposals into the student bound folder; submit is a hash-manifest receipt.",
  },
  "creative-writing": {
    lensId: "creative-writing", label: "Creative Writing", maxMode: "read+write", execAllowed: false,
    tools: ["file_read", "file_write"],
    purpose: "Manuscript in place: chapter .md files read from and proposed back to a bound folder.",
  },
};
const needs = new Map(Object.entries(BUILTIN_NEEDS).map(([k, v]) => [k, { ...v, tools: [...v.tools], builtin: true }]));

/**
 * Declare what a lens may do with a bound workspace. Built-in needs
 * cannot be widened by declaration; a custom lens may declare (and
 * re-declare) its own, capped to known tools and a valid mode. Exec
 * in a declaration only ever takes effect for tier-2 exec grants
 * under policy — declaring it grants nothing by itself.
 */
export function declareLensWorkspaceNeed(lensId, need = {}) {
  if (typeof lensId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(lensId)) {
    throw new Error("declareLensWorkspaceNeed: lensId must be a slug");
  }
  if (needs.get(lensId)?.builtin) {
    throw new Error(`declareLensWorkspaceNeed: "${lensId}" is a built-in lens need and cannot be redeclared`);
  }
  if (!GRANT_MODES.includes(need.maxMode)) {
    throw new Error(`declareLensWorkspaceNeed: maxMode must be one of ${GRANT_MODES.join("|")}`);
  }
  const tools = Array.isArray(need.tools) && need.tools.length
    ? [...new Set(need.tools.filter((t) => ALL_TOOLS.includes(t)))]
    : ["file_read", "file_write"];
  if (!tools.length) throw new Error("declareLensWorkspaceNeed: tools must include a known local tool");
  const execAllowed = need.execAllowed === true && tools.includes("code_execute");
  const record = {
    lensId,
    label: typeof need.label === "string" && need.label ? need.label.slice(0, 80) : lensId,
    maxMode: need.maxMode,
    execAllowed,
    tools: execAllowed ? tools : tools.filter((t) => t !== "code_execute"),
    purpose: typeof need.purpose === "string" ? need.purpose.slice(0, 300) : "",
    builtin: false,
  };
  needs.set(lensId, record);
  return { ...record, tools: [...record.tools] };
}

export function lensWorkspaceNeed(lensId) {
  const n = needs.get(String(lensId || ""));
  return n ? { ...n, tools: [...n.tools] } : null;
}

/** Registry snapshot for the picker UI: { lensId: need, … } */
export const LENS_WORKSPACE_NEEDS = new Proxy({}, {
  get(_t, prop) {
    if (prop === Symbol.toPrimitive || prop === "then") return undefined;
    const n = needs.get(String(prop));
    return n ? { ...n, tools: [...n.tools] } : undefined;
  },
  ownKeys: () => [...needs.keys()],
  getOwnPropertyDescriptor: (_t, prop) => (needs.has(String(prop))
    ? { enumerable: true, configurable: true, value: lensWorkspaceNeed(String(prop)) }
    : undefined),
  has: (_t, prop) => needs.has(String(prop)),
});
export function listLensWorkspaceNeeds() {
  return [...needs.values()].map((n) => ({ ...n, tools: [...n.tools] }));
}

// ── Grant/executor seams (real registries; tests inject mocks) ───────
const defaultDeps = {
  tier1Grants: (userId) => tier1GrantsForUser(userId),
  tier2Grants: (userId) => tier2GrantsForUser(userId),
  tier1Executor: (userId, workspaceId) => executorForUserGrant(userId, workspaceId),
  tier2Executor: (userId, deviceId, workspaceId) => executorForDeviceGrant(userId, deviceId, workspaceId),
  // Per-user policy: instance caps merged with the user's org caps
  // (most-restrictive-wins; orgs can only narrow, never loosen).
  policy: (userId) => mergePolicyCaps(effectivePolicy(), orgPolicyCapsForUser(userId), "org"),
};
let deps = { ...defaultDeps };
/** Test seam: mock grants/executors/policy. Pass null to restore. */
export function _setBindingDepsForTests(overrides) {
  deps = overrides ? { ...defaultDeps, ...overrides } : { ...defaultDeps };
}

/**
 * Grants this user can bind, normalized across tiers:
 * [{ tier, tierLabel, workspaceId, name, mode, exec, deviceId,
 *    deviceName, online, paused, blocked, source }]
 * Tier 1 grants announcing source:"imported-copy" are tier 0.5.
 */
export function availableGrantsForUser(userId) {
  const uid = realUserId(userId);
  if (!uid) return [];
  const out = [];
  for (const g of deps.tier1Grants(uid) || []) {
    const tier = g.source === "imported-copy" ? 0.5 : 1;
    out.push({
      tier, tierLabel: TIER_LABELS[tier], workspaceId: g.id, name: g.name,
      mode: g.mode, exec: false, deviceId: null, deviceName: null,
      online: true, paused: false, blocked: null,
      source: g.source ?? null,
    });
  }
  for (const g of deps.tier2Grants(uid) || []) {
    out.push({
      tier: 2, tierLabel: TIER_LABELS[2], workspaceId: g.id, name: g.name,
      mode: g.mode, exec: g.exec === true, deviceId: g.deviceId ?? null,
      deviceName: g.deviceName ?? null, online: g.online === true,
      paused: g.paused === true, blocked: g.blocked ?? null, source: null,
    });
  }
  return out;
}

function findGrant(userId, { tier, workspaceId, deviceId }) {
  return availableGrantsForUser(userId).find((g) =>
    g.tier === tier
    && g.workspaceId === String(workspaceId)
    && (tier !== 2 || !deviceId || g.deviceId === String(deviceId))) || null;
}

// ── Binding store ────────────────────────────────────────────────────
/** `${userId}\0${lensId}` → binding record */
const bindings = new Map();
const keyOf = (userId, lensId) => `${userId}\0${lensId}`;
let hydratedFrom = null;
const MAX_BINDINGS = 5000;

/** Validate one persisted binding (untrusted snapshot input). */
export function sanitizeBindingRecord(rec) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  const userId = realUserId(rec.userId);
  const lensId = typeof rec.lensId === "string" ? rec.lensId.slice(0, 64) : "";
  const workspaceId = typeof rec.workspaceId === "string" ? rec.workspaceId.slice(0, 80) : "";
  const tier = [2, 1, 0.5].includes(rec.tier) ? rec.tier : null;
  if (!userId || !lensId || !workspaceId || tier === null) return null;
  if (!GRANT_MODES.includes(rec.mode)) return null;
  const need = needs.get(lensId);
  return {
    userId,
    lensId,
    tier,
    workspaceId,
    deviceId: tier === 2 && typeof rec.deviceId === "string" && rec.deviceId
      ? rec.deviceId.slice(0, 80) : null,
    grantName: typeof rec.grantName === "string" ? rec.grantName.slice(0, 200) : "",
    // Re-cap on hydrate: a snapshot cannot widen a binding past the
    // lens cap, and exec survives only for exec-capable lenses on tier 2.
    mode: need ? minMode(rec.mode, need.maxMode) : rec.mode,
    exec: rec.exec === true && tier === 2 && need?.execAllowed === true,
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : null,
    updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : null,
  };
}
export function serializeBindings() {
  return [...bindings.values()].map((b) => ({ ...b }));
}
export function hydrateBindings(records) {
  let landed = 0;
  for (const rec of Array.isArray(records) ? records : []) {
    const clean = sanitizeBindingRecord(rec);
    if (!clean || bindings.size >= MAX_BINDINGS) continue;
    const k = keyOf(clean.userId, clean.lensId);
    if (!bindings.has(k)) { bindings.set(k, clean); landed += 1; }
  }
  return landed;
}
function stateStore() {
  const s = globalThis._concordSTATE;
  return s && typeof s === "object" ? s : null;
}
function hydrate() {
  const s = stateStore();
  if (!s || !Array.isArray(s.concordLocalBindings)) return;
  if (hydratedFrom === s.concordLocalBindings) return;
  hydratedFrom = s.concordLocalBindings;
  hydrateBindings(s.concordLocalBindings);
}
function persist() {
  const s = stateStore();
  if (!s) return;
  try {
    s.concordLocalBindings = serializeBindings();
    hydratedFrom = s.concordLocalBindings;
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      globalThis._concordSaveStateDebounced();
    }
  } catch { /* best effort — in-memory map stays authoritative */ }
}

// ── Status / listing ─────────────────────────────────────────────────
function enrich(binding) {
  const grant = findGrant(binding.userId, binding);
  const need = lensWorkspaceNeed(binding.lensId);
  const grantPresent = Boolean(grant);
  const presence = !grant ? "missing"
    : grant.blocked ? "blocked"
    : grant.paused ? "paused"
    : grant.online ? "present" : "offline";
  return {
    ...binding,
    tierLabel: TIER_LABELS[binding.tier],
    // Watch invalidation freshness: latest external-change seq for
    // the bound workspace (0 = none seen). Lens UIs compare against
    // the seq they last read at to label content stale.
    watchSeq: latestWatchSeq(binding.userId, binding.workspaceId, binding.deviceId),
    need,
    grantPresent,
    stale: !grantPresent,
    presence,
    ...(grantPresent ? {
      liveGrant: {
        name: grant.name, mode: grant.mode, exec: grant.exec,
        deviceId: grant.deviceId, deviceName: grant.deviceName,
        online: grant.online, paused: grant.paused, blocked: grant.blocked,
      },
      effectiveMode: minMode(binding.mode, grant.mode, need?.maxMode ?? "read", deps.policy(binding.userId).maxGrantMode),
      effectiveExec: binding.exec === true && binding.tier === 2 && grant.exec === true
        && need?.execAllowed === true && deps.policy(binding.userId).execAllowed === true,
    } : {
      effectiveMode: null,
      effectiveExec: false,
      staleReason: "The bound grant no longer exists for this user (revoked, ungranted, or the browser session ended). The binding is kept and labelled stale; it will not reroute to another folder.",
    }),
  };
}

export function bindingFor(userId, lensId) {
  const uid = realUserId(userId);
  if (!uid) return null;
  hydrate();
  const b = bindings.get(keyOf(uid, String(lensId || "")));
  return b ? enrich(b) : null;
}

export function listBindings({ userId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see lens workspace bindings.");
  hydrate();
  return {
    ok: true,
    needs: listLensWorkspaceNeeds(),
    bindings: [...bindings.values()].filter((b) => b.userId === uid).map(enrich),
    availableGrants: availableGrantsForUser(uid),
    policy: deps.policy(uid),
  };
}

export function bindingStatus({ userId, lensId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see lens workspace bindings.");
  const need = lensWorkspaceNeed(lensId);
  if (!need) return fail(404, "unknown_lens", `Lens "${lensId}" has no declared Concord Local workspace need.`);
  return { ok: true, lensId: need.lensId, need, binding: bindingFor(uid, need.lensId) };
}

// ── Bind / unbind ────────────────────────────────────────────────────
/**
 * Bind a lens to one of the caller's own grants. Validation order is
 * deliberate: auth → lens known → tier valid → grant actually exists
 * for THIS user (cross-user grant/device reads as not found) →
 * requested mode ≤ grant ∩ lens ∩ policy → exec only tier2 + grant
 * exec + lens + policy. Defaults: mode = the widest allowed,
 * exec = false unless explicitly requested.
 */
export function bindWorkspace({ userId, lensId, tier, workspaceId, grantId, deviceId, mode, exec, now } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to bind a lens workspace.");
  const need = lensWorkspaceNeed(lensId);
  if (!need) return fail(404, "unknown_lens", `Lens "${lensId}" has no declared Concord Local workspace need.`);
  const tierNum = typeof tier === "string" ? Number(tier) : tier;
  if (!BINDING_TIERS.includes(tierNum)) {
    return fail(400, "invalid_tier", "tier must be 2 (paired device), 1 (browser folder grant), or 0.5 (imported copies).");
  }
  const wsId = workspaceId ?? grantId;
  if (typeof wsId !== "string" || !wsId) {
    return fail(400, "workspace_required", "workspaceId (the grant id to bind) is required.");
  }
  const grant = findGrant(uid, { tier: tierNum, workspaceId: wsId, deviceId });
  if (!grant) {
    return fail(404, "grant_not_found", "No such workspace grant for your account at that tier/device. Grant the folder (Settings → Local files) or pair the device first.");
  }
  const policy = deps.policy(uid);
  const cap = minMode(grant.mode, need.maxMode, policy.maxGrantMode);
  let boundMode = cap;
  if (mode !== undefined && mode !== null) {
    if (!GRANT_MODES.includes(mode)) {
      return fail(400, "invalid_mode", `mode must be one of ${GRANT_MODES.join("|")}.`);
    }
    if (modeRank(mode) > modeRank(grant.mode)) {
      return fail(403, "mode_exceeds_grant", `Requested mode ${mode} exceeds the grant's mode ${grant.mode}. Widen the grant itself first.`);
    }
    if (modeRank(mode) > modeRank(need.maxMode)) {
      return fail(403, "mode_exceeds_lens", `Requested mode ${mode} exceeds what the ${need.label} lens may use (${need.maxMode}).`);
    }
    if (modeRank(mode) > modeRank(policy.maxGrantMode)) {
      return fail(403, "mode_exceeds_policy", `Requested mode ${mode} exceeds institution policy (${policy.maxGrantMode}).`);
    }
    boundMode = mode;
  }
  let boundExec = false;
  if (exec === true) {
    if (tierNum !== 2) {
      return fail(403, "exec_requires_tier2", "Running commands needs a paired device (Tier 2); browser folder grants and imported copies can never exec.");
    }
    if (!need.execAllowed) {
      return fail(403, "exec_not_allowed_for_lens", `The ${need.label} lens may not run commands in a bound workspace.`);
    }
    if (!grant.exec) {
      return fail(403, "exec_not_granted", "That workspace grant does not allow running commands. Enable exec for the workspace on the device first.");
    }
    if (!policy.execAllowed) {
      return fail(403, "exec_disabled_by_policy", "Institution policy forbids running commands through Concord Local on this instance.");
    }
    boundExec = true;
  } else if (exec !== undefined && exec !== null && typeof exec !== "boolean") {
    return fail(400, "invalid_exec", "exec must be a boolean when given.");
  }
  hydrate();
  const k = keyOf(uid, need.lensId);
  const prev = bindings.get(k);
  const t = iso(nowMs(now));
  const binding = {
    userId: uid,
    lensId: need.lensId,
    tier: tierNum,
    workspaceId: grant.workspaceId,
    deviceId: tierNum === 2 ? grant.deviceId : null,
    grantName: grant.name,
    mode: boundMode,
    exec: boundExec,
    createdAt: prev?.createdAt ?? t,
    updatedAt: t,
  };
  bindings.set(k, binding);
  persist();
  return { ok: true, binding: enrich(binding) };
}

export function unbindWorkspace({ userId, lensId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to unbind a lens workspace.");
  if (!lensWorkspaceNeed(lensId)) {
    return fail(404, "unknown_lens", `Lens "${lensId}" has no declared Concord Local workspace need.`);
  }
  hydrate();
  const removed = bindings.delete(keyOf(uid, String(lensId)));
  if (removed) persist();
  return { ok: true, lensId: String(lensId), removed };
}

// ── Scoped executor ──────────────────────────────────────────────────
const STRIP_INPUT_KEYS = [
  "approval", "approvedBy", "approval_token", "approvalToken", "actor",
  "userId", "lensId", "lens", "domain", "deviceId", "grantId",
  "workspace", "tier", "mode", "exec", "apply", "approved",
];

/**
 * The executor for one user+lens binding, or undefined when the lens
 * is not bound. The wrapper captures the binding identity: if the
 * stored binding is unbound/rebound, this wrapper refuses rather than
 * serving the new target, and it can never serve another lens.
 * file_write is always propose-only through here — applying needs the
 * person's approval on the device/browser under the grant.
 */
export function executorForBinding(userId, lensId) {
  const uid = realUserId(userId);
  if (!uid) return undefined;
  hydrate();
  const captured = bindings.get(keyOf(uid, String(lensId || "")));
  if (!captured) return undefined;
  const snapshot = { ...captured };
  const need = lensWorkspaceNeed(snapshot.lensId);

  const refuse = (tool, code, error) => Promise.resolve({
    ok: false, tool, code, error,
    binding: {
      lensId: snapshot.lensId, tier: snapshot.tier,
      tierLabel: TIER_LABELS[snapshot.tier], workspaceId: snapshot.workspaceId,
      deviceId: snapshot.deviceId, mode: snapshot.mode, exec: snapshot.exec,
    },
  });

  return {
    lensId: snapshot.lensId,
    tier: snapshot.tier,
    tierLabel: TIER_LABELS[snapshot.tier],
    workspaceId: snapshot.workspaceId,
    deviceId: snapshot.deviceId,
    mode: snapshot.mode,
    exec: snapshot.exec,
    async execute(tool, input, context) {
      // Binding identity: unbound/rebound under a live wrapper = refuse.
      hydrate();
      const current = bindings.get(keyOf(uid, snapshot.lensId));
      if (!current
        || current.workspaceId !== snapshot.workspaceId
        || current.deviceId !== snapshot.deviceId
        || current.tier !== snapshot.tier) {
        return refuse(tool, "binding_changed",
          "This lens workspace binding was removed or changed. Nothing was read, written, or run; re-bind the lens to continue.");
      }
      if (!need || !need.tools.includes(tool)) {
        return refuse(tool, "tool_not_allowed_for_lens",
          `The ${need?.label || snapshot.lensId} lens may not use ${tool} in a bound workspace. Nothing was read, written, or run.`);
      }
      // Live grant re-validation: stale/downgraded grants refuse or
      // narrow here, never reroute.
      const grant = findGrant(uid, snapshot);
      if (!grant) {
        return refuse(tool, "stale_binding",
          `The workspace bound to ${need.label} (${TIER_LABELS[snapshot.tier]}) no longer exists for your account. Nothing was read, written, or run; re-grant and re-bind — the binding will not reroute to another folder.`);
      }
      const policy = deps.policy(uid);
      const effectiveMode = minMode(current.mode, grant.mode, need.maxMode, policy.maxGrantMode);
      const effectiveExec = current.exec === true && snapshot.tier === 2
        && grant.exec === true && need.execAllowed && policy.execAllowed === true;

      if (tool === "code_execute" && !effectiveExec) {
        return refuse(tool, "exec_not_allowed",
          snapshot.tier !== 2
            ? `Running commands needs a paired device (Tier 2); this binding is ${TIER_LABELS[snapshot.tier]}. Nothing was run.`
            : "This binding does not allow running commands (lens, grant, binding, or institution policy). Nothing was run.");
      }
      if (tool === "file_write" && effectiveMode === "read") {
        return refuse(tool, "mode_read_only",
          `The workspace bound to ${need.label} is read-only at the effective mode (${effectiveMode}). Nothing was written or proposed.`);
      }
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        return refuse(tool, "bad_input", `${tool} through a lens binding needs a structured input object.`);
      }
      if (tool === "file_read" && !["list", "read", "search", "read-binary-open", "read-binary-chunk"].includes(input.op)) {
        return refuse(tool, "bad_input", "file_read op must be list|read|search|read-binary-open|read-binary-chunk.");
      }
      if (tool === "file_read" && input.op?.startsWith("read-binary") && snapshot.tier !== 2) {
        return refuse(tool, "binary_requires_tier2",
          "Binary read-back needs a paired device (Tier 2) with approval on the device; browser grants and imported copies refuse it honestly.");
      }
      if (tool === "data_analyze" && (typeof input.path !== "string" || !input.path)) {
        return refuse(tool, "bad_input", "data_analyze needs a workspace-relative path to a CSV/JSON file.");
      }
      if (tool === "file_write" && input.op !== undefined
        &&  !["propose", "write", "propose-patch", "apply-patch", "propose-binary-chunk", "write-binary"].includes(input.op)) {
        return refuse(tool, "bad_input", "file_write through a lens binding is propose-only (text/patch propose or binary chunk staging + approved write-binary).");
      }

      const clean = { ...input };
      for (const k of STRIP_INPUT_KEYS) delete clean[k];
      clean.workspaceId = snapshot.workspaceId; // forced, spoof-proof
      // Text writes are propose-only, always. Binary chunk staging is
      // inert (staged outside the workspace); write-binary still needs
      // the person's approval on the device before anything applies.
      // Patch apply through a binding becomes propose-patch: the
      // person approves the exact diff on the device/browser, the
      // binding never applies directly.
      if (tool === "file_write" && clean.op === "apply-patch") clean.op = "propose-patch";
      if (tool === "file_write" && !["propose-binary-chunk", "write-binary", "propose-patch"].includes(clean.op)) {
        clean.op = "propose";
      }

      const underlying = snapshot.tier === 2
        ? deps.tier2Executor(uid, snapshot.deviceId, snapshot.workspaceId)
        : deps.tier1Executor(uid, snapshot.workspaceId);
      if (!underlying || typeof underlying.execute !== "function") {
        return refuse(tool, "not_connected",
          `The bound workspace (${TIER_LABELS[snapshot.tier]}) is not connected right now. Nothing was read, written, or run.`);
      }
      // Context is server-built: caller context cannot smuggle routing
      // or approval identity into the device/browser call.
      const safeContext = {
        lensId: snapshot.lensId, tier: snapshot.tier,
        ...(typeof context === "string" && context ? { note: context.slice(0, 200) } : {}),
      };
      let result;
      try {
        result = await underlying.execute(tool, clean, safeContext);
      } catch (e) {
        return refuse(tool, "io_error", String(e?.message || e));
      }
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        return refuse(tool, "io_error", "The bound workspace returned a malformed result.");
      }
      return {
        ...result,
        ...(tool === "file_write" && result.ok && clean.op !== "write-binary"
          ? { proposed: true, applied: false } : {}),
        watchSeq: latestWatchSeq(uid, snapshot.workspaceId, snapshot.deviceId),
        binding: {
          lensId: snapshot.lensId, tier: snapshot.tier,
          tierLabel: TIER_LABELS[snapshot.tier],
          workspaceId: snapshot.workspaceId, deviceId: snapshot.deviceId,
          mode: current.mode, effectiveMode, exec: effectiveExec,
          grantName: grant.name,
        },
      };
    },
  };
}

/**
 * Watch invalidations for this user's bound lenses since `since` seq.
 * Events map to lenses through the user's own bindings only — an
 * event for an unbound workspace is reported unmapped, never guessed
 * into a lens. Tier 1 bindings have no watch channel (labelled).
 */
export function lensInvalidations({ userId, since = 0, lensId = null } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see workspace change invalidations.");
  hydrate();
  const mine = [...bindings.values()].filter((b) => b.userId === uid);
  const { seq, events } = watchEventsSince(uid, since);
  const invalidations = [];
  for (const e of events) {
    const mapped = mine.filter((b) => b.workspaceId === e.workspaceId
      && (!b.deviceId || !e.deviceId || b.deviceId === e.deviceId));
    if (!mapped.length) {
      if (!lensId) invalidations.push({ ...e, lensId: null, mapped: false });
      continue;
    }
    for (const b of mapped) {
      if (lensId && b.lensId !== lensId) continue;
      invalidations.push({ ...e, lensId: b.lensId, mapped: true });
    }
  }
  return {
    ok: true, seq, since: Number.isInteger(since) && since > 0 ? since : 0,
    invalidations,
    note: "External-change hints from paired-device file watch (path/kind/hash only, no content). Re-read before trusting cached lens content. Browser folder grants (Tier 1) have no watch channel.",
  };
}

/** Test seam: drop bindings + restore deps (never in production). */
export function _resetBindingsForTests() {
  bindings.clear();
  hydratedFrom = null;
  deps = { ...defaultDeps };
  for (const [k, v] of needs) if (!v.builtin) needs.delete(k);
}
