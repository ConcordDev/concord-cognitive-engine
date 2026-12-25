// server/lib/emergents/quality/creation-gate.js
// Per-creation quality gate for background (emergent) output. Fast sync checks
// plus optional lightweight critique sampling.

import { runDeterministicGates } from "./deterministic-gates.js";
import { recordQualityOutcome, approvalSampleRate } from "./track.js";
import { fingerprint, compareWithEarlier, rememberCreation, _forgetLocalForTest, shingleSet, jaccardSimilarity } from "./creation-memory.js";
import { registerQualityStatsProvider } from "../../background-governor.js";
import { infer } from "../../inference/index.js";

// ── Module counters ───────────────────────────────────────────────────────────

const counters = {
  assessed: 0,
  accepted: 0,
  rejected: 0,
  reasons: {},
  byKind: {},
  critiques: { sampled: 0, ok: 0, failed: 0, avgScore: 0 },
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function isCommunicationKind(kind) {
  return kind === "communication" || kind === "idle-communicate";
}

function kindToTaskType(kind) {
  switch (kind) {
    case "communication":
    case "idle-communicate":
      return "communication";
    case "observe":
    case "observation":
      return "observation";
    case "dream":
      return "dream";
    case "synthesis":
      return "synthesis";
    case "governance":
      return "governance";
    default:
      return "default";
  }
}

// ── IDLE-03 (GB-1540): real near-duplicate detection ─────────────────────────
// Word 3-shingle sets (Jaccard) against what any citizen had accepted lately,
// so paraphrases and cross-citizen copies are caught. The fingerprints live in
// the database (creation-memory.js). Deterministic — no model call: the gate
// must not spend what IDLE-01 budgets.
export const NEAR_DUP_THRESHOLD = 0.8;
export { shingleSet, jaccardSimilarity };

/** Do any of these DTUs exist? False when they can't be looked up. */
function citesRealDtu(db, ids) {
  try {
    const q = db.prepare("SELECT 1 FROM dtus WHERE id = ?");
    return ids.some((id) => q.get(id));
  } catch { return false; }
}

// ── Main assessment ─────────────────────────────────────────────────────────

/**
 * Assess a single background creation.
 * IDLE-03 (GB-1540): substrate-derived kinds pass requireDtuLink with
 * their source DTU ids in artifactIds — the link is recorded in
 * artifact_id, and without it the creation is rejected before
 * persistence. `promotable` is a positive proof (accepted AND carrying
 * a DTU link): approval alone doesn't promote.
 *
 * score: what a pass earned. 0.5 for passing, 0.25 for citing a DTU that
 * exists, up to 0.25 for being unlike earlier work. Each failure takes 0.25
 * off, and a rejection never scores above 0.4.
 * @returns {{ status: "accepted"|"rejected", reasons: string[], score: number, gates: object[], historyId: string|null, promotable: boolean }}
 */
export function assessCreation({ kind, text, emergentId, taskId = null, db = null, title = null, artifactIds = null, requireDtuLink = false, random = Math.random }) {
  const body = String(text || "").trim();
  const len = body.length;
  const taskType = kindToTaskType(kind);
  const linkIds = Array.isArray(artifactIds) ? artifactIds.filter(Boolean) : [];

  // Run deterministic gates; the communication kind gets its own length window.
  const gateResult = runDeterministicGates({
    body,
    task_type: taskType,
    title,
    emergent_id: emergentId,
    lineage: linkIds,
  }, db);

  const reasons = [];
  const gates = [];
  for (const g of gateResult.details) {
    let passed = g.passed;
    if (g.name === "length" && !passed && isCommunicationKind(kind) && len >= 20 && len <= 600) {
      passed = true;
    }
    gates.push({ gate: g.name, passed });
    if (!passed) reasons.push(g.name);
  }

  // Own fast checks.
  if (!body) {
    reasons.push("empty");
  } else if (len < 20) {
    reasons.push("too_short");
  }

  const words = body.split(/\s+/).filter(Boolean);
  if (words.length >= 12) {
    const unique = new Set(words.map((w) => w.toLowerCase()));
    if (unique.size / words.length < 0.3 && !reasons.includes("repetitive")) reasons.push("repetitive");
  }

  // The same text, a paraphrase, or one more use of a stock opening.
  const print = fingerprint(body);
  const earlier = body ? compareWithEarlier(db, print) : { similarity: 0 };
  if (earlier.similarity >= NEAR_DUP_THRESHOLD) reasons.push("near_duplicate");
  if (earlier.template) reasons.push("template_phrase");

  // IDLE-03: a substrate-derived creation must carry its DTU link.
  if (requireDtuLink && linkIds.length === 0) reasons.push("missing_dtu_link");

  const status = reasons.length > 0 ? "rejected" : "accepted";
  const grounded = linkIds.length > 0 && citesRealDtu(db, linkIds);
  const earned = 0.5 + (grounded ? 0.25 : 0) + 0.25 * (1 - earlier.similarity);
  const score = Math.round(100 * (status === "accepted" ? earned : Math.max(0, Math.min(0.4, earned - reasons.length * 0.25)))) / 100;
  if (status === "accepted") rememberCreation(db, print);
  // IDLE-03: promotion is a positive proof — accepted AND DTU-linked.
  // Kinds with no substrate link by design (dreams, messages) persist on
  // acceptance but are never promotable.
  const promotable = status === "accepted" && linkIds.length > 0;

  // Update counters.
  counters.assessed++;
  if (status === "accepted") counters.accepted++;
  else counters.rejected++;
  for (const r of reasons) counters.reasons[r] = (counters.reasons[r] || 0) + 1;
  counters.byKind[kind] = counters.byKind[kind] || { accepted: 0, rejected: 0 };
  counters.byKind[kind][status]++;

  // Every rejection is recorded, and a sample of the approvals.
  const stages = {
    kind,
    reasons,
    gates,
    len,
    artifactIds: linkIds,
    promotable,
    similarity: Math.round(earlier.similarity * 100) / 100,
  };
  const historyId = recordQualityOutcome({
    emergentId,
    taskId,
    artifactId: linkIds[0] || null,
    decision: status === "accepted" ? "approve" : "reject",
    stages,
    qualityScore: score,
  }, db, { sample: status === "accepted" ? approvalSampleRate() : 1, random });

  return { status, reasons, score, gates, historyId, promotable };
}

// ── Optional lightweight critique ───────────────────────────────────────────

/**
 * Sample accepted creations for a lightweight LLM critique. Only an approval
 * whose history row was kept has somewhere to store one.
 * Never throws.
 */
export async function maybeCritique({
  kind,
  text,
  emergentId,
  historyId,
  db,
  sampleRate = Number(process.env.CONCORD_BG_CRITIQUE_SAMPLE ?? 0.1),
  random = Math.random,
}) {
  if (!historyId || !db) return null;
  if (random() >= sampleRate) return null;

  counters.critiques.sampled++;
  let parsed = null;
  let errorReason = null;

  try {
    const result = await infer({
      role: "subconscious",
      callerId: `emergent:${emergentId}:critique`,
      intent: `Rate the usefulness and clarity of this background creation. ` +
        `Respond ONLY with a JSON object {"score":0-10,"issue":"<short issue or empty>"}.\n\n` +
        `Text: ${String(text || "").slice(0, 800)}`,
      maxSteps: 1,
    }, db);

    if (result?.error) {
      errorReason = String(result.error);
    } else {
      const match = String(result?.finalText || "").match(/\{[\s\S]*?\}/);
      if (!match) throw new Error("no_json");
      parsed = JSON.parse(match[0]);
      if (typeof parsed.score !== "number" || typeof parsed.issue !== "string") {
        throw new Error("bad_shape");
      }
    }
  } catch (err) {
    errorReason = errorReason || String(err?.message || err || "parse_failed");
  }

  try {
    if (parsed) {
      db.prepare(`
        UPDATE emergent_quality_history
        SET stages_json = json_set(COALESCE(stages_json,'{}'), '$.critique', json(?))
        WHERE id = ?
      `).run(JSON.stringify({ score: parsed.score, issue: parsed.issue }), historyId);
      counters.critiques.ok++;
      counters.critiques.avgScore =
        (counters.critiques.avgScore * (counters.critiques.ok - 1) + parsed.score) /
        counters.critiques.ok;
      return parsed;
    }

    db.prepare(`
      UPDATE emergent_quality_history
      SET stages_json = json_set(COALESCE(stages_json,'{}'), '$.critique', json(?))
      WHERE id = ?
    `).run(JSON.stringify({ error: errorReason }), historyId);
    counters.critiques.failed++;
    return { error: errorReason };
  } catch {
    counters.critiques.failed++;
    return { error: errorReason };
  }
}

// ── Stats export ────────────────────────────────────────────────────────────

export function getCreationGateStats() {
  return {
    assessed: counters.assessed,
    accepted: counters.accepted,
    rejected: counters.rejected,
    reasons: { ...counters.reasons },
    byKind: JSON.parse(JSON.stringify(counters.byKind)),
    critiques: { ...counters.critiques },
  };
}

/** Test-only reset of module-level counters and dedupe cache. */
export function _resetForTest() {
  counters.assessed = 0;
  counters.accepted = 0;
  counters.rejected = 0;
  counters.reasons = {};
  counters.byKind = {};
  counters.critiques = { sampled: 0, ok: 0, failed: 0, avgScore: 0 };
  _forgetLocalForTest();
}

// Wire stats into the governor status payload without a static import cycle.
registerQualityStatsProvider(getCreationGateStats);
