// Worker for citizen-call-caps.test.js: its own SQLite connection to the
// shared file, spending idle calls as fast as it can (one "process").
import { workerData, parentPort } from "node:worker_threads";
import Database from "better-sqlite3";
import { trySpendIdleModelCallDetailed } from "../../lib/idle-budget.js";

const db = new Database(workerData.file);
db.pragma("busy_timeout = 10000");
const out = { ok: 0, budget: 0, platform_cap: 0, cap_unavailable: 0 };
for (let i = 0; i < workerData.attempts; i++) {
  const r = trySpendIdleModelCallDetailed(db, `cit_${(i * 7 + workerData.seed) % workerData.citizens}`, undefined, workerData.ts);
  out[r.ok ? "ok" : r.reason]++;
}
db.close();
parentPort.postMessage(out);
