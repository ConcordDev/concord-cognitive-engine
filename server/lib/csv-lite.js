/**
 * csv-lite — a small, strict CSV reader/writer (RFC 4180 quoting) for import and export.
 * parseCsv never guesses: it returns rows of strings and says if a quote was left open.
 */

export function parseCsv(text) {
  const src = String(text == null ? "" : text).replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 2; continue; }
        inQuotes = false; i += 1; continue;
      }
      cell += ch; i += 1; continue;
    }
    if (ch === '"' && cell === "") { inQuotes = true; i += 1; continue; }
    if (ch === ",") { row.push(cell); cell = ""; i += 1; continue; }
    if (ch === "\r") { i += 1; continue; }
    if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; i += 1; continue; }
    cell += ch; i += 1;
  }
  if (inQuotes) return { ok: false, error: "unterminated_quote", rows: [] };
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return { ok: true, rows: rows.filter((r) => r.some((c) => c.trim() !== "")) };
}

// A cell that starts with = + - @ is a formula in a spreadsheet; prefix it so opening the file
// can never run one (CSV injection). Plain negative numbers are left alone.
function guard(v) {
  const s = String(v == null ? "" : v);
  if (/^[=+@]/.test(s) || (/^-/.test(s) && !/^-?\d+(\.\d+)?$/.test(s))) return `'${s}`;
  return s;
}

export function toCsv(header, rows) {
  const q = (v) => `"${guard(v).replace(/"/g, '""')}"`;
  return [header, ...rows].map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}
