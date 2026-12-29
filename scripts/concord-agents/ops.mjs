#!/usr/bin/env node
// Concord Agents ops CLI. Run on the host that owns the server DB.
//   DB_PATH=... node scripts/concord-agents/ops.mjs create "Display Name" [slug]
//   DB_PATH=... node scripts/concord-agents/ops.mjs pairing <business_id>
//   DB_PATH=... node scripts/concord-agents/ops.mjs link <business_id>
//   DB_PATH=... node scripts/concord-agents/ops.mjs revoke-owner <business_id> <channel_user_id>
//   DB_PATH=... node scripts/concord-agents/ops.mjs mcp-credential <business_id>
//   CONCORD_AGENT_TOKEN_KEY=... DB_PATH=... node scripts/concord-agents/ops.mjs branded <business_id> <channel_token>
import { DatabaseSync } from "node:sqlite";
import {
  buttonSnippet, createBusiness, getBusiness, issueMcpCredential,
  issuePairingCode, publicLink, revokeOwner, sealBrandedToken,
  purgeExpiredConversations, revokePairingCodes, setSmsEnabled,
  openBrandedToken,
} from "../../server/lib/concord-agents.js";

const [command, ...args] = process.argv.slice(2);
const db = new DatabaseSync(process.env.DB_PATH || "./concord.db");

function out(obj) { console.log(JSON.stringify(obj, null, 2)); }

switch (command) {
  case "create": {
    const business = createBusiness(db, { displayName: args[0], slug: args[1] });
    out({ business, link: publicLink(business), button: buttonSnippet(business) });
    break;
  }
  case "pairing":
    out(issuePairingCode(db, args[0]));
    break;
  case "link": {
    const business = getBusiness(db, args[0]);
    if (!business) { console.error("business_not_found"); process.exit(1); }
    out({ link: publicLink(business), button: buttonSnippet(business),
      qrSvg: `/api/concord-agents/public/${business.slug}/qr.svg`,
      qrPng: `/api/concord-agents/public/${business.slug}/qr.png` });
    break;
  }
  case "revoke-owner":
    out({ revoked: revokeOwner(db, args[0], "telegram", args[1]) });
    break;
  case "mcp-credential":
    out(issueMcpCredential(db, args[0]));
    break;
  case "branded":
    if (!args[1]) { console.error("token_required"); process.exit(1); }
    out(sealBrandedToken(db, args[0], args[1]));
    break;
  case "purge":
    out(purgeExpiredConversations(db));
    break;
  case "revoke-pairing-codes":
    out({ revoked: revokePairingCodes(db, args[0]) });
    break;
  case "sms":
    out({ updated: setSmsEnabled(db, args[0], args[1] === "on") });
    break;
  case "branded-token": {
    const token = openBrandedToken(db, args[0]);
    if (!token) { console.error("token_unavailable"); process.exit(1); }
    console.log(token);
    break;
  }
  case "provision": {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(args[0] || "") || !getBusiness(db, args[0])) {
      console.error("invalid_or_unknown_business_id"); process.exit(1);
    }
    const { mkdirSync, chmodSync } = await import("node:fs");
    const root = process.env.CLIENT_BOT_ROOT || "./client-bots-state";
    const dir = `${root}/clients/${args[0]}`;
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o700);
    out({ socketDir: dir, note: "Add this business id to the side-car client list and restart the side-car." });
    break;
  }
  default:
    console.error("commands: create | pairing | link | revoke-owner | revoke-pairing-codes | mcp-credential | branded | branded-token | sms | purge | provision");
    process.exit(2);
}
db.close();
