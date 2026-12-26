// Real physics in Concordia web world (wild sweep F6): stored
// engineering results for a placed ConKay build under a stated load
// (people / cart / wind). One row per check; idempotency key unique
// per owner. The result is keyed to the design hash it was checked
// against — an edit supersedes it, never silently carries it.
// Money is off; nothing here prices or sells anything.

export const description = "ConKay world-physics engineering results (people/cart/wind loads)";

export const WORLD_PHYSICS_COLUMNS = {
  id: "TEXT",
  owner_id: "TEXT NOT NULL DEFAULT ''",
  design_id: "TEXT NOT NULL DEFAULT ''",
  world_id: "TEXT NOT NULL DEFAULT ''",
  revision: "INTEGER NOT NULL DEFAULT 0",
  design_hash: "TEXT NOT NULL DEFAULT ''",
  manifest_hash: "TEXT",
  scenario: "TEXT NOT NULL DEFAULT ''",
  inputs_json: "TEXT NOT NULL DEFAULT '{}'",
  fingerprint: "TEXT NOT NULL DEFAULT ''",
  status: "TEXT NOT NULL DEFAULT 'not_checked'",
  closeness_utilization: "REAL",
  failing_part: "TEXT",
  failing_check: "TEXT",
  demand: "REAL",
  capacity: "REAL",
  result_json: "TEXT NOT NULL DEFAULT '{}'",
  manifest_json: "TEXT",
  building_id: "TEXT",
  idempotency_key: "TEXT",
  checked_at: "INTEGER NOT NULL DEFAULT 0",
};

export const WORLD_PHYSICS_INDEXES = {
  idx_world_physics_key: { cols: ["owner_id", "idempotency_key"], unique: 1, partial: 1 },
  idx_world_physics_lookup: { cols: ["owner_id", "design_id", "world_id", "checked_at"], unique: 0, partial: 0 },
};

const TABLE = "conkay_world_physics_results";
const KEY_PREDICATE = "idempotency_key IS NOT NULL AND idempotency_key <> ''";
const tableExists = (db, name) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const masterRow = (db, name) =>
  db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name=?").get(name);
const normSql = (sql) => String(sql || "").replace(/\s+/g, " ").trim().toLowerCase();
const baseType = (decl) => String(decl || "").trim().toUpperCase().split(/[\s(]/)[0];

function tableShape(db) {
  const row = db.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type='table' AND name=?").get(TABLE);
  if (!row || row.type !== "table") return null;
  const cols = db.prepare(`PRAGMA table_info(${TABLE})`).all();
  const byName = new Map(cols.map((c) => [c.name, c]));
  const withoutRowid = /without rowid/i.test(row.sql || "");
  const columnsOk = Object.entries(WORLD_PHYSICS_COLUMNS).every(([name, decl]) => {
    const col = byName.get(name);
    if (!col || baseType(col.type) !== baseType(decl)) return false;
    // Extra NOT NULL / wrong default can reject or rewrite valid rows.
    if (!!col.notnull !== /\bNOT NULL\b/i.test(decl)) return false;
    const wantDefault = decl.match(/\bDEFAULT\s+(.+)$/i)?.[1]?.trim() ?? null;
    return (col.dflt_value ?? null) === wantDefault;
  });
  const pkOk = cols.filter((c) => c.pk > 0).map((c) => c.name).join(",") === "id";
  // No extra constraint may reject a valid row: CHECK / UNIQUE /
  // FK / generated / collate / STRICT in the stored SQL, or an extra
  // NOT NULL column with no default. Canonical SQL has none of these.
  const sql = row.sql || "";
  const constraintsOk =
    !/\b(check\s*\(|unique\b|foreign\s+key|references\b|generated\s+always|collate\b|autoincrement\b)/i.test(sql) &&
    !/\)\s*strict\b/i.test(sql) &&
    cols.every((c) => c.name in WORLD_PHYSICS_COLUMNS || !c.notnull || c.dflt_value != null);
  return { cols, byName, withoutRowid, columnsOk, pkOk, constraintsOk,
    ok: columnsOk && pkOk && !withoutRowid && constraintsOk };
}

const quoteIdent = (name) => `"${String(name).replaceAll('"', '""')}"`;

function asideName(db, name) {
  let aside = `${name}_squat560`;
  let n = 2;
  const taken = (candidate) => masterRow(db, candidate) ||
    db.prepare("SELECT 1 FROM sqlite_temp_master WHERE name=?").get(candidate);
  while (taken(aside)) { aside = `${name}_squat560_${n}`; n += 1; }
  return aside;
}

const RESERVED = () => [TABLE, ...Object.keys(WORLD_PHYSICS_INDEXES)];

/** Temp-schema squats shadow the canonical names for every
 * unqualified query, so they are judged before anything else. */
function tempSquats(db) {
  return db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_temp_master").all()
    .filter((row) => RESERVED().includes(row.name) ||
      (row.type === "trigger" && row.tbl_name === TABLE));
}

/** Extra indexes/triggers ON the canonical table can reject or
 * rewrite valid rows (unique index, RAISE(ABORT) trigger) even
 * when every reserved name is canonical. Autoindexes (sql NULL,
 * from PK/UNIQUE constraints) are the table shape's business. */
function extraObjects(db) {
  return db.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger')",
  ).all(TABLE).filter((row) => row.type === "trigger" ||
    (row.sql && !(row.name in WORLD_PHYSICS_INDEXES)));
}

