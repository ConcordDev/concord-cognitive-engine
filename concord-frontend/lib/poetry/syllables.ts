// Syllables in an English word, by spelling rules. Kept identical to
// server/lib/syllables.js so the editor's per-line count and the server's
// craft check agree (pinned by tests/poetry-syllables.test.ts). Used by Poetry's
// craft checks, where an off-by-one flags a correct haiku as wrong.
//
// Counting raw vowel groups (the old rule) reads the silent e in "blade",
// "stone" or "make" as a syllable, so "the blade sings through the oak
// board" came out 8 instead of 7. These rules drop a silent final e, a
// silent "-ed"/"-es", and a silent e before -ly/-ful/-ment/-ness/-less,
// and keep the ones that are said ("table", "wanted", "boxes"). A short
// list covers common words the rules can't get. The values follow the
// CMU Pronouncing Dictionary's first pronunciation. A dictionary lookup
// before these rules is still the better answer.

const EXCEPTIONS = new Map(Object.entries({
  every: 2, everything: 3, everyone: 3, business: 2, evening: 2, family: 3,
  fire: 2, hire: 2, tire: 2, wire: 2, desire: 3, hour: 2, our: 1, flour: 2,
  people: 2, poem: 2, poet: 2, poems: 2, poets: 2, quiet: 2, science: 2, idea: 3,
  area: 3, create: 2, created: 3, being: 2, seeing: 2, going: 2, doing: 2,
  lion: 2, violet: 3, piano: 3, video: 3, radio: 3, rhythm: 2, prism: 2,
  something: 2, sometimes: 2, somewhere: 2, someone: 2, are: 1, were: 1, there: 1, where: 1, here: 1,
  once: 1, one: 1, gone: 1, done: 1, come: 1, some: 1, give: 1, live: 1, love: 1, move: 1,
  whose: 1, lose: 1, whole: 1, rose: 1, the: 1, maybe: 2, recipe: 3, simile: 3, apostrophe: 4,
}));

const SYLLABIC_ES = /(?:s|x|z|ch|sh|c|g)es$/; // boxes, wishes, pages, places

export function countWordSyllables(input: unknown): number {
  let w = String(input || "").toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (EXCEPTIONS.has(w)) return EXCEPTIONS.get(w)!;
  if (w.length <= 3) return 1;
  if (/[^aeiouytd]ed$/.test(w)) w = w.slice(0, -2);         // walked, played: silent -ed
  else if (/[^aeiouy]es$/.test(w) && !SYLLABIC_ES.test(w) && !/[^aeiouy]les$/.test(w)) w = w.slice(0, -2); // makes, smiles; keeps "tables"
  else if (/[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w)) w = w.slice(0, -1); // blade, smile; keeps "table"
  w = w.replace(/([^aeiouy])e(ly|ful|ment|ness|less)$/, "$1$2"); // lonely, hopeful
  w = w.replace(/^y/, "");
  let n = (w.match(/[aeiouy]+/g) || []).length;
  // Two vowels said apart: piano-like "ia", "iu", "ua" (not after q/g), "uo".
  n += (w.match(/ia|iu|(?<![qg])ua|uo/g) || []).length;
  return Math.max(1, n);
}

export function countLineSyllables(line: unknown): number {
  return String(line || "").trim().split(/\s+/).filter(Boolean)
    .reduce((s: number, word: string) => s + countWordSyllables(word), 0);
}
