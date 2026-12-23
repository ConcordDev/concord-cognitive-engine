// Concord Local workspace packs — a publishable, forkable bundle of
// text files (templates) + lens binding declarations + solver chains
// (data only) that installs into a bound workspace as proposals.
//
// Honesty rules, enforced here and re-enforced on hydrate:
//   - Auth required; anonymous publish/read/fork/install is refused.
//   - Price is 0, always, for now: price > 0 is refused `money_off`
//     while CONCORD_MONEY_LIVE != "1", and `paid_packs_not_supported`
//     when it is — paid packs are not wired, fees are untouched, and
//     no pack can mint a priced DTU through this module.
//   - Files validate through package.js (never-list, traversal,
//     duplicates, text-only, caps) PLUS an executable/hook refusal:
//     a pack must not plant binaries, scripts, or git hooks into a
//     granted folder.
//   - lensBindings name lenses that exist in the bindings registry,
//     mode is capped at the lens's maxMode, and exec:true is refused
//     outright — a pack can never widen exec; that stays grant ∩ lens
//     ∩ policy at bind time.
//   - solverChains are stored as capped JSON data, never executed
//     here and never carrying functions.
//   - Install is propose-only (applied:false) through the caller's
//     own lens binding; no binding is an honest refusal, never a
//     silent reroute. Private packs read as not-found to non-owners.
//
// Persistence mirrors bindings: STATE.concordLocalPacks (server.js
// serialize/hydrate allowlist), sanitized on the way back in — a
// snapshot record with price > 0 or a never-listed/executable path
// is refused whole, not repaired into a different pack.

import crypto from "node:crypto";
import { executorForBinding, lensWorkspaceNeed } from "./bindings.js";
import { GRANT_MODES } from "./policy.js";
import { proposePackage, validatePackage } from "./package.js";
import { isOrgMember } from "./orgs.js";

export const PACK_LIMITS = Object.freeze({
  maxLensBindings: 20,
  maxSolverChains: 20,
  maxSolverSteps: 50,
  maxSolverChainsBytes: 64 * 1024,
  maxDocsChars: 32 * 1024,
  maxDescriptionChars: 2000,
  maxPacks: 5000,
});

const fail = (status, code, error, extra = {}) => ({ ok: false, status, code, error, ...extra });
const nowMs = (now) => (typeof now === "number" && Number.isFinite(now) ? now : Date.now());
const iso = (ms) => new Date(ms).toISOString();
const ANON_IDS = new Set(["anon", "anonymous", "guest"]);
const realUserId = (userId) => {
  if (userId == null) return null;
  const s = String(userId);
  return !s || ANON_IDS.has(s.toLowerCase()) ? null : s;
};
const modeRank = (m) => GRANT_MODES.indexOf(m);
const sha256Hex = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

/** Deterministic JSON (sorted keys) for manifest/receipt hashing. */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

// Executable / hook paths a pack may never carry, on top of the
// package never-list. Extension check is case-insensitive and looks
// at the final extension only ("notes.exe.md" is a markdown file).
const EXECUTABLE_EXTS = new Set([
  ".exe", ".dll", ".so", ".dylib", ".sh", ".bat", ".cmd", ".ps1",
  ".msi", ".com", ".scr", ".jar",
]);
export function isExecutablePackPath(relPath) {
  const segments = String(relPath).split(/[\\/]+/).filter(Boolean)
    .map((s) => s.toLowerCase());
  for (let i = 0; i + 1 < segments.length; i += 1) {
    if (segments[i] === ".git" && segments[i + 1] === "hooks") return true;
  }
  const base = segments[segments.length - 1] ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && EXECUTABLE_EXTS.has(base.slice(dot));
}

// ── Deps seam (real binding executor + env money flag; tests mock) ──
const defaultDeps = {
  executorForBinding: (userId, lensId) => executorForBinding(userId, lensId),
  moneyLive: () => process.env.CONCORD_MONEY_LIVE === "1",
};
let deps = { ...defaultDeps };
/** Test seam: mock executor/money flag. Pass null to restore. */
export function _setPackDepsForTests(overrides) {
  deps = overrides ? { ...defaultDeps, ...overrides } : { ...defaultDeps };
}

