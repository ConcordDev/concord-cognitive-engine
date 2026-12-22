// data_analyze profiling: aggregates ONLY, computed on-device.
//
// The result never carries a raw cell value — no samples, no top
// values, no min/max for text. What leaves the device per column is
// {name, type, nulls, distinct, distinctCapped, numeric?, piiWarning?}
// where numeric {count,min,max,mean} appears only for all-numeric
// columns with at least SMALL_N_THRESHOLD non-null values (below that,
// min/max/mean would effectively disclose individual values, so the
// stats are suppressed and labelled small-n instead).
//
// Caps: file <= 8 MiB (refused), rows <= 100_000 and columns <= 100
// (profiled prefix, `truncated:true` + warning — aggregates then cover
// only the profiled prefix and say so), distinct counting capped at
// 1000 per column (`distinctCapped:true` beyond).
import { ToolError } from './grants.mjs';
import { profileParquet, profileSqlite, sniffBinaryDataFormat } from './data-formats.mjs';

export const MAX_DATA_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_DATA_ROWS = 100_000;
export const MAX_DATA_COLUMNS = 100;
export const DISTINCT_CAP = 1000;
export const SMALL_N_THRESHOLD = 5;

// Column-name tokens that suggest personal/sensitive data. Matching is
// token-based (snake_case / kebab / camelCase split, simple plurals),
// plus a few compounds where the sensitive word is glued on.
const PII_TOKENS = new Set([
  'email', 'phone', 'ssn', 'social', 'name', 'address', 'dob', 'birth',
  'passport', 'card', 'account', 'password', 'token',
]);
const PII_COMPOUNDS = [
  'username', 'fullname', 'firstname', 'lastname', 'emailaddress',
  'phonenumber', 'dateofbirth', 'socialsecurity', 'creditcard',
];

function piiMatch(columnName) {
  const spaced = String(columnName)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  const tokens = spaced.split(/[^a-z0-9]+/).filter(Boolean);
  for (const token of tokens) {
    const forms = [token, token.replace(/s$/, ''), token.replace(/es$/, '')];
    for (const form of forms) if (PII_TOKENS.has(form)) return form;
    if (PII_COMPOUNDS.includes(token)) return token;
  }
  const glued = tokens.join('');
  for (const compound of PII_COMPOUNDS) if (glued === compound) return compound;
  return null;
}

// --- CSV ---------------------------------------------------------------------

/**
 * RFC-4180-style CSV parse: quoted fields, "" escapes, commas and
 * newlines inside quotes, CRLF / CR / LF row endings, optional BOM.
 * A quote is special only at the start of a field; elsewhere it is a
 * literal character. Unterminated quotes are a parse error (the error
 * never echoes file content). Returns an array of rows (string arrays);
 * fully blank lines are dropped.
 */
export function parseCsv(text) {
  const src = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldQuoted = false;
  let fieldStarted = false;
  const endField = () => {
    row.push(field);
    field = '';
    fieldQuoted = false;
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    // Blank line (single empty unquoted field): not a data row.
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldQuoted = true;
      fieldStarted = true;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      endRow();
    } else {
      field += ch;
      fieldStarted = true;
    }
  }
  if (inQuotes) throw new ToolError('bad_input', 'CSV parse error: unterminated quoted field');
  // Final row without a trailing newline.
  if (fieldStarted || fieldQuoted || row.length > 0) endRow();
  return rows;
}

// --- value classification ----------------------------------------------------

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function isNullValue(value) {
  return value === null || value === undefined
    || (typeof value === 'string' && value.trim() === '');
}

/** Classify one non-null value; numericValue set only for numbers. */
function classify(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? { kind: 'number', numericValue: value, distinctKey: `n:${value}` }
      : { kind: 'string', distinctKey: `s:${String(value)}` };
  }
  if (typeof value === 'boolean') return { kind: 'boolean', distinctKey: `b:${value}` };
  if (Array.isArray(value)) return { kind: 'array', distinctKey: `j:${stableStringify(value)}` };
  if (typeof value === 'object') return { kind: 'object', distinctKey: `j:${stableStringify(value)}` };
  const text = String(value);
  const trimmed = text.trim();
  if (/^(true|false)$/i.test(trimmed)) {
    return { kind: 'boolean', distinctKey: `b:${trimmed.toLowerCase() === 'true'}` };
  }
  if (NUMBER_RE.test(trimmed)) {
    const numericValue = Number(trimmed);
    if (Number.isFinite(numericValue)) {
      return { kind: 'number', numericValue, distinctKey: `n:${numericValue}` };
    }
  }
  if (DATE_RE.test(trimmed) && !Number.isNaN(Date.parse(trimmed))) {
    return { kind: 'date', distinctKey: `s:${text}` };
  }
  return { kind: 'string', distinctKey: `s:${text}` };
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

// --- profiling -----------------------------------------------------------------

/**
 * Profile aligned rows. `names` is the full column list, `rows` an
 * array of value arrays aligned to it (missing cells = undefined).
 * Returns aggregates only; no cell value is copied into the result.
 */
