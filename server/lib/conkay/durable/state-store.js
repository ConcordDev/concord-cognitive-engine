// server/lib/conkay/durable/state-store.js
//
// Durable ConKay stores over the STATE snapshot (lens-state-persistence
// allowlist key "conkayLens"): education labs, BOM plans, digital-twin
// series, governed tool-authoring records, inhabit artifacts and their
// GLB bytes. These were in-memory/stateless seams; they now survive a
// restart through the same serialize/hydrate snapshot every other lens
// store uses — no new tables, no second persistence path.
//
// Hydrate is VALIDATED, not trusted: every record is re-verified with
// its own module's verifier before it is admitted (assignment hashes,
// certificate digest, BOM receipt digest, tool declaration hash +
// governance history, telemetry unit/point validation, artifact
// manifest hash, GLB content hash + glTF magic). A tampered or
// malformed record is REFUSED and named in the hydrate report; it is
// never silently repaired, and one bad record never blocks the rest.
// The generic snapshot hydrate (hydrateLensState) only restores
// Map/Set shapes; ensureConkayState() runs the validation pass and
// quarantines refused records out of the live store.

import crypto from "node:crypto";
import { verifyAssignment, verifyCertificate } from "../education/labs.js";
import { verifyBomReceipt } from "../bom/index.js";
import { validateTelemetryPoints } from "../phase3/twin.js";
import { validateToolRecord } from "../phase3/toolauthoring.js";
import { verifyManifestHash } from "../inhabit/manifest.js";

export const CONKAY_STATE_KEY = "conkayLens";
export const CONKAY_STORE_SCHEMA = "conkay-durable-store/1";

// Caps keep one caller from filling the snapshot. Refused-at-write,
// never silently truncated (a truncated lab/BOM record is a lie).
export const CONKAY_STORE_CAPS = Object.freeze({
  assignments: 500, branches: 2000, submissions: 5000, certificates: 5000,
  bomPlans: 1000, twinDesigns: 500, twinPointsPerDesign: 20000,
  tools: 500, artifacts: 1000, glbEntries: 200, glbBytesEach: 8 * 1024 * 1024,
});

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const cleanId = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : null);

function emptyStore() {
  return {
    schema: CONKAY_STORE_SCHEMA,
    labs: { assignments: new Map(), branches: new Map(), submissions: new Map(), certificates: new Map() },
    bom: { plans: new Map() },
    twin: { designs: new Map() },
    tools: { records: new Map() },
    inhabit: { artifacts: new Map(), glb: new Map() },
  };
}

const asMap = (v) => (v instanceof Map ? v : new Map(
  isObj(v) && v.__type === "Map" && Array.isArray(v.entries) ? v.entries
  : isObj(v) ? Object.entries(v) : [],
));

/** Normalize whatever shape hydrate left behind into the store shape. */
function normalize(raw) {
  const store = emptyStore();
  if (!isObj(raw)) return store;
  store.labs.assignments = asMap(raw.labs?.assignments);
  store.labs.branches = asMap(raw.labs?.branches);
  store.labs.submissions = asMap(raw.labs?.submissions);
  store.labs.certificates = asMap(raw.labs?.certificates);
  store.bom.plans = asMap(raw.bom?.plans);
  store.twin.designs = asMap(raw.twin?.designs);
  store.tools.records = asMap(raw.tools?.records);
  store.inhabit.artifacts = asMap(raw.inhabit?.artifacts);
  store.inhabit.glb = asMap(raw.inhabit?.glb);
  return store;
}

