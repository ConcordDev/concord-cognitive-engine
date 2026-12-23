// server/lib/chat/tool-recipes/index.js
//
// Registry + deterministic executor for chat tool recipes (see recipes.js).
//   listRecipes(query?)  -> the recipes that match, each with its input schema
//   runRecipe(id, inputs) -> { ok, recipe, steps, checks, passed, result, receipt }
// Inputs are validated and converted to SI first (numbers are SI; tagged values
// like "60 mm" or {value, unit} are converted). A recipe never invents a missing
// required input: it returns the missing names so the agent can ask or retry.

import { RECIPES } from "./recipes.js";
import { conversionPair, toSI } from "../compute-si.js";
import { independentRecompute, referenceMatch } from "./verify.js";
import { canonicalJson, sha256Hex } from "../../receipts/attest.js";

export const RECIPE_VERSION = "1.1.0";

const COMMON = new Set(["a", "an", "and", "or", "of", "the", "same", "give", "between", "through", "general", "number", "numbers"]);
const words = (s) => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !COMMON.has(w));

function schemaOf(r) {
  return Object.fromEntries(Object.entries(r.inputs).map(([k, d]) => [k, {
    required: !!d.required,
    ...(d.dim ? { unit: d.unit, accepts: "number in SI, or a quantity like \"60 mm\" / {value, unit}" } : { type: d.type }),
    description: d.desc,
  }]));
}

const catalog = RECIPES.map((recipe) => ({
  recipe, terms: new Set(words([recipe.id, recipe.title, ...recipe.keywords].join(" "))),
}));

function matches(query) {
  const q = new Set(words(query));
  const identifiers = new Set(String(query).toLowerCase().split(/[^a-z0-9_]+/));
  return catalog.map(({ recipe, terms }) => {
    const hits = [...q].filter((w) => terms.has(w) || (w.length >= 4 && w.endsWith("s") && terms.has(w.slice(0, -1))));
    const exact = identifiers.has(recipe.id);
    const phrase = recipe.keywords.some((term) => term.includes(" ") && String(query).toLowerCase().includes(term));
    return { recipe, hits, exact, score: hits.length + (exact ? 20 : 0) + (phrase ? 2 : 0) };
  }).filter((m) => m.score > 0).sort((a, b) => b.score - a.score);
}

// Discovery can be broad. Taking over a plan also needs a subject, not just
// an imperative such as "compare" or "size".
const GENERIC = new Set(["compare", "size", "balance", "convert", "flow", "pressure", "specific", "heat", "library"]);
// "Calculate reaction time" and "compare steel suppliers" share a word with a
// recipe but not its subject. Each recipe names what a real request also says:
// a measured quantity, or a term that only that calculation uses.
const QUANTITY = /\d\s*(?:kN|N|MN|kips?|lbf|lbs?|mm|cm|m|ft|in|inch(?:es)?|meters?|metres?|feet|kPa|MPa|GPa|bar|psi|Pa|L\/s|gpm|K|W)\b/i;
const SHOPPING = /\b(suppliers?|vendors?|contractors?|stores?|shops?|dealers?|manufacturers?|brands?|prices?|pricing|costs?|quotes?|buy|cheap(?:er|est)?|near me|stocks?|shares)\b/i;
const MATERIAL = /\b(steel|alumin(?:i)?um|concrete|titanium|copper|brass|iron|timber|wood)\b/ig;
const says = (terms) => (g) => QUANTITY.test(g) || terms.test(g);
const SUBJECT = {
  beam_sizing: says(/\b(span|deflection|bending|footbridge|girder|joist|load|structural|floor|roof|steel|concrete|timber)\b/i),
  column_buckling: says(/\b(buckling|euler|slenderness|strut|compression|axial|load|structural|steel|concrete|timber)\b/i),
  unit_conversion: (g) => /\b(convert|conversion|psi|mpa|inches|feet)\b/i.test(g),
  material_compare: (g) => /\b(compare|versus|vs|lighter|stiffer)\b/i.test(g) && !SHOPPING.test(g)
    && (/\b(lighter|stiffer|stiffness|strength|stronger|density|yield|modulus|weight|mechanical|specific)\b/i.test(g)
      || new Set((g.match(MATERIAL) || []).map((m) => m.toLowerCase())).size > 1),
  wall_conduction: says(/\b(heat|thermal|insulation|insulated|r-value|fourier)\b/i),
  pipe_flow: says(/\b(flow|pressure|reynolds|laminar|turbulent|darcy|friction|head loss)\b/i),
  pressure_vessel: says(/\b(pressure|hoop|thin-wall|boiler|stress)\b/i),
  reaction_balance: (g) => /[A-Za-z0-9)]\s*(?:->|→|=)\s*\d*\s*[A-Z]/.test(g)
    || /\b(chemical|stoichiometr\w*|molar mass(?:es)?|reactants?|balance (?:the |this |a )?(?:reaction|equation))\b/i.test(g),
};
export function recipeForGoal(goal) {
  const [top, next] = matches(goal);
  if (!top || top.score === next?.score) return null;
  if (top.exact && /\b(run|use|execute)\b/i.test(goal)) return top.recipe.id;
  if (!/\b(size|check|calculate|compute|compare|convert|balance|estimate|evaluate)\b/i.test(goal)) return null;
  if (top.recipe.id === "unit_conversion" && conversionPair(goal)) return top.recipe.id;
  if (!SUBJECT[top.recipe.id](goal)) return null;
  return top.hits.some((w) => !GENERIC.has(w) && !GENERIC.has(w.replace(/s$/, ""))) ? top.recipe.id : null;
}

