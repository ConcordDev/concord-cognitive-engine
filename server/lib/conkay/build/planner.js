// server/lib/conkay/build/planner.js
//
// Kay plans a build (owner, 2026-11-26: "Kay designs, solvers check"). The
// model reads the brief and the catalogue of what ConKay can check, and
// writes a Design IR graph: parts with shapes and materials, and on them the
// solver inputs the brief touches (a frame, a pipe network, a DC budget…).
// It lists what it needs to look up and the questions only the person can
// answer. Lookups run against the textbook index and the passages go back to
// the model so the constants it uses carry their source. The plan is then
// normalised to SI, compiled, and repaired from the compiler's own errors.
//
// The model never states a result. Every number the person sees comes from
// a solver run on this graph; what no solver checked is reported as a gap.

import { placeOnJoints } from "./place.js";
import { selectFamilies, catalogueText } from "./catalogue.js";
import { composeCatalogueText } from "../compose/chain.js";
import { normalizePlan } from "./normalize.js";
import { joinFrames } from "./joints.js";
import { softenDesignIR, formatIrErrors, canonicalMaterial } from "../compiler/soften-ir.js";
import { DesignGraph } from "../graph/design-graph.js";
import { parseAmount } from "../units/universal.js";

const MAX_REPAIRS = 3;
const MAX_LOOKUPS = 4;
const MAX_CONTINUATIONS = 2;
const MAX_REPLY_CHARS = 40000;
const MAX_PREVIOUS_CHARS = 60000;

/**
 * One planner call is bounded at 180 s so a multi-part assembly can finish
 * planning. SSE keepalive on /api/chat-agent/stream holds the tunnel open
 * across that wait. CONKAY_BUILD_PLANNER_TIMEOUT_MS overrides the default.
 * Callers may inject a shorter bound (tests do).
 */
