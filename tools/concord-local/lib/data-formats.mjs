// SQLite + Parquet aggregates-only profiling for data_analyze.
//
// Same egress contract as data-profile.mjs: schema names and aggregate
// counts/statistics leave the device; raw cell values never do. In
// particular Parquet column statistics min/max bytes are NEVER read
// into the result (they are raw values), and SQLite aggregates are
// computed by SQL aggregate functions — no row is ever selected.
//
// SQLite: uses node:sqlite (Node >= 22.5) when present, opened
// read-only. When the engine is absent the result is an honest
// NOT_COMPUTED with the same shape — never a fake parse. The file is
// opened by path on-device; nothing is copied or uploaded.
//
// Parquet: a minimal footer parser (Thrift compact protocol) reads
// FileMetaData only — schema, row counts, and per-column-chunk
// num_values / null_count / distinct_count statistics. Data pages are
// never decoded, so no value can leak through this path. Malformed
// footers are bad_input, not a guess.
import { createRequire } from 'node:module';
import { ToolError } from './grants.mjs';
import { MAX_DATA_COLUMNS, SMALL_N_THRESHOLD } from './data-profile.mjs';

export const MAX_DATA_TABLES = 50;
const PII_TOKENS = new Set([
  'email', 'phone', 'ssn', 'social', 'name', 'address', 'dob', 'birth',
  'passport', 'card', 'account', 'password', 'token',
]);
function piiWarningFor(name) {
  const tokens = String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const hit = tokens.find((t) => PII_TOKENS.has(t) || PII_TOKENS.has(t.replace(/s$/, '')));
  return hit
    ? `column name suggests personal/sensitive data (matched "${hit}"); values withheld, aggregates only`
    : null;
}

export function sniffBinaryDataFormat(buf) {
  if (buf.length >= 16 && buf.subarray(0, 16).toString('latin1') === 'SQLite format 3\0') return 'sqlite';
  if (buf.length >= 12
    && buf.subarray(0, 4).toString('latin1') === 'PAR1'
    && buf.subarray(buf.length - 4).toString('latin1') === 'PAR1') return 'parquet';
  return null;
}

function notComputed(format, reason, warnings = []) {
  return {
    format,
    status: 'NOT_COMPUTED',
    reason,
    rowCount: null,
    columnCount: 0,
    columns: [],
    tables: [],
    truncated: false,
    warnings: [...warnings, `${format} profile NOT_COMPUTED: ${reason}; no values were read or returned`],
  };
}

// --- SQLite ------------------------------------------------------------------

function loadSqlite() {
  try {
    const require = createRequire(import.meta.url);
    const mod = require('node:sqlite');
    return typeof mod?.DatabaseSync === 'function' ? mod : null;
  } catch {
    return null;
  }
}

const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;
const NUMERIC_AFFINITY = /(INT|REAL|FLOA|DOUB|NUMERIC|DECIMAL)/i;

