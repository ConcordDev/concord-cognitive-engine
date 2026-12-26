// Poetry's syllable counter: the walk's haiku line read 8 for 7 because the
// silent e in "blade" was counted. Expected values are the CMU Pronouncing
// Dictionary's first pronunciation for each word.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { countWordSyllables, countLineSyllables } from "../lib/syllables.js";

describe("countWordSyllables", () => {
  const cases = {
    through: 1, board: 1, blade: 1, stone: 1, smile: 1, smiles: 1, makes: 1, leaves: 1,
    walked: 1, loved: 1, breathe: 1, frog: 1, guard: 1,
    table: 2, tables: 2, little: 2, wanted: 2, ended: 2, boxes: 2, pages: 2, places: 2, houses: 2,
    lonely: 2, hopeful: 2, fire: 2, hour: 2, quiet: 2, dual: 2, haiku: 2, ancient: 2, whispered: 2,
    beautiful: 3, remember: 3, another: 3, unbelievable: 5,
  };
  for (const [word, n] of Object.entries(cases)) {
    it(`${word} = ${n}`, () => assert.equal(countWordSyllables(word), n));
  }
  it("ignores punctuation and case, and an empty word is 0", () => {
    assert.equal(countWordSyllables("Splash!"), 1);
    assert.equal(countWordSyllables("—"), 0);
  });
});

describe("countLineSyllables", () => {
  it("counts the walk's line as 7", () => {
    assert.equal(countLineSyllables("the blade sings through the oak board"), 7);
  });
  it("counts Bashō's frog haiku (Hass translation) as 5-7-5", () => {
    assert.deepEqual(["an old silent pond", "a frog jumps into the pond", "splash! silence again"].map(countLineSyllables), [5, 7, 5]);
  });
});