export function plannerTimeoutMs(env = process.env) {
  const n = Number(env.CONKAY_BUILD_PLANNER_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 180000;
}
export const PLANNER_TIMEOUT_MS = plannerTimeoutMs();

/**
 * Known families the deterministic route builds with the brains off. Every
 * planner failure carries these so the person always has a next phrasing
 * that works without a model — never a silent dead end.
 */
export const PLANNER_FALLBACK_SUGGESTIONS = Object.freeze([
  "a steel plate 200 mm x 100 mm x 6 mm with four 10 mm holes",
  "a steel open-top box 400 mm x 300 mm x 200 mm with 12 mm walls",
  "a steel I-beam 300 mm deep, 150 mm flange width, 15 mm flange thickness, 9 mm web, 3 m span, 10 kN at midspan",
]);

const suggestionText = () =>
  `These build without the model if you state them in full: ${PLANNER_FALLBACK_SUGGESTIONS.map((s) => `"${s}"`).join("; ")}.`;

function plannerFailure(error, message, extra = {}) {
  return {
    ok: false, error,
    message: `${message} ${suggestionText()}`,
    suggestions: [...PLANNER_FALLBACK_SUGGESTIONS],
    ...extra,
  };
}

/**
 * Why a planner chat call failed, in plain distinct codes. Budget and
 * no-model are terminal (retrying cannot change them and must not spend);
 * timeout, provider tool-format and other transient failures get exactly
 * one retry with the error fed back.
 */
export function classifyPlannerFailure(r) {
  const detail = String(r?.error || r?.code || r?.message || "model unavailable");
  const hay = `${detail} ${r?.message || ""} ${r?.limitNotice || ""} ${r?.budgetReason || ""}`.toLowerCase();
  // Free AI used up (lib/ai-allowance.js, lib/free-brain-budget.js): the model is
  // reachable, so pass on their own words: when it resets and how to go on.
  if (/^(free_brain|ai_allowance)_/.test(detail) && r?.message) {
    return { code: "planner_budget", terminal: true, detail,
      message: `${r.message} Nothing was built. A known design stated in full still builds without AI.` };
  }
  if (r?.plannerTimeout || /\b(timed?\s*out|timeout|deadline exceeded|abort(ed)?)\b/.test(hay)) {
    return { code: "planner_timeout", terminal: false, detail,
      message: "Planning timed out: my language model did not answer in time, so nothing was built. Try again, or state a simpler design in full." };
  }
  if (/budget|quota|rate[_ -]?limit|too many requests|\b429\b/.test(hay) || r?.limitNotice) {
    return { code: "planner_budget", terminal: true, detail,
      message: "Planning stopped on a model budget or rate limit, so nothing was built. Wait for the limit to reset, or state a known design in full." };
  }
  if (/tool|function[_ -]?call/.test(hay) && /format|schema|invalid|malformed|parse/.test(hay)) {
    return { code: "planner_format", terminal: false, detail,
      message: "My language model answered in a format I could not use, so nothing was built. Try again, or state a known design in full." };
  }
  if (/no[_ -]?model|model unavailable|missing_slot|not configured|no provider|key_undecryptable|invalid api key|unauthori[sz]ed|\b401\b|\b403\b/.test(hay)) {
    return { code: "no_model", terminal: true, detail,
      message: "I need my language model to plan a new design, and I can't reach it right now, so nothing was built. Try again in a minute, or state a known design in full." };
  }
  return { code: "no_model", terminal: false, detail,
    message: "I can't reach my language model right now, so I can't plan this design yet and nothing was built. Try again in a minute, or state a known design in full." };
}

/** chat(messages) bounded by timeoutMs; a throw or a hang is a failure value, never a silent wait. */
async function chatBounded(chat, messages, timeoutMs) {
  let timer = null;
  try {
    return await Promise.race([
      Promise.resolve().then(() => chat(messages)),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, plannerTimeout: true, error: `planner timed out after ${timeoutMs} ms` }), timeoutMs);
      }),
    ]);
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const SYSTEM = [
  "You are Kay, ConKay's design engineer. You turn what a person wants built into a design graph that ConKay's solvers check.",
  "Reply with ONE JSON object and nothing else:",
  '{ "summary": "one sentence: what you are building", "ir": { "design": { "id", "name" }, "materials"?: {…}, "nodes": [...], "edges": [...] },',
  '  "lookups": [{ "query": "words to search a textbook for", "for": "which value it gives" }],',
  '  "questions": [{ "ask": "a question only the person can answer", "blocking": true|false, "default"?: "what you assume if they do not answer" }],',
  '  "assumptions": ["each choice you made that the person did not state, and why"] }',
  "Rules:",
  "- Build what was asked, whatever it is. Break it into its real parts and put on them every check from the catalogue that applies. Do not turn it into a single beam.",
  "- Write quantities as strings with units, in the person's own units when they gave them (\"3 ft\", \"2 fl oz\", \"70 °F\"). Never a bare nonzero number for a dimension, position, load or mass — it will be rejected naming the field. Only zero may be bare.",
  "- Materials are registry ids or aliases (steel-a36, A36, aluminum-6061-t6, abs, douglas-fir), or your own defined under materials with a category and sourced values. An unknown material name will be rejected.",
  "- Never invent a material constant. Use a library material, or a value from a textbook passage you were given (cite it as the source), or put a lookup for it. A value the person gave is sourced \"the person\".",
  "- A material you define under materials gets its \"category\" (metal, wood, ceramic, polymer, composite) so its scatter is known when the design is checked for uncertainty.",
  "- A size the person gave with no unit (\"span 3\") is not a size yet: ask which unit, blocking. When nothing says what the design must carry or do, ask that, blocking, and show the layout with your stated assumption.",
  "- Ask a question only when the answer changes the design and you cannot reasonably assume it; mark it blocking only when nothing useful can be checked without it. Otherwise assume, and say so in assumptions.",
  "- Give every part a position (its centre) so the assembly is laid out; z is up. Parts that join must touch: the faces meet, or a bolt, bracket, axle or weld part bridges them. Nothing floats and nothing sits inside another part. ConKay measures the gaps and sends back any part left loose.",
  "- A part in a frameModel is drawn and exported along the straight line between its joints, at whatever angle that is, so its length is the distance between them (longer only where it really overhangs). Give each straight piece its own part: a brace and a leg are two parts. One part may be split into several members in one line (a shaft at its gears and bearings).",
  "- Supports say how the real joint holds. A plate bolted flat to a wall, or a welded end, resists turning: \"fixed\". A single pin is \"pinned\"; two pins in one line still let the frame swing about that line, so add the support or brace that stops it.",
  "- Build machines as machines: every rotating shaft on bearings, every motor, battery, wheel, gear and pulley as its own part at its real size and place, the structure that carries each one, and the loads they put on it as load cases.",
  "- The catalogue families below declare the exact solvers they teach. Author only props a family teaches, in the shape its guide/example shows. Direct-call solvers (math/UQ/surrogate/props) are reachable via solve.direct with typed inputs, and the dimension-typed ones as compose chain checks — route a check that way when it fits; never author design-graph props for a direct solver, and never claim a direct/compose result checked the design graph.",
  "- Domain-family props (robotics, vehicle, materials, electrical systems…) are raw SI numbers (m, kg, rad, Pa, N, s), not quantity strings, unless the family says otherwise: convert the person's units yourself and state the conversion in assumptions. Namespace props are nested (props.gait.slope) and also carry the literal marker key (\"gait.slope\": true), exactly as the family example shows.",
  "- A bound the person states (at most / at least) is a top-level requirement { id, label, of: { solver, target, output }, min|max: \"<quantity with unit>\" }, not prose. Missing solver inputs are questions or lookups — never invent a datasheet value, a packaging envelope, or a material constant to fill one.",
].join("\n");

