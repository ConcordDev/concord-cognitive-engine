# Hosted client agents

One container per client, one private sidecar socket directory per
client. Identity comes from the socket, never from request payloads.
Customer-facing copy says "agent"; the directory and file names keep
their existing `client-bots` / `bot.py` spelling.

## Pieces

- `sidecar.py` — per-client AI/escalation sockets (backlog 128),
  monthly AI metering with budget + surge caps and fallback text,
  primary/fallback upstream keys (sidecar-only), persisted
  escalations with retry and delivered message-id recording.
  Optional env-configured operator hooks (off by default): an
  intake ticket per escalation and an ops-chat alert sender, each
  an argv command template run without a shell, with a timeout.
- `bot.py` — managed runtime: HTTP `/health` + `/chat` (binds
  `CLIENT_BOT_BIND`, default `0.0.0.0` in-container; compose
  publishes the port on host loopback only), optional per-agent
  token, answers only from the business profile (`PROFILE_PATH`,
  default `/data/profile.md`, for `BUSINESS_NAME`) with the last
  10 history turns as context, `ESCALATE` / human-request
  escalation with honest wording by delivered state (a follow-up
  is promised only when the sidecar reports `delivered`; ok but
  undelivered is queued wording, and upstream/budget/metering/
  empty-answer failures persist an `ai_unavailable` escalation
  before any follow-up wording, sharing one idempotency key so
  the same failure never escalates twice), per-agent
  history in `/data`, escalation outbox with retry, Telegram
  polling with persisted offset and repeated-auth-failure alert.
  No Telegram token = HTTP-only mode.
- `client_ops.py` — provision (managed compose on
  `client-bot-base:latest`, runtime atomically copied into the
  client's read-only `app/` mount, symlinked paths refused,
  label-watched, private socket mount),
  watch by label, backup (client data + escalations + intake,
  optional off-host copy command), setup-call booking (validated
  evening window, slot holds, no doubles), and the manual hosting
  ledger (records rate/paid-through/overdue; takes no payment).
- `Dockerfile` — generic `client-bot-base` runtime image
  (python slim, non-root uid 1000, `/health` healthcheck, stdlib
  only). Build it before provisioning:
  `docker build -t client-bot-base:latest scripts/client-bots`
- `watch-network.sh` — lists LAN devices (IPv4 and IPv6) and
  reports changes, excluding container interfaces (`docker0`,
  `docker_gwbridge`, `br-*`, `br0`, `virbr*`, `veth*`) and
  container address ranges (`172.16.0.0/12`, `10.240.0.0/14`).
  `filter` mode reads device lines on stdin (fixture/test mode).
  State writes are atomic; `--loop` takes a validated interval.
- `templates/daemon.json.example` — larger Docker address pools so
  one-network-per-client does not exhaust the default pools.

## Operator configuration (environment only, never committed)

- `CLIENT_BOT_CLIENTS` — comma-separated client ids for the sidecar
- `CLIENT_BOT_ROOT` / `CLIENT_BOT_STATE` — state directory (0700)
- `CLIENT_BOT_UPSTREAM_PRIMARY_URL/_KEY/_MODEL`,
  `CLIENT_BOT_UPSTREAM_FALLBACK_URL/_KEY/_MODEL`
- `CLIENT_BOT_BUDGET_CENTS` (default 500),
  `CLIENT_BOT_SURGE_CENTS` (default 300),
  `CLIENT_BOT_SURGE_ENABLED=1` to allow surge spend
- `CLIENT_BOT_PRICE_IN_CENTS_PER_1K`,
  `CLIENT_BOT_PRICE_OUT_CENTS_PER_1K` — metering rates
- `BUSINESS_NAME`, `PROFILE_PATH` — per-client agent identity and
  profile location (profile defaults to `/data/profile.md`)
- `CLIENT_BOT_BIND` — in-container bind address (default `0.0.0.0`;
  the published port stays on host loopback in compose)
