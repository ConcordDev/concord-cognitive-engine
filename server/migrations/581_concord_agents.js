// migrations/581_concord_agents.js
// Concord Agents: hosted businesses served by one shared agent.
// Routing identity is the random business id; display names are
// labels only. Pairing codes / MCP secrets are stored hashed;
// branded channel tokens are stored sealed. Append-only.

import { ensureAgentTables } from "../lib/concord-agents.js";

export function up(db) {
  ensureAgentTables(db);
}

export function down() {
  // Business/agent history; not dropped on rollback.
}