// Quoted identifiers escape an embedded quote by doubling it
// ("a""b", `a``b`, 'a''b' — single-quoted spelling works in
// identifier positions); the alternatives must allow that or a
// match stops at the first doubled quote (INDEXED BY hint kept
// on the aside copy, escaped-quote index name mangling the ref).
// Bare identifiers also carry bytes >= 0x80 (café, 表, 🚀):
// ASCII-only IDENT kept hints after unicode aliases and made
// ensure throw renaming unicode objects (only the ASCII prefix
// matched, the rest glued to the quoted aside name).
const IDENT = String.raw`(?:"(?:[^"]|"")+"|\[[^\]]+\]|` +
  "`(?:[^`]|``)+`" +
  String.raw`|'(?:[^']|'')+'|[A-Za-z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*)`;
// Comments are whitespace to SQLite, so every keyword/schema gap
// in stored SQL may carry them (`ON /*x*/ main.T` stayed live on
// canonical under a gap pattern of \s+ alone).
const RAW_GAP = String.raw`(?:\s|--[^\n]*(?:\n|$)|/\*[\s\S]*?\*/)+`;
const renameObjectSql = (sql, aside) => sql.replace(
  new RegExp(String.raw`^(CREATE${RAW_GAP}(?:(?:UNIQUE|TEMP|TEMPORARY)${RAW_GAP})?(?:TRIGGER|INDEX|VIEW)${RAW_GAP}(?:IF${RAW_GAP}NOT${RAW_GAP}EXISTS${RAW_GAP})?)(?:${IDENT}(?:\s|--[^\n]*(?:\n|$)|/\*[\s\S]*?\*/)*\.(?:\s|--[^\n]*(?:\n|$)|/\*[\s\S]*?\*/)*)?${IDENT}`, "i"),
  `$1${quoteIdent(aside)}`);

/**
 * Mask string literals and comments behind placeholders so the
 * detach rewrite can treat a comment as gap whitespace without
 * ever matching inside it, then restore both verbatim. Quoted
 * identifiers stay in the code stream (canonical refs use them).
 */
function maskSql(sql) {
  // Placeholder markers are control chars, outside every
  // identifier spelling (bare identifiers carry bytes >= 0x80,
  // which swallowed the old private-use markers).
  let mark = 1;
  while ([mark, mark + 1, mark + 2]
    .some((c) => sql.includes(String.fromCodePoint(c)))) mark += 3;
  const litOpen = String.fromCodePoint(mark);
  const comOpen = String.fromCodePoint(mark + 1);
  const close = String.fromCodePoint(mark + 2);
  const saved = [];
  let masked = "";
  let i = 0;
  const push = (open, text) => {
    masked += `${open}${saved.length}${close}`;
    saved.push(text);
  };
  while (i < sql.length) {
    const ch = sql[i];
    const two = sql.slice(i, i + 2);
    if (ch === "'") {
      let j = i + 1;
      while (j < sql.length && (sql[j] !== "'" || sql[j + 1] === "'")) {
        j += sql[j] === "'" ? 2 : 1;
      }
      push(litOpen, sql.slice(i, Math.min(j + 1, sql.length)));
      i = j + 1;
    } else if (two === "--") {
      let j = sql.indexOf("\n", i);
      if (j === -1) j = sql.length;
      push(comOpen, sql.slice(i, j));
      i = j;
    } else if (two === "/*") {
      let j = sql.indexOf("*/", i + 2);
      j = j === -1 ? sql.length : j + 2;
      push(comOpen, sql.slice(i, j));
      i = j;
    } else if (ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < sql.length && (sql[j] !== ch || sql[j + 1] === ch)) {
        j += sql[j] === ch ? 2 : 1;
      }
      masked += sql.slice(i, Math.min(j + 1, sql.length));
      i = j + 1;
    } else if (ch === "[") {
      let j = sql.indexOf("]", i + 1);
      j = j === -1 ? sql.length - 1 : j;
      masked += sql.slice(i, j + 1);
      i = j + 1;
    } else {
      masked += ch;
      i += 1;
    }
  }
  const commentPh = `${comOpen}\\d+${close}`;
  const litPh = `${litOpen}\\d+${close}`;
  return {
    masked,
    commentPh,
    litPh,
    litOpen,
    close,
    saved,
    restore: (text) => text.replace(
      new RegExp(`[${litOpen}${comOpen}](\\d+)${close}`, "g"),
      (_m, n) => saved[Number(n)]),
  };
}

/**
 * Point a detached extra object's SQL at its aside snapshot: the
 * ON target (schema-qualified forms included — a bare-name-only
 * rewrite left `ON main.T` abort triggers live on canonical,
 * spawning a fresh snapshot every ensure) and trigger-body
 * references (`INSERT INTO T …` fired from the aside snapshot
 * wrote canonical rows). Body refs are keyword-anchored
 * (INTO/FROM/JOIN/UPDATE, parenthesized factors included),
 * comma-join table-list factors (nested factor parens walked
 * out to the opening FROM/JOIN), `T.column` qualifiers, and
 * `INDEXED BY` planner hints naming canonical indexes (dropped:
 * the aside snapshot has no such index).
 * Comments count as gap whitespace in every gap; literals and
 * comments are restored verbatim, never matched inside;
 * other-schema references (`other.T`) never match. SQLite needs
 * no separator before a quoted identifier or single-quoted
 * spelling and stored SQL keeps that zero-gap form verbatim
 * (`FROM'T'`, `ON"T"`, `INDEXED BY'idx'`, `AS'café'`), so
 * keyword gaps may be empty only before a quoted / masked
 * single-quoted token — never before a bare word, which would
 * merge into the keyword. A quoted canonical spelling must be
 * the whole identifier: `"T""café"` is another table, never a
 * canonical ref with a glued alias.
 */
