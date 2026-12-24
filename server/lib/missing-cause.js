// server/lib/missing-cause.js
//
// "You're missing something": given a table, the column that was measured and
// the columns someone thinks explain it, is there something else going on, and
// is one of the other columns it?
//
// Built on causal-closure.js. That module asks whether a system's past fixes
// its next moment. A table of measurements asks something else, whether a row's
// own values explain that row, so the rows are matched to themselves here and
// only its fitting and leftover tests are shared.
//
// Two ways to know something is missing, both judged on rows the fit never saw:
//   another column   adding it explains clearly more of the leftover than the
//                    same column shuffled does
//   the row order    what's left over rises and falls together down the table,
//                    more than chance would. That is only a sign when the rows
//                    are in the order they were measured, and it is said so
// It finds what moves with the result, never what causes it.

import { PREDICTORS, crossValPredict, fitCeilingPredictor, residualStructure } from "./causal-closure.js";

export const LIMITS = { rows: 1000, minRows: 24, causes: 4, others: 12 };
const refuse = (error, message) => ({ ok: false, error, message });

const breath = () => new Promise((done) => { setImmediate(done); });
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sumSq = (a) => { const m = mean(a); return a.reduce((s, v) => s + (v - m) ** 2, 0); };
const share = (y, p) => { const all = sumSq(y); return all > 0 ? 1 - y.reduce((s, v, i) => s + (v - p[i]) ** 2, 0) / all : 0; };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const shuffled = (a, next) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
/** Same spread for every column, so one in thousands doesn't drown one in tenths. */
const level = (a) => { const m = mean(a), sd = Math.sqrt(sumSq(a) / a.length) || 1; return a.map((v) => (v - m) / sd); };
/** A blank is not a zero. */
const numberOf = (v) => { if (typeof v === "string") v = v.trim().replace(/,/g, ""); return v === "" || v === null || v === undefined || typeof v === "boolean" ? NaN : Number(v); };

/** Rows are dealt out in a fixed shuffle, so a table sorted by one column is still tested fairly. */
function fit(X, y) {
  const order = shuffled(X.map((_, i) => i), rng(7)), back = [];
  const { ceiling } = fitCeilingPredictor(order.map((i) => X[i]), order.map((i) => y[i]), { folds: 6, plateauEps: 0.005 });
  order.forEach((i, k) => { back[i] = ceiling.oof[k]; });
  return { r2: ceiling.r2, predicted: back };
}
/** How much of what's left these columns account for, and what is still left after them. */
function leftoverExplained(X, y) {
  const order = shuffled(X.map((_, i) => i), rng(7)), A = order.map((i) => X[i]), b = order.map((i) => y[i]);
  let best = { gain: -Infinity, rest: [] };
  for (const key of ["linear", "poly2"]) {
    const p = crossValPredict(A, b, PREDICTORS[key], { folds: 6 }), gain = share(b, p);
    if (gain > best.gain) { best = { gain, rest: [] }; order.forEach((i, k) => { best.rest[i] = b[k] - p[k]; }); }
  }
  return best;
}

/**
 * @param {{rows: object[], result: string, causes: string[], ordered?: boolean}} input
 *   `ordered` is true when the rows are in the order they were measured.
 */
