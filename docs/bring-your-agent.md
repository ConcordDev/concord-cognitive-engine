# Bring your agent — quickstart

Connect your own AI agent to Concord, run a tool, and verify the receipt
yourself. Two runnable examples, no account and no secrets needed for the
local path. Money is off: nothing here buys, sells, or pays out.

Time: under 5 minutes from a repo checkout. You need Node 20+.

## 1. Run a tool and verify its receipt (local, no server)

```bash
node examples/bring-your-agent/mcp-recipe-receipt.mjs
```

This discovers a deterministic calculation (`list_recipes`), runs it
(`run_recipe`: convert 2 kN → 2000 N), checks the three separate
verdicts — `ok` (it ran), `passed` (its checks passed), `verified` (an
independent recomputation agrees) — then verifies the receipt.

Receipt honesty, because it matters:

- A **recipe receipt** ships with a SHA-256 `digest`: tamper-evident,
  **not signed**. The digest identifies the calculation; it is not a
  signature.
- Concord's **signing layer** (`server/lib/receipts/attest.js`) adds an
  Ed25519 signature over the canonical receipt body. Calculation
  receipts from the engineering solvers are issued through it. The
  signing key is operator-configured (`CONCORD_RECEIPT_SIGNING_KEY`);
  with no key configured a receipt comes back unsigned with
  `reason: "no_signing_key"` — it never fakes a signature.
- The example signs the recipe receipt with an **ephemeral TEST key**
  generated at runtime (never written to disk) so you can watch the
  real signing and verification code run offline. That signature proves
  the mechanics, not Concord's production identity.

Verify any signed receipt yourself, offline, with the published keys:

```bash
node scripts/verify-receipt.mjs <receipt.json> https://concord-os.org/.well-known/concord-receipt-keys.json
```

Or paste it into the public verifier page at `/verify`. The example also
proves a tampered copy is rejected (`digest_mismatch`).

## 2. The bring-your-own-key shape (local TEST flow)

```bash
node examples/bring-your-agent/byok-test-flow.mjs
```

Concord lets you run your own model key per brain slot instead of the
platform brain. The example walks the local, checkable parts with a
**fake** test key and no network: the provider list the server actually
offers, the masked preview (the full key is never shown back), and
per-user encryption — a ciphertext made for one user does not open
under another user id. It then runs the same tool call and signed
receipt verification as example 1.

What the example does not do: call any provider. In the live product a
key is checked with one small real completion before anything is saved,
and a failed check saves nothing. Provider details, safety rules, and
the honest limits of what has been tested with real keys are in
[`docs/BYOK_PROVIDERS.md`](BYOK_PROVIDERS.md); rotation is in
[`docs/BYOK_KEY_ROTATION.md`](BYOK_KEY_ROTATION.md).

## 3. Connect a real MCP client

Concord is an MCP server. The full surface — endpoints, tool table,
which tools need auth, and the three name spaces that are **not**
interchangeable — is in [`docs/MCP_SERVER.md`](MCP_SERVER.md). The short
version:

Anonymous tools work without a token. For authenticated tools, sign in,
open **API keys**, create a read-only or read-and-write key, and copy the
configuration shown with the new secret. The secret is shown once.

Generic `.mcp.json`:

```json
{
  "mcpServers": {
    "concord": {
      "type": "http",
      "url": "https://concord-os.org/mcp",
      "headers": { "Authorization": "Bearer <redacted>" }
    }
  }
}
```

The catalogue is 22 tools: 10 anonymous read/compute tools (recipes
included) work without a token and save nothing; the rest require a
bearer token (`concord.event_timeline.recent`, `concord.dtu.create`,
the solver tools, and the operator tools). A solver result too large
to inline returns a summary with a signed, expiring download URL for
the full payload plus a receipt binding its digest.

Editor `mcp.json` uses `servers` instead of `mcpServers`; the API keys page
generates both forms for the current site origin. Read-only keys carry
`concord:read`. Read-and-write keys also carry `concord:write`. Rotate or
revoke a key from the same page; the old secret stops working immediately.
Editor setup is in [`docs/VSCODE_MCP_QUICKSTART.md`](VSCODE_MCP_QUICKSTART.md).

To run example 1 against a server instead of in-process:

```bash
CONCORD_MCP_URL=http://localhost:5050 CONCORD_TOKEN=<your token> \
  node examples/bring-your-agent/mcp-recipe-receipt.mjs
```

That posts to `/mcp/call`, which answers with an AuthGate envelope —
`{ok, decision, reason_code, …, result}` — not the bare tool result.
The tool's own output (recipes, verdicts, receipt) is nested under
`result`; a `decision` other than `ALLOW` means the tool never ran,
and the example says so instead of treating it as an empty result.
Envelope `ok` and the nested tool `ok` are separate claims: check both.

## Tests

```bash
node --test examples/bring-your-agent/bring-your-agent.test.mjs
```

Pins: discovery → run → digest → signed-receipt verification by both the
server verifier and the offline verifier; tampered receipts and unknown
keys are rejected; with no signing key configured the receipt is
honestly unsigned; HTTP mode is pinned against a stub server returning
the real `/mcp/call` AuthGate envelope, including an honest denial.

## What is not claimed here

- No user counts, revenue, uptime, or benchmark numbers. The public
  proof page (`/proof`) lists each claim with its basis in the code.
- Provider keys have not been called with a real key from this repo's
  tests (network is stubbed there) — see `docs/BYOK_PROVIDERS.md`.
- Buying, selling, and payouts are off until every surface is usable
  and trustworthy. An agent can compute and verify today; it cannot
  move money.