function refKit({ commentPh, litPh, litOpen, close, saved }) {
  const gap = String.raw`(?:\s|${commentPh})+`;
  const ogap = String.raw`(?:\s|${commentPh})*`;
  const quotedStart = String.raw`(?:"|\[|` + "`" + String.raw`|${litPh})`;
  const gapZ = String.raw`(?:${gap}|(?=${quotedStart}))`;
  const gapP = String.raw`(?:${gap}|(?=${quotedStart}|\())`;
  // A masked single-quoted token in an identifier position is an
  // identifier spelling ('a''b' alias, 'idx''evil' hint name);
  // in a canonical-ref position it counts only when its saved
  // text resolves to main/temp/table (validRef), so string
  // literals and other tables stay untouched.
  const identM = String.raw`(?:${IDENT}|${litPh})`;
  // A reference to the canonical table in any quoting form, bare
  // or schema-qualified, comments allowed around the schema dot.
  // Bare spellings must not be the tail/head of a longer bare
  // identifier (non-ASCII bytes included: `mainé.T`, `Té`).
  const notIdent = String.raw`(?![\w$\u0080-\uFFFF])`;
  // A quoted spelling must be the whole identifier: `"T""café"`
  // is a different table (T"café), not canonical T with a glued
  // alias. The canonical spelling consumes the first quote of
  // the escaped pair as its closing quote, so any quote char
  // immediately after it means the identifier continues — block
  // the match in every ref position (the single-quoted spelling
  // is masked whole and already safe; a legit glued alias
  // `"T"café` has no quote there and still matches).
  const schemaQ = String.raw`(?:"(?:main|temp)"(?!")|\[(?:main|temp)\]|` +
    "`(?:main|temp)`(?!`)" + String.raw`|${litPh})`;
  const schemaB = String.raw`(?:main|temp)${notIdent}`;
  const tableQ = String.raw`(?:"${TABLE}"(?!")|\[${TABLE}\]|` +
    "`" + TABLE + "`(?!`)" + String.raw`|${litPh})`;
  const tableB = String.raw`${TABLE}${notIdent}`;
  const ref = String.raw`(?:(?:${schemaQ}|${schemaB})${ogap}\.${ogap})?` +
    String.raw`(?:${tableQ}|${tableB})`;
  // Standalone ref matches (INDEXED BY, qualifiers) guard what
  // precedes them: a bare-start ref must not be the tail of a
  // longer identifier or an other-schema reference, while a
  // quoted-start ref may sit zero-gap after a keyword (`FROM'T'`
  // INDEXED BY …) and is only blocked by a preceding schema dot.
  const refGuarded = String.raw`((?:(?<![\w$.\u0080-\uFFFF])` +
    String.raw`(?:${schemaB}${ogap}\.${ogap}(?:${tableQ}|${tableB})|${tableB})` +
    String.raw`|(?<!\.)(?:${schemaQ}${ogap}\.${ogap}(?:${tableQ}|${tableB})|${tableQ})))`;
  const unquote = (text) => text.slice(1, -1).replaceAll("''", "'").toLowerCase();
  const validRef = (text) => {
    const parts = text.replace(new RegExp(commentPh, "g"), "").split(".");
    if (parts.length > 2) return false;
    return parts.every((part, i) => {
      const ph = part.trim().match(new RegExp(`^${litOpen}(\\d+)${close}$`));
      if (!ph) return true; // spelling already pinned by the ref pattern
      const name = unquote(saved[Number(ph[1])]);
      return parts.length === 2 && i === 0
        ? name === "main" || name === "temp"
        : name === TABLE;
    });
  };
  // Comments swallowed inside a matched ref ride along after the
  // aside name so no preserved text is lost.
  const carried = (text) => {
    const found = text.match(new RegExp(commentPh, "g"));
    return found ? ` ${found.join(" ")}` : "";
  };
  return { gap, ogap, gapZ, gapP, identM, ref, refGuarded, validRef, carried };
}

