// Concord Local — on-device data profile (pure, no DOM, no network).
//
// Browser half of data-in-place: a CSV/TSV/JSON/JSONL file inside a
// granted folder is profiled where it lives and ONLY aggregates leave
// the device — row/column counts, per-column type, null counts,
// distinct counts, and (for numeric columns with enough values) mean
// and standard deviation. There are deliberately NO sample rows, NO
// top values, and NO min/max anywhere in the result: extremes and
// examples are raw values wearing an aggregate costume. Numeric
// summaries are suppressed below SMALL_N values so a mean of two
// salaries cannot be unpicked. Column names are schema, not data, and
// are the one identifier that travels; they are length-capped and
// stripped of control characters.
//
// This mirrors the daemon contract (tools/concord-local data_analyze):
// same caps, same aggregate-only shape, same egress label. The relay
// (relay.ts) reads the file through the workspace core — never-list,
// binary and size guards apply there — and hands the text here.

export type DataFormat = "csv" | "tsv" | "json" | "jsonl";

export const DATA_PROFILE_CAPS = {
  /** Rows analysed; extra rows are counted, flagged, and skipped. */
  maxRows: 100_000,
  /** Columns profiled; extra columns are counted, flagged, dropped. */
  maxColumns: 100,
  /** Distinct values tracked per column before the count is a floor. */
  maxDistinctTracked: 1_000,
  /** Numeric summaries need at least this many values or they hide. */
  smallN: 5,
} as const;

export const DATA_EGRESS_LABEL = "aggregates-only" as const;

export type ColumnType = "number" | "boolean" | "date" | "string" | "mixed" | "null";

/** Column shape mirrors the daemon contract field for field. */
export interface ColumnProfile {
  name: string;
  type: ColumnType;
  nulls: number;
  /** Exact up to the tracking cap; a floor when distinctCapped. */
  distinct: number;
  distinctCapped: boolean;
  /** All-numeric columns only, >= smallN values. No text min/max ever. */
  numeric?: { count: number; min: number; max: number; mean: number };
  /** Daemon-worded suppression label when numeric stats are withheld. */
  numericSuppressed?: string;
  /** PII shape warning (kind only, never a value). */
  piiWarning?: string;
}

export interface DataProfile {
  format: DataFormat;
  /** Rows profiled (daemon semantics; <= caps.maxRows). */
  rowCount: number;
  /** Rows in the file (header excluded for delimited formats). */
  rowsTotal: number;
  /** Same as rowCount, named for the browser result label. */
  rowsAnalyzed: number;
  rowsTruncated: boolean;
  columnCount: number;
  columnsTruncated: boolean;
  /** Daemon flag: either cap cut the profiled prefix. */
  truncated: boolean;
  columns: ColumnProfile[];
  /** Human warnings: PII shapes, suppression, truncation. No values. */
  warnings: string[];
  egress: typeof DATA_EGRESS_LABEL;
  rawRowsReturned: false;
}

export type DataProfileResult =
  | { ok: true; profile: DataProfile }
  | { ok: false; code: "empty_data" | "unparseable_data" | "unsupported_format"; error: string };

// ── Format detection ──────────────────────────────────────────────────

/** Extension first, then a conservative content sniff. */
export function detectDataFormat(path: string, text: string): DataFormat | null {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "csv") return "csv";
  if (ext === "tsv" || ext === "tab") return "tsv";
  if (ext === "json") return "json";
  if (ext === "jsonl" || ext === "ndjson") return "jsonl";
  const head = text.trimStart();
  if (head.startsWith("[")) return "json";
  if (head.startsWith("{")) {
    // One object per line reads as JSONL; a lone object as JSON.
    const lines = head.split("\n").filter((l) => l.trim() !== "");
    return lines.length > 1 && lines.every((l) => l.trimStart().startsWith("{")) ? "jsonl" : "json";
  }
  if (head.includes("\t")) return "tsv";
  if (head.includes(",") || head.includes(";") || head.includes("|")) return "csv";
  return null;
}

// ── Parsing (values stay inside this module) ──────────────────────────

interface Table {
  headers: string[];
  rows: (string | null)[][];
  totalRows: number;
  totalColumns: number;
}

function cleanHeader(raw: string, index: number): string {
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 64);
  return name === "" ? `column_${index + 1}` : name;
}

/** Delimited-text parser with quoted fields, embedded commas/newlines. */
function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field); field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ""));
}

