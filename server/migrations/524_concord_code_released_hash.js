// server/migrations/524_concord_code_released_hash.js
//
// Concord Code (CC-PL-14 follow-up): remember which patch a batch was released
// with, so applying it can check the edits are the ones whose suite passed.
//
//   cc_batches.released_edits_hash  canonical hash of the batch edits ({path, content},
//                                   sorted by path: project-apply.js patchHashOf) that
//                                   the device suite passed for
//   cc_batches.released_diff_hash   hash of the diff text (receipts.js patchHash), the
//                                   same value a change receipt carries as patchHash
//   cc_batches.released_at          when the batch was released (unix seconds)
//
// Additive and idempotent: three nullable columns, each added only if missing.
// No data is rewritten. Batches released before this migration keep NULL, and
// applying such a batch is refused (no recorded hash to check against).

const COLUMNS = [
  ["released_edits_hash", "TEXT"],
  ["released_diff_hash", "TEXT"],
  ["released_at", "INTEGER"],
];

export function up(db) {
  const have = new Set(db.prepare("PRAGMA table_info(cc_batches)").all().map((c) => c.name));
  if (!have.size) return; // cc_batches comes from 523; nothing to extend without it
  for (const [name, type] of COLUMNS) {
    if (!have.has(name)) db.exec(`ALTER TABLE cc_batches ADD COLUMN ${name} ${type}`);
  }
}

export function down(db) {
  const have = new Set(db.prepare("PRAGMA table_info(cc_batches)").all().map((c) => c.name));
  for (const [name] of [...COLUMNS].reverse()) {
    if (have.has(name)) db.exec(`ALTER TABLE cc_batches DROP COLUMN ${name}`);
  }
}
