// server/lib/conkay/optimize/pareto.js
//
// Pareto dominance over objective vectors. Pure functions, no chain
// knowledge: a candidate is { id?, objectives: { <name>: finite number } }
// and objectives are [{ name, sense: "min" | "max" }].
//
// a dominates b when a is no worse than b on every objective and strictly
// better on at least one. Equal vectors dominate neither way — both stay
// on the front (they are different designs that happen to tie; dropping
// one silently would hide a real alternative). Candidates with a missing
// or non-finite objective value never enter the front and never dominate:
// an absent number is not a zero.

const value = (c, name) => {
  const v = c?.objectives?.[name];
  return Number.isFinite(v) ? v : null;
};

/** True when candidate a Pareto-dominates candidate b. */
export function dominates(a, b, objectives) {
  let strictlyBetter = false;
  for (const o of objectives) {
    const av = value(a, o.name), bv = value(b, o.name);
    if (av == null || bv == null) return false;
    if (o.sense === "max") {
      if (av < bv) return false;
      if (av > bv) strictlyBetter = true;
    } else {
      if (av > bv) return false;
      if (av < bv) strictlyBetter = true;
    }
  }
  return strictlyBetter;
}

const complete = (c, objectives) => objectives.every((o) => value(c, o.name) != null);

/**
 * The non-dominated subset of `candidates`, in input order.
 * O(n²) pairwise — candidate caps upstream keep n small (≤1000).
 */
export function paretoFront(candidates, objectives) {
  if (!objectives?.length) return []; // no objectives: no front, not "everything wins"
  const pool = (candidates || []).filter((c) => complete(c, objectives));
  return pool.filter((c) => !pool.some((other) => other !== c && dominates(other, c, objectives)));
}

/**
 * Non-dominated sorting: peel successive fronts. Returns an array of
 * fronts (each in input order); front 0 is the Pareto front. Candidates
 * with incomplete objectives are excluded from every front.
 */
export function nonDominatedSort(candidates, objectives) {
  if (!objectives?.length) return [];
  let pool = (candidates || []).filter((c) => complete(c, objectives));
  const fronts = [];
  while (pool.length) {
    const front = paretoFront(pool, objectives);
    fronts.push(front);
    const inFront = new Set(front);
    pool = pool.filter((c) => !inFront.has(c));
  }
  return fronts;
}