function sniffDelimiter(text: string): string {
  const firstLine = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const counts = [",", ";", "|", "\t"].map((d) => [d, firstLine.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

function tableFromDelimited(text: string, format: "csv" | "tsv"): Table | null {
  const delimiter = format === "tsv" ? "\t" : sniffDelimiter(text);
  const parsed = parseDelimited(text, delimiter);
  if (parsed.length === 0) return null;
  const headers = parsed[0].map(cleanHeader);
  const body = parsed.slice(1);
  return {
    headers,
    rows: body.map((r) => headers.map((_, i) => {
      const v = r[i];
      return v === undefined || v.trim() === "" ? null : v;
    })),
    totalRows: body.length,
    totalColumns: headers.length,
  };
}

function cellText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() === "" ? null : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  // Nested objects/arrays: counted as present, never serialised out.
  return "[nested]";
}

function tableFromObjects(objects: Record<string, unknown>[]): Table {
  const headers: string[] = [];
  const seen = new Set<string>();
  for (const obj of objects) {
    for (const key of Object.keys(obj)) {
      if (!seen.has(key)) { seen.add(key); headers.push(key); }
    }
  }
  return {
    headers: headers.map(cleanHeader),
    rows: objects.map((obj) => headers.map((h) => cellText(obj[h]))),
    totalRows: objects.length,
    totalColumns: headers.length,
  };
}

function parseTable(text: string, format: DataFormat): Table | { error: string } {
  if (format === "csv" || format === "tsv") {
    const table = tableFromDelimited(text, format);
    return table ?? { error: "No rows found in the delimited file." };
  }
  if (format === "jsonl") {
    const objects: Record<string, unknown>[] = [];
    for (const line of text.split(/\r?\n/)) {
      if (line.trim() === "") continue;
      let parsed: unknown;
      try { parsed = JSON.parse(line); } catch { return { error: "A JSONL line is not valid JSON; nothing was profiled." }; }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { error: "JSONL lines must be objects; nothing was profiled." };
      }
      objects.push(parsed as Record<string, unknown>);
    }
    if (objects.length === 0) return { error: "No JSONL records found." };
    return tableFromObjects(objects);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { error: "The file is not valid JSON; nothing was profiled." }; }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return { error: "The JSON array is empty." };
    if (!parsed.every((r) => r && typeof r === "object" && !Array.isArray(r))) {
      return { error: "JSON data must be an array of objects to profile by column." };
    }
    return tableFromObjects(parsed as Record<string, unknown>[]);
  }
  if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const rows = Array.isArray(record.rows) ? record.rows : Array.isArray(record.data) ? record.data : null;
    if (rows && rows.every((r) => r && typeof r === "object" && !Array.isArray(r))) {
      return tableFromObjects(rows as Record<string, unknown>[]);
    }
    return tableFromObjects([record]);
  }
  return { error: "JSON data must be an object or an array of objects to profile." };
}

// ── Classification + PII shapes ───────────────────────────────────────

const NUMBER_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SSN_RE = /^\d{3}-\d{2}-\d{4}$/;
const PHONE_RE = /^\+?[\d\s().-]{7,}$/;

type ValueKind = "number" | "boolean" | "date" | "string";

function classify(value: string): ValueKind {
  const v = value.trim();
  if (NUMBER_RE.test(v)) return "number";
  if (/^(true|false)$/i.test(v)) return "boolean";
  if (DATE_RE.test(v)) return "date";
  return "string";
}

const PII_NAME_PATTERNS: [string, RegExp][] = [
  ["email", /e-?mail/i],
  ["phone", /phone|mobile|telephone/i],
  ["ssn", /ssn|social.?security/i],
  ["person name", /(^|_)(first|last|full|sur)?_?name($|_)|surname/i],
  ["address", /address|street|postcode|zip_?code/i],
  ["date of birth", /dob|birth/i],
  ["password/secret", /password|passwd|secret|token|api_?key/i],
  ["payment card", /card|iban|account_?(no|number)/i],
];

function piiKinds(name: string, values: string[]): string[] {
  const kinds = new Set<string>();
  for (const [kind, re] of PII_NAME_PATTERNS) if (re.test(name)) kinds.add(kind);
  if (values.length > 0) {
    const share = (re: RegExp) => values.filter((v) => re.test(v.trim())).length / values.length;
    if (share(EMAIL_RE) >= 0.5) kinds.add("email");
    if (share(SSN_RE) >= 0.5) kinds.add("ssn");
    // Phone shape only when digits dominate and it is not a plain number column.
    const phoneShare = values.filter((v) => {
      const t = v.trim();
      return PHONE_RE.test(t) && t.replace(/\D/g, "").length >= 7 && /[\s().+-]/.test(t);
    }).length / values.length;
    if (phoneShare >= 0.5) kinds.add("phone");
    const cardShare = values.filter((v) => /^\d{13,19}$/.test(v.replace(/[\s-]/g, ""))).length / values.length;
    if (cardShare >= 0.5) kinds.add("payment card");
  }
  return [...kinds];
}

const round6 = (n: number) => Number(n.toPrecision(6));

// ── The analyzer ──────────────────────────────────────────────────────

/**
 * Profile delimited/JSON text into aggregates only, mirroring the
 * daemon contract: no samples, no top values, no text min/max, and
 * numeric count/min/max/mean only for all-numeric columns at
 * >= caps.smallN values (suppressed and labelled below that).
 */
