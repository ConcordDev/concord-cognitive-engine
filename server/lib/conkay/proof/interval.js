// server/lib/conkay/proof/interval.js
//
// Interval arithmetic (CK-SR-02) -- the arithmetic the proof
// verifier (verify.js) re-evaluates bounds with. The plan notes no
// interval arithmetic existed in ConKay; this is it. An interval is
// { lo, hi } with lo <= hi, both finite. Plain numbers duck-type as
// point intervals everywhere, so a law evaluator written against
// these helpers works unchanged for a point assignment (the
// monotone corner) and for a whole box (the interval argument).
//
// Every operation returns the tightest interval containing all
// point results -- the verifier's optimism is therefore honest:
// the optimistic end of a bound computed this way is genuinely the
// best any point in the box can do (up to the expression's own
// monotonicity, which interval arithmetic handles conservatively:
// the result may be wider than the true range, never narrower in a
// way that invents feasibility -- a wider result only ever makes
// the optimistic end MORE optimistic, so an infeasibility verdict
// from it is sound).

export const isInterval = (x) => x != null && typeof x === "object" && Number.isFinite(x.lo) && Number.isFinite(x.hi);
export const iv = (lo, hi) => {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) throw new Error(`invalid interval [${lo}, ${hi}]`);
  return { lo, hi };
};
export const point = (v) => iv(v, v);
const asIv = (x) => (isInterval(x) ? x : point(Number(x)));

export const add = (a, b) => { const x = asIv(a), y = asIv(b); return iv(x.lo + y.lo, x.hi + y.hi); };
export const sub = (a, b) => { const x = asIv(a), y = asIv(b); return iv(x.lo - y.hi, x.hi - y.lo); };
export const neg = (a) => { const x = asIv(a); return iv(-x.hi, -x.lo); };
export const mul = (a, b) => {
  const x = asIv(a), y = asIv(b);
  const ps = [x.lo * y.lo, x.lo * y.hi, x.hi * y.lo, x.hi * y.hi];
  return iv(Math.min(...ps), Math.max(...ps));
};
export const div = (a, b) => {
  const x = asIv(a), y = asIv(b);
  if (y.lo <= 0 && y.hi >= 0) throw new Error("interval division by an interval spanning zero");
  const qs = [x.lo / y.lo, x.lo / y.hi, x.hi / y.lo, x.hi / y.hi];
  return iv(Math.min(...qs), Math.max(...qs));
};
/** Integer powers (n >= 0) and the reciprocal power -1 via div. */
export const pow = (a, n) => {
  const x = asIv(a);
  if (n === 0) return point(1);
  if (n === -1) return div(point(1), x);
  if (!Number.isInteger(n) || n < 0) throw new Error(`interval pow supports integer exponents >= -1, got ${n}`);
  if (n % 2 === 1 || x.lo >= 0) return iv(Math.pow(x.lo, n), Math.pow(x.hi, n));
  if (x.hi <= 0) return iv(Math.pow(x.hi, n), Math.pow(x.lo, n));
  return iv(0, Math.pow(Math.max(-x.lo, x.hi), n)); // even power spanning zero
};
export const sqrt = (a) => {
  const x = asIv(a);
  if (x.lo < 0) throw new Error("interval sqrt of an interval reaching below zero");
  return iv(Math.sqrt(x.lo), Math.sqrt(x.hi));
};
export const cbrt = (a) => { const x = asIv(a); return iv(Math.cbrt(x.lo), Math.cbrt(x.hi)); };

export const lo = (x) => asIv(x).lo;
export const hi = (x) => asIv(x).hi;
export const width = (x) => { const v = asIv(x); return v.hi - v.lo; };
