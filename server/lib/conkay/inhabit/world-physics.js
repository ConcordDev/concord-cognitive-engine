// server/lib/conkay/inhabit/world-physics.js
//
// Real physics in the Concordia web world (wild sweep F6).
//
// The one rule: game physics is never evidence. A stated load
// (people standing, a cart crossing, wind) becomes a real engineering
// load case on a derived copy of the owner's own design; ConKay's
// solvers decide holds/fails; the collapse animation only shows that
// result, starting at the part the check named. The game-load stress
// receipt (stress.js) keeps its own label and is never merged here.
//
// Ownership: the design is loaded server-side from the owner's build
// record. A client-supplied artifact or verdict is refused by the
// domain actions — the verdict is computed here or it does not exist.
//
// Setting: CONCORD_WORLD_REAL_PHYSICS=1 turns it on; default off, and
// the server refuses regardless of what the client shows.

import crypto from "node:crypto";
import { openDesign } from "../index.js";
import { parseAmount } from "../units/universal.js";
import { canonicalStringify, sha256Hex } from "../nextgen/store.js";
import { buildSpawnManifest, classifyVerdict } from "./manifest.js";
import { checkPlan } from "../build/planner.js";
import { joinFrames } from "../build/joints.js";
import { solveDesignSnapshot, verdictFromSession } from "./solve.js";
import { spawnArtifact } from "./spawn.js";
import { GAME_LOAD_LABEL } from "./stress.js";
import {
  ensureWorldPhysicsSchema, hasWorldPhysicsSchema,
} from "../../../migrations/560_conkay_world_physics.js";

export { ensureWorldPhysicsSchema, hasWorldPhysicsSchema, GAME_LOAD_LABEL };

export const worldPhysicsEnabled = (env = process.env) =>
  env?.CONCORD_WORLD_REAL_PHYSICS === "1";

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const G = 9.81;
export const SCENARIOS = Object.freeze({
  people: { label: "People standing on it", personKg: 80 },
  cart: { label: "A cart crossing", cartKg: 500 },
  wind: { label: "Wind", windMs: 20, airDensity: 1.225 },
});

/** Scenario/input validation, before any solve or store (audit 1 #3). */
export function validateScenarioInputs(scenario, inputs = {}) {
  if (!Object.hasOwn(SCENARIOS, scenario || "")) {
    return { ok: false, error: "bad_scenario", message: "scenario must be people, cart, or wind" };
  }
  if (scenario === "people") {
    const people = inputs?.people;
    if (!Number.isInteger(people) || people < 1 || people > 200) {
      return { ok: false, error: "bad_people", message: "people must be a whole number from 1 to 200" };
    }
  }
  return { ok: true };
}

function coordM(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const r = parseAmount(v, { expectDim: "length" });
  return r.ok && Number.isFinite(r.si) ? r.si : null;
}
const nodePos = (n) => {
  const x = coordM(n?.x ?? 0), y = coordM(n?.y ?? 0), z = coordM(n?.z ?? 0);
  return [x, y, z].every((v) => v != null) ? { x, y, z } : null;
};

/** Longest horizontal frame member across every frameModel in the IR. */
function frameTarget(ir) {
  let best = null;
  for (const node of ir.nodes || []) {
    const fm = node?.props?.frameModel;
    if (!fm || !Array.isArray(fm.members) || !Array.isArray(fm.nodes)) continue;
    const pos = new Map(fm.nodes.map((n) => [n.id, nodePos(n)]));
    for (const m of fm.members) {
      const a = pos.get(m.i), b = pos.get(m.j);
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const len = Math.hypot(dx, dy, dz);
      const horiz = Math.hypot(dx, dy);
      if (!(len > 0) || horiz < 0.8 * len) continue;
      if (!best || len > best.lengthM) {
        best = { assemblyId: node.id, member: m, a, b, lengthM: len, dx, dy };
      }
    }
  }
  return best;
}

