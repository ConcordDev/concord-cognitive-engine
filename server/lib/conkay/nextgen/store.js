// server/lib/conkay/nextgen/store.js
//
// Persistence + ACL for the ConKay next-gen blockers (migration 541):
// saved solver chains with versions, design/chain sharing, design
// branches (fork + merge by edit-log replay), comment pins, sign-offs
// bound to a content digest, and twin telemetry time-series.
//
// Pure db functions: every export takes a better-sqlite3 handle first and
// returns { ok: true, ... } or { ok: false, error, message, errors? }.
// Error codes: "not_found" (missing OR no read access — a stranger cannot
// distinguish someone else's resource from a nonexistent one, matching
// conkay-design.js loadRow), "forbidden" (known resource, role too low),
// "invalid" (bad input, with `errors` naming each problem),
// "already_merged".
//
// Roles: "owner" is implicit (the row's owner_id, never a shares row);
// shares grant "viewer" (read + comment + sign off + fork) or "editor"
// (viewer + update/merge). Only the owner grants/revokes shares; there is
// no ownership transfer. Revision numbering follows 470: revision 0 is
// the base IR, edits are revisions 1..N.

import crypto from "node:crypto";
import { validateChain } from "../compose/chain.js";

const nowIso = () => new Date().toISOString();
const uid = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const notFound = (what) => ({ ok: false, error: "not_found", message: `${what} not found` });
const forbidden = (message) => ({ ok: false, error: "forbidden", message });
const invalid = (errors) => ({
  ok: false, error: "invalid",
  message: Array.isArray(errors) ? errors.join("; ") : String(errors),
  errors: Array.isArray(errors) ? errors : [String(errors)],
});
const cleanId = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const parseJson = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

