// The founder's screens: the devices whose Touch ID may approve an action, every action asked
// for with what it said and how it ended, and the founder's own to-do list. lib/founder/asks.js holds the schema.
import { ensureFounderSchema, forgetFounderSchema } from "../lib/founder/asks.js";

export function up(db) { ensureFounderSchema(db, { force: true }); }

export function down(db) {
  db.exec("DROP TABLE IF EXISTS founder_todos; DROP TABLE IF EXISTS founder_asks; DROP TABLE IF EXISTS founder_devices;");
  forgetFounderSchema(db);
}