function statedFor(scenario, inputs, envelopeM, lengthM) {
  if (scenario === "people") {
    const people = inputs?.people;
    if (!Number.isInteger(people) || people < 1 || people > 200) {
      return { ok: false, error: "bad_people", message: "people must be a whole number from 1 to 200" };
    }
    const totalWeightN = people * SCENARIOS.people.personKg * G;
    return { ok: true, stated: {
      scenario, people, personKg: SCENARIOS.people.personKg,
      personKgBasis: "labelled assumption: 80 kg per person",
      totalWeightN, ...(lengthM ? { udlNPerM: totalWeightN / lengthM, spanM: lengthM } : {}),
      existingLoads: "the design's own load cases stay; this load is additional",
    } };
  }
  if (scenario === "cart") {
    const totalWeightN = SCENARIOS.cart.cartKg * G;
    return { ok: true, stated: {
      scenario, cartKg: SCENARIOS.cart.cartKg,
      cartKgBasis: "labelled assumption: cart + load 500 kg, at midspan (worst position, stated)",
      totalWeightN, position: "midspan",
      existingLoads: "the design's own load cases stay; this load is additional",
    } };
  }
  if (scenario === "wind") {
    const pressurePa = Math.round(0.5 * SCENARIOS.wind.airDensity * SCENARIOS.wind.windMs ** 2 * 1e6) / 1e6;
    const exposedAreaM2 = envelopeM ? envelopeM.widthM * envelopeM.heightM : null;
    return { ok: true, stated: {
      scenario, windMs: SCENARIOS.wind.windMs, airDensityKgM3: SCENARIOS.wind.airDensity,
      windBasis: "labelled assumption: 20 m/s wind, air 1.225 kg/m3, q = 1/2 rho v^2",
      pressurePa, exposedAreaM2,
      exposedAreaBasis: "envelope width x height from the solved design",
      totalForceN: exposedAreaM2 != null ? Math.round(pressurePa * exposedAreaM2 * 1e6) / 1e6 : null,
      existingLoads: "the design's own load cases stay; this load is additional",
    } };
  }
  return { ok: false, error: "bad_scenario", message: "scenario must be people, cart, or wind" };
}

/**
 * Derived IR copy with the scenario load added. Original never mutated.
 * No identifiable load path -> couldnt, named; never force a target.
 */
