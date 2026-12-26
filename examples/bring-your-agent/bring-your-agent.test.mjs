// Pins for the bring-your-agent examples. Run from the repo root:
//   node --test examples/bring-your-agent/bring-your-agent.test.mjs
// No network, no secrets: signing keys and the BYOK test secret are
// ephemeral, generated in-process by the examples themselves.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { runExample as runMcpExample } from "./mcp-recipe-receipt.mjs";
import { listRecipes, runRecipe } from "../../server/lib/chat/tool-recipes/index.js";
import { runExample as runByokExample } from "./byok-test-flow.mjs";
import { verifySignedReceipt, tamperReceipt } from "./receipt-test-kit.mjs";
import { attestReceipt, resetSigningKeyCache } from "../../server/lib/receipts/attest.js";

describe("example 1: MCP recipe + signed receipt (in-process)", () => {
  it("discovers, runs, and verifies end to end", async () => {
    const { run, signed, publicKeys } = await runMcpExample({ baseUrl: null });
    assert.equal(run.ok, true);
    assert.equal(run.passed, true);
    assert.equal(run.verified, true);
    assert.equal(run.result.value, 2000);
    assert.equal(run.result.unit, "N");
    assert.match(run.receipt.digest, /^sha256:[0-9a-f]{64}$/);
    const { server, offline } = verifySignedReceipt(signed, publicKeys);
    assert.equal(server.valid, true);
    assert.equal(offline.valid, true);
  });

  it("a tampered signed receipt fails both verifiers", async () => {
    const { signed, publicKeys } = await runMcpExample({ baseUrl: null });
    const { server, offline } = verifySignedReceipt(tamperReceipt(signed), publicKeys);
    assert.equal(server.valid, false);
    assert.equal(server.reason, "digest_mismatch");
    assert.equal(offline.valid, false);
  });

  it("an unknown keyId fails verification (no silent trust)", async () => {
    const { signed } = await runMcpExample({ baseUrl: null });
    const { server, offline } = verifySignedReceipt(signed, {});
    assert.equal(server.valid, false);
    assert.equal(server.reason, "unknown_key");
    assert.equal(offline.valid, false);
  });
});

// The real POST /mcp/call returns dispatchMCP's AuthGate envelope
// {ok, decision, reason_code, …, result: rawToolResult} — the tool result
// is nested, never top-level. This stub reproduces that exact shape
// (raw results built the way dispatchChatRecipe builds them) so HTTP
// mode cannot silently regress to reading the envelope as the result.
function authGateEnvelope(rawResult) {
  return {
    ok: rawResult?.ok !== false,
    decision: "ALLOW",
    reason_code: "allowed_and_verified",
    decision_id: "test-decision",
    gates_run: [],
    verification: { pass: true, reason_code: "no_verification_required" },
    result: rawResult,
    durationMs: 1,
    auth_gate_mode: "observe_only",
  };
}

async function withStubMcpServer(handler, fn) {
  const seen = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      seen.push({ url: req.url, authorization: req.headers.authorization || null, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(handler(body)));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`, seen);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("example 1: HTTP mode against the real /mcp/call envelope", () => {
  it("unwraps body.result from the AuthGate envelope end to end", async () => {
    const previousToken = process.env.CONCORD_TOKEN;
    process.env.CONCORD_TOKEN = "test-token-not-a-secret";
    try {
      await withStubMcpServer(
        ({ tool, args }) => {
          if (tool === "list_recipes") {
            const recipes = listRecipes(String(args.query || ""));
            return authGateEnvelope({ tool, ok: true, total: recipes.length, recipes });
          }
          const r = runRecipe(args.recipe, args.inputs);
          return authGateEnvelope({ tool, ...r, ok: r.ok === true });
        },
        async (baseUrl, seen) => {
          const { run, signed, publicKeys } = await runMcpExample({ baseUrl });
          assert.equal(run.ok, true);
          assert.equal(run.result.value, 2000);
          assert.equal(run.result.unit, "N");
          assert.match(run.receipt.digest, /^sha256:[0-9a-f]{64}$/);
          assert.equal(verifySignedReceipt(signed, publicKeys).server.valid, true);
          assert.deepEqual(seen.map((s) => s.body.tool), ["list_recipes", "run_recipe"]);
          assert.ok(seen.every((s) => s.url === "/mcp/call"));
          assert.ok(seen.every((s) => s.authorization === "Bearer test-token-not-a-secret"));
        },
      );
    } finally {
      if (previousToken === undefined) delete process.env.CONCORD_TOKEN;
      else process.env.CONCORD_TOKEN = previousToken;
    }
  });

  it("an AuthGate denial is reported as a denial, not as an empty result", async () => {
    await withStubMcpServer(
      () => ({
        ok: false,
        decision: "DENY",
        reason_code: "test_denial_reason",
        decision_id: "test-decision",
        gates_run: [],
        durationMs: 1,
        auth_gate_mode: "enforce",
      }),
      async (baseUrl) => {
        await assert.rejects(
          runMcpExample({ baseUrl }),
          /DENY.*test_denial_reason|test_denial_reason.*DENY/,
        );
      },
    );
  });
});

describe("example 2: BYOK-shaped local TEST flow", () => {
  it("lists providers, masks the fake key, and verifies a signed receipt", async () => {
    // Even with an operator secret already in env, the example must use
    // its own test secret and hand the env back untouched.
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "sentinel-operator-secret-must-not-be-used";
    let result;
    try {
      result = await runByokExample();
      assert.equal(process.env.JWT_SECRET, "sentinel-operator-secret-must-not-be-used");
    } finally {
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
    const { providerIds, preview, signed, publicKeys } = result;
    assert.ok(providerIds.length > 0);
    assert.ok(!preview.includes("FAKE"), `preview must not leak the key: ${preview}`);
    const { server, offline } = verifySignedReceipt(signed, publicKeys);
    assert.equal(server.valid, true);
    assert.equal(offline.valid, true);
  });
});

describe("honest unsigned state", () => {
  it("with no signing key configured, attestReceipt says so instead of faking a signature", () => {
    const previous = process.env.CONCORD_RECEIPT_SIGNING_KEY;
    const previousPath = process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH;
    delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
    delete process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH;
    resetSigningKeyCache();
    try {
      const receipt = attestReceipt({ recipe: "unit_conversion", result: { value: 2000, unit: "N" } });
      assert.equal(receipt.signature.signature, null);
      assert.equal(receipt.signature.reason, "no_signing_key");
      assert.match(receipt.signature.digest, /^[0-9a-f]{64}$/);
    } finally {
      if (previous !== undefined) process.env.CONCORD_RECEIPT_SIGNING_KEY = previous;
      if (previousPath !== undefined) process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH = previousPath;
      resetSigningKeyCache();
    }
  });
});