// ── Manifest validation ──────────────────────────────────────────────
function rawFilePaths(input) {
  const collect = (files) => {
    if (Array.isArray(files)) {
      return files.map((f) => (f && typeof f === "object" ? f.path : undefined));
    }
    if (files && typeof files === "object") return Object.keys(files);
    return [];
  };
  return [...collect(input?.files), ...collect(input?.templates)];
}
function mergeFilesInput(input) {
  const asArray = (files) => {
    if (Array.isArray(files)) return files;
    if (files && typeof files === "object") {
      return Object.entries(files).map(([path, content]) => ({ path, content }));
    }
    return [];
  };
  if (input?.files == null && input?.templates == null) return undefined;
  return [...asArray(input.files), ...asArray(input.templates)];
}

function validateSolverChains(raw, errors) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    errors.push({ path: null, code: "invalid_solver_chains", error: "solverChains must be an array" });
    return [];
  }
  if (raw.length > PACK_LIMITS.maxSolverChains) {
    errors.push({ path: null, code: "too_many_solver_chains", error: `solverChains is capped at ${PACK_LIMITS.maxSolverChains}` });
  }
  const chains = [];
  for (const chain of raw.slice(0, PACK_LIMITS.maxSolverChains)) {
    if (!chain || typeof chain !== "object" || Array.isArray(chain)) {
      errors.push({ path: null, code: "invalid_solver_chain", error: "each solver chain must be an object {name, steps}" });
      continue;
    }
    const name = typeof chain.name === "string" && chain.name.trim()
      ? chain.name.trim().slice(0, 120) : null;
    if (!name) {
      errors.push({ path: null, code: "invalid_solver_chain", error: "each solver chain needs a name" });
      continue;
    }
    if (!Array.isArray(chain.steps)) {
      errors.push({ path: null, code: "invalid_solver_chain", error: `solver chain "${name}" needs a steps array` });
      continue;
    }
    if (chain.steps.length > PACK_LIMITS.maxSolverSteps) {
      errors.push({ path: null, code: "too_many_solver_steps", error: `solver chain "${name}" is capped at ${PACK_LIMITS.maxSolverSteps} steps` });
      continue;
    }
    // Data only: functions/symbols/bigints/undefined anywhere in the
    // steps refuse the chain — chains are stored, never executed here.
    let serializable = true;
    const walk = (v) => {
      if (v === null) return;
      const t = typeof v;
      if (t === "string" || t === "boolean") return;
      if (t === "number") { if (!Number.isFinite(v)) serializable = false; return; }
      if (Array.isArray(v)) { v.forEach(walk); return; }
      if (t === "object") { Object.values(v).forEach(walk); return; }
      serializable = false;
    };
    walk(chain.steps);
    if (!serializable) {
      errors.push({ path: null, code: "solver_chain_not_data", error: `solver chain "${name}" must be plain JSON data (no functions or non-finite numbers)` });
      continue;
    }
    chains.push({ name, steps: JSON.parse(JSON.stringify(chain.steps)) });
  }
  if (Buffer.byteLength(JSON.stringify(chains), "utf8") > PACK_LIMITS.maxSolverChainsBytes) {
    errors.push({ path: null, code: "solver_chains_too_large", error: `solverChains total is capped at ${PACK_LIMITS.maxSolverChainsBytes} bytes` });
  }
  return chains;
}

