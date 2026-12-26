// server/migrations/552_inference_span_calls.js
//
// How many AI calls one inference_spans row covers. Every existing row covers
// one; background rows now cover up to a hundred (lib/inference/call-tally.js).

export const description = "inference_spans.calls: how many calls a row covers";

export function up(db) {
  const has = db.prepare("SELECT 1 FROM pragma_table_info('inference_spans') WHERE name = 'calls'").get();
  if (!has) db.exec("ALTER TABLE inference_spans ADD COLUMN calls INTEGER NOT NULL DEFAULT 1");
}

export function down(db) {
  db.exec("ALTER TABLE inference_spans DROP COLUMN calls");
}