/** Deterministic JSON: object keys sorted recursively. Digest input. */
export function canonicalStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(",")}}`;
}
export const sha256Hex = (text) => crypto.createHash("sha256").update(String(text)).digest("hex");

// ---------------------------------------------------------------- ACL ---

export const SHARE_ROLES = ["viewer", "editor"];
const RESOURCE_TABLES = { chain: "conkay_chains", design: "conkay_designs" };

/**
 * The caller's role on a resource: "owner" | "editor" | "viewer" | null.
 * ownerId is the resource row's owner_id (owner is implicit, never shared).
 */
export function roleFor(db, resourceType, resourceId, userId, ownerId) {
  if (!userId) return null;
  if (ownerId && userId === ownerId) return "owner";
  const row = db.prepare(
    "SELECT role FROM conkay_shares WHERE resource_type = ? AND resource_id = ? AND user_id = ?",
  ).get(resourceType, String(resourceId || ""), userId);
  return row && SHARE_ROLES.includes(row.role) ? row.role : null;
}
export const canRead = (role) => role === "owner" || role === "editor" || role === "viewer";
export const canEdit = (role) => role === "owner" || role === "editor";

const designRow = (db, id) =>
  db.prepare("SELECT * FROM conkay_designs WHERE id = ?").get(String(id || "")) || null;
const chainRow = (db, id) =>
  db.prepare("SELECT * FROM conkay_chains WHERE id = ?").get(String(id || "")) || null;

/** { ok, role, row } for a design the user can read; else not_found. Row is raw. */
export function designAccess(db, designId, userId) {
  const row = designRow(db, designId);
  const role = row && roleFor(db, "design", row.id, userId, row.owner_id);
  if (!row || !canRead(role)) return notFound("design");
  return { ok: true, role, row };
}
/** Same for a chain. */
export function chainAccess(db, chainId, userId) {
  const row = chainRow(db, chainId);
  const role = row && roleFor(db, "chain", row.id, userId, row.owner_id);
  if (!row || !canRead(role)) return notFound("chain");
  return { ok: true, role, row };
}
export const designRole = (db, designId, userId) => {
  const row = designRow(db, designId);
  return row ? roleFor(db, "design", row.id, userId, row.owner_id) : null;
};
export const chainRole = (db, chainId, userId) => {
  const row = chainRow(db, chainId);
  return row ? roleFor(db, "chain", row.id, userId, row.owner_id) : null;
};
export const canReadDesign = (db, designId, userId) => canRead(designRole(db, designId, userId));
export const canEditDesign = (db, designId, userId) => canEdit(designRole(db, designId, userId));
export const canReadChain = (db, chainId, userId) => canRead(chainRole(db, chainId, userId));
export const canEditChain = (db, chainId, userId) => canEdit(chainRole(db, chainId, userId));

/** Current head revision of a design (0 = base IR, no edits yet). */
export function currentRevision(db, designId) {
  const row = db.prepare(
    "SELECT COALESCE(MAX(revision), 0) AS rev FROM conkay_design_edits WHERE design_id = ?",
  ).get(String(designId || ""));
  return row.rev;
}

function resourceForShare(db, resourceType, resourceId) {
  const table = RESOURCE_TABLES[resourceType];
  if (!table) return null;
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(String(resourceId || "")) || null;
}

/**
 * Grant (or change) a share. Only the resource owner may share, and only
 * as viewer/editor — "owner" is implicit and cannot be granted.
 * shareResource(db, { resourceType: "chain"|"design", resourceId,
 *                     grantedBy, userId, role })
 */
export function shareResource(db, { resourceType, resourceId, grantedBy, userId, role } = {}) {
  if (!RESOURCE_TABLES[resourceType]) return invalid(`resourceType must be "chain" or "design"`);
  if (!SHARE_ROLES.includes(role)) return invalid(`role must be one of ${SHARE_ROLES.join(", ")} (owner is implicit and cannot be granted)`);
  const target = cleanId(userId);
  if (!target) return invalid("userId is required");
  const row = resourceForShare(db, resourceType, resourceId);
  if (!row || !canRead(roleFor(db, resourceType, row.id, grantedBy, row.owner_id))) return notFound(resourceType);
  if (grantedBy !== row.owner_id) return forbidden("only the owner can share this resource");
  if (target === row.owner_id) return invalid("the owner already has full access; no share row needed");
  db.prepare(`
    INSERT INTO conkay_shares (resource_type, resource_id, user_id, role, granted_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (resource_type, resource_id, user_id)
    DO UPDATE SET role = excluded.role, granted_by = excluded.granted_by
  `).run(resourceType, row.id, target, role, grantedBy, nowIso());
  return { ok: true, resourceType, resourceId: row.id, userId: target, role };
}

/** Revoke a share. Owner only. Revoking a non-share is a no-op success. */
export function unshareResource(db, { resourceType, resourceId, grantedBy, userId } = {}) {
  if (!RESOURCE_TABLES[resourceType]) return invalid(`resourceType must be "chain" or "design"`);
  const row = resourceForShare(db, resourceType, resourceId);
  if (!row || !canRead(roleFor(db, resourceType, row.id, grantedBy, row.owner_id))) return notFound(resourceType);
  if (grantedBy !== row.owner_id) return forbidden("only the owner can change sharing");
  const info = db.prepare(
    "DELETE FROM conkay_shares WHERE resource_type = ? AND resource_id = ? AND user_id = ?",
  ).run(resourceType, row.id, String(userId || ""));
  return { ok: true, resourceType, resourceId: row.id, userId, removed: info.changes > 0 };
}

/** Shares on a resource. Owner and editors may list; viewers/strangers may not. */
export function listShares(db, { resourceType, resourceId, userId } = {}) {
  if (!RESOURCE_TABLES[resourceType]) return invalid(`resourceType must be "chain" or "design"`);
  const row = resourceForShare(db, resourceType, resourceId);
  const role = row && roleFor(db, resourceType, row.id, userId, row.owner_id);
  if (!row || !canRead(role)) return notFound(resourceType);
  if (!canEdit(role)) return forbidden("only the owner and editors can see who this is shared with");
  const shares = db.prepare(`
    SELECT user_id, role, granted_by, created_at FROM conkay_shares
    WHERE resource_type = ? AND resource_id = ? ORDER BY created_at, user_id
  `).all(resourceType, row.id).map((s) => ({
    userId: s.user_id, role: s.role, grantedBy: s.granted_by, createdAt: s.created_at,
  }));
  return { ok: true, resourceType, resourceId: row.id, ownerId: row.owner_id, shares };
}

// ------------------------------------------------------------- chains ---

const chainView = (row, role) => ({
  chainId: row.id, ownerId: row.owner_id, designId: row.design_id,
  name: row.name, steps: parseJson(row.steps_json, []),
  version: row.version, role: role ?? null,
  createdAt: row.created_at, updatedAt: row.updated_at,
});

/**
 * Save a new chain at version 1 (plus its version row). Steps are checked
 * with compose/chain.js validateChain: structural errors (unknown check,
 * incompatible plug, cycle, bare number) refuse the save; missing inputs
 * are returned as `questions` and the chain saves as a draft.
 * saveChain(db, { ownerId, name, steps, designId? })
 * A designId, if given, must be a design the owner can read.
 */
export function saveChain(db, { ownerId, name, steps, designId = null } = {}) {
  if (!cleanId(ownerId)) return invalid("ownerId is required");
  const label = typeof name === "string" ? name.trim() : "";
  if (!label) return invalid("name is required");
  if (designId != null && !designAccess(db, designId, ownerId).ok) return notFound("design");
  const v = validateChain(steps);
  if (!v.ok) return invalid(v.errors);
  const id = uid("chn");
  const ts = nowIso();
  const stepsJson = JSON.stringify(steps);
  db.transaction(() => {
    db.prepare(`
      INSERT INTO conkay_chains (id, owner_id, design_id, name, steps_json, version, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, ownerId, designId ?? null, label.slice(0, 200), stepsJson, ts, ts);
    db.prepare(`
      INSERT INTO conkay_chain_versions (chain_id, version, steps_json, author_id, created_at)
      VALUES (?, 1, ?, ?, ?)
    `).run(id, stepsJson, ownerId, ts);
  })();
  return { ok: true, chain: chainView(chainRow(db, id), "owner"), questions: v.questions, order: v.order };
}

