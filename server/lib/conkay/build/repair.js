// server/lib/conkay/build/repair.js
//
// Fix and retry. The solvers used to have the last word: a design that failed
// a check, wobbled as a mechanism or had a part floating beside it was handed
// to the person as it was. Here what the solvers found goes back to Kay, who
// revises the plan, and the revision is checked in full again. The best
// attempt is kept, every change is listed, and when it still doesn't pass the
// report names what is stopping it.
//
// A revision may change the design, never the question: a plan that carries
// less load, a lower safety factor, a looser limit or fewer kinds of check
// than the one before it is thrown away.

import { listParameters } from "./edit.js";
import { parseAmount } from "../units/universal.js";

export const MAX_ROUNDS = 3;
/** Time all the rounds together may take, and the least worth starting one with. */
export const REPAIR_BUDGET_MS = 150000;
const MIN_ROUND_MS = 20000;

const MECHANISM = /mechanism|no stiffness at|under-restrained|singular/i;
/** Solver refusals the plan itself can fix. A missing engine or datasheet value is not one. */
const PLAN_FAULT = /mechanism|no stiffness at|under-restrained|singular|frame model invalid|has no frame section|unknown node|has no material|parallel to the member axis/i;

const WEIGHT = { mismatch: 1000, unsolved: 100, fail: 10, layout: 5 };

/** What is wrong with a checked build that a better plan could put right. */
export function buildIssues(report) {
  const issues = [];
  for (const r of report?.gate?.reasons || []) issues.push({ kind: "mismatch", text: r });
  for (const g of report?.gaps || []) {
    if (g.layout) {
      issues.push({ kind: "layout", text: `${g.targetName} (${g.target}) ${g.reason}`,
        fix: g.layout === "loose" ? "Move it so its faces meet the part it mounts to, or add the bracket, bolt or member that holds it."
          : g.layout === "unjoined" ? "End it on a joint the other part's member also names, or move that joint onto the other part's centre line."
          : g.layout === "unplaced" ? "Give it a position." : "Move it to the face it mounts on." });
    } else if (PLAN_FAULT.test(g.reason || "")) {
      issues.push({ kind: "unsolved", text: `${g.targetName} (${g.target}): ${g.reason}`,
        fix: MECHANISM.test(g.reason) ? "It can move without resistance, so nothing about its strength was checked. Pinned supports in one line let the whole frame swing about that line, and members in one plane need sideways support. Fix the supports the way the real joint holds (a bolted or welded plate resists rotation: \"fixed\"), or add the missing brace." : null });
    }
  }
  for (const c of report?.checked || []) {
    if (!c.pass) issues.push({ kind: "fail", text: `${c.targetName} (${c.target}): ${c.check} is ${c.demand}, the limit is ${c.capacity}${c.utilization ? ` (${Math.round(c.utilization * 100)} %)` : ""}` });
  }
  return issues;
}

export const issueCost = (issues) => issues.reduce((s, i) => s + WEIGHT[i.kind], 0);

const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0));
const size = (v) => (Array.isArray(v) ? Math.hypot(...v.map(Number)) : Math.abs(Number(v)));

/** What the design is asked to do: loads, safety factors, limits, kinds of check. */
export function demandsOf(session, report) {
  const loads = {}, factors = [];
  for (const n of session.graph.nodes.values()) {
    const fm = n.props?.frameModel;
    if (!fm) continue;
    const at = new Map((fm.nodes || []).map((p) => [p.id, p]));
    const lengthOf = (id) => { const m = (fm.members || []).find((x) => x.id === id); return m && at.get(m.i) && at.get(m.j) ? dist(at.get(m.i), at.get(m.j)) : 0; };
    for (const lc of fm.loadCases || []) {
      const total = [...(lc.nodal || []).map((l) => size(l.F || [0])), ...(lc.udl || []).map((l) => size(l.w || [0]) * lengthOf(l.member))].reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0);
      loads[`${n.id}/${lc.id}`] = total;
    }
    factors.push(fm.factorOfSafety?.value ?? 1);
  }
  for (const lc of session.graph.loadCases || []) for (const l of lc.loads || []) if (Number.isFinite(l.pointLoad)) loads[`${lc.id}/${l.target}`] = Math.abs(l.pointLoad);
  return {
    total: Object.values(loads).reduce((s, v) => s + v, 0),
    factor: factors.length ? Math.min(...factors) : null,
    limits: (report.requirements || session.graph.requirements || []).map((r) => ({ id: r.id, min: r.min, max: r.max })),
    solvers: new Set((report.checked || []).map((c) => c.solver).filter(Boolean)),
  };
}

