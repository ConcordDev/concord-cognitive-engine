// "You're missing something": finds the column left out, says when nothing on
// the table explains what's left, and doesn't cry wolf at noise.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import registerRnd from "../domains/rnd.js";

const macros = new Map();
registerRnd((d, n, fn) => macros.set(`${d}.${n}`, fn));
const check = (input) => macros.get("rnd.missing_cause")({ actor: { userId: "ana" } }, input);

function chance(seed) {
  let s = seed;
  const u = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  return { u, g: () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()) };
}
const table = (n, seed, row) => { const c = chance(seed); return Array.from({ length: n }, (_, i) => row(c, i)); };
const cured = (seed, n = 60) => table(n, seed, ({ u, g }) => { const hours = 4 + u() * 20, humidity = 50 + g() * 10; return { hours, humidity, bench: 1 + Math.floor(u() * 4), strength: 2 * hours - 0.6 * humidity + g() * 1.2 + 60 }; });

describe("what's missing from a table", () => {
  it("names the column that was left out, and what is left once it's in", async () => {
    const { ok, result: r } = await check({ rows: cured(3), result: "strength", causes: ["hours"], ordered: true });
    assert.equal(ok, true);
    assert.equal(r.verdict, "found");
    assert.deepEqual(r.candidates.map((c) => c.column), ["humidity"]);
    assert.ok(r.explained < 0.9 && r.candidates[0].withIt > 0.97, JSON.stringify([r.explained, r.candidates[0].withIt]));
    const size = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
    assert.ok(size(r.candidates[0].leftover) < size(r.leftover.map((l) => l.value)) / 3);
    assert.ok(Math.abs(size(r.leftover.map((l) => l.value)) - r.typicalMiss) < 1e-9);
  });

  it("says something is missing when no column on the table is it, only if the rows are in order", async () => {
    const rows = table(80, 5, ({ u, g }, i) => { const load = u() * 10; return { load, noise: u(), wear: 3 * load + 5 * Math.sin(i / 9) + g() }; });
    const inOrder = await check({ rows, result: "wear", causes: ["load"], ordered: true });
    assert.deepEqual([inOrder.result.verdict, inOrder.result.candidates], ["missing", []]);
    assert.equal((await check({ rows, result: "wear", causes: ["load"] })).result.verdict, "scatter");
  });

  it("says when what was picked is enough", async () => {
    const rows = table(60, 9, ({ u, g }) => { const a = u() * 10, b = u() * 5; return { a, b, c: u(), y: a * a + 4 * b + g() * 0.5 }; });
    const { result: r } = await check({ rows, result: "y", causes: ["a", "b"], ordered: true });
    assert.deepEqual([r.verdict, r.candidates], ["explained", []]);
  });

  it("doesn't call a curve it can't fit something missing", async () => {
    const rows = table(30, 2, ({ u, g }, i) => { const x = (i / 30) * 5; return { x, other: u(), y: Math.exp(x) + g() * 2 }; });
    const { result: r } = await check({ rows, result: "y", causes: ["x"], ordered: true });
    assert.deepEqual([r.verdict, r.bent], ["shape", "x"]);
  });

  it("is rarely fooled by luck", async () => {
    let fooled = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const rows = table(50, seed * 7919, ({ u, g }) => { const x = u() * 10; return { x, a: u(), b: g(), c: u(), y: 3 * x + 3 * g() }; });
      if (["found", "missing"].includes((await check({ rows, result: "y", causes: ["x"], ordered: true })).result.verdict)) fooled++;
    }
    assert.ok(fooled <= 5, `${fooled} of 60 tables of pure chance were called missing something`);
  });

  it("skips rows with blanks and says how many, never reading one as zero", async () => {
    const rows = [...cured(3), { hours: "", humidity: 50, strength: 40 }, { hours: 5, humidity: 50, strength: "n/a" }];
    const { result: r } = await check({ rows, result: "strength", causes: ["hours"] });
    assert.deepEqual([r.rows, r.skipped], [60, 2]);
    const text = rows.map((r2) => ({ ...r2, strength: String(r2.strength) }));
    assert.equal((await check({ rows: text, result: "strength", causes: ["hours"] })).result.verdict, "found");
  });

  it("refuses in plain words what it can't answer", async () => {
    const rows = cured(3);
    for (const [input, error] of [
      [{}, "no_table"], [{ rows }, "no_result"], [{ rows, result: "strength", causes: ["strength"] }, "no_causes"], [{ rows, result: "strength", causes: ["mood"] }, "no_such_column"],
      [{ rows: rows.slice(0, 10), result: "strength", causes: ["hours"] }, "too_few_rows"], [{ rows: rows.map((r) => ({ ...r, strength: 4 })), result: "strength", causes: ["hours"] }, "no_change"],
      [{ rows: rows.map((r) => ({ ...r, hours: 4 })), result: "strength", causes: ["hours"] }, "flat_cause"], [{ rows: Array(1001).fill(rows[0]), result: "strength", causes: ["hours"] }, "too_many_rows"],
      [{ rows: [null, 4], result: "a", causes: ["b"] }, "no_such_column"],
    ]) {
      const r = await check(input);
      assert.deepEqual([r.ok, r.error], [false, error]);
      assert.match(r.message, /[.]$/);
    }
  });
});
