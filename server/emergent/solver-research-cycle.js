// server/emergent/solver-research-cycle.js
//
// Concord tests an idea of its own. Once a day at most:
//   1. the brain proposes one hypothesis a solver can prove wrong;
//   2. an engine that is reachable and passes its own reference case is used;
//   3. the solver runs it;
//   4. plain arithmetic decides supported or refuted, never a model;
//   5. the raw output goes to the evidence store, the verdict to the claims;
//   6. one DTU says what was asked, what came back and which evidence shows it.
// Refuted is a result and is published like any other. If the solver gives no
// answer, the try is recorded and nothing is published.
//
// When it may run: lib/autonomy/daily-job.js. Off unless CONCORD_AI_INTENSITY
// is low or normal, or somebody asks for a run.

import { createHash, randomUUID } from "node:crypto";
import { infer } from "../lib/inference/index.js";
import { runDailyJob } from "../lib/autonomy/daily-job.js";
import { runEngine, canonicalRequest } from "../lib/conkay/engines/run-engine.js";
import { reachableEngines, engineIsWell } from "../lib/conkay/select.js";
import { EvidenceStore } from "../lib/conkay/knowledge/connectors/fetcher.js";
import { persistResearchClaim } from "../lib/conkay/nextgen/research-wiring.js";
import { EXPERIMENTS, readHypothesis, sentence, readOutput, judge } from "../lib/conkay/research/experiments.js";

export const RESEARCHER = "concord-solver-research";
const RUN_MS = 10 * 60_000;

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const short = (n) => String(Number(n.toPrecision(6)));

const lastTryAt = (db) => Date.parse(db.prepare("SELECT MAX(created_at) AS at FROM conkay_research_claims WHERE user_id = ?").get(RESEARCHER)?.at || "") || 0;
const earlier = (db) => db.prepare("SELECT subject, status, json_extract(detail_json, '$.key') AS key FROM conkay_research_claims WHERE user_id = ? ORDER BY created_at DESC LIMIT 200").all(RESEARCHER);

function prompt(names, past) {
  const list = names.map((name) => {
    const e = EXPERIMENTS[name];
    const inputs = Object.entries(e.inputs).map(([k, s]) => `${k} ${s.min} to ${s.max}${s.unit ? ` ${s.unit}` : ""} (${s.label})`).join("; ");
    const outputs = Object.entries(e.outputs).map(([k, o]) => `${k} (${o.label}${o.unit ? `, ${o.unit}` : ""})`).join("; ");
    return `- ${name}: ${e.setup}. Inputs: ${inputs}. Outputs: ${outputs}.`;
  }).join("\n");
  return `Propose one hypothesis that a physics solver can prove wrong. A good one follows from a reason, could turn out false, and would teach something either way. Prefer comparing two conditions, and avoid a prediction so loose it cannot fail.

Experiments the solvers can run:
${list}
${past.length ? `\nAlready tested, so choose something different:\n${past.map((p) => `- ${p.subject} (${p.status})`).join("\n")}\n` : ""}
Answer with JSON only:
{"experiment":"<name>","inputs":{<every input>},"comparedTo":{<every input>} or null,"prediction":{"output":"<name>","is":"above|below|between","value":<number>,"high":<number, only for between>}}
With comparedTo, the prediction is the result at inputs divided by the result at comparedTo. Without it, the prediction is the result itself, in its own unit.`;
}

