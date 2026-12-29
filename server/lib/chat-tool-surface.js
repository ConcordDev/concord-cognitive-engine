// Chat tool surface — what /api/chat/tools reports, and how chat.respond
// runs web_search.
//
// Two paths inject tools, and they are not the same set:
//   • chat.respond (/api/chat, /api/chat/stream) injects the public tools in
//     its system prompt (plus two operator tools) whenever
//     STATE.__chicken3.toolsEnabled !== false. It then sets the session's
//     toolsOptIn itself. Session opt-in is not a precondition.
//   • chat_agent.do (lib/chat-agent.js runAgentLoop) always injects the
//     executeToolCall switch (~19 tools). It does not read toolsEnabled
//     or toolsOptIn.
//
// web_search on the chat path used to call tools.web_search, which wraps
// the fetch in governedCall. That gate rejects every call once the DTU
// count crosses 1,000 (see the PR note on inLatticeReality). The agent
// loop already calls expert_mode.web_search. Chat does the same here.

import { privateDtuHiddenFrom, viewerIdFromCtx } from "./dtu-read-access.js";

// Names chat.respond actually writes into _toolSystemPrompt. operatorOnly
// tools are appended only when isOperator(ctx) is true.
export const CHAT_RESPOND_TOOLS = Object.freeze([
  {
    name: "web_search",
    description: "Search the web for current information.",
    params: { query: { type: "string", required: true, description: "Search query" } },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "run_compute",
    description: "Run a physics, chemistry, math, quantum, or engineering calculation.",
    params: {
      key: { type: "string", required: true, description: "module.function, e.g. chemistry.balanceReaction" },
      input: { type: "object", required: false, description: "Function arguments" },
    },
    requiresOptIn: false,
    operatorOnly: false,
  },
  {
    name: "dtu_search",
    description: "Search the knowledge base (DTUs) the user can see. Read-only; the only source of DTU ids and titles you may cite.",
    params: {
      query: { type: "string", required: true, description: "Search terms" },
      limit: { type: "number", required: false, description: "Max results (default 8, up to 20)" },
    },
    requiresOptIn: false,
    operatorOnly: false,
  },
  {
    name: "get_live_data",
    description: "Read-only live data with source, timestamp and licence: kind compound (PubChem: formula, molar mass, CAS, density/boiling/melting point), fx (ECB reference rates), or free public info: news headlines, US weather, air quality, recalls, country figures, earthquakes, disasters, Wikipedia, free books, security alerts, French open data. Cite the source.",
    params: {
      kind: { type: "string", required: true, description: "compound | fx | news | weather | air_quality | recalls | economy | earthquakes | disasters | encyclopedia | books | security_alerts" },
      name: { type: "string", required: false, description: "compound name (kind compound)" },
      property: { type: "string", required: false, description: "density | boiling_point | melting_point (kind compound)" },
      base: { type: "string", required: false, description: "base currency code (kind fx)" },
      symbols: { type: "array", required: false, description: "currency codes (kind fx)" },
      query: { type: "string", required: false, description: "what to look for (news, recalls, encyclopedia, books, security_alerts)" },
      category: { type: "string", required: false, description: "news: top | world | business | tech | science | health | politics | sports | entertainment" },
      place: { type: "string", required: false, description: "city (weather: US only; air_quality: anywhere; earthquakes: filter)" },
      zip: { type: "string", required: false, description: "5-digit US ZIP (weather, air_quality)" },
      type: { type: "string", required: false, description: "recalls: vehicle (with make, model, year) | food | product" },
      make: { type: "string", required: false, description: "vehicle make (recalls)" },
      model: { type: "string", required: false, description: "vehicle model (recalls)" },
      year: { type: "number", required: false, description: "vehicle model year (recalls)" },
      country: { type: "string", required: false, description: "2 or 3 letter country code (economy)" },
      topic: { type: "string", required: false, description: "economy: population | gdp | gdp_per_person | gdp_growth | inflation | unemployment | life_expectancy | internet_users" },
      feed: { type: "string", required: false, description: "earthquakes: significant_week | all_day | 4.5_week | 2.5_day" },
      state: { type: "string", required: false, description: "US state code (disasters)" },
      severity: { type: "string", required: false, description: "security_alerts: LOW | MEDIUM | HIGH | CRITICAL" },
      limit: { type: "number", required: false, description: "how many results, up to 10" },
    },
    requiresOptIn: false,
    operatorOnly: false,
  },
  {
    name: "list_recipes",
    description: "Find tested engineering, unit conversion and reaction balancing recipes with required fields and units. Prefer a matching recipe to composing tools yourself.",
    params: { query: { type: "string", required: false, description: "What you want to do, in words" } },
    requiresOptIn: false,
    operatorOnly: false,
  },
  {
    name: "run_recipe",
    description: "Run a recipe deterministically in SI and get its result, pass/fail checks and receipt.",
    params: {
      recipe: { type: "string", required: true, description: "Recipe id from list_recipes" },
      inputs: { type: "object", required: true, description: "The recipe's inputs (SI numbers, or quantities like \"60 mm\")" },
    },
    requiresOptIn: false,
    operatorOnly: false,
  },
  {
    name: "browse_url",
    description: "Fetch and read a public web page.",
    params: {
      url: { type: "string", required: true, description: "Full http(s) URL" },
      selector: { type: "string", required: false, description: "Optional CSS selector" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "create_dtu",
    description: "Create a DTU from the conversation.",
    params: {
      title: { type: "string", required: true, description: "DTU title" },
      summary: { type: "string", required: false, description: "Brief summary" },
      tags: { type: "array", required: false, description: "Tags" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "run_lens_action",
    description: "Invoke a lens domain action.",
    params: {
      domain: { type: "string", required: true, description: "Lens domain" },
      action: { type: "string", required: true, description: "Action name" },
      params: { type: "object", required: false, description: "Action parameters" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "list_lens_actions",
    description: "List real action names and input fields for a lens domain.",
    params: {
      domain: { type: "string", required: true, description: "Lens domain" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "conkay_solver_list",
    description: "List ConKay solvers from the live Solver Registry.",
    params: {
      domain: { type: "string", required: false, description: "Optional physics domain filter" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "conkay_solve",
    description: "Run one ConKay solver against a Design IR.",
    params: {
      solver_id: { type: "string", required: true, description: "Solver id from conkay_solver_list" },
      ir: { type: "object", required: false, description: "Design IR" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "conkay_ir_schema",
    description: "Worked Design IR example and contract hints.",
    params: {},
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "conkay_compile_brief",
    description: "Compile a short design brief into Design IR. Does not invent missing sizes.",
    params: {
      brief: { type: "string", required: true, description: "Plain-language design brief" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "conkay_design",
    description: "Size or check an engineered part, or build a concept 3D assembly from a plain-language spec.",
    params: {
      text: { type: "string", required: true, description: "The design in words" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "generate_3d",
    description: "Free-form 3D model from a prompt or image. Not for engineered parts.",
    params: {
      prompt: { type: "string", required: false, description: "The object" },
      imageUrl: { type: "string", required: false, description: "Image to turn into a model" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "generate_image",
    description: "Generate an image on Concord's GPU.",
    params: {
      prompt: { type: "string", required: true, description: "Describe the image" },
      size: { type: "string", required: false, description: "e.g. 1024x1024" },
    },
    requiresOptIn: true,
    operatorOnly: false,
  },
  {
    name: "list_capabilities",
    description: "List Concord Runtime capabilities. Injected only for an operator.",
    params: { owner: { type: "string", required: false, description: "Optional owner filter" } },
    requiresOptIn: true,
    operatorOnly: true,
  },
  {
    name: "invoke_capability",
    description: "Run one Runtime capability through the governed envelope. Injected only for an operator.",
    params: {
      capability: { type: "string", required: true, description: "Capability name" },
      input: { type: "object", required: false, description: "Capability input" },
    },
    requiresOptIn: true,
    operatorOnly: true,
  },
]);

// executeToolCall's switch in lib/chat-agent.js. Pinned against that
// function's case labels by tests/chat-tool-surface.test.js.
export const AGENT_LOOP_TOOLS = Object.freeze([
  { name: "web_search", description: "Live web search via expert_mode.web_search.", params: { query: { type: "string", required: true } } },
  { name: "run_compute", description: "Deterministic compute module.function.", params: { key: { type: "string", required: true }, input: { type: "object", required: true } } },
  { name: "dtu_search", description: "Search the DTUs the user can see (read-only). Only ids returned here may be cited.", params: { query: { type: "string", required: true }, limit: { type: "number", required: false } } },
  { name: "get_live_data", description: "Live data with source, timestamp and licence (PubChem compounds, ECB fx rates, news, weather, recalls and other free public info). Signed-in users only.", params: { kind: { type: "string", required: true } } },
  { name: "list_recipes", description: "List tested multi-step recipes with their inputs.", params: { query: { type: "string", required: false } } },
  { name: "run_recipe", description: "Run a recipe deterministically in SI: result, checks, receipt.", params: { recipe: { type: "string", required: true }, inputs: { type: "object", required: true } } },
  { name: "conkay_build_edit", description: "Change listed values on the person's open ConKay build (any units) and re-run every check.", params: { buildId: { type: "string", required: true }, edits: { type: "array", required: true } } },
  { name: "conkay_build_uncertainty", description: "How sure the open ConKay build's checks are: Monte Carlo over cited material scatter, load scatter and size tolerance; probability each check is not met.", params: { buildId: { type: "string", required: true }, loadCoV: { type: "number" }, dimensionCoV: { type: "number" }, samples: { type: "number" } } },
  { name: "conkay_build_make", description: "How to make the open ConKay build: parts list, bars and cuts, files to print or cut, material cost, assembly order and a load test. Read-only.", params: { buildId: { type: "string", required: true } } },
  { name: "conkay_materials", description: "List, save or delete the person's own saved materials (each value with its source), usable by id in any of their ConKay builds.", params: { action: { type: "string" }, id: { type: "string" }, label: { type: "string" }, category: { type: "string" }, source: { type: "string" }, values: { type: "object" } } },
  { name: "conkay_build_measured", description: "Compare what the person measured on the real build with what the open ConKay build predicted, and find what would explain a difference; or, once they pick a cause, correct the design.", params: { buildId: { type: "string", required: true }, quantity: { type: "string" }, value: { type: "string" }, share: { type: "number" }, measurementId: { type: "string" }, cause: { type: "number" } } },
  { name: "conkay_build_size", description: "Size the open ConKay build: the lightest design where every check passes, varying the named sizes within bounds or stock sizes.", params: { buildId: { type: "string", required: true }, variables: { type: "array", required: true } } },
  { name: "conkay_build", description: "ConKay build: Kay plans any physical design as parts with every applicable solver check; reports checked, failed and not-checked items in the person's units.", params: { brief: { type: "string", required: true }, answers: { type: "array", required: false } } },
  { name: "conkay_design", description: "ConKay sizing check: hand calc + FEA + safety-factor pass/fail from a plain-language spec.", params: { text: { type: "string", required: true } } },
  { name: "conkay_solve", description: "Run one ConKay solver against a Design IR (MCP bridge).", params: { solver_id: { type: "string", required: true }, ir: { type: "object", required: false } } },
  { name: "conkay_solver_list", description: "List ConKay solvers (MCP bridge).", params: { domain: { type: "string", required: false } } },
  { name: "conkay_engine_list", description: "List ConKay external engines (MCP bridge).", params: {} },
  { name: "conkay_ir_schema", description: "Worked Design IR example + contract hints (MCP bridge).", params: {} },
  { name: "conkay_compile_brief", description: "Compile a short design brief into Design IR (MCP bridge). Missing sizes stay missing.", params: { brief: { type: "string", required: false }, text: { type: "string", required: false } } },
  { name: "run_python", description: "Python in the isolated Pyodide worker.", params: { code: { type: "string", required: true } } },
  { name: "browse_url", description: "Fetch and read a web page.", params: { url: { type: "string", required: true } } },
  { name: "run_lens_action", description: "Invoke a registered lens action.", params: { domain: { type: "string", required: true }, action: { type: "string", required: true } } },
  { name: "list_lens_actions", description: "List real action names for a domain.", params: { domain: { type: "string", required: true } } },
  { name: "textbook_lookup", description: "Look up a fact or explanation in OpenStax open textbooks (CC BY).", params: { query: { type: "string", required: true }, book: { type: "string", required: false } } },
  { name: "find_lens_actions", description: "Search every lens action across all domains by intent.", params: { query: { type: "string", required: true } } },
  { name: "create_dtu", description: "Mint a DTU from the conversation.", params: { title: { type: "string", required: true } } },
  { name: "create_document", description: "Write a downloadable pdf, md, json, csv, txt, or zip.", params: { title: { type: "string", required: true } } },
  { name: "export_dtu", description: "Export an existing DTU to a file.", params: { dtuId: { type: "string", required: true }, format: { type: "string", required: true } } },
  { name: "read_zip", description: "List or read an entry in a zip stored as a DTU.", params: { dtuId: { type: "string", required: true } } },
  { name: "expert_mode", description: "Cited answer over the corpus.", params: { query: { type: "string", required: true } } },
  { name: "generate_image", description: "Generate an image.", params: { prompt: { type: "string", required: true } } },
  { name: "art_draw", description: "Draw a picture onto a new Art lens canvas as editable vector layers (no GPU).", params: { subject: { type: "string", required: false }, style: { type: "string", required: false }, size: { type: "string", required: false }, shapes: { type: "array", required: false }, svg: { type: "string", required: false } } },
  { name: "generate_3d", description: "Free-form 3D model from a prompt or image, returned as a rotatable mesh.", params: { prompt: { type: "string", required: false }, imageUrl: { type: "string", required: false } } },
  { name: "start_long_task", description: "Hand a big multi-step job to a background job that posts its result back.", params: { goal: { type: "string", required: true } } },
  { name: "check_long_task", description: "Progress of the user's background jobs.", params: { jobId: { type: "string", required: false } } },
  { name: "mcp_connect", description: "Connect a remote HTTP MCP server.", params: { serverId: { type: "string", required: true }, url: { type: "string", required: true } } },
  { name: "mcp_call", description: "Call a tool on a connected MCP server.", params: { serverId: { type: "string", required: true }, toolName: { type: "string", required: true } } },
  { name: "mcp_list", description: "List tools on connected MCP servers.", params: {} },
  { name: "browser_act", description: "Click, fill, or screenshot a page.", params: { url: { type: "string", required: true }, actions: { type: "array", required: true } } },
  { name: "local_file", description: "Read, list, search or propose changes in a folder the user granted (browser session or paired Concord Local device). Proposals wait for the user's approval; nothing is written directly.", params: { op: { type: "string", required: false }, path: { type: "string", required: false }, query: { type: "string", required: false }, content: { type: "string", required: false }, workspaceName: { type: "string", required: false } } },
  { name: "run_authored_tool", description: "Run a human-approved authored tool.", params: { toolId: { type: "string", required: true } } },
  {
    name: "list_capabilities",
    description: "List Runtime capabilities. Non-operators see the public subset.",
    params: { owner: { type: "string", required: false } },
    operatorScoped: true,
    memberEffect: "public_capabilities_only",
  },
  {
    name: "invoke_capability",
    description: "Run a Runtime capability. Private capabilities return operator_only for a member.",
    params: { capability: { type: "string", required: true } },
    operatorScoped: true,
    memberEffect: "operator_only_for_private",
  },
]);

export const CHAT_COMPUTE_KEYS = Object.freeze([
  "chemistry.molecularAnalysis", "chemistry.balanceReaction", "chemistry.solutionChemistry", "chemistry.enthalpyOfReaction", "chemistry.gibbsFreeEnergy",
  "physics.beamDeflection", "physics.windLoad", "physics.momentOfInertia", "physics.heatTransfer", "physics.carnotEfficiency", "physics.idealGasLaw",
  "quantum.simulateCircuit", "quantum.analyzeCircuit", "quantum.measureCircuit", "quantum.circuitDepth",
  "engineering.columnBuckling", "engineering.steelColumnStrength", "engineering.weldStrength", "engineering.reinforcedConcreteWall", "engineering.voltageDrop", "engineering.heatLoadCalc",
  "statistics.linearRegression", "statistics.polynomialRegression", "statistics.pearsonCorrelation", "statistics.fitNormal", "statistics.hypothesisTest",
  "math.differentiate", "math.integrate", "math.solve", "math.simplify",
]);

const MAX_TOOL_RESULT_LEN = 12000;

/** Same predicate chat.respond uses before it injects the tool prompt. */
export function chatToolsInjected(toolsEnabled) {
  return toolsEnabled !== false;
}

function stamp(tool, available, path) {
  return {
    name: tool.name,
    description: tool.description,
    params: tool.params,
    available,
    path,
    ...(tool.requiresOptIn !== undefined ? { requiresOptIn: tool.requiresOptIn } : {}),
    ...(tool.operatorOnly ? { operatorOnly: true } : {}),
    ...(tool.operatorScoped ? { operatorScoped: true, memberEffect: tool.memberEffect } : {}),
  };
}

/**
 * Report for GET /api/chat/tools.
 * `available` is the chat path (the historical field). It follows
 * chat.respond's injection rule, not session opt-in.
 */
export function buildChatToolsReport({ toolsEnabled, sessionOptIn = false, operator = false } = {}) {
  const chatOn = chatToolsInjected(toolsEnabled);
  const chatTools = CHAT_RESPOND_TOOLS
    .filter((t) => !t.operatorOnly || operator)
    .map((t) => stamp(t, chatOn, "chat"));
  // The agent loop injects and dispatches this set unconditionally.
  const agentTools = AGENT_LOOP_TOOLS.map((t) => stamp(t, true, "agent"));

  return {
    available: chatOn,
    globalEnabled: Boolean(toolsEnabled),
    sessionOptIn: Boolean(sessionOptIn),
    sessionOptInGatesAvailability: false,
    tools: chatTools,
    computeKeys: CHAT_COMPUTE_KEYS,
    paths: {
      chat: {
        id: "chat.respond",
        routes: ["/api/chat", "/api/chat/stream"],
        available: chatOn,
        gatedBySessionOptIn: false,
        gatedByToolsEnabled: true,
        reason: chatOn
          ? "toolsEnabled is not false; chat.respond injects these tools and sets session toolsOptIn itself"
          : "STATE.__chicken3.toolsEnabled is false",
        tools: chatTools,
      },
      agent: {
        id: "chat_agent.do",
        available: true,
        gatedBySessionOptIn: false,
        gatedByToolsEnabled: false,
        reason: "runAgentLoop always injects its tool schema and dispatches executeToolCall; toolsEnabled and session opt-in are not consulted",
        tools: agentTools,
      },
    },
    usage: "Chat (/api/chat and /api/chat/stream) injects paths.chat.tools as [TOOL_CALL: {\"tool\",\"params\"}] markers when paths.chat.available. The agent loop injects paths.agent.tools and does not consult session opt-in.",
  };
}

/**
 * chat.respond web_search. Routes to expert_mode.web_search, matching
 * executeToolCall, and shapes hits as the numbered title/url/excerpt
 * block the chat grounding pass already cites.
 */
export async function dispatchChatWebSearch(runMacro, ctx, params = {}) {
  const query = String(params.query || params.q || "").trim();
  if (!query) return { tool: "web_search", ok: false, error: "query required" };
  let r;
  try {
    r = await runMacro("expert_mode", "web_search", {
      query,
      limit: Number(params.limit) || 5,
    }, ctx);
  } catch (e) {
    return { tool: "web_search", ok: false, error: String(e?.message || e) };
  }
  if (!r?.ok) {
    return { tool: "web_search", ok: false, error: r?.reason || r?.error || "web_search failed" };
  }
  const rows = Array.isArray(r.results) ? r.results : (Array.isArray(r.sources) ? r.sources : []);
  const text = rows.slice(0, 8).map((x, i) => {
    const title = String(x.title || x.name || "").replace(/\s+/g, " ").trim().slice(0, 160);
    const url = String(x.url || x.link || x.href || "").trim().slice(0, 400);
    const excerpt = String(x.snippet || x.description || x.text || x.content || "").replace(/\s+/g, " ").trim().slice(0, 280);
    return `${i + 1}. title: ${title}\n   url: ${url}\n   excerpt: ${excerpt || "(no excerpt)"}`;
  }).join("\n");
  return {
    tool: "web_search",
    ok: true,
    query,
    source: "expert_mode.web_search",
    result: text.slice(0, MAX_TOOL_RESULT_LEN),
  };
}

/**
 * chat dtu_search. Wraps the dtu.search macro, which applies the same
 * per-viewer visibility as GET /api/dtus (private/user-scoped DTUs are
 * owner-only). Each hit is checked again against the by-id read gate, so a
 * private DTU of someone else cannot reach the model even if the macro's
 * filter changes. Returns a short projection, never full content.
 */
export async function dispatchChatDtuSearch(runMacro, ctx, params = {}) {
  const query = String(params.query || params.q || params.text || "").trim().slice(0, 300);
  if (!query) return { tool: "dtu_search", ok: false, error: "query required" };
  const limit = Math.min(20, Math.max(1, Number(params.limit) || 8));
  const viewer = viewerIdFromCtx(ctx);
  let r;
  try {
    r = await runMacro("dtu", "search", { q: query, limit: limit * 3 }, ctx);
  } catch (e) {
    return { tool: "dtu_search", ok: false, error: String(e?.message || e) };
  }
  if (!r?.ok) return { tool: "dtu_search", ok: false, error: r?.error || r?.reason || "dtu_search failed" };
  const rows = Array.isArray(r.dtus) ? r.dtus : [];
  const dtus = rows
    .filter((d) => d && typeof d.id === "string" && !privateDtuHiddenFrom(d, viewer))
    .slice(0, limit)
    .map((d) => ({
      id: d.id,
      title: String(d.title || "").replace(/\s+/g, " ").trim().slice(0, 160),
      snippet: String(d.cretiHuman || d.human?.summary || d.summary || (typeof d.creti === "string" ? d.creti : "") || d.content || "")
        .replace(/\s+/g, " ").trim().slice(0, 240),
      ...(Array.isArray(d.tags) && d.tags.length ? { tags: d.tags.slice(0, 6).map(String) } : {}),
    }));
  // An id-shaped query ("DTU-48213") that no hit carries is a miss, even when fuzzy text matches came back.
  const idTokens = [...new Set(query.match(/\bDTU[-_ ]?[A-Za-z0-9]*\d[A-Za-z0-9]*\b/gi) || [])];
  const norm = (x) => String(x).toLowerCase().replace(/[-_ ]/g, "");
  const missingIds = idTokens.filter((tok) => !dtus.some((d) => norm(d.id) === norm(tok)));
  const note = missingIds.length
    ? `No DTU has the id ${missingIds.join(", ")}. Say that plainly; do not describe or cite any of the other results as that DTU.`
    : dtus.length ? "Cite only the ids and titles listed here." : "No DTU matched. Say so; do not invent DTU titles or ids.";
  // The total is a SEARCH-HIT count: matches across the whole searchable
  // corpus, sliced to the result limit (default 8). It is not the user's
  // owned DTU total and must never be quoted as one — Review 4's A19
  // successor (2026-10-30) is exactly that failure: the analyst answered
  // "You have 8 DTUs" from this total, where 8 was the default limit and
  // the account's grounded Total DTUs fact was 1. The label rides in the
  // result the model reads (totalKind + the scope sentence), not only in
  // this comment.
  const scopeNote =
    "total counts search hits across the searchable corpus, sliced to the result limit — it is NOT the user's owned DTU total; never quote it as how many DTUs the user has (owned totals come from the account's grounded facts).";
  return {
    tool: "dtu_search", ok: true, query, total: dtus.length, totalKind: "search_hits", dtus,
    ...(missingIds.length ? { exactIdMatch: false, missingIds } : {}),
    note: `${note} ${scopeNote}`,
  };
}

/** chat list_recipes / run_recipe: pure, deterministic, SI. */
export async function dispatchChatRecipe(tool, params = {}) {
  const { listRecipes, runRecipe } = await import("./chat/tool-recipes/index.js");
  if (tool === "list_recipes") {
    const recipes = listRecipes(String(params.query || params.q || ""));
    return { tool, ok: true, total: recipes.length, recipes, note: recipes.length ? "Pick one and call run_recipe with its inputs." : "No recipe matches; compose the tools directly." };
  }
  const r = runRecipe(params.recipe || params.id, params.inputs || params.input || {});
  return { tool, ...r, ok: r.ok === true };
}
