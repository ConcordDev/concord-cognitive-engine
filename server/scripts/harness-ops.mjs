// Operator diagnostics: never print account data, response bodies or bearer tokens.
import { randomBytes, createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { httpJson, login } from "../../scripts/chat-harness/lib.mjs";
import { MCP_READ_ONLY } from "../../scripts/chat-harness/cases.mjs";

export async function probeOAuth(base, headers, concurrency = 1) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error("concurrency must be 1–4");
  const meta = await httpJson(base, "GET", "/.well-known/oauth-authorization-server", {});
  if (meta.json?.issuer !== base || !meta.json?.code_challenge_methods_supported?.includes("S256")) throw new Error("invalid authorization metadata");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  // Consent flow: the harness client must be registered server-side in
  // CONCORD_MCP_OAUTH_CLIENTS with this exact loopback redirect_uri.
  const clientId = process.env.CONCORD_MCP_HARNESS_CLIENT_ID || "concord-harness";
  const redirectUri = process.env.CONCORD_MCP_HARNESS_REDIRECT_URI || "http://127.0.0.1:8765/cb";
  const params = {
    response_type: "code", client_id: clientId, redirect_uri: redirectUri,
    code_challenge_method: "S256", code_challenge: challenge, scope: "concord:read",
  };
  const consentRes = await fetch(`${base}/mcp/authorize?${new URLSearchParams(params)}`, { headers });
  const consentHtml = await consentRes.text();
  const consentToken = consentHtml.match(/name="consent_token" value="([^"]+)"/)?.[1];
  if (!consentRes.ok || !consentToken) throw new Error(`authorization failed (${consentRes.status})`);
  const approveRes = await fetch(`${base}/mcp/authorize`, {
    method: "POST", redirect: "manual",
    headers: { ...headers, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, decision: "approve", consent_token: consentToken }).toString(),
  });
  const code = new URL(approveRes.headers.get("location") || "http://invalid/").searchParams.get("code");
  if (!code) throw new Error(`authorization failed (${approveRes.status})`);
  const exchange = await httpJson(base, "POST", "/mcp/token", headers, {
    grant_type: "authorization_code", code, code_verifier: verifier,
    client_id: clientId, redirect_uri: redirectUri,
  });
  if (!exchange.json?.access_token) throw new Error(`token exchange failed (${exchange.status})`);
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${exchange.json.access_token}` } },
  });
  const client = new Client({ name: "concord-staging-check", version: "1" });
  const times = [];
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const name = "concord.recipes.run";
    if (!tools.some((t) => t.name === name)) throw new Error("missing recipe capability");
    for (let wave = 0; wave < 3; wave++) {
      const outcomes = await Promise.allSettled(Array.from({ length: concurrency }, async () => {
        const start = performance.now();
        const response = await client.callTool({ name, arguments: MCP_READ_ONLY.run_recipe });
        const data = JSON.parse(response.content[0].text);
        if (response.isError || !data.verified || !data.passed || data.result?.value !== 2000 || !data.receipt?.digest) throw new Error("conversion failed");
        times.push(Math.round(performance.now() - start));
      }));
      if (outcomes.some((r) => r.status !== "fulfilled")) throw new Error("invalid concurrent recipe result");
    }
    times.sort((a, b) => a - b);
    return { calls: times.length, concurrency, p50Ms: times[Math.ceil(times.length / 2) - 1], p95Ms: times[Math.ceil(times.length * 0.95) - 1] };
  } finally {
    try { if (transport.sessionId) await transport.terminateSession(); } finally { await client.close(); }
  }
}

async function main() {
  const [mode, base, account, option] = process.argv.slice(2);
  if (!account || !["dashboard", "staging"].includes(mode)) throw new Error("expected dashboard|staging ORIGIN ACCOUNT [all|1-4]");
  const url = new URL(base);
  if (url.origin !== base || (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname))) throw new Error("use an HTTPS origin or loopback");
  const { H, role } = await login(base, account);
  if (mode === "staging") {
    if (!role || ["owner", "admin", "founder", "sovereign"].includes(role.toLowerCase())) throw new Error("use a non-admin staging account");
    console.log(JSON.stringify(await probeOAuth(base, H, Number(option || 1))));
    return;
  }
  const scope = option === "all" ? "all" : "self";
  const { json } = await httpJson(base, "GET", `/api/cockpit/failures?scope=${scope}`, H);
  if (!json.ok || scope !== json.scope || !json.runs) throw new Error("dashboard unavailable for this scope");
  console.log(`${scope} · ${json.hours}h · ${json.total} tool calls${json.truncated ? " (capped)" : ""} · ${json.failed} failures`);
  console.table([json.runs]);
  console.table(json.byClass);
  console.table(json.byTool);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error("Harness check failed:", error.name, "Check the account, target, permissions and service logs.");
    process.exitCode = 1;
  });
}
