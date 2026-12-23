// Concord Local classroom — a teacher publishes an assignment over a
// workspace pack (packs.js): locked input files whose hashes are
// pinned from the pack itself, required checks, and an optional due
// date. A student installs the pack into their own bound workspace
// (propose-only, plus a generated .concord/assignment.json) and
// submits a file manifest {path, sha256, bytes} — contents never
// travel through here, hashes do.
//
// Submission validation is the point: locked inputs must come back
// byte-identical (hash unchanged), every required check that names
// a path must be present, and every manifest path must pass the
// package path rules (never-list included). The receipt hash is a
// canonical sha256 over assignment + student + sorted manifest, so
// teacher and student can recompute it independently. Late is
// labelled, not refused. Submissions are visible to the assignment's
// teacher (all) and to each student (their own only) — asking for
// everyone's submissions as a non-teacher is refused, and a student
// listing never contains another student's work.
//
// Persistence mirrors bindings/packs: STATE.concordLocalAssignments
// (server.js serialize/hydrate allowlist), sanitized on hydrate.

import crypto from "node:crypto";
import { canonicalJson, getPack, installPack, publishPack } from "./packs.js";
import { validatePackagePath } from "./package.js";
import { canTeachInOrg, cohortInOrg, isCohortMember, isOrgMember, orgRoleOf } from "./orgs.js";

export const CLASSROOM_LIMITS = Object.freeze({
  maxLockedInputs: 100,
  maxRequiredChecks: 100,
  maxManifestFiles: 500,
  maxAssignments: 5000,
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
const sha256Hex = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");
const SHA256_RE = /^[0-9a-f]{64}$/i;

// ── Store ────────────────────────────────────────────────────────────
const assignments = new Map();
let hydratedFrom = null;

function stateStore() {
  const s = globalThis._concordSTATE;
  return s && typeof s === "object" ? s : null;
}
function hydrate() {
  const s = stateStore();
  if (!s || !Array.isArray(s.concordLocalAssignments)) return;
  if (hydratedFrom === s.concordLocalAssignments) return;
  hydratedFrom = s.concordLocalAssignments;
  hydrateAssignments(s.concordLocalAssignments);
}
function persist() {
  const s = stateStore();
  if (!s) return;
  try {
    s.concordLocalAssignments = serializeAssignments();
    hydratedFrom = s.concordLocalAssignments;
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      globalThis._concordSaveStateDebounced();
    }
  } catch { /* best effort — in-memory map stays authoritative */ }
}

export function serializeAssignments() {
  return [...assignments.values()].map((a) => JSON.parse(JSON.stringify(a)));
}

function sanitizeLockedInputs(raw) {
  if (!Array.isArray(raw) || raw.length > CLASSROOM_LIMITS.maxLockedInputs) return null;
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const checked = validatePackagePath(entry.path);
    if (!checked.ok || typeof entry.sha256 !== "string" || !SHA256_RE.test(entry.sha256)) return null;
    out.push({ path: checked.path, sha256: entry.sha256.toLowerCase() });
  }
  return out;
}
function sanitizeRequiredChecks(raw) {
  if (!Array.isArray(raw) || raw.length > CLASSROOM_LIMITS.maxRequiredChecks) return null;
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const id = typeof entry.id === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(entry.id)
      ? entry.id : null;
    const label = typeof entry.label === "string" && entry.label.trim()
      ? entry.label.trim().slice(0, 200) : null;
    if (!id || !label || seen.has(id)) return null;
    seen.add(id);
    let path = null;
    if (entry.path !== undefined && entry.path !== null) {
      const checked = validatePackagePath(entry.path);
      if (!checked.ok) return null;
      path = checked.path;
    }
    out.push({ id, label, ...(path ? { path } : {}) });
  }
  return out;
}
function sanitizeFilesManifest(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > CLASSROOM_LIMITS.maxManifestFiles) return null;
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const checked = validatePackagePath(entry.path);
    if (!checked.ok || seen.has(checked.path)) return null;
    if (typeof entry.sha256 !== "string" || !SHA256_RE.test(entry.sha256)) return null;
    if (!Number.isInteger(entry.bytes) || entry.bytes < 0) return null;
    seen.add(checked.path);
    out.push({ path: checked.path, sha256: entry.sha256.toLowerCase(), bytes: entry.bytes });
  }
  return out;
}
function sanitizeSubmission(rec, assignmentId) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  const studentId = realUserId(rec.studentId);
  const id = typeof rec.id === "string" && rec.id ? rec.id.slice(0, 80) : null;
  const filesManifest = sanitizeFilesManifest(rec.filesManifest);
  if (!studentId || !id || !filesManifest) return null;
  return {
    id,
    assignmentId,
    studentId,
    filesManifest,
    receiptHash: submissionReceiptHash(assignmentId, studentId, filesManifest),
    submittedAt: typeof rec.submittedAt === "string" ? rec.submittedAt : null,
    status: "submitted",
    late: rec.late === true,
  };
}