- `CLIENT_BOT_ALERT_TELEGRAM_TOKEN`, `CLIENT_BOT_ALERT_CHAT_ID`
- `CLIENT_BOT_INTAKE_TICKETS=1` + `CLIENT_BOT_INTAKE_CMD` — intake
  ticket per escalation. The command template may use `{type}`,
  `{source}`, `{from}`, `{summary}`, `{id}` placeholders (single
  argv elements, no shell); the same fields arrive as
  `CLIENT_BOT_INTAKE_*` environment variables. Print JSON with an
  `id`, or the ticket id as plain text.
  `CLIENT_BOT_INTAKE_TIMEOUT_S` bounds the call (default 5).
- `CLIENT_BOT_ALERT_VIA_OPS_CMD` — ops-chat alert sender, used
  when no Telegram alert sender is configured (Telegram takes
  precedence). Placeholders `{id}`, `{client_id}`, `{business}`,
  `{message}`; the escalation also arrives as JSON on stdin and
  as `CLIENT_BOT_ALERT_*` environment variables. Print JSON with
  a `message_id` to record it. `CLIENT_BOT_ALERT_TIMEOUT_S`
  bounds the call (default 5).
- `CLIENT_BOT_BACKUP_OFFHOST_CMD` — e.g. an rsync/scp command prefix
- `CLIENT_BOT_UID` — container uid/gid; must equal the sidecar
  user's uid (socket access + /data ownership)
- `CLIENT_BOT_DNS`, `CLIENT_BOT_DNS_SECONDARY` — container DNS
  resolvers (default 1.1.1.1 / 8.8.8.8; see egress note)
- `WATCH_NETWORK_STATE` — device state file for `watch-network.sh`

Referral codes and organic assignees for signup attribution are
configured on the platform server via `CONCORD_REFERRAL_CODES` and
`CONCORD_REFERRAL_ASSIGNEES`.

## Provisioning and UID alignment

1. Build the base image:
   `docker build -t client-bot-base:latest scripts/client-bots`
2. Run the sidecar as the host user who will own the socket
   state (`CLIENT_BOT_ROOT`, 0700; per-client socket dirs 0700,
   sockets 0600).
3. Set `CLIENT_BOT_UID` to that same user's uid. Compose runs
   the container as `${CLIENT_BOT_UID:-1000}` (uid:gid), and
   provision attempts to chown the client's `data/` (0700,
   profile 0600) and `app/` (0755, files 0644) to it, warning
   with the manual `chown -R` command when it cannot. If the
   container uid differs from the sidecar uid, the agent cannot
   reach its sockets or write `/data` — that is the first thing
   to check when escalations queue forever.
4. `docker compose up -d` in the client directory; the health
   check hits `/health` inside the container, and the published
   port stays on host loopback.

Egress: the agent container needs outbound DNS and HTTPS (for
example Telegram). Compose defaults DNS to public resolvers
(1.1.1.1 / 8.8.8.8), bypassing LAN DNS; override with
`CLIENT_BOT_DNS` / `CLIENT_BOT_DNS_SECONDARY`, and restrict
egress at the host firewall if your deployment requires it.

Escalation intake state (`intake_status` pending/done/failed/off
plus `intake_attempts`) is stored on each escalation; the
sidecar retry loop re-attempts pending intakes up to 5 times.
Duplicate creates with the same idempotency key (the agent
outbox id) return the same event and alert/ticket once.

Hook commands run with a scrubbed environment — only `PATH`,
`HOME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ` plus the `CLIENT_BOT_INTAKE_*` /
`CLIENT_BOT_ALERT_*` fields — never upstream keys or Telegram
tokens. Placeholder substitution is single-pass; a substituted
value starting with `-` is preceded by an end-of-options `--`
marker so it cannot be eaten as a flag. Prefer the
`--flag={field}` form or the environment variables for
customer-controlled fields. Hook stdout is capped at 64 KiB;
JSON results may be surrounded by log lines.
