// Private operator console. No HTTP caller can write an approval.
import Database from "better-sqlite3";
import { reviewOffer, retentionReport } from "../lib/dtu-product.js";
import { compareRecordings } from "../lib/music-review-audio.js";

const [command, id, referenceId] = process.argv.slice(2);
if (!process.env.DB_PATH) throw new Error("Specify DB_PATH for the migrated instance");
const db = new Database(process.env.DB_PATH, { fileMustExist: true, readonly: command !== "decide" });
try {
  const get = db.prepare("SELECT * FROM dtu_product_reviews WHERE id=?");
  if (command === "retention") {
    console.log(retentionReport(db));
  } else if (command === "queue") {
    console.log(db.prepare(`SELECT r.id,r.work_id,r.submitted_at,d.decision,d.expires_at,a.submitted_at AS appealed_at
      FROM dtu_product_reviews r LEFT JOIN dtu_product_decisions d ON d.id=(
        SELECT max(id) FROM dtu_product_decisions WHERE review_id=r.id)
      LEFT JOIN dtu_music_appeals a ON a.decision_id=d.id
      ORDER BY r.submitted_at DESC`).all());
  } else if (command === "show") {
    const row = get.get(id);
    if (!row) throw new Error("Unknown review");
    console.log(JSON.stringify({ ...row, manifest: JSON.parse(row.manifest),
      history: db.prepare(`SELECT d.*,a.evidence_ref AS appeal_reference,a.submitted_at AS appealed_at
        FROM dtu_product_decisions d LEFT JOIN dtu_music_appeals a ON a.decision_id=d.id
        WHERE review_id=? ORDER BY d.id`).all(id) }, null, 2));
  } else if (command === "compare") {
    const cleared = db.prepare("SELECT * FROM dtu_product_decisions WHERE review_id=? ORDER BY id DESC LIMIT 1").get(referenceId);
    if (id === referenceId || cleared?.decision !== "allow" || cleared.expires_at <= Date.now()) {
      throw new Error("Choose a separate approved reference with permission for comparison");
    }
    console.log(compareRecordings(db, JSON.parse(get.get(id).manifest), JSON.parse(get.get(referenceId).manifest)));
  } else if (command === "decide") {
    const input = JSON.parse(await new Response(process.stdin).text());
    reviewOffer(db, { ...input, id });
    console.log("Decision recorded");
  } else throw new Error("Use queue, retention, show ID, compare ID REFERENCE_ID, or decide ID with JSON on stdin");
} finally {
  db.close();
}
