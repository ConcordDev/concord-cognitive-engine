// Concord Local institution (schools) policy — server-side caps.
//
// DESIGN §7: on an institution instance an admin caps what Concord
// Local may ever do — max grant mode (e.g. read+propose only), exec
// forbidden, pairing disabled, workspace-root allow/deny lists — and
// student data stays on device/institution. Policy is instance-wide
// (the institution runs its own Concord instance); per-org policy is a
// later refinement, not faked here.
//
// Two config layers, merged most-restrictive-wins:
//   1. Deploy-time env caps (institution IT, cannot be loosened in UI):
//      CONCORD_LOCAL_MAX_GRANT_MODE=read|read+propose|read+write
//      CONCORD_LOCAL_EXEC_ALLOWED=0|1
//      CONCORD_LOCAL_PAIRING_ALLOWED=0|1
//   2. Admin config in STATE.concordLocalPolicy, set via
//      PUT /api/local/policy (owner/admin role only), persisted in the
//      STATE snapshot (server.js _serializeState/_hydrateState).
//
// Enforcement is server-side at every seam that could widen access:
// pairing start/claim (pairingAllowed), heartbeat grant intake (mode
// downgraded to the cap, exec stripped, root-noncompliant grants
// dropped — the capped set is what the registry stores, so executor
// selection and catalog honesty inherit it), Tier 1 grant announce
// (same mode cap), and phone-approval creation (exec/write kinds the
// policy forbids cannot even queue). The daemon ALSO enforces locally
// (Lane B reads `policy` from heartbeat/claim responses); server caps
// are the floor if a daemon is old or lying — a lying daemon can only
// lie about its own user's files, and the capped registry never queues
// a call the policy forbids.
//
// Workspace roots: daemon public grants historically carry no local
// path (privacy). A grant MAY carry `root` (absolute path); when a
// root allowlist is set, a grant without a root cannot prove
// compliance and is dropped from the effective set with a named
// violation — fail closed, never silently trusted. Denylist matches
// root-or-name. Matching is prefix-on-path-segment for roots,
// exact-or-prefix for names; case-insensitive on Windows-style paths
// is the daemon's local concern, server matching is literal.

export const GRANT_MODES = ["read", "read+propose", "read+write"];
const modeRank = (m) => GRANT_MODES.indexOf(m);

export const DEFAULT_POLICY = Object.freeze({
  maxGrantMode: "read+write",
  execAllowed: true,
  pairingAllowed: true,
  printersAllowed: true,
  workspaceRoots: Object.freeze({ mode: "any", roots: Object.freeze([]) }),
});

function envPolicy() {
  // Fail closed on unrecognized spellings: institution IT setting
  // CONCORD_LOCAL_EXEC_ALLOWED=false or MAX_GRANT_MODE=read-only means
  // "restrict" — silently ignoring the typo would fail OPEN.
  const out = {};
  const max = process.env.CONCORD_LOCAL_MAX_GRANT_MODE;
  if (max !== undefined && max !== "") {
    out.maxGrantMode = GRANT_MODES.includes(max) ? max : "read";
  }
  for (const [envKey, key] of [
    ["CONCORD_LOCAL_EXEC_ALLOWED", "execAllowed"],
    ["CONCORD_LOCAL_PAIRING_ALLOWED", "pairingAllowed"],
    ["CONCORD_LOCAL_PRINTERS_ALLOWED", "printersAllowed"],
  ]) {
    const v = process.env[envKey];
    if (v === undefined || v === "") continue;
    if (["1", "true", "yes", "on"].includes(String(v).toLowerCase())) continue; // explicit allow = no cap
    out[key] = false; // "0"/"false"/"no"/anything else restricts
  }
  return out;
}

function stateStore() {
  const s = globalThis._concordSTATE;
  return s && typeof s === "object" ? s : null;
}

