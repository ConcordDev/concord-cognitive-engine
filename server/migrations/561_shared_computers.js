// Shared computers — configuration-gated, off by default unless
// CONCORD_SHARED_COMPUTERS=1. A person pairs their own spare computer
// with a one-time expiring code; the machine holds its own key,
// stored only as a hash, removable at once. Jobs are a fixed list of
// named engine checks with checked numeric inputs — never code,
// never files, never another person's work. Own machines only.
// No amounts or payments are involved. See docs/SHARED_COMPUTERS.md.

import { ensureSharedSchema, forgetSharedSchema } from "../lib/shared-computers.js";

export const description = "Shared computers: own machines, pairing codes, fixed named jobs, ledger";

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