/** Validate one persisted assignment (untrusted snapshot input). */
export function sanitizeAssignmentRecord(rec) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  const teacherId = realUserId(rec.teacherId);
  const id = typeof rec.id === "string" && rec.id ? rec.id.slice(0, 80) : null;
  const title = typeof rec.title === "string" && rec.title.trim()
    ? rec.title.trim().slice(0, 200) : null;
  const packId = typeof rec.packId === "string" && rec.packId ? rec.packId.slice(0, 80) : null;
  const lockedInputs = sanitizeLockedInputs(rec.lockedInputs ?? []);
  const requiredChecks = sanitizeRequiredChecks(rec.requiredChecks ?? []);
  if (!teacherId || !id || !title || !packId || !lockedInputs || !requiredChecks) return null;
  let dueAt = null;
  if (rec.dueAt !== undefined && rec.dueAt !== null) {
    const t = Date.parse(rec.dueAt);
    if (!Number.isFinite(t)) return null;
    dueAt = iso(t);
  }
  const submissions = [];
  for (const sub of Array.isArray(rec.submissions) ? rec.submissions : []) {
    const clean = sanitizeSubmission(sub, id);
    if (clean) submissions.push(clean);
  }
  return {
    id,
    teacherId,
    title,
    packId,
    packName: typeof rec.packName === "string" ? rec.packName.slice(0, 200) : "",
    packManifestHash: typeof rec.packManifestHash === "string" && SHA256_RE.test(rec.packManifestHash)
      ? rec.packManifestHash.toLowerCase() : null,
    lockedInputs,
    requiredChecks,
    dueAt,
    orgId: typeof rec.orgId === "string" && rec.orgId ? rec.orgId.slice(0, 80) : null,
    cohortId: typeof rec.cohortId === "string" && rec.cohortId ? rec.cohortId.slice(0, 80) : null,
    status: "published",
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : null,
    submissions,
  };
}
export function hydrateAssignments(records) {
  let landed = 0;
  for (const rec of Array.isArray(records) ? records : []) {
    const clean = sanitizeAssignmentRecord(rec);
    if (!clean || assignments.size >= CLASSROOM_LIMITS.maxAssignments) continue;
    if (!assignments.has(clean.id)) { assignments.set(clean.id, clean); landed += 1; }
  }
  return landed;
}

// ── Views ────────────────────────────────────────────────────────────
function assignmentView(a, uid) {
  const isTeacher = a.teacherId === uid;
  return {
    id: a.id,
    teacherId: a.teacherId,
    role: isTeacher ? "teacher" : "student",
    title: a.title,
    packId: a.packId,
    packName: a.packName,
    packManifestHash: a.packManifestHash,
    lockedInputs: a.lockedInputs.map((l) => ({ ...l })),
    requiredChecks: a.requiredChecks.map((c) => ({ ...c })),
    dueAt: a.dueAt,
    orgId: a.orgId ?? null,
    cohortId: a.cohortId ?? null,
    status: a.status,
    createdAt: a.createdAt,
    ...(isTeacher ? { submissionCount: a.submissions.length } : {}),
  };
}
function findAssignment(assignmentId) {
  hydrate();
  return assignments.get(String(assignmentId || "")) || null;
}

/**
 * Who may see/install/submit an assignment. Legacy unscoped
 * assignments stay published-to-signed-in (existing behaviour).
 * Org-scoped: teacher, org owner/admin, and cohort members (or all
 * org members when no cohort is named). Everyone else reads the
 * assignment as not-found — existence is not leaked across cohorts.
 */