function rewriteDetached(sql, asideTable) {
  const mask = maskSql(sql);
  const { masked, commentPh, litPh, restore } = mask;
  const aside = quoteIdent(asideTable);
  const { gap, ogap, gapZ, gapP, identM, ref, refGuarded, validRef, carried } = refKit(mask);
  // A standalone ref match is the tail of an other-schema
  // reference when a schema dot precedes it, comments aside
  // (`other./*x*/"T"` — the dot lookbehind alone misses that).
  const refStartOk = (index) => !masked.slice(0, index)
    .replace(new RegExp(String.raw`(?:\s|${commentPh})+$`), "").endsWith(".");
  const edits = [];
  const collect = (regex, build) => {
    for (const m of masked.matchAll(regex)) {
      const built = build(m);
      if (built != null) edits.push({ start: m.index, end: m.index + m[0].length, text: built });
    }
  };
  // ON target: first ON <ref> in the object definition whose
  // single-quoted spelling (if any) resolves canonical.
  for (const m of masked.matchAll(new RegExp(String.raw`\b(ON)(${gapZ})(${ref})`, "gi"))) {
    if (!validRef(m[3])) continue;
    edits.push({ start: m.index, end: m.index + m[0].length,
      text: `${m[1]}${m[2]}${aside}${carried(m[3])}` });
    break;
  }
  // Keyword-anchored body refs, parenthesized factors included:
  // FROM (T), JOIN ((main.T)), INSERT INTO /*x*/ T, UPDATE /*x*/ T.
  collect(new RegExp(String.raw`\b(INTO|FROM|JOIN|UPDATE(?:${gap}OR${gap}(?:IGNORE|REPLACE|ABORT|FAIL|ROLLBACK))?)(${gapP})((?:\(${ogap})*)(${ref})`, "gi"),
    (m) => (validRef(m[4]) ? `${m[1]}${m[2]}${m[3]}${aside}${carried(m[4])}` : null));
  // Comma-join factors: `FROM T a, T b`, `FROM (T a, T b)`. A
  // comma only separates table factors inside a FROM/JOIN table
  // list, so decide from same-level context: nearest preceding
  // FROM/JOIN with no clause terminator between, or a
  // parenthesized factor opened right after FROM/JOIN/comma
  // (a SELECT inside the parens is a subquery, not a factor list).
  const tokens = [...masked.matchAll(new RegExp(
    String.raw`[A-Za-z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*|"(?:[^"]|"")*"|\[[^\]]+\]|` + "`(?:[^`]|``)*`" +
    String.raw`|${commentPh}|${litPh}|[(),.;]|\S`, "g"))]
    .map((m) => ({ text: m[0], index: m.index, upper: m[0].toUpperCase() }));
  const TERMINATORS = new Set(["WHERE", "GROUP", "ORDER", "HAVING", "LIMIT",
    "WINDOW", "UNION", "INTERSECT", "EXCEPT", "SET", "VALUES", "WHEN",
    "THEN", "ELSE", "RETURNING"]);
  const commaIsTableList = (commaIndex) => {
    const at = tokens.findIndex((t) => t.index === commaIndex && t.text === ",");
    let depth = 0;
    let sawSelect = false;
    for (let k = at - 1; k >= 0; k -= 1) {
      const t = tokens[k];
      if (t.text === ")") { depth += 1; continue; }
      if (t.text === "(") {
        if (depth > 0) { depth -= 1; continue; }
        // Opening paren of the level the comma sits in: a table
        // factor only if FROM/JOIN/comma opened it and no SELECT
        // at any intervening level makes it a subquery select
        // list. Nested factor parens (`FROM ((T a, T b))`) walk
        // out through each `(` to the keyword that opened the
        // factor; a SELECT seen on the way still vetoes.
        let p = k - 1;
        while (p >= 0 && new RegExp(`^${commentPh}$`).test(tokens[p].text)) p -= 1;
        if (p >= 0 && tokens[p].text === "(") { k = p + 1; continue; }
        return !sawSelect && p >= 0 &&
          ["FROM", "JOIN", ","].includes(tokens[p].upper);
      }
      if (depth !== 0) continue;
      if (t.text === ";") return false;
      if (t.upper === "SELECT" || t.upper === "WITH") sawSelect = true;
      if (TERMINATORS.has(t.upper)) return false;
      if (t.upper === "FROM" || t.upper === "JOIN") return !sawSelect;
    }
    return false;
  };
  collect(new RegExp(String.raw`(,)(${ogap})((?:\(${ogap})*)(${ref})(?=${ogap}(?:,|;|\)|\b(?:AS|ON|JOIN|LEFT|RIGHT|FULL|INNER|CROSS|NATURAL|WHERE|GROUP|ORDER|HAVING|LIMIT|WINDOW|UNION|INTERSECT|EXCEPT|INDEXED|NOT|END)\b|${identM}|$))`, "gi"),
    (m) => (validRef(m[4]) && commaIsTableList(m.index)
      ? `${m[1]}${m[2]}${m[3]}${aside}${carried(m[4])}` : null));
  // `INDEXED BY <canonical index>` after a canonical ref: the
  // aside snapshot carries no such index, so the preserved copy
  // would throw `no such index` when fired. It is a planner hint
  // only — drop it (comments carried), semantics preserved.
  // Other tables' hints are untouched (ref must be canonical,
  // not the tail of an other-schema reference).
  for (const m of masked.matchAll(new RegExp(
    String.raw`${refGuarded}(?:${ogap}(?:AS${gapZ})?${identM})?(${ogap}INDEXED${gap}BY${gapZ}${identM})`, "gi"))) {
    if (!validRef(m[1]) || !refStartOk(m.index)) continue;
    edits.push({ start: m.index + m[1].length +
        (m[0].length - m[1].length - m[2].length),
      end: m.index + m[0].length, text: carried(m[2]) });
  }
  // `T.column` / `main.T.column` / `'T'.column` qualifiers,
  // comments around dots.
  collect(new RegExp(String.raw`${refGuarded}(${ogap}\.${ogap})(?="|\[|` + "`" + String.raw`|[A-Za-z_\u0080-\uFFFF]|${litPh})`, "gi"),
    (m) => (validRef(m[1]) && refStartOk(m.index) ? `${aside}${carried(m[1])}${m[2]}` : null));
  edits.sort((a, b) => a.start - b.start || b.end - a.end);
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue; // earlier rule already claimed it
    out += masked.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  out += masked.slice(cursor);
  return restore(out);
}