// ── Per-record validators: { ok } | { ok:false, reason } ─────────────
const validators = {
  assignment: (a) => {
    const v = verifyAssignment(a);
    return v.ok ? { ok: true } : { ok: false, reason: v.message || v.error };
  },
  branch: (b, store) => {
    if (!isObj(b) || !cleanId(b.assignmentId) || !cleanId(b.studentId) || !cleanId(b.branchDesignId)) {
      return { ok: false, reason: "branch needs assignmentId/studentId/branchDesignId" };
    }
    const a = store.labs.assignments.get(b.assignmentId);
    if (!a) return { ok: false, reason: `branch references unknown assignment ${b.assignmentId}` };
    if (b.assignmentHash !== a.assignmentHash) return { ok: false, reason: "branch assignmentHash does not match the stored assignment" };
    return { ok: true };
  },
  submission: (s, store) => {
    if (!isObj(s) || !cleanId(s.assignmentId) || !cleanId(s.studentId)
      || !Number.isInteger(s.revision) || s.revision < 0
      || !/^[0-9a-f]{64}$/.test(s.receiptDigest || "")) {
      return { ok: false, reason: "submission needs assignmentId/studentId/revision/receiptDigest" };
    }
    const a = store.labs.assignments.get(s.assignmentId);
    if (!a) return { ok: false, reason: `submission references unknown assignment ${s.assignmentId}` };
    if (s.assignmentHash !== a.assignmentHash) return { ok: false, reason: "submission assignmentHash does not match the stored assignment" };
    return { ok: true };
  },
  certificate: (c) => {
    const v = verifyCertificate(c);
    return v.ok ? { ok: true } : { ok: false, reason: v.message || v.error };
  },
  bomPlan: (p) => {
    if (!isObj(p) || !cleanId(p.id) || !Array.isArray(p.lines) || !isObj(p.receipt)) {
      return { ok: false, reason: "bom plan needs id/lines/receipt" };
    }
    const v = verifyBomReceipt(p.lines, p.receipt);
    return v.ok ? { ok: true } : { ok: false, reason: `bom receipt ${v.error} — lines do not match the receipt digest` };
  },
  twinDesign: (t) => {
    if (!isObj(t) || !cleanId(t.designId) || !Array.isArray(t.points)) {
      return { ok: false, reason: "twin design needs designId/points" };
    }
    if (t.points.length > CONKAY_STORE_CAPS.twinPointsPerDesign) {
      return { ok: false, reason: `twin points exceed cap ${CONKAY_STORE_CAPS.twinPointsPerDesign}` };
    }
    if (!t.points.length) return { ok: true };
    const v = validateTelemetryPoints(t.points.slice(0, 1000));
    if (!v.ok) return { ok: false, reason: v.message };
    // Unit fixed per sensor across the WHOLE series, not just batch 1.
    const unitBy = new Map();
    for (const p of t.points) {
      if (!p || !cleanId(p.sensorId) || !cleanId(p.unit) || !Number.isFinite(p.value) || !Number.isFinite(p.ts)) {
        return { ok: false, reason: "twin point malformed (sensorId/unit/value/ts)" };
      }
      const seen = unitBy.get(p.sensorId);
      if (seen && seen !== p.unit) return { ok: false, reason: `sensor ${p.sensorId} unit changed ${seen} -> ${p.unit}` };
      unitBy.set(p.sensorId, p.unit);
    }
    return { ok: true };
  },
  toolRecord: (r) => validateToolRecord(r),
  artifact: (a) => {
    if (!isObj(a) || !cleanId(a.artifactId) || !Number.isInteger(a.revision) || a.revision < 0) {
      return { ok: false, reason: "artifact needs artifactId/revision" };
    }
    if (a.manifest != null && !verifyManifestHash(a.manifest)) {
      return { ok: false, reason: "artifact manifest hash does not recompute — verdict/envelope tampered" };
    }
    if (a.manifest && (a.manifest.artifactId !== a.artifactId || a.manifest.revision !== a.revision)) {
      return { ok: false, reason: "artifact manifest identity does not match the artifact" };
    }
    return { ok: true };
  },
  glb: (g, _store, key) => {
    if (!isObj(g) || typeof g.base64 !== "string" || !/^[0-9a-f]{64}$/.test(g.sha256 || "")) {
      return { ok: false, reason: "glb entry needs base64 + sha256" };
    }
    if (key && key !== g.sha256) return { ok: false, reason: "glb entry key is not its content hash" };
    let bytes;
    try { bytes = Buffer.from(g.base64, "base64"); } catch { return { ok: false, reason: "glb base64 undecodable" }; }
    if (!bytes.length || bytes.length > CONKAY_STORE_CAPS.glbBytesEach) {
      return { ok: false, reason: `glb bytes ${bytes.length} outside 1..${CONKAY_STORE_CAPS.glbBytesEach}` };
    }
    if (bytes.subarray(0, 4).toString("ascii") !== "glTF") return { ok: false, reason: "glb magic is not glTF" };
    const sha = crypto.createHash("sha256").update(bytes).digest("hex");
    if (sha !== g.sha256) return { ok: false, reason: "glb bytes do not hash to their content address" };
    if (g.bytes != null && g.bytes !== bytes.length) return { ok: false, reason: "glb byte count mismatch" };
    return { ok: true };
  },
};

