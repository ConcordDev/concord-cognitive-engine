// Session correlation for the reversible-action journal. Append-only; the
// journal library also applies this before migrations run.

import { ensureUndoSchema, forgetUndoSchema } from "../lib/tool-actions/undo-journal.js";

export function up(db) {
  forgetUndoSchema(db);
  ensureUndoSchema(db);
}

export function down(db) {
  forgetUndoSchema(db);
  const columns = db.prepare("PRAGMA table_info(tool_undo_journal)").all();
  if (columns.some((column) => column.name === "session_id")) {
    db.exec("ALTER TABLE tool_undo_journal DROP COLUMN session_id");
  }
}
