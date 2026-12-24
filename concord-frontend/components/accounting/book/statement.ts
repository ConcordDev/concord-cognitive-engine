/** Reads the files banks give out: CSV with a header row, or OFX/QFX. Whatever cannot be read is said, never guessed. */
export interface StatementLine { date: string; description: string; amount: number; bankRef?: string }
export interface Statement { lines: StatementLine[]; skipped: string[]; /** True when 03/04 could be either way round and the person has to say. */ dayFirstUnclear: boolean }

function cells(line: string, by: string): string[] {
  const out: string[] = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c; }
    else if (c === '"') quoted = true;
    else if (c === by) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  return [...out, cur.trim()];
}

/** "1,234.50", "(12.00)", "$5", "12.00-" and "1.234,50" all mean what they look like. */
export function readAmount(raw: string): number | null {
  let t = raw.replace(/[^\d.,()+-]/g, '');
  if (!/\d/.test(t)) return null;
  const minus = /^\(.*\)$/.test(t) || /-/.test(t);
  t = t.replace(/[()+-]/g, '');
  t = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? Math.round((minus ? -n : n) * 100) / 100 : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function readDate(raw: string, dayFirst: boolean): string | null {
  let y = 0, m = 0, d = 0;
  const iso = raw.match(/^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})/), parts = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/), named = raw.match(/^(\d{1,2})[ -]([a-z]{3})[a-z]*[ -](\d{4})/i) || null, us = raw.match(/^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/i);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (parts) { const [a, b] = [Number(parts[1]), Number(parts[2])]; y = Number(parts[3]) + (parts[3].length === 2 ? 2000 : 0); [d, m] = dayFirst ? [a, b] : [b, a]; }
  else if (named) [y, m, d] = [Number(named[3]), MONTHS.indexOf(named[2].toLowerCase()) + 1, Number(named[1])];
  else if (us) [y, m, d] = [Number(us[3]), MONTHS.indexOf(us[1].toLowerCase()) + 1, Number(us[2])];
  const at = new Date(Date.UTC(y, m - 1, d));
  return y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : null;
}

function readOfx(text: string): Statement {
  const skipped: string[] = [], lines: StatementLine[] = [];
  const get = (b: string, tag: string) => b.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i'))?.[1].trim() || '';
  for (const [i, b] of text.split(/<STMTTRN>/i).slice(1).entries()) {
    const date = readDate(get(b, 'DTPOSTED'), false), amount = readAmount(get(b, 'TRNAMT'));
    if (!date || !amount) { skipped.push(`Transaction ${i + 1} has no readable date or amount`); continue; }
    lines.push({ date, amount, description: [get(b, 'NAME'), get(b, 'MEMO')].filter(Boolean).join(' ').replace(/&amp;/g, '&') || 'No description', bankRef: get(b, 'FITID') || undefined });
  }
  return { lines, skipped, dayFirstUnclear: false };
}

export function readStatement(text: string, dayFirst?: boolean): Statement {
  if (/<STMTTRN>/i.test(text)) return readOfx(text);
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const by = [',', ';', '\t'].sort((a, b) => (rows[0] || '').split(b).length - (rows[0] || '').split(a).length)[0];
  const table = rows.map((l) => cells(l, by));
  const head = table.findIndex((r) => r.some((c) => /date/i.test(c)) && r.some((c) => /amount|debit|credit|withdraw|deposit|money|paid/i.test(c)));
  const names = head >= 0 ? table[head] : [];
  const find = (re: RegExp, not?: RegExp) => names.findIndex((n) => re.test(n) && !not?.test(n));
  // With no header row, the order is the simple one: date, description, amount, reference.
  const at = head >= 0
    ? { date: find(/date/i), text: find(/descr|narrat|payee|details|merchant|memo|name/i), amount: find(/amount/i, /balance/i), out: find(/debit|withdraw|money out|paid out/i), in: find(/credit|deposit|money in|paid in/i), ref: find(/ref|transaction id|fitid/i) }
    : { date: 0, text: 1, amount: 2, out: -1, in: -1, ref: 3 };
  const body = table.slice(head + 1);
  const slashed = body.map((r) => (r[at.date] || '').match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/)).filter((m) => !!m);
  const mustDay = slashed.some((m) => Number(m[1]) > 12), mustMonth = slashed.some((m) => Number(m[2]) > 12);
  const first = mustDay || (!mustMonth && !!dayFirst);
  const lines: StatementLine[] = [], skipped: string[] = [];
  body.forEach((r, i) => {
    const date = readDate(r[at.date] || '', first);
    let amount = at.amount >= 0 ? readAmount(r[at.amount] || '') : null;
    if (amount === null) { const out = readAmount(r[at.out] || ''), into = readAmount(r[at.in] || ''); if (out || into) amount = Math.round((Math.abs(into || 0) - Math.abs(out || 0)) * 100) / 100; }
    if (!date || !amount) { skipped.push(`Row ${head + i + 2}: ${!date ? 'no readable date' : 'no amount'}`); return; }
    lines.push({ date, amount, description: r[at.text] || 'No description', bankRef: r[at.ref] || undefined });
  });
  return { lines, skipped, dayFirstUnclear: slashed.length > 0 && !mustDay && !mustMonth && dayFirst === undefined };
}