/**
 * Rename any squat on a reserved name aside, preserving it: tables
 * rename in place; views, triggers and indexes (which SQLite
 * cannot rename) are recreated under the aside name from their
 * stored SQL first, then the original is dropped.
 */
function renameAside(db, row, temp = false) {
  const aside = asideName(db, row.name);
  const schema = temp ? "temp" : "main";
  if (row.type === "table") {
    db.exec(`ALTER TABLE ${schema}.${quoteIdent(row.name)} RENAME TO ${quoteIdent(aside)}`);
    return;
  }
  if (row.sql) {
    // Stored temp SQL loses its TEMP keyword; put it back so the
    // aside copy lands in the temp schema, not main.
    let sql = row.sql;
    if (temp && !new RegExp(String.raw`^CREATE${RAW_GAP}(?:UNIQUE${RAW_GAP})?(?:TEMP|TEMPORARY)\b`, "i").test(sql)) {
      sql = sql.replace(new RegExp(String.raw`^CREATE(${RAW_GAP}(?:UNIQUE${RAW_GAP})?)`, "i"), "CREATE TEMP$1");
    }
    const renamed = renameObjectSql(sql, aside);
    if (renamed !== sql) {
      db.exec(renamed);
      db.exec(`DROP ${row.type.toUpperCase()} IF EXISTS ${schema}.${quoteIdent(row.name)}`);
      return;
    }
  }
  // Unrecreatable squat (no stored SQL): drop is the only way to
  // free the reserved name.
  db.exec(`DROP ${row.type.toUpperCase()} IF EXISTS ${schema}.${quoteIdent(row.name)}`);
}

/**
 * An UPSERT conflict target needs a PRIMARY KEY / UNIQUE arbiter
 * (`ON CONFLICT(id) DO UPDATE`); a bare CTAS snapshot has none,
 * so the preserved copy threw when fired. Mirror every unique
 * constraint the canonical table actually carries (PK/UNIQUE
 * autoindexes, unique indexes incl. expression/partial/collate
 * forms via their stored SQL) onto the snapshot. The canonical
 * arbiters (id; owner+idempotency_key partial) are attempted
 * only when canonical did not carry them AND the detached
 * trigger actually needs that arbiter to fire — an ON CONFLICT
 * target on the canonical table matching it. Attempting them
 * unconditionally tightened preserved copies beyond canonical:
 * a plain echo duplicating owner/key (key index dropped) or id
 * (no-PK wrong-shape table) fired on canonical but threw aside,
 * and REPLACE / INSERT OR IGNORE aside semantics silently
 * changed. Each attempt is best-effort: corrupt data that
 * already violates a canonical arbiter (duplicate ids on a
 * wrong-shape table) must not stop ensure converging — the
 * snapshot then simply lacks that arbiter, as canonical did.
 */
function neededAttemptedArbiters(sql) {
  const needed = { id: false, key: false };
  if (!sql) return needed;
  const mask = maskSql(sql);
  const { masked, commentPh, litPh, litOpen, close, saved } = mask;
  const { gap, ogap, gapZ, ref, validRef } = refKit(mask);
  // Statement split on semicolon tokens only: literals/comments
  // are masked and quoted identifiers stay whole, so a ';' inside
  // either never separates an INSERT from its ON CONFLICT.
  const statements = [];
  let start = 0;
  for (const m of masked.matchAll(new RegExp(
    String.raw`"(?:[^"]|"")*"|\[[^\]]+\]|` + "`(?:[^`]|``)*`" +
    String.raw`|${commentPh}|${litPh}|;`, "g"))) {
    if (m[0] !== ";") continue;
    statements.push(masked.slice(start, m.index));
    start = m.index + 1;
  }
  statements.push(masked.slice(start));
  const canonPredicate = (text) => text
    .replace(new RegExp(commentPh, "g"), "")
    .replace(new RegExp(`${litOpen}(\\d+)${close}`, "g"),
      (_m, n) => saved[Number(n)])
    .replace(/"(?:[^"]|"")+"|`(?:[^`]|``)+`|\[[^\]]+\]/g,
      (q) => q.slice(1, -1).replaceAll('""', '"').replaceAll("``", "`"))
    .toLowerCase().replaceAll("!=", "<>").replace(/[\s();]/g, "");
  for (const stmt of statements) {
    const insert = stmt.match(new RegExp(
      String.raw`\bINSERT(?:${gap}OR${gap}(?:IGNORE|REPLACE|ABORT|FAIL|ROLLBACK))?${gap}INTO${gapZ}(${ref})`, "i"));
    if (!insert || !validRef(insert[1])) continue;
    const rest = stmt.slice(insert.index + insert[0].length);
    const conflict = rest.match(new RegExp(String.raw`\bON${gap}CONFLICT${ogap}\(`, "i"));
    if (!conflict) continue;
    // Balanced-paren conflict target (expression targets nest).
    let depth = 1;
    let end = conflict.index + conflict[0].length;
    while (end < rest.length && depth > 0) {
      if (rest[end] === "(") depth += 1;
      else if (rest[end] === ")") depth -= 1;
      end += 1;
    }
    if (depth !== 0) continue;
    const target = rest.slice(conflict.index + conflict[0].length, end - 1);
    // A single-quoted spelling in the target is a literal
    // expression, not a column (`ON CONFLICT('id')` matches no
    // arbiter and throws, on canonical and aside alike).
    if (new RegExp(litPh).test(target)) continue;
    const cols = target
      .replace(new RegExp(commentPh, "g"), " ")
      .replace(/"(?:[^"]|"")+"|`(?:[^`]|``)+`|\[[^\]]+\]/g,
        (q) => q.slice(1, -1).replaceAll('""', '"').replaceAll("``", "`"))
      .toLowerCase()
      .replace(/\bcollate\s+binary\b/g, " ")
      .replace(/\b(?:asc|desc)\b/g, " ")
      .replace(/\s+/g, "");
    if (cols === "id") needed.id = true;
    if (cols === "owner_id,idempotency_key" ||
        cols === "idempotency_key,owner_id") {
      // The attempted key arbiter is partial; it only matches a
      // target predicate canonical-equivalent to its own
      // (reversed/weaker/stronger predicates throw on canonical
      // and must throw aside, untightened).
      const where = rest.slice(end).match(new RegExp(
        String.raw`^${ogap}WHERE${gap}([\s\S]*?)(?=${gap}DO${gap}(?:NOTHING|UPDATE)\b|$)`, "i"));
      if (where && canonPredicate(where[1]) === canonPredicate(KEY_PREDICATE)) {
        needed.key = true;
      }
    }
  }
  return needed;
}
function collectArbiterDefs(db) {
  if (!tableExists(db, TABLE)) return [];
  return db.prepare(`PRAGMA main.index_list(${quoteIdent(TABLE)})`).all()
    .filter((r) => r.unique)
    .map((idx) => ({
      name: idx.name,
      partial: idx.partial,
      sql: masterRow(db, idx.name)?.sql || null,
      cols: db.prepare(
        `SELECT name, desc, coll FROM main.pragma_index_xinfo('${String(idx.name).replaceAll("'", "''")}')
         WHERE key = 1 ORDER BY seqno`).all(),
    }));
}