function validateLensBindings(raw, errors) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    errors.push({ path: null, code: "invalid_lens_bindings", error: "lensBindings must be an array" });
    return [];
  }
  if (raw.length > PACK_LIMITS.maxLensBindings) {
    errors.push({ path: null, code: "too_many_lens_bindings", error: `lensBindings is capped at ${PACK_LIMITS.maxLensBindings}` });
  }
  const out = [];
  const seen = new Set();
  for (const entry of raw.slice(0, PACK_LIMITS.maxLensBindings)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push({ path: null, code: "invalid_lens_binding", error: "each lensBinding must be an object {lensId, mode}" });
      continue;
    }
    if (entry.exec === true) {
      errors.push({ path: null, code: "exec_not_allowed_in_pack", error: "packs cannot widen exec; exec stays grant ∩ lens ∩ policy at bind time" });
      continue;
    }
    if (entry.exec !== undefined && entry.exec !== null && typeof entry.exec !== "boolean") {
      errors.push({ path: null, code: "invalid_lens_binding", error: "lensBinding exec must be a boolean when given" });
      continue;
    }
    const need = lensWorkspaceNeed(entry.lensId);
    if (!need) {
      errors.push({ path: null, code: "unknown_lens", error: `Lens "${entry.lensId}" has no declared Concord Local workspace need.` });
      continue;
    }
    if (seen.has(need.lensId)) {
      errors.push({ path: null, code: "duplicate_lens_binding", error: `duplicate lensBinding for "${need.lensId}"` });
      continue;
    }
    let mode = need.maxMode;
    if (entry.mode !== undefined && entry.mode !== null) {
      if (!GRANT_MODES.includes(entry.mode)) {
        errors.push({ path: null, code: "invalid_mode", error: `lensBinding mode must be one of ${GRANT_MODES.join("|")}` });
        continue;
      }
      // Capped at the lens max: a pack declaring wider than the lens
      // allows is narrowed to the cap, never honoured as written.
      mode = modeRank(entry.mode) > modeRank(need.maxMode) ? need.maxMode : entry.mode;
    }
    seen.add(need.lensId);
    out.push({ lensId: need.lensId, mode, exec: false });
  }
  return out;
}

/**
 * Validate a pack input {name, version, description, price,
 * visibility, lensBindings, files|templates, solverChains, docs}.
 * Returns { ok, errors:[{path,code,error}], manifest, files } where
 * files carry content and manifest.files carry {path,bytes,sha256}.
 * Price > 0 is its own refusal code (money_off /
 * paid_packs_not_supported), checked before file validation so the
 * money answer is never masked by a file error.
 */
export function validatePackManifest(input, { moneyLive } = {}) {
  const errors = [];
  const src = input && typeof input === "object" && !Array.isArray(input) ? input : {};

  const price = src.price === undefined || src.price === null ? 0 : src.price;
  if (typeof price !== "number" || !Number.isFinite(price) || price < 0) {
    return { ok: false, manifest: null, files: [], errors: [{ path: null, code: "invalid_price", error: "price must be a finite number >= 0" }] };
  }
  if (price > 0) {
    const live = moneyLive !== undefined ? moneyLive === true : deps.moneyLive();
    return {
      ok: false, manifest: null, files: [],
      errors: [{
        path: null,
        code: live ? "paid_packs_not_supported" : "money_off",
        error: live
          ? "Paid workspace packs are not supported yet; publish at price 0."
          : "Money is off: priced workspace packs cannot be published yet. Publish at price 0.",
      }],
    };
  }

  const name = typeof src.name === "string" && src.name.trim()
    ? src.name.trim().slice(0, 200) : null;
  if (!name) errors.push({ path: null, code: "invalid_name", error: "pack name is required" });

  let version = "0.1.0";
  if (src.version !== undefined && src.version !== null) {
    if (typeof src.version !== "string" || !/^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/.test(src.version.trim())) {
      errors.push({ path: null, code: "invalid_version", error: "version must be a short version string like 1.0.0" });
    } else {
      version = src.version.trim();
    }
  }

  let description = "";
  if (src.description !== undefined && src.description !== null) {
    if (typeof src.description !== "string") {
      errors.push({ path: null, code: "invalid_description", error: "description must be a string" });
    } else {
      description = src.description.slice(0, PACK_LIMITS.maxDescriptionChars);
    }
  }

  let visibility = "public";
  if (src.visibility !== undefined && src.visibility !== null) {
    if (!["public", "private", "org"].includes(src.visibility)) {
      errors.push({ path: null, code: "invalid_visibility", error: "visibility must be public|private|org" });
    } else {
      visibility = src.visibility;
    }
  }

  const orgId = typeof src.orgId === "string" && src.orgId ? src.orgId.slice(0, 80) : null;
  if (visibility === "org" && !orgId) {
    errors.push({ path: null, code: "org_required", error: "org visibility needs orgId naming the org whose members may see this pack" });
  }
  if (visibility !== "org" && orgId) {
    errors.push({ path: null, code: "org_not_allowed", error: 'orgId only applies with visibility "org"' });
  }
  let docs = "";
  if (src.docs !== undefined && src.docs !== null) {
    if (typeof src.docs !== "string") {
      errors.push({ path: null, code: "invalid_docs", error: "docs must be a string" });
    } else if (src.docs.length > PACK_LIMITS.maxDocsChars) {
      errors.push({ path: null, code: "docs_too_large", error: `docs is capped at ${PACK_LIMITS.maxDocsChars} chars` });
    } else {
      docs = src.docs;
    }
  }

  const lensBindings = validateLensBindings(src.lensBindings, errors);
  const solverChains = validateSolverChains(src.solverChains, errors);

  // Executable/hook refusal runs on the raw paths so it is reported
  // even when package validation also fails (e.g. .git/hooks is
  // never-listed too — both facts are named).
  for (const p of rawFilePaths(src)) {
    if (typeof p === "string" && isExecutablePackPath(p)) {
      errors.push({ path: p.slice(0, 200), code: "executable_not_allowed", error: `"${p}" is an executable or hook path; packs carry text templates only` });
    }
  }

  const validated = validatePackage({ name: name || "pack", files: mergeFilesInput(src) });
  if (!validated.ok) {
    for (const e of validated.errors) {
      if (e.code === "invalid_name" && !name) continue; // already named
      errors.push(e);
    }
  }

  if (errors.length) return { ok: false, manifest: null, files: [], errors };

  const manifestFiles = validated.manifest.files;
  const manifestCore = {
    schema: "concord-local-workspace-pack/1",
    name, version, description, visibility, orgId: visibility === "org" ? orgId : null, price: 0,
    lensBindings, solverChains, docs,
    fileCount: manifestFiles.length,
    totalBytes: validated.manifest.totalBytes,
    files: manifestFiles,
  };
  const manifest = { ...manifestCore, manifestHash: sha256Hex(canonicalJson(manifestCore)) };
  return { ok: true, errors: [], manifest, files: validated.files };
}