export function profileSqlite(absPath, { sqliteModule } = {}) {
  const mod = sqliteModule === undefined ? loadSqlite() : sqliteModule;
  if (!mod) {
    return notComputed('sqlite', 'sqlite_engine_unavailable (node:sqlite not present in this Node runtime)');
  }
  if (!absPath) {
    return notComputed('sqlite', 'sqlite_needs_on_device_path (buffer-only profiling cannot open the database read-only)');
  }
  let db;
  try {
    db = new mod.DatabaseSync(absPath, { readOnly: true });
  } catch (e) {
    throw new ToolError('bad_input', `SQLite open failed (read-only): ${String(e?.message || e).slice(0, 120)}`);
  }
  try {
    // Defence in depth: even aggregate queries run under query_only.
    try { db.exec('PRAGMA query_only = ON'); } catch { /* readOnly already */ }
    const tableRows = db.prepare(
      "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ).all();
    const warnings = [];
    let truncated = false;
    const tables = [];
    let totalRows = 0;
    let totalColumns = 0;
    for (const t of tableRows.slice(0, MAX_DATA_TABLES)) {
      const tableName = String(t.name);
      const cols = db.prepare(`PRAGMA table_info(${quoteIdent(tableName)})`).all()
        .slice(0, MAX_DATA_COLUMNS);
      if (cols.length >= MAX_DATA_COLUMNS) truncated = true;
      let rowCount = 0;
      try {
        rowCount = Number(db.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(tableName)}`).get().n);
      } catch {
        warnings.push(`table "${tableName}" could not be counted (view or corrupt); skipped aggregates`);
        tables.push({ name: tableName, kind: String(t.type), rowCount: null, columns: [] });
        continue;
      }
      totalRows += rowCount;
      const columns = cols.map((c) => {
        const colName = String(c.name);
        const declaredType = String(c.type || '');
        const q = quoteIdent(colName);
        // One aggregate query per column; only counts/stats come back.
        // Numeric stats cover numeric-typed values only (typeof gate),
        // so a TEXT column can never disclose min/max through affinity.
        const agg = db.prepare(
          `SELECT COUNT(*) AS n,
                  SUM(CASE WHEN ${q} IS NULL THEN 1 ELSE 0 END) AS nulls,
                  COUNT(DISTINCT ${q}) AS distinct_count,
                  SUM(CASE WHEN typeof(${q}) IN ('integer','real') THEN 1 ELSE 0 END) AS numeric_count,
                  MIN(CASE WHEN typeof(${q}) IN ('integer','real') THEN ${q} END) AS numeric_min,
                  MAX(CASE WHEN typeof(${q}) IN ('integer','real') THEN ${q} END) AS numeric_max,
                  AVG(CASE WHEN typeof(${q}) IN ('integer','real') THEN ${q} END) AS numeric_mean
           FROM ${quoteIdent(tableName)}`,
        ).get();
        const nulls = Number(agg.nulls ?? 0);
        const numericCount = Number(agg.numeric_count ?? 0);
        const nonNull = rowCount - nulls;
        const type = numericCount > 0 && numericCount === nonNull ? 'number'
          : NUMERIC_AFFINITY.test(declaredType) ? 'number' : 'string';
        const column = {
          name: colName,
          declaredType: declaredType || null,
          type,
          nulls,
          distinct: Number(agg.distinct_count ?? 0),
          distinctCapped: false,
        };
        if (numericCount > 0 && numericCount === nonNull) {
          if (numericCount >= SMALL_N_THRESHOLD) {
            column.numeric = {
              count: numericCount,
              min: Number(agg.numeric_min),
              max: Number(agg.numeric_max),
              mean: Number(agg.numeric_mean),
            };
          } else {
            column.numericSuppressed = `small-n (fewer than ${SMALL_N_THRESHOLD} non-null values)`;
          }
        }
        const pii = piiWarningFor(colName);
        if (pii) {
          column.piiWarning = pii;
          warnings.push(`PII-ish column "${tableName}.${colName}": ${pii}`);
        }
        return column;
      });
      totalColumns += columns.length;
      tables.push({ name: tableName, kind: String(t.type), rowCount, columns });
    }
    if (tableRows.length > MAX_DATA_TABLES) {
      truncated = true;
      warnings.push(`table cap: profiled first ${MAX_DATA_TABLES} of ${tableRows.length} tables/views`);
    }
    if (tables.length === 0) warnings.push('no user tables or views in SQLite database');
    return {
      format: 'sqlite',
      status: 'computed',
      rowCount: totalRows,
      columnCount: totalColumns,
      // Flat column list mirrors the CSV/JSON shape for existing UI;
      // per-table detail rides in tables[].
      columns: tables.flatMap((t) => t.columns.map((c) => ({ ...c, table: t.name }))),
      tables,
      truncated,
      warnings,
    };
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError('bad_input', `SQLite profile failed: ${String(e?.message || e).slice(0, 120)}`);
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
}

// --- Parquet footer (Thrift compact protocol) --------------------------------
//
// Compact protocol recap: field header byte = (delta<<4)|type, or
// type byte + zigzag-varint field id when delta is 0; STOP = 0.
// Types: 1 true, 2 false, 3 byte, 4 i16, 5 i32, 6 i64, 7 double,
// 8 binary, 9 list, 10 set, 11 map, 12 struct. Integers are
// zigzag varints; binary is varint length + bytes; list header is
// (size<<4)|elemType or 0xF0|elemType + varint size.

const CT = { STOP: 0, TRUE: 1, FALSE: 2, BYTE: 3, I16: 4, I32: 5, I64: 6, DOUBLE: 7, BINARY: 8, LIST: 9, SET: 10, MAP: 11, STRUCT: 12 };
const MAX_THRIFT_DEPTH = 32;
const MAX_THRIFT_ITEMS = 100_000;

class ThriftReader {
  constructor(buf) { this.buf = buf; this.pos = 0; this.items = 0; }
  byte() {
    if (this.pos >= this.buf.length) throw new ToolError('bad_input', 'Parquet footer is truncated (thrift overrun)');
    return this.buf[this.pos++];
  }
  varint() {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i += 1) {
      const b = this.byte();
      result |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return result;
      shift += 7n;
    }
    throw new ToolError('bad_input', 'Parquet footer varint is too long');
  }
  zigzag() {
    const v = this.varint();
    return Number((v >> 1n) ^ (-(v & 1n)));
  }
  binary() {
    const len = Number(this.varint());
    if (!Number.isSafeInteger(len) || len < 0 || this.pos + len > this.buf.length) {
      throw new ToolError('bad_input', 'Parquet footer binary field overruns the footer');
    }
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
  value(type, depth) {
    if (depth > MAX_THRIFT_DEPTH) throw new ToolError('bad_input', 'Parquet footer nesting too deep');
    if (++this.items > MAX_THRIFT_ITEMS) throw new ToolError('bad_input', 'Parquet footer has too many items');
    switch (type) {
      case CT.TRUE: return true;
      case CT.FALSE: return false;
      case CT.BYTE: { const b = this.byte(); return b > 127 ? b - 256 : b; }
      case CT.I16: case CT.I32: case CT.I64: return this.zigzag();
      case CT.DOUBLE: {
        if (this.pos + 8 > this.buf.length) throw new ToolError('bad_input', 'Parquet footer double overruns');
        const v = this.buf.readDoubleLE(this.pos); this.pos += 8; return v;
      }
      case CT.BINARY: return this.binary();
      case CT.LIST: case CT.SET: {
        const header = this.byte();
        const elemType = header & 0x0f;
        let size = header >> 4;
        if (size === 15) size = Number(this.varint());
        if (!Number.isSafeInteger(size) || size < 0 || size > MAX_THRIFT_ITEMS) {
          throw new ToolError('bad_input', 'Parquet footer list size is implausible');
        }
        const out = [];
        for (let i = 0; i < size; i += 1) out.push(this.value(elemType, depth + 1));
        return out;
      }
      case CT.MAP: {
        const size = Number(this.varint());
        if (!Number.isSafeInteger(size) || size < 0 || size > MAX_THRIFT_ITEMS) {
          throw new ToolError('bad_input', 'Parquet footer map size is implausible');
        }
        if (size === 0) return [];
        const kv = this.byte();
        const keyType = kv >> 4; const valType = kv & 0x0f;
        const out = [];
        for (let i = 0; i < size; i += 1) {
          out.push([this.value(keyType, depth + 1), this.value(valType, depth + 1)]);
        }
        return out;
      }
      case CT.STRUCT: return this.struct(depth + 1);
      default: throw new ToolError('bad_input', `Parquet footer has unknown thrift type ${type}`);
    }
  }
  /** Struct as Map<fieldId, value>. Binary stays Buffer. */
  struct(depth = 0) {
    const fields = new Map();
    let lastId = 0;
    for (;;) {
      const header = this.byte();
      if (header === CT.STOP) return fields;
      const type = header & 0x0f;
      const delta = header >> 4;
      const fieldId = delta === 0 ? this.zigzag() : lastId + delta;
      lastId = fieldId;
      fields.set(fieldId, this.value(type, depth));
    }
  }
}

const PARQUET_TYPES = ['boolean', 'int32', 'int64', 'int96', 'float', 'double', 'byte_array', 'fixed_len_byte_array'];
const asText = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : typeof v === 'string' ? v : null);
const asCount = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

export function profileParquet(buf) {
  if (buf.length < 12 || sniffBinaryDataFormat(buf) !== 'parquet') {
    throw new ToolError('bad_input', 'not a Parquet file (PAR1 magic missing)');
  }
  const footerLen = buf.readUInt32LE(buf.length - 8);
  if (footerLen === 0 || footerLen > buf.length - 12 || footerLen > 16 * 1024 * 1024) {
    throw new ToolError('bad_input', `Parquet footer length ${footerLen} is implausible for a ${buf.length}-byte file`);
  }
  const footer = buf.subarray(buf.length - 8 - footerLen, buf.length - 8);
  const meta = new ThriftReader(footer).struct();
  // FileMetaData: 1 version, 2 schema[], 3 num_rows, 4 row_groups[],
  // 5 key_value_metadata, 6 created_by, 7 column_orders, ...
  const schema = Array.isArray(meta.get(2)) ? meta.get(2) : [];
  const numRows = asCount(meta.get(3));
  const rowGroups = Array.isArray(meta.get(4)) ? meta.get(4) : [];
  const warnings = [
    'Parquet profile is footer-metadata only: data pages were not decoded, and column min/max statistics (raw values) are withheld by design',
  ];
  let truncated = false;

  // Leaf schema elements (type set, no children) are the columns.
  const leafColumns = [];
  for (const el of schema) {
    if (!(el instanceof Map)) continue;
    const name = asText(el.get(4));
    const typeId = el.get(1);
    const numChildren = el.get(5);
    if (name && Number.isInteger(typeId) && !numChildren) {
      leafColumns.push({
        name,
        type: PARQUET_TYPES[typeId] ?? `type_${typeId}`,
        nulls: null,
        distinct: null,
        distinctCapped: false,
      });
    }
  }
  if (leafColumns.length > MAX_DATA_COLUMNS) truncated = true;
  const columns = leafColumns.slice(0, MAX_DATA_COLUMNS);

  // Aggregate chunk statistics across row groups: counts only.
  // ColumnChunk: 3 meta_data. ColumnMetaData: 3 path_in_schema[],
  // 5 num_values, 12 statistics {3 null_count, 4 distinct_count,
  // 1/2/5/6 min/max — deliberately never read}.
  const byPath = new Map(columns.map((c) => [c.name, c]));
  let chunkValues = 0;
  for (const rg of rowGroups) {
    if (!(rg instanceof Map)) continue;
    const chunks = Array.isArray(rg.get(1)) ? rg.get(1) : [];
    for (const chunk of chunks) {
      if (!(chunk instanceof Map)) continue;
      const md = chunk.get(3);
      if (!(md instanceof Map)) continue;
      const pathParts = Array.isArray(md.get(3)) ? md.get(3).map(asText).filter(Boolean) : [];
      const leaf = pathParts[pathParts.length - 1];
      const col = leaf ? byPath.get(leaf) : null;
      const numValues = asCount(md.get(5));
      if (numValues !== null) chunkValues += numValues;
      const stats = md.get(12);
      if (col && stats instanceof Map) {
        const nullCount = asCount(stats.get(3));
        const distinctCount = asCount(stats.get(4));
        if (nullCount !== null) col.nulls = (col.nulls ?? 0) + nullCount;
        if (distinctCount !== null) col.distinct = (col.distinct ?? 0) + distinctCount;
      }
    }
  }
  for (const col of columns) {
    const pii = piiWarningFor(col.name);
    if (pii) {
      col.piiWarning = pii;
      warnings.push(`PII-ish column "${col.name}": ${pii}`);
    }
    if (col.nulls === null) col.nullsUnknown = 'footer statistics carry no null_count for this column';
    if (col.distinct === null) col.distinctUnknown = 'footer statistics carry no distinct_count for this column';
  }
  return {
    format: 'parquet',
    status: 'computed',
    rowCount: numRows,
    columnCount: columns.length,
    columns,
    tables: [],
    rowGroups: rowGroups.length,
    truncated,
    warnings,
  };
}
