// Worker for free-conscious-brain-budget.test.js: one SQLite connection (one
// "process") admitting free-brain calls as fast as it can.
import { workerData, parentPort } from "node:worker_threads";
import Database from "better-sqlite3";
import { admitFreeBrainCall } from "../../lib/free-brain-budget.js";

const db = new Database(workerData.file);
db.pragma("busy_timeout = 10000");
const out = {};
for (let i = 0; i < workerData.attempts; i++) {
  const r = admitFreeBrainCall(db, { userId: `u${(i + workerData.seed) % workerData.users}`, ts: workerData.ts });
  const k = r.ok ? "ok" : r.error;
  out[k] = (out[k] || 0) + 1;
}
db.close();
parentPort.postMessage(out);