// This is the model's input shape, not a replacement for runRecipe validation.
// Allow omissions so a constrained decoder isn't forced to invent missing numbers.
export function recipeCallSchema(id) {
  const recipe = RECIPES.find((r) => r.id === id);
  if (!recipe) return null;
  const properties = Object.fromEntries(Object.entries(recipe.inputs).map(([name, field]) => [name, {
    type: field.dim ? "string" : field.type,
    ...(field.type === "array" ? { items: { type: "string" } } : {}),
    description: `${field.desc}${field.dim ? `; copy the quantity with units (SI: ${field.unit})` : ""}. Omit if not given.`,
  }]));
  return {
    type: "object", additionalProperties: false, required: ["recipe", "inputs"],
    properties: {
      recipe: { type: "string", enum: [id] },
      inputs: { type: "object", additionalProperties: false, properties },
    },
  };
}

export function listRecipes(query = "") {
  const rows = String(query).trim() ? matches(query).map((m) => m.recipe) : RECIPES;
  return rows.map((r) => ({ id: r.id, title: r.title, inputs: schemaOf(r) }));
}

function numeric(v) {
  return typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
}

function resolveInputs(recipe, raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const values = {}; const missing = []; const bad = [];
  for (const [name, def] of Object.entries(recipe.inputs)) {
    const v = src[name];
    if (v === undefined || v === null || (typeof v === "string" && !v.trim())) { if (def.required) missing.push(name); continue; }
    if (def.dim) {
      const n = typeof v === "object" && (!Number.isFinite(numeric(v.value)) || typeof v.unit !== "string" || !v.unit.trim()) ? null : toSI(v, def.dim);
      if (!Number.isFinite(n) || !(n > 0)) bad.push(`${name} (expected a positive ${def.dim} in ${def.unit} or a unit-tagged value)`);
      else values[name] = n;
    } else if (def.type === "number") {
      const n = numeric(v);
      if (!Number.isFinite(n)) bad.push(`${name} (expected a number)`); else values[name] = n;
    } else if (def.type === "array") {
      if (Array.isArray(v) && v.length && v.every((x) => typeof x === "string" && x.trim())) values[name] = v.map((x) => x.trim());
      else bad.push(`${name} (expected a non-empty list of strings)`);
    } else if (typeof v === "string") values[name] = v.trim();
    else bad.push(`${name} (expected a string)`);
  }
  return { values, missing, bad };
}

export function runRecipe(id, rawInputs) {
  const recipe = RECIPES.find((r) => r.id === String(id || "").trim());
  if (!recipe) return { ok: false, error: `unknown recipe "${id}"`, recipes: listRecipes().map((r) => r.id) };
  const { values, missing, bad } = resolveInputs(recipe, rawInputs);
  if (missing.length || bad.length) {
    return { ok: false, recipe: recipe.id, missing, invalid: bad, error: [missing.length ? `missing: ${missing.join(", ")}` : null, bad.length ? `invalid: ${bad.join("; ")}` : null].filter(Boolean).join("; "), inputSchema: schemaOf(recipe) };
  }
  let out;
  try { out = recipe.run(values); } catch (e) { return { ok: false, recipe: recipe.id, error: `recipe failed: ${String(e?.message || e)}` }; }
  if (out.error) return { ok: false, recipe: recipe.id, error: out.error, steps: out.steps || [], inputSchema: schemaOf(recipe) };
  if (Object.values(out.result).some((v) => typeof v === "number" && !Number.isFinite(v))) {
    return { ok: false, recipe: recipe.id, error: "Non-finite calculation result; check input magnitudes and units.", inputSchema: schemaOf(recipe) };
  }
  // Verify against reality: recompute independently, and compare with the reference corpus when a case matches.
  const independent = independentRecompute(recipe.id, values, out.result);
  const reference = referenceMatch(recipe.id, values, out.result);
  const checks = [...out.checks, ...independent.map((c) => ({ ...c, name: `independent:${c.name}` }))];
  if (reference.matched) checks.push({ name: `reference:${reference.caseId}`, pass: reference.pass, detail: reference.pass ? `matches the textbook case (${reference.source})` : `disagrees with the textbook case: ${JSON.stringify(reference.mismatches)}` });
  const passed = checks.every((c) => c.pass);
  const verified = passed && independent.length > 0;
  const receipt = { recipe: recipe.id, version: RECIPE_VERSION, units: "SI", inputs: values, steps: out.steps, checks, verification: { independent, reference, verified }, result: out.result, passed, generatedAt: new Date().toISOString() };
  receipt.digest = `sha256:${sha256Hex(Buffer.from(canonicalJson({ ...receipt, generatedAt: undefined })))}`;
  const failed = checks.filter((c) => !c.pass).map((c) => c.name);
  return {
    ok: true,
    recipe: recipe.id,
    title: recipe.title,
    system: "SI",
    passed,
    verified,
    checks,
    result: out.result,
    steps: out.steps,
    receipt,
    note: failed.length
      ? `Failed checks: ${failed.join(", ")}. Say so plainly; do not report this as passing or verified.`
      : (verified ? "All checks passed and an independent recomputation agrees." : "All declared checks passed; no independent recomputation exists for this recipe."),
  };
}

export { RECIPES };
