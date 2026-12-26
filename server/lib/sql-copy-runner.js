// Runs a member's SELECT against a throwaway copy of their workspace tables,
// in its own process with a time limit. SQLite can't be interrupted from
// inside the server's process, and no check on the text can bound the work
// (a few chained WITH clauses multiply into billions of rows from two), so a
// slow query is killed instead of freezing the server for everyone.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const CHILD = fileURLToPath(new URL("./sql-copy-child.js", import.meta.url));
const MAX_OUTPUT = 32 * 1024 * 1024;
const MAX_RUNNING = 2;
let running = 0;

/** @returns {Promise<{columns, rows, rowCount} | {error: string}>} never rejects */
export function runSelectInChild({ datasets, sql, cap = 1000, timeoutMs = 5000 }) {
  if (running >= MAX_RUNNING) return Promise.resolve({ error: "Other queries are still running. Try again in a few seconds." });
  running += 1;
  return new Promise((resolve) => {
    let settled = false, size = 0;
    const out = [];
    // Only what node needs to start: none of the server's settings or keys.
    const child = spawn(process.execPath, ["--max-old-space-size=256", CHILD], {
      env: { PATH: process.env.PATH || "" }, stdio: ["pipe", "pipe", "ignore"],
    });
    const done = (value) => {
      if (settled) return;
      settled = true;
      running -= 1;
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(value);
    };
    const timer = setTimeout(() => done({
      error: `The query took longer than ${timeoutMs / 1000} seconds and was stopped. Add a join condition or a filter.`,
    }), timeoutMs);
    child.on("error", () => done({ error: "The query could not be started. Try again." }));
    child.stdin.on("error", () => { /* the child exited first; close reports it */ });
    child.stdout.on("data", (d) => {
      size += d.length;
      if (size > MAX_OUTPUT) { done({ error: "The result is too large to show. Select fewer columns or add a filter." }); return; }
      out.push(d);
    });
    child.on("close", () => {
      try { done(JSON.parse(Buffer.concat(out).toString("utf8"))); }
      catch { done({ error: "The query stopped before it finished. Try a smaller one." }); }
    });
    child.stdin.end(JSON.stringify({ datasets, sql, cap }));
  });
}