// Reasoning models can wrap the answer in a thinking block; a brace inside
// that block (or in a sentence before the JSON) used to be taken as the
// start of the plan, and every attempt failed as "reply was not JSON".
const THINK_RE = /<(think|thinking|reasoning|analysis)>[\s\S]*?<\/\1>/gi;

function stripThinking(text) {
  let s = String(text || "").replace(THINK_RE, "");
  // An opening tag that never closed: the answer is whatever follows the
  // last closing tag, or nothing usable at all.
  const open = /<(think|thinking|reasoning|analysis)>/i.exec(s);
  if (open) s = s.slice(0, open.index);
  return s;
}

/** Balanced-brace object starting at index a; returns { end } or null when it never closes. */
function balancedEnd(body, a) {
  let depth = 0, inStr = false, esc = false;
  for (let i = a; i < body.length; i++) {
    const c = body[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

/**
 * The plan object in a model reply. Tries fenced blocks first, then every
 * top-level object in the text, and prefers one that carries an `ir` (or
 * nodes) over any other object that happens to parse.
 */
export function extractJson(text) {
  const s = stripThinking(text);
  const bodies = [];
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = fenceRe.exec(s))) bodies.push(m[1]);
  bodies.push(s);
  let fallback = null;
  for (const body of bodies) {
    let unclosed = false;
    for (let a = body.indexOf("{"); a >= 0; a = body.indexOf("{", a + 1)) {
      const end = balancedEnd(body, a);
      // An object that never closes may hold everything after it (a cut-off
      // plan): from here on only an object that is itself a plan counts,
      // never one of its inner parts.
      if (end < 0) { unclosed = true; continue; }
      let obj = null;
      try { obj = JSON.parse(body.slice(a, end + 1)); } catch { continue; }
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
      if (obj.ir || Array.isArray(obj.nodes)) return obj;
      if (!fallback && !unclosed) fallback = obj;
      a = end; // skip past this object; nested braces are not separate candidates
    }
  }
  return fallback;
}

/** True when the reply opened a JSON object and stopped before closing it (cut off by the token limit). */
export function looksTruncated(text) {
  const s = stripThinking(text);
  const fence = /```(?:json)?\s*([\s\S]*)$/i.exec(s);
  const body = fence ? fence[1].replace(/```\s*$/, "") : s;
  const a = body.indexOf("{");
  return a >= 0 && balancedEnd(body, a) < 0;
}

