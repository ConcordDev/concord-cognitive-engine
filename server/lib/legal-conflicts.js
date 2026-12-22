/**
 * Conflict-check name matching that catches near misses and says why a name hit.
 * Harbor / Harbour, Inc / LLC, initials ("J. Smith" / "John Smith"), word order.
 */
const SUFFIXES = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company", "lp", "llp", "pllc", "pc", "plc", "gmbh", "sa"]);

const clean = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9\s]/g, " ");

export function tokens(name) {
  return clean(name).split(/\s+/).filter(Boolean);
}
const core = (toks) => toks.filter((t) => !SUFFIXES.has(t) && t !== "the");

export function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/**
 * Compare a searched name to a stored one.
 * @returns {{score:number, reason:string}|null}  higher score = stronger hit
 */
export function matchName(query, candidate) {
  const qt = tokens(query), ct = tokens(candidate);
  if (!qt.length || !ct.length) return null;
  const qc = core(qt), cc = core(ct);
  if (!qc.length || !cc.length) return null;
  const qs = qt.join(" "), cs = ct.join(" ");
  if (qs === cs) return { score: 100, reason: "same name" };
  if (qc.join(" ") === cc.join(" ")) return { score: 90, reason: "same name, different company type (Inc, LLC, Corp…)" };
  if ([...qc].sort().join(" ") === [...cc].sort().join(" ")) return { score: 85, reason: "same words in a different order" };

  // Every searched word has a counterpart in the stored name: exact, one letter off, or an initial.
  let worst = 0, off = 0, initial = false;
  const used = new Set();
  for (const q of qc) {
    let best = null;
    for (let i = 0; i < cc.length; i++) {
      if (used.has(i)) continue;
      const c = cc[i];
      let d;
      if (q === c) d = 0;
      else if (q.length === 1 && c.startsWith(q)) d = 0.5; // "J" for "John"
      else if (c.length === 1 && q.startsWith(c)) d = 0.5;
      else {
        const e = editDistance(q, c);
        const allowed = Math.min(q.length, c.length) >= 8 ? 2 : Math.min(q.length, c.length) >= 4 ? 1 : 0;
        d = e <= allowed ? e : null;
      }
      if (d !== null && (best === null || d < best.d)) best = { i, d };
    }
    if (best === null) return substringHit(qs, cs);
    used.add(best.i);
    if (best.d === 0.5) initial = true;
    else off += best.d;
    worst = Math.max(worst, best.d);
  }
  if (off > 0) return { score: 80 - off * 5, reason: `name ${plural(off, "letter")} off` };
  if (initial) return { score: 75, reason: "matches by initial" };
  return { score: 70, reason: "all the searched words appear in this name" };
}

function substringHit(qs, cs) {
  if (qs.length >= 3 && cs.includes(qs)) return { score: 60, reason: "this name contains what you searched" };
  return null;
}