function parseJson(text) {
  const s = String(text || ""), a = s.indexOf("{"), b = s.lastIndexOf("}");
  try { return a < 0 || b < a ? null : JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

/** The DTU. Every number in it is an input of the run, the prediction, or the solver's output. */
function composeDtu({ h, claim, result, baseline, found, evidenceSha, claimId, model, at }) {
  const exp = EXPERIMENTS[h.experiment], o = exp.outputs[h.prediction.output], p = result.provenance;
  const unit = o.unit ? ` ${o.unit}` : "";
  const value = short(readOutput(h, result.outputs));
  const got = baseline ? `${p.engine} gave ${value}${unit} against ${short(readOutput(h, baseline.outputs))}${unit}, a ratio of ${short(found.measured)}` : `${p.engine} gave ${value}${unit}`;
  const engine = `${p.engine} ${p.version}`;
  return {
    id: `dtu_theory_${randomUUID()}`,
    title: `${found.verdict === "supported" ? "Supported" : "Refuted"}: ${claim}`.slice(0, 280),
    tier: "regular", source: "autonomous", ownerUserId: null, scope: "global", visibility: "public",
    domain: "research", tags: ["research", "hypothesis", "solver-checked", exp.tag],
    human: { summary: `Hypothesis: ${claim} Result: ${found.verdict}. ${got}.` },
    core: {
      definitions: [`Set-up: ${exp.setup}.`],
      claims: [`${got}, so the hypothesis is ${found.verdict}.`],
      invariants: ["This is what the model computes, not a measurement.", ...(Array.isArray(result.outputs.warnings) ? result.outputs.warnings.filter((w) => typeof w === "string").slice(0, 3) : [])],
      examples: [], nextActions: [],
    },
    machine: {
      kind: "solver_result", hypothesis: h, engine, op: exp.op, kernelHash: p.kernelHash ?? null,
      runs: [result, baseline].filter(Boolean).map((r) => ({ request: r.request, outputs: r.outputs })),
      measured: found.measured, verdict: found.verdict, evidenceSha256: evidenceSha, claimId,
    },
    sources: [{ kind: "solver_output", engine, sha256: evidenceSha, claimId }],
    meta: {
      autonomous: true, authoredBy: RESEARCHER, engineResult: { engine, op: exp.op, verdict: found.verdict },
      evidence: [{ kind: "solver_output", sha256: evidenceSha, claimId }],
    },
    minted_by_provider: "concord_default", minted_by_model: model,
    createdAt: at, updatedAt: at,
  };
}

/** One try, start to finish. Returns what happened; `claimId` is always recorded. */
async function tryOnce(deps) {
  const at = new Date().toISOString();
  const record = (status, fields = {}, detail = {}) => {
    const id = fields.id || randomUUID();
    persistResearchClaim(deps.db, { userId: RESEARCHER, id, now: () => at, claim: { subject: "no hypothesis", property: "none", ...fields, status }, detail });
    return { ok: status === "supported" || status === "refuted", status, claimId: id, ...(detail.reason ? { reason: detail.reason } : {}) };
  };
  // Recorded too, so something that keeps breaking is tried once a day, not on every beat.
  try { return await test(deps, record, at); } catch (err) { return record("failed", {}, { reason: String(err?.message || err).slice(0, 200) }); }
}

/**
 * Claude seam (wild sweep F4): stopping Concord repeating itself. Today
 * that is the dedupe key over earlier tries plus the already-tested list
 * in the proposal prompt. Behaviour is unchanged; a smarter repeat guard
 * replaces this one function.
 */
export function avoidRepeat(past) {
  const tested = (past || []).filter((p) => p.key);
  return {
    tested,
    promptPast: tested.slice(0, 20),
    alreadyTested: (key) => tested.some((p) => p.key === key),
  };
}

/**
 * Claude seam (wild sweep F4): how the next idea is picked. Today the
 * brain is asked with the reachable experiments and the already-tested
 * list, and proposes one hypothesis. Behaviour is unchanged; a smarter
 * picker (for example one that reads suggested questions) replaces this
 * one function. It never supplies a measurement or a verdict.
 */
export async function pickNextIdea({ names, past, think }) {
  return think(prompt(names, avoidRepeat(past).promptPast));
}

async function test({ db, think, run, remote, saveDtu, evidence }, record, at) {
  const reachable = new Set(await reachableEngines([...new Set(Object.values(EXPERIMENTS).map((e) => e.engine))], { remote }));
  const names = Object.keys(EXPERIMENTS).filter((n) => reachable.has(EXPERIMENTS[n].engine));
  if (!names.length) return record("not_computed", {}, { reason: "engine_unavailable" });

  const past = earlier(db), guard = avoidRepeat(past);
  const said = await pickNextIdea({ names, past, think });
  if (said?.error || !said?.finalText) return record("no_hypothesis", {}, { reason: said?.error || "empty_answer" });
  const model = said.modelUsed || null;
  const read = readHypothesis(parseJson(said.finalText));
  if (!read.ok || !names.includes(read.hypothesis.experiment)) return record("no_hypothesis", {}, { reason: "not_testable", errors: read.errors || ["experiment: not available"], model });
  const h = read.hypothesis, exp = EXPERIMENTS[h.experiment], claim = sentence(h), key = sha256(canonicalRequest(h));
  if (guard.alreadyTested(key)) return record("no_hypothesis", {}, { reason: "already_tested", model });
  const about = { subject: claim, property: h.prediction.output, unit: exp.outputs[h.prediction.output].unit || null };

  const well = await engineIsWell(exp.engine, { run });
  if (!well.ok) return record("not_computed", about, { reason: well.reason, hypothesis: h, model });

  const results = [];
  for (const values of [h.inputs, h.comparedTo].filter(Boolean)) {
    const request = exp.request(values);
    const r = await run(exp.engine, exp.op, request, { timeoutMs: RUN_MS, fresh: true });
    if (r.status !== "PASS") return record(r.status === "NOT_COMPUTED" ? "not_computed" : "failed", about, { reason: r.reason || r.status, hypothesis: h, model });
    results.push({ ...r, request });
  }
  const [result, baseline = null] = results;
  const value = readOutput(h, result.outputs);
  const found = judge(h, value, baseline && readOutput(h, baseline.outputs));
  if (!found) return record("not_computed", about, { reason: "output_not_comparable", hypothesis: h, model });

  const body = JSON.stringify({ hypothesis: h, engine: result.provenance, op: exp.op, runs: results.map((r) => ({ request: r.request, outputs: r.outputs })) });
  const evidenceSha = sha256(body);
  await evidence.put({ url: `conkay-engine:${exp.engine}/${exp.op}`, status: null, sha256: evidenceSha, retrieved: at, contentType: "application/json", body });

  const claimId = randomUUID();
  const dtu = composeDtu({ h, claim, result, baseline, found, evidenceSha, claimId, model, at });
  const saved = saveDtu(dtu);
  const refused = !saved ? "not_saved" : saved.meta?.writeBlocked || null;
  const done = record(found.verdict, { ...about, id: claimId, value, locator: `conkay-engine:${exp.engine}/${exp.op}`, evidence_sha: evidenceSha },
    { key, hypothesis: h, measured: found.measured, engine: result.provenance, model, dtuId: refused ? null : dtu.id, ...(refused ? { reason: `dtu_refused:${refused}` } : {}) });
  return { ...done, dtuId: refused ? null : dtu.id, evidenceSha, engine: exp.engine };
}

/**
 * @param {{ db: object, triggered?: boolean, think?: Function, run?: Function, remote?: Function, saveDtu?: Function, evidence?: object }} opts
 *   triggered: somebody asked for a run now. The rest are seams for tests.
 */
export async function runSolverResearch({
  db, triggered = false,
  think = (intent) => infer({ role: "subconscious", intent, callerId: "emergent:concord:theory", maxSteps: 1 }, db),
  run = runEngine, remote = undefined,
  saveDtu = (dtu) => globalThis._concordUpsertDTU?.(dtu),
  evidence = EvidenceStore.default({ db }),
} = {}) {
  return runDailyJob({
    name: "theory", triggered, lastTryAt: () => lastTryAt(db),
    work: () => tryOnce({ db, think, run, remote, saveDtu, evidence }),
  });
}