// ── planner IR validation (before compile; errors feed the repair retry) ──
//
// The compiler accepts bare SI numbers, which is exactly how a stated
// "200 mm" plate was once planned at 200 m and printed PASS. Planner output
// is held to the planner's own rule: quantities are strings with units.
// Zero is the one bare value allowed (an origin is an origin in any unit).
// Dimensions outside a sane part range are refused as unit slips, and a
// material must resolve through the alias registry or be defined in the
// plan (with its category, so uncertainty scatter is known). This runs on
// planner output only — saved and deterministic IRs keep compiling through
// checkPlan unchanged.

const GEOMETRY_LENGTH_KEYS = ["length", "width", "height", "depth", "thickness", "diameter", "outerDiameter", "innerDiameter", "radius", "wall", "flangeWidth", "flangeThickness", "webThickness", "fillet", "skin"];
const MAX_DIM_M = 100; // a part dimension past this is a unit slip (200000 mm), not a design
export const MATERIAL_CATEGORIES = new Set(["metal", "wood", "ceramic", "polymer", "composite", "elastomer", "glass", "foam", "fastener"]);

const isBareNumber = (v) =>
  (typeof v === "number" && Number.isFinite(v)) ||
  (typeof v === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim()));

/** One length field: unit required on a nonzero value, sane range, positive when it is a size. */
function checkLength(errors, where, v, { size = false } = {}) {
  if (v == null) return;
  if (isBareNumber(v)) {
    if (Number(v) !== 0) errors.push(`${where}: bare number ${v} has no unit — write it as a quantity with its unit (e.g. "${v} mm" or "${v} m"), never a bare dimension`);
    else if (size) errors.push(`${where}: dimension is zero — a part size must be a positive quantity with a unit`);
    return;
  }
  if (typeof v !== "string") { errors.push(`${where}: expected a quantity string with a unit, got ${Array.isArray(v) ? "an array" : typeof v}`); return; }
  const r = parseAmount(v, { expectDim: "length" });
  if (!r.ok || !Number.isFinite(r.si)) { errors.push(`${where}: cannot read "${v}" as a length with a unit (${r.error || "not a length"})`); return; }
  if (size && !(r.si > 0)) errors.push(`${where}: dimension "${v}" is not positive — a part size must be greater than zero`);
  else if (Math.abs(r.si) > MAX_DIM_M) errors.push(`${where}: dimension "${v}" is absurd for a part (over ${MAX_DIM_M} m) — check the unit; nothing is built at that scale`);
}

function checkQuantity(errors, where, v, dim) {
  if (v == null) return;
  if (isBareNumber(v)) {
    if (Number(v) !== 0) errors.push(`${where}: bare number ${v} has no unit — write it as a quantity with its unit`);
    return;
  }
  if (typeof v !== "string") return; // structured values are the compiler's to judge
  const r = parseAmount(v, { expectDim: dim });
  if (!r.ok) errors.push(`${where}: cannot read "${v}" as ${dim} with a unit (${r.error || "wrong dimension"})`);
}

const checkVec = (errors, where, a, dim) => {
  if (Array.isArray(a)) a.forEach((x, i) => checkQuantity(errors, `${where}[${i}]`, x, dim));
};

/**
 * Validate planner IR before compile. Returns an array of error strings
 * (empty when the plan may compile); each names its field so the repair
 * retry can fix exactly that field.
 */
