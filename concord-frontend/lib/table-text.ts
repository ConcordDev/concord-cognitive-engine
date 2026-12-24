/** A table read out of pasted or opened text: names on the first line, then a row a line. Commas, tabs and semicolons all work. */
export type TableRow = Record<string, string>;
export interface TextTable { columns: string[]; rows: TableRow[] }

export function readTable(text: string): TextTable {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const mark = ['\t', ';', ','].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a), ',');
  const lines: string[][] = [[]];
  let cell = '', quoted = false;
  const endCell = () => { lines[lines.length - 1].push(cell.trim()); cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === mark) endCell();
    else if (c === '\n') { endCell(); lines.push([]); }
    else if (c !== '\r') cell += c;
  }
  endCell();
  const [head = [], ...body] = lines.filter((l) => l.some(Boolean));
  const seen = new Map<string, number>();
  // Two columns with one name would hide each other.
  const columns = head.map((name, i) => { const n = name.replace(/^\uFEFF/, '') || `Column ${i + 1}`, times = (seen.get(n) ?? 0) + 1; seen.set(n, times); return times > 1 ? `${n} (${times})` : n; });
  return { columns, rows: body.map((l) => Object.fromEntries(columns.map((n, i) => [n, l[i] ?? '']))) };
}

/** Columns that are numbers in at least nine rows out of ten, and change. */
export const numberColumns = (rows: Record<string, unknown>[], columns: string[]) => columns.filter((n) => {
  const nums = rows.map((r) => String(r[n] ?? '').replace(/,/g, '').trim()).filter((v) => v !== '' && Number.isFinite(Number(v)));
  return rows.length > 0 && nums.length >= rows.length * 0.9 && new Set(nums).size > 1;
});