/** Validate/normalize an admin-supplied policy patch. Throws on junk. */
export function sanitizePolicy(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("policy must be an object");
  }
  const out = {};
  if (raw.maxGrantMode !== undefined) {
    if (!GRANT_MODES.includes(raw.maxGrantMode)) throw new Error(`maxGrantMode must be one of ${GRANT_MODES.join("|")}`);
    out.maxGrantMode = raw.maxGrantMode;
  }
  for (const k of ["execAllowed", "pairingAllowed", "printersAllowed"]) {
    if (raw[k] !== undefined) {
      if (typeof raw[k] !== "boolean") throw new Error(`${k} must be a boolean`);
      out[k] = raw[k];
    }
  }
  if (raw.workspaceRoots !== undefined) {
    const wr = raw.workspaceRoots;
    if (!wr || typeof wr !== "object" || Array.isArray(wr)) throw new Error("workspaceRoots must be an object");
    if (!["any", "allowlist", "denylist"].includes(wr.mode)) throw new Error("workspaceRoots.mode must be any|allowlist|denylist");
    const roots = Array.isArray(wr.roots) ? wr.roots : [];
    if (roots.length > 64) throw new Error("workspaceRoots.roots is capped at 64 entries");
    const clean = [];
    for (const r of roots) {
      if (typeof r !== "string" || !r.trim() || r.length > 500) throw new Error("workspaceRoots.roots entries must be non-empty strings ≤500 chars");
      clean.push(r.trim());
    }
    out.workspaceRoots = { mode: wr.mode, roots: clean };
  }
  return out;
}

/** The effective policy: defaults ← admin config ← env hard caps. */
export function effectivePolicy() {
  const stored = stateStore()?.concordLocalPolicy;
  const admin = stored && typeof stored === "object" ? stored : {};
  const env = envPolicy();
  const pickMode = [DEFAULT_POLICY.maxGrantMode, admin.maxGrantMode, env.maxGrantMode]
    .filter((m) => GRANT_MODES.includes(m))
    .sort((a, b) => modeRank(a) - modeRank(b))[0];
  return {
    maxGrantMode: pickMode,
    execAllowed: DEFAULT_POLICY.execAllowed && admin.execAllowed !== false && env.execAllowed !== false,
    pairingAllowed: DEFAULT_POLICY.pairingAllowed && admin.pairingAllowed !== false && env.pairingAllowed !== false,
    printersAllowed: DEFAULT_POLICY.printersAllowed && admin.printersAllowed !== false && env.printersAllowed !== false,
    workspaceRoots: admin.workspaceRoots && ["any", "allowlist", "denylist"].includes(admin.workspaceRoots.mode)
      ? { mode: admin.workspaceRoots.mode, roots: Array.isArray(admin.workspaceRoots.roots) ? [...admin.workspaceRoots.roots] : [] }
      : { mode: "any", roots: [] },
    updatedBy: admin.updatedBy ?? null,
    updatedAt: admin.updatedAt ?? null,
    envCapped: Object.keys(env).length > 0,
  };
}

/** Admin write. Caller (route) checks owner/admin role first. */
export function setPolicy({ patch, updatedBy, now } = {}) {
  const clean = sanitizePolicy(patch);
  const s = stateStore();
  const prev = s?.concordLocalPolicy && typeof s.concordLocalPolicy === "object" ? s.concordLocalPolicy : {};
  const next = {
    ...prev,
    ...clean,
    updatedBy: updatedBy ? String(updatedBy) : null,
    updatedAt: new Date(typeof now === "number" ? now : Date.now()).toISOString(),
  };
  if (s) {
    s.concordLocalPolicy = next;
    if (typeof globalThis._concordSaveStateDebounced === "function") globalThis._concordSaveStateDebounced();
  }
  return { ok: true, policy: effectivePolicy(), persisted: Boolean(s) };
}

