// server/lib/conkay/build/family-tree.js
//
// Family tree of inventions (wild sweep F2). A person shares a saved ConKay
// build and chooses whether others may build on it (off unless they turn it
// on). Another person presses "Make my own version" and gets a copy that is
// theirs; the original never changes. The tree shows who a design came from
// and what came from it, what changed at each step and whether each version
// passed the checks we ran (its stored report counts).
//
// Credit, never amounts: every non-self ancestor gets a registerCitation
// attempt (economy/royalty-cascade.js, untouched) at copy time, but only on
// a truthful consent basis — an ancestor who allowed versions, or whose
// owner granted allow_citation. Shared-for-viewing is NOT citation consent
// and is never passed to the gate as "public". Partial credit is reported
// plainly in the copy result; the message never claims the line "stays
// attached" when a credit could not be recorded. What any royalty or
// licence would mean is Claude's later work; nothing here shows or moves
// money.
//
// Copy payload is an allowlist, not the row. Allow-versions consent covers
// the design itself — geometry, materials and solver inputs — which is what
// the shared surface stands behind. It does not cover the working brief,
// answers, report headline/text, plan summary/assumptions/sources, design
// name/id, node names or unknown extra fields: none of those are shown on
// the shared surface and none are copied, so re-sharing a copy cannot
// launder them. Design identifiers are genericised too (parts become
// part-N, joints/members/cases likewise) and enum strings in known solver
// keys survive only when they are in that key's real vocabulary (shape,
// kind, axis, salt, component-library id, …), so a one-token client name
// planted in a solver key cannot launder through a re-share either. A
// shared design can be viewed read-only through the same sanitized
// allowlist (sharedDesignView) before any copy press, view-only included.
// launder a now-private ancestor's brief to a third person. The copy gets a
// generic brief/name, a fresh design id, generic node names, sanitized
// materials/props (known solver keys, quantity/enum strings only) and a
// report reduced to verdict + checked pass/fail counts.
//
// Privacy is server-side, not hidden in the UI: a build that is not shared
// and not the viewer's own appears in a tree only as "a private design"
// with exact minimal keys. Descendant traversal stops at a private node —
// its subtree is collapsed to that one placeholder, so a private version's
// branching/depth and anything behind it (even a shared grandchild) is not
// revealed through the tree. A deleted build is its own state ("a version
// that is no longer there"), never labelled private. Turning sharing off
// redacts prospectively; turning allow-versions off stops new copies and
// keeps existing copies and their credit exactly as they are.
//
// Builds are not DTUs, so dtu_surface.provenance_trail / where_used and
// dtus.lineageTree cannot carry this tree (they walk DTU citation/surface
// records). conkay_build_lineage (migration 556) is the structured parent
// line for builds; registerCitation still records the credit chain.
//
// Claude seams, named in the handoff: royalty/licence meaning of a credit
// record, final security review and final look.

import crypto from "node:crypto";
import { registerCitation } from "../../../economy/royalty-cascade.js";
import { listParameters } from "./edit.js";
import { getComponent } from "../components/index.js";
import { getMaterial } from "../materials/index.js";
import { parseAmount } from "../units/universal.js";
import { CAD_BODY_OPTIONAL } from "../cad/body-params.js";

export const FAMILY_SOURCE_KINDS = ["manual_copy", "overnight_winner"];
export const FAMILY_MAX_ANCESTORS = 50;
export const FAMILY_MAX_DESCENDANT_DEPTH = 6;
export const FAMILY_MAX_NODES = 120;

const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const now = () => Date.now();
const isGuest = (userId) => !userId || String(userId) === "anon";
const authRequired = () => ({ ok: false, error: "auth_required", message: "Sign in to use the family tree." });
const notReady = () => ({ ok: false, error: "not_ready", message: "The family tree is not set up on this server yet." });
const notFound = () => ({ ok: false, error: "not_found", message: "That design was not found." });
const badBoolean = (field) => ({
  ok: false, error: "bad_boolean",
  message: `${field} must be true or false — it was not changed.`,
});
/** Strict boolean: only true/false/null/undefined pass; "false" never turns anything on. */
function strictBool(value, field) {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "boolean") return { ok: false, result: badBoolean(field) };
  return { ok: true, value };
}

const REQUIRED_COLUMNS = {
  conkay_builds: ["id", "user_id", "brief", "answers_json", "plan_json", "report_json", "status"],
  conkay_build_sharing: ["build_id", "owner_id", "shared", "allow_versions", "updated_at"],
  conkay_build_lineage: ["child_build_id", "parent_build_id", "parent_owner_id", "copied_by",
    "source_kind", "copy_slot", "run_id", "version_id", "created_at"],
};

const REQUIRED_CLAIM_INDEXES = ["idx_conkay_lineage_manual_claim", "idx_conkay_lineage_winner_claim"];

/**
 * Shape truth, fail closed: required columns AND the unique claim indexes
 * must exist. Columns alone overclaim — a hand-made lineage table with
 * duplicate claim rows has the columns but no claim protection, and the
 * copy claim depends on those indexes (migration 556 repairs the shape).
 */
export function hasFamilyTables(db) {
  try {
    if (!db) return false;
    for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
      const present = new Set(
        db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((r) => r.name),
      );
      if (!columns.every((c) => present.has(c))) return false;
    }
    const indexes = new Map(
      db.prepare("SELECT name, \"unique\" AS uniq FROM pragma_index_list('conkay_build_lineage')")
        .all().map((r) => [r.name, r.uniq]),
    );
    return REQUIRED_CLAIM_INDEXES.every((name) => indexes.get(name) === 1);
  } catch { return false; }
}

function buildRow(db, buildId) {
  return db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(String(buildId || "")) || null;
}

function sharingRow(db, buildId) {
  return db.prepare("SELECT * FROM conkay_build_sharing WHERE build_id = ?").get(String(buildId || "")) || null;
}

/**
 * Sharing state validated against the build's real owner. A corrupt row
 * whose owner_id is not the build owner fails closed: private, no versions.
 */
function sharingForRow(db, row) {
  if (!row) return { shared: false, allowVersions: false, updatedAt: null };
  const s = sharingRow(db, row.id);
  if (!s || String(s.owner_id) !== String(row.user_id)) {
    return { shared: false, allowVersions: false, updatedAt: null };
  }
  return { shared: !!s.shared, allowVersions: !!s.allow_versions, updatedAt: s.updated_at ?? null };
}

/** Sharing state for a build; no row (or a corrupt row) means private. */
export function sharingOf(db, buildId) {
  return sharingForRow(db, buildRow(db, buildId));
}

function ownerName(db, userId, viewerId) {
  if (userId === viewerId) return "you";
  try {
    const row = db.prepare("SELECT username FROM users WHERE id = ?").get(String(userId));
    const name = row?.username ? String(row.username) : "";
    // Never display an email-shaped legacy username as the maker name.
    if (name && !name.includes("@")) return name;
  } catch { /* users table shape differs in some test DBs */ }
  return "a Concord maker";
}

/** Can this viewer see this build's details? Owner, or the owner shared it. */
function canSee(db, row, viewerId) {
  if (!row || isGuest(viewerId)) return false;
  if (row.user_id === viewerId) return true;
  return sharingForRow(db, row).shared;
}

function designName(row) {
  const plan = parse(row?.plan_json, null);
  return plan?.ir?.design?.name || null;
}

/** Whether the stored report passed the checks we ran — real counts only. */
export function checkSummary(row) {
  const report = parse(row?.report_json, null);
  const checked = Array.isArray(report?.checked) ? report.checked : null;
  if (!checked || !checked.length) {
    return { state: "not_checked", label: "not checked yet", passed: 0, failed: 0, total: 0 };
  }
  const passed = checked.filter((c) => c?.pass).length;
  const failed = checked.length - passed;
  return {
    state: failed ? "some_failed" : "passed",
    label: failed
      ? `passed ${passed} of ${checked.length} checks we ran — ${failed} did not pass`
      : checked.length === 1 ? "passed the 1 check we ran" : `passed the ${checked.length} checks we ran`,
    passed, failed, total: checked.length,
  };
}

/**
 * The viewer's manual copies of a parent, validated against live builds.
 * A deleted copy is a distinct state, never a dead "already copied" id.
 */
function myCopyState(db, userId, parentId) {
  const rows = db.prepare(
    `SELECT child_build_id, copy_slot FROM conkay_build_lineage
     WHERE copied_by = ? AND parent_build_id = ? AND source_kind = 'manual_copy'
     ORDER BY copy_slot`,
  ).all(String(userId), String(parentId));
  let live = null;
  let deleted = false;
  let maxSlot = -1;
  for (const r of rows) {
    maxSlot = Math.max(maxSlot, r.copy_slot);
    if (buildRow(db, r.child_build_id)) { if (!live) live = r; }
    else deleted = true;
  }
  return {
    myCopyBuildId: live?.child_build_id || null,
    myCopySlot: live?.copy_slot ?? null,
    myCopyDeleted: deleted && !live,
    hadDeletedCopy: deleted,
    maxSlot,
  };
}

/**
 * Owner-only sharing switches. `shared` makes the design visible to signed-in
 * people (tree node details + the shared list); `allowVersions` additionally
 * lets them make their own version of the design itself (geometry/materials/
 * solver inputs — never the brief, answers or report text). Allow without
 * shared is refused. Turning either off never touches existing copies or
 * their credit.
 */
export function setBuildSharing(db, { userId, buildId, shared, allowVersions } = {}) {
  if (!hasFamilyTables(db)) return notReady();
  if (isGuest(userId)) return authRequired();
  const sharedArg = strictBool(shared, "shared");
  if (!sharedArg.ok) return sharedArg.result;
  const allowArg = strictBool(allowVersions, "allowVersions");
  if (!allowArg.ok) return allowArg.result;
  const row = buildRow(db, buildId);
  if (!row || row.user_id !== userId) return notFound();
  const current = sharingForRow(db, row);
  const nextShared = sharedArg.value == null ? current.shared : sharedArg.value;
  const nextAllow = allowArg.value == null ? current.allowVersions : allowArg.value;
  if (nextAllow && !nextShared) {
    return {
      ok: false, error: "share_first",
      message: "Share the design first — people cannot build on a design they cannot see. Turn sharing on, then allow versions.",
    };
  }
  const ts = now();
  try {
    db.pragma("busy_timeout = 5000");
    db.transaction(() => {
      db.prepare(`INSERT INTO conkay_build_sharing (build_id, owner_id, shared, allow_versions, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(build_id) DO UPDATE SET owner_id = excluded.owner_id, shared = excluded.shared,
          allow_versions = excluded.allow_versions, updated_at = excluded.updated_at`)
        .run(row.id, userId, nextShared ? 1 : 0, nextAllow ? 1 : 0, ts);
    }).immediate();
  } catch (e) {
    if (isBusy(e)) return busyResult();
    throw e;
  }
  return {
    ok: true, buildId: row.id, name: designName(row),
    shared: nextShared, allowVersions: nextAllow, updatedAt: ts,
    note: !nextShared
      ? "Private again. Existing copies and their credit stay; in other people's trees this design shows only as “a private design”, and versions behind it are not shown through it."
      : nextAllow
        ? "Shared, and others may view the design itself and make their own version of it — not your brief, answers or report text. Part names and design identifiers are genericised in the view and the copy. Their copy is theirs; your original never changes. Credit is recorded for ancestors who allowed versions or citation, and any partial credit is reported plainly."
        : "Shared for viewing: others can view the design itself (parts, materials, loads and check counts — never your brief, answers or report text), but cannot make their own version, and viewing alone does not record citation credit, until you allow versions.",
  };
}

/** The viewer's own sharing state + whether they already copied this build. */
export function familySettings(db, { userId, buildId } = {}) {
  if (!hasFamilyTables(db)) return notReady();
  if (isGuest(userId)) return authRequired();
  const row = buildRow(db, buildId);
  if (!row) return notFound();
  const mine = row.user_id === userId;
  const sharing = sharingForRow(db, row);
  if (!mine && !sharing.shared) return notFound();
  const copy = myCopyState(db, userId, row.id);
  return {
    ok: true, buildId: row.id, name: designName(row), mine,
    owner: ownerName(db, row.user_id, userId),
    shared: sharing.shared, allowVersions: sharing.allowVersions,
    canCopy: !mine && sharing.shared && sharing.allowVersions,
    myCopyBuildId: copy.myCopyBuildId,
    myCopyDeleted: copy.myCopyDeleted,
    checks: checkSummary(row),
  };
}