function addSnapshotArbiters(db, asideTable, defs, needed = {}) {
  const asideCols = new Set(db.prepare(`PRAGMA table_info(${quoteIdent(asideTable)})`)
    .all().map((c) => c.name));
  const covered = new Set();
  const attempt = (sql) => { try { db.exec(sql); } catch { /* data violates it */ } };
  for (const idx of defs) {
    const info = idx.cols;
    covered.add(`${info.map((r) => r.name).join(",")}|${idx.partial}`);
    if (idx.sql) {
      // Arbiter names live under the snapshot name so they never
      // collide with the detached object's own aside name when
      // the extra object being moved is that unique index.
      const renamed = renameObjectSql(idx.sql,
        asideName(db, `${asideTable}_arb_${idx.name}`));
      attempt(rewriteDetached(renamed, asideTable));
    } else if (info.length && info.every((r) => r.name && asideCols.has(r.name))) {
      const cols = info
        .map((r) => `${quoteIdent(r.name)}${r.coll && r.coll.toUpperCase() !== "BINARY"
          ? ` COLLATE ${quoteIdent(r.coll)}` : ""}${r.desc ? " DESC" : ""}`).join(", ");
      // Autoindex names start sqlite_ (reserved for new objects).
      attempt(`CREATE UNIQUE INDEX ${quoteIdent(asideName(db, `${asideTable}_arb_${idx.name}`))}
        ON ${quoteIdent(asideTable)} (${cols})`);
    }
  }
  if (needed.id && asideCols.has("id") && !covered.has("id|0")) {
    attempt(`CREATE UNIQUE INDEX ${quoteIdent(asideName(db, `${asideTable}_arb_id`))}
      ON ${quoteIdent(asideTable)} (id)`);
  }
  if (needed.key && asideCols.has("owner_id") && asideCols.has("idempotency_key") &&
      !covered.has("owner_id,idempotency_key|1")) {
    attempt(`CREATE UNIQUE INDEX ${quoteIdent(asideName(db, `${asideTable}_arb_key`))}
      ON ${quoteIdent(asideTable)} (owner_id, idempotency_key) WHERE ${KEY_PREDICATE}`);
  }
}

/**
 * Extra index/trigger on the canonical table: preserving it live
 * on the table would keep rejecting valid rows, so it is recreated
 * detached on an aside snapshot copy of the table's rows, then the
 * original is dropped. Definition and data both survive aside.
 */
function moveExtraAside(db, row, temp = false, arbiterCache = {}) {
  const asideTable = asideName(db, TABLE);
  const asideObject = asideName(db, row.name);
  const schema = temp ? "temp" : "main";
  // Arbiter definitions are captured once per ensure, before the
  // first extra object detaches: later snapshots must still carry
  // arbiters whose unique index was itself detached earlier in
  // the same ensure (expression-index upsert target).
  if (!arbiterCache.defs) arbiterCache.defs = collectArbiterDefs(db);
  db.exec(`CREATE ${temp ? "TEMP " : ""}TABLE ${quoteIdent(asideTable)} AS SELECT * FROM main.${quoteIdent(TABLE)}`);
  addSnapshotArbiters(db, asideTable, arbiterCache.defs,
    row.type === "trigger" ? neededAttemptedArbiters(row.sql) : {});
  let sql = row.sql;
  if (temp && !new RegExp(String.raw`^CREATE${RAW_GAP}(?:TEMP|TEMPORARY)\b`, "i").test(sql)) {
    sql = sql.replace(new RegExp(String.raw`^CREATE(${RAW_GAP})`, "i"), "CREATE TEMP$1");
  }
  const renamed = rewriteDetached(renameObjectSql(sql, asideObject), asideTable);
  db.exec(renamed);
  db.exec(`DROP ${row.type.toUpperCase()} IF EXISTS ${schema}.${quoteIdent(row.name)}`);
}