const normPath = (p) => {
  // Resolve . / .. segments lexically so "/school/allowed/../etc" cannot
  // prefix-match the allowlist, and compare Windows-style paths
  // case-insensitively so a denylist cannot be dodged by case.
  const raw = String(p).replace(/\\/g, "/");
  const drive = /^[A-Za-z]:/.test(raw);
  const parts = [];
  for (const seg of raw.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") { parts.pop(); continue; }
    parts.push(seg);
  }
  const joined = `${raw.startsWith("/") ? "/" : ""}${parts.join("/")}`;
  return drive ? joined.toLowerCase() : joined;
};
function rootMatches(candidate, entry) {
  const c = normPath(candidate);
  const e = normPath(entry);
  return c === e || c.startsWith(`${e}/`);
}

/**
 * Root-policy verdict for one grant. Returns null when compliant, or
 * a violation code. Allowlist + no root on the grant = unprovable =
 * violation (fail closed).
 */
export function rootViolation(grant, policy = effectivePolicy()) {
  const { mode, roots } = policy.workspaceRoots;
  if (mode === "any" || roots.length === 0) return null;
  const root = typeof grant?.root === "string" && grant.root ? grant.root : null;
  const name = typeof grant?.name === "string" ? grant.name : "";
  if (mode === "allowlist") {
    if (!root) return "root_unproven";
    return roots.some((e) => rootMatches(root, e)) ? null : "root_not_allowed";
  }
  // denylist: match root when present, else the workspace name.
  const candidate = root || name;
  return candidate && roots.some((e) => rootMatches(candidate, e) || candidate === e) ? "root_denied" : null;
}

/**
 * Cap a grant list to policy. Returns { grants, violations } — grants
 * is the effective set (mode downgraded, exec stripped, root
 * violators dropped); violations names every change so heartbeat
 * responses / UI can say exactly what policy did, never silently.
 */
export function capGrants(grants, policy = effectivePolicy()) {
  const out = [];
  const violations = [];
  for (const g of Array.isArray(grants) ? grants : []) {
    const violation = rootViolation(g, policy);
    if (violation) {
      violations.push({ grantId: g.id ?? null, name: g.name ?? null, code: violation });
      continue;
    }
    const capped = { ...g };
    if (modeRank(capped.mode) > modeRank(policy.maxGrantMode)) {
      violations.push({ grantId: g.id ?? null, name: g.name ?? null, code: "mode_capped", from: capped.mode, to: policy.maxGrantMode });
      capped.mode = policy.maxGrantMode;
    }
    if (capped.exec === true && !policy.execAllowed) {
      violations.push({ grantId: g.id ?? null, name: g.name ?? null, code: "exec_stripped" });
      capped.exec = false;
    }
    out.push(capped);
  }
  return { grants: out, violations };
}

/** May this approval kind even queue under policy? */
export function approvalKindAllowed(kind, policy = effectivePolicy()) {
  if (kind === "code_execute") return policy.execAllowed;
  if (kind === "file_write") return modeRank(policy.maxGrantMode) >= modeRank("read+write");
  // Binary read-back is read-class: a mode cap never forbids reading
  // what the grant already exposes; the approval itself is the gate.
  if (kind === "file_read_binary") return true;
  if (kind === "printer_print") return policy.printersAllowed !== false;
  return false;
}

/**
 * Merge restrict-only caps (org policy) into an effective policy.
 * Caps can only narrow: mode takes the minimum, booleans AND.
 * Returns a new policy object labelled with the cap source.
 */
export function mergePolicyCaps(policy, caps, source = "org") {
  if (!caps || typeof caps !== "object") return policy;
  const out = { ...policy };
  if (GRANT_MODES.includes(caps.maxGrantMode)
    && modeRank(caps.maxGrantMode) < modeRank(out.maxGrantMode)) {
    out.maxGrantMode = caps.maxGrantMode;
    out.cappedBy = source;
  }
  if (caps.execAllowed === false && out.execAllowed) { out.execAllowed = false; out.cappedBy = source; }
  if (caps.pairingAllowed === false && out.pairingAllowed) { out.pairingAllowed = false; out.cappedBy = source; }
  if (caps.printersAllowed === false && out.printersAllowed) { out.printersAllowed = false; out.cappedBy = source; }
  return out;
}