// ── Store ────────────────────────────────────────────────────────────
const packs = new Map();
let hydratedFrom = null;

function stateStore() {
  const s = globalThis._concordSTATE;
  return s && typeof s === "object" ? s : null;
}
function hydrate() {
  const s = stateStore();
  if (!s || !Array.isArray(s.concordLocalPacks)) return;
  if (hydratedFrom === s.concordLocalPacks) return;
  hydratedFrom = s.concordLocalPacks;
  hydratePacks(s.concordLocalPacks);
}
function persist() {
  const s = stateStore();
  if (!s) return;
  try {
    s.concordLocalPacks = serializePacks();
    hydratedFrom = s.concordLocalPacks;
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      globalThis._concordSaveStateDebounced();
    }
  } catch { /* best effort — in-memory map stays authoritative */ }
}

export function serializePacks() {
  return [...packs.values()].map((p) => JSON.parse(JSON.stringify(p)));
}

/**
 * Validate one persisted pack (untrusted snapshot input). The whole
 * record is re-validated through validatePackManifest: price must
 * be 0 and every file must pass package + executable rules, or the
 * record is refused — never repaired into a different pack. The
 * manifest hash is recomputed, not trusted from the snapshot.
 */
export function sanitizePackRecord(rec) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  const ownerId = realUserId(rec.ownerId);
  const id = typeof rec.id === "string" && rec.id ? rec.id.slice(0, 80) : null;
  if (!ownerId || !id) return null;
  const m = rec.manifest && typeof rec.manifest === "object" ? rec.manifest : {};
  const validated = validatePackManifest({
    name: m.name, version: m.version, description: m.description,
    price: rec.price ?? m.price, visibility: m.visibility, orgId: m.orgId ?? rec.orgId,
    lensBindings: m.lensBindings, solverChains: m.solverChains,
    docs: m.docs, files: rec.files,
  }, { moneyLive: true });
  if (!validated.ok) return null;
  const lineage = rec.lineage && typeof rec.lineage === "object" ? rec.lineage : {};
  const generation = Number.isInteger(lineage.generation) && lineage.generation >= 0
    ? lineage.generation : 0;
  return {
    id,
    ownerId,
    visibility: validated.manifest.visibility,
    orgId: validated.manifest.orgId ?? null,
    price: 0,
    dtu: { kind: "workspace-pack", price: 0, manifestHash: validated.manifest.manifestHash },
    lineage: {
      parentId: typeof lineage.parentId === "string" ? lineage.parentId.slice(0, 80) : null,
      rootId: typeof lineage.rootId === "string" && lineage.rootId ? lineage.rootId.slice(0, 80) : id,
      generation,
    },
    manifest: validated.manifest,
    files: validated.files,
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : null,
  };
}
export function hydratePacks(records) {
  let landed = 0;
  for (const rec of Array.isArray(records) ? records : []) {
    const clean = sanitizePackRecord(rec);
    if (!clean || packs.size >= PACK_LIMITS.maxPacks) continue;
    if (!packs.has(clean.id)) { packs.set(clean.id, clean); landed += 1; }
  }
  return landed;
}