function indexShapeOk(db, name, want) {
  const owner = db.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type='index' AND name=?").get(name);
  if (!owner || owner.type !== "index" || owner.tbl_name !== TABLE) return false;
  const row = db.prepare(
    `SELECT "unique" AS uniq, partial FROM pragma_index_list('${TABLE}') WHERE name=?`,
  ).get(name);
  if (!row || row.uniq !== want.unique || row.partial !== want.partial) return false;
  const info = db.prepare(`SELECT name, desc, coll FROM pragma_index_xinfo('${name}') WHERE key=1 ORDER BY seqno`).all();
  if (info.map((r) => r.name).join(",") !== want.cols.join(",")) return false;
  // Lookup is checked_at DESC; key index is plain ASC.
  const wantDesc = name === "idx_world_physics_lookup" ? [0, 0, 0, 1] : want.cols.map(() => 0);
  if (info.map((r) => r.desc).join(",") !== wantDesc.join(",")) return false;
  // Collation is semantics: COLLATE NOCASE on owner_id would merge
  // distinct owners U1/u1 into one idempotency key.
  if (info.some((r) => String(r.coll || "BINARY").toUpperCase() !== "BINARY")) return false;
  if (want.partial) {
    // Exact predicate, not substring: an extra AND owner_id<>'u1'
    // silently switches idempotency off for that owner.
    const canon = (s) => s.toLowerCase().replace(/[\s();]/g, "");
    const predicate = normSql(owner.sql).split(/\bwhere\b/)[1] || "";
    if (canon(predicate) !== canon(KEY_PREDICATE)) return false;
  }
  return true;
}

const createTableSql = (name) => {
  const cols = Object.entries(WORLD_PHYSICS_COLUMNS)
    .map(([n, t]) => `${n} ${t}${n === "id" ? " PRIMARY KEY" : ""}`).join(", ");
  return `CREATE TABLE ${name} (${cols})`;
};

/**
 * Rebuild a wrong-shape table (types/PK/WITHOUT ROWID), preserving
 * every row: values cast to the declared type, duplicate ids keep
 * their row under a suffixed id, duplicate idempotency keys keep the
 * earliest and clear later ones. 560 is unlanded in-stack.
 *
 * The old table is renamed aside, never dropped: DROP would fire
 * ON DELETE CASCADE into child tables referencing it (the migration
 * runner wraps up() in a transaction with foreign_keys ON, where
 * the pragma cannot be turned off), and extra-column values would
 * be lost. The aside table keeps every old row and column; child
 * FK references follow the rename to the preserved aside table.
 * Views / trigger bodies that referenced the canonical name are
 * rewritten back to it after the rebuild.
 */
function rebuildTable(db, shape) {
  const have = shape.byName;
  const order = shape.withoutRowid ? "id" : "rowid";
  const rows = db.prepare(`SELECT * FROM main.${TABLE} ORDER BY ${order}`).all();
  const referencing = db.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('view','trigger') AND tbl_name <> ? AND sql IS NOT NULL",
  ).all(TABLE).filter((row) => new RegExp(`\\b${TABLE}\\b`).test(row.sql));
  // Canonical-named indexes move with the rename and would block
  // recreating them on the new table; their definitions are the
  // canonical ones ensure recreates, so drop them first.
  for (const name of Object.keys(WORLD_PHYSICS_INDEXES)) {
    const owner = masterRow(db, name);
    if (owner?.type === "index" && owner.tbl_name === TABLE) {
      db.exec(`DROP INDEX IF EXISTS main.${quoteIdent(name)}`);
    }
  }
  const aside = asideName(db, TABLE);
  db.exec(`ALTER TABLE main.${quoteIdent(TABLE)} RENAME TO ${quoteIdent(aside)}`);
  db.exec(createTableSql(TABLE));
  const names = Object.keys(WORLD_PHYSICS_COLUMNS);
  const insert = db.prepare(
    `INSERT INTO ${TABLE} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`);
  const seenIds = new Set();
  const seenKeys = new Set();
  const cast = (name, value) => {
    if (value == null) return null;
    const type = baseType(WORLD_PHYSICS_COLUMNS[name]);
    if (type === "TEXT") return String(value);
    if (type === "INTEGER") { const n = Number(value); return Number.isFinite(n) ? Math.trunc(n) : 0; }
    if (type === "REAL") { const n = Number(value); return Number.isFinite(n) ? n : null; }
    return value;
  };
  const defaults = { owner_id: "", design_id: "", world_id: "", revision: 0, design_hash: "",
    scenario: "", inputs_json: "{}", fingerprint: "", status: "not_checked",
    result_json: "{}", checked_at: 0 };
  for (const row of rows) {
    const out = {};
    for (const name of names) {
      out[name] = have.has(name) ? cast(name, row[name]) : null;
      if (out[name] == null && name in defaults) out[name] = defaults[name];
    }
    let id = out.id ? String(out.id) : `wp_rebuilt_${seenIds.size}`;
    if (seenIds.has(id)) { let n = 2; while (seenIds.has(`${id}#dup${n}`)) n += 1; id = `${id}#dup${n}`; }
    out.id = id; seenIds.add(id);
    if (out.idempotency_key) {
      const key = `${out.owner_id}\0${out.idempotency_key}`;
      if (seenKeys.has(key)) out.idempotency_key = null;
      else seenKeys.add(key);
    }
    insert.run(...names.map((n) => out[n]));
  }
  // The rename rewrote referencing views / trigger bodies to the
  // aside name; point them back at the rebuilt canonical table.
  for (const row of referencing) {
    const current = masterRow(db, row.name);
    if (!current?.sql || !new RegExp(`\\b${aside}\\b`).test(current.sql)) continue;
    const restored = current.sql.replaceAll(`"${aside}"`, `"${TABLE}"`)
      .replace(new RegExp(`\\b${aside}\\b`, "g"), TABLE);
    db.exec(`DROP ${row.type.toUpperCase()} IF EXISTS main.${quoteIdent(row.name)}`);
    db.exec(restored);
  }
}