export function deriveScenarioLoad(ir, scenario, inputs = {}, envelopeM = null) {
  if (!ir || !Array.isArray(ir.nodes)) return { ok: false, error: "couldnt", reason: "couldn't check: no design to put this load on" };
  const frame = frameTarget(ir);
  const head = statedFor(scenario, inputs, envelopeM, frame?.lengthM ?? null);
  if (!head.ok) return head;
  const stated = head.stated;
  const derived = clone(ir);
  const caseId = `world-physics-${scenario}`;

  if (frame) {
    const asm = derived.nodes.find((n) => n.id === frame.assemblyId);
    const fm = asm.props.frameModel;
    fm.loadCases = Array.isArray(fm.loadCases) ? fm.loadCases : [];
    if (scenario === "people") {
      fm.loadCases.push({ id: caseId, udl: [{ member: frame.member.id, w: [0, 0, -stated.udlNPerM] }] });
      stated.appliedAs = `uniform load ${stated.udlNPerM.toFixed(1)} N/m down on member ${frame.member.id} (part ${frame.member.part})`;
    } else if (scenario === "cart") {
      // Midspan point load: split the member at its midpoint in the
      // derived copy. Splitting to the supports would carry no bending
      // and would be a fake check, so it is never done that way.
      let midId = `${frame.member.id}-mid`;
      const ids = new Set(fm.nodes.map((n) => n.id));
      while (ids.has(midId)) midId += "-x";
      fm.nodes.push({ id: midId, x: (frame.a.x + frame.b.x) / 2, y: (frame.a.y + frame.b.y) / 2, z: (frame.a.z + frame.b.z) / 2 });
      fm.members = fm.members.flatMap((m) => m.id === frame.member.id
        ? [{ ...m, id: `${m.id}a`, j: midId }, { ...m, id: `${m.id}b`, i: midId }]
        : [m]);
      fm.loadCases.push({ id: caseId, nodal: [{ node: midId, F: [0, 0, -stated.totalWeightN] }] });
      stated.appliedAs = `point load ${stated.totalWeightN} N down at midspan of member ${frame.member.id} (part ${frame.member.part}), member split at the midpoint in the checked copy`;
    } else {
      if (!envelopeM) return { ok: false, error: "couldnt", reason: "couldn't check: no solved envelope, so no exposed area for the wind", stated };
      // Exposed face: wind blows perpendicular to the member, so the
      // face width is the envelope extent along the member axis,
      // times height. Stated total and applied UDL reconcile exactly:
      // perM x member length = total force.
      const horiz = Math.hypot(frame.dx, frame.dy) || 1;
      const perpX = -frame.dy / horiz, perpY = frame.dx / horiz;
      const projectedWidthM = Math.abs(frame.dx / horiz) * envelopeM.widthM
        + Math.abs(frame.dy / horiz) * envelopeM.depthM;
      stated.exposedAreaM2 = Math.round(projectedWidthM * envelopeM.heightM * 1e6) / 1e6;
      stated.exposedAreaBasis = "envelope extent along the member x height (wind perpendicular to the member), from the solved design";
      stated.totalForceN = Math.round(stated.pressurePa * stated.exposedAreaM2 * 1e6) / 1e6;
      const perM = stated.totalForceN / frame.lengthM;
      const w = [perpX * perM, perpY * perM, 0];
      fm.loadCases.push({ id: caseId, udl: [{ member: frame.member.id, w }] });
      stated.appliedAs = `horizontal uniform load ${perM.toFixed(1)} N/m on member ${frame.member.id} (part ${frame.member.part}), perpendicular to it`;
      stated.udlNPerM = perM;
    }
    return { ok: true, ir: derived, stated, target: { kind: "frame", assemblyId: frame.assemblyId, memberId: frame.member.id, partId: frame.member.part ?? null, lengthM: frame.lengthM } };
  }

  // Beam / plate / joint top-level load cases: only a target the design
  // already loads, and only a direction that maps honestly.
  const targets = [];
  for (const lc of ir.loadCases || []) for (const l of lc.loads || []) if (l.target) targets.push(l.target);
  const node = (ir.nodes || []).find((n) => targets.includes(n.id) && ["Beam", "Plate", "Joint"].includes(n.kind));
  if (node) {
    const forceN = scenario === "wind" ? stated.totalForceN : stated.totalWeightN;
    if (forceN == null) return { ok: false, error: "couldnt", reason: "couldn't check: no solved envelope, so no exposed area for the wind", stated };
    const load = node.kind === "Joint"
      ? (scenario === "wind" ? { target: node.id, shear: `${forceN} N` } : { target: node.id, compression: `${forceN} N` })
      : { target: node.id, pointLoad: `${forceN} N` };
    derived.loadCases = [...(derived.loadCases || []), { id: caseId, loads: [load] }];
    stated.appliedAs = `${Object.keys(load)[1]} ${forceN} N on ${node.kind.toLowerCase()} ${node.id}`;
    return { ok: true, ir: derived, stated, target: { kind: node.kind.toLowerCase(), partId: node.id } };
  }

  return { ok: false, error: "couldnt", stated,
    reason: "couldn't check: no deck/member to put this load on (no horizontal frame member, and no beam/plate/joint the design already loads)" };
}

