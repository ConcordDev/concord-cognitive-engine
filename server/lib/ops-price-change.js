// Finds a price inside the facts an agent was taught, and works out the sentence it would
// become. Nothing is changed here; the owner sees the old and new price and says yes first.

const AMOUNT = "(?:\\$\\s?\\d{1,3}(?:,\\d{3})+(?:\\.\\d{2})?|\\$\\s?\\d{1,7}(?:\\.\\d{2})?|\\d{1,7}(?:\\.\\d{2})?\\s?(?:dollars|bucks|usd)\\b)";
const MONEY = new RegExp(`${AMOUNT}(?:\\s?(?:-|–|—|to)\\s?\\$?\\d[\\d,]*(?:\\.\\d{2})?(?!\\d|\\s?%))?`, "gi");
const LOOSE = `(?:${AMOUNT}|\\d{1,7}(?:\\.\\d{2})?)`;

const cents = (raw) => Math.round(Number(String(raw).replace(/[^\d.]/g, "")) * 100);
export const sayMoney = (c) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

// ── What the owner asked for ────────────────────────────────────────────────

const NOW = "(?:\\s+(?:now|from now on|today|these days|starting (?:now|today)|going forward))?";
const SAID = [
  // "change the SUV price to $210", "raise ceramic from $900 to $950"
  [new RegExp(`^(?:change|set|update|make|raise|lower|bump|drop|increase|decrease|move|put|cut|reduce)\\s+(?:up |down )?(.+?)\\s+(?:up |down )?(?:from\\s+${LOOSE}\\s+)?(?:to|at|=|be)\\s+(${LOOSE})${NOW}$`, "i"), true],
  [new RegExp(`^(?:change|set|update|make|charge)\\s+(.+?)\\s+(${AMOUNT})${NOW}$`, "i"), true],
  [new RegExp(`^(?:the |a )?new price (?:for|on|of)\\s+(.+?)(?:\\s*[:=-]|\\s+is|\\s+will be)?\\s+(${LOOSE})${NOW}$`, "i"), true],
  [new RegExp(`^(?:charge|it['’]?s|we charge)\\s+(${AMOUNT})\\s+for\\s+(.+?)${NOW}$`, "i"), true, true],
  // "SUV is $210 now", "SUVs are now $210", "SUV went up to $210", "the price of an SUV is $210"
  [new RegExp(`^(.+?)\\s+(?:is|are|costs?|goes|go|went|going|will be|should be)\\s+(?:(?:now|up|down|going|to|be|costs?)\\s+)*(${AMOUNT})${NOW}$`, "i"), false],
  [new RegExp(`^(.+?)\\s+now\\s+(?:costs?\\s+)?(${AMOUNT})$`, "i"), true],
];

