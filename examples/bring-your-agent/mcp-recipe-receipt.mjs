#!/usr/bin/env node
// Example 1 — an external agent runs a Concord tool and verifies the receipt.
//
// What this shows, end to end, with TEST data and no secrets:
//   1. Discover a deterministic calculation (the MCP `list_recipes` tool).
//   2. Run it (the MCP `run_recipe` tool): convert 2 kN to newtons.
//   3. Check the result's own verdicts: ok / passed / verified are
//      three different claims — execution, checks, independent recompute.
//   4. Verify the receipt. A recipe receipt ships with a SHA-256 digest
//      (tamper-evident, not signed). This example then runs that receipt
//      body through Concord's real Ed25519 signing layer
//      (server/lib/receipts/attest.js) with an EPHEMERAL TEST key
//      generated at runtime, and verifies the signature two ways,
//      including the offline verifier an outside agent would use.
//      A tampered copy must fail.
//
// Two ways to run it:
//   node examples/bring-your-agent/mcp-recipe-receipt.mjs
//     In-process: imports the exact functions the MCP tools dispatch to
//     (callMCPTool -> dispatchChatRecipe -> listRecipes/runRecipe in
//     server/lib/chat/tool-recipes/). No server, no network, no account.
//   CONCORD_MCP_URL=http://localhost:5050 CONCORD_TOKEN=<token> \
//     node examples/bring-your-agent/mcp-recipe-receipt.mjs
//     HTTP: POSTs { tool, args } to $CONCORD_MCP_URL/mcp/call, the
//     builtins surface from docs/MCP_SERVER.md. `run_recipe` requires
//     real authentication on that surface, hence the token. That route
//     returns an AuthGate envelope {ok, decision, reason_code, …,
//     result} — the tool's own result is nested under `result`, and a
//     non-ALLOW decision means the tool never ran. The receipt steps
//     below then run locally on the unwrapped result.
//
// Money: nothing here buys, sells, or pays out. Money is off.

import { pathToFileURL } from "node:url";
import { listRecipes, runRecipe } from "../../server/lib/chat/tool-recipes/index.js";
import { canonicalJson, sha256Hex } from "../../server/lib/receipts/attest.js";
import {
  signWithEphemeralTestKey,
  verifySignedReceipt,
  tamperReceipt,
} from "./receipt-test-kit.mjs";

async function callToolHttp(baseUrl, tool, args) {
  const headers = { "content-type": "application/json" };
  if (process.env.CONCORD_TOKEN) headers.authorization = `Bearer ${process.env.CONCORD_TOKEN}`;
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/mcp/call`, {
    method: "POST",
    headers,
    body: JSON.stringify({ tool, args }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    const detail = body?.reason || body?.error;
    throw new Error(`POST /mcp/call ${tool} -> HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  // AuthGate envelope (server/lib/auth-gate/dispatch.js): only an ALLOW
  // decision executed the tool. DENY/ESCALATE/DEFER come back as HTTP
  // 200 with no `result` — say so plainly instead of reading the
  // envelope as an empty tool result.
  if (body.decision && body.decision !== "ALLOW") {
    throw new Error(
      `POST /mcp/call ${tool} not executed: AuthGate decision=${body.decision}` +
      ` reason_code=${body.reason_code || "unknown"}`,
    );
  }
  if (!body.result || typeof body.result !== "object") {
    const detail = body.error || body.reason_code;
    throw new Error(
      `POST /mcp/call ${tool} returned no tool result in the AuthGate envelope` +
      `${detail ? `: ${detail}` : ""}`,
    );
  }
  // Envelope `ok` and the nested tool `ok` are separate claims; the
  // caller checks the tool's own verdicts on the unwrapped result.
  return body.result;
}

export async function runExample({ baseUrl = process.env.CONCORD_MCP_URL || null } = {}) {
  const steps = [];

  // 1) Discover.
  let found;
  if (baseUrl) {
    const r = await callToolHttp(baseUrl, "list_recipes", { query: "unit conversion" });
    found = (r.recipes || []).map((x) => x.id);
  } else {
    found = listRecipes("unit conversion").map((x) => x.id);
  }
  if (!found.includes("unit_conversion")) throw new Error(`unit_conversion not discovered: ${found}`);
  steps.push(`list_recipes "unit conversion" -> ${found.join(", ")}`);

  // 2) Run the tool call.
  const args = { recipe: "unit_conversion", inputs: { value: 2, from: "kN", to: "N" } };
  const run = baseUrl ? await callToolHttp(baseUrl, "run_recipe", args) : runRecipe(args.recipe, args.inputs);
  if (run.ok !== true) throw new Error(`run_recipe not ok: ${JSON.stringify(run).slice(0, 300)}`);
  steps.push(
    `run_recipe unit_conversion 2 kN -> ${run.result.value} ${run.result.unit}` +
    ` (ok=${run.ok} passed=${run.passed} verified=${run.verified})`,
  );
  if (run.result.value !== 2000 || run.result.unit !== "N") {
    throw new Error(`expected 2000 N, got ${JSON.stringify(run.result)}`);
  }

  // 3) The recipe receipt's digest: recompute it the way the recipe
  //    module built it (canonical JSON of the body minus generatedAt).
  const receipt = run.receipt;
  const { digest, ...receiptBody } = receipt;
  const recomputed = `sha256:${sha256Hex(Buffer.from(canonicalJson({ ...receiptBody, generatedAt: undefined })))}`;
  if (recomputed !== digest) throw new Error(`receipt digest mismatch: ${recomputed} != ${digest}`);
  steps.push(`recipe receipt digest verified: ${digest.slice(0, 23)}… (digest only — not a signature)`);

  // 4) Sign that receipt body with the real attestation layer under an
  //    ephemeral TEST key, then verify — and prove tampering fails.
  const { signed, publicKeys, keyId } = signWithEphemeralTestKey(receipt);
  const { server, offline } = verifySignedReceipt(signed, publicKeys);
  if (!server.valid || !offline.valid) {
    throw new Error(`signed receipt did not verify: server=${JSON.stringify(server)} offline=${JSON.stringify(offline)}`);
  }
  steps.push(`Ed25519 signed receipt verified (TEST key ${keyId}; server + offline verifier agree)`);

  const tampered = verifySignedReceipt(tamperReceipt(signed), publicKeys);
  if (tampered.server.valid || tampered.offline.valid) throw new Error("tampered receipt verified — that must never happen");
  steps.push(`tampered copy rejected (reason=${tampered.server.reason})`);

  return { steps, run, signed, publicKeys };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.env.CONCORD_MCP_URL ? `HTTP ${process.env.CONCORD_MCP_URL}` : "in-process (no server, no network)";
  console.log(`bring-your-agent example 1 — MCP recipe + receipt [${mode}]`);
  const { steps } = await runExample();
  for (const s of steps) console.log(`  ✓ ${s}`);
  console.log("done: tool ran, receipt verified, tamper rejected. TEST key only; money off.");
}