// ── Views ────────────────────────────────────────────────────────────
function packView(pack, { withFiles = true } = {}) {
  return {
    id: pack.id,
    ownerId: pack.ownerId,
    name: pack.manifest.name,
    version: pack.manifest.version,
    description: pack.manifest.description,
    visibility: pack.visibility,
    orgId: pack.orgId ?? null,
    price: 0,
    dtu: { ...pack.dtu },
    lineage: { ...pack.lineage },
    manifest: JSON.parse(JSON.stringify(pack.manifest)),
    ...(withFiles ? { files: pack.files.map((f) => ({ ...f })) } : {}),
    createdAt: pack.createdAt,
  };
}
const visibleTo = (pack, uid) => pack.visibility === "public" || pack.ownerId === uid
  || (pack.visibility === "org" && pack.orgId && isOrgMember(pack.orgId, uid));
function findVisible(uid, packId) {
  hydrate();
  const pack = packs.get(String(packId || ""));
  return pack && visibleTo(pack, uid) ? pack : null;
}

// ── Publish / list / get / fork ──────────────────────────────────────
export function publishPack(input = {}) {
  const uid = realUserId(input.userId ?? input.ownerId);
  if (!uid) return fail(401, "auth_required", "Sign in to publish a workspace pack.");
  const src = input.pack && typeof input.pack === "object" ? input.pack : input;
  const validated = validatePackManifest(src);
  if (!validated.ok) {
    const first = validated.errors[0];
    const status = first.code === "money_off" || first.code === "paid_packs_not_supported" ? 403 : 400;
    return fail(status, first.code, first.error, { errors: validated.errors });
  }
  if (validated.manifest.visibility === "org" && !isOrgMember(validated.manifest.orgId, uid)) {
    return fail(403, "org_membership_required", "Org-visible packs can only be published by a member of that org.");
  }
  hydrate();
  if (packs.size >= PACK_LIMITS.maxPacks) {
    return fail(409, "pack_store_full", "The workspace pack store is full; nothing was published.");
  }
  const id = `pack_${crypto.randomBytes(12).toString("hex")}`;
  const pack = {
    id,
    ownerId: uid,
    visibility: validated.manifest.visibility,
    orgId: validated.manifest.orgId ?? null,
    price: 0,
    dtu: { kind: "workspace-pack", price: 0, manifestHash: validated.manifest.manifestHash },
    lineage: { parentId: null, rootId: id, generation: 0 },
    manifest: validated.manifest,
    files: validated.files,
    createdAt: iso(nowMs(input.now)),
  };
  packs.set(id, pack);
  persist();
  return { ok: true, pack: packView(pack) };
}