export function validatePlannerIr(rawIr) {
  const errors = [];
  if (!rawIr || typeof rawIr !== "object" || !Array.isArray(rawIr.nodes)) return errors; // checkPlan names that
  const defined = rawIr.materials && typeof rawIr.materials === "object" ? rawIr.materials : {};
  for (const [id, def] of Object.entries(defined)) {
    if (!def || typeof def !== "object") continue;
    if (def.category != null && !MATERIAL_CATEGORIES.has(String(def.category).toLowerCase())) {
      errors.push(`materials.${id}.category: "${def.category}" is not a known category (${[...MATERIAL_CATEGORIES].join(", ")})`);
    }
    // A hollow definition (no category, no sourced property) defines nothing.
    const hasProperty = ["density", "youngsModulus", "yield"].some((k) => def[k] != null);
    if (def.category == null && !hasProperty && !canonicalMaterial(id)) {
      errors.push(`materials.${id}: defined with neither a category nor sourced properties — give it a category (metal, wood, ceramic, polymer, composite) and sourced values, or use a registry material id`);
    }
    for (const k of ["density", "youngsModulus", "yield"]) {
      const val = def[k] && typeof def[k] === "object" ? def[k].value : def[k];
      if (val != null && isBareNumber(val) && Number(val) !== 0) {
        errors.push(`materials.${id}.${k}: bare number ${val} has no unit — write it as a quantity with its unit and source`);
      }
    }
  }
  for (const n of rawIr.nodes) {
    if (!n || typeof n !== "object") continue;
    const where = `nodes(${n.id || "?"})`;
    if (typeof n.material === "string" && n.material.trim()) {
      const name = n.material.trim();
      if (!canonicalMaterial(name) && !(name in defined)) {
        errors.push(`${where}.material: unknown material "${name}" — use a registry material id or alias (steel-a36, A36, aluminum-6061-t6, abs, douglas-fir, …), or define it under materials with a category and sourced values`);
      }
    }
    if (n.position && typeof n.position === "object") {
      for (const axis of ["x", "y", "z"]) checkLength(errors, `${where}.position.${axis}`, n.position[axis]);
    }
    const g = n.geometry;
    if (g && typeof g === "object") {
      for (const k of GEOMETRY_LENGTH_KEYS) if (g[k] != null) checkLength(errors, `${where}.geometry.${k}`, g[k], { size: true });
      for (const key of ["profile", "outline"]) {
        if (Array.isArray(g[key])) {g[key].forEach((pt, i) => {
          if (Array.isArray(pt)) pt.forEach((c, j) => checkLength(errors, `${where}.geometry.${key}[${i}][${j}]`, c));
        });}
      }
      if (Array.isArray(g.holes)) {g.holes.forEach((h, i) => {
        const circle = h?.circle || h;
        if (circle?.diameter != null) checkLength(errors, `${where}.geometry.holes[${i}].diameter`, circle.diameter, { size: true });
        if (Array.isArray(circle?.at)) circle.at.forEach((c, j) => checkLength(errors, `${where}.geometry.holes[${i}].at[${j}]`, c));
      });}
    }
    if (n.props?.mass != null) checkQuantity(errors, `${where}.props.mass`, n.props.mass, "mass");
    const fm = n.props?.frameModel;
    if (fm && typeof fm === "object") {
      (fm.nodes || []).forEach((fn, i) => {
        for (const axis of ["x", "y", "z"]) checkLength(errors, `${where}.props.frameModel.nodes[${i}].${axis}`, fn?.[axis]);
      });
      (fm.loadCases || []).forEach((c, i) => {
        (c?.nodal || []).forEach((l, k) => {
          checkVec(errors, `${where}.props.frameModel.loadCases[${i}].nodal[${k}].F`, l?.F, "force");
          checkVec(errors, `${where}.props.frameModel.loadCases[${i}].nodal[${k}].M`, l?.M, "torque");
        });
        (c?.udl || []).forEach((l, k) => checkVec(errors, `${where}.props.frameModel.loadCases[${i}].udl[${k}].w`, l?.w, "force_per_length"));
      });
    }
  }
  return errors;
}

