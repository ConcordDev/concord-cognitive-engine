# Concord as an MCP server

Concord exposes a curated, **verified-compute** tool surface over the Model
Context Protocol so any MCP client (Claude Code, Claude Desktop, Cursor, Windsurf)
can reach for it. The wedge: *the substrate that verifies its own answers.*

For the user-facing install flow (VS Code extension + MCP client config), use
`docs/VSCODE_MCP_QUICKSTART.md`.

## Endpoint
- **Transport:** Streamable HTTP (JSON-RPC 2.0) at `POST/GET/DELETE /mcp`.
- **Discovery:** `tools/list` after `initialize`, or `GET /mcp/catalog` for the curated names and auth flags. `GET /.well-known/oauth-protected-resource` publishes the RFC 9728 metadata.
- **Auth:** anonymous read and compute tools work without a token (rate-limited per caller); write/personal tools require
  a Bearer token (OAuth 2.1 / RFC 9728 — the PRM doc names the authorization server).
- **Rate limit:** per caller, `CONCORD_MCP_RATE` calls/min (default 60).

## Tools

24 tools in total: 10 anonymous read/compute tools, plus 14 that require an
authenticated token (`concord.event_timeline.recent`, `concord.dtu.create`,
`concord.solver.list`, `concord.solver.solve`, and 10 operator provisioning
tools, which are not listed in the table below).
Anonymous calls save nothing: no DTU is minted, no billing/log row is
written, and `concord.verify` runs its deterministic citation check only
(the council judge and proof gate are signed-in features).

| Tool | What it does | Auth |
|---|---|---|
| `concord.verify` | Verify a claim against its cited DTUs — anonymous: deterministic citation floor only, saves nothing; signed-in adds the council judge | no |
| `concord.math` | Exact symbolic computation (CAS): simplify / differentiate / integrate | no |
| `concord.dtu.search` | Semantic search over the DTU corpus | no |
| `concord.expert_mode.answer` | Perplexity-style cited answer over the substrate | no |
| `concord.lens.discover` | Discover deterministic lens actions on the public allowlist | no |
| `concord.lens.run` | Run one allowlisted deterministic lens action (no model call, no writes; per-action parameter bounds apply) | no |
| `concord.receipt.verify` | Check a signed calculation receipt against the published public keys | no |
| `concord.event_timeline.recent` | Recent substrate events (actor ids stripped for non-admin callers) | **yes** |
| `concord.cross_world_effectiveness.explain` | Skill potency in a Concordia world | no |
| `concord.dtu.create` | Mint a DTU into the substrate | **yes** |
| `concord.recipes.list` | Find calculations and their input fields and units | no |
| `concord.recipes.run` | Compute a listed recipe and return its checks and receipt | no |
| `concord.solver.list` | List registered solvers with domain, fidelity, and screening flags | **yes** |
| `concord.solver.solve` | Run one solver against a design IR or saved design; envelopes carry signed calc receipts | **yes** |

## Large results

A tool result too large to inline comes back as a summary:
`{ok, truncated: true, preview, download: {url, expiresAt, sha256, bytes}, receipt}`.
The full payload is stored server-side and the download URL is signed
and expiring — fetch it to get the complete result as JSON, and check
its SHA-256 against `download.sha256`. The receipt binds that digest,
the byte count, the tool, and the expiry; it is signed when a receipt
signing key is configured and honestly unsigned (with the reason)
otherwise. Downloads require an authenticated caller: anonymous large
results stay truncated with no download. If downloads are not
configured on the server, the summary says so
(`download_unavailable`) instead of inventing a link.

Server operators enable downloads by setting
`CONCORD_MCP_DOWNLOAD_SECRET` to a high-entropy secret of at least 32
characters (for example, 32+ random bytes, hex- or base64-encoded);
shorter values are treated as not configured. It signs the download
URLs, so treat it like a credential: keep it in server environment
configuration only, and rotate it to invalidate every outstanding
download link at once.

The owner who minted a download can revoke it before it expires with
an authenticated `DELETE /api/mcp/downloads/<id>`; afterwards the
signed URL answers 404 like any other invalid link. Revoking someone
else's download (or an unknown id) answers the same 404.

## Choose one tool surface per call