const SECTIONS = [
  ["labs.assignments", (s) => s.labs.assignments, "assignment", CONKAY_STORE_CAPS.assignments],
  ["labs.branches", (s) => s.labs.branches, "branch", CONKAY_STORE_CAPS.branches],
  ["labs.submissions", (s) => s.labs.submissions, "submission", CONKAY_STORE_CAPS.submissions],
  ["labs.certificates", (s) => s.labs.certificates, "certificate", CONKAY_STORE_CAPS.certificates],
  ["bom.plans", (s) => s.bom.plans, "bomPlan", CONKAY_STORE_CAPS.bomPlans],
  ["twin.designs", (s) => s.twin.designs, "twinDesign", CONKAY_STORE_CAPS.twinDesigns],
  ["tools.records", (s) => s.tools.records, "toolRecord", CONKAY_STORE_CAPS.tools],
  ["inhabit.artifacts", (s) => s.inhabit.artifacts, "artifact", CONKAY_STORE_CAPS.artifacts],
  ["inhabit.glb", (s) => s.inhabit.glb, "glb", CONKAY_STORE_CAPS.glbEntries],
];

/**
 * Validate a normalized store in place: refused records are removed
 * and named. Order matters (assignments before branches/submissions).
 * Returns { accepted: {section: n}, refused: [{section, id, reason}] }.
 */
export function validateConkayStore(store) {
  const accepted = {}, refused = [];
  for (const [section, get, kind, cap] of SECTIONS) {
    const map = get(store);
    accepted[section] = 0;
    for (const [id, record] of [...map.entries()]) {
      if (accepted[section] >= cap) {
        map.delete(id);
        refused.push({ section, id: String(id), reason: `store cap ${cap} exceeded` });
        continue;
      }
      let v;
      try { v = validators[kind](record, store, String(id)); }
      catch (e) { v = { ok: false, reason: `validator threw: ${e.message}` }; }
      if (!v.ok) {
        map.delete(id);
        refused.push({ section, id: String(id), reason: v.reason });
      } else accepted[section] += 1;
    }
  }
  return { accepted, refused };
}

/**
 * The live store on STATE, created if absent, validated on first
 * touch after a hydrate (and whenever the shape is foreign). The
 * validation report rides on store._hydrateReport (not serialized:
 * serializeConkayState picks named sections only).
 */
const validatedStores = new WeakSet();
export function ensureConkayState(STATE) {
  if (!STATE || typeof STATE !== "object") throw new TypeError("ensureConkayState: STATE object required");
  const raw = STATE[CONKAY_STATE_KEY];
  // Identity, not a persisted flag: a snapshot carrying
  // _validated:true (crafted or stale) must still re-validate —
  // only a store object this process already validated skips.
  if (raw && raw.schema === CONKAY_STORE_SCHEMA && validatedStores.has(raw)) return raw;
  const store = normalize(raw);
  const report = validateConkayStore(store);
  store._hydrateReport = report;
  validatedStores.add(store);
  STATE[CONKAY_STATE_KEY] = store;
  return store;
}

/** JSON-safe snapshot of the store (Maps as {__type:"Map",entries}). */
export function serializeConkayState(store) {
  const s = normalize(store);
  const map = (m) => ({ __type: "Map", entries: [...m.entries()].map(([k, v]) => [k, clone(v)]) });
  return {
    schema: CONKAY_STORE_SCHEMA,
    labs: {
      assignments: map(s.labs.assignments), branches: map(s.labs.branches),
      submissions: map(s.labs.submissions), certificates: map(s.labs.certificates),
    },
    bom: { plans: map(s.bom.plans) },
    twin: { designs: map(s.twin.designs) },
    tools: { records: map(s.tools.records) },
    inhabit: { artifacts: map(s.inhabit.artifacts), glb: map(s.inhabit.glb) },
  };
}

/** Hydrate a serialized snapshot into STATE with validation. */
export function hydrateConkayState(STATE, persisted) {
  if (!STATE || typeof STATE !== "object") throw new TypeError("hydrateConkayState: STATE object required");
  STATE[CONKAY_STATE_KEY] = persisted ?? null;
  const store = ensureConkayState(STATE);
  return { store, report: store._hydrateReport };
}

// ── Typed put/get surface (write path validates too) ─────────────────
function put(store, section, map, cap, id, record, kind) {
  const key = cleanId(id);
  if (!key) return { ok: false, error: "invalid_id", message: `${section}: id required` };
  if (!map.has(key) && map.size >= cap) {
    return { ok: false, error: "store_full", message: `${section} cap ${cap} reached — refusing, not truncating` };
  }
  const v = validators[kind](record, store, key);
  if (!v.ok) return { ok: false, error: "record_refused", message: `${section}/${key}: ${v.reason}` };
  map.set(key, clone(record));
  return { ok: true, id: key, persistence: "state-snapshot", durable: true };
}

export const putAssignment = (store, a) =>
  put(store, "labs.assignments", store.labs.assignments, CONKAY_STORE_CAPS.assignments, a?.id, a, "assignment");
