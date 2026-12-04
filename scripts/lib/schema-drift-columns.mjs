// Column existence for the schema-drift gate (scripts/verify-schema-drift.mjs).
//
// SQLite gives every ordinary table an implicit 64-bit key, readable as
// `rowid`, `oid` or `_rowid_`, even though PRAGMA table_info never lists it.
// A query that names it is correct SQL, not drift. Tables declared WITHOUT
// ROWID have no such key, so there it is drift like any other unknown name.
// A real column that happens to be named rowid is listed by PRAGMA and found
// the ordinary way.

export const IMPLICIT_ROWID_NAMES = Object.freeze(["rowid", "oid", "_rowid_"]);

/** True when a CREATE TABLE statement declares WITHOUT ROWID. */
export function isWithoutRowid(createSql) {
  return /\)\s*without\s+rowid\b/i.test(String(createSql || ""));
}

/**
 * @param {Map<string, Set<string>>} schema  table -> declared columns
 * @param {Set<string>} withoutRowid         tables declared WITHOUT ROWID
 * @returns {boolean|null} null when the table is unknown (cannot judge)
 */
export function columnExists(schema, withoutRowid, table, col) {
  const set = schema.get(table);
  if (!set) return null;
  if (set.has(col)) return true;
  if (IMPLICIT_ROWID_NAMES.includes(String(col).toLowerCase())) return !withoutRowid.has(table);
  return false;
}
