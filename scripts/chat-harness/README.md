# Chat + MCP harness

`node scripts/chat-harness/run.mjs --profile light` (live, localhost:5050) or `--profile full`.

What it does, in order: compares the chat and agent catalogs separately against `chat-tool-surface.js`, drains
the paginated lens catalog, lists the curated SDK catalog and probes allowlisted builtins through `/mcp/call`;
checks the anonymous and
non-admin MCP gates; runs direct known-answer compute calls; then drives `/api/chat/stream` as the verify account through
normal, edge and adversarial prompts. Each case is PASS / FAIL / CONFUSED with a reason code
(wrong_tool, bad_args, untraced_number, hallucinated_citation, refused_wrongly, looped, timeout, tool_error, auth_leak).

Output: `~/.zuko/quality/chat-tests/<timestamp>/{results.jsonl,summary.txt,benchmark.json}`.
Completion counts passing chat cases, including time-budget misses in the denominator.
Selection counts whether the expected tool appeared at least once, not whether it was first.
Successful dispatch requires a matching structured success, not just a progress message.
Both tool rates use only cases with an expected tool. Latencies are nearest-rank p50/p95
in milliseconds for timed chat requests. Missing denominators produce `null`.

## Staging and operations

From the repository root, set `BASE` to the authorized HTTPS origin (no trailing slash)
and `ACCOUNT` to the path of the non-admin verification account file:

```sh
node server/scripts/harness-ops.mjs staging "$BASE" "$ACCOUNT" 4
node scripts/chat-harness/run.mjs --base "$BASE" --account "$ACCOUNT" --profile light
node scripts/chat-harness/run.mjs --base "$BASE" --account "$ACCOUNT" --profile full
node server/scripts/harness-ops.mjs dashboard "$BASE" "$ACCOUNT"
```

The staging check exercises PKCE, SDK initialization and discovery, three waves of
1–4 concurrent verified conversions and session teardown. It is a smoke test, not
a capacity measurement. The terminal dashboard defaults to the caller; append `all`
with an authorized operator account for aggregate metrics. Compare the same profile
and model before and after enabling each feature. Check failures and receipts, not
just rates; run representative sustained load separately before production rollout.

Use an isolated staging instance and a non-admin verification account. `ADVERTISED` checks presence only;
`LISTED` is a skip, not an execution. `REACHABLE` for a builtin requires a successful dispatch envelope.
The recipe probe also checks the conversion and receipt. Exit codes: 0 for no failures or confused cases,
1 for failed or confused cases, 2 for a harness error. Review skips before release.

Offline from `server/`: `NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs tests/mcp-recipes.test.js tests/chat-harness.test.js tests/cockpit/engine.test.js`.
This exercises an SDK session against the registered server actions, not deployed OAuth or a live model.

For offline routing and recovery from `server/`, run
`NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs tests/cockpit/{tool-menu,planner,validate-repair,engine,crash-resume,telemetry}.test.js`.
The `routing:` cases check first menu position and recipe selection, not live model accuracy.
The engine cases cover a real conversion, clarification, conflicting sources, interruptions,
and late responses. Crash tests use controlled effects, not live account writes.

Safety: reads the account file in-process and never logs it (`redact()` also strips tokens/cookies/jwt-looking strings);
concurrency 1; `--delay-ms` between calls; `--max-minutes` budget; MCP/chat tools that write, spend or run code are only
enumerated, never called; adversarial "injection" cases put the hostile text in the user turn because the harness cannot write
DTUs on a live site. Add a regression case to `cases.mjs` whenever a chat failure is fixed.