/** Compile a planned IR the same way openDesign will; returns { ok, ir (solver-ready), source (as written), errors, warnings }. */
export function checkPlan(rawIr) {
  if (!rawIr || typeof rawIr !== "object" || !Array.isArray(rawIr.nodes) || !rawIr.nodes.length) return { ok: false, errors: ["the plan has no nodes"] };
  const norm = normalizePlan({ design: { id: "build", name: "build" }, ...rawIr });
  if (norm.errors.length) return { ok: false, errors: norm.errors };
  const soft = softenDesignIR(norm.ir);
  // Parts that meet are joined in the frame check too, or a brace could touch a post, carry nothing and pass.
  const joined = joinFrames(soft.ir);
  const built = DesignGraph.fromIR(joined.ir);
  if (!built.ok) return { ok: false, errors: built.errors, warnings: soft.warnings };
  // Frame parts sit on their joints from here on, so mass, clearance, the 3D view and STEP agree with the frame solver.
  // `source` keeps the plan as written (the person's units); `ir` is what the solvers read.
  // `unjoined` is the same plan before joints on a member's line split it, and `joined` says where that was done.
  return { ok: true, ir: placeOnJoints(joined.ir).ir, unjoined: placeOnJoints(soft.ir).ir, joined: joined.notes, source: { design: { id: "build", name: "build" }, edges: [], loadCases: [], requirements: [], ...rawIr }, warnings: [...soft.warnings, ...(built.warnings || [])] };
}

/**
 * Plan a build. chat(messages) → { ok, text, error? } is the model;
 * lookup(query) → { ok, results: [{ book, section, url, passage }] } is the textbook index.
 * Returns { ok, ir, summary, questions, assumptions, sources, warnings, attempts } or { ok:false, error, ... }.
 */
/**
 * The person's saved materials a plan names, added to its materials so the
 * compiler reads them with their sources. A material the plan defined itself
 * stays as the plan wrote it; library ids are never touched.
 */
export function withSavedMaterials(ir, saved) {
  if (!ir || typeof ir !== "object" || !Array.isArray(ir.nodes) || !saved || typeof saved !== "object") return { ir, used: [] };
  const defined = ir.materials && typeof ir.materials === "object" ? ir.materials : {};
  const add = {};
  for (const n of ir.nodes) {
    const name = typeof n?.material === "string" ? n.material.trim() : "";
    if (name && saved[name] && !(name in defined) && !canonicalMaterial(name)) add[name] = saved[name];
  }
  const used = Object.keys(add);
  return used.length ? { ir: { ...ir, materials: { ...defined, ...add } }, used } : { ir, used };
}

/** The saved materials as the planner sees them: ids it may use, values as the person wrote them. */
export function savedMaterialsText(saved) {
  const rows = Object.entries(saved || {}).slice(0, 40).map(([id, spec]) => {
    const vals = Object.entries(spec).filter(([k]) => !["label", "category", "source", "note", "description"].includes(k))
      .map(([k, v]) => `${k} ${typeof v === "object" && v ? v.value : v}`).join(", ");
    return `- ${id}${spec.label ? ` (${spec.label})` : ""}, ${spec.category}: ${vals}`;
  });
  return rows.length ? `The person's own saved materials. Use one by its id as a node's material when the person names it or it fits; its values and their sources are already on file, so do not define it under materials again:\n${rows.join("\n")}` : "";
}

