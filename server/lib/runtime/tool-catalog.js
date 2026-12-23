// A projection, not a dispatch table. A name on one transport conveys no
// permission or schema guarantee on another.
import { buildChatToolsReport } from "../chat-tool-surface.js";
import { cockpitAgentToolIds, getToolSpec } from "../cockpit/tool-spec.js";
import { compileToolUniverse } from "./tool-universe-compiler.js";
import { getCapabilityDescriptor } from "./capability-registry.js";

export function cockpitCatalog(eligible = () => true) {
  return cockpitAgentToolIds().filter(eligible).map((id) => ({ ...getToolSpec(id), name: id }));
}

export function searchCatalog({ query, limit = 20, lensActions, builtins, sdk, toolsEnabled, operator = false }) {
  const report = buildChatToolsReport({ toolsEnabled, operator });
  const tools = new Map();
  const add = (surface, t, target) => {
    const name = `${surface}:${t.name}`;
    tools.set(name, { ...t, surface, name, target: target || t.name, aliases: [...(t.aliases || []), t.name] });
  };
  for (const surface of ["chat", "agent"]) {
    for (const t of report.paths[surface].tools) add(surface, t);
  }
  for (const t of cockpitCatalog()) add("cockpit", t);
  for (const t of builtins) add("builtin", t);
  for (const t of sdk) add("sdk", t, `${t.domain}.${t.macro}`);
  for (const name of lensActions.keys()) add("lens", { name, description: getCapabilityDescriptor(name)?.description });
  const ranked = compileToolUniverse(query, {
    budget: Math.max(1, Math.min(50, Number.parseInt(limit, 10) || 20)),
    minScore: 3, includeReflected: false, handTools: [...tools.values()],
  });
  return ranked.tools.map(({ name, score }) => {
    const entry = tools.get(name);
    const spec = entry.surface === "lens" ? getToolSpec(name, { lensActions }) : entry;
    const descriptor = ["lens", "sdk"].includes(entry.surface) ? getCapabilityDescriptor(entry.target) : null;
    return {
      name, surface: entry.surface, target: entry.target, score,
      description: descriptor?.description || spec?.description || null, risk: descriptor?.risk ?? spec?.risk ?? null,
      dependencies: descriptor?.dependencies ?? null, outputs: descriptor?.outputs ?? null,
      auth: entry.auth ?? (entry.requiresAuth === undefined ? null : entry.requiresAuth ? "real" : "anonymous"),
      available: entry.available ?? null, inputSchema: spec?.inputSchema ?? null, params: entry.params ?? null,
    };
  });
}