function marginsOf(session, ir) {
  const frameMembers = new Map(); // memberId -> partId
  const adjacency = new Map(); // partId -> Set(partId)
  for (const node of ir.nodes || []) {
    const fm = node?.props?.frameModel;
    if (!fm?.members) continue;
    for (const m of fm.members) frameMembers.set(m.id, m.part ?? null);
    for (const m of fm.members) {
      for (const other of fm.members) {
        if (other === m || !m.part || !other.part || m.part === other.part) continue;
        if ([m.i, m.j].some((end) => end === other.i || end === other.j)) {
          if (!adjacency.has(m.part)) adjacency.set(m.part, new Set());
          adjacency.get(m.part).add(other.part);
        }
      }
    }
  }
  const partName = new Map((ir.nodes || []).map((n) => [n.id, n.name || n.id]));
  const margins = [];
  for (const e of session.results()) {
    if (e.solver?.id === "cad.solid-check") continue;
    for (const m of e.margins || []) {
      const demand = Number(m.demand), capacity = Number(m.capacity);
      const utilization = capacity > 0 ? demand / capacity : Infinity;
      // Frame checks name the member: "<case>: <member> von Mises ...".
      const memberId = [...frameMembers.keys()].find((id) =>
        new RegExp(`(^|:\\s)${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|:)`).test(String(m.check || "")));
      const partId = (memberId && frameMembers.get(memberId)) || e.target || null;
      margins.push({
        solver: e.solver?.id ?? null, target: e.target ?? null,
        memberId: memberId || null, partId, partName: partId ? (partName.get(partId) || partId) : null,
        check: m.check, demand, capacity, unit: m.unit || null, utilization,
        pass: demand <= capacity,
      });
    }
    if (e.status === "FAIL" && !(e.margins || []).some((m) => Number(m.demand) > Number(m.capacity))) {
      margins.push({
        solver: e.solver?.id ?? null, target: e.target ?? null, memberId: null,
        partId: e.target || null, partName: e.target ? (partName.get(e.target) || e.target) : null,
        check: (e.warnings || []).join("; ") || "failed",
        demand: null, capacity: null, unit: null, utilization: Infinity, pass: false,
      });
    }
  }
  return { margins, adjacency, partName };
}

/**
 * The verdict on whether it stands. A part with no price on file leaves the
 * cost estimate not computed, and that says nothing about the load, so it
 * never turns a finished strength check into "couldn't check".
 */
function loadVerdict(session) {
  const v = verdictFromSession(session);
  const unpriced = v.notComputed.filter((n) => /^cost\./.test(n.solver || ""));
  if (v.status !== "NOT_COMPUTED" || !unpriced.length || unpriced.length !== v.notComputed.length || !v.summary.runs) return v;
  return { ...v, status: v.summary.warn > 0 ? "WARN" : "PASS", notComputed: [], notPriced: unpriced };
}

const gameLoadBadge = () => ({
  label: GAME_LOAD_LABEL,
  note: "Separate game-load model. It is not run by this check and never changes, merges with, or hides the engineering result above.",
  status: null,
});

/**
 * Run one stated load against one design IR. Pure compute + manifest;
 * persistence is checkWorldPhysics. solveSnapshot is injectable so a
 * reload pin can prove the solver is not re-run.
 */
