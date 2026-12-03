// Five-gap item, gap 2: solver outputs carried no textbook citation — the
// beam, chemistry and pressure-vessel flows never called the OpenStax
// connector. openstaxValueEvidence attaches evidence ONLY where a passage
// literally states the number (the RS-08 refind over the RS-05 connector):
// a passage about the topic that prints a different value earns nothing.
// The demo routes wire it for the beam (material modulus) and chem (flame
// temperature); the vessel's requirement already carries its regulation
// citation, and its computed pressures have no textbook constant to cite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openstaxValueEvidence } from "../lib/conkay/knowledge/connectors/openstax.js";

const lookupWith = (passage) => async () => ({
  ok: true,
  results: [{ book: "University Physics Volume 1", section: "12.3 Stress, Strain, and Elastic Moduli", url: "https://openstax.org/x", passage }],
});

test("a passage that states the value supports it: evidence returned whole", async () => {
  const ev = await openstaxValueEvidence("Young's modulus Aluminum", { value: 69, unit: "GPa" },
    { lookup: lookupWith("The Young's modulus of aluminium is 69 GPa for common alloys.") });
  assert.ok(Array.isArray(ev) && ev.length === 1);
  assert.equal(ev[0].sourceId, "openstax");
  assert.match(ev[0].locator, /University Physics Volume 1/);
  assert.match(ev[0].license, /CC BY 4\.0/);
  assert.ok(ev[0].sha256.length === 64);
});

test("a passage that prints a different value earns no citation", async () => {
  const ev = await openstaxValueEvidence("Young's modulus Aluminum", { value: 69, unit: "GPa" },
    { lookup: lookupWith("The Young's modulus of aluminium is about 70 GPa.") });
  assert.equal(ev, null);
});

test("the right number with the wrong unit earns no citation", async () => {
  const ev = await openstaxValueEvidence("Young's modulus Aluminum", { value: 69, unit: "GPa" },
    { lookup: lookupWith("The stress reached 69 MPa in the test.") });
  assert.equal(ev, null);
});

test("a failed lookup and an empty lookup both return null, never an error", async () => {
  assert.equal(await openstaxValueEvidence("x", { value: 1, unit: "K" }, { lookup: async () => ({ ok: false, error: "off" }) }), null);
  assert.equal(await openstaxValueEvidence("x", { value: 1, unit: "K" }, { lookup: async () => ({ ok: true, results: [] }) }), null);
});

test("only the supporting documents are kept when several passages return", async () => {
  const lookup = async () => ({
    ok: true,
    results: [
      { book: "University Physics Volume 1", section: "1.1 Units", url: "https://openstax.org/a", passage: "The SI unit of pressure is the pascal." },
      { book: "University Physics Volume 1", section: "12.3 Stress, Strain, and Elastic Moduli", url: "https://openstax.org/b", passage: "Steel has a Young's modulus of 200 GPa, much larger than rubber." },
    ],
  });
  const ev = await openstaxValueEvidence("Young's modulus steel", { value: 200, unit: "GPa" }, { lookup });
  assert.equal(ev.length, 1);
  assert.match(ev[0].locator, /12\.3/);
});
