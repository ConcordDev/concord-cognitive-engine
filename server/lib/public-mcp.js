// server/lib/public-mcp.js
//
// Public MCP servers Concord itself uses for free public information. This is
// NOT the user's own MCP connections (lib/mcp-bridge.js): the list is fixed
// here, each server is official, keyless and read-only, and only the named
// tools can be called. One short-lived connection per call; nothing about the
// user is sent. What comes back is outside text: data, never instructions.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { validateSafeFetchUrl } from "./ssrf-guard.js";

const TIMEOUT_MS = 15_000;

export const PUBLIC_MCP_SERVERS = Object.freeze({
  datagouv: Object.freeze({
    name: "data.gouv.fr (France's official open data)",
    url: "https://mcp.data.gouv.fr/mcp",
    docs: "https://github.com/datagouv/datagouv-mcp",
    tools: Object.freeze(["search_datasets", "get_dataset_info", "list_dataset_resources", "query_resource_data"]),
  }),
});

async function openClient(url) {
  const safe = await validateSafeFetchUrl(url);
  if (!safe.ok) throw new Error(safe.error || "address refused");
  const client = new Client({ name: "concord-public-info", version: "1.0.0" }, { capabilities: {} });
  // A redirect would leave the approved address, so it is refused.
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { redirect: "error" } }));
  return client;
}

/**
 * Call one approved read-only tool. -> { ok:true, text } | { ok:false, error }
 * @param {{open?:(url:string)=>Promise<any>, timeoutMs?:number}} [deps]
 */
export async function callPublicMcp(serverId, tool, args = {}, { open = openClient, timeoutMs = TIMEOUT_MS } = {}) {
  const server = Object.hasOwn(PUBLIC_MCP_SERVERS, serverId) ? PUBLIC_MCP_SERVERS[serverId] : null;
  if (!server) return { ok: false, error: "that server is not on Concord's approved list" };
  if (!server.tools.includes(tool)) return { ok: false, error: "that tool is not on Concord's approved list" };
  const close = (c) => { Promise.resolve().then(() => c?.close?.()).catch(() => { /* best effort */ }); };
  let timer; let gaveUp = false; let current = null;
  const once = async () => {
    const c = await open(server.url);
    current = c;
    try {
      if (gaveUp) throw new Error("too late");
      return await c.callTool({ name: tool, arguments: args });
    } finally { current = null; close(c); }
  };
  // Every approved tool only reads, so a dropped connection is tried once more.
  const call = once().catch((e) => { if (gaveUp) throw e; return once(); });
  call.catch(() => { /* a failure after the timeout is already reported */ });
  try {
    const r = await Promise.race([call, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs); })]);
    const text = (r?.content || []).filter((c) => c?.type === "text").map((c) => c.text || "").join("\n").trim();
    if (r?.isError) return { ok: false, error: text.slice(0, 300) || "the server reported an error" };
    return text ? { ok: true, text } : { ok: false, error: "the server returned nothing" };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally { gaveUp = true; clearTimeout(timer); if (current) close(current); }
}