export async function runWorldPhysicsCheck({ ir: planned, designId, name = null, scenario, inputs = {}, solveSnapshot = solveDesignSnapshot } = {}) {
  const valid = validateScenarioInputs(scenario, inputs);
  if (!valid.ok) {
    return { status: "invalid", scenario, error: valid.error, reason: valid.message,
      animation: null, gameLoad: gameLoadBadge(), envelopeM: null, manifest: null, manifestHash: null };
  }
  // A saved build keeps the person's units; the solvers read SI, with frame
  // parts sitting on their joints. The same step every ConKay check takes.
  const ready = checkPlan(planned);
  if (!ready.ok) {
    return { status: "couldnt", scenario, reason: `couldn't check: the design did not compile (${(ready.errors || []).join("; ")})`,
      animation: null, gameLoad: gameLoadBadge(), envelopeM: null, manifest: null, manifestHash: null };
  }
  const ir = ready.ir;
  const snap = await solveSnapshot(ir, { designId, revision: 0, withGlb: false });
  if (!snap.ok) {
    return { status: "couldnt", scenario, reason: `couldn't check: ${snap.message || snap.error}`,
      animation: null, gameLoad: gameLoadBadge(), envelopeM: null, manifest: null, manifestHash: null };
  }
  // The load goes on the whole member; joints that lie on it split it, and the load with it, afterwards.
  const derivedLoad = deriveScenarioLoad(ready.unjoined, scenario, inputs, snap.envelopeM);
  if (derivedLoad.ok) derivedLoad.ir = joinFrames(derivedLoad.ir).ir;
  if (!derivedLoad.ok) {
    return { status: "couldnt", scenario, stated: derivedLoad.stated || null,
      reason: derivedLoad.reason || derivedLoad.message || "couldn't check",
      animation: null, gameLoad: gameLoadBadge(),
      envelopeM: snap.envelopeM, massKg: snap.massKg, manifest: null, manifestHash: null };
  }
  const opened = openDesign(derivedLoad.ir);
  if (!opened.ok) {
    return { status: "couldnt", scenario, stated: derivedLoad.stated,
      reason: `couldn't check: the loaded copy did not compile (${(opened.errors || []).join("; ")})`,
      animation: null, gameLoad: gameLoadBadge(), envelopeM: snap.envelopeM, massKg: snap.massKg,
      manifest: null, manifestHash: null };
  }
  const verdict = loadVerdict(opened.session);
  const { margins, adjacency, partName } = marginsOf(opened.session, derivedLoad.ir);
  const finite = margins.filter((m) => Number.isFinite(m.utilization));
  const closest = finite.length ? finite.reduce((a, b) => (b.utilization > a.utilization ? b : a)) : null;
  const failingMargins = margins.filter((m) => !m.pass);
  const failing = failingMargins.length
    ? failingMargins.reduce((a, b) => (b.utilization > a.utilization ? b : a)) : null;

  let status;
  if (verdict.status === "FAIL") status = "fails";
  else if (verdict.status === "PASS" || verdict.status === "WARN") status = "holds";
  else status = "couldnt";

  const parts = (ir.nodes || []).filter((n) => n.kind === "Part")
    .map((n) => ({ id: n.id, name: n.name || n.id }));
  for (const extraId of [derivedLoad.target?.partId, failing?.partId, closest?.partId]) {
    if (extraId && !parts.some((pt) => pt.id === extraId)) {
      parts.push({ id: extraId, name: partName.get(extraId) || extraId });
    }
  }
  const result = {
    status, scenario, stated: derivedLoad.stated, target: derivedLoad.target,
    verdict, envelopeM: snap.envelopeM, massKg: snap.massKg, parts,
    closeness: closest ? {
      utilization: closest.utilization, pct: Math.round(closest.utilization * 1000) / 10,
      pctLabel: closest.utilization * 100 < 0.1 ? "<0.1"
        : String(Math.round(closest.utilization * 1000) / 10),
      check: closest.check, partId: closest.partId, partName: closest.partName,
      demand: closest.demand, capacity: closest.capacity, unit: closest.unit,
    } : null,
    failing: null, animation: null, gameLoad: gameLoadBadge(),
    representation: { glb: false,
      note: "Placed building is the true-size envelope — no mesh (GLB) is carried for this check." },
    manifest: null, manifestHash: null,
  };
  if (status === "couldnt") {
    result.reason = `couldn't check: the engineering verdict is ${verdict.status}`
      + (verdict.reason ? ` (${verdict.reason})` : "")
      + (verdict.notComputed?.length ? `; not computed: ${verdict.notComputed.map((n) => n.solver).join(", ")}` : "");
    return result;
  }
  if (status === "holds" && !closest) {
    // A PASS with no margin-bearing structural check (mass/cost only)
    // is not evidence this load is carried. Never bare holds.
    result.status = "couldnt";
    result.reason = "couldn't check: no margin-bearing structural check ran for this load path, "
      + "so how close it came is unknown and holds is not claimed";
    result.manifest = null; result.manifestHash = null;
    return result;
  }
  if (status === "holds") {
    result.headline = `It held under ${SCENARIOS[scenario].label.toLowerCase()} — passed the checks we ran`
      + `; the closest check used ${result.closeness.pctLabel}% of its capacity (${result.closeness.partName}).`;
    if (verdict.status === "WARN") result.warnings = opened.session.results().flatMap((e) => e.warnings || []);
  } else {
    const adjacentPartIds = failing?.partId ? [...(adjacency.get(failing.partId) || [])] : [];
    result.failing = failing ? {
      partId: failing.partId, partName: failing.partName, memberId: failing.memberId,
      check: failing.check, demand: failing.demand, capacity: failing.capacity,
      unit: failing.unit, utilization: failing.utilization, adjacentPartIds,
    } : null;
    const scenarioCase = `world-physics-${scenario}`;
    const failingCase = failing?.check?.match(/^([\w-]+):/)?.[1] || null;
    const preExistingPossible = !!failing && failingCase !== scenarioCase;
    result.attribution = { scenarioCase, failingCase, preExistingPossible,
      note: "the scenario load is additional to the design's own load cases" };
    result.headline = failing
      ? (preExistingPossible
        ? `It can't hold with ${SCENARIOS[scenario].label.toLowerCase()} added: ${failing.partName} failed first — ${failing.check}`
          + (failing.demand != null ? ` (demand ${Math.round(failing.demand).toLocaleString("en-US")} vs capacity ${Math.round(failing.capacity).toLocaleString("en-US")} ${failing.unit || ""})` : "")
          + `. That load case was already in the design and the scenario load is additional, so this failure may pre-date the ${scenario} load.`
        : `It can't hold under ${SCENARIOS[scenario].label.toLowerCase()}: ${failing.partName} failed first — ${failing.check}`
          + (failing.demand != null ? ` (demand ${Math.round(failing.demand).toLocaleString("en-US")} vs capacity ${Math.round(failing.capacity).toLocaleString("en-US")} ${failing.unit || ""})` : ""))
      : "It can't hold under this load — failed the checks we ran.";
    result.animation = failing?.partId ? {
      kind: "collapse-illustration",
      startPartId: failing.partId,
      startPartName: partName.get(failing.partId) || failing.partId,
      adjacentPartIds,
      timeline: [
        { at: 0, phase: "failed-first", partId: failing.partId },
        ...adjacentPartIds.map((id) => ({ at: 0.45, phase: "adjacent", partId: id })),
        { at: 1, phase: "fall", partId: null },
      ],
      deterministic: true,
      note: "Animation shows the engineering result; it is not a physics simulation.",
    } : null;
  }
  // Manifest binds placement to this checked load: envelope/mass from
  // the solved design, verdict from the loaded copy, hash over both.
  const made = buildSpawnManifest({
    designId, revision: 0, name: name || designId,
    envelopeM: snap.envelopeM, envelopeSource: snap.envelopeSource,
    massKg: snap.massKg, massSource: snap.massSource,
    verdict: { ...verdict, scenario, stated: derivedLoad.stated },
    material: snap.material,
  });
  if (made.ok) { result.manifest = made.manifest; result.manifestHash = made.manifest.manifestHash; }
  else result.manifestRefusal = { error: made.error, message: made.message };
  return result;
}

