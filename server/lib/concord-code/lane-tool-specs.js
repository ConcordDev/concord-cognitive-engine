// The tools a Concord Code lane run (cockpit surface `code_ticket`) may call.
// No imports: tool-spec.js and tool-menu.js read this, and lane-tools.js runs
// the tools. These specs exist only for code_ticket runs; any other run asking
// for one of these names gets "unknown tool".
//
// The tier menus (tier-policy.js) also name run_typecheck, request_device_test
// and request_device_suite. Those are NOT registered: Concord's server never
// runs member code, and a device test needs the member's browser, so a lane
// that asks for one is told the tool is not available.

const S = { type: "string" };
const spec = (title, description, required, properties, risk, timeoutMs) => ({
  title, description, inputSchema: { type: "object", additionalProperties: false, required, properties },
  outputSchema: null, risk, idempotent: true, aliases: [], fallbacks: [], timeoutMs, requiresScopes: [],
});

export const LANE_SURFACE = "code_ticket";

export const LANE_TOOL_SPECS = Object.freeze({
  read_file: spec("Read the ticket's files", "Read files of the ticket's Concord project, as saved now.",
    ["paths"], { paths: { type: "array", items: S } }, "read", 15000),
  search_repo: spec("Search the project", "Find lines containing some text in the ticket's Concord project.",
    ["query"], { query: S }, "read", 15000),
  // "compute", not "write": it records a proposed edit on the ticket. Nothing in the
  // project changes until the member takes the fix in.
  propose_patch: spec("Propose the fix", "Propose new contents for one file. Recorded on the ticket; the project is not changed.",
    ["path", "content"], { path: S, content: S, reason: S }, "compute", 15000),
});

export const isLaneTool = (id) => Object.prototype.hasOwnProperty.call(LANE_TOOL_SPECS, String(id || ""));

/** The spec of a lane tool for a code_ticket run, else null. */
export function laneToolSpec(id, surface) {
  return surface === LANE_SURFACE && isLaneTool(id) ? { id, ...LANE_TOOL_SPECS[id] } : null;
}