export function ensureWorldPhysicsSchema(db) {
  const arbiterCache = {};
  // Temp-schema squats first: they shadow every unqualified query
  // below (the dedupe UPDATE included).
  // Re-query each round: renaming a temp table rewrites its
  // triggers' tbl_name, so a snapshot list goes stale.
  for (let guard = 0; guard < 50; guard += 1) {
    const [row] = tempSquats(db);
    if (!row) break;
    // A temp trigger ON the canonical table must detach onto an
    // aside snapshot; renaming it alone leaves it firing.
    if (row.type === "trigger" && row.tbl_name === TABLE && tableExists(db, TABLE)) {
      moveExtraAside(db, row, true, arbiterCache);
    } else {
      renameAside(db, row, true);
    }
  }
  // Reserved-name squats: anything wearing the table name that is
  // not the table, or an index name that is not that index on the
  // table, is renamed aside preserving it (rows/definitions kept).
  for (const name of [TABLE, ...Object.keys(WORLD_PHYSICS_INDEXES)]) {
    // A trigger can share a name with a table/index, so every row
    // wearing a reserved name is judged, not just the first.
    const owners = db.prepare(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name=?").all(name);
    for (const owner of owners) {
      if (name === TABLE && owner.type === "table") continue;
      if (name !== TABLE && owner.type === "index" && owner.tbl_name === TABLE) continue;
      renameAside(db, owner);
    }
  }
  // Extra indexes/triggers on the canonical table detach aside
  // before any rebuild, so their definitions survive either way.
  if (tableExists(db, TABLE)) {
    for (const row of extraObjects(db)) moveExtraAside(db, row, false, arbiterCache);
  }
  if (!tableExists(db, TABLE)) {
    db.exec(createTableSql(TABLE));
  } else {
    let shape = tableShape(db);
    const missing = Object.keys(WORLD_PHYSICS_COLUMNS).filter((c) => !shape.byName.has(c));
    if (!shape.withoutRowid && shape.pkOk) {
      for (const name of missing) {
        try { db.exec(`ALTER TABLE ${TABLE} ADD COLUMN ${name} ${WORLD_PHYSICS_COLUMNS[name]}`); }
        catch { /* concurrent ensure added it first */ }
      }
      shape = tableShape(db);
    }
    if (!shape.ok) rebuildTable(db, shape);
  }
  for (const [name, want] of Object.entries(WORLD_PHYSICS_INDEXES)) {
    if (!indexShapeOk(db, name, want)) db.exec(`DROP INDEX IF EXISTS ${name}`);
  }
  // Duplicate keys from before the unique index: earliest keeps the
  // key, later rows keep everything else. Nothing is deleted.
  db.exec(`UPDATE ${TABLE} SET idempotency_key = NULL
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '' AND EXISTS (
      SELECT 1 FROM ${TABLE} AS earlier
      WHERE earlier.owner_id = ${TABLE}.owner_id
        AND earlier.idempotency_key = ${TABLE}.idempotency_key
        AND earlier.rowid < ${TABLE}.rowid)`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_world_physics_key
    ON ${TABLE} (owner_id, idempotency_key) WHERE ${KEY_PREDICATE}`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_world_physics_lookup
    ON ${TABLE} (owner_id, design_id, world_id, checked_at DESC)`);
}

export function hasWorldPhysicsSchema(db) {
  if (tempSquats(db).length) return false;
  const shape = tableShape(db);
  if (!shape?.ok) return false;
  if (extraObjects(db).length) return false;
  return Object.entries(WORLD_PHYSICS_INDEXES)
    .every(([name, want]) => indexShapeOk(db, name, want));
}

export function up(db) { ensureWorldPhysicsSchema(db); }

export function down(db) {
  for (const name of Object.keys(WORLD_PHYSICS_INDEXES)) db.exec(`DROP INDEX IF EXISTS ${name}`);
  db.exec(`DROP TABLE IF EXISTS ${TABLE}`);
}