function profileTable(names, rows, warnings) {
  let truncated = false;
  let columnNames = names;
  if (names.length > MAX_DATA_COLUMNS) {
    truncated = true;
    warnings.push(`column cap: profiled first ${MAX_DATA_COLUMNS} of ${names.length} columns`);
    columnNames = names.slice(0, MAX_DATA_COLUMNS);
  }
  let profiledRows = rows;
  if (rows.length > MAX_DATA_ROWS) {
    truncated = true;
    warnings.push(`row cap: aggregates cover first ${MAX_DATA_ROWS} of ${rows.length} rows`);
    profiledRows = rows.slice(0, MAX_DATA_ROWS);
  }

  const seenNames = new Set();
  const duplicateNames = new Set();
  const displayNames = columnNames.map((name, i) => {
    let display = typeof name === 'string' ? name : String(name ?? '');
    if (display.trim() === '') {
      display = `column_${i + 1}`;
      warnings.push(`column ${i + 1} has an empty name; reported as ${display}`);
    }
    if (seenNames.has(display)) duplicateNames.add(display);
    seenNames.add(display);
    return display;
  });
  for (const dup of duplicateNames) warnings.push(`duplicate column name "${dup}"`);

  const columns = displayNames.map((name, colIdx) => {
    let nulls = 0;
    let nonNull = 0;
    const kinds = new Set();
    const distinct = new Set();
    let distinctCapped = false;
    let numericCount = 0;
    let numericMin = Infinity;
    let numericMax = -Infinity;
    let numericSum = 0;
    for (const row of profiledRows) {
      const value = row[colIdx];
      if (isNullValue(value)) { nulls += 1; continue; }
      nonNull += 1;
      const { kind, numericValue, distinctKey } = classify(value);
      kinds.add(kind);
      if (!distinctCapped && !distinct.has(distinctKey)) {
        if (distinct.size >= DISTINCT_CAP) distinctCapped = true;
        else distinct.add(distinctKey);
      }
      if (kind === 'number') {
        numericCount += 1;
        if (numericValue < numericMin) numericMin = numericValue;
        if (numericValue > numericMax) numericMax = numericValue;
        numericSum += numericValue;
      }
    }
    const type = nonNull === 0 ? 'null' : kinds.size === 1 ? [...kinds][0] : 'mixed';
    const column = {
      name,
      type,
      nulls,
      distinct: distinct.size,
      distinctCapped,
    };
    if (type === 'number') {
      if (nonNull >= SMALL_N_THRESHOLD) {
        column.numeric = {
          count: numericCount,
          min: numericMin,
          max: numericMax,
          mean: numericSum / numericCount,
        };
      } else {
        // Small-n: min/max/mean would disclose individual values.
        column.numericSuppressed = `small-n (fewer than ${SMALL_N_THRESHOLD} non-null values)`;
      }
    }
    const pii = piiMatch(name);
    if (pii) {
      column.piiWarning = `column name suggests personal/sensitive data (matched "${pii}"); values withheld, aggregates only`;
      warnings.push(`PII-ish column "${name}": ${column.piiWarning}`);
    }
    if (distinctCapped) {
      warnings.push(`column "${name}" distinct count capped at ${DISTINCT_CAP}`);
    }
    return column;
  });

  return {
    rowCount: profiledRows.length,
    columnCount: columns.length,
    columns,
    truncated,
  };
}

function profileCsv(text, warnings) {
  const parsed = parseCsv(text);
  if (parsed.length === 0) throw new ToolError('bad_input', 'CSV file is empty (no header row)');
  const [header, ...dataRows] = parsed;
  let ragged = 0;
  const rows = dataRows.map((row) => {
    if (row.length !== header.length) ragged += 1;
    // Short rows pad with nulls; cells beyond the header are ignored.
    return header.map((_, i) => row[i]);
  });
  if (ragged > 0) {
    warnings.push(`${ragged} ragged row(s) did not match the ${header.length}-column header (short rows padded with nulls, extra cells ignored)`);
  }
  return profileTable(header, rows, warnings);
}

function profileJson(text, warnings) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ToolError('bad_input', 'JSON parse error');
  }
  const records = Array.isArray(parsed) ? parsed
    : (parsed && typeof parsed === 'object' && Array.isArray(parsed.rows) ? parsed.rows : null);
  if (!records) {
    throw new ToolError('bad_input', 'JSON data must be an array of objects or {rows: [...]}');
  }
  const names = [];
  const seen = new Set();
  for (const record of records) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new ToolError('bad_input', 'JSON rows must be objects');
    }
    for (const key of Object.keys(record)) {
      if (!seen.has(key)) { seen.add(key); names.push(key); }
    }
  }
  if (records.length === 0) warnings.push('no rows in JSON data');
  const rows = records.map((record) => names.map((name) => record[name]));
  return profileTable(names, rows, warnings);
}

/**
 * Profile a data file's bytes. Format from the extension when it is
 * .csv/.json, else sniffed from the first non-whitespace character.
 * Throws ToolError (too_large / bad_input); never echoes cell values.
 */
export function profileDataBuffer(buf, relPath = '', { absPath = null } = {}) {
  if (buf.length > MAX_DATA_FILE_BYTES) {
    throw new ToolError('too_large', `${relPath || 'data file'} is ${buf.length} bytes (cap ${MAX_DATA_FILE_BYTES})`);
  }
  // Binary formats are sniffed by magic, never by extension alone: a
  // renamed SQLite/Parquet file still profiles as what it is, and a
  // text file named .parquet falls through to the text path and fails
  // honestly there. Aggregates only, same contract as CSV/JSON.
  const binaryFormat = sniffBinaryDataFormat(buf);
  if (binaryFormat === 'sqlite') return profileSqlite(absPath);
  if (binaryFormat === 'parquet') return profileParquet(buf);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw new ToolError('bad_input', `${relPath || 'data file'} is not valid UTF-8 text`);
  }
  const lower = String(relPath).toLowerCase();
  let format;
  if (lower.endsWith('.csv')) format = 'csv';
  else if (lower.endsWith('.json')) format = 'json';
  else {
    const first = text.replace(/^\uFEFF/, '').trimStart()[0];
    format = (first === '[' || first === '{') ? 'json' : 'csv';
  }
  const warnings = [];
  const profile = format === 'json' ? profileJson(text, warnings) : profileCsv(text, warnings);
  return { format, ...profile, warnings };
}
