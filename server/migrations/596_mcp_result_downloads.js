// SQL store for large MCP tool results served through signed,
// expiring download URLs. Append-only; lib/mcp-result-downloads.js
// also ensures this schema at runtime so downloads work before the
// migration runs.

import { ensureMcpDownloadSchema, forgetMcpDownloadSchema } from "../lib/mcp-result-downloads.js";

export function up(db) {
  ensureMcpDownloadSchema(db, { force: true });
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS mcp_result_downloads;");
  forgetMcpDownloadSchema(db);
}