/** Shared designs a signed-in person can see, paginated with true totals. */
export function listSharedBuilds(db, { userId, limit = 30, offset = 0 } = {}) {
  if (!hasFamilyTables(db)) return notReady();
  if (isGuest(userId)) return authRequired();
  const cap = Math.min(100, Math.max(1, Math.round(Number(limit)) || 30));
  const off = Math.max(0, Math.round(Number(offset)) || 0);
  const where = `FROM conkay_build_sharing s JOIN conkay_builds b ON b.id = s.build_id
    WHERE s.shared = 1 AND s.owner_id = b.user_id AND b.user_id != ?`;
  const total = db.prepare(`SELECT COUNT(*) AS n ${where}`).get(String(userId)).n;
  const rows = db.prepare(`
    SELECT b.*, s.allow_versions, s.updated_at AS shared_at ${where}
    ORDER BY s.updated_at DESC, b.id LIMIT ? OFFSET ?`).all(String(userId), cap, off);
  const nextOffset = off + rows.length < total ? off + rows.length : null;
  return {
    ok: true,
    total, limit: cap, offset: off,
    truncated: nextOffset != null,
    nextOffset,
    shared: rows.map((row) => {
      const copy = myCopyState(db, userId, row.id);
      return {
        buildId: row.id, name: designName(row) || "Untitled design",
        owner: ownerName(db, row.user_id, userId),
        allowVersions: !!row.allow_versions, sharedAt: row.shared_at,
        checks: checkSummary(row),
        myCopyBuildId: copy.myCopyBuildId,
        myCopyDeleted: copy.myCopyDeleted,
      };
    }),
  };
}

/**
 * Read-only view of a shared design, before any copy press (pass 3).
 * "Shared for viewing" must mean viewable: parts with geometry, material
 * properties, loads, limits and check counts — served from the SAME
 * sanitized allowlist a copy carries, so the view can never exceed copy
 * consent and exactly matches what "Make my own version" would transfer.
 * Brief, answers and report text are never in the payload. Private (or
 * corrupt-sharing) designs read as not_found; viewing never grants copy.
 */
export function sharedDesignView(db, { userId, buildId } = {}) {
  if (!hasFamilyTables(db)) return notReady();
  if (isGuest(userId)) return authRequired();
  const row = buildRow(db, buildId);
  if (!row) return notFound();
  const mine = row.user_id === userId;
  const sharing = sharingForRow(db, row);
  if (!mine && !sharing.shared) return notFound();
  const payload = sanitizedCopy(row, designName(row) || "Shared design");
  const ir = parse(payload.planJson, null)?.ir || {};
  const copy = myCopyState(db, userId, row.id);
  return {
    ok: true, buildId: row.id, name: designName(row) || "Untitled design",
    owner: ownerName(db, row.user_id, userId), mine,
    shared: sharing.shared, allowVersions: sharing.allowVersions,
    canCopy: !mine && sharing.shared && sharing.allowVersions,
    myCopyBuildId: copy.myCopyBuildId,
    myCopyDeleted: copy.myCopyDeleted,
    checks: checkSummary(row),
    design: {
      parts: ir.nodes || [],
      materials: ir.materials || {},
      loadCases: ir.loadCases || [],
      requirements: ir.requirements || [],
    },
    note: sharing.allowVersions
      ? "This is exactly what your own version would carry: the design itself, with part names and identifiers genericised. The brief, answers and report text are not included."
      : "Shared for viewing: this is the design itself, with part names and identifiers genericised. The brief, answers and report text are not included, and versions are not allowed.",
  };
}

function lineageRow(db, childBuildId) {
  return db.prepare("SELECT * FROM conkay_build_lineage WHERE child_build_id = ?").get(String(childBuildId || "")) || null;
}

/** Full ancestor chain, nearest first. Terminates even on corrupt cycles. */
function ancestorChain(db, buildId) {
  const out = [];
  const seen = new Set([String(buildId)]);
  let cursor = String(buildId);
  let cycle = false;
  for (;;) {
    const row = lineageRow(db, cursor);
    if (!row) break;
    const parentId = String(row.parent_build_id);
    if (seen.has(parentId)) { cycle = true; break; }
    seen.add(parentId);
    out.push({
      buildId: parentId, sourceKind: row.source_kind, runId: row.run_id,
      versionId: row.version_id, createdAt: row.created_at,
    });
    cursor = parentId;
  }
  return { ancestors: out, cycle };
}

/** Ancestor build ids, nearest first, capped with an exact omitted count. */
export function ancestorIds(db, buildId, cap = FAMILY_MAX_ANCESTORS) {
  const { ancestors, cycle } = ancestorChain(db, buildId);
  const shown = cap === Infinity ? ancestors : ancestors.slice(0, cap);
  return {
    ancestors: shown,
    truncated: cycle || shown.length < ancestors.length,
    omitted: cycle ? null : ancestors.length - shown.length,
    cycle,
  };
}

/**
 * A design can never become its own ancestor. The full chain is walked
 * (seen-set bounded by the table), whichever path derived the child.
 */
export function assertNoCycle(db, { childBuildId, parentBuildId } = {}) {
  if (!childBuildId || !parentBuildId) return { ok: false, error: "missing_ids" };
  if (String(childBuildId) === String(parentBuildId)) {
    return { ok: false, error: "own_ancestor", message: "A design cannot come from itself." };
  }
  const { ancestors } = ancestorChain(db, parentBuildId);
  if (ancestors.some((a) => a.buildId === String(childBuildId))) {
    return { ok: false, error: "own_ancestor", message: "That would make this design its own ancestor, so it was refused." };
  }
  return { ok: true };
}

const isBusy = (e) => e?.code === "SQLITE_BUSY" || e?.code === "SQLITE_BUSY_SNAPSHOT"
  || /database is locked|SQLITE_BUSY/i.test(String(e?.message || e));
const busyResult = () => ({
  ok: false, error: "busy_try_again",
  message: "The server was busy recording that just now — nothing was changed. Press again.",
});

/**
 * Record one derivation. The unique indexes are the claim: a second caller
 * for the same manual copy slot / overnight winner gets the existing child
 * back instead of a second build. Returns { ok, existing?, childBuildId }.
 */
