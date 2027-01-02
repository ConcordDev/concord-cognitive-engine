// Persist person-approval evidence beside the action it authorized.

import { ensureUndoSchema, forgetUndoSchema } from "../lib/tool-actions/undo-journal.js";

export function up(db) {
  forgetUndoSchema(db);
  ensureUndoSchema(db);
}

export function down(db) {
  forgetUndoSchema(db);
  const columns = db.prepare("PRAGMA table_info(tool_undo_journal)").all();
  if (columns.some((column) => column.name === "approval_json")) {
    db.exec("ALTER TABLE tool_undo_journal DROP COLUMN approval_json");
  }
}
