// server/lib/inference/call-tally.js
//
// Background AI calls are counted in memory and written as one row that stands
// for many calls. The row carries how many calls it covers and their real token
// totals, so cost sums stay exact; only the per-call detail is given up.

import { isBackgroundCaller } from "../background-governor.js";

export const FLUSH_EVERY_MS = 3_600_000;
const MAX_KEYS = 1000;
const BACKGROUND_ROLES = new Set(["subconscious", "background"]);
const _tallies = new Set();

/** Nobody is waiting for this call. A person's chat never counts as one. */
export function isBackgroundCall({ callerId, role, brainUsed } = {}) {
  return isBackgroundCaller(callerId) || BACKGROUND_ROLES.has(role || brainUsed);
}

/**
 * `write(db, row)` stores one row; `row.calls` says how many calls it covers.
 * `sums` are the fields added up; every other field keeps its latest value.
 * A row is written after `every()` calls, after an hour, or on flush().
 */
export function createCallTally({ sums, every, write }) {
  const byDb = new Map();
  let timer = null;

  const writeRow = (db, row) => { try { write(db, row); } catch { /* counting never breaks a call */ } };

  function flush(db) {
    for (const [d, rows] of db ? [[db, byDb.get(db)]] : [...byDb]) {
      byDb.delete(d);
      for (const row of rows?.values() || []) writeRow(d, row);
    }
    if (!byDb.size && timer) { clearTimeout(timer); timer = null; }
  }

  function add(db, key, call) {
    if (byDb.get(db)?.size >= MAX_KEYS) flush(db);
    if (!byDb.has(db)) byDb.set(db, new Map());
    const rows = byDb.get(db);
    const held = rows.get(key);
    const row = { ...call, calls: (held?.calls || 0) + 1 };
    for (const f of sums) row[f] = (held?.[f] || 0) + (Number(call[f]) || 0);
    if (row.calls >= every()) { rows.delete(key); writeRow(db, row); return; }
    rows.set(key, row);
    if (!timer) {
      timer = setTimeout(() => { timer = null; flush(); }, FLUSH_EVERY_MS);
      timer.unref?.();
    }
  }

  const tally = { add, flush };
  _tallies.add(tally);
  return tally;
}

/** Write everything still held. Called before the database closes. */
export function flushCallTallies() {
  for (const t of _tallies) t.flush();
}