| Surface | Discover | Invoke | Recipe names |
|---|---|---|---|
| Streamable HTTP | `tools/list` at `/mcp` | `tools/call` with `name` and `arguments` | `concord.recipes.list`, `concord.recipes.run` |
| Builtins | `GET /mcp/tools` | `POST /mcp/call` with `tool` and `args` | `list_recipes`, `run_recipe` |
| Lens actions | `POST /api/mcp/tools/list` (follow `nextCursor` as `cursor`) | `POST /api/mcp/tools/call` with `name` and `arguments` | `recipes.list`, `recipes.run` |

The names are not interchangeable. For builtins check both `ok` and the nested tool result.
For lens REST calls inspect `ok` and `result.isError`; for SDK calls inspect `isError`.
An HTTP 200 alone does not mean a tool ran successfully.

For example, list with `{"query":"unit conversion"}`, then run with
`{"recipe":"unit_conversion","inputs":{"value":2,"from":"kN","to":"N"}}`.
The result is 2000 N. `ok` means the calculation ran, `passed` means all checks
passed, and `verified` additionally requires an independent recomputation.
Missing or invalid fields should prompt clarification, not guessed inputs.
The recipe digest identifies the calculation; it is not a signature.

Cockpit plans bind `{"$ref":"s1.result.value"}` to the stored step ID at
materialization. Declare `s1` in `dependsOn`. Missing values block dispatch.
A failed recipe keeps the original inputs and verdict instead of retrying with
different numbers. Agent runs retain their selected tools across resume.
The menu applies the agent's tool list before ranking and truncation. Automatic
argument defaults use only completed dependencies with one unambiguous value;
use explicit references when multiple inputs share a name. The recipe template
binds canonical conversions such as `convert 125.5kN to N` without a model.
Other recipe calls can request missing fields and resume with the user's reply.
`verify_failed` in tool telemetry includes calculations that ran but failed checks.

An active tick renews its 90-second lease every 30 seconds, including during
long ConKay and 3D calls. Renewal does not extend the tool's timeout or let
a former owner reclaim the run. Pause lets the current successful tool finish
verification before stopping.
Cancellation prevents further dispatch, but cannot undo an external action
already in flight. Check its effect before requesting another run.
See the [harness](../scripts/chat-harness/README.md) for the release checks.

## Connect (Claude Desktop / Cursor)
```json
{
  "mcpServers": {
    "concord": { "url": "https://concord-os.org/mcp" }
  }
}
```

## Publish to the official MCP Registry
The registry hosts metadata for remote servers (URL config, no npm package).
`server/mcp-server.json` is the publishable manifest. Once a public URL is live and
the `org.concord-os` namespace is verified (DNS or GitHub):

```bash
# https://registry.modelcontextprotocol.io — preview
mcp-publisher login
mcp-publisher publish server/mcp-server.json
```

Also list in community registries (cursor.directory, mcpindex, smithery).

## Tool discovery and runtime operations

`GET /api/cockpit/capabilities?q=run_recipe&limit=20` is operator-only. Search
results distinguish chat, agent, cockpit, builtin, SDK and lens names (maximum
50). Missing schema, risk or auth metadata is unknown, not permission to run.
The transport still enforces its own authorization.

The following cockpit switches default off. Set each to `1` separately in staging
with cockpit runs enabled; unset it to stop using that policy for new decisions.

- `CONCORD_COCKPIT_SEMANTIC`: add embedding matches within the allowed menu.
  A 500 ms deadline falls back to lexical results.
- `CONCORD_COCKPIT_ADAPTIVE`: allow one same-risk, idempotent replacement per
  failed node, preserving dependencies and checks. Compute alternatives require
  a range check. Never substitute for a recipe or retry an uncertain write.
- `CONCORD_COCKPIT_WORKFLOWS`: look for matching goals and lens context in the
  caller's last 25 completed runs. Reuse checked read/compute plan structure,
  not stored arguments, approvals or outputs. Receipts are not necessarily signed.

Resumed runs expose earlier evidence IDs and field names within the context
budget. Mission `parallel_batch` accepts up to 50 tasks with at most eight
concurrent dispatches. `worker_execute` with `review: true` requires a second
local brain slot to accept the result. This is model review, not proof or a
guarantee of distinct model weights. Cloud review is not enabled.

`GET /api/cockpit/failures?hours=24` reports up to 50,000 recent tool events
and run totals for runs created in the window. Completion includes failed and
cancelled terminal runs in the denominator. USD estimates cover only priced
step calls with token data, not all inference or invoices. See the
[staging runbook](../scripts/chat-harness/README.md) for the terminal dashboard
and OAuth probe. Loopback SDK tests do not certify deployed login, proxies,
live model performance, public registry publication or capacity.