export const getAssignment = (store, id) => clone(store.labs.assignments.get(cleanId(id)) ?? null);
export const branchKey = (assignmentId, studentId) => `${assignmentId}:${studentId}`;
export const putBranch = (store, b) =>
  put(store, "labs.branches", store.labs.branches, CONKAY_STORE_CAPS.branches,
    b ? branchKey(b.assignmentId, b.studentId) : null, b, "branch");
export const getBranch = (store, assignmentId, studentId) =>
  clone(store.labs.branches.get(branchKey(assignmentId, studentId)) ?? null);
export const submissionKey = (s) => `${s.assignmentId}:${s.studentId}:${s.revision}`;
export const putSubmission = (store, s) =>
  put(store, "labs.submissions", store.labs.submissions, CONKAY_STORE_CAPS.submissions,
    s ? submissionKey(s) : null, s, "submission");
export const listSubmissions = (store, assignmentId) =>
  [...store.labs.submissions.values()].filter((s) => s.assignmentId === assignmentId).map(clone);
export const putCertificate = (store, c) =>
  put(store, "labs.certificates", store.labs.certificates, CONKAY_STORE_CAPS.certificates, c?.certificateDigest, c, "certificate");
export const getCertificate = (store, digest) => clone(store.labs.certificates.get(cleanId(digest)) ?? null);

export const putBomPlan = (store, p) =>
  put(store, "bom.plans", store.bom.plans, CONKAY_STORE_CAPS.bomPlans, p?.id, p, "bomPlan");
export const getBomPlan = (store, id) => clone(store.bom.plans.get(cleanId(id)) ?? null);
export const listBomPlans = (store, ownerId = null) =>
  [...store.bom.plans.values()].filter((p) => !ownerId || p.ownerId === ownerId).map(clone);

export function putTwinDesign(store, designId, points, meta = {}) {
  const record = { designId: cleanId(designId), points: clone(points || []), ...meta };
  return put(store, "twin.designs", store.twin.designs, CONKAY_STORE_CAPS.twinDesigns, designId, record, "twinDesign");
}
export const getTwinDesign = (store, designId) => clone(store.twin.designs.get(cleanId(designId)) ?? null);

export const putToolRecord = (store, r) =>
  put(store, "tools.records", store.tools.records, CONKAY_STORE_CAPS.tools, r?.id, r, "toolRecord");
export const listToolRecords = (store) => [...store.tools.records.values()].map(clone);

export const artifactKey = (a) => `${a.artifactId}@${a.revision}`;
export const putArtifact = (store, a) =>
  put(store, "inhabit.artifacts", store.inhabit.artifacts, CONKAY_STORE_CAPS.artifacts,
    a ? artifactKey(a) : null, a, "artifact");
export function getArtifact(store, artifactId, revision = null) {
  if (revision != null) return clone(store.inhabit.artifacts.get(`${artifactId}@${revision}`) ?? null);
  let best = null;
  for (const a of store.inhabit.artifacts.values()) {
    if (a.artifactId === artifactId && (!best || a.revision > best.revision)) best = a;
  }
  return clone(best);
}
export const listArtifacts = (store, ownerId = null) =>
  [...store.inhabit.artifacts.values()].filter((a) => !ownerId || a.ownerId === ownerId).map(clone);

/** Store GLB bytes content-addressed; returns the manifest glb ref. */
export function putGlb(store, bytes, { source = null } = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const record = {
    sha256, bytes: buf.length, base64: buf.toString("base64"),
    units: "mm", source: source || "designIrToGlb (lib/conkay/cad-glb.js), 1 GLB unit = 1 mm",
    storedAt: new Date().toISOString(),
  };
  const r = put(store, "inhabit.glb", store.inhabit.glb, CONKAY_STORE_CAPS.glbEntries, sha256, record, "glb");
  if (!r.ok) return r;
  return {
    ok: true, persistence: "state-snapshot", durable: true,
    glb: {
      ref: `conkay-glb:sha256:${sha256}`, sha256, bytes: buf.length, units: "mm",
      metersPerUnit: 0.001, url: `/api/conkay/inhabit/glb/${sha256}`, source: record.source,
    },
  };
}
export function getGlb(store, sha256) {
  const g = store.inhabit.glb.get(cleanId(sha256));
  if (!g) return null;
  const v = validators.glb(g, store, g.sha256);
  if (!v.ok) return { ok: false, error: "glb_tampered", message: v.reason };
  return { ok: true, sha256: g.sha256, bytes: Buffer.from(g.base64, "base64"), source: g.source };
}
