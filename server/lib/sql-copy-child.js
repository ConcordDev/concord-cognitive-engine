// Child process for lib/sql-copy-runner.js. Reads one JSON job on stdin
// ({ datasets, sql, cap }), builds the tables in an in-memory SQLite database,
// runs one read-only statement and writes one JSON answer on stdout. It opens
// no files; the parent kills it when it runs too long.
import Database from "better-sqlite3";

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const { datasets, sql, cap } = JSON.parse(Buffer.concat(chunks).toString("utf8"));

const qi = (n) => `"${String(n).replace(/"/g, '""')}"`;
const cell = (v) => (v == null ? null : typeof v === "boolean" ? (v ? 1 : 0)
  : typeof v === "object" ? JSON.stringify(v) : v);

function answer() {
  const db = new Database(":memory:");
  try {
    for (const ds of datasets) {
      if (!ds.columns.length) continue;
      db.prepare(`CREATE TABLE ${qi(ds.name)} (${ds.columns.map(qi).join(", ")})`).run();
      const ins = db.prepare(`INSERT INTO ${qi(ds.name)} VALUES (${ds.columns.map(() => "?").join(", ")})`);
      db.transaction((rows) => { for (const r of rows) ins.run(ds.columns.map((n) => cell(r[n]))); })(ds.rows);
    }
    const stmt = db.prepare(sql);
    if (!stmt.reader || !stmt.readonly) return { error: "Only a SELECT can run here" };
    const columns = stmt.columns().map((col) => col.name);
    const rows = [];
    let rowCount = 0;
    for (const r of stmt.iterate()) {
      rowCount += 1;
      if (rows.length < cap) rows.push(r);
    }
    return { columns, rows, rowCount };
  } catch (e) {
    // Name the problem, not "character 0".
    return { error: String(e?.message || e).replace(/^SqliteError:\s*/, "") };
  } finally {
    db.close();
  }
}

process.stdout.write(JSON.stringify(answer()));