export async function findMissingCause({ rows, result, causes, ordered = false } = {}) {
  if (!Array.isArray(rows) || !rows.length) return refuse("no_table", "Add a table first: one row for each measurement, with a name at the top of each column.");
  if (rows.length > LIMITS.rows) return refuse("too_many_rows", `That's ${rows.length.toLocaleString("en-US")} rows. Up to ${LIMITS.rows.toLocaleString("en-US")} can be checked at once.`);
  causes = [...new Set(Array.isArray(causes) ? causes.map(String) : [])].filter((c) => c !== result);
  if (!result) return refuse("no_result", "Say which column you measured.");
  if (!causes.length) return refuse("no_causes", "Pick at least one column you think explains it.");
  if (causes.length > LIMITS.causes) return refuse("too_many_causes", `Pick up to ${LIMITS.causes} columns.`);
  const names = [...new Set(rows.flatMap((r) => Object.keys(r || {})))].filter((n) => !n.startsWith("_"));
  const gone = [result, ...causes].find((c) => !names.includes(c));
  if (gone) return refuse("no_such_column", `There's no column called "${gone}".`);

  const kept = rows.map((r, i) => ({ row: i + 1, y: numberOf(r?.[result]), x: causes.map((c) => numberOf(r?.[c])), r })).filter((k) => Number.isFinite(k.y) && k.x.every(Number.isFinite));
  if (kept.length < LIMITS.minRows) return refuse("too_few_rows", `Only ${kept.length} rows have a number in every column you picked. At least ${LIMITS.minRows} are needed to tell a pattern from luck.`);
  const y = kept.map((k) => k.y);
  if (!(sumSq(y) > 0)) return refuse("no_change", `"${result}" is the same in every row, so there is nothing to explain.`);
  const flat = causes.find((_, j) => !(sumSq(kept.map((k) => k.x[j])) > 0));
  if (flat) return refuse("flat_cause", `"${flat}" is the same in every row, so it can't explain a change.`);

  const cols = causes.map((_, j) => level(kept.map((k) => k.x[j]))), X = kept.map((_, i) => cols.map((c) => c[i])), Y = level(y);
  const base = fit(X, Y), explained = Math.max(0, base.r2), left = Y.map((v, i) => v - base.predicted[i]);

  const sd = Math.sqrt(sumSq(y) / y.length); // back to the units it was measured in

  // Which of the other columns, if any, accounts for what's left?
  const usable = names.filter((n) => n !== result && !causes.includes(n)).map((name) => ({ name, v: kept.map((k) => numberOf(k.r?.[name])) }))
    .filter(({ v }) => v.every(Number.isFinite) && sumSq(v) > 0);
  const others = usable.slice(0, LIMITS.others), next = rng(11);
  // Every column looked at is another chance to be fooled, so the bar rises with how many there are.
  const TRIES = 19 * Math.max(1, Math.min(4, others.length));
  const found = [];
  for (const { name, v } of others) {
    await breath(); // a big table takes a second or two, and other people are waiting too
    const col = level(v), { gain, rest } = leftoverExplained(X.map((r, i) => [...r, col[i]]), left);
    if (!(gain > 0.05 && (1 - explained) * gain > 0.005)) continue;
    let beaten = 0;
    for (let t = 0; t < TRIES && !beaten; t++) {
      if (t % 10 === 9) await breath();
      const fake = shuffled(col, next);
      if (leftoverExplained(X.map((r, i) => [...r, fake[i]]), left).gain >= gain) beaten++;
    }
    if (!beaten) found.push({ column: name, gain: Math.min(1, gain), withIt: Math.min(1, explained + (1 - explained) * gain), leftover: rest.map((v) => v * sd) });
  }
  found.sort((a, b) => b.gain - a.gain);

  const runs = (series) => { const s = residualStructure(series, { arOrder: 3, surrogates: 200 }); return s.deterministic && s.z > 4; };
  // Leftovers that run together along a cause mean its curve wasn't caught, not that something is missing.
  // When that cause also climbs down the table, the two can't be told apart, so nothing is claimed.
  // Rows with the same value are put in a chance order, or the table's own order would show through.
  const luck = rng(13), lots = left.map(() => luck());
  const bent = causes.find((_, j) => runs(left.map((v, i) => [X[i][j], lots[i], v]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , v]) => v))) || null;
  const together = ordered && explained < 0.995 && runs(left);
  const verdict = found.length ? "found" : together && !bent ? "missing" : explained >= 0.95 ? "explained" : bent ? "shape" : "scatter";
  return {
    ok: true,
    result: {
      verdict, measured: result, causes, explained: Math.min(1, explained), ordered: !!ordered,
      candidates: found, bent, checked: others.map((o) => o.name), notChecked: names.filter((n) => n !== result && !causes.includes(n) && !others.some((o) => o.name === n)),
      rows: kept.length, skipped: rows.length - kept.length,
      typicalMiss: Math.sqrt(mean(left.map((v) => v * v))) * sd,
      leftover: kept.map((k, i) => ({ row: k.row, value: left[i] * sd })),
    },
  };
}