export async function planBuild({ brief, answers = [], previous = null, chat, lookup, timeoutMs = PLANNER_TIMEOUT_MS, findings = null, budgetMs = null, savedMaterials = null }) {
  const text = [brief, ...answers.map((a) => `${a.ask ? `${a.ask} → ` : ""}${a.answer}`)].join("\n");
  if (!String(brief || "").trim()) return plannerFailure("empty_brief", "Tell me what to build, with its sizes and units.");
  // Brains off and the design is novel (known families never reach here):
  // honest and fast, with the phrasings that build without a model.
  if (typeof chat !== "function") return plannerFailure("no_model", "I need my language model to plan a new design, and I can't reach it right now, so nothing was built. Try again in a minute, or state a known design in full.");
  const boundMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : PLANNER_TIMEOUT_MS;
  const endAt = budgetMs > 0 ? Date.now() + budgetMs : Infinity;
  const families = selectFamilies(text);
  const messages = [
    { role: "system", content: `${SYSTEM}\n\n# What ConKay can check\n\n${catalogueText(families)}\n\n${composeCatalogueText()}` },
    { role: "user", content: [
      `Build: ${brief}`,
      answers.length ? `The person answered:\n${answers.map((a) => `- ${a.ask ? `${a.ask}: ` : ""}${a.answer}`).join("\n")}` : "",
      // whole, never cut: a car's plan is far longer than the 6,000 characters this used to keep
      previous ? `Your previous plan (${findings ? "revise it" : "revise it with the answers"}; keep what still holds):\n${JSON.stringify(previous).slice(0, MAX_PREVIOUS_CHARS)}` : "",
      findings || "",
      savedMaterialsText(savedMaterials),
    ].filter(Boolean).join("\n\n") },
  ];
  const sources = [];
  let attempts = 0;
  let lookedUp = false;
  let plan = null;
  let lastErrors = [];
  let lastReply = null;
  let lastWasFormat = false;
  let chatRetried = false;
  // One initial call, the lookup round, the repair rounds, and the one
  // transient-failure retry — each individually bounded by boundMs.
  while (attempts < 1 + MAX_REPAIRS + 2) {
    if (Date.now() >= endAt) break;
    attempts += 1;
    const r = await chatBounded(chat, messages, Math.min(boundMs, endAt - Date.now()));
    if (!r?.ok) {
      const failure = classifyPlannerFailure(r);
      // Retry exactly once, with the failure fed back, when retrying can
      // help. Budget and no-model are terminal: no second spend, no wait.
      if (!failure.terminal && !chatRetried) {
        chatRetried = true;
        messages.push({ role: "user", content: `The previous planning call failed (${failure.detail}). Reply with only the one JSON object described, with no other text before or after it, quantities as strings with units.` });
        continue;
      }
      return plannerFailure(failure.code, failure.message, { detail: failure.detail, attempts, sources });
    }
    // A whole design graph is long. When the reply was cut off mid-object,
    // ask for the rest and join it on, instead of starting over and being
    // cut off at the same place again.
    let replyText = String(r.text || "");
    for (let more = 0; more < MAX_CONTINUATIONS && !extractJson(replyText) && looksTruncated(replyText); more++) {
      const cont = await chatBounded(chat, [...messages,
        { role: "assistant", content: replyText.slice(-MAX_REPLY_CHARS) },
        { role: "user", content: "Your reply was cut off. Continue exactly where it stopped: no repetition, no other text." }],
        Math.max(1, Math.min(boundMs, endAt - Date.now())));
      if (!cont?.ok || !cont.text) break;
      replyText += stripThinking(cont.text).replace(/^\s*```(?:json)?\s*/i, "");
    }
    plan = extractJson(replyText);
    messages.push({ role: "assistant", content: replyText.slice(0, MAX_REPLY_CHARS) });
    if (!plan) {
      lastReply = replyText;
      lastWasFormat = true;
      messages.push({ role: "user", content: "That was not one JSON object. Reply with only the JSON object described, with no other text before or after it." });
      lastErrors = [looksTruncated(replyText) ? "reply was cut off before the JSON closed" : "reply was not JSON"];
      if (attempts > MAX_REPAIRS) break;
      continue;
    }
    // Textbook lookups once: run them, hand the passages back, let the model place the values.
    const asks = Array.isArray(plan.lookups) ? plan.lookups.filter((l) => l?.query).slice(0, MAX_LOOKUPS) : [];
    if (asks.length && !lookedUp && typeof lookup === "function") {
      lookedUp = true;
      // Independent lookups run in parallel, bounded by the remaining
      // budget; results keep ask order and per-lookup error honesty.
      const lookupBounded = async (l) => {
        const left = endAt - Date.now();
        if (left <= 0) return { ok: false, error: "deadline exceeded before lookup" };
        let timer = null;
        try {
          return await Promise.race([
            Promise.resolve().then(() => lookup(String(l.query))),
            new Promise((resolve) => { timer = setTimeout(
              () => resolve({ ok: false, error: "lookup timed out at deadline" }),
              Math.min(left, 30000)); }),
          ]);
        } catch (e) { return { ok: false, error: e.message }; }
        finally { if (timer) clearTimeout(timer); }
      };
      const results = await Promise.all(asks.map(lookupBounded));
      const found = [];
      asks.forEach((l, i) => {
        const res = results[i];
        const hits = res?.ok ? (res.results || []).slice(0, 2) : [];
        for (const h of hits) sources.push({ for: l.for || l.query, query: l.query, book: h.book, section: h.section, url: h.url, passage: String(h.passage || "").slice(0, 600) });
        found.push(hits.length
          ? `For "${l.for || l.query}" (searched "${l.query}"):\n${hits.map((h) => `[${h.book}, ${h.section}] ${String(h.passage || "").slice(0, 600)}`).join("\n")}`
          : `For "${l.for || l.query}": nothing found${res?.error ? ` (${res.error})` : ""}. Ask the person or leave the value out; do not guess it.`);
      });
      messages.push({ role: "user", content: `Textbook passages:\n\n${found.join("\n\n")}\n\nUse the values these passages state, cited as "<book>, <section>". Reply with the full revised JSON object, lookups empty.` });
      continue;
    }
    // Validate before compile: bare/absurd dimensions and unknown materials
    // are named per field and fed to the same repair retry as compiler errors.
    if (savedMaterials) plan.ir = withSavedMaterials(plan.ir, savedMaterials).ir;
    const validationErrors = validatePlannerIr(plan.ir);
    const checked = validationErrors.length
      ? { ok: false, errors: validationErrors, warnings: [] }
      : checkPlan(plan.ir);
    lastWasFormat = false;
    if (checked.ok) {
      return {
        ok: true, ir: checked.source, summary: String(plan.summary || "").slice(0, 400),
        questions: (Array.isArray(plan.questions) ? plan.questions : []).filter((q) => q?.ask).map((q) => ({ ask: String(q.ask), blocking: q.blocking === true, ...(q.default ? { default: String(q.default) } : {}) })).slice(0, 6),
        assumptions: (Array.isArray(plan.assumptions) ? plan.assumptions : []).map(String).slice(0, 20),
        sources, warnings: checked.warnings, attempts,
        ...(plan.blocker ? { blocker: String(plan.blocker).slice(0, 600) } : {}),
      };
    }
    lastErrors = checked.errors;
    if (attempts > MAX_REPAIRS) break;
    const fmt = formatIrErrors(checked.errors, checked.warnings || []);
    messages.push({ role: "user", content: `The compiler rejected the design graph:\n${checked.errors.slice(0, 12).map((e) => `- ${e}`).join("\n")}${fmt?.hints?.length ? `\nHints:\n${fmt.hints.map((h) => `- ${h}`).join("\n")}` : ""}\nFix these and reply with the full JSON object.` });
  }
  // The raw tail of the last unreadable reply goes to the server log (not to
  // the person) so the next "not JSON" failure can be diagnosed.
  if (lastReply) {
    try { console.warn("[conkay.build] plan reply unreadable", JSON.stringify({ errors: lastErrors, chars: lastReply.length, head: lastReply.slice(0, 300), tail: lastReply.slice(-300) })); } catch { /* logging only */ }
  }
  if (lastWasFormat) {
    return plannerFailure("planner_format",
      "My language model kept answering in a format I could not use (not the one JSON design object), so nothing was built. Try again, or state a known design in full.",
      { errors: lastErrors, attempts, sources });
  }
  return plannerFailure("plan_invalid",
    "I couldn't turn that into a design graph the solvers accept, so nothing was built.",
    { errors: lastErrors, attempts, sources });
}