/** A limit bound as an SI number: compiled requirements carry { si, dim },
 *  authored ones may carry "20 kg" or a bare number. NaN when unreadable —
 *  an unreadable bound must never silently compare as loosened or kept. */
export function limitValue(v) {
  if (v == null) return null;
  if (typeof v === "object") return Number.isFinite(Number(v.si)) ? Number(v.si) : NaN;
  if (typeof v === "number") return v;
  const p = parseAmount(String(v));
  return p.ok ? p.si : Number(v);
}

/** A limit bound's dimension when it states one: compiled { si, dim }, or
 *  an authored quantity with a unit ("20 kg"). Bare numbers state no
 *  dimension and return null — they compare numerically as before. */
export function limitDim(v) {
  if (v == null) return null;
  if (typeof v === "object") return v.dim ? String(v.dim) : null;
  if (typeof v === "number") return null;
  const parsed = parseAmount(String(v));
  return parsed.ok && parsed.dim && parsed.dim !== "ratio" ? parsed.dim : null;
}

/** Why a revision asks less of the design than the plan before it, or null. */
export function weakerThan(before, after) {
  if (before.total > 0 && after.total < 0.99 * before.total) return "it carried less load than was asked for";
  if (before.factor != null && (after.factor == null || after.factor < before.factor - 1e-9)) return "it lowered the safety factor";
  for (const r of before.limits) {
    const now = after.limits.find((x) => x.id === r.id);
    if (!now) return `it dropped the limit ${r.id}`;
    // Incomparable dimensions are not a kept limit: 20 kg of mass limit
    // "kept" as 19 m of length asks a different question entirely, and
    // comparing the bare SI numbers would wave it through.
    for (const [beforeBound, afterBound] of [[r.max, now.max], [r.min, now.min]]) {
      const beforeDim = limitDim(beforeBound), afterDim = limitDim(afterBound);
      if (beforeDim && afterDim && beforeDim !== afterDim) {
        return `it changed the limit ${r.id} from ${beforeDim} to ${afterDim}, which cannot be compared`;
      }
    }
    const rMax = limitValue(r.max), rMin = limitValue(r.min), nMax = limitValue(now.max), nMin = limitValue(now.min);
    if ((rMax != null && !(nMax <= rMax * 1.001 + 1e-12)) || (rMin != null && !(nMin >= rMin * 0.999 - 1e-12))) return `it loosened the limit ${r.id}`;
  }
  const lost = [...before.solvers].filter((s) => !after.solvers.has(s));
  return lost.length ? `it dropped a check (${lost.join(", ")})` : null;
}

/** What a revision changed, in the plan's own words: values, parts added, parts removed. */
export function planChanges(before, after) {
  const names = (ir) => new Map((ir.nodes || []).filter((n) => n.geometry).map((n) => [n.id, n.name || n.id]));
  const a = names(before), b = names(after);
  const out = [];
  for (const [id, name] of b) if (!a.has(id)) out.push(`added ${name}`);
  for (const [id, name] of a) if (!b.has(id)) out.push(`removed ${name}`);
  const was = new Map(listParameters(before).map((p) => [p.id, p]));
  for (const p of listParameters(after)) {
    const o = was.get(p.id);
    if (o && String(o.value) !== String(p.value)) out.push(`${p.nodeName} ${p.label}: ${o.value} → ${p.value}`);
  }
  return out.slice(0, 20);
}

