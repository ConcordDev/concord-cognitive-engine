# Concord Agents — ops runbook

One shared agent serves every hosted business. Customers open a clean
link, land in the shared agent, and are routed to the right business
by a hidden id. Owners manage their business by text after a one-time
pairing code. Branded agents run on the same runtime. In all customer-facing copy these are **agents**.

## Environment

Gateway host:

- `CONCORD_AGENT_TELEGRAM_TOKEN` — shared agent channel token. Lives
  only on the gateway, never in client containers.
- `CONCORD_AGENT_GATEWAY_SECRET` — shared secret between gateway and
  server API. Same value in both places.
- `CONCORD_AGENT_API_BASE` — server API base URL for the gateway.

Server host:
- `CONCORD_AGENT_TELEGRAM_USERNAME` — shared agent username (no `@`);
  read by the server to build public links.
- `CONCORD_AGENT_GATEWAY_SECRET` — same value as the gateway.
- `CONCORD_AGENT_TOKEN_KEY` — seals branded per-business tokens
  (ops/server-side).
- `CONCORD_AGENT_SMS_ENABLED=1` — set on the **server** host (checked
  in the server route), only when the SMS add-on is live.
- Metering/upstream configuration stays server-side; see the
  client-agent README. Keys never enter client containers.

## Create a business

```sh
DB_PATH=<server db> node scripts/concord-agents/ops.mjs create "Harbor Fiber"
# -> business id, slug, public link, button snippet
```

Slug collisions get a numeric suffix automatically. Display names may
repeat freely — routing never uses the name.

## Issue a pairing code

```sh
DB_PATH=<server db> node scripts/concord-agents/ops.mjs pairing <business_id>
```

Give the owner the code. They send it to the agent once; the code is
burned and their account becomes an owner. Codes expire in 24 hours
and are stored hashed.

## Link, button, QR

```sh
DB_PATH=<server db> node scripts/concord-agents/ops.mjs link <business_id>
```

- Clean link: `https://concord-os.org/a/<slug>` (302 to the agent).
- Button snippet: paste-ready HTML.
- QR: `GET /api/concord-agents/public/<slug>/qr.svg` or `qr.png`.

## Revoke / re-pair an owner (lost phone)

```sh
DB_PATH=<server db> node scripts/concord-agents/ops.mjs revoke-owner <business_id> <channel_user_id>
DB_PATH=<server db> node scripts/concord-agents/ops.mjs pairing <business_id>
```

## Scoped MCP credential

```sh
DB_PATH=<server db> node scripts/concord-agents/ops.mjs mcp-credential <business_id>
```

The credential resolves only to its own business and carries the
hosted tier. Show the secret once; only its hash is stored.

## Branded agent

1. Create the per-business channel agent during setup.
2. Seal its token:
   `CONCORD_AGENT_TOKEN_KEY=... DB_PATH=... node scripts/concord-agents/ops.mjs branded <business_id> <token>`
3. Run a gateway instance with that token and
   `CONCORD_AGENT_BRANDED_BUSINESS_ID=<business_id>`. The `/start`
   payload is ignored in branded mode.

SMS numbers are a later add-on behind `CONCORD_AGENT_SMS_ENABLED`;
not part of the base offering. Enable per business with
`DB_PATH=<server db> node scripts/concord-agents/ops.mjs sms <business_id> on` (and `off` to disable).

## Owner commands (by text)

`summary`, `leads`, `escalations`, `hours: ...`, `prices: ...`,
`faq: question => answer`, `about: ...`, `pause`, `resume`, `resolve`.
Sensitive changes (`add owner`, `delete data`, `change contact`,
`change payout`) require an explicit `confirm` within 10 minutes.

## Safety invariants

- Tenant identity comes only from the gateway binding; ids inside
  messages are ignored.
- Escalations persist before any follow-up promise.
- Conversations auto-delete after the business retention window
  (default 90 days) via `purgeExpiredConversations`.
- Run `ops.mjs purge` on a daily schedule for retention.
- Run `ops.mjs provision <business_id>` for each new business so its
  metering socket directory exists before first chat.
