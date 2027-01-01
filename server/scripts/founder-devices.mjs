#!/usr/bin/env node
// Which devices may approve the founder's actions, and how to shut one out when it is lost.
// Run on the server's own machine: it works on the database directly (DB_PATH, or
// server/data/concord.db), so it needs no device that still works.
//
//   node scripts/founder-devices.mjs list
//   node scripts/founder-devices.mjs remove --device=<id>
//   node scripts/founder-devices.mjs remove --all
//
// After the last one is removed, the next is set up with the password and two-step code.

import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { ensureFounderSchema } from "../lib/founder/asks.js";

const serverDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [command, ...rest] = process.argv.slice(2);
const device = rest.find((a) => a.startsWith("--device="))?.slice(9), all = rest.includes("--all");
const day = (s) => (s ? new Date(s * 1000).toISOString().slice(0, 16).replace("T", " ") : "never");

if (command !== "list" && !(command === "remove" && (all ? !device : device))) {
  console.error("Use: founder-devices.mjs list | remove --device=<id> | remove --all");
  process.exit(2);
}
const db = new Database(process.env.DB_PATH || path.join(serverDir, "data", "concord.db"), { fileMustExist: true });
ensureFounderSchema(db);

if (command === "list") {
  const rows = db.prepare("SELECT * FROM founder_devices ORDER BY added_at").all();
  for (const d of rows) console.log(`${d.device_id}  ${d.name}  added ${day(d.added_at)}  last used ${day(d.used_at)} (UTC)`);
  if (!rows.length) console.log("No devices are set up.");
} else {
  const gone = db.transaction(() => {
    const n = (all ? db.prepare("DELETE FROM founder_devices").run() : db.prepare("DELETE FROM founder_devices WHERE device_id = ?").run(device)).changes;
    // Anything waiting for a touch, and any code for another device, goes with it.
    if (n) { db.prepare("UPDATE founder_asks SET status = 'cancelled' WHERE status = 'asked'").run(); db.prepare("UPDATE founder_asks SET input_json = '{\"used\":true}' WHERE action = 'device_add'").run(); }
    return n;
  })();
  console.log(gone ? `Removed ${gone}.` : "That device isn't on the list.");
  if (!gone) process.exitCode = 1;
}
db.close();