/** The findings as Kay is told them. */
export function findingsMessage(issues, note = null) {
  return [
    "ConKay's solvers checked your previous plan and found:",
    ...issues.slice(0, 14).map((i) => `- ${i.text}${i.fix ? ` ${i.fix}` : ""}`),
    note ? `Your last revision was thrown away because ${note}.` : "",
    "Revise the plan so every one of these is put right, and keep everything that already works.",
    "Change what an engineer would change: section sizes, wall thickness, material, bracing, supports, positions. Never change a size, load, material, limit or safety factor the person stated, never lower a load or a safety factor, and never drop a check.",
    'If it cannot pass without changing something the person stated, say exactly what and by how much in a top-level "blocker" string.',
    "Reply with the full revised JSON object.",
  ].filter(Boolean).join("\n");
}

/**
 * Check, revise, check again.
 *   first  — { plan, ran } of the first plan
 *   revise — (previousIr, findings, budgetMs) → a planBuild result
 *   check  — (plan) → a checkBuild result
 * → { plan, ran, repair } with the best attempt; repair is null when there was
 * nothing to fix.
 */
export async function repairBuild({ first, revise, check, onStage = () => {}, rounds = MAX_ROUNDS, budgetMs = REPAIR_BUDGET_MS, now = Date.now }) {
  let best = { ...first, issues: buildIssues(first.ran.report) };
  if (!best.issues.length) return { plan: best.plan, ran: best.ran, repair: null };
  const found = best.issues.length;
  const end = now() + budgetMs;
  const asked = demandsOf(first.ran.session, first.ran.report);
  const log = [];
  let note = null, stopped = "rounds", blocker = null, stuck = 0;
  for (let round = 1; round <= rounds; round++) {
    const left = end - now();
    if (left < MIN_ROUND_MS) { stopped = "time"; break; }
    onStage("repair", { round, of: rounds, issues: best.issues.slice(0, 12).map((i) => i.text) });
    let next;
    try { next = await revise(best.plan.ir, findingsMessage(best.issues, note), left); } catch (e) { next = { ok: false, error: e.message }; }
    if (!next?.ok) { stopped = "planner"; log.push({ round, kept: false, why: next?.message || next?.error || "no usable revision" }); break; }
    if (next.blocker) blocker = next.blocker;
    const ran = await check(next);
    if (!ran.ok) { note = `it did not compile (${(ran.errors || []).slice(0, 2).join("; ")})`; log.push({ round, kept: false, why: note }); if (++stuck > 1) { stopped = "no progress"; break; } continue; }
    const weaker = weakerThan(asked, demandsOf(ran.session, ran.report));
    const issues = buildIssues(ran.report);
    if (weaker || issueCost(issues) >= issueCost(best.issues)) {
      note = weaker || "it was no better than the plan before it";
      log.push({ round, kept: false, why: note });
      if (blocker || ++stuck > 1) { stopped = blocker ? "blocker" : "no progress"; break; }
      continue;
    }
    log.push({ round, kept: true, fixed: best.issues.length - issues.length, changes: planChanges(best.plan.ir, next.ir) });
    best = { plan: next, ran, issues };
    note = null; stuck = 0;
    if (!issues.length) { stopped = "fixed"; break; }
    if (blocker) { stopped = "blocker"; break; }
  }
  const repair = {
    found, remaining: best.issues.map((i) => i.text), solved: !best.issues.length, stopped,
    rounds: log, changes: log.filter((l) => l.kept).flatMap((l) => l.changes),
    ...(best.issues.length && blocker ? { blocker } : {}),
  };
  return { plan: best.plan, ran: best.ran, repair };
}