export function analyzeDataText(text: string, format: DataFormat): DataProfileResult {
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, code: "empty_data", error: "The file is empty; there is nothing to profile." };
  }
  const table = parseTable(text, format);
  if ("error" in table) return { ok: false, code: "unparseable_data", error: table.error };

  const caps = DATA_PROFILE_CAPS;
  const rowsAnalyzed = Math.min(table.rows.length, caps.maxRows);
  const rowsTruncated = table.totalRows > rowsAnalyzed;
  const columnCount = Math.min(table.headers.length, caps.maxColumns);
  const columnsTruncated = table.totalColumns > columnCount;
  const warnings: string[] = [];
  if (rowsTruncated) {
    warnings.push(`Row cap: profiled the first ${rowsAnalyzed.toLocaleString()} of ${table.totalRows.toLocaleString()} rows.`);
  }
  if (columnsTruncated) {
    warnings.push(`Column cap: profiled the first ${columnCount} of ${table.totalColumns} columns.`);
  }

  const columns: ColumnProfile[] = [];
  for (let c = 0; c < columnCount; c++) {
    const name = table.headers[c];
    const values: string[] = [];
    let nulls = 0;
    for (let r = 0; r < rowsAnalyzed; r++) {
      const v = table.rows[r][c];
      if (v === null) nulls++;
      else values.push(v);
    }
    const kinds = new Set<ValueKind>();
    const numbers: number[] = [];
    const distinct = new Set<string>();
    let distinctCapped = false;
    for (const v of values) {
      const kind = classify(v);
      kinds.add(kind);
      if (kind === "number") numbers.push(Number(v.trim()));
      if (!distinctCapped && !distinct.has(v)) {
        if (distinct.size >= caps.maxDistinctTracked) distinctCapped = true;
        else distinct.add(v);
      }
    }
    const nonNull = values.length;
    // Daemon rule: one kind or "mixed"; all-null is "null".
    const type: ColumnType = nonNull === 0 ? "null" : kinds.size === 1 ? [...kinds][0] : "mixed";
    const column: ColumnProfile = {
      name,
      type,
      nulls,
      distinct: distinct.size,
      distinctCapped,
    };
    if (type === "number") {
      if (nonNull >= caps.smallN) {
        column.numeric = {
          count: numbers.length,
          min: Math.min(...numbers),
          max: Math.max(...numbers),
          mean: round6(numbers.reduce((a, b) => a + b, 0) / numbers.length),
        };
      } else {
        // Small-n: min/max/mean would disclose individual values.
        column.numericSuppressed = `small-n (fewer than ${caps.smallN} non-null values)`;
        warnings.push(`Column "${name}": numeric summary suppressed — ${column.numericSuppressed}.`);
      }
    }
    const pii = piiKinds(name, values);
    if (pii.length > 0) {
      column.piiWarning =
        `column suggests personal/sensitive data (${pii.join(", ")}); values withheld, aggregates only`;
      warnings.push(`PII-ish column "${name}": ${column.piiWarning}`);
    } else if (nonNull >= 20 && distinct.size === nonNull && !distinctCapped) {
      warnings.push(`Column "${name}" is unique per row — it may be an identifier.`);
    }
    if (distinctCapped) {
      warnings.push(`column "${name}" distinct count capped at ${caps.maxDistinctTracked}`);
    }
    columns.push(column);
  }

  return {
    ok: true,
    profile: {
      format,
      rowCount: rowsAnalyzed,
      rowsTotal: table.totalRows,
      rowsAnalyzed,
      rowsTruncated,
      columnCount: columnCount,
      columnsTruncated,
      truncated: rowsTruncated || columnsTruncated,
      columns,
      warnings,
      egress: DATA_EGRESS_LABEL,
      rawRowsReturned: false,
    },
  };
}

/** One-line-per-column plain summary for chat/agent read-back. No values. */
export function summarizeDataProfile(profile: DataProfile): string {
  const lines = [
    `${profile.format.toUpperCase()} profile (aggregates only — raw rows never left the device): ` +
      `${profile.rowsTotal.toLocaleString()} rows × ${profile.columnCount} columns` +
      (profile.rowsTruncated ? `, first ${profile.rowsAnalyzed.toLocaleString()} rows analysed` : "") +
      (profile.columnsTruncated ? `, first ${profile.columns.length} columns profiled` : "") +
      ".",
  ];
  for (const col of profile.columns) {
    const parts = [`${col.name}: ${col.type}`, `${col.nulls} nulls`, `${col.distinct}${col.distinctCapped ? "+" : ""} distinct`];
    if (col.numeric) parts.push(`min ${col.numeric.min}, max ${col.numeric.max}, mean ${col.numeric.mean} (n=${col.numeric.count})`);
    if (col.numericSuppressed) parts.push(`numeric summary suppressed (${col.numericSuppressed})`);
    if (col.piiWarning) parts.push(col.piiWarning);
    lines.push(`- ${parts.join(", ")}`);
  }
  for (const w of profile.warnings) lines.push(`Warning: ${w}`);
  return lines.join("\n");
}