function canAccessAssignment(a, uid) {
  if (a.teacherId === uid) return true;
  if (!a.orgId) return true;
  const role = orgRoleOf(a.orgId, uid);
  if (!role) return false;
  if (role === "owner" || role === "admin") return true;
  if (a.cohortId) return isCohortMember(a.orgId, a.cohortId, uid);
  return isOrgMember(a.orgId, uid);
}
const isAssignmentTeacher = (a, uid) => a.teacherId === uid
  || (a.orgId && ["owner", "admin"].includes(orgRoleOf(a.orgId, uid)));

/** Canonical receipt: recomputable by teacher and student alike. */
export function submissionReceiptHash(assignmentId, studentId, filesManifest) {
  const files = [...filesManifest]
    .map(({ path, sha256, bytes }) => ({ path, sha256: String(sha256).toLowerCase(), bytes }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sha256Hex(canonicalJson({ assignmentId, studentId, files }));
}

// ── Create / list / get ──────────────────────────────────────────────
/**
 * Create a published assignment. The pack is either referenced by
 * packId (teacher's own or a public pack — a private pack belonging
 * to someone else reads as not found) or published inline from
 * `pack` (same validation and money rules as publishPack). Locked
 * input hashes are computed from the pack's own files; a caller-
 * supplied sha256 that disagrees is refused, never trusted.
 */
export function createAssignment(input = {}) {
  const teacherId = realUserId(input.teacherId ?? input.userId);
  if (!teacherId) return fail(401, "auth_required", "Sign in to create a classroom assignment.");
  const title = typeof input.title === "string" && input.title.trim()
    ? input.title.trim().slice(0, 200) : null;
  if (!title) return fail(400, "invalid_title", "assignment title is required");
  if (input.packId && input.pack) {
    return fail(400, "ambiguous_pack", "Give either packId (existing pack) or pack (publish inline), not both.");
  }

  let pack;
  if (input.packId) {
    const found = getPack({ userId: teacherId, packId: input.packId });
    if (!found.ok) return found;
    pack = found.pack;
  } else if (input.pack && typeof input.pack === "object") {
    const published = publishPack({ userId: teacherId, pack: input.pack, now: input.now });
    if (!published.ok) return published;
    pack = published.pack;
  } else {
    return fail(400, "pack_required", "packId or pack is required for an assignment.");
  }

  const packFiles = new Map((pack.files || []).map((f) => [f.path, f]));
  const rawLocked = input.lockedInputs ?? [];
  if (!Array.isArray(rawLocked) || rawLocked.length > CLASSROOM_LIMITS.maxLockedInputs) {
    return fail(400, "invalid_locked_inputs", `lockedInputs must be an array capped at ${CLASSROOM_LIMITS.maxLockedInputs}`);
  }
  const lockedInputs = [];
  const seenLocked = new Set();
  for (const entry of rawLocked) {
    const path = entry && typeof entry === "object" ? entry.path : entry;
    const checked = validatePackagePath(path);
    if (!checked.ok) return fail(400, checked.code, checked.error);
    if (seenLocked.has(checked.path)) {
      return fail(400, "duplicate_locked_input", `duplicate locked input "${checked.path}"`);
    }
    const file = packFiles.get(checked.path);
    if (!file) {
      return fail(400, "locked_input_not_in_pack", `locked input "${checked.path}" is not a file in pack "${pack.name}"`);
    }
    if (entry && typeof entry === "object" && entry.sha256 !== undefined && entry.sha256 !== null
      && String(entry.sha256).toLowerCase() !== file.sha256) {
      return fail(400, "locked_input_hash_mismatch",
        `locked input "${checked.path}" hash does not match the pack file; the hash is computed from the pack, not trusted from the caller`);
    }
    seenLocked.add(checked.path);
    lockedInputs.push({ path: checked.path, sha256: file.sha256 });
  }

  const rawChecks = input.requiredChecks ?? [];
  if (!Array.isArray(rawChecks) || rawChecks.length > CLASSROOM_LIMITS.maxRequiredChecks) {
    return fail(400, "invalid_required_checks", `requiredChecks must be an array capped at ${CLASSROOM_LIMITS.maxRequiredChecks}`);
  }
  const requiredChecks = sanitizeRequiredChecks(rawChecks);
  if (!requiredChecks) {
    return fail(400, "invalid_required_checks",
      "each required check needs a slug id (unique), a label, and a valid relative path when path is given");
  }

  let dueAt = null;
  if (input.dueAt !== undefined && input.dueAt !== null) {
    const t = typeof input.dueAt === "number" ? input.dueAt : Date.parse(input.dueAt);
    if (!Number.isFinite(t)) return fail(400, "invalid_due_at", "dueAt must be an ISO date/time");
    dueAt = iso(t);
  }

  const orgId = typeof input.orgId === "string" && input.orgId ? input.orgId.slice(0, 80) : null;
  const cohortId = typeof input.cohortId === "string" && input.cohortId ? input.cohortId.slice(0, 80) : null;
  if (cohortId && !orgId) {
    return fail(400, "org_required", "cohortId needs orgId naming the cohort's org.");
  }
  if (orgId && !canTeachInOrg(orgId, teacherId)) {
    return fail(403, "teacher_required", "Org-scoped assignments can only be created by a teacher/admin of that org.");
  }
  if (orgId && cohortId && !cohortInOrg(orgId, cohortId)) {
    return fail(404, "cohort_not_found", "No such cohort in that org.");
  }

  hydrate();
  if (assignments.size >= CLASSROOM_LIMITS.maxAssignments) {
    return fail(409, "assignment_store_full", "The classroom assignment store is full; nothing was created.");
  }
  const assignment = {
    id: `asg_${crypto.randomBytes(12).toString("hex")}`,
    teacherId,
    title,
    packId: pack.id,
    packName: pack.name,
    packManifestHash: pack.manifest.manifestHash,
    lockedInputs,
    requiredChecks,
    dueAt,
    orgId,
    cohortId,
    status: "published",
    createdAt: iso(nowMs(input.now)),
    submissions: [],
  };
  assignments.set(assignment.id, assignment);
  persist();
  return { ok: true, assignment: assignmentView(assignment, teacherId) };
}

export function listAssignments({ userId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see classroom assignments.");
  hydrate();
  return {
    ok: true,
    assignments: [...assignments.values()]
      .filter((a) => canAccessAssignment(a, uid))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((a) => assignmentView(a, uid)),
  };
}

export function getAssignment({ userId, assignmentId } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see classroom assignments.");
  const assignment = findAssignment(assignmentId);
  if (!assignment || !canAccessAssignment(assignment, uid)) {
    return fail(404, "assignment_not_found", "No such classroom assignment.");
  }
  return { ok: true, assignment: assignmentView(assignment, uid) };
}

// ── Install / submit / submissions ───────────────────────────────────
/**
 * Install the assignment's pack into the student's bound workspace
 * (propose-only) with a generated .concord/assignment.json carrying
 * the locked inputs and required checks, so the workspace itself
 * records what must not change and what must be present.
 */
export async function installAssignment({ studentId, userId, assignmentId, lensId } = {}) {
  const uid = realUserId(studentId ?? userId);
  if (!uid) return fail(401, "auth_required", "Sign in to install a classroom assignment.", { applied: false });
  const assignment = findAssignment(assignmentId);
  if (!assignment || !canAccessAssignment(assignment, uid)) {
    return fail(404, "assignment_not_found", "No such classroom assignment.", { applied: false });
  }
  const assignmentManifest = {
    schema: "concord-local-assignment/1",
    assignmentId: assignment.id,
    title: assignment.title,
    teacherId: assignment.teacherId,
    packId: assignment.packId,
    packManifestHash: assignment.packManifestHash,
    dueAt: assignment.dueAt,
    lockedInputs: assignment.lockedInputs,
    requiredChecks: assignment.requiredChecks,
  };
  const result = await installPack({
    userId: uid,
    packId: assignment.packId,
    lensId,
    extraFiles: [{
      path: ".concord/assignment.json",
      content: `${JSON.stringify(assignmentManifest, null, 2)}\n`,
    }],
  });
  return { ...result, assignmentId: assignment.id };
}

/**
 * Submit a file manifest against an assignment. Refused when a
 * locked input is missing or its hash changed, when a required
 * check's path is absent, or when any manifest path fails the
 * package path rules (never-list included). Late submissions are
 * accepted and labelled late.
 */
export function submitAssignment({ studentId, userId, assignmentId, filesManifest, now } = {}) {
  const uid = realUserId(studentId ?? userId);
  if (!uid) return fail(401, "auth_required", "Sign in to submit a classroom assignment.");
  const assignment = findAssignment(assignmentId);
  if (!assignment || !canAccessAssignment(assignment, uid)) {
    return fail(404, "assignment_not_found", "No such classroom assignment.");
  }

  if (!Array.isArray(filesManifest) || filesManifest.length === 0
    || filesManifest.length > CLASSROOM_LIMITS.maxManifestFiles) {
    return fail(400, "invalid_files_manifest",
      `filesManifest must be a non-empty array of {path, sha256, bytes} capped at ${CLASSROOM_LIMITS.maxManifestFiles}`);
  }
  const manifest = [];
  const byPath = new Map();
  for (const entry of filesManifest) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return fail(400, "invalid_files_manifest", "each filesManifest entry must be {path, sha256, bytes}");
    }
    const checked = validatePackagePath(entry.path);
    if (!checked.ok) return fail(400, checked.code, checked.error, { path: entry.path ?? null });
    if (byPath.has(checked.path)) {
      return fail(400, "duplicate_path", `duplicate file path "${checked.path}" in submission manifest`);
    }
    if (typeof entry.sha256 !== "string" || !SHA256_RE.test(entry.sha256)) {
      return fail(400, "invalid_sha256", `"${checked.path}" needs a 64-char hex sha256`);
    }
    if (!Number.isInteger(entry.bytes) || entry.bytes < 0) {
      return fail(400, "invalid_bytes", `"${checked.path}" needs a non-negative integer bytes`);
    }
    const clean = { path: checked.path, sha256: entry.sha256.toLowerCase(), bytes: entry.bytes };
    manifest.push(clean);
    byPath.set(clean.path, clean);
  }

  for (const locked of assignment.lockedInputs) {
    const submitted = byPath.get(locked.path);
    if (!submitted) {
      return fail(422, "locked_input_missing",
        `locked input "${locked.path}" is missing from the submission; locked inputs must be submitted unchanged`,
        { path: locked.path });
    }
    if (submitted.sha256 !== locked.sha256) {
      return fail(422, "locked_input_changed",
        `locked input "${locked.path}" was modified; its hash no longer matches the assignment pack`,
        { path: locked.path });
    }
  }

  const missingChecks = assignment.requiredChecks
    .filter((c) => c.path && !byPath.has(c.path))
    .map((c) => ({ id: c.id, label: c.label, path: c.path }));
  if (missingChecks.length) {
    return fail(422, "required_check_missing",
      `required check file(s) missing from the submission: ${missingChecks.map((c) => c.path).join(", ")}`,
      { missingChecks });
  }

  const submittedMs = nowMs(now);
  const submission = {
    id: `sub_${crypto.randomBytes(12).toString("hex")}`,
    assignmentId: assignment.id,
    studentId: uid,
    filesManifest: manifest,
    receiptHash: submissionReceiptHash(assignment.id, uid, manifest),
    submittedAt: iso(submittedMs),
    status: "submitted",
    late: assignment.dueAt ? submittedMs > Date.parse(assignment.dueAt) : false,
  };
  assignment.submissions.push(submission);
  persist();
  return { ok: true, submission: JSON.parse(JSON.stringify(submission)) };
}

/**
 * Submissions for an assignment: the teacher sees all, a student
 * sees only their own. scope:"all" from a non-teacher is refused —
 * one student's work is never listed to another.
 */
export function listSubmissions({ userId, assignmentId, scope } = {}) {
  const uid = realUserId(userId);
  if (!uid) return fail(401, "auth_required", "Sign in to see classroom submissions.");
  const assignment = findAssignment(assignmentId);
  if (!assignment || !canAccessAssignment(assignment, uid)) {
    return fail(404, "assignment_not_found", "No such classroom assignment.");
  }
  const isTeacher = isAssignmentTeacher(assignment, uid);
  if (scope === "all" && !isTeacher) {
    return fail(403, "submissions_forbidden",
      "Only the assignment's teacher can list every submission; students see their own.");
  }
  const submissions = isTeacher
    ? assignment.submissions
    : assignment.submissions.filter((s) => s.studentId === uid);
  return {
    ok: true,
    assignmentId: assignment.id,
    role: isTeacher ? "teacher" : "student",
    submissions: JSON.parse(JSON.stringify(submissions)),
  };
}

/** Test seam: drop assignments (never in production). */
export function _resetForTests() {
  assignments.clear();
  hydratedFrom = null;
}
export const _resetClassroomForTests = _resetForTests;
