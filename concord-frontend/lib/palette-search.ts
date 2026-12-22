/**
 * Command-palette matching. Lower is better; -1 is no match.
 *
 * Whole words and word starts win. Letters merely appearing in order are the
 * last resort, for typos and abbreviations: matching that way against every
 * description is why "budget" used to list Auction House and not Finance.
 */

/** Scores at or above this are guesses, shown only when nothing really matched. */
export const WEAK_MATCH = 100;

const words = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Real text match: exact/prefix 0, a word start 1, inside a word 3. */
export function textScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  const t = target.toLowerCase();
  if (!q) return 0;
  if (t.startsWith(q)) return 0;
  const at = t.indexOf(q);
  if (at !== -1) {
    // Any occurrence that starts a word counts, not only the first one.
    for (let i = at; i !== -1; i = t.indexOf(q, i + 1)) {
      if (!/[\p{L}\p{N}]/u.test(t[i - 1])) return 1;
    }
    // Short fragments turn up inside unrelated words ("art" in "start").
    if (q.length >= 4) return 3;
  }
  return -1;
}

/**
 * Loose match: every query character appears in order in the target, close
 * together, starting at the beginning of a word. Returns the gap total.
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (q.length < 3) return -1;
  let best = -1;
  for (const word of words(target.toLowerCase())) {
    if (word[0] !== q[0]) continue;
    let qi = 0;
    let last = -1;
    let gaps = 0;
    for (let i = 0; i < word.length && qi < q.length; i++) {
      if (word[i] !== q[qi]) continue;
      gaps += i - last - 1;
      last = i;
      qi++;
    }
    if (qi === q.length && gaps <= q.length && (best === -1 || gaps < best)) best = gaps;
  }
  return best;
}

export interface SearchableEntry {
  name: string;
  description: string;
  keywords?: string[];
}

export function scoreEntry(entry: SearchableEntry, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const keywords = entry.keywords ?? [];
  const scores: number[] = [];
  const add = (s: number, penalty: number) => { if (s !== -1) scores.push(s + penalty); };

  // "recipes" should find the keyword "recipe".
  const forms = q.length > 3 && q.endsWith('s') ? [q, q.slice(0, -1)] : [q];
  forms.forEach((form, i) => {
    add(textScore(form, entry.name), i);
    for (const kw of keywords) add(textScore(form, kw), 5 + i);
    add(textScore(form, entry.description), 10 + i);
  });

  // Several words may be spread over the name, keywords and description.
  const terms = words(q);
  if (terms.length > 1) {
    const all = words([entry.name, ...keywords, entry.description].join(' ').toLowerCase());
    if (terms.every((term) => all.some((w) => w.startsWith(term)))) scores.push(15);
  }

  if (scores.length === 0) {
    add(fuzzyScore(q, entry.name), WEAK_MATCH);
    for (const kw of keywords) add(fuzzyScore(q, kw), WEAK_MATCH + 5);
  }
  return scores.length ? Math.min(...scores) : -1;
}