/** Load a chain the user can read (owner/viewer/editor). Stranger: not_found. */
export function loadChain(db, { chainId, userId } = {}) {
  const access = chainAccess(db, chainId, userId);
  if (!access.ok) return access;
  return { ok: true, chain: chainView(access.row, access.role) };
}

/**
 * Replace a chain's steps (and optionally name): version increments and a
 * version row records the author. Editors and owner only; a viewer gets
 * forbidden, a stranger not_found.
 * updateChain(db, { chainId, userId, steps, name? })
 */
export function updateChain(db, { chainId, userId, steps, name } = {}) {
  const access = chainAccess(db, chainId, userId);
  if (!access.ok) return access;
  if (!canEdit(access.role)) return forbidden("viewers cannot update this chain");
  const v = validateChain(steps);
  if (!v.ok) return invalid(v.errors);
  const label = typeof name === "string" && name.trim() ? name.trim().slice(0, 200) : access.row.name;
  const version = access.row.version + 1;
  const ts = nowIso();
  const stepsJson = JSON.stringify(steps);
  db.transaction(() => {
    db.prepare("UPDATE conkay_chains SET steps_json = ?, name = ?, version = ?, updated_at = ? WHERE id = ?")
      .run(stepsJson, label, version, ts, access.row.id);
    db.prepare(`
      INSERT INTO conkay_chain_versions (chain_id, version, steps_json, author_id, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(access.row.id, version, stepsJson, userId, ts);
  })();
  return { ok: true, chain: chainView(chainRow(db, access.row.id), access.role), questions: v.questions, order: v.order };
}

/** Chains the user owns or is shared on, newest first, each with its role. */
export function listChains(db, { userId, designId } = {}) {
  if (!cleanId(userId)) return invalid("userId is required");
  const rows = db.prepare(`
    SELECT c.*, s.role AS share_role FROM conkay_chains c
    LEFT JOIN conkay_shares s
      ON s.resource_type = 'chain' AND s.resource_id = c.id AND s.user_id = ?
    WHERE (c.owner_id = ? OR s.user_id IS NOT NULL)
      AND (? IS NULL OR c.design_id = ?)
    ORDER BY c.updated_at DESC, c.id
  `).all(userId, userId, designId ?? null, designId ?? null);
  return {
    ok: true,
    chains: rows.map((r) => chainView(r, r.owner_id === userId ? "owner" : r.share_role)),
  };
}

/** Version history (oldest first) for a chain the user can read. */
export function chainVersions(db, { chainId, userId } = {}) {
  const access = chainAccess(db, chainId, userId);
  if (!access.ok) return access;
  const versions = db.prepare(`
    SELECT version, steps_json, author_id, created_at FROM conkay_chain_versions
    WHERE chain_id = ? ORDER BY version
  `).all(access.row.id).map((r) => ({
    version: r.version, steps: parseJson(r.steps_json, []),
    authorId: r.author_id, createdAt: r.created_at,
  }));
  return { ok: true, chainId: access.row.id, versions };
}

// ----------------------------------------------------------- branches ---

const branchView = (r) => ({
  branchDesignId: r.branch_design_id, sourceDesignId: r.source_design_id,
  name: r.name, baseRevision: r.base_revision, createdBy: r.created_by,
  mergedAt: r.merged_at, mergedRevision: r.merged_revision, createdAt: r.created_at,
});

/**
 * Fork a design the user can read into a new design row they own: same IR,
 * edits copied up to baseRevision (default: current head). The branch gets
 * a fresh ACL (no shares copied) and a conkay_design_branches row linking
 * it to the source. Chains attached to the source are not copied.
 * forkDesign(db, { sourceId, userId, name?, baseRevision? })
 */
export function forkDesign(db, { sourceId, userId, name, baseRevision } = {}) {
  const access = designAccess(db, sourceId, userId);
  if (!access.ok) return access;
  const head = currentRevision(db, access.row.id);
  const base = baseRevision == null ? head : baseRevision;
  if (!Number.isInteger(base) || base < 0 || base > head) {
    return invalid(`baseRevision must be an integer between 0 and ${head} (current head)`);
  }
  const label = (typeof name === "string" && name.trim() ? name.trim() : `${access.row.name} (branch)`).slice(0, 200);
  const id = uid("dsg");
  const ts = nowIso();
  db.transaction(() => {
    db.prepare(`
      INSERT INTO conkay_designs (id, owner_id, name, ir_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, userId, label, access.row.ir_json, ts, ts);
    const edits = db.prepare(`
      SELECT revision, source, text, ops_json, created_at FROM conkay_design_edits
      WHERE design_id = ? AND revision <= ? ORDER BY revision
    `).all(access.row.id, base);
    const insert = db.prepare(`
      INSERT INTO conkay_design_edits (design_id, revision, source, text, ops_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const e of edits) insert.run(id, e.revision, e.source, e.text, e.ops_json, e.created_at);
    db.prepare(`
      INSERT INTO conkay_design_branches
        (branch_design_id, source_design_id, name, base_revision, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, access.row.id, label, base, userId, ts);
  })();
  const branch = db.prepare("SELECT * FROM conkay_design_branches WHERE branch_design_id = ?").get(id);
  return { ok: true, designId: id, branch: branchView(branch) };
}

/**
 * Merge a branch back: its edits after baseRevision are appended to the
 * source design as new revisions, ops_json verbatim (replay semantics are
 * the edit log's, unchanged), in branch order. The merger must be able to
 * edit the source and read the branch (the source owner may merge a
 * branch they cannot read — they authorized the fork by sharing).
 * Double-merge is refused. Note: this layer appends ops; it does not
 * recompile the design, so a caller that needs proof the merged log still
 * applies should rebuild the session (conkay-design get) after merging.
 * mergeBranch(db, { branchId, userId })  // branchId = branch design id
 */
export function mergeBranch(db, { branchId, userId } = {}) {
  const branch = db.prepare(
    "SELECT * FROM conkay_design_branches WHERE branch_design_id = ?",
  ).get(String(branchId || ""));
  if (!branch) return notFound("branch");
  const source = designRow(db, branch.source_design_id);
  const branchDesign = designRow(db, branch.branch_design_id);
  if (!source || !branchDesign) return notFound("branch");
  const sourceRole = roleFor(db, "design", source.id, userId, source.owner_id);
  const branchRole = roleFor(db, "design", branchDesign.id, userId, branchDesign.owner_id);
  if (!canRead(sourceRole) && !canRead(branchRole)) return notFound("branch");
  if (!canEdit(sourceRole)) return forbidden("only the source design's owner or an editor can merge into it");
  if (!canRead(branchRole) && sourceRole !== "owner") return notFound("branch");
  if (branch.merged_at) {
    return { ok: false, error: "already_merged", message: `branch already merged at ${branch.merged_at} (source revision ${branch.merged_revision})` };
  }
  const pending = db.prepare(`
    SELECT revision, text, ops_json FROM conkay_design_edits
    WHERE design_id = ? AND revision > ? ORDER BY revision
  `).all(branch.branch_design_id, branch.base_revision);
  const ts = nowIso();
  let mergedRevision = currentRevision(db, source.id);
  db.transaction(() => {
    const insert = db.prepare(`
      INSERT INTO conkay_design_edits (design_id, revision, source, text, ops_json, created_at)
      VALUES (?, ?, 'branch-merge', ?, ?, ?)
    `);
    for (const e of pending) {
      mergedRevision += 1;
      const text = `merge branch "${branch.name}" revision ${e.revision}${e.text ? `: ${e.text}` : ""}`.slice(0, 500);
      insert.run(source.id, mergedRevision, text, e.ops_json, ts);
    }
    db.prepare("UPDATE conkay_designs SET updated_at = ? WHERE id = ?").run(ts, source.id);
    db.prepare("UPDATE conkay_design_branches SET merged_at = ?, merged_revision = ? WHERE branch_design_id = ?")
      .run(ts, mergedRevision, branch.branch_design_id);
  })();
  const after = db.prepare("SELECT * FROM conkay_design_branches WHERE branch_design_id = ?").get(branch.branch_design_id);
  return {
    ok: true, branch: branchView(after), sourceDesignId: source.id,
    appliedEdits: pending.length, mergedRevision,
  };
}

/**
 * Branches of a source design the user can read, or (no sourceDesignId)
 * branches the user created. Newest first.
 * listBranches(db, { sourceDesignId?, userId })
 */
export function listBranches(db, { sourceDesignId, userId } = {}) {
  if (!cleanId(userId)) return invalid("userId is required");
  if (sourceDesignId != null) {
    const access = designAccess(db, sourceDesignId, userId);
    if (!access.ok) return access;
    const rows = db.prepare(
      "SELECT * FROM conkay_design_branches WHERE source_design_id = ? ORDER BY created_at DESC, branch_design_id",
    ).all(access.row.id);
    return { ok: true, branches: rows.map(branchView) };
  }
  const rows = db.prepare(
    "SELECT * FROM conkay_design_branches WHERE created_by = ? ORDER BY created_at DESC, branch_design_id",
  ).all(userId);
  return { ok: true, branches: rows.map(branchView) };
}

// ------------------------------------------------------ comment pins ---

const pinView = (r) => ({
  pinId: r.id, designId: r.design_id, revision: r.revision, nodeId: r.node_id,
  body: r.body, authorId: r.author_id,
  resolvedAt: r.resolved_at, resolvedBy: r.resolved_by, createdAt: r.created_at,
});

/**
 * Pin a comment to a design revision (default head) and optionally a node.
 * Anyone who can read the design may comment (viewers included).
 * addCommentPin(db, { designId, userId, body, nodeId?, revision? })
 */
export function addCommentPin(db, { designId, userId, body, nodeId = null, revision } = {}) {
  const access = designAccess(db, designId, userId);
  if (!access.ok) return access;
  const text = typeof body === "string" ? body.trim() : "";
  if (!text) return invalid("body is required");
  const head = currentRevision(db, access.row.id);
  const rev = revision == null ? head : revision;
  if (!Number.isInteger(rev) || rev < 0 || rev > head) {
    return invalid(`revision must be an integer between 0 and ${head} (current head)`);
  }
  const id = uid("pin");
  db.prepare(`
    INSERT INTO conkay_comment_pins (id, design_id, revision, node_id, body, author_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, access.row.id, rev, cleanId(nodeId), text.slice(0, 2000), userId, nowIso());
  const row = db.prepare("SELECT * FROM conkay_comment_pins WHERE id = ?").get(id);
  return { ok: true, pin: pinView(row) };
}

/** Pins on a design the user can read, oldest first. */
export function listCommentPins(db, { designId, userId, includeResolved = true } = {}) {
  const access = designAccess(db, designId, userId);
  if (!access.ok) return access;
  const rows = db.prepare(`
    SELECT * FROM conkay_comment_pins WHERE design_id = ?
      AND (? = 1 OR resolved_at IS NULL)
    ORDER BY created_at, id
  `).all(access.row.id, includeResolved ? 1 : 0);
  return { ok: true, pins: rows.map(pinView) };
}

/**
 * Resolve a pin. The pin's author or a design editor/owner may resolve;
 * resolving an already-resolved pin is a no-op success.
 * resolveCommentPin(db, { pinId, userId })
 */
export function resolveCommentPin(db, { pinId, userId } = {}) {
  const pin = db.prepare("SELECT * FROM conkay_comment_pins WHERE id = ?").get(String(pinId || ""));
  if (!pin) return notFound("comment pin");
  const access = designAccess(db, pin.design_id, userId);
  if (!access.ok) return notFound("comment pin");
  if (pin.author_id !== userId && !canEdit(access.role)) {
    return forbidden("only the pin's author or a design editor can resolve it");
  }
  if (!pin.resolved_at) {
    db.prepare("UPDATE conkay_comment_pins SET resolved_at = ?, resolved_by = ? WHERE id = ?")
      .run(nowIso(), userId, pin.id);
  }
  const row = db.prepare("SELECT * FROM conkay_comment_pins WHERE id = ?").get(pin.id);
  return { ok: true, pin: pinView(row), alreadyResolved: Boolean(pin.resolved_at) };
}

// ---------------------------------------------------------- sign-offs ---

/**
 * Content digest of a design at a revision: sha256 over the canonical
 * JSON of { v, designId, revision, ir, edits[<=revision] }. Any later
 * edit changes the head digest, which is what makes a sign-off stale.
 * Returns null if the design does not exist. No ACL — internal/coordinator
 * use; user-facing paths go through addSignoff/listSignoffs.
 */
export function designDigest(db, designId, revision) {
  const row = designRow(db, designId);
  if (!row) return null;
  const head = currentRevision(db, row.id);
  const rev = revision == null ? head : revision;
  const edits = db.prepare(`
    SELECT revision, source, text, ops_json FROM conkay_design_edits
    WHERE design_id = ? AND revision <= ? ORDER BY revision
  `).all(row.id, rev).map((e) => ({
    revision: e.revision, source: e.source, text: e.text,
    ops: parseJson(e.ops_json, e.ops_json),
  }));
  return sha256Hex(canonicalStringify({
    v: 1, designId: row.id, revision: rev,
    ir: parseJson(row.ir_json, row.ir_json), edits,
  }));
}

const signoffView = (r, headDigest, headRevision) => ({
  signoffId: r.id, designId: r.design_id, revision: r.revision,
  digest: r.digest, signerId: r.signer_id, note: r.note, createdAt: r.created_at,
  // Valid only while the design head is exactly what was signed.
  status: r.digest === headDigest && r.revision === headRevision ? "valid" : "stale",
});

/**
 * Sign off a design revision (default head). Anyone who can read the
 * design may sign (a reviewer is typically a viewer). Signing the same
 * revision twice returns the existing sign-off (idempotent).
 * addSignoff(db, { designId, userId, note?, revision? })
 */
export function addSignoff(db, { designId, userId, note = null, revision } = {}) {
  const access = designAccess(db, designId, userId);
  if (!access.ok) return access;
  const head = currentRevision(db, access.row.id);
  const rev = revision == null ? head : revision;
  if (!Number.isInteger(rev) || rev < 0 || rev > head) {
    return invalid(`revision must be an integer between 0 and ${head} (current head)`);
  }
  const digest = designDigest(db, access.row.id, rev);
  const existing = db.prepare(
    "SELECT * FROM conkay_signoffs WHERE design_id = ? AND revision = ? AND signer_id = ?",
  ).get(access.row.id, rev, userId);
  if (existing) {
    return { ok: true, signoff: signoffView(existing, designDigest(db, access.row.id), head), alreadySigned: true };
  }
  const id = uid("sgn");
  db.prepare(`
    INSERT INTO conkay_signoffs (id, design_id, revision, digest, signer_id, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, access.row.id, rev, digest, userId,
    typeof note === "string" && note.trim() ? note.trim().slice(0, 1000) : null, nowIso());
  const row = db.prepare("SELECT * FROM conkay_signoffs WHERE id = ?").get(id);
  return { ok: true, signoff: signoffView(row, designDigest(db, access.row.id), head), alreadySigned: false };
}

/**
 * Sign-offs on a design the user can read, each with status "valid" while
 * the head still matches what was signed, "stale" after any later edit.
 */
export function listSignoffs(db, { designId, userId } = {}) {
  const access = designAccess(db, designId, userId);
  if (!access.ok) return access;
  const head = currentRevision(db, access.row.id);
  const headDigest = designDigest(db, access.row.id, head);
  const rows = db.prepare(
    "SELECT * FROM conkay_signoffs WHERE design_id = ? ORDER BY created_at, id",
  ).all(access.row.id);
  return {
    ok: true, designId: access.row.id, headRevision: head, headDigest,
    signoffs: rows.map((r) => signoffView(r, headDigest, head)),
  };
}

/** One sign-off's current validity. Reader of the design only. */
export function verifySignoff(db, { signoffId, userId } = {}) {
  const row = db.prepare("SELECT * FROM conkay_signoffs WHERE id = ?").get(String(signoffId || ""));
  if (!row) return notFound("sign-off");
  const access = designAccess(db, row.design_id, userId);
  if (!access.ok) return notFound("sign-off");
  const head = currentRevision(db, row.design_id);
  const headDigest = designDigest(db, row.design_id, head);
  const signoff = signoffView(row, headDigest, head);
  return { ok: true, signoff, valid: signoff.status === "valid", headRevision: head, headDigest };
}

// ---------------------------------------------------------- telemetry ---

const TELEMETRY_QUALITIES = ["good", "suspect", "bad"];
const MAX_TELEMETRY_BATCH = 1000;

function telemetryAccess(db, designId, userId, write) {
  // userId omitted = trusted internal ingest/query (device pipeline);
  // when present, writes need editor, reads need viewer.
  const row = designRow(db, designId);
  if (!row) return notFound("design");
  if (userId == null) return { ok: true, role: null, row };
  const role = roleFor(db, "design", row.id, userId, row.owner_id);
  if (!canRead(role)) return notFound("design");
  if (write && !canEdit(role)) return forbidden("viewers cannot ingest telemetry for this design");
  return { ok: true, role, row };
}

const parseTs = (ts) => {
  if (typeof ts === "number" && Number.isFinite(ts)) return Math.trunc(ts);
  if (typeof ts === "string" && ts.trim()) {
    const ms = Date.parse(ts);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
};

/**
 * Ingest a batch of twin telemetry points, all-or-nothing: every point
 * needs sensorId, a finite numeric value, a non-empty unit, and a ts
 * (epoch ms or ISO string); quality is good|suspect|bad (default good).
 * A sensor's unit is fixed by its first point — a later point in another
 * unit refuses the whole batch (drift across units is meaningless).
 * ingestTelemetry(db, { designId, userId?, points: [{ sensorId, ts, value, unit, quality?, meta? }] })
 */
export function ingestTelemetry(db, { designId, userId = null, points } = {}) {
  const access = telemetryAccess(db, designId, userId, true);
  if (!access.ok) return access;
  if (!Array.isArray(points) || !points.length) return invalid("points must be a non-empty array");
  if (points.length > MAX_TELEMETRY_BATCH) return invalid(`at most ${MAX_TELEMETRY_BATCH} points per batch`);
  const errors = [];
  const clean = points.map((p, i) => {
    const at = `points[${i}]`;
    const sensorId = cleanId(p?.sensorId);
    if (!sensorId) errors.push(`${at}.sensorId is required`);
    const unit = typeof p?.unit === "string" ? p.unit.trim() : "";
    if (!unit) errors.push(`${at}.unit is required (a bare number is never read as SI)`);
    if (typeof p?.value !== "number" || !Number.isFinite(p.value)) {
      errors.push(`${at}.value must be a finite number`);
    }
    const ts = parseTs(p?.ts);
    if (ts == null || ts <= 0) errors.push(`${at}.ts must be epoch milliseconds or an ISO timestamp`);
    const quality = p?.quality ?? "good";
    if (!TELEMETRY_QUALITIES.includes(quality)) {
      errors.push(`${at}.quality must be one of ${TELEMETRY_QUALITIES.join(", ")}`);
    }
    return { sensorId, unit, value: p?.value, ts, quality, meta: p?.meta ?? {} };
  });
  // Unit consistency: within the batch and against the stored series.
  const unitBySensor = new Map();
  for (const p of clean) {
    if (!p.sensorId || !p.unit) continue;
    const seen = unitBySensor.get(p.sensorId);
    if (seen && seen !== p.unit) errors.push(`sensor ${p.sensorId}: mixed units in batch (${seen} vs ${p.unit})`);
    unitBySensor.set(p.sensorId, p.unit);
  }
  for (const [sensorId, unit] of unitBySensor) {
    const existing = db.prepare(
      "SELECT unit FROM conkay_telemetry WHERE design_id = ? AND sensor_id = ? LIMIT 1",
    ).get(access.row.id, sensorId);
    if (existing && existing.unit !== unit) {
      errors.push(`sensor ${sensorId}: series unit is ${existing.unit}, refusing point in ${unit}`);
    }
  }
  if (errors.length) return invalid(errors);
  const tsNow = nowIso();
  const insert = db.prepare(`
    INSERT INTO conkay_telemetry (id, design_id, sensor_id, ts, value, unit, quality, meta_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  db.transaction(() => {
    for (const p of clean) {
      insert.run(uid("tel"), access.row.id, p.sensorId, p.ts, p.value, p.unit,
        p.quality, JSON.stringify(p.meta ?? {}), tsNow);
    }
  })();
  return { ok: true, designId: access.row.id, ingested: clean.length, sensors: [...unitBySensor.keys()] };
}

const pointView = (r) => ({
  sensorId: r.sensor_id, ts: r.ts, value: r.value, unit: r.unit,
  quality: r.quality, meta: parseJson(r.meta_json, {}),
});

/**
 * Telemetry series for a design, oldest first. Optional sensorId and
 * from/to (epoch ms or ISO, inclusive). limit defaults 1000, max 10000.
 * queryTelemetry(db, { designId, userId?, sensorId?, from?, to?, limit? })
 */
export function queryTelemetry(db, { designId, userId = null, sensorId, from, to, limit } = {}) {
  const access = telemetryAccess(db, designId, userId, false);
  if (!access.ok) return access;
  const fromMs = from == null ? null : parseTs(from);
  const toMs = to == null ? null : parseTs(to);
  if (from != null && fromMs == null) return invalid("from must be epoch milliseconds or an ISO timestamp");
  if (to != null && toMs == null) return invalid("to must be epoch milliseconds or an ISO timestamp");
  const cap = Math.min(Math.max(Number.isInteger(limit) ? limit : 1000, 1), 10000);
  const rows = db.prepare(`
    SELECT * FROM conkay_telemetry
    WHERE design_id = ?
      AND (? IS NULL OR sensor_id = ?)
      AND (? IS NULL OR ts >= ?)
      AND (? IS NULL OR ts <= ?)
    ORDER BY ts, id LIMIT ?
  `).all(access.row.id, sensorId ?? null, sensorId ?? null,
    fromMs, fromMs, toMs, toMs, cap);
  return { ok: true, designId: access.row.id, points: rows.map(pointView) };
}

/** Latest point per sensor (or one sensor). latestTelemetry(db, { designId, userId?, sensorId? }) */
export function latestTelemetry(db, { designId, userId = null, sensorId } = {}) {
  const access = telemetryAccess(db, designId, userId, false);
  if (!access.ok) return access;
  const rows = db.prepare(`
    SELECT t.* FROM conkay_telemetry t
    WHERE t.design_id = ? AND (? IS NULL OR t.sensor_id = ?)
      AND t.ts = (SELECT MAX(ts) FROM conkay_telemetry
                  WHERE design_id = t.design_id AND sensor_id = t.sensor_id)
    ORDER BY t.sensor_id, t.rowid
  `).all(access.row.id, sensorId ?? null, sensorId ?? null);
  // Ties on ts: keep the last-inserted row per sensor.
  const bySensor = new Map();
  for (const r of rows) bySensor.set(r.sensor_id, r);
  return { ok: true, designId: access.row.id, latest: [...bySensor.values()].map(pointView) };
}

function driftSummary(sensorId, rows) {
  if (!rows.length) {
    return {
      sensorId, unit: null, count: 0, first: null, last: null,
      delta: null, deltaPct: null, min: null, max: null, mean: null, spanMs: 0,
    };
  }
  const first = rows[0], last = rows[rows.length - 1];
  const values = rows.map((r) => r.value);
  const delta = last.value - first.value;
  return {
    sensorId, unit: first.unit, count: rows.length,
    first: { ts: first.ts, value: first.value },
    last: { ts: last.ts, value: last.value },
    delta,
    deltaPct: first.value !== 0 ? (delta / Math.abs(first.value)) * 100 : null,
    min: Math.min(...values), max: Math.max(...values),
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    spanMs: last.ts - first.ts,
  };
}

/**
 * Drift summary for the twin: first/last/delta (+pct, min/max/mean) over
 * the window. With sensorId: one summary. Without: one per sensor.
 * telemetryDrift(db, { designId, userId?, sensorId?, from?, to? })
 */
export function telemetryDrift(db, { designId, userId = null, sensorId, from, to } = {}) {
  const q = queryTelemetry(db, { designId, userId, sensorId, from, to, limit: 10000 });
  if (!q.ok) return q;
  const rows = q.points.map((p) => ({ sensor_id: p.sensorId, ts: p.ts, value: p.value, unit: p.unit }));
  if (sensorId != null) return { ok: true, designId, drift: driftSummary(sensorId, rows) };
  const bySensor = new Map();
  for (const r of rows) {
    if (!bySensor.has(r.sensor_id)) bySensor.set(r.sensor_id, []);
    bySensor.get(r.sensor_id).push(r);
  }
  return {
    ok: true, designId,
    drift: [...bySensor.entries()].map(([id, rs]) => driftSummary(id, rs)),
  };
}
