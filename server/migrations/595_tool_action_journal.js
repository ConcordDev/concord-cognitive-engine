// Person-confirmation claims and the undo journal for reversible
// tool actions. Append-only; the lib modules also ensure this schema
// at runtime so the tools work before migrate runs.

import { ensureConfirmationSchema, forgetConfirmationSchema } from "../lib/tool-actions/confirmation.js";
import { ensureUndoSchema, forgetUndoSchema } from "../lib/tool-actions/undo-journal.js";

export function up(db) {
  forgetConfirmationSchema(db);
  forgetUndoSchema(db);
  ensureConfirmationSchema(db);
  ensureUndoSchema(db);
}

export function down(db) {
  db.exec("DROP TABLE IF EXISTS tool_confirmation_claims;");
  db.exec("DROP INDEX IF EXISTS idx_tool_undo_actor;");
  db.exec("DROP TABLE IF EXISTS tool_undo_journal;");
  forgetConfirmationSchema(db);
  forgetUndoSchema(db);
}