const designHashOf = (ir) => sha256Hex(canonicalStringify(ir));
const normalizeInputs = (scenario, inputs = {}) =>
  scenario === "people" ? { people: inputs?.people } : {};

function loadOwnedBuild(db, ownerId, buildId) {
  if (!db || !ownerId || ownerId === "anon" || !buildId) return null;
  let row;
  try { row = db.prepare("SELECT * FROM conkay_builds WHERE id = ? AND user_id = ?").get(String(buildId), String(ownerId)); }
  catch { return null; }
  if (!row) return null;
  let plan = null;
  try { plan = row.plan_json ? JSON.parse(row.plan_json) : null; } catch { plan = null; }
  if (!plan?.ir) return { row, ir: null, name: null };
  return { row, ir: plan.ir, name: plan.ir.design?.name || null };
}

function rowToResult(row, { superseded = false } = {}) {
  let result = {};
  try { result = JSON.parse(row.result_json || "{}"); } catch { result = {}; }
  return {
    ...result, id: row.id, designId: row.design_id, worldId: row.world_id,
    revision: row.revision, designHash: row.design_hash,
    manifestHash: row.manifest_hash, buildingId: row.building_id || null,
    checkedAt: row.checked_at, superseded,
  };
}

/** Worlds a design can be put in. Null when this database keeps no list. */
export function placeableWorlds(db) {
  try {
    return db.prepare("SELECT id, name FROM worlds WHERE status = 'active' ORDER BY id != 'concordia-hub', name LIMIT 200").all();
  } catch { return null; }
}
/** A building saved under a world that isn't there is never seen again. */
function unknownWorld(db, worldId) {
  const worlds = placeableWorlds(db);
  return worlds && !worlds.some((w) => w.id === worldId)
    ? { ok: false, error: "world_not_found", message: "That world isn't here. Pick one from the list." } : null;
}