export function recordLineage(db, { childBuildId, parentBuildId, parentOwnerId, copiedBy, sourceKind, copySlot = 0, runId = null, versionId = null } = {}) {
  if (!hasFamilyTables(db)) return notReady();
  if (!FAMILY_SOURCE_KINDS.includes(sourceKind)) return { ok: false, error: "bad_source_kind" };
  const cycle = assertNoCycle(db, { childBuildId, parentBuildId });
  if (!cycle.ok) return cycle;
  const existingChild = lineageRow(db, childBuildId);
  if (existingChild) {
    return existingChild.parent_build_id === String(parentBuildId)
      ? { ok: true, existing: true, childBuildId }
      : { ok: false, error: "already_has_parent", message: "This design already has a parent in the family tree." };
  }
  try {
    db.prepare(`INSERT INTO conkay_build_lineage
      (child_build_id, parent_build_id, parent_owner_id, copied_by, source_kind, copy_slot, run_id, version_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(String(childBuildId), String(parentBuildId), String(parentOwnerId), String(copiedBy),
        sourceKind, Math.max(0, Math.round(Number(copySlot)) || 0), runId || null, versionId || null, now());
    return { ok: true, existing: false, childBuildId };
  } catch (e) {
    if (isBusy(e)) return busyResult();
    if (!/unique constraint/i.test(String(e?.message || e))) throw e;
    const winner = sourceKind === "manual_copy"
      ? db.prepare("SELECT child_build_id FROM conkay_build_lineage WHERE copied_by = ? AND parent_build_id = ? AND copy_slot = ? AND source_kind = 'manual_copy'")
        .get(String(copiedBy), String(parentBuildId), Math.max(0, Math.round(Number(copySlot)) || 0))
      : db.prepare("SELECT child_build_id FROM conkay_build_lineage WHERE run_id = ? AND version_id = ? AND source_kind = 'overnight_winner'")
        .get(String(runId), String(versionId));
    return winner
      ? { ok: true, existing: true, childBuildId: winner.child_build_id }
      : { ok: false, error: "lineage_claim_lost", message: "That version was just recorded by another press. Refresh and it will be there." };
  }
}

/**
 * Winners opened before F2 have no lineage row; the overnight version row
 * that opened them is the record of where they came from, so derive the
 * structured row from it once, on first read. No-op when tables are absent.
 */
export function ensureWinnerLineage(db, buildId) {
  try {
    if (!hasFamilyTables(db) || lineageRow(db, buildId)) return null;
    const version = db.prepare(
      "SELECT v.id AS version_id, v.run_id, r.build_id AS parent_build_id, r.owner_id FROM conkay_overnight_versions v JOIN conkay_overnight_runs r ON r.id = v.run_id WHERE v.opened_build_id = ? LIMIT 1",
    ).get(String(buildId));
    if (!version) return null;
    const parent = buildRow(db, version.parent_build_id);
    if (!parent) return null;
    return recordLineage(db, {
      childBuildId: String(buildId), parentBuildId: parent.id, parentOwnerId: parent.user_id,
      copiedBy: version.owner_id, sourceKind: "overnight_winner",
      runId: version.run_id, versionId: version.version_id,
    });
  } catch { return null; }
}

// ── Copy payload allowlist ────────────────────────────────────────────────
// Retained, and why: node geometry/position/material and known solver
// props (the design allow-versions consents to transfer), edges between
// retained nodes, top-level load cases/requirements (solver demands),
// material numeric properties (solvers need them; source text dropped),
// report verdict + checked pass/fail counts (the check label the shared
// surface already shows). Dropped/genericised: brief, answers, summary,
// questions, assumptions, sources, report headline/check text, design
// name/id (fresh), node names (derived from structural id), material
// labels/sources, and every unknown field at every level. Strings survive
// only as validated quantities or short enum/id tokens in known keys.

const ID_LIKE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const ENUM_LIKE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const QUANTITY_LIKE = /^[-+]?(\d+(\.\d+)?|\d+\/\d+)(\s*[A-Za-zµ°][A-Za-z0-9µ°/^·²³.-]*)?$/;
const STRING_KEYS = new Set([
  "shape", "kind", "type", "material", "axis", "role", "component", "salt",
  "fix", "part", "member", "node", "i", "j", "id", "support", "fayingSurface",
  "holeType", "fatigueCategory", "dim", "solver", "function", "train",
  "trains", "components", "requires", "anyOf", "dcBus", "contacts",
  "dragCoefficientFrom", "frontalAreaFrom", "stanceLegBodies",
]);
const PROP_KEYS = new Set([
  "frameModel", "pressureVessel", "chemistry", "vehicle", "micromechanics",
  "holePattern", "mass", "viscoelastic", "impact", "environment",
  "holeDiameter", "edgeDistance", "fea", "massState", "eccentricity",
  "component", "material", "magnetics", "gait", "electrical", "axis",
  "stability", "em", "battery", "formulation", "fatigue", "pretension",
  "tubBox", "stressArea", "shearPlanes", "fayingSurface", "role",
  "massSource", "limb", "kind", "tipping", "support", "netAreaEffective",
  "holeType", "flangeThickness", "shearLagFactor", "maxPower", "aero",
  "speed", "angleOfAttack", "cooling", "startTemperature", "fill",
  "batteryPack", "power", "series", "parallel", "ambient", "health",
  "conduction", "conductivity", "value", "waterChemistry", "solutes",
  "salt", "temperature", "pressure", "T0", "P0", "masses", "x", "y", "z",
  "F", "M", "w", "node", "member", "fix", "i", "j", "part", "id", "type",
  "shape", "count", "diameter", "thickness", "width", "height", "radius",
  "depth", "angle", "force", "load", "velocity", "acceleration", "torque",
  "voltage", "current", "resistance", "capacitance", "inductance",
  "frequency", "period", "amplitude", "damping", "stiffness", "coefficient",
  "friction", "efficiency", "ratio", "fraction", "area", "volume",
  "density", "modulus", "strength", "yield", "ultimate", "hardness",
  "innerRadius", "innerRadiusM", "wallThickness", "wallThicknessM",
  "length", "lengthM", "workingPressure", "nwp", "nwpPa", "wallStrength",
  "wallStrengthPa", "lo", "hi", "si", "dim", "min", "max", "target",
  "pointLoad", "loads", "nodes", "members", "supports", "loadCases",
  "nodal", "udl", "factorOfSafety", "chord", "sections", "clearance",
  "outerDiameter", "wall", "flangeWidth", "webThickness", "fillet", "skin",
]);

// Pass 4 (F2-AUDIT-3 defect 1): solver-read (ctx.get "props.…") and
// catalogue-example props keys, swept so a copy/view cannot silently
// drop whole solver-input classes (fatigue trio, corrosion declaration,
// kFactor…). Values still pass cleanString: numbers/booleans/quantities
// carry, strings only in a real vocabulary below. The completeness pin
// derives this list from the solver + catalogue sources, so the next
// domain cannot thin silently. Keys intentionally not carried are named
// in FAMILY_COPY_DROPPED_PROP_KEYS with the reason.
const SOLVER_PROP_KEYS = [
  "C11", "C12", "C13", "C14", "C33", "C44",
  "E", "Einf", "I", "Ixx", "Ixy", "Ixz",
  "Iyy", "Iyz", "Izz", "Kt", "L1", "L2",
  "L3", "P", "R", "R_th", "T", "T_ambK",
  "T_maxK", "a", "aabb", "acceptance", "actuation", "actuation.thermal",
  "actuation.torqueScreen", "actuator", "actuatorMap", "actuatorSpec", "airDensity", "allowableSectionLoss",
  "allowableStress", "ambientK", "angleFromVertical", "anyOf", "articulatedBody", "aspectRatio",
  "axle", "basis", "batteryBudget", "bbox", "bending", "blockShearPath",
  "bodies", "brakeThermal", "capacity", "capacityWh", "capturePointReach", "cell",
  "cfd", "chassisLoadFactor", "classId", "coP", "com", "comFraction",
  "comHeight", "comInit", "comMass", "comOffsetFromAnkleM", "comPos", "comTrajectory",
  "comVel", "components", "conductivityWmK", "constituents", "contacts", "controllerEfficiency",
  "coolantLoop", "critical", "crystal", "cte", "cx", "cy",
  "cycles", "dcBudget", "dcBus", "dcdcEfficiency", "decelerationG", "densityKgM3",
  "designLifeYears", "df", "displacementLimit", "distributed", "domain", "dragCoefficient",
  "dragCoefficientFrom", "drivelineEfficiency", "dt", "durationS", "dutyCycle", "dynamic",
  "dynamics", "dynamics.forwardDeps", "dynamics.fullBody", "dynamics.parameterId", "edgeDistancePerpendicular", "effectiveMassKg",
  "electrical.batteryBudget", "electrical.motorThermal", "endA", "endB", "energyWh", "envelope",
  "fatigueCategory", "fatigueCycles", "fatigueStressRange", "fcen", "fibreLengthM", "finalDrive",
  "foot", "footLengthM", "footPatch", "footWidth", "footstepSequence", "forwardDeps",
  "fractions", "frames", "frequencyHz", "frictionCoeff", "frictionCoefficient", "frontAxleX",
  "frontShare", "frontalArea", "frontalAreaFrom", "fuelType", "fullBody", "function",
  "gait.capturePointReach", "gait.footstepSequence", "gait.preview", "gait.slope", "gait.swingCollision", "gearRatio",
  "gearRatios", "glass", "gravity", "grossArea", "h", "h2Vessel",
  "halfX", "halfY", "hdpe", "hip", "hipPos", "holding",
  "icpPos", "icpVel", "impedance", "inertia", "initialTempC", "innerAreaM2",
  "interfacialShearStrengthPa", "irradianceDaily", "jointOmegaRad", "jointType", "joints", "k",
  "kFactor", "kd", "kinematics", "kinematics.legIK", "kinematics.rangeCheck", "kinematics.selfCollision",
  "knee", "kp", "layers", "legIK", "lever", "lewisNielsen",
  "limits", "linerThicknessM", "linkAxis", "linkLengthM", "linkOriginLocal", "links",
  "loadIndex", "logical", "mass.inertiaMoment", "massBudget", "massKg", "massRequirement",
  "matrixStressAtFailurePa", "maxContinuousA", "maxFluxDensity", "maxInputRpm", "maxReflectance", "maxSimultaneousPeak",
  "maxStepLengthM", "maxTempK", "maxTorqueNm", "maxV", "maxX", "maxY",
  "mesh", "minClearanceM", "minFluxDensity", "minTransmittance", "minV", "minX",
  "minY", "motor", "motorThermal", "muR", "n", "nIncident",
  "nSubstrate", "nameplateW", "noctC", "nominal", "nominalV", "normal",
  "nu", "omega", "operatingHoursPerDay", "orientationFactor", "origin", "outerRadiusM",
  "p", "padRadialHeightM", "panel", "payloadKg", "pct", "peakCurrentA",
  "peakPowerRpm", "peakTorqueNm", "peakW", "permeability", "phases", "pipeNetwork",
  "poisson", "policy", "pos", "pose", "positionW", "preview",
  "previewHorizonS", "probes", "process", "profile", "prony", "properties",
  "pushImpulseNs", "pushRecovery", "q", "qInit", "qddot", "qdot",
  "qdotInit", "r", "rail", "range", "rangeCheck", "ratedCurrentA",
  "ratedTorqueNm", "rearAxleX", "redlineRange", "redlineRpm", "referenceTempC", "regions",
  "requires", "reserveFraction", "resistanceOhm", "resolution", "robotics", "robotics.impedance",
  "rollingResistance", "rootAt", "rotationW", "rotor", "rotorHeatShare", "rotorsOnAxle",
  "samplePeriod", "samples", "schema", "selfCollision", "serviceAccess", "share",
  "size", "slope", "slopeDeg", "solar", "solidusC", "solution",
  "specificHeatJkgK", "speedLimiter", "speedMax", "speedRating", "stability.dynamic", "stability.pressure",
  "stability.pushRecovery", "stanceLegBodies", "stanceWidth", "standLoadFactor", "startCom", "state",
  "statedTotal", "step", "stepDuration", "stepLandingPos", "steps", "strain",
  "strainAmplitude", "stressRangePa", "successCriterion", "supportFootPos", "supportKind", "supportPatch",
  "swingCollision", "swingFootTrajectory", "systemLosses", "t", "tStubA", "tStubB",
  "targetFootPos", "tau", "tau_th", "tempCoeffPctPerC", "temperatureC", "temperatureK",
  "tensileStrength", "terms", "thermal", "thermalCapacitanceJK", "thermalResistanceKW", "thigh",
  "threadsExcluded", "timesS", "tireMaxSpeedKmh", "tireRadius", "tolerance", "torqueContinuous",
  "torqueLimitNm", "torqueNm", "torquePeak", "torqueScreen", "totalNormalForceN", "train",
  "trains", "tree", "tributaryWidth", "trigonal", "tubOpenings", "typicalW",
  "uncertainty", "unit", "usableFraction", "v", "voltageV", "vx",
  "vy", "walk", "walkFraction", "walkLoadFactor", "waterVolumeL", "widthM",
  "windingResistanceOhm", "worldFrame", "x0", "x1", "xDesired", "y0",
  "y1", "youngsModulus", "zmpTrajectory", "face", "metric", "jointLimits",
  "minRad", "maxRad", "swingFoot", "supportFoot", "maxTorque", "gains",
];
for (const k of SOLVER_PROP_KEYS) PROP_KEYS.add(k);

// Pass 5 (F2-AUDIT-4 defects 1–2): declared inputs the pass-4 derivation
// missed — validator-schema keys (kind-qualified props paths),
// catalogue.js example keys, direct props reads — plus the
// presence/structured keys whose drop reasons misdescribed them
// (notFitted/applicability/massExcludes/drawing carry sanitized below).
// The completeness pin now derives from all of those sources, so every
// declared key is carried here or named in FAMILY_COPY_DROPPED_PROP_KEYS.
const DECLARED_PROP_KEYS = [
  // Validator schema + direct reads (bolt-joint inputs, make buy-vs-make).
  "spacing", "holeCountLoadDirection", "boltPretension", "plateGrossWidth",
  "boltCoordinates", "loadVector", "grade", "qty", "flangeYield",
  "purchased", "shear", "tension", "axial", "moment",
  // catalogue.js example inputs (thermal/pipe/chemistry/bolt-screen/…).
  "Tinf", "air", "at", "awg", "axialForceN", "base", "boltScreen", "bolts",
  "crash", "emissivity", "energyJ", "fluid", "from", "fuel", "geometry",
  "head", "joint", "joint.boltScreen", "kinematicViscosity", "left", "link",
  "liquid", "maxVoltageDrop", "mechanism", "minFlow", "minRuntime",
  "molarMass", "momentNm", "mustLift", "openToAir", "op", "oxidizer", "pH",
  "phi", "plates", "prandtl", "resistivity", "right", "roughness",
  "shearForceN", "specificHeat", "stallAngle", "supply", "targetTemperature",
  "tiltRequired", "to", "ultimatePa", "viscosity", "wallConductivity",
  "wire", "yieldPa",
  // Presence/structured solver keys (sanitized in cleanValue) + their
  // structured subkeys.
  "notFitted", "applicability", "massExcludes", "massCoveredElsewhere",
  "drawing", "field", "required", "actual", "mismatches", "unchecked", "ok",
];
for (const k of DECLARED_PROP_KEYS) PROP_KEYS.add(k);
export const FAMILY_COPY_PROP_KEYS = PROP_KEYS;
export const FAMILY_COPY_DROPPED_PROP_KEYS = {
  "actuatorSpecs": "per-link spec map keyed by link id; not genericised (seam)",
  "assembly": "assembly label/reference with no vocabulary; structure carries via edges",
  "basisNote": "free-text basis note (provenance prose)",
  "body": "compiler body reference, regenerated on the copy",
  "bodyShell": "compiler-generated packaging layout, regenerated from vehicle/seats/components",
  "claim": "free-text claim prose",
  "claimRef": "provenance claim reference",
  "construction": "free-text construction description, no vocabulary",
  "covers": "free-text coverage list",
  "designChoices": "compiler packaging choices, regenerated on the copy",
  "designChoice": "free-text design-choice prose, no vocabulary",
  "needs": "applicability needs list of provide-tokens; mismatch/unchecked structure carries, needs do not",
  "output": "external engine request output name in an engineRun payload; not carried",
  "smiles": "external engine request molecule string in an engineRun payload; not carried",
  "dimensionsSource": "provenance source text",
  "dragCoefficientSource": "provenance source text",
  "engine": "external engine request identity; engineRun payloads are not carried",
  "engineRun": "external engine request payload may embed private inputs; not carried",
  "estimates": "estimate prose/metadata, not declared solver scalars",
  "filler": "free-text filler description, no vocabulary",
  "finalDriveSource": "provenance source text",
  "frontalAreaSource": "provenance source text",
  "gearRatiosSource": "provenance source text",
  "integrator": "dynamics integrator label with no vocabulary",
  "linkId": "link identifier reference; not genericised (seam)",
  "method": "free-text method prose",
  "model": "free-text model label, no vocabulary",
  "name": "free-text name",
  "number": "drawing/document number metadata",
  "packaging": "compiler-generated packaging layout, regenerated from vehicle/seats/components",
  "parameterId": "parameter identifier reference with no genericisation map",
  "parent": "link-tree parent id; link ids genericise only with a tree map (seam)",
  "planArgs": "nested planner arguments; not genericised (seam)",
  "reason": "free-text reason prose",
  "recovered": "recovered-value provenance metadata",
  "redlineBasis": "free-text basis prose",
  "request": "external engine request payload; not carried",
  "robotTree": "nested robot tree with link ids; not genericised (seam)",
  "solarPanel": "panel label/reference with no vocabulary",
  "source": "provenance source text",
  "stopFromRequirement": "requirement reference with no genericisation map",
  "tipMassFrom": "node reference in a nested dynamics block; not genericised (seam)",
  "tireMaxSpeedSource": "provenance source text",
  "title": "free-text title",
  "unitCost": "money is off; cost figures are not carried",
  "unitCostSource": "provenance source text",
  "url": "external URL",
};

// Pass 6 (F2-AUDIT-5 defect 1): geometry swept like props — catalogue
// example geometry, the shapes.js profile contract, cad-body
// LENGTHS/NUMBERS/skinOffset, design-ir shape params and geometry.X reads
// all carry sanitized or are named dropped below. The completeness pin
// derives the key list from those sources, so the next geometry class
// cannot thin silently (extrude profile/holes, revolve outline/angle,
// loft section at/shape/naca/twist/offset and 40 of 42 cad-body keys
// dropped before this pass; the copy did not open).
const GEOMETRY_KEYS = new Set([
  "shape", "length", "width", "height", "thickness", "diameter",
  "outerDiameter", "wall", "flangeWidth", "flangeThickness", "webThickness",
  "fillet", "skin", "depth", "clearance", "radius",
  // Profile shapes (geometry/shapes.js) + shell area (design-ir SHAPES).
  "profile", "holes", "outline", "angle", "sections", "area",
  // Declared geometry reads: cad-body required skinOffset, joint-screening
  // edgeDistance/holeDiameter, bolt geometry stressArea (validator schema).
  "skinOffset", "edgeDistance", "holeDiameter", "stressArea",
  // Cad-body optional geometry, single-sourced from cad/body-params.js.
  ...CAD_BODY_OPTIONAL.lengths, ...CAD_BODY_OPTIONAL.numbers,
]);
export const FAMILY_COPY_GEOMETRY_KEYS = GEOMETRY_KEYS;
// Loft section + hole-circle subkeys (shapes.js contract).
const GEOMETRY_SECTION_KEYS = new Set([
  "at", "shape", "width", "height", "chord", "naca", "twist", "offset",
  "circle", "diameter",
]);
export const FAMILY_COPY_GEOMETRY_SECTION_KEYS = GEOMETRY_SECTION_KEYS;
export const FAMILY_COPY_DROPPED_GEOMETRY_KEYS = {
  "derived": "compiled section/solid properties, regenerated when the copy opens",
  "capacity": "compiled revolve capacity, regenerated when the copy opens",
  "capacityProfile": "compiled revolve capacity profile, regenerated when the copy opens",
  "inner": "compiled revolve inner outline, regenerated from outline + wall",
  "circles": "compiled hole circles, regenerated from holes",
  "verification": "geometry.verification is a solver domain name, not a geometry key",
  "x": "doc-example placeholder path geometry.x, not a declared key",
  "kind": "assembly-schema geometry.kind (solid/envelope), not node design geometry",
  "label": "assembly-schema envelope label prose, not node design geometry",
  "a": "frame-panel geometry side read (props.frameModel panels), not node geometry",
  "b": "frame-panel geometry side read (props.frameModel panels), not node geometry",
  "rectangular": "frame-panel geometry flag (props.frameModel panels), not node geometry",
};
const MATERIAL_PROP_KEYS = new Set([
  "density", "youngsModulus", "poisson", "yield", "ultimateTensile",
  "thermalConductivity", "specificHeat", "meltingPoint", "hardness",
  "compressiveStrength", "shearModulus", "thermalExpansion",
]);

// Real vocabularies for enum strings in known solver keys (pass 3): a
// one-token client/project name planted in shape/component/salt/… must not
// launder through a re-share. Where no vocabulary exists, the string is
// dropped or genericised — never carried on trust.
const SHAPE_VOCAB = new Set([
  "box", "plate", "rect", "bar", "cylinder", "round", "rod", "sphere",
  "i-beam", "rect-tube", "round-tube", "channel", "angle", "tee", "pipe",
  "tube", "bolt", "extrude", "revolve", "loft", "cad-body", "properties",
  "shell", "ellipsoid-shell", "circle", "ellipse", "naca", "fibre",
  "platelet", "disk", "annulus", "cone", "torus", "wedge", "prism",
]);
const KIND_VOCAB = new Set([
  "Part", "Assembly", "Beam", "Bolt", "Joint", "Plate", "Seat", "Tire",
  "Actuator", "Limb", "Material", "SafetyCase", "SafetyFunction",
  "SafetyTrain", "SafetyComponent", "SupportItem",
  // Joint.props.kind values (bolt-joint-inputs schema, pass 5): the same
  // "kind" key carries the joint design kind inside Joint props.
  "bearing", "slip-critical", "friction-grip", "preloaded-tension",
  "tension-control",
]);
const SALT_VOCAB = new Set([
  "NaCl", "KCl", "CaCl2", "CaCl2·2H2O", "MgCl2", "MgCl2·6H2O", "MgSO4·7H2O",
  "CaSO4·2H2O", "Na2SO4", "K2SO4", "NaHCO3", "KHCO3", "Na2CO3", "CaCO3",
  "Ca(NO3)2·4H2O", "KNO3", "KH2PO4", "K2HPO4", "(NH4)2SO4", "NH4Cl",
  "NaOH", "KOH", "HCl", "H3PO4",
]); // mirrors SALT_NAMES in physics/solvers/science-engines.js
const DIM_VOCAB = new Set([
  "length", "area", "volume", "mass", "force", "force_per_length",
  "pressure", "stress", "temperature", "time", "velocity", "acceleration",
  "energy", "power", "torque", "angle", "density", "ratio", "material",
  "mass_concentration", "amount", "voltage", "current", "resistance",
  "frequency", "stiffness", "thermal_conductivity",
]);
const ENUM_VOCAB = {
  shape: SHAPE_VOCAB,
  kind: KIND_VOCAB,
  salt: SALT_VOCAB,
  dim: DIM_VOCAB,
  axis: new Set(["x", "y", "z"]),
  fix: new Set(["x", "y", "z", "rx", "ry", "rz"]),
  fayingSurface: new Set(["A", "B", "C"]),
  holeType: new Set(["standard", "oversize", "oversized", "slotted", "short-slotted",
    "long-slotted", "parallel-to-load", "perpendicular-to-load"]),
  fatigueCategory: new Set(["A", "B", "B'", "C", "C'", "D", "E", "E'", "Eprime", "F"]),
  support: new Set(["simply-supported", "cantilever", "fixed", "pinned", "free", "guided"]),
  type: new Set(["CONTAINS", "SUPPORTS", "CONNECTS", "point", "udl", "rect", "disk",
    "annulus", "pipe", "pump", "adiabatic", "conv", "q", "T"]),
  // Pass 5 vocabularies: bolt grade (bolt-joint-inputs schema), chemistry
  // mechanism/op (reacting-chemistry solver contract).
  grade: new Set(["astm-a307", "astm-a325", "astm-a490", "astm-f1852",
    "astm-f2280", "iso-3506-a2-70", "iso-3506-a2-80"]),
  mechanism: new Set(["gri30.yaml", "h2o2.yaml"]),
  op: new Set(["equilibrium", "ignition", "flameSpeed", "descriptors"]),
  // Pass 4 vocabularies for newly-carried solver enum inputs. Each mirrors
  // the solver/catalogue contract; anything else drops, never launders.
  environment: new Set(["indoor-dry", "outdoor-urban", "outdoor-rural",
    "marine-atmospheric", "marine-submerged", "chemical"]),
  supportKind: new Set(["dc-bus", "ac-division", "battery", "battery-charger",
    "emergency-generator", "offsite-power", "room-fire-area", "hvac",
    "ic-channel", "cooling", "structure", "common-cause-trains", "cross-function"]),
  fuelType: new Set(["electric", "combustion", "hybrid", "petrol", "diesel"]),
  speedRating: new Set(["L", "M", "N", "P", "Q", "R", "S", "T", "U", "H", "V",
    "W", "Y", "(Y)", "ZR"]),
  axle: new Set(["front", "rear", "both"]),
  jointType: new Set(["revolute", "prismatic", "fixed", "spherical"]),
  classId: new Set(["hdpe", "graphene", "basalt_fiber"]),
  basis: new Set(["mass", "volume", "unknown"]),
  schema: new Set(["conkay.material-ir/1"]),
  state: new Set(["estimated", "measured", "computed", "declared",
    "sourced", "placeholder", "requirement"]),
  foot: new Set(["L", "R"]),
  rail: new Set(["actuators", "sensors", "compute", "power"]),
  face: new Set(["+x", "-x", "+y", "-y", "+z", "-z"]),
  metric: new Set(["mass_fraction", "molarity", "mass_concentration"]),
  unit: new Set(["kg/m3", "g/cm3", "Pa", "kPa", "MPa", "GPa", "m", "mm", "kg",
    "g", "mol", "L", "K", "W/mK", "J/kgK", "1/K"]),
};
// Component ids are validated against the real component library; anything
// not in it (including a planted token) is dropped.
function isLibraryComponent(id) {
  try { return !!getComponent(id); } catch { return false; }
}

// Chemistry composition strings ("CH4:1", "O2:1, N2:3.76"): every species
// must parse as real element symbols, so a planted one-token name cannot
// launder through fuel/oxidizer (pass 5).
const ELEMENTS = new Set(("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca "
  + "Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh "
  + "Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm "
  + "Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U").split(" "));
function isSpeciesFormula(s) {
  if (!s || s.length > 24) return false;
  let i = 0;
  while (i < s.length) {
    const two = s.slice(i, i + 2);
    if (ELEMENTS.has(two)) i += 2;
    else if (ELEMENTS.has(s[i])) i += 1;
    else return false;
    while (i < s.length && /\d/.test(s[i])) i += 1;
  }
  return i === s.length;
}
function cleanComposition(value) {
  const parts = value.split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.length > 8) return undefined;
  for (const part of parts) {
    const m = part.match(/^([A-Za-z0-9]+)(?::(\d+(?:\.\d+)?))?$/);
    if (!m || !isSpeciesFormula(m[1])) return undefined;
  }
  return parts.join(", ");
}

function cleanString(key, value) {
  if (typeof value !== "string" || value.length > 80) return undefined;
  if (key === "component") return isLibraryComponent(value) ? value : undefined;
  if (key === "fuel" || key === "oxidizer") return cleanComposition(value.trim());
  if (ENUM_VOCAB[key]) return ENUM_VOCAB[key].has(value) ? value : undefined;
  if (STRING_KEYS.has(key)) {
    // id/member/node/part/i/j/material/role/solver: structural references
    // are remapped by the caller where they must survive; a bare string
    // here is never carried (material refs remap-or-drop in sanitizedCopy,
    // report solver is genericised, role has no vocabulary).
    return undefined;
  }
  // Quantity strings carry only when the unit is a real unit (pass 6):
  // middle-dot/superscript SI units (N·m, W/m²K, kg·m/s) parse through
  // units/universal.js, while an unknown-unit token ("3 SECRETunit",
  // re-decided from the audit-3 trivial) drops instead of laundering.
  const trimmed = value.trim();
  return QUANTITY_LIKE.test(trimmed) && parseAmount(trimmed).ok ? trimmed : undefined;
}

// Node-id reference props (safety graph, stability contacts, vehicle
// frontal-area/drag sources): genericise through the copy's part map so
// references still resolve; unmapped references drop, never dangle or
// carry a planted token.
const ID_REF_KEYS = new Set(["function", "train", "trains", "components",
  "requires", "anyOf", "dcBus", "contacts", "dragCoefficientFrom",
  "frontalAreaFrom", "stanceLegBodies", "base", "from", "to", "link"]);

// Presence/structured solver keys (pass 5, F2-AUDIT-4 defect 2): these are
// read by solvers with presence/structured semantics, so dropping them
// silently changed copy verdicts (not-fitted mass counted, variant
// warning removed). They carry sanitized: presence and structure survive,
// prose and planted tokens do not.
const APPLICABILITY_FIELDS = new Set(["fuelType", "drivetrain", "enginePattern",
  "engineTorqueNm", "engineMaxRpm", "boltPattern", "wheelDiameterIn",
  "wheelWidthIn", "loadPerTyreKg", "requiredTopSpeedKmh", "spindle",
  "frontSuspension", "rearSuspension", "engineId", "seatHipBreadthM",
  "transmissionType", "vehicleMassKg"]);
function cleanApplicabilityValue(v, depth = 0) {
  if (v == null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") {
    // Enum/quantity strings carry; prose and tokens genericise so the
    // mismatch warning still reads as a warning.
    const cleaned = cleanString("fuelType", v) ?? cleanString("value", v);
    return cleaned ?? "stated value (details not carried in a shared copy)";
  }
  if (depth > 3) return undefined;
  if (Array.isArray(v)) {
    return v.slice(0, 20).map((x) => cleanApplicabilityValue(x, depth + 1))
      .filter((x) => x !== undefined);
  }
  if (typeof v === "object") {
    const out = {};
    for (const k of ["min", "max"]) {
      const cleaned = cleanApplicabilityValue(v[k], depth + 1);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}
function cleanApplicability(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = {};
  if (typeof value.ok === "boolean") out.ok = value.ok;
  if (Array.isArray(value.mismatches)) {
    out.mismatches = value.mismatches.slice(0, 50)
      .filter((m) => m && APPLICABILITY_FIELDS.has(m.field))
      .map((m) => ({ field: m.field,
        required: cleanApplicabilityValue(m.required),
        actual: cleanApplicabilityValue(m.actual) }));
  }
  if (Array.isArray(value.unchecked)) {
    out.unchecked = value.unchecked.slice(0, 50)
      .filter((u) => u && APPLICABILITY_FIELDS.has(u.field))
      .map((u) => ({ field: u.field,
        reason: "not checked (details not carried in a shared copy)" }));
  }
  return Object.keys(out).length ? out : undefined;
}

// Pipe network sub-ids (nodes/links inside props.pipeNetwork) genericise
// consistently so from/to/minFlow references still resolve in the copy
// and a planted sub-id cannot launder (pass 5).
function cleanPipeNetwork(value, nodeIdMap = new Map()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const pipeNodeMap = new Map();
  const pipeNodes = (Array.isArray(value.nodes) ? value.nodes : []).slice(0, 500)
    .filter((n) => n && typeof n.id === "string" && ID_LIKE.test(n.id));
  pipeNodes.forEach((n, i) => pipeNodeMap.set(n.id, `pipe-node-${i + 1}`));
  const pipeLinkMap = new Map();
  const pipeLinks = (Array.isArray(value.links) ? value.links : []).slice(0, 500)
    .filter((l) => l && typeof l.id === "string" && ID_LIKE.test(l.id)
      && pipeNodeMap.has(l.from) && pipeNodeMap.has(l.to));
  pipeLinks.forEach((l, i) => pipeLinkMap.set(l.id, `pipe-link-${i + 1}`));
  const cleanRest = (obj, skip) => {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (skip.has(k) || !PROP_KEYS.has(k)) continue;
      const cleaned = cleanValue(k, v, 1, nodeIdMap);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  };
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "nodes") {
      out.nodes = pipeNodes.map((n) => ({ id: pipeNodeMap.get(n.id),
        ...cleanRest(n, new Set(["id"])) }));
    } else if (k === "links") {
      out.links = pipeLinks.map((l) => ({ id: pipeLinkMap.get(l.id),
        from: pipeNodeMap.get(l.from), to: pipeNodeMap.get(l.to),
        ...cleanRest(l, new Set(["id", "from", "to"])) }));
    } else if (k === "minFlow" && Array.isArray(v)) {
      out.minFlow = v.slice(0, 100)
        .filter((m) => m && pipeLinkMap.has(m.link))
        .map((m) => ({ link: pipeLinkMap.get(m.link),
          ...(cleanValue("value", m.value) !== undefined
            ? { value: cleanValue("value", m.value) } : {}) }));
    } else if (PROP_KEYS.has(k)) {
      const cleaned = cleanValue(k, v, 1, nodeIdMap);
      if (cleaned !== undefined) out[k] = cleaned;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function cleanValue(key, value, depth = 0, nodeIdMap = new Map()) {
  // Presence/structured keys first: their semantics are not scalar.
  if (key === "notFitted") {
    if (!value) return value === false ? false : undefined;
    return { reason: "not fitted in this design (reason not carried in a shared copy)" };
  }
  if (key === "applicability") return cleanApplicability(value);
  if (key === "massExcludes" || key === "massCoveredElsewhere") {
    if (!Array.isArray(value)) return undefined;
    // Count preserved (the kerb-mass caveat counts excluded items);
    // item prose does not carry.
    return value.slice(0, 500)
      .map(() => "excluded item (details not carried in a shared copy)");
  }
  if (key === "drawing") {
    // Presence targets the GA-drawing solver; number/title are metadata
    // and stay dropped (solver defaults apply on the copy).
    return value && typeof value === "object" ? {} : undefined;
  }
  if (key === "pipeNetwork") return cleanPipeNetwork(value, nodeIdMap);
  if (ID_REF_KEYS.has(key)) {
    if (typeof value === "string") return nodeIdMap.get(value);
    if (Array.isArray(value)) {
      const out = value.slice(0, 500).map((v) => nodeIdMap.get(v)).filter(Boolean);
      return out.length ? out : undefined;
    }
    return undefined;
  }
  if (value == null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return cleanString(key, value);
  if (depth > 8) return undefined;
  if (Array.isArray(value)) {
    const out = value.slice(0, 500).map((v) => cleanValue(key, v, depth + 1, nodeIdMap))
      .filter((v) => v !== undefined);
    return out;
  }
  if (typeof value === "object") {
    const out = {};
    // Filter first, then a generous cap (pass 5): the old slice(0, 80)
    // before filtering silently dropped solver inputs by position on
    // rich nodes. The bound sits above the distinct carried-key count,
    // so it cannot bind on real designs.
    for (const [k, v] of Object.entries(value)) {
      if (Object.keys(out).length >= 1000) break;
      if (!PROP_KEYS.has(k)) continue;
      const cleaned = cleanValue(k, v, depth + 1, nodeIdMap);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return undefined;
}

function cleanFrameModel(fm, nodeIdMap = new Map()) {
  if (!fm || typeof fm !== "object") return undefined;
  // Structural identifiers are genericised consistently (joint-N/member-N/
  // case-N; part references remap to the copy's part-N), so a planted token
  // in a joint/member/case id cannot launder, and references still resolve.
  const jointMap = new Map();
  const joints = (Array.isArray(fm.nodes) ? fm.nodes : []).slice(0, 500)
    .filter((n) => n && typeof n.id === "string" && ID_LIKE.test(n.id));
  joints.forEach((n, i) => jointMap.set(n.id, `joint-${i + 1}`));
  const memberMap = new Map();
  const members = (Array.isArray(fm.members) ? fm.members : []).slice(0, 500)
    .filter((m) => m && jointMap.has(m.i) && jointMap.has(m.j));
  members.forEach((m, i) => { if (typeof m.id === "string") memberMap.set(m.id, `member-${i + 1}`); });
  const vec = (a) => (Array.isArray(a)
    ? a.slice(0, 3).map((v) => cleanValue("w", v)).filter((v) => v !== undefined)
    : undefined);
  const out = {
    nodes: joints.map((n) => ({
      id: jointMap.get(n.id),
      x: cleanValue("x", n.x ?? 0), y: cleanValue("y", n.y ?? 0), z: cleanValue("z", n.z ?? 0),
    })),
    members: members.map((m, i) => ({
      id: `member-${i + 1}`, i: jointMap.get(m.i), j: jointMap.get(m.j),
      ...(nodeIdMap.has(m.part) ? { part: nodeIdMap.get(m.part) } : {}),
    })),
    supports: (Array.isArray(fm.supports) ? fm.supports : []).slice(0, 200)
      .filter((sup) => jointMap.has(sup?.node))
      .map((sup) => ({
        node: jointMap.get(sup.node),
        fix: (Array.isArray(sup.fix) ? sup.fix : [])
          .filter((f) => ENUM_VOCAB.fix.has(String(f))).slice(0, 6),
      })),
    loadCases: (Array.isArray(fm.loadCases) ? fm.loadCases : []).slice(0, 100).map((c, ci) => ({
      id: `case-${ci + 1}`,
      ...(Array.isArray(c?.nodal) ? {
        nodal: c.nodal.slice(0, 200).filter((l) => jointMap.has(l?.node))
          .map((l) => ({ node: jointMap.get(l.node), F: vec(l.F), ...(l.M ? { M: vec(l.M) } : {}) })),
      } : {}),
      ...(Array.isArray(c?.udl) ? {
        udl: c.udl.slice(0, 200).filter((l) => memberMap.has(l?.member))
          .map((l) => ({ member: memberMap.get(l.member), w: vec(l.w) })),
      } : {}),
    })),
  };
  const fos = fm.factorOfSafety;
  const fosValue = typeof fos === "object" ? fos?.value : fos;
  if (fosValue != null && cleanValue("value", fosValue) !== undefined) {
    out.factorOfSafety = { value: cleanValue("value", fosValue) };
  }
  return out;
}

function cleanProps(props, nodeIdMap = new Map()) {
  if (!props || typeof props !== "object") return undefined;
  const out = {};
  // Filter first, generous cap — see cleanValue (pass 5).
  for (const [k, v] of Object.entries(props)) {
    if (Object.keys(out).length >= 1000) break;
    if (!PROP_KEYS.has(k)) continue;
    const cleaned = k === "frameModel" ? cleanFrameModel(v, nodeIdMap) : cleanValue(k, v, 0, nodeIdMap);
    if (cleaned !== undefined) out[k] = cleaned;
  }
  return Object.keys(out).length ? out : undefined;
}

// Profile coordinates: bare 0, a finite number, or a quantity string with
// a real unit (shapes.js contract). A token coordinate invalidates the
// whole point list — dropping one point would silently reshape the part.
function cleanCoord(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return cleanString("value", value);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    // { value, unit } form: unit must be a real unit, value numeric.
    const inner = cleanCoord(value.value);
    if (inner === undefined || typeof value.unit !== "string") return undefined;
    return parseAmount(`1 ${value.unit}`).ok ? { value: inner, unit: value.unit } : undefined;
  }
  return undefined;
}
function cleanPoints(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 500) return undefined;
  const out = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2) return undefined;
    const a = cleanCoord(point[0]);
    const b = cleanCoord(point[1]);
    if (a === undefined || b === undefined) return undefined;
    out.push([a, b]);
  }
  return out;
}
function cleanHoles(value) {
  if (!Array.isArray(value) || value.length > 200) return undefined;
  const out = [];
  for (const hole of value) {
    if (hole && typeof hole === "object" && !Array.isArray(hole) && hole.circle) {
      const at = Array.isArray(hole.circle.at) && hole.circle.at.length === 2
        ? [cleanCoord(hole.circle.at[0]), cleanCoord(hole.circle.at[1])] : [undefined, undefined];
      const diameter = cleanCoord(hole.circle.diameter);
      if (at[0] === undefined || at[1] === undefined || diameter === undefined) continue;
      out.push({ circle: { at, diameter } });
    } else {
      const points = cleanPoints(hole);
      if (points) out.push(points);
    }
  }
  return out;
}
const SECTION_SHAPES = new Set(["rect", "ellipse", "naca"]);
function cleanSections(value) {
  if (!Array.isArray(value) || value.length > 200) return undefined;
  return value.map((sec) => {
    const out = {};
    if (!sec || typeof sec !== "object") return out;
    for (const k of ["at", "width", "height", "chord", "twist"]) {
      const cleaned = cleanCoord(sec[k]);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    if (SECTION_SHAPES.has(sec.shape)) out.shape = sec.shape;
    if (typeof sec.naca === "string" && /^\d{4}$/.test(sec.naca)) out.naca = sec.naca;
    if (Array.isArray(sec.offset) && sec.offset.length === 2) {
      const a = cleanCoord(sec.offset[0]);
      const b = cleanCoord(sec.offset[1]);
      if (a !== undefined && b !== undefined) out.offset = [a, b];
    }
    return out;
  });
}

function cleanGeometry(geometry) {
  if (!geometry || typeof geometry !== "object") return undefined;
  const out = {};
  for (const [k, v] of Object.entries(geometry)) {
    if (!GEOMETRY_KEYS.has(k)) continue;
    let cleaned;
    if (k === "profile" || k === "outline") cleaned = cleanPoints(v);
    else if (k === "holes") cleaned = cleanHoles(v);
    else if (k === "sections") cleaned = cleanSections(v);
    else cleaned = cleanValue(k, v);
    if (cleaned !== undefined) out[k] = cleaned;
  }
  return Object.keys(out).length ? out : undefined;
}

function cleanMaterials(materials) {
  const map = new Map();
  const out = {};
  if (!materials || typeof materials !== "object") return { materials: out, map };
  Object.entries(materials).slice(0, 100).forEach(([key, entry], i) => {
    const newKey = `material-${i + 1}`;
    map.set(key, newKey);
    const clean = { label: newKey };
    if (entry && typeof entry === "object") {
      for (const [k, v] of Object.entries(entry)) {
        if (!MATERIAL_PROP_KEYS.has(k)) continue;
        // Solver IR property name is "ultimate"; honest carried source so
        // the copy is valid IR without inventing provenance (pass 4).
        const outKey = k === "ultimateTensile" ? "ultimate" : k;
        const raw = v && typeof v === "object" ? v.value : v;
        const value = cleanValue("value", raw);
        if (value !== undefined) {
          clean[outKey] = { value,
            source: "carried from a shared design; the original source was not copied" };
        }
      }
    }
    out[newKey] = clean;
  });
  return { materials: out, map };
}

const REPORT_VERDICTS = new Set(["passes_checked", "fails", "planned", "needs_answers"]);

/** Sanitized copy payload: allowlisted design, generic brief, count-only report. */
function sanitizedCopy(parent, name) {
  const plan = parse(parent.plan_json, null);
  const ir = plan?.ir || {};
  const { materials, map: materialMap } = cleanMaterials(ir.materials);
  // A part may reference a library material by id with no entry in
  // ir.materials (e.g. steel-a36): resolve it to a sanitized property
  // entry under a generic key, or the copy/view would lose the material.
  // Unknown references still drop — never carried dangling or as a token.
  for (const n of Array.isArray(ir.nodes) ? ir.nodes : []) {
    const ref = n?.material;
    if (typeof ref !== "string" || materialMap.has(ref)) continue;
    let lib = null;
    try { lib = getMaterial(ref); } catch { lib = null; }
    if (!lib) continue;
    const key = `material-${Object.keys(materials).length + 1}`;
    const entry = { label: key };
    const libSource = "ConKay material library properties carried from a shared design; the library label was not copied";
    if (Number.isFinite(lib.densityKgM3)) entry.density = { value: `${lib.densityKgM3} kg/m3`, source: libSource };
    if (Number.isFinite(lib.youngsModulusPa)) entry.youngsModulus = { value: `${lib.youngsModulusPa} Pa`, source: libSource };
    if (Number.isFinite(lib.poisson)) entry.poisson = { value: lib.poisson, source: libSource };
    if (Number.isFinite(lib.yieldPa)) entry.yield = { value: `${lib.yieldPa} Pa`, source: libSource };
    if (Number.isFinite(lib.ultimatePa)) entry.ultimate = { value: `${lib.ultimatePa} Pa`, source: libSource };
    materials[key] = entry;
    materialMap.set(ref, key);
  }
  const rawNodes = (Array.isArray(ir.nodes) ? ir.nodes : []).slice(0, 1000)
    .filter((n) => n && typeof n.id === "string" && ID_LIKE.test(n.id));
  // Part identifiers genericise consistently (part-N): node names are free
  // text the shared surface never showed, and a planted token in a node id
  // must not launder through a re-share. References remap through this map.
  const nodeIdMap = new Map(rawNodes.map((n, i) => [n.id, `part-${i + 1}`]));
  const nodes = rawNodes
    .map((n) => {
      const node = {
        id: nodeIdMap.get(n.id),
        kind: KIND_VOCAB.has(n.kind) ? n.kind : "Part",
        name: nodeIdMap.get(n.id),
      };
      if (typeof n.material === "string") {
        // Remap-or-drop: a material reference absent from the materials map
        // is dropped, never carried dangling (or as a planted token).
        const mapped = materialMap.get(n.material);
        if (mapped) node.material = mapped;
      }
      if (n.position && typeof n.position === "object") {
        const position = {};
        for (const k of ["x", "y", "z"]) {
          const cleaned = cleanValue(k, n.position[k]);
          if (cleaned !== undefined) position[k] = cleaned;
        }
        if (Object.keys(position).length) node.position = position;
      }
      const geometry = cleanGeometry(n.geometry);
      if (geometry) node.geometry = geometry;
      const props = cleanProps(n.props, nodeIdMap);
      if (props) node.props = props;
      return node;
    });
  const edges = (Array.isArray(ir.edges) ? ir.edges : []).slice(0, 2000)
    .filter((e) => nodeIdMap.has(e?.from) && nodeIdMap.has(e?.to))
    .map((e) => ({
      from: nodeIdMap.get(e.from), to: nodeIdMap.get(e.to),
      type: ENUM_VOCAB.type.has(e.type) ? e.type : "CONTAINS",
    }));
  const loadCases = (Array.isArray(ir.loadCases) ? ir.loadCases : []).slice(0, 100)
    .map((c, ci) => ({
      id: `case-${ci + 1}`,
      loads: (Array.isArray(c?.loads) ? c.loads : []).slice(0, 200)
        .filter((l) => nodeIdMap.has(l?.target))
        .map((l) => {
          // Declared load components (LoadCase.loads schema, pass 5):
          // shear/tension/axial/moment carry like pointLoad, or the copy
          // silently loses its loads and every joint verdict with them.
          const out = { target: nodeIdMap.get(l.target) };
          for (const k of ["pointLoad", "shear", "tension", "axial", "moment"]) {
            const cleaned = cleanValue(k, l[k]);
            if (cleaned !== undefined) out[k] = cleaned;
          }
          return out;
        })
        .filter((l) => Object.keys(l).length > 1),
    }));
  const requirements = (Array.isArray(ir.requirements) ? ir.requirements : []).slice(0, 100)
    .map((r, ri) => {
      const bound = (v) => {
        if (v && typeof v === "object") {
          const si = cleanValue("si", v.si);
          return si === undefined ? undefined
            : { si, ...(DIM_VOCAB.has(v.dim) ? { dim: v.dim } : {}) };
        }
        return cleanValue("min", v);
      };
      const out = { id: `requirement-${ri + 1}` };
      const min = bound(r?.min); if (min !== undefined) out.min = min;
      const max = bound(r?.max); if (max !== undefined) out.max = max;
      return out;
    });
  const report = parse(parent.report_json, null);
  const verdict = REPORT_VERDICTS.has(report?.verdict) ? report.verdict : "planned";
  const checked = Array.isArray(report?.checked)
    ? report.checked.slice(0, 500).map((c, i) => ({
      // Report detail text is not copied; the solver name genericises too.
      solver: "solver",
      target: "design",
      targetName: name,
      status: c?.pass ? "PASS" : "FAIL",
      check: `check ${i + 1} (count carried from the original; details were not copied)`,
      pass: !!c?.pass,
      demand: "not copied",
      capacity: "not copied",
      utilization: null,
      basis: "Edit your copy and the checks re-run on it.",
    }))
    : [];
  const cleanIr = {
    design: { id: `design_${crypto.randomBytes(8).toString("hex")}`, name },
    materials, nodes, edges, loadCases, requirements,
  };
  // Structurally complete, honest report: the workshop only opens a build
  // whose report carries checked/gaps/parts, and editing needs parameters.
  // Parts/parameters derive from the sanitized design itself (node ids as
  // names); check detail text, gaps, questions, assumptions and sources
  // from the original never copy — the one gap says exactly that.
  let parameters = [];
  try { parameters = listParameters(cleanIr); } catch { parameters = []; }
  return {
    brief: "My own version of a shared design. The original brief and answers were not copied.",
    answersJson: "[]",
    planJson: JSON.stringify({
      ir: cleanIr,
      summary: "Your own version of a shared design. Edit it and the checks re-run on your copy.",
      questions: [], assumptions: [], sources: [],
    }),
    reportJson: JSON.stringify({
      verdict,
      headline: "Copied from a shared design — check counts carried over; edit to re-run the checks on your copy.",
      units: {},
      parts: nodes.map((n) => ({
        id: n.id, name: n.id, kind: n.kind,
        ...(n.material ? { material: n.material } : {}),
        ...(typeof n.geometry?.shape === "string" ? { shape: n.geometry.shape } : {}),
        children: [],
      })),
      masses: nodes.map((n) => ({ id: n.id, name: n.id, mass: null })),
      partStatus: {},
      parameters,
      checked,
      computed: [],
      gaps: [{
        target: "design", targetName: name,
        reason: "check details from the original were not copied — only the pass/fail counts carried over. Edit your copy and the checks re-run on it.",
        needs: null,
      }],
      questions: [], assumptions: [], sources: [],
    }),
    status: verdict,
  };
}

/**
 * Credit every non-self ancestor through registerCitation, nearest first,
 * all the way back (no generation cap). Consent basis is truthful per
 * ancestor: shared + allow-versions passes as that consent; anything else
 * (view-only, private) goes through the owner's allow_citation gate and is
 * never dressed up as public. Failures are plain, sanitized, and never
 * block the copy. Credit only: no amounts are read, returned or shown.
 */
export function creditAncestors(db, { childBuildId, parentBuildId, creatorId } = {}) {
  const credits = [];
  const chain = [{ buildId: String(parentBuildId) }, ...ancestorChain(db, parentBuildId).ancestors];
  chain.forEach((entry, i) => {
    const generation = i + 1;
    const row = buildRow(db, entry.buildId);
    if (!row) {
      credits.push({
        generation, ok: false, error: "ancestor_missing", label: "a version that is no longer there",
        reason: "that design is no longer there, so no credit record could be made",
      });
      return;
    }
    if (row.user_id === creatorId) {
      credits.push({ generation, ok: true, self: true, reason: "your own earlier design — no citation with yourself" });
      return;
    }
    const sharing = sharingForRow(db, row);
    const visible = sharing.shared;
    const identity = visible
      ? { name: designName(row) || "Untitled design", owner: ownerName(db, row.user_id, creatorId) }
      : { label: "a private design" };
    const allowVersions = sharing.shared && sharing.allowVersions;
    try {
      const r = registerCitation(db, {
        childId: String(childBuildId),
        parentId: row.id,
        creatorId: String(creatorId),
        parentCreatorId: row.user_id,
        // Only allow-versions is consent to be built on with credit. A
        // view-only or private ancestor is passed as private so the gate
        // decides on the owner's own allow_citation — never fabricated.
        parentDtu: { ownerId: row.user_id, visibility: allowVersions ? "public" : "private" },
        generation,
      });
      if (r?.ok) {
        credits.push({
          generation, ok: true, ...identity,
          basis: allowVersions ? "allow_versions" : "allow_citation",
          reason: allowVersions
            ? "allowed versions, so credit was recorded"
            : "its owner allows citation, so credit was recorded",
          lineageId: r.lineageId || null, existing: !!r.existing,
        });
      } else {
        credits.push({
          generation, ok: false, ...identity,
          error: r?.error || "citation_failed",
          reason: visible
            ? "shared for viewing only — versions and citation were not allowed, so no credit record was made"
            : "a private design whose owner has not allowed citation, so no credit record was made",
        });
      }
    } catch {
      credits.push({
        generation, ok: false, ...identity, error: "citation_error",
        reason: "credit could not be recorded just now",
      });
    }
  });
  const nonSelf = credits.filter((c) => !c.self);
  const recorded = nonSelf.filter((c) => c.ok).length;
  const summary = {
    total: nonSelf.length,
    recorded,
    failed: nonSelf.length - recorded,
    self: credits.length - nonSelf.length,
    truncated: 0,
    complete: nonSelf.length - recorded === 0,
  };
  return { credits, summary };
}

function creditSentence(summary) {
  if (!summary || summary.total === 0) return "No earlier designs needed credit.";
  if (summary.complete) {
    return `Credit recorded for ${summary.recorded === 1 ? "the 1 ancestor" : `all ${summary.recorded} ancestors`} who could be credited. Credit only — nothing is paid.`;
  }
  return `Credit recorded for ${summary.recorded} of ${summary.total}; ${summary.failed} could not be recorded — the credit list says who and why. Credit only — nothing is paid.`;
}

/**
 * "Make my own version": copy a shared, versions-allowed build into the
 * copier's account. The claim runs in an IMMEDIATE transaction (house
 * pattern: claims/ai-allowance/overnight) so cross-process presses
 * serialise on busy_timeout instead of throwing SQLITE_BUSY on a deferred
 * read-then-write upgrade; slot allocation and permission recheck happen
 * inside it. A bounded retry maps any residual busy to a named
 * busy_try_again — never a raw throw. Pressing again returns your existing
 * live version; a deleted copy is named and a fresh copy can be made;
 * `another: true` is the explicit second-copy press.
 */
export function copyBuildVersion(db, { userId, buildId, another = false } = {}) {
  if (!hasFamilyTables(db)) return notReady();
  if (isGuest(userId)) return authRequired();
  if (typeof another !== "boolean") return badBoolean("another");
  const parent = buildRow(db, buildId);
  if (!parent) return notFound();
  ensureWinnerLineage(db, parent.id);
  if (parent.user_id === userId) {
    return { ok: false, error: "own_design", message: "This is already your design. Edit it, or improve it overnight — a copy of your own design adds nothing to the tree." };
  }
  const before = myCopyState(db, userId, parent.id);
  if (!another && before.myCopyBuildId) {
    const child = buildRow(db, before.myCopyBuildId);
    return {
      ok: true, buildId: before.myCopyBuildId, alreadyCopied: true,
      name: child ? designName(child) : null, credits: [], creditSummary: null,
      message: "You already have your own version of this design — opening that one. Press “Make another version” if you really want a second copy.",
    };
  }
  const sharing = sharingForRow(db, parent);
  if (!sharing.shared) return notFound(); // private reads as not found, no existence leak
  if (!sharing.allowVersions) {
    return { ok: false, error: "versions_not_allowed", message: "The owner shared this design for viewing, but has not allowed others to make their own version." };
  }
  if (!parse(parent.plan_json, null)?.ir) {
    return { ok: false, error: "no_plan", message: "This design has no finished plan to copy yet." };
  }

  const attempt = () => {
    db.pragma("busy_timeout = 5000");
    return db.transaction(() => {
      // Re-read inside the immediate transaction: permission, existing
      // copy and slot allocation are all decided on committed state.
      const freshParent = buildRow(db, parent.id);
      if (!freshParent) return notFound();
      const state = myCopyState(db, userId, parent.id);
      if (!another && state.myCopyBuildId) {
        const child = buildRow(db, state.myCopyBuildId);
        return {
          ok: true, buildId: state.myCopyBuildId, alreadyCopied: true,
          name: child ? designName(child) : null, credits: [], creditSummary: null,
          message: "You already have your own version of this design — opening that one.",
        };
      }
      const again = sharingForRow(db, freshParent);
      if (!again.shared) return notFound();
      if (!again.allowVersions) {
        return { ok: false, error: "versions_not_allowed", message: "The owner just turned versions off, so no copy was made." };
      }
      const slot = state.maxSlot + 1;
      const freshAfterDeleted = state.hadDeletedCopy && !state.myCopyBuildId;
      const childId = `bld_${crypto.randomBytes(8).toString("hex")}`;
      const name = slot > 0 ? `My version ${slot + 1}` : "My version";
      const payload = sanitizedCopy(freshParent, name);
      db.prepare(`INSERT INTO conkay_builds (id, user_id, brief, answers_json, plan_json, report_json, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(childId, String(userId), payload.brief, payload.answersJson,
          payload.planJson, payload.reportJson, payload.status);
      const recorded = recordLineage(db, {
        childBuildId: childId, parentBuildId: parent.id, parentOwnerId: freshParent.user_id,
        copiedBy: userId, sourceKind: "manual_copy", copySlot: slot,
      });
      if (!recorded.ok) {
        const err = new Error(recorded.error || "lineage_failed");
        err.recorded = recorded;
        throw err;
      }
      if (recorded.existing) {
        const err = new Error("already_copied");
        err.code = "already_copied";
        err.childBuildId = recorded.childBuildId;
        throw err;
      }
      const { credits, summary } = creditAncestors(db, {
        childBuildId: childId, parentBuildId: parent.id, creatorId: userId,
      });
      return {
        ok: true, buildId: childId, alreadyCopied: false, copySlot: slot,
        freshAfterDeleted,
        name,
        parent: { buildId: parent.id, name: designName(freshParent), owner: ownerName(db, freshParent.user_id, userId) },
        credits, creditSummary: summary,
        message: `${freshAfterDeleted
          ? "Your earlier copy was deleted, so a fresh version was made from the shared design."
          : "Your own version is saved in your work."} The original was not changed. ${creditSentence(summary)}`,
      };
    }).immediate();
  };

  for (let tries = 0; tries < 5; tries++) {
    try {
      return attempt();
    } catch (e) {
      if (e?.code === "already_copied") {
        const state = myCopyState(db, userId, parent.id);
        if (state.myCopyBuildId) {
          const child = buildRow(db, state.myCopyBuildId);
          return {
            ok: true, buildId: state.myCopyBuildId, alreadyCopied: true,
            name: child ? designName(child) : null, credits: [], creditSummary: null,
            message: "You already have your own version of this design — opening that one.",
          };
        }
      }
      if (e?.recorded) return e.recorded;
      if (isBusy(e)) {
        if (tries < 4) {
          const until = Date.now() + 25 * (tries + 1);
          while (Date.now() < until) { /* bounded sync back-off, busy_timeout does the waiting */ }
          continue;
        }
        return busyResult();
      }
      throw e;
    }
  }
  return busyResult();
}

