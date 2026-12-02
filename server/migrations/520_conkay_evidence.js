// ConKay research evidence store (CK-RS-12): the durable index of the
// documents the knowledge connectors retrieved. Bodies live as files in
// the evidence body dir (EvidenceStore in
// server/lib/conkay/knowledge/connectors/fetcher.js, content-addressed
// by SHA-256, outside server/data); this table is the queryable index
// over them -- one row per stored document, keyed by its hash, so a
// claim's evidence ref can be resolved to where and when the document
// was retrieved without scanning the body dir.

export function up(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS conkay_evidence (
    sha256 TEXT PRIMARY KEY,
    url TEXT,
    status INTEGER,
    retrieved TEXT,
    content_type TEXT,
    bytes INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_conkay_evidence_retrieved ON conkay_evidence(retrieved)");
}
