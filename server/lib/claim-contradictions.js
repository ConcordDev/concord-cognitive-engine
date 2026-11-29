/**
 * findClaimContradictions — pairs of claims (from different DTUs) where one is the
 * other with its first "not " removed, e.g. "x is not y" / "x is y".
 *
 * Returns the first `limit` pairs in the order the original nested loop found them:
 * pairs (i, j), i < j, by i then j. That loop compared every claim with every other
 * (O(claims²), a string allocation per pair). On a 60k-DTU corpus with no contradictions
 * it never reached its early exit and held the main thread for minutes (measured
 * 2026-11-29: one emergent.repair.agent.tick ran 189,922 ms; a Node inspector pause during
 * an idle-server freeze landed on it every time). A text index makes it O(claims).
 *
 * @param {{ id: string, claim: string }[]} claimMap  lower-cased claims, in corpus order
 * @param {number} [limit]
 * @returns {[number, number][]} index pairs into claimMap
 */
export function findClaimContradictions(claimMap, limit = 5) {
  const byText = new Map();
  claimMap.forEach((c, idx) => { const l = byText.get(c.claim); if (l) l.push(idx); else byText.set(c.claim, [idx]); });
  const pairs = [];
  const seen = new Set();
  claimMap.forEach((c, idx) => {
    if (!c.claim.includes("not ")) return;
    for (const other of byText.get(c.claim.replace("not ", "")) || []) {
      if (claimMap[other].id === c.id) continue;
      const i = Math.min(idx, other), j = Math.max(idx, other), key = `${i}:${j}`;
      if (!seen.has(key)) { seen.add(key); pairs.push([i, j]); }
    }
  });
  pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return pairs.slice(0, limit);
}