function privateNode(relation, depth, key) {
  // Exactly this and nothing else: no id, name, owner, dates or metrics.
  return { private: true, label: "a private design", relation, depth, key };
}
function deletedNode(relation, depth, key) {
  return {
    private: false, deleted: true, label: "a version that is no longer there",
    relation, depth, key,
  };
}

function nodeView(db, row, viewerId, { relation, depth, sourceKind = null, runId = null, changes = null } = {}) {
  const sharing = sharingForRow(db, row);
  const mine = row.user_id === viewerId;
  return {
    private: false,
    key: row.id,
    buildId: row.id,
    name: designName(row) || "Untitled design",
    owner: ownerName(db, row.user_id, viewerId),
    mine,
    shared: sharing.shared,
    allowVersions: sharing.allowVersions,
    relation, depth,
    sourceKind,
    // Run identifiers are the owner's business; shared viewers do not get them.
    ...(sourceKind === "overnight_winner" && mine ? { overnightRunId: runId || null } : {}),
    checks: checkSummary(row),
    ...(changes ? { changes: changes.changes, changesTotal: changes.total } : {}),
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

const canonical = (v) => {
  if (v == null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
};

/**
 * What changed between two visible designs, honestly scoped: name, parts
 * added/removed, every listed parameter (sizes, material, loads, safety
 * factor, condition scalars), frame structure, top-level load cases and
 * limits, and any other solver-input block that differs. The full list is
 * returned with its total; the panel caps display at 20 with an expand
 * marker. "Exact copy" is never claimed — only that the compared fields
 * match. A manual-copy edge diffs against the sanitized copy baseline so
 * sanitization is never reported as copier edits or dropped-field names.
 * Null when either side is not visible to the viewer.
 */
/**
 * Align a sanitized copy baseline to the child's own identifiers before
 * diffing: copies made before identifier genericisation (and hand-edited
 * records) keep original part/joint/member/case ids and material keys, so
 * rename the baseline's generic ids to the child's by position — the copy
 * preserved order — or every part would read as added+removed.
 */
function alignCopyBaseline(baseline, after) {
  const ir = JSON.parse(JSON.stringify(baseline));
  const afterNodes = Array.isArray(after.nodes) ? after.nodes : [];
  const rename = new Map();
  (ir.nodes || []).forEach((node, i) => {
    const target = afterNodes[i];
    if (target?.id && target.id !== node.id) rename.set(node.id, target.id);
  });
  (ir.nodes || []).forEach((node, i) => {
    const target = afterNodes[i];
    if (target?.id) { node.id = target.id; node.name = target.name || target.id; }
    const fm = node.props?.frameModel;
    const afm = target?.props?.frameModel;
    if (fm && afm) {
      const jointRename = new Map((fm.nodes || []).map((j, ji) => [j.id, afm.nodes?.[ji]?.id || j.id]));
      const memberRename = new Map((fm.members || []).map((m, mi) => [m.id, afm.members?.[mi]?.id || m.id]));
      fm.nodes = (fm.nodes || []).map((j) => ({ ...j, id: jointRename.get(j.id) || j.id }));
      fm.members = (fm.members || []).map((m) => ({
        ...m, id: memberRename.get(m.id) || m.id,
        i: jointRename.get(m.i) || m.i, j: jointRename.get(m.j) || m.j,
        ...(m.part && rename.has(m.part) ? { part: rename.get(m.part) } : {}),
      }));
      fm.supports = (fm.supports || []).map((sup) => ({ ...sup, node: jointRename.get(sup.node) || sup.node }));
      fm.loadCases = (fm.loadCases || []).map((c, ci) => ({
        ...c, id: afm.loadCases?.[ci]?.id || c.id,
        ...(c.nodal ? { nodal: c.nodal.map((l) => ({ ...l, node: jointRename.get(l.node) || l.node })) } : {}),
        ...(c.udl ? { udl: c.udl.map((l) => ({ ...l, member: memberRename.get(l.member) || l.member })) } : {}),
      }));
    }
  });
  ir.edges = (ir.edges || []).map((e) => ({
    ...e, from: rename.get(e.from) || e.from, to: rename.get(e.to) || e.to,
  }));
  ir.loadCases = (ir.loadCases || []).map((c, ci) => ({
    ...c, id: after.loadCases?.[ci]?.id || c.id,
    loads: (c.loads || []).map((l) => ({ ...l, target: rename.get(l.target) || l.target })),
  }));
  ir.requirements = (ir.requirements || []).map((r, ri) => ({
    ...r, id: after.requirements?.[ri]?.id || r.id,
  }));
  // Material keys: baseline material-N aligns to the child key that
  // sanitizes to material-N (order preserved), when the child kept its keys.
  const { map: childMaterialMap } = cleanMaterials(after.materials);
  const materialRename = new Map();
  for (const [childKey, generic] of childMaterialMap) {
    if (ir.materials?.[generic] && childKey !== generic) materialRename.set(generic, childKey);
  }
  if (materialRename.size) {
    const materials = {};
    for (const [k, v] of Object.entries(ir.materials || {})) {
      const key = materialRename.get(k) || k;
      materials[key] = { ...v, label: after.materials?.[key]?.label || v.label };
    }
    ir.materials = materials;
    for (const node of ir.nodes || []) {
      if (node.material && materialRename.has(node.material)) node.material = materialRename.get(node.material);
    }
  }
  return ir;
}

function changesBetween(db, parentRow, childRow, viewerId) {
  if (!parentRow || !childRow) return null;
  if (!canSee(db, parentRow, viewerId) || !canSee(db, childRow, viewerId)) return null;
  const parentIr = parse(parentRow.plan_json, null)?.ir;
  const after = parse(childRow.plan_json, null)?.ir;
  if (!parentIr || !after) return null;
  // A manual-copy step reads as a copy, not as copier edits (pass 3):
  // diff the child against the sanitized copy payload the press actually
  // carried, so genericised name/material labels, dropped private fields
  // (whose names must never be disclosed) and allowlist load/limit shaping
  // are not reported as changes nobody made. Real edits after the copy
  // still diff against that baseline and show normally.
  let before = parentIr;
  let copyNote = null;
  const edge = lineageRow(db, childRow.id);
  if (edge && String(edge.parent_build_id) === String(parentRow.id)
    && edge.source_kind === "manual_copy") {
    // Baseline name is the generic copy name the press carried (pass 4):
    // a fresh copy shows no name artifact, a later rename diffs against it.
    const slot = Number(edge.copy_slot) || 0;
    // Legacy/hand-edited copies that kept the parent's design name carry
    // no rename evidence; align those instead of inventing a rename.
    const copyName = after.design?.name && after.design.name === parentIr.design?.name
      ? after.design.name
      : (slot > 0 ? `My version ${slot + 1}` : "My version");
    const baseline = parse(sanitizedCopy(parentRow, copyName).planJson, null)?.ir;
    if (baseline) {
      before = alignCopyBaseline(baseline, after);
      copyNote = "copied as their own version — brief, answers and report details were not carried, and part names, identifiers and material labels were genericised";
    }
  }
  const out = [];
  const beforeName = before.design?.name || null;
  const afterName = after.design?.name || null;
  if (beforeName !== afterName) out.push(`name: ${beforeName ?? "(unnamed)"} → ${afterName ?? "(unnamed)"}`);
  const beforeNodes = new Map((before.nodes || []).map((n) => [n.id, n]));
  const afterNodes = new Map((after.nodes || []).map((n) => [n.id, n]));
  for (const [id, n] of afterNodes) if (!beforeNodes.has(id)) out.push(`added ${n.name || id}`);
  for (const [id, n] of beforeNodes) if (!afterNodes.has(id)) out.push(`removed ${n.name || id}`);
  // Listed parameters: sizes, material, spread/nodal loads, safety factor,
  // condition scalars (flight, cooling, battery, chemistry inputs…).
  const paramChangedNodes = new Set();
  const paramCoveredProps = new Map(); // node -> props top-keys a listed parameter already explains
  try {
    const was = new Map(listParameters(before).map((p) => [p.id, p]));
    const nowParams = new Map(listParameters(after).map((p) => [p.id, p]));
    for (const p of [...was.values(), ...nowParams.values()]) {
      if (p.path?.[0] === "props" && p.path[1]) {
        if (!paramCoveredProps.has(p.node)) paramCoveredProps.set(p.node, new Set());
        paramCoveredProps.get(p.node).add(p.path[1]);
      }
    }
    for (const p of nowParams.values()) {
      const o = was.get(p.id);
      if (!o) { out.push(`${p.nodeName} ${p.label}: added (${p.value})`); paramChangedNodes.add(p.node); }
      else if (String(o.value) !== String(p.value)) {
        out.push(`${p.nodeName} ${p.label}: ${o.value} → ${p.value}`);
        paramChangedNodes.add(p.node);
      }
    }
    for (const p of was.values()) {
      if (!nowParams.has(p.id)) { out.push(`${p.nodeName} ${p.label}: removed (was ${p.value})`); paramChangedNodes.add(p.node); }
    }
  } catch { /* parameter listing is best-effort; structural compares below still run */ }
  for (const [id, afterNode] of afterNodes) {
    const beforeNode = beforeNodes.get(id);
    if (!beforeNode) continue;
    const label = afterNode.name || id;
    if ((beforeNode.kind || null) !== (afterNode.kind || null)) {
      out.push(`${label} kind: ${beforeNode.kind ?? "?"} → ${afterNode.kind ?? "?"}`);
    }
    if (canonical(beforeNode.position ?? null) !== canonical(afterNode.position ?? null)) {
      out.push(`${label} position changed`);
    }
    const bfm = beforeNode.props?.frameModel;
    const afm = afterNode.props?.frameModel;
    if (canonical(bfm?.members ?? null) !== canonical(afm?.members ?? null)
      || canonical(bfm?.supports ?? null) !== canonical(afm?.supports ?? null)
      || canonical(bfm?.nodes ?? null) !== canonical(afm?.nodes ?? null)) {
      out.push(`${label} frame structure (joints, members or supports) changed`);
    }
    if (canonical(bfm?.loadCases ?? null) !== canonical(afm?.loadCases ?? null)
      && !paramChangedNodes.has(id)) {
      out.push(`${label} loads changed`);
    }
    // Any other solver-input/conditions block that differs and was not
    // already explained by a listed-parameter change on this node.
    const stripFrame = (props) => {
      if (!props || typeof props !== "object") return null;
      const { frameModel, ...rest } = props;
      return Object.keys(rest).length ? rest : null;
    };
    const beforeProps = stripFrame(beforeNode.props);
    const afterProps = stripFrame(afterNode.props);
    if (canonical(beforeProps) !== canonical(afterProps)) {
      const covered = paramCoveredProps.get(id) || new Set();
      const keys = new Set([...Object.keys(beforeProps || {}), ...Object.keys(afterProps || {})]);
      const changedKeys = [...keys].filter(
        (k) => !covered.has(k)
          && canonical(beforeProps?.[k] ?? null) !== canonical(afterProps?.[k] ?? null),
      );
      if (changedKeys.length) out.push(`${label} conditions/inputs changed: ${changedKeys.join(", ")}`);
    }
  }
  if (canonical(before.loadCases ?? []) !== canonical(after.loadCases ?? [])) {
    out.push("load cases changed");
  }
  if (canonical(before.requirements ?? []) !== canonical(after.requirements ?? [])) {
    out.push("limits (requirements) changed");
  }
  // Material definitions compare sanitized on both sides: source text and
  // labels are not design changes, numeric properties are.
  if (canonical(cleanMaterials(before.materials).materials)
    !== canonical(cleanMaterials(after.materials).materials)
    && !out.some((c) => /material:/.test(c))) {
    out.push("material definitions changed");
  }
  if (!out.length) {
    out.push(copyNote
      ? "no recorded changes since the copy in name, parts, sizes, material, loads, safety or conditions — the compared fields match"
      : "no recorded changes in name, parts, sizes, material, loads, safety or conditions — the compared fields match");
  }
  if (copyNote) out.unshift(copyNote);
  return { changes: out, total: out.length };
}

/**
 * Count a subtree the way the tree would show it: visible nodes count and
 * recurse; a private or deleted node counts once and its subtree stays
 * collapsed (counting behind it would leak its structure).
 */
function countShownSubtree(db, buildId, viewerId, seen) {
  let count = 0;
  const kids = db.prepare(
    "SELECT child_build_id FROM conkay_build_lineage WHERE parent_build_id = ?",
  ).all(String(buildId));
  for (const kid of kids) {
    if (seen.has(kid.child_build_id)) continue;
    seen.add(kid.child_build_id);
    count += 1;
    const row = buildRow(db, kid.child_build_id);
    if (row && canSee(db, row, viewerId)) count += countShownSubtree(db, kid.child_build_id, viewerId, seen);
  }
  return count;
}

/**
 * The family tree for one build: ancestors nearest-first with the credit
 * line, descendants breadth-first, every node redacted server-side where
 * the viewer may not see it. Caps are honest and counted exactly:
 * ancestors 50 (+ exact omitted), descendant depth 6 and nodes 120 with
 * omitted split by which cap bit. Private descendant subtrees collapse to
 * one placeholder; deleted builds are their own labelled state.
 */
export function familyTree(db, { userId, buildId } = {}) {
  if (!hasFamilyTables(db)) return notReady();
  if (isGuest(userId)) return authRequired();
  const root = buildRow(db, buildId);
  if (!root || !canSee(db, root, userId)) return notFound();
  ensureWinnerLineage(db, root.id);

  // Ancestors + credit line (full chain walked; display capped at 50).
  const { ancestors: fullChain, cycle } = ancestorChain(db, root.id);
  const chain = fullChain.slice(0, FAMILY_MAX_ANCESTORS);
  const ancestorsOmitted = cycle ? null : fullChain.length - chain.length;
  const ancestorNodes = [];
  const creditLine = [];
  let privateAncestors = 0;
  let deletedAncestors = 0;
  const ancestorRows = chain.map((entry) => buildRow(db, entry.buildId));
  chain.forEach((entry, i) => {
    const row = ancestorRows[i];
    const relation = i === 0 ? "parent" : "ancestor";
    if (!row) {
      deletedAncestors += 1;
      ancestorNodes.push(deletedNode(relation, i + 1, `deleted-ancestor-${i + 1}`));
      return;
    }
    if (!canSee(db, row, userId)) {
      privateAncestors += 1;
      ancestorNodes.push(privateNode(relation, i + 1, `private-ancestor-${i + 1}`));
      return;
    }
    // An ancestor node's source/changes describe how IT was derived from
    // ITS parent (the next link), never how the root derived from it —
    // that edge is cameFrom below, shown once.
    const ownLineage = lineageRow(db, row.id);
    const view = nodeView(db, row, userId, {
      relation, depth: i + 1,
      sourceKind: ownLineage?.source_kind || null,
      runId: ownLineage?.run_id || null,
      changes: changesBetween(db, ancestorRows[i + 1] || null, row, userId),
    });
    ancestorNodes.push(view);
    creditLine.push({ name: view.name, owner: view.owner, generation: i + 1 });
  });
  const rootLineage = lineageRow(db, root.id);
  const rootParentRow = rootLineage ? buildRow(db, rootLineage.parent_build_id) : null;
  const cameFromChanges = rootLineage ? changesBetween(db, rootParentRow, root, userId) : null;

  // Descendants, breadth-first. Traversal continues only through visible
  // nodes; private/deleted children render as one placeholder each and
  // their subtrees stay collapsed.
  const descendants = [];
  let omittedByDepth = 0;
  let omittedByNodeCap = 0;
  let placeholderOrdinal = 0;
  let frontier = [{ id: root.id, depth: 0 }];
  const seen = new Set([root.id]);
  while (frontier.length) {
    const next = [];
    for (const { id, depth } of frontier) {
      const kids = db.prepare(
        "SELECT * FROM conkay_build_lineage WHERE parent_build_id = ? ORDER BY created_at, child_build_id",
      ).all(id);
      for (const kid of kids) {
        if (seen.has(kid.child_build_id)) continue;
        seen.add(kid.child_build_id);
        const kidDepth = depth + 1;
        if (kidDepth > FAMILY_MAX_DESCENDANT_DEPTH) {
          omittedByDepth += 1 + countShownSubtree(db, kid.child_build_id, userId, seen);
          continue;
        }
        if (descendants.length >= FAMILY_MAX_NODES) {
          omittedByNodeCap += 1 + countShownSubtree(db, kid.child_build_id, userId, seen);
          continue;
        }
        const kidRow = buildRow(db, kid.child_build_id);
        const relation = depth === 0 ? "version" : "descendant";
        if (!kidRow) {
          placeholderOrdinal += 1;
          descendants.push(deletedNode(relation, kidDepth, `deleted-${placeholderOrdinal}`));
          continue;
        }
        if (!canSee(db, kidRow, userId)) {
          placeholderOrdinal += 1;
          descendants.push(privateNode(relation, kidDepth, `private-${placeholderOrdinal}`));
          continue;
        }
        const parentRow = buildRow(db, id);
        descendants.push({
          ...nodeView(db, kidRow, userId, {
            relation, depth: kidDepth,
            sourceKind: kid.source_kind, runId: kid.run_id,
            changes: changesBetween(db, parentRow, kidRow, userId),
          }),
          parentBuildId: id,
        });
        next.push({ id: kid.child_build_id, depth: kidDepth });
      }
    }
    frontier = next;
  }

  const sharing = sharingForRow(db, root);
  const copy = myCopyState(db, userId, root.id);
  const mine = root.user_id === userId;
  return {
    ok: true,
    root: nodeView(db, root, userId, {
      relation: "this design", depth: 0,
      sourceKind: rootLineage?.source_kind || null, runId: rootLineage?.run_id || null,
    }),
    cameFrom: rootLineage ? {
      sourceKind: rootLineage.source_kind,
      overnightRunId: mine ? rootLineage.run_id || null : null,
      changes: cameFromChanges?.changes ?? null,
      changesTotal: cameFromChanges?.total ?? 0,
      parentPrivate: !!rootParentRow && !canSee(db, rootParentRow, userId),
      parentDeleted: !rootParentRow,
    } : null,
    ancestors: ancestorNodes,
    ancestorsTruncated: cycle || ancestorsOmitted > 0,
    ancestorsOmitted,
    ancestorCap: FAMILY_MAX_ANCESTORS,
    creditLine,
    privateAncestors,
    deletedAncestors,
    descendants,
    omittedDescendants: omittedByDepth + omittedByNodeCap,
    omittedByDepth,
    omittedByNodeCap,
    descendantDepthCap: FAMILY_MAX_DESCENDANT_DEPTH,
    descendantNodeCap: FAMILY_MAX_NODES,
    mine,
    shared: sharing.shared,
    allowVersions: sharing.allowVersions,
    canCopy: !mine && sharing.shared && sharing.allowVersions,
    myCopyBuildId: copy.myCopyBuildId,
    myCopyDeleted: copy.myCopyDeleted,
    empty: !ancestorNodes.length && !descendants.length,
    note: "Credit only — this tree never shows amounts. A design that is not shared shows only as “a private design”, and versions behind a private design are not shown through it.",
  };
}