export function listPacks({ userId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see workspace packs.");
  hydrate();
  return {
    ok: true,
    packs: [...packs.values()]
      .filter((p) => visibleTo(p, uid))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((p) => packView(p, { withFiles: false })),
  };
}

export function getPack({ userId, packId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see workspace packs.");
  const pack = findVisible(uid, packId);
  if (!pack) return fail(404, "pack_not_found", "No such workspace pack for your account.");
  return { ok: true, pack: packView(pack) };
}

export function forkPack({ userId, packId, name, visibility, orgId, now } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to fork a workspace pack.");
  const source = findVisible(uid, packId);
  if (!source) return fail(404, "pack_not_found", "No such workspace pack for your account.");
  if (visibility !== undefined && visibility !== null && !["public", "private", "org"].includes(visibility)) {
    return fail(400, "invalid_visibility", "visibility must be public|private|org");
  }
  // Forking an org pack defaults to private: a fork must never widen
  // an org-scoped pack to public by omission.
  const forkVisibility = visibility ?? (source.visibility === "org" ? "private" : source.visibility);
  const forkOrgId = forkVisibility === "org" ? (orgId ?? source.orgId ?? null) : null;
  if (forkVisibility === "org" && (!forkOrgId || !isOrgMember(forkOrgId, uid))) {
    return fail(403, "org_membership_required", "Org-visible forks need membership in the named org.");
  }
  const validated = validatePackManifest({
    name: typeof name === "string" && name.trim() ? name : source.manifest.name,
    version: source.manifest.version,
    description: source.manifest.description,
    price: 0,
    visibility: forkVisibility,
    orgId: forkOrgId,
    lensBindings: source.manifest.lensBindings,
    solverChains: source.manifest.solverChains,
    docs: source.manifest.docs,
    files: source.files,
  });
  if (!validated.ok) {
    const first = validated.errors[0];
    return fail(400, first.code, first.error, { errors: validated.errors });
  }
  if (packs.size >= PACK_LIMITS.maxPacks) {
    return fail(409, "pack_store_full", "The workspace pack store is full; nothing was forked.");
  }
  const id = `pack_${crypto.randomBytes(12).toString("hex")}`;
  const pack = {
    id,
    ownerId: uid,
    visibility: validated.manifest.visibility,
    orgId: validated.manifest.orgId ?? null,
    price: 0,
    dtu: { kind: "workspace-pack", price: 0, manifestHash: validated.manifest.manifestHash },
    lineage: {
      parentId: source.id,
      rootId: source.lineage.rootId,
      generation: source.lineage.generation + 1,
    },
    manifest: validated.manifest,
    files: validated.files,
    createdAt: iso(nowMs(now)),
  };
  packs.set(id, pack);
  persist();
  return { ok: true, pack: packView(pack) };
}

// ── Install (propose-only) ───────────────────────────────────────────
/**
 * Install a visible pack into the caller's bound workspace for
 * lensId: pack files + a generated .concord/workspace.json (pack
 * identity, manifest hash, lens bindings, lineage) proposed as one
 * package. extraFiles (classroom assignment manifest) ride the same
 * proposal; a pack file at a generated path is replaced by the
 * generated one, other duplicates refuse. Nothing is applied.
 */
export async function installPack({ userId, packId, lensId, extraFiles } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to install a workspace pack.", { applied: false });
  const pack = findVisible(uid, packId);
  if (!pack) return fail(404, "pack_not_found", "No such workspace pack for your account.", { applied: false });
  if (typeof lensId !== "string" || !lensId) {
    return fail(400, "lens_required", "lensId (the lens whose bound workspace receives the pack) is required.", { applied: false });
  }
  const executor = deps.executorForBinding(uid, lensId);
  if (!executor || typeof executor.execute !== "function") {
    return fail(409, "binding_not_found",
      `No workspace is bound to lens "${lensId}" for your account. Bind one first (POST /api/local/bindings); nothing was proposed.`,
      { applied: false, packId: pack.id, lensId });
  }
  const workspaceManifest = {
    schema: "concord-local-workspace/1",
    packId: pack.id,
    name: pack.manifest.name,
    version: pack.manifest.version,
    manifestHash: pack.manifest.manifestHash,
    lensBindings: pack.manifest.lensBindings,
    lineage: pack.lineage,
  };
  const generated = [
    { path: ".concord/workspace.json", content: `${JSON.stringify(workspaceManifest, null, 2)}\n` },
    ...(Array.isArray(extraFiles) ? extraFiles : []),
  ];
  const generatedPaths = new Set(generated.map((f) => f?.path));
  const files = [
    ...pack.files
      .filter((f) => !generatedPaths.has(f.path))
      .map(({ path, content }) => ({ path, content })),
    ...generated,
  ];
  const proposal = await proposePackage(executor, { name: pack.manifest.name, files });
  return {
    ok: proposal.ok,
    status: proposal.status,
    ...(proposal.ok ? {} : { code: proposal.code || "install_failed", error: proposal.error }),
    applied: false,
    packId: pack.id,
    lensId,
    manifestHash: pack.manifest.manifestHash,
    proposal,
    note: proposal.note,
  };
}

/** Test seam: drop packs + restore deps (never in production). */
export function _resetForTests() {
  packs.clear();
  hydratedFrom = null;
  deps = { ...defaultDeps };
}
export const _resetPacksForTests = _resetForTests;
