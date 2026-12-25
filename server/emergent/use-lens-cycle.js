// server/emergent/use-lens-cycle.js
//
// A citizen uses one of Concord's apps. Once a day at most, one citizen picks
// a question from the short list in lib/autonomy/lens-uses.js, the app works
// out the answer, and the worked example is kept if the store's quality gates
// take it. The brain only chooses; every answer is the app's.
//
// When it may run: lib/autonomy/daily-job.js.

import { randomUUID } from "node:crypto";
import { infer } from "../lib/inference/index.js";
import { isCitizenDormant } from "../lib/citizen-policy.js";
import { runDailyJob } from "../lib/autonomy/daily-job.js";
import { recordRun, lastRunAt, recentRuns } from "../lib/autonomy/runs.js";
import { LENS_USES, readLensUse, readLensAnswer, describeInputs, listed } from "../lib/autonomy/lens-uses.js";
import { executeEmergentLensAction } from "./lens-integration.js";

const JOB = "use_lens";

/** The named citizen who has gone longest without a turn. */
function whoseTurn(db) {
  const rows = db.prepare(`
    SELECT i.emergent_id AS id, i.given_name AS name, i.current_focus AS focus FROM emergent_identity i
    LEFT JOIN (SELECT actor_id, MAX(created_at) AS at FROM autonomy_runs WHERE job = ? GROUP BY actor_id) r ON r.actor_id = i.emergent_id
    WHERE i.given_name IS NOT NULL ORDER BY COALESCE(r.at, 0), i.last_active_at DESC LIMIT 50`).all(JOB);
  return rows.find((c) => !isCitizenDormant(db, c.id)) || null;
}

function prompt(citizen, past) {
  const range = (k, s) => `${k} (${s.label}${s.unit ? `, ${s.unit}` : ""}): ${s.values ? s.values.join(" or ") : `${s.min} to ${s.max}`}`;
  const list = Object.entries(LENS_USES).map(([key, u]) => `- ${key}: ${u.question} Inputs: ${Object.entries(u.inputs).map(([k, s]) => range(k, s)).join("; ")}`).join("\n");
  return `You are ${citizen.name}${citizen.focus ? `, interested in ${citizen.focus}` : ""}. Pick one question and the inputs that would make the answer worth keeping as a worked example: realistic, and showing something a reader would not guess.

${list}
${past.length ? `\nAlready worked out, so choose something different:\n${past.map((p) => `- ${p}`).join("\n")}\n` : ""}
Answer with JSON only: {"use":"<name>","inputs":{<every input, as numbers>}}`;
}

function parseJson(text) {
  const s = String(text || ""), a = s.indexOf("{"), b = s.lastIndexOf("}");
  try { return a < 0 || b < a ? null : JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

function recordAccess(db, citizenId, domain) {
  db.prepare("INSERT OR IGNORE INTO entity_lens_access (id, entity_id, lens_id, access_level, granted_by, created_at) VALUES (?, ?, ?, 'read', 'autonomy_allowlist', ?)")
    .run(`ela_${randomUUID()}`, citizenId, domain, new Date().toISOString());
}

function composeDtu({ citizen, use, answer, model }) {
  const u = LENS_USES[use.key], at = new Date().toISOString();
  const given = describeInputs(use.key, use.inputs), got = listed(answer);
  return {
    id: `dtu_worked_${randomUUID()}`,
    title: `${u.question} Worked example: ${given}`.slice(0, 280),
    tier: "regular", source: "autonomous", ownerUserId: null, scope: "global", visibility: "public",
    domain: use.domain, tags: ["worked-example", use.domain],
    human: { summary: `${u.question} With ${given}: ${got}.` },
    core: { definitions: [u.assumes], claims: [`With ${given}: ${got}.`], invariants: [], examples: [], nextActions: [] },
    machine: { kind: "worked_example", lens: use.domain, action: use.action, inputs: use.inputs, answer: Object.fromEntries(answer.map((a) => [a.key, a.value])) },
    sources: [{ kind: "lens_action", lens: use.domain, action: use.action }],
    meta: { autonomous: true, authoredBy: `emergent:${citizen.id}`, engineResult: { engine: `lens:${use.domain}`, op: use.action } },
    minted_by_provider: "concord_default", minted_by_model: model,
    createdAt: at, updatedAt: at,
  };
}

async function tryOnce({ db, think, execute, saveDtu }) {
  const citizen = whoseTurn(db);
  const record = (status, reason, more = {}) => recordRun(db, { job: JOB, actorId: citizen?.id || "nobody", status, reason, ...more });
  if (!citizen) return record("nothing_done", "no_citizen");
  try {
    const past = recentRuns(db, JOB).map((r) => r.detail);
    const said = await think(prompt(citizen, past.slice(0, 15).map((d) => `${d.use}: ${d.given}`)), citizen);
    if (said?.error || !said?.finalText) return record("nothing_done", said?.error || "empty_answer");
    const use = readLensUse(parseJson(said.finalText));
    if (!use.ok) return record("refused", "not_allowlisted", { detail: { errors: use.errors } });
    const detail = { use: use.key, inputs: use.inputs, given: describeInputs(use.key, use.inputs) };
    if (past.some((d) => d.use === use.key && d.given === detail.given)) return record("nothing_done", "already_worked_out", { detail });

    const ran = await execute({ emergentId: citizen.id, domain: use.domain, action: use.action, params: use.data });
    if (ran.executed) recordAccess(db, citizen.id, use.domain);
    const answer = ran.ok ? readLensAnswer(use.key, ran.result) : null;
    if (!answer) return record("failed", ran.error || "no_answer", { detail });

    const dtu = composeDtu({ citizen, use, answer, model: said.modelUsed || null });
    const saved = saveDtu(dtu);
    if (!saved || saved.meta?.writeBlocked) return record("not_kept", saved?.meta?.writeBlocked || "not_saved", { detail });
    return { ...record("done", null, { outputId: dtu.id, detail }), citizenId: citizen.id, use: use.key };
  } catch (err) {
    // Recorded too, so something that keeps breaking is tried once a day, not on every beat.
    return record("failed", String(err?.message || err).slice(0, 200));
  }
}

/** @param {{ db: object, triggered?: boolean }} opts  triggered: somebody asked for a run now. The rest are seams for tests. */
export async function runUseLens({
  db, triggered = false,
  think = (intent, citizen) => infer({ role: "subconscious", intent, callerId: `emergent:${citizen.id}:use_lens`, maxSteps: 1 }, db),
  execute = (use) => executeEmergentLensAction({}, use),
  saveDtu = (dtu) => globalThis._concordUpsertDTU?.(dtu),
} = {}) {
  return runDailyJob({ name: JOB, triggered, lastTryAt: () => lastRunAt(db, JOB), work: () => tryOnce({ db, think, execute, saveDtu }) });
}