const STOP = new Set(["the", "our", "my", "a", "an", "for", "of", "on", "price", "prices", "pricing", "cost", "costs", "rate", "is", "are", "at", "to", "it", "and", "with", "we", "in", "from", "starts", "start", "starting", "per", "each", "only", "just", "now", "charge", "you", "your", "question", "answer", "s"]);
const stem = (w) => (w.length > 3 ? w.replace(/(?<=[^s])s$/, "").replace(/(?:ing|ed)$/, "") : w);
const words = (text) => [...new Set(String(text).toLowerCase().replace(/['’]s\b/g, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w && !STOP.has(w)).map(stem))];

/**
 * A message that sets one price.
 * @returns {{ item: string, cents: number, sure: boolean, money: boolean, later: boolean } | null}
 *   `sure`: the wording can only mean a change. `money`: they wrote a dollar sign or said "price".
 *   `later`: they want it to start another day.
 */
export function readPriceChange(text) {
  const said = String(text).trim().replace(/^(?:(?:ok|okay|hey|hi|please|actually|btw|also|from now on|can you|could you|i want to|i need to|we need to|let['’]?s)[,\s]+)+/i, "").replace(/(?:[\s,.!]+(?:please|thanks|thank you))*[\s.!]+$|[\s,]+(?:please|thanks|thank you)$/i, "");
  const s = said.replace(/,?\s+(?:starting|beginning|effective|as of|from)\s+(?!now\b|today\b|\$)[^$]*$/i, "");
  if (!s || s.length > 200 || /\?\s*$/.test(String(text).trim())) return null;
  for (const [re, sure, flipped] of SAID) {
    const m = re.exec(s);
    if (!m) continue;
    const [rawItem, amount] = flipped ? [m[2], m[1]] : [m[1], m[2]];
    const item = rawItem.replace(/^(?:the\s+|our\s+|my\s+|an?\s+)*(?:price\s+(?:of|for|on)\s+)?(?:the\s+|our\s+|my\s+|an?\s+)*/i, "").replace(/['’]s$/, "").replace(/\s+(?:prices?|cost|rate)$/i, "").trim();
    const value = cents(amount);
    if (!words(item).length || item.length > 80 || !Number.isSafeInteger(value) || value <= 0) return null;
    return {
      item, cents: value, later: s !== said,
      sure: sure || /\bnow\b|\bprices?\b|\bfrom now on\b|\bstarting today\b|\b(?:went|going) (?:up|down)\b/i.test(s),
      money: /\$|\bdollars\b|\bbucks\b|\busd\b|\bprices?\b/i.test(s),
    };
  }
  return null;
}

// ── Where that price is written ─────────────────────────────────────────────

/** Sentences and lines, with where each begins. */
function* sentences(content) {
  const re = /[^\n]+/g;
  for (let line; (line = re.exec(content));) {
    let from = 0;
    const ends = /[.!?;•|](?=\s|$)/g;
    for (let m; (m = ends.exec(line[0]));) {
      yield [line.index + from, line[0].slice(from, m.index + 1)];
      from = m.index + 1;
    }
    if (from < line[0].length) yield [line.index + from, line[0].slice(from)];
  }
}

/** Every price in a fact, with the words that say what it is for. */
export function pricesIn(content) {
  const out = [];
  let heading = "";
  const asked = /^Question:([^\n]*)/.exec(content)?.[1] || "";
  for (const [at, sentence] of sentences(content)) {
    const found = [...sentence.matchAll(MONEY)];
    if (!found.length) {
      if (/^\s*Question:/.test(sentence)) heading = ""; else if (sentence.trim().length <= 60) heading = sentence; else if (sentence.trim()) heading = "";
      continue;
    }
    const gap = (i) => sentence.slice(i ? found[i - 1].index + found[i - 1][0].length : 0, found[i]?.index ?? sentence.length);
    // "$150 for sedans and $180 for SUVs" names each one after its price; most lists name it before.
    const after = found.length > 1 && found.every((m) => /^\s*(?:for|per|on|a|an)\b/i.test(sentence.slice(m.index + m[0].length)));
    found.forEach((m, i) => {
      const end = m.index + m[0].length;
      const tail = (sentence.slice(end, found[i + 1]?.index ?? sentence.length).split(/,|;|\band\b|\bor\b|\//i)[0]);
      const label = found.length === 1 ? sentence.replace(m[0], " ") : after ? gap(i + 1) : `${gap(i)} ${tail}`;
      out.push({
        start: at + m.index, old: m[0], sentence: sentence.trim(), offset: m.index - (sentence.length - sentence.trimStart().length),
        label: words(label), under: heading.trim().replace(/:$/, ""), around: words(`${heading} ${asked} ${after ? gap(0) : found.length > 1 ? gap(0) : ""}`),
      });
    });
  }
  return out;
}

/**
 * Places in the facts where this item has a price. Copies of one price in several facts come
 * back together, so all of them change at once.
 * @param {Array<{ id: string, content: string }>} facts
 * @returns {Array<Array<{ id: string, start: number, old: string, sentence: string, next: string, under: string }>>} one group per different price
 */
export function findPrice(facts, { item, cents: value }) {
  const want = words(item);
  const hits = [];
  for (const { id, content } of facts) {
    for (const p of pricesIn(content)) {
      const mine = want.filter((w) => p.label.includes(w));
      if (!mine.length && !(p.label.length === 0 && want.every((w) => p.around.includes(w)))) continue;
      if (!want.every((w) => p.label.includes(w) || p.around.includes(w))) continue;
      const exact = p.label.every((w) => want.includes(w));
      hits.push({ id, start: p.start, old: p.old, sentence: p.sentence, next: p.sentence.slice(0, p.offset) + sayMoney(value) + p.sentence.slice(p.offset + p.old.length), exact, under: p.under, key: [exact ? "" : [...p.label].sort().join(" "), centsOf(p.old), words(p.under).join(" ")].join("|") });
    }
  }
  const best = hits.some((h) => h.exact) ? hits.filter((h) => h.exact) : hits;
  const groups = new Map();
  for (const h of best) groups.set(h.key, [...(groups.get(h.key) || []), h]);
  return [...groups.values()].map((g) => g.map(({ id, start, old, sentence, next, under }) => ({ id, start, old, sentence, next, under })));
}

/** The highest amount in an old price, to spot a slip such as $2100 for $210. */
export const centsOf = (old) => Math.max(...String(old).split(/-|–|—|to/i).map(cents).filter(Number.isFinite));

/**
 * The sentences that say something, for taking them back out. The rest of a fact stays: an address
 * must not go because the parking next to it did.
 * @returns {Array<{ id: string, before: string, after: string | null, said: string }>} `after` is null when nothing would be left
 */
export function factsAbout(facts, text) {
  const want = words(text).filter((w) => !/^(?:theres?|that|thi?s?|ha(?:ve|s)?|be|do(?:es?)?|about|any)$/.test(w));
  const has = (s) => { const w = words(s); return want.every((x) => w.includes(x)); };
  const out = [];
  if (!want.length) return out;
  for (const { id, content } of facts) {
    if (!has(content)) continue;
    // A question and its answer belong together.
    const parts = /^Question:/.test(content) ? [] : [...sentences(content)].filter(([, s]) => has(s));
    let after = content;
    for (const [start, s] of [...parts].reverse()) after = after.slice(0, start) + after.slice(start + s.length);
    after = after.replace(/[ \t]{2,}/g, " ").replace(/ *\n\s*/g, "\n").trim();
    const partly = parts.length > 0 && /[\p{L}\d]/u.test(after);
    out.push({ id, before: content, after: partly ? after : null, said: partly ? parts.map(([, s]) => s.trim()).join(" ") : content });
  }
  return out;
}
