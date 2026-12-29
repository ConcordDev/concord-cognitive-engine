# Hosted client bots

One container per client, one private sidecar socket directory per
client. Identity comes from the socket, never from request payloads.

## Pieces

- `sidecar.py` — per-client AI/escalation sockets (backlog 128),
  monthly AI metering with budget + surge caps and fallback text,
  primary/fallback upstream keys (sidecar-only), persisted
  escalations with retry and delivered message-id recording.
- `bot.py` — managed runtime: loopback HTTP `/health` + `/chat`
  (optional per-bot token), per-bot history in `/data`, escalation
  outbox with retry, Telegram polling with persisted offset and
  repeated-auth-failure alert. No Telegram token = HTTP-only mode.
- `client_ops.py` — provision (managed compose, label-watched,
  private socket mount), watch by label, backup (client data +
  escalations + intake, optional off-host copy command), setup-call
  booking (validated evening window, slot holds, no doubles), and
  the manual hosting ledger (records rate/paid-through/overdue;
  takes no payment).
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
- `CLIENT_BOT_ALERT_TELEGRAM_TOKEN`, `CLIENT_BOT_ALERT_CHAT_ID`
- `CLIENT_BOT_BACKUP_OFFHOST_CMD` — e.g. an rsync/scp command prefix

Referral codes and organic assignees for signup attribution are
configured on the platform server via `CONCORD_REFERRAL_CODES` and
`CONCORD_REFERRAL_ASSIGNEES`.
