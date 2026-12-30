// A short, per-step tool menu (CKPT-06). At most MODEL_PROFILES[profile].maxMenu tools.
import { findLensActions } from "../chat-agent.js";
import { compileToolUniverse } from "../runtime/tool-universe-compiler.js";
import { MODEL_PROFILES } from "./model-caps.js";
import { getToolSpec } from "./tool-spec.js";
import { cockpitCatalog } from "../runtime/tool-catalog.js";
import { semanticCandidates } from "../inference/tool-picker.js";
import { cockpitFlag } from "./flags.js";
import { recipeForGoal } from "../chat/tool-recipes/index.js";
import { LANE_SURFACE, LANE_TOOL_SPECS } from "../concord-code/lane-tool-specs.js";
import { classifyToolAccess } from "../tool-actions/containment.js";
import { briefDescription } from "../tool-actions/tool-budget.js";

const LENS_INTENT_RE = /\b(lens|log|add|create|schedule|track|record|plan)\b/i;
const ALWAYS_LENS = new Set(["find_lens_actions", "list_lens_actions", "run_lens_action"]);

/**
 * @param {{ goal: string, runGoal?: string, declaredTool?: string|null, lensContext?: string|null,
 *           profile: string, lensActions?: Map<string,Function>, role?: string|null, exclude?: string[], allowTools?: string[] }} a
 * @returns {Promise<{ menu: Array<{id:string,description:string,inputSchema:object}>, reasons: Record<string,string> }>}
 */
export async function buildToolMenu(a) {
  const max = (MODEL_PROFILES[a.profile] || MODEL_PROFILES["marker-only"]).maxMenu;
  const exclude = new Set(a.exclude || []);
  const allow = Array.isArray(a.allowTools) ? new Set(a.allowTools) : null;
  const eligible = (id) => !exclude.has(id) && (!allow || allow.has(id));
  const ids = [];
  const reasons = {};
  const specs = new Map();
  const add = (id, why) => {
    if (!id || ids.includes(id) || !eligible(id)) return;
    let spec = specs.get(id);
    if (!spec) {
      spec = getToolSpec(id, { lensActions: a.lensActions, role: a.role, surface: a.surface });
      if (!spec) return;
      specs.set(id, spec);
    }
    // Containment: an unattended run is never offered a tool that acts.
    if (a.unattended === true && classifyToolAccess(id, spec) === "acting") return;
    ids.push(id);
    reasons[id] = why;
  };
  const goal = String(a.goal || "");

  // A Concord Code lane run sees only its lane tools (the tier gate still checks each call).
  if (a.surface === LANE_SURFACE) {
    if (a.declaredTool) add(a.declaredTool, "declared");
    for (const id of Object.keys(LANE_TOOL_SPECS)) add(id, "lane");
    return { menu: ids.map((id) => { const s = specs.get(id); return { id, description: s.description, brief: briefDescription(s.description), inputSchema: s.inputSchema }; }), reasons };
  }

  // 1-2. The step's own tool and its first fallback.
  if (a.declaredTool) {
    add(a.declaredTool, "declared");
    const d = getToolSpec(a.declaredTool, { lensActions: a.lensActions, role: a.role });
    if (d?.fallbacks?.[0]) add(d.fallbacks[0], "fallback");
  }
  const recipe = recipeForGoal(goal);
  if (recipe) {
    add("list_recipes", `recipe:${recipe}`);
    add("run_recipe", `recipe:${recipe}`);
  }
  // 3. Actions of the lens the person is in.
  if (a.lensContext && a.lensActions) {
    let n = 0;
    for (const h of await findLensActions(goal, a.lensActions, { limit: 12 })) {
      if (h.domain !== a.lensContext) continue;
      add(`lens:${h.domain}.${h.action}`, "lens");
      if (++n >= 3) break;
    }
  }
  // 4. Keyword matches over the agent tools.
  try {
    const handTools = cockpitCatalog(eligible);
    const compiled = compileToolUniverse(goal, { budget: 6, includeReflected: false, handTools });
    let n = 0;
    for (const t of compiled.tools || []) {
      if (t.score >= 3) { add(t.name, "keyword"); if (++n >= 3) break; }
    }
    if (ids.length < max && (a.embed || cockpitFlag("SEMANTIC"))) {
      for (const id of await semanticCandidates(goal, handTools, a.embed)) add(id, "semantic");
    }
  } catch { /* keyword scoring is best-effort */ }
  // 5. Lens search when the goal sounds like a lens task.
  if (a.lensActions && LENS_INTENT_RE.test(goal)) {
    let n = 0;
    for (const h of await findLensActions(goal, a.lensActions, { limit: 6 })) {
      add(`lens:${h.domain}.${h.action}`, "lens-search");
      if (++n >= 2) break;
    }
  }
  // 6. Defaults.
  if (ids.length < 3) { add("find_lens_actions", "default"); add("web_search", "default"); }
  if (allow) {
    for (const id of allow) {
      if (ids.length >= max) break;
      add(id, "agent");
    }
  }

  const cut = ids.slice(0, max);
  const menu = cut.map((id) => ({ id, description: specs.get(id).description, brief: briefDescription(specs.get(id).description), inputSchema: specs.get(id).inputSchema }));
  const kept = {};
  for (const id of cut) kept[id] = reasons[id];
  return { menu, reasons: kept };
}

/**
 * Narrow the prompt's full tool block to the menu. Returns null when fewer than
 * three tool entries would survive, so the caller keeps the full block.
 */
export function menuSchemaBlock(menu, fullBlock) {
  const keep = new Set([...menu.map((m) => m.id), ...ALWAYS_LENS]);
  const lines = String(fullBlock || "").split("\n");
  const entryRe = /^- ([a-z0-9_]+):/;
  const out = [];
  let inTools = false;
  let keepCurrent = false;
  let survivors = 0;
  for (const line of lines) {
    const m = entryRe.exec(line);
    if (m) {
      inTools = true;
      keepCurrent = keep.has(m[1]);
      if (keepCurrent) { out.push(line); survivors += 1; }
    } else if (!inTools) {
      out.push(line);
    } else if (/^\s/.test(line)) {
      if (keepCurrent) out.push(line);
    } else {
      // A non-indented, non-entry line after the entries is trailing prose: keep it.
      keepCurrent = false;
      out.push(line);
    }
  }
  return survivors < 3 ? null : out.join("\n");
}
