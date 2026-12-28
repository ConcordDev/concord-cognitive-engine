# Guardian — paid security/QA audits

Guardian runs client audits as **engagements** with a permission lock.
Nothing external is fetched until every gate below is satisfied, and the
lock is rechecked on every request and every redirect hop.

## Engagement lifecycle (server-enforced)

`scoped → authorized → scanning → verifying → reported → closed`
(`verifying → scanning` and `reported → verifying` are also allowed;
closing is allowed from any non-closed state. Everything else is refused,
and state is persisted in SQLite so it survives restarts.)

- **scoped** — client, title, exact-host scope (no wildcards), agreed
  window. External engagements must have a window.
- **authorized** — requires a recorded signed agreement (signer, date,
  document SHA-256) and, for external scope, verified proof of control:
  a DNS TXT record (`_concord-guardian.<host>`) or a well-known file
  (`/.well-known/concord-guardian.txt`) containing the issued token.
  Proof is **per host**: every scoped host needs its own token, issued
  bound to that engagement+host, expiring (72h), single-use, and only
  its hash is stored. Scope and pending-token checks run before any
  proof fetch, so an out-of-scope host causes zero egress.
- **scanning** — the only state in which external requests can be made,
  inside the window, with the stop switch off.
- **verifying** — findings are reproduced; only findings with repro steps
  and intact hashed evidence can become `verified`.
- **reported** — requires a generated report. Reports (HTML/MD/JSON)
  contain verified/fixed findings only, with an executive summary,
  scope, methodology, per-finding repro + evidence SHA-256 + fix, and
  limitations. Excluded (unverified/refuted/accepted-risk) findings are
  counted and disclosed by status in every format, never silently dropped.
- **closed** — terminal: every mutation (agreement, proof, stop switch,
  findings, files, reports) is refused, and mutations are state-gated
  throughout (e.g. findings only while scanning/verifying).

## Permission lock (every external request)

- Exact host match (a scoped `host:port` pins the port too); no wildcard
  or suffix matching. HTTPS required off-loopback.
- Non-destructive methods only: GET/HEAD/OPTIONS; POST only when the
  scope explicitly allows it; DELETE/PUT/PATCH always refused.
- Stop switch halts everything immediately: the engagement is re-read
  from the DB before every redirect hop (window rechecked against the
  live clock), and response bodies are streamed with a hard cap.
- Per-engagement rate limit (default 60/min, scope-capped at 600/min).
- Redirects are followed manually (max 5) with the full check re-run on
  each hop **before** fetching it — an out-of-scope redirect target is
  never fetched.

## Client separation

Every row (client, engagement, finding, file, report, audit entry)
carries `owner_user_id` + `client_id`, and every query is owner-scoped:
guessing another operator's ids returns not-found. Guardian macros are
operator-only at registration. The audit log is hash-chained and
append-only (SQL triggers refuse UPDATE/DELETE; appends are transactional
and the engagement row anchors the chain head hash + entry count, so
rewriting or truncating history breaks `guardian.audit_verify`).

## Macros

`guardian.status`, `client_create/list`, `engagement_create/get/list`,
`agreement_record`, `proof_issue`, `proof_verify`, `stop_switch`,
`transition`, `finding_add/list/verify/status`, `file_add/get`,
`report_generate/get`, `audit_verify/list`, `probe` (one guarded request
under the lock). Money is off; there are no billing macros.

## Practice audit + sample report

`node server/scripts/guardian-practice-audit.mjs` runs Concord's own
detectors locally/static (no external requests), ingests detector leads
as **unverified** (a detector flag is not a reproduced vulnerability, so
leads stay out of the report until reproduced), seeds the MCP findings
reproduced by fail-before tests and fixed in the same pass, and writes
the cleaned sample to `docs/guardian/sample-report.{md,html,json}`.

## Inbound MCP OAuth (operator config)

`GET /mcp/authorize` shows a consent screen; a code is minted only by the
consent POST (single-use CSRF token) and only for clients registered in
`CONCORD_MCP_OAUTH_CLIENTS` (JSON: client_id → exact `redirect_uris` +
scope allowlist). With no registry configured, authorize fails closed.
Session scopes are rebound from the token on every request, anonymous
`tools/list` is refused, and `initialize` is rate-limited per IP
(`CONCORD_MCP_INIT_RATE`, default 30/min).

## Before the first paying client (owner-owed)

- Any external service listing/offer text (reconcile the offer with
  this scope/lock before accepting work).
- Contract, insurance, and lawyer review. No client scanning before a
  signed agreement + proof of control — the lock enforces this in code,
  but the paperwork is still the operator's.
