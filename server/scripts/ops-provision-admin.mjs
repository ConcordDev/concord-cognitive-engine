#!/usr/bin/env node
// server/scripts/ops-provision-admin.mjs
//
// Admin CLI for operator provisioning keys. Run on the server host
// only; it talks directly to the database (DB_PATH env or
// server/data/concord.db) and prints a minted key exactly once.
//
//   node scripts/ops-provision-admin.mjs mint [--operator=<id>] [--label=<text>]
//   node scripts/ops-provision-admin.mjs revoke --key=<key_id>
//   node scripts/ops-provision-admin.mjs revoke --operator=<id>
//   node scripts/ops-provision-admin.mjs list
//   node scripts/ops-provision-admin.mjs override --business=<id> --by=<id> --role=owner|admin
//   node scripts/ops-provision-admin.mjs unpair --business=<id> --by=<id> --role=owner|admin
//   node scripts/ops-provision-admin.mjs businesses [--operator=<id>]
//   node scripts/ops-provision-admin.mjs ai-usage
//   node scripts/ops-provision-admin.mjs ai-topup --usd=<amount> --by=<id>
//   node scripts/ops-provision-admin.mjs ai-cap --business=<id> --usd=<per month> --by=<id>
//   node scripts/ops-provision-admin.mjs link-account --operator=<id> --user=<concord user id> --by=<id>
//   node scripts/ops-provision-admin.mjs sales [--operator=<id>]
//   node scripts/ops-provision-admin.mjs settle [--operator=<id>]   (needs the server's Stripe settings)
//   node scripts/ops-provision-admin.mjs door-open --business=<id> --kind=sms|fb|ig|wa|mail --address=<number or page id> [--calls=yes]
//        For fb, ig and wa, give the page's key on standard input, never on the command line.
//   node scripts/ops-provision-admin.mjs door-close --door=<id>
//   node scripts/ops-provision-admin.mjs doors

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import {
  createOperatorKey,
  revokeOperatorKey,
  listOperatorKeys,
  setPaymentOverride,
  unpairBusiness,
  ensureOpsSchema,
} from "../lib/ops-provisioning.js";
import { aiUsageReport, recordTopup, setAiCap } from "../lib/ops-ai-budget.js";
import { closeDoor, listDoors, openDoor } from "../lib/ops-doors.js";
import { linkOperatorAccount, listOperatorSales, settleWaitingSales } from "../economy/operator-sales.js";

const serverDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dbPath = process.env.DB_PATH || path.join(serverDir, "data", "concord.db");

const [command, ...rest] = process.argv.slice(2);
const opts = {};
for (const arg of rest) {
  const match = /^--([^=]+)=(.*)$/.exec(arg);
  if (match) opts[match[1]] = match[2];
}

const db = new Database(dbPath);
ensureOpsSchema(db);

function print(result) {
  console.log(JSON.stringify(result, null, 2));
  if (result && result.ok === false) process.exitCode = 1;
}

switch (command) {
  case "door-open": {
    const key = ["fb", "ig", "wa"].includes(opts.kind) ? fs.readFileSync(0, "utf8").trim() : null;
    print(await openDoor(db, { business_id: opts.business, kind: opts.kind, address: opts.address, key, calls: opts.calls === "yes" }));
    break;
  }
  case "door-close": print({ ok: closeDoor(db, opts.door || "") }); break;
  case "doors": print(listDoors(db)); break;
  case "mint": {
    const result = createOperatorKey(db, { operatorId: opts.operator, label: opts.label });
    print(result);
    if (result.ok) console.error("Store the key now: it is shown once and only its hash is kept.");
    break;
  }
  case "revoke":
    print(revokeOperatorKey(db, { keyId: opts.key, operatorId: opts.operator }));
    break;
  case "list":
    print({ ok: true, keys: listOperatorKeys(db) });
    break;
  case "override":
    print(setPaymentOverride(db, opts.business, { by: opts.by, role: opts.role }));
    break;
  case "unpair":
    print(unpairBusiness(db, opts.business, { by: opts.by, role: opts.role }));
    break;
  case "businesses": {
    const rows = opts.operator
      ? db.prepare("SELECT business_id, operator_id, slug, name, payment_status, payment_override_by FROM ops_businesses WHERE operator_id = ?").all(opts.operator)
      : db.prepare("SELECT business_id, operator_id, slug, name, payment_status, payment_override_by FROM ops_businesses").all();
    print({ ok: true, businesses: rows });
    break;
  }
  case "ai-usage":
    print(aiUsageReport(db));
    break;
  case "ai-topup":
    print(recordTopup(db, { amountUsd: opts.usd, by: opts.by }));
    break;
  case "ai-cap":
    print(setAiCap(db, { businessId: opts.business, amountUsd: opts.usd, by: opts.by }));
    break;
  case "link-account":
    print(linkOperatorAccount(db, { operatorId: opts.operator, userId: opts.user, by: opts.by }));
    break;
  case "sales":
    print({ ok: true, sales: listOperatorSales(db, { operatorId: opts.operator }) });
    break;
  case "settle": {
    const { getStripe } = await import("../economy/stripe.js");
    const stripe = await getStripe();
    print(stripe ? await settleWaitingSales(db, stripe, { operatorId: opts.operator }) : { ok: false, error: "stripe_not_configured" });
    break;
  }
  default:
    console.error("Usage: mint | revoke | list | override | unpair | businesses | ai-usage | ai-topup | ai-cap | link-account | sales | settle (see header)");
    process.exitCode = 2;
}

db.close();