export async function checkWorldPhysics(db, {
  ownerId, buildId, worldId, scenario, inputs = {}, idempotencyKey,
  enabled = worldPhysicsEnabled(), solveSnapshot,
} = {}) {
  if (!enabled) {return { ok: false, error: "world_physics_off",
    message: "Real physics in the world is switched off (CONCORD_WORLD_REAL_PHYSICS). Nothing was checked." };}
  if (!db) return { ok: false, error: "no_database", message: "no database" };
  if (!worldId || typeof worldId !== "string") return { ok: false, error: "world_id_required", message: "worldId is required" };
  const missing = unknownWorld(db, worldId);
  if (missing) return missing;
  if (!idempotencyKey || typeof idempotencyKey !== "string" || idempotencyKey.length > 200) {
    return { ok: false, error: "idempotency_key_required", message: "send an idempotency key for this press" };
  }
  const valid = validateScenarioInputs(scenario, inputs);
  if (!valid.ok) return { ok: false, error: valid.error, message: valid.message };
  const build = loadOwnedBuild(db, ownerId, buildId);
  if (!build) return { ok: false, error: "not_found", message: "not_found" };
  if (!build.ir) return { ok: false, error: "no_design", message: "This build has no design yet; ask Kay to plan it first." };
  ensureWorldPhysicsSchema(db);
  const normInputs = normalizeInputs(scenario, inputs);
  const designHash = designHashOf(build.ir);
  const fingerprint = sha256Hex(canonicalStringify({
    ownerId, buildId, worldId, scenario, inputs: normInputs, designHash,
  }));
  const existing = db.prepare(
    "SELECT * FROM conkay_world_physics_results WHERE owner_id = ? AND idempotency_key = ?",
  ).get(String(ownerId), idempotencyKey);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return { ok: false, error: "idempotency_key_reused",
        message: "that press key was already used for a different check; press again for a new one" };
    }
    return { ok: true, alreadyChecked: true, result: rowToResult(existing) };
  }
  const checked = await runWorldPhysicsCheck({
    ir: build.ir, designId: buildId, name: build.name, scenario, inputs: normInputs, solveSnapshot,
  });
  const { manifest, ...stored } = checked;
  const id = `wp_${crypto.randomUUID()}`;
  const checkedAt = Date.now();
  try {
    db.prepare(`INSERT INTO conkay_world_physics_results
      (id, owner_id, design_id, world_id, revision, design_hash, manifest_hash,
       scenario, inputs_json, fingerprint, status, closeness_utilization,
       failing_part, failing_check, demand, capacity, result_json,
       manifest_json, building_id, idempotency_key, checked_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, String(ownerId), String(buildId), worldId, 0, designHash,
      checked.manifestHash || null, scenario, JSON.stringify(normInputs), fingerprint,
      checked.status, checked.closeness?.utilization ?? null,
      checked.failing?.partId ?? null, checked.failing?.check ?? null,
      checked.failing?.demand ?? null, checked.failing?.capacity ?? null,
      JSON.stringify(stored), manifest ? JSON.stringify(manifest) : null,
      null, idempotencyKey, checkedAt);
  } catch (e) {
    // Concurrent same-key press won the insert: return its row.
    const winner = db.prepare(
      "SELECT * FROM conkay_world_physics_results WHERE owner_id = ? AND idempotency_key = ?",
    ).get(String(ownerId), idempotencyKey);
    if (winner && winner.fingerprint === fingerprint) {
      return { ok: true, alreadyChecked: true, result: rowToResult(winner) };
    }
    if (winner) return { ok: false, error: "idempotency_key_reused", message: "that press key was already used for a different check" };
    throw e;
  }
  const row = db.prepare("SELECT * FROM conkay_world_physics_results WHERE id = ?").get(id);
  return { ok: true, alreadyChecked: false, result: rowToResult(row) };
}

export function readWorldPhysics(db, { ownerId, buildId, worldId } = {}) {
  const build = loadOwnedBuild(db, ownerId, buildId);
  if (!build) return { ok: false, error: "not_found", message: "not_found" };
  ensureWorldPhysicsSchema(db);
  const currentHash = build.ir ? designHashOf(build.ir) : null;
  const where = "owner_id = ? AND design_id = ? AND world_id = ?";
  const args = [String(ownerId), String(buildId), String(worldId || "")];
  const historyTotal = db.prepare(
    `SELECT COUNT(*) AS c FROM conkay_world_physics_results WHERE ${where}`,
  ).get(...args).c;
  const rows = db.prepare(
    `SELECT * FROM conkay_world_physics_results WHERE ${where}
     ORDER BY checked_at DESC, rowid DESC LIMIT 10`,
  ).all(...args);
  const history = rows.map((r) => rowToResult(r, { superseded: r.design_hash !== currentHash }));
  const base = { ok: true, history, historyTotal, historyLimit: 10,
    historyTruncated: historyTotal > rows.length };
  if (!historyTotal) return { ...base, state: "not_checked", result: null };
  // Current = latest row matching the current design hash, even when
  // newer rows checked an edited-away version (edit-back, audit 1 #4).
  const currentRow = currentHash ? db.prepare(
    `SELECT * FROM conkay_world_physics_results WHERE ${where} AND design_hash = ?
     ORDER BY checked_at DESC, rowid DESC LIMIT 1`,
  ).get(...args, currentHash) : null;
  if (!currentRow) {
    return { ...base, state: "superseded", result: null,
      message: "The design changed since this check. The old result is history only — check the new version." };
  }
  return { ...base, state: "current", result: rowToResult(currentRow, { superseded: false }) };
}

export async function placeWorldPhysics(db, {
  ownerId, buildId, worldId, position, enabled = worldPhysicsEnabled(), emit = null,
} = {}) {
  if (!enabled) {return { ok: false, error: "world_physics_off",
    message: "Real physics in the world is switched off (CONCORD_WORLD_REAL_PHYSICS). Nothing was placed." };}
  const build = loadOwnedBuild(db, ownerId, buildId);
  if (!build) return { ok: false, error: "not_found", message: "not_found" };
  if (!position || ![position.x, position.y, position.z].every(Number.isFinite)) {
    return { ok: false, error: "position_required", message: "position {x,y,z} in world metres is required — never invented" };
  }
  if (![position.x, position.y, position.z].every((v) => Math.abs(v) <= 100000)) {
    return { ok: false, error: "position_out_of_bounds",
      message: "position coordinates must be within 100000 m of the world origin" };
  }
  const missing = unknownWorld(db, worldId);
  if (missing) return missing;
  const read = readWorldPhysics(db, { ownerId, buildId, worldId });
  if (!read.ok) return read;
  if (read.state !== "current" || !["holds", "fails"].includes(read.result.status)) {
    return { ok: false, error: "not_checked",
      message: "Not checked for this version yet. Press Check with a load first — an unchecked design is not placed wearing a result." };
  }
  const row = db.prepare("SELECT * FROM conkay_world_physics_results WHERE id = ?").get(read.result.id);
  let manifest = null;
  try { manifest = row.manifest_json ? JSON.parse(row.manifest_json) : null; } catch { manifest = null; }
  if (!manifest) return { ok: false, error: "not_checked", message: "No spawn manifest for this check. Press Check again." };
  const artifact = {
    artifactId: buildId, designId: buildId, revision: row.revision,
    name: manifest.name, ir: build.ir, manifest, ownerId,
    verdict: manifest.engineeringVerdict,
  };
  const spawned = spawnArtifact(db, { artifact, ownerId, worldId, position, emit });
  if (!spawned.ok) return spawned;
  db.prepare("UPDATE conkay_world_physics_results SET building_id = ? WHERE id = ?")
    .run(spawned.buildingId, row.id);
  return { ...spawned, state: read.result.status === "fails" ? "damaged" : "standing",
    position: spawned.position || position, moved: !!spawned.moved,
    result: { ...read.result, buildingId: spawned.buildingId } };
}
