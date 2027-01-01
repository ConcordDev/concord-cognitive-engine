#!/usr/bin/env node
/**
 * Start Concordia's people over (lib/concordia-reset.js). Counts by default and changes nothing.
 *
 *   node scripts/concordia-reset.mjs --db <file>
 *   node scripts/concordia-reset.mjs --db <file> --go --backup <file>
 *
 * --go needs a backup less than a day old, and the server stopped: a running one holds the old
 * people in memory and would write them back. The next start writes the hand-written cast.
 */
import { existsSync, statSync } from "node:fs";
import { connect } from "node:net";
import Database from "better-sqlite3";
import { resetConcordia } from "../lib/concordia-reset.js";

const args = process.argv.slice(2), after = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const stop = (why) => { console.error(why); process.exit(1); };
const file = after("--db"), go = args.includes("--go"), backup = after("--backup"), port = Number(after("--port")) || Number(process.env.PORT) || 5050;

if (!file || !existsSync(file)) stop("Say which database with --db <file>.");
if (go) {
  if (!backup || !existsSync(backup) || statSync(backup).size === 0) stop("--go needs --backup <file>.");
  if (Date.now() - statSync(backup).mtimeMs > 86_400_000) stop("That backup is more than a day old. Make a new one.");
  const answers = await new Promise((done) => {
    const line = connect({ host: "127.0.0.1", port, timeout: 3000 }, () => { line.destroy(); done(true); });
    line.on("error", () => done(false)).on("timeout", () => { line.destroy(); done(true); }); // no answer but not refused: something is there
  });
  if (answers) stop(`A server is answering on port ${port}. Stop it first.`);
}
const db = new Database(file, { fileMustExist: true });
db.pragma("busy_timeout = 5000");
const started = Date.now(), out = resetConcordia(db, { apply: go });
db.close();
console.log(JSON.stringify(out, null, 2));
console.log(go ? `Done in ${Date.now() - started} ms. Start the server to write the cast.` : "Only counted. Nothing was changed.");
