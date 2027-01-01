// server/lib/conkay/sculpt/look.js
//
// What a finished shape looks like, in words and letters, so the model that
// designed it can see what it really made: the sizes, the weight, and two cuts
// through the middle. A mug drawn solid shows up at a glance.

const WIDE = 44, LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** One cut through the middle, as rows from the top down: a letter for each piece, a dot for air. */
function cut(pieces, lo, hi, across, name) {
  const other = across === 0 ? 1 : 0, mid = (lo[other] + hi[other]) / 2, span = Math.max(hi[across] - lo[across], (hi[2] - lo[2]) / 1.1), dx = span / WIDE, dz = dx * 2, rows = [];
  for (let z = hi[2] - dz / 2; z > lo[2] - dz / 2 && rows.length < 40; z -= dz) {
    let row = "";
    for (let x = lo[across] + dx / 2; x < hi[across]; x += dx) { const p = [0, 0, z]; p[across] = x; p[other] = mid; const i = pieces.findIndex((q) => q.solid.f(...p) < 0); row += i < 0 ? "." : LETTERS[i % LETTERS.length]; }
    rows.push(row);
  }
  return `${name}, one letter is ${dx.toFixed(1)} mm wide and ${dz.toFixed(1)} mm tall:\n${rows.join("\n")}`;
}

/** @param {Array<{ name: string, solid: object }>} pieces @param {object} facts from checkAll */
export function describe(pieces, facts) {
  const lo = [0, 1, 2].map((a) => Math.min(...pieces.map((p) => p.solid.lo[a]))), hi = [0, 1, 2].map((a) => Math.max(...pieces.map((p) => p.solid.hi[a])));
  return [`Overall ${facts.size.join(" × ")} mm, ${facts.grams} g.`, ...facts.pieces.map((p, i) => `${LETTERS[i % LETTERS.length]} is ${p.name}: ${p.size.join(" × ")} mm, ${p.grams} g`),
    cut(pieces, lo, hi, 0, "Cut through the middle, seen from the front (left is -x)"), cut(pieces, lo, hi, 1, "Cut through the middle, seen from the side (left is the front, -y)")].join("\n");
}
