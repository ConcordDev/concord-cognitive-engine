#!/usr/bin/env node
// Tool-routing bench: measures whether the published MCP tool
// descriptions discriminate between tools, using the fixed requests
// in lib/tool-actions/routing-cases.js and a deterministic lexical
// router. No model is called. Exit code 1 when accuracy falls below
// the floor, so CI can hold the line; misses name the request, the
// expected tool, and what won instead — fix the description.
//
// Usage: node scripts/tool-routing-bench.mjs [--brief] [--floor 0.8]

import { MCP_TOOLS } from "../lib/mcp-tools.js";
import { ROUTING_CASES } from "../lib/tool-actions/routing-cases.js";
import { runRoutingBench } from "../lib/tool-actions/tool-budget.js";

const args = process.argv.slice(2);
const brief = args.includes("--brief");
const floorIdx = args.indexOf("--floor");
const floor = floorIdx >= 0 ? Number(args[floorIdx + 1]) : 0.8;

const result = runRoutingBench(ROUTING_CASES, MCP_TOOLS, { brief });
console.log(
  `tool-routing bench (${brief ? "brief" : "full"} descriptions): `
  + `${result.hits}/${result.total} = ${(result.accuracy * 100).toFixed(1)}% (floor ${(floor * 100).toFixed(0)}%)`,
);
for (const miss of result.misses) {
  console.log(`  miss: "${miss.request}" expected ${miss.expected}, got ${miss.got}${miss.tied ? " (tied at top)" : ""}`);
}
process.exit(result.accuracy >= floor ? 0 : 1);
