// Shared computers (wild sweep F7) — DRAFT ONLY, stays off unless
// CONCORD_SHARED_COMPUTERS=1. A person pairs their own spare computer
// with a one-time expiring code; the machine holds its own key,
// stored only as a hash, removable at once. Jobs are a fixed list of
// named engine checks with checked numeric inputs — never code,
// never files, never another person's work. Own machines only.
// Money is off; no amounts, prices, or payments anywhere here.
// This does not merge until Claude's full security review and the
// owner both say so (docs/SHARED_COMPUTERS.md).

import { ensureSharedSchema, forgetSharedSchema } from "../lib/shared-computers.js";

export const description = "Shared computers draft: own machines, pairing codes, fixed named jobs, ledger";

export function up(db) {
  ensureSharedSchema(db);
}

export function down(db) {
  forgetSharedSchema(db);
  db.exec(`
    DROP TABLE IF EXISTS shared_pairing_attempts;
    DROP TABLE IF EXISTS shared_machine_events;
    DROP TABLE IF EXISTS shared_jobs;
    DROP TABLE IF EXISTS shared_pairing_codes;
    DROP TABLE IF EXISTS shared_machines;
  `);
}
