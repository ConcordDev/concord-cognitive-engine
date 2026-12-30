// server/domains/linguistics.js
//
// Pure-compute text-analysis helpers (readability, morphology,
// frequency) plus real Free Dictionary API + Datamuse word
// associations (both free, no API key).

const FREE_DICTIONARY = "https://api.dictionaryapi.dev/api/v2/entries";
const DATAMUSE = "https://api.datamuse.com/words";

import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

// Syllable estimate: count VOWEL GROUPS (consecutive vowels form one
// syllable nucleus), minimum 1 — the same heuristic server/domains/
// poetry.js uses. The previous counter counted vowel LETTERS, so
// "unbelievable" scored 6 syllables against 5 true and the probe
// sentence "Unhappiness is unbelievable." totalled 11 against 10
// hand-counted (Product Review 2, F7a).
function countSyllables(word) {
  const w = String(word || "").toLowerCase();
  const groups = (w.match(/[aeiouy]+/g) || []).length;
  return Math.max(1, groups);
}

export default function registerLinguisticsActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("linguistics", "textAnalysis", (ctx, artifact, _params) => {
    // Coerce to String so a poisoned non-string input (number/object) degrades
    // gracefully instead of throwing `text.split is not a function` (fail-closed).
    const text = String(artifact.data?.text ?? artifact.data?.content ?? "");
    if (!text) return { ok: true, result: { message: "Provide text to analyze." } };
    const words = text.split(/\s+/).filter(Boolean);
    const sentences = text.split(/[.!?]+/).filter(Boolean);
    const chars = text.replace(/\s/g, "").length;
    const syllableCount = words.reduce((s, w) => s + countSyllables(w), 0);
    const fleschKincaid = 0.39 * (words.length / Math.max(sentences.length, 1)) + 11.8 * (syllableCount / Math.max(words.length, 1)) - 15.59;
    const uniqueWords = new Set(words.map(w => w.toLowerCase().replace(/[^a-z]/g, "")));
    return { ok: true, result: { wordCount: words.length, sentenceCount: sentences.length, charCount: chars, avgWordLength: Math.round(chars / words.length * 10) / 10, avgSentenceLength: Math.round(words.length / sentences.length * 10) / 10, vocabularySize: uniqueWords.size, lexicalDiversity: Math.round((uniqueWords.size / words.length) * 100), readabilityGrade: Math.round(Math.max(0, fleschKincaid) * 10) / 10, readingLevel: fleschKincaid < 6 ? "elementary" : fleschKincaid < 10 ? "middle-school" : fleschKincaid < 14 ? "high-school" : "college" } };
  });
  // Morphosyntactic analysis for the lens "Analyze" surface
  // (app/lenses/linguistics/page.tsx posts {action:'analyze', input:{text, type:'morphosyntactic'}}
  // and renders result.content). Reads text from params OR artifact.data (the
  // /api/lens/run bridge populates both). Was called but never registered — the
  // Analyze button hit the utility-brain catch-all until this landed.
  registerLensAction("linguistics", "analyze", (ctx, artifact, params = {}) => {
    const text = String(params?.text || artifact?.data?.text || artifact?.data?.content || "").trim();
    if (!text) return { ok: false, error: "text required" };
    const words = text.split(/\s+/).filter(Boolean);
    const sentences = text.split(/[.!?]+/).filter(Boolean);
    const chars = text.replace(/\s/g, "").length;
    const syllables = words.reduce((s, w) => s + countSyllables(w), 0);
    const fk = 0.39 * (words.length / Math.max(sentences.length, 1)) + 11.8 * (syllables / Math.max(words.length, 1)) - 15.59;
    const grade = Math.round(Math.max(0, fk) * 10) / 10;
    const level = fk < 6 ? "elementary" : fk < 10 ? "middle-school" : fk < 14 ? "high-school" : "college";
    const unique = new Set(words.map(w => w.toLowerCase().replace(/[^a-z]/g, "")).filter(Boolean));
    const ttr = words.length ? Math.round((unique.size / words.length) * 100) : 0;
    // Morphological sketch: tally inferable word-classes from common suffixes.
    const suffixClass = (w) => /ly$/.test(w) ? "adverb" : /(ness|tion|ment|ity)$/.test(w) ? "noun"
      : /(ful|ous|ive|al|able|ible)$/.test(w) ? "adjective" : /(ing|ed|ise|ize)$/.test(w) ? "verb-form" : null;
    const classes = {};
    // Strip punctuation before suffix classification so "happily." still reads as -ly.
    for (const w of words) { const c = suffixClass(w.toLowerCase().replace(/[^a-z]/g, "")); if (c) classes[c] = (classes[c] || 0) + 1; }
    const morph = Object.entries(classes).sort((a, b) => b[1] - a[1])
      .map(([c, n]) => `${c} ×${n}`).join(", ") || "no strongly-marked affixes detected";
    const content = [
      `Morphosyntactic analysis`,
      ``,
      `Tokens: ${words.length} words · ${sentences.length} sentence(s) · ${chars} non-space chars`,
      `Mean word length: ${Math.round(chars / Math.max(words.length, 1) * 10) / 10} chars · mean sentence length: ${Math.round(words.length / Math.max(sentences.length, 1) * 10) / 10} words`,
      `Lexical diversity (type/token): ${ttr}% · vocabulary: ${unique.size} distinct`,
      `Readability: Flesch-Kincaid grade ${grade} (${level})`,
      `Affix-inferred word classes: ${morph}`,
    ].join("\n");
    return { ok: true, result: { content, wordCount: words.length, sentenceCount: sentences.length, lexicalDiversity: ttr, readabilityGrade: grade, readingLevel: level, wordClasses: classes } };
  });
  registerLensAction("linguistics", "morphologyBreakdown", (ctx, artifact, _params) => {
    const word = String(artifact.data?.word ?? "");
    if (!word) return { ok: true, result: { message: "Provide a word to analyze morphologically." } };
    const prefixes = ["un","re","pre","dis","mis","over","under","out","sub","super","anti","non","inter","trans","multi"];
    const suffixes = ["ing","tion","sion","ment","ness","able","ible","ful","less","ous","ive","al","er","est","ly","ed","es","s"];
    const foundPrefix = prefixes.find(p => word.toLowerCase().startsWith(p));
    const foundSuffix = suffixes.find(s => word.toLowerCase().endsWith(s));
    const root = word.toLowerCase().replace(new RegExp(`^(${foundPrefix || ""})`), "").replace(new RegExp(`(${foundSuffix || ""})$`), "") || word;
    return { ok: true, result: { word, prefix: foundPrefix || "none", root, suffix: foundSuffix || "none", morphemeCount: (foundPrefix ? 1 : 0) + 1 + (foundSuffix ? 1 : 0), wordClass: foundSuffix === "ly" ? "adverb" : foundSuffix === "ness" ? "noun" : foundSuffix === "ful" || foundSuffix === "ous" ? "adjective" : foundSuffix === "ing" || foundSuffix === "ed" ? "verb-form" : "base-form" } };
  });
  registerLensAction("linguistics", "frequencyAnalysis", (ctx, artifact, _params) => {
    const text = String(artifact.data?.text ?? "");
    if (!text) return { ok: true, result: { message: "Provide text for frequency analysis." } };
    const words = text.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).filter(Boolean);
    const freq = {};
    for (const w of words) freq[w] = (freq[w] || 0) + 1;
    const stopWords = new Set(["the","a","an","is","are","was","were","be","been","being","have","has","had","do","does","did","will","would","shall","should","may","might","can","could","and","but","or","nor","for","yet","so","in","on","at","to","of","by","with","from","this","that","it","i","you","he","she","we","they"]);
    const contentWords = Object.entries(freq).filter(([w]) => !stopWords.has(w)).sort((a, b) => b[1] - a[1]);
    return { ok: true, result: { totalWords: words.length, uniqueWords: Object.keys(freq).length, topContentWords: contentWords.slice(0, 15).map(([w, c]) => ({ word: w, count: c, frequency: Math.round((c / words.length) * 10000) / 100 })), hapaxLegomena: Object.values(freq).filter(v => v === 1).length, zipfCompliance: contentWords.length > 0 ? "Approximate Zipf distribution" : "Insufficient data" } };
  });
  registerLensAction("linguistics", "sentimentAnalysis", (ctx, artifact, _params) => {
    const text = String(artifact.data?.text ?? "");
    if (!text) return { ok: true, result: { message: "Provide text for sentiment analysis." } };
    const positive = ["good","great","excellent","amazing","wonderful","love","happy","best","beautiful","perfect","fantastic","brilliant","outstanding","superb","delightful"];
    const negative = ["bad","terrible","awful","horrible","hate","worst","ugly","poor","disappointing","disgusting","dreadful","pathetic","miserable","annoying","boring"];
    const words = text.toLowerCase().split(/\s+/);
    let posCount = 0, negCount = 0;
    for (const w of words) { if (positive.some(p => w.includes(p))) posCount++; if (negative.some(n => w.includes(n))) negCount++; }
    const score = words.length > 0 ? Math.round(((posCount - negCount) / Math.max(posCount + negCount, 1)) * 100) : 0;
    return { ok: true, result: { sentiment: score > 20 ? "positive" : score < -20 ? "negative" : "neutral", score, positiveWords: posCount, negativeWords: negCount, totalWords: words.length, confidence: (posCount + negCount) > 3 ? "high" : (posCount + negCount) > 0 ? "moderate" : "low" } };
  });

  /**
   * dictionary-lookup — Real word definition via Free Dictionary API.
   * Returns definitions, etymology, examples, pronunciations (IPA +
   * audio URLs when available), synonyms/antonyms. Free, no API key.
   * params: { word: string, lang?: ISO-2 (default "en") }
   */
  registerLensAction("linguistics", "dictionary-lookup", async (_ctx, _artifact, params = {}) => {
    const word = String(params.word || "").trim();
    if (!word) return { ok: false, error: "word required" };
    const lang = String(params.lang || "en").toLowerCase();
    try {
      const r = await fetch(`${FREE_DICTIONARY}/${lang}/${encodeURIComponent(word)}`);
      if (r.status === 404) return { ok: false, error: `word not found: ${word}` };
      if (!r.ok) throw new Error(`dictionary ${r.status}`);
      const data = await r.json();
      const entries = (Array.isArray(data) ? data : []).map((entry) => ({
        word: entry.word,
        phonetic: entry.phonetic,
        phonetics: (entry.phonetics || []).map((p) => ({ text: p.text, audio: p.audio })),
        origin: entry.origin,
        meanings: (entry.meanings || []).map((m) => ({
          partOfSpeech: m.partOfSpeech,
          definitions: (m.definitions || []).map((d) => ({
            definition: d.definition,
            example: d.example,
            synonyms: d.synonyms || [],
            antonyms: d.antonyms || [],
          })),
          synonyms: m.synonyms || [],
          antonyms: m.antonyms || [],
        })),
      }));
      return {
        ok: true,
        result: { word, lang, entries, count: entries.length, source: "free-dictionary-api" },
      };
    } catch (e) {
      return { ok: false, error: `dictionary unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * datamuse-words — Word association lookup via Datamuse API.
   * Free, no key. Supports rhymes, synonyms, "means like", "sounds
   * like", "related to topic", and many more constraint queries.
   *
   * params: One or more of:
   *   rel_rhy: "perfectly rhyming with"
   *   rel_nry: "near-rhyming with"
   *   ml: "means like"
   *   sl: "sounds like"
   *   sp: "spelled like" (supports wildcards * and ?)
   *   rel_syn: "synonym of"
   *   rel_ant: "antonym of"
   *   topics: "related to topic"
   *   max?: 1-1000 (default 25)
   */
  registerLensAction("linguistics", "datamuse-words", async (_ctx, _artifact, params = {}) => {
    const allowed = ["rel_rhy", "rel_nry", "ml", "sl", "sp", "rel_syn", "rel_ant", "topics"];
    const supplied = Object.keys(params).filter((k) => allowed.includes(k));
    if (supplied.length === 0) {
      return { ok: false, error: `at least one of: ${allowed.join(", ")} required` };
    }
    const max = Math.max(1, Math.min(1000, Number(params.max) || 25));
    const qs = new URLSearchParams({ max: String(max) });
    for (const k of supplied) {
      qs.set(k, String(params[k]));
    }
    try {
      const r = await fetch(`${DATAMUSE}?${qs.toString()}`);
      if (!r.ok) throw new Error(`datamuse ${r.status}`);
      const data = await r.json();
      const words = (data || []).map((w) => ({
        word: w.word,
        score: w.score,
        numSyllables: w.numSyllables,
        tags: w.tags,
      }));
      return {
        ok: true,
        result: { query: Object.fromEntries(supplied.map((k) => [k, params[k]])), words, count: words.length, source: "datamuse" },
      };
    } catch (e) {
      return { ok: false, error: `datamuse unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Vocabulary builder (per-user word list with spaced review) ──────

  function getLingState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.linguisticsLens) STATE.linguisticsLens = {};
    if (!(STATE.linguisticsLens.words instanceof Map)) STATE.linguisticsLens.words = new Map(); // userId -> Array
    if (!(STATE.linguisticsLens.progress instanceof Map)) STATE.linguisticsLens.progress = new Map(); // userId -> {points, streak, ...}
    if (!(STATE.linguisticsLens.decks instanceof Map)) STATE.linguisticsLens.decks = new Map(); // userId -> Array
    return STATE.linguisticsLens;
  }
  function saveLing() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const lgId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const lgNow = () => new Date().toISOString();
  const lgActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const lgClean = (v, max = 600) => String(v == null ? "" : v).trim().slice(0, max);
  const lgWords = (s, userId) => { if (!s.words.has(userId)) s.words.set(userId, []); return s.words.get(userId); };
  // Leitner-box review intervals (days) by mastery level 0-5.
  const REVIEW_INTERVALS = [0, 1, 3, 7, 16, 45];
  // Assessment integrity (AUDIT-1 P2-1): a word with no recorded
  // meaning is held from every review path, and a card that is not
  // due is not drilled early — in the Phrasebook and legacy alike.
  const lgHasMeaning = (w) => typeof w?.definition === "string" && w.definition.trim().length > 0;
  const lgNotDue = (item) => Boolean(item?.due) && Date.parse(item.due) > Date.now();
  const lgNotDueError = (item) => `Not due yet — next review ${String(item.due).slice(0, 10)}. Cards are not drilled early; come back when this one is due.`;
  const lgHeldError = "Held from review — no meaning recorded yet. Add a meaning in Lexicon first; a card with no answer is never drilled.";

  registerLensAction("linguistics", "vocab-add", async (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const word = lgClean(params.word, 80).toLowerCase();
    if (!word) return { ok: false, error: "word required" };
    const list = lgWords(s, lgActor(ctx));
    if (list.some((w) => w.word === word)) return { ok: false, error: "word already in your vocabulary" };
    const deckIdIn = lgClean(params.deckId, 60) || null;
    if (deckIdIn && !lgDecks(s, lgActor(ctx)).some((d) => d.id === deckIdIn)) {
      return { ok: false, error: "deck not found — word not saved" };
    }

    let definition = lgClean(params.definition, 600);
    let partOfSpeech = lgClean(params.partOfSpeech, 30) || null;
    let example = lgClean(params.example, 400) || null;
    let etymology = null;
    let phonetic = null;
    let audio = null;
    let autoFetched = false;

    // Auto-fetch definition when the caller didn't supply one (opt-out
    // with autoFetch: false). Free Dictionary API — no key.
    if (!definition && params.autoFetch !== false) {
      try {
        const r = await fetch(`${FREE_DICTIONARY}/en/${encodeURIComponent(word)}`);
        if (r.ok) {
          const data = await r.json();
          const entry = Array.isArray(data) ? data[0] : null;
          if (entry) {
            const meaning = (entry.meanings || [])[0];
            const def = meaning ? (meaning.definitions || [])[0] : null;
            if (def) {
              definition = lgClean(def.definition, 600);
              if (!example && def.example) example = lgClean(def.example, 400);
            }
            if (!partOfSpeech && meaning) partOfSpeech = lgClean(meaning.partOfSpeech, 30) || null;
            etymology = lgClean(entry.origin, 400) || null;
            phonetic = lgClean(entry.phonetic, 60) || null;
            const ph = (entry.phonetics || []).find((p) => p.audio);
            if (ph) audio = ph.audio;
            autoFetched = true;
          }
        }
      } catch (_e) { /* graceful — keep empty definition */ }
    }

    const entry = {
      id: lgId("vw"),
      word,
      definition,
      partOfSpeech,
      example,
      etymology,
      phonetic,
      audio,
      tags: Array.isArray(params.tags) ? params.tags.map((t) => lgClean(t, 30).toLowerCase()).filter(Boolean).slice(0, 6) : [],
      deckId: deckIdIn,
      level: 0,
      due: lgNow(),
      reviewCount: 0,
      correctCount: 0,
      addedAt: lgNow(),
    };
    list.push(entry);
    saveLing();
    return { ok: true, result: { word: entry, autoFetched } };
  });

  registerLensAction("linguistics", "vocab-list", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let words = [...lgWords(s, lgActor(ctx))];
    if (params.tag) {
      const t = lgClean(params.tag, 30).toLowerCase();
      words = words.filter((w) => w.tags.includes(t));
    }
    const q = lgClean(params.query, 80).toLowerCase();
    if (q) words = words.filter((w) => w.word.includes(q) || (w.definition || "").toLowerCase().includes(q));
    words.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    return { ok: true, result: { words, count: words.length } };
  });

  registerLensAction("linguistics", "vocab-update", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const w = lgWords(s, lgActor(ctx)).find((x) => x.id === params.id);
    if (!w) return { ok: false, error: "word not found" };
    // Validate everything before mutating anything.
    for (const field of ["definition", "example", "partOfSpeech"]) {
      if (params[field] != null && typeof params[field] !== "string") {
        return { ok: false, error: `${field} must be text — word not changed` };
      }
    }
    const nextDefinition = params.definition != null ? lgClean(params.definition, 600) : w.definition;
    const meaningChanged = nextDefinition !== (w.definition || "");
    if (params.definition != null) w.definition = nextDefinition;
    if (params.example != null) w.example = lgClean(params.example, 400) || null;
    if (params.partOfSpeech != null) w.partOfSpeech = lgClean(params.partOfSpeech, 30) || null;
    if (Array.isArray(params.tags)) w.tags = params.tags.filter((t) => typeof t === "string").map((t) => lgClean(t, 30).toLowerCase()).filter(Boolean).slice(0, 6);
    // A changed meaning is new wording: inherited level/reviews reset.
    if (meaningChanged) { w.level = 0; w.due = lgNow(); w.reviewCount = 0; w.correctCount = 0; }
    saveLing();
    return { ok: true, result: { word: w } };
  });

  registerLensAction("linguistics", "vocab-delete", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = lgWords(s, lgActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "word not found" };
    arr.splice(i, 1);
    saveLing();
    return { ok: true, result: { deleted: params.id } };
  });

  // vocab-review-due — words whose review is due now.
  registerLensAction("linguistics", "vocab-review-due", (ctx, _a, _params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const now = Date.now();
    const due = lgWords(s, lgActor(ctx))
      .filter((w) => lgHasMeaning(w) && new Date(w.due).getTime() <= now)
      .sort((a, b) => a.due.localeCompare(b.due));
    return { ok: true, result: { words: due, count: due.length } };
  });

  // vocab-review — record a review outcome; Leitner-box promote/demote.
  registerLensAction("linguistics", "vocab-review", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const w = lgWords(s, lgActor(ctx)).find((x) => x.id === params.id);
    if (!w) return { ok: false, error: "word not found" };
    if (!lgHasMeaning(w)) return { ok: false, error: lgHeldError };
    if (lgNotDue(w)) return { ok: false, error: lgNotDueError(w) };
    const known = params.known === true;
    w.level = known ? Math.min(5, w.level + 1) : 0;
    w.reviewCount += 1;
    if (typeof w.correctCount !== "number") w.correctCount = 0;
    if (known) w.correctCount += 1;
    w.due = new Date(Date.now() + REVIEW_INTERVALS[w.level] * 86400000).toISOString();
    w.lastReviewedAt = lgNow();
    lgRecordActivity(s, lgActor(ctx), known ? 5 : 1);
    saveLing();
    return { ok: true, result: { id: w.id, level: w.level, nextReviewInDays: REVIEW_INTERVALS[w.level] } };
  });

  registerLensAction("linguistics", "vocab-dashboard", (ctx, _a, _params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const words = lgWords(s, lgActor(ctx));
    const now = Date.now();
    return {
      ok: true,
      result: {
        totalWords: words.length,
        mastered: words.filter((w) => w.level >= 5 && lgHasMeaning(w)).length,
        learning: words.filter((w) => w.level > 0 && w.level < 5).length,
        fresh: words.filter((w) => w.level === 0).length,
        dueNow: words.filter((w) => lgHasMeaning(w) && new Date(w.due).getTime() <= now).length,
      },
    };
  });

  // ─── Progress streaks & gamification ────────────────────────────────

  const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
  // Mastery badges unlocked by accumulated points (real, earned values).
  const BADGE_TIERS = [
    { id: "novice", label: "Novice", points: 50 },
    { id: "apprentice", label: "Apprentice", points: 200 },
    { id: "scholar", label: "Scholar", points: 600 },
    { id: "philologist", label: "Philologist", points: 1500 },
    { id: "polyglot", label: "Polyglot", points: 4000 },
  ];

  function lgProgress(s, userId) {
    if (!s.progress.has(userId)) {
      s.progress.set(userId, {
        points: 0, streak: 0, longestStreak: 0,
        lastActiveDay: null, dailyGoal: 20, todayPoints: 0, todayDay: null,
      });
    }
    return s.progress.get(userId);
  }
  // Record activity: bump points, advance/reset the daily streak.
  function lgRecordActivity(s, userId, points) {
    const p = lgProgress(s, userId);
    const today = dayKey();
    if (p.todayDay !== today) { p.todayDay = today; p.todayPoints = 0; }
    p.points += points;
    p.todayPoints += points;
    if (p.lastActiveDay !== today) {
      const yesterday = dayKey(new Date(Date.now() - 86400000));
      p.streak = p.lastActiveDay === yesterday ? p.streak + 1 : 1;
      p.lastActiveDay = today;
      if (p.streak > p.longestStreak) p.longestStreak = p.streak;
    }
  }

  registerLensAction("linguistics", "progress-stats", (ctx, _a, _params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const p = lgProgress(s, lgActor(ctx));
    const today = dayKey();
    const todayPoints = p.todayDay === today ? p.todayPoints : 0;
    // A streak only counts if active today or yesterday.
    const yesterday = dayKey(new Date(Date.now() - 86400000));
    const streak = (p.lastActiveDay === today || p.lastActiveDay === yesterday) ? p.streak : 0;
    const earned = BADGE_TIERS.filter((b) => p.points >= b.points).map((b) => b.id);
    const next = BADGE_TIERS.find((b) => p.points < b.points) || null;
    return {
      ok: true,
      result: {
        points: p.points,
        streak,
        longestStreak: p.longestStreak,
        dailyGoal: p.dailyGoal,
        todayPoints,
        goalMet: todayPoints >= p.dailyGoal,
        goalProgress: Math.min(100, Math.round((todayPoints / Math.max(p.dailyGoal, 1)) * 100)),
        badges: BADGE_TIERS.map((b) => ({ ...b, earned: earned.includes(b.id) })),
        nextBadge: next ? { id: next.id, label: next.label, pointsNeeded: next.points - p.points } : null,
      },
    };
  });

  registerLensAction("linguistics", "progress-set-goal", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const goal = Math.max(5, Math.min(500, Math.round(Number(params.dailyGoal) || 0)));
    if (!goal) return { ok: false, error: "dailyGoal must be 5-500" };
    const p = lgProgress(s, lgActor(ctx));
    p.dailyGoal = goal;
    saveLing();
    return { ok: true, result: { dailyGoal: goal } };
  });

  // ─── Adaptive quiz engine ───────────────────────────────────────────

  // Build one quiz question for a target word. Multiple-choice draws 3
  // real distractor definitions from the user's own other words; falls
  // back to typing mode when there aren't enough words.
  function buildQuestion(word, pool, mode) {
    if (mode === "typing" || pool.length < 4) {
      return {
        wordId: word.id, mode: "typing", prompt: word.definition || "(no definition)",
        partOfSpeech: word.partOfSpeech, answer: word.word,
      };
    }
    const distractors = pool
      .filter((w) => w.id !== word.id && w.definition)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3)
      .map((w) => w.definition);
    if (distractors.length < 3) {
      return {
        wordId: word.id, mode: "typing", prompt: word.definition || "(no definition)",
        partOfSpeech: word.partOfSpeech, answer: word.word,
      };
    }
    const choices = [...distractors, word.definition].sort(() => Math.random() - 0.5);
    return {
      wordId: word.id, mode: "multiple-choice", prompt: word.word,
      partOfSpeech: word.partOfSpeech, choices, answer: word.definition,
    };
  }

  // quiz-generate — adaptive question set. Weights lower-mastery and
  // due words higher so the quiz targets what the learner is weakest at.
  registerLensAction("linguistics", "quiz-generate", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const all = lgWords(s, lgActor(ctx)).filter((w) => w.definition);
    if (all.length < 1) return { ok: false, error: "add words with definitions to take a quiz" };
    const count = Math.max(1, Math.min(20, Math.round(Number(params.count) || 8)));
    const now = Date.now();
    // Adaptive weight: weaker mastery + overdue = picked more often.
    const weighted = all.map((w) => {
      const masteryWeight = 6 - Math.min(5, w.level);
      const overdue = new Date(w.due).getTime() <= now ? 3 : 1;
      const accuracy = w.reviewCount > 0 ? (w.correctCount || 0) / w.reviewCount : 0.5;
      const accuracyWeight = 1 + (1 - accuracy) * 2;
      return { w, weight: masteryWeight * overdue * accuracyWeight };
    });
    // Weighted shuffle (no duplicates).
    const picked = [];
    const remaining = [...weighted];
    while (picked.length < count && remaining.length) {
      const total = remaining.reduce((a, x) => a + x.weight, 0);
      let r = Math.random() * total;
      let idx = 0;
      for (; idx < remaining.length; idx++) { r -= remaining[idx].weight; if (r <= 0) break; }
      picked.push(remaining.splice(Math.min(idx, remaining.length - 1), 1)[0].w);
    }
    const forceMode = params.mode === "typing" || params.mode === "multiple-choice" ? params.mode : null;
    const questions = picked.map((w) => buildQuestion(w, all, forceMode));
    return { ok: true, result: { questions, count: questions.length, poolSize: all.length } };
  });

  // quiz-grade — grade one answer, advance Leitner level + award points.
  registerLensAction("linguistics", "quiz-grade", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const w = lgWords(s, lgActor(ctx)).find((x) => x.id === params.wordId);
    if (!w) return { ok: false, error: "word not found" };
    const given = lgClean(params.answer, 600).toLowerCase();
    const mode = params.mode === "typing" ? "typing" : "multiple-choice";
    const correct = mode === "typing"
      ? given === w.word.toLowerCase()
      : given === (w.definition || "").toLowerCase();
    w.reviewCount += 1;
    if (typeof w.correctCount !== "number") w.correctCount = 0;
    if (correct) {
      w.correctCount += 1;
      w.level = Math.min(5, w.level + 1);
    } else {
      w.level = 0;
    }
    w.due = new Date(Date.now() + REVIEW_INTERVALS[w.level] * 86400000).toISOString();
    w.lastReviewedAt = lgNow();
    // Typing answers are worth more — harder recall.
    const points = correct ? (mode === "typing" ? 10 : 6) : 1;
    lgRecordActivity(s, lgActor(ctx), points);
    saveLing();
    return {
      ok: true,
      result: { correct, correctAnswer: mode === "typing" ? w.word : w.definition, level: w.level, points },
    };
  });

  // ─── Pronunciation audio + word-in-context + etymology ──────────────

  // pronounce — IPA + audio clip URL for a word (Free Dictionary API).
  registerLensAction("linguistics", "pronounce", async (_ctx, _a, params = {}) => {
    const word = lgClean(params.word, 80).toLowerCase();
    if (!word) return { ok: false, error: "word required" };
    const lang = String(params.lang || "en").toLowerCase();
    try {
      const r = await fetch(`${FREE_DICTIONARY}/${lang}/${encodeURIComponent(word)}`);
      if (r.status === 404) return { ok: false, error: `word not found: ${word}` };
      if (!r.ok) throw new Error(`dictionary ${r.status}`);
      const data = await r.json();
      const entry = Array.isArray(data) ? data[0] : null;
      if (!entry) return { ok: false, error: `no pronunciation for: ${word}` };
      const phonetics = (entry.phonetics || [])
        .map((p) => ({ ipa: p.text || null, audio: p.audio || null }))
        .filter((p) => p.ipa || p.audio);
      const audioClip = phonetics.find((p) => p.audio) || null;
      return {
        ok: true,
        result: {
          word, lang,
          ipa: entry.phonetic || (phonetics.find((p) => p.ipa) || {}).ipa || null,
          audio: audioClip ? audioClip.audio : null,
          phonetics,
          source: "free-dictionary-api",
        },
      };
    } catch (e) {
      return { ok: false, error: `pronunciation unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // word-context — real usage sentences for a word. Pulls definition
  // examples from Free Dictionary; nothing fabricated.
  registerLensAction("linguistics", "word-context", async (_ctx, _a, params = {}) => {
    const word = lgClean(params.word, 80).toLowerCase();
    if (!word) return { ok: false, error: "word required" };
    try {
      const r = await fetch(`${FREE_DICTIONARY}/en/${encodeURIComponent(word)}`);
      if (r.status === 404) return { ok: false, error: `word not found: ${word}` };
      if (!r.ok) throw new Error(`dictionary ${r.status}`);
      const data = await r.json();
      const examples = [];
      for (const entry of (Array.isArray(data) ? data : [])) {
        for (const m of (entry.meanings || [])) {
          for (const d of (m.definitions || [])) {
            if (d.example) examples.push({ sentence: d.example, partOfSpeech: m.partOfSpeech, sense: d.definition });
          }
        }
      }
      return { ok: true, result: { word, examples, count: examples.length, source: "free-dictionary-api" } };
    } catch (e) {
      return { ok: false, error: `context unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // etymology — word-history view. Free Dictionary "origin" field where
  // present; falls back gracefully when the entry has no etymology.
  registerLensAction("linguistics", "etymology", async (_ctx, _a, params = {}) => {
    const word = lgClean(params.word, 80).toLowerCase();
    if (!word) return { ok: false, error: "word required" };
    try {
      const r = await fetch(`${FREE_DICTIONARY}/en/${encodeURIComponent(word)}`);
      if (r.status === 404) return { ok: false, error: `word not found: ${word}` };
      if (!r.ok) throw new Error(`dictionary ${r.status}`);
      const data = await r.json();
      const origins = [];
      for (const entry of (Array.isArray(data) ? data : [])) {
        if (entry.origin) origins.push(entry.origin);
      }
      return {
        ok: true,
        result: {
          word,
          origin: origins.length ? origins[0] : null,
          allOrigins: origins,
          hasEtymology: origins.length > 0,
          source: "free-dictionary-api",
        },
      };
    } catch (e) {
      return { ok: false, error: `etymology unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Curated word lists / decks ─────────────────────────────────────

  function lgDecks(s, userId) {
    if (!s.decks.has(userId)) s.decks.set(userId, []);
    return s.decks.get(userId);
  }

  // deck-create — themed pack the user defines (SAT, GRE, domain vocab).
  registerLensAction("linguistics", "deck-create", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = lgClean(params.name, 80);
    if (!name) return { ok: false, error: "name required" };
    const deck = {
      id: lgId("dk"),
      name,
      description: lgClean(params.description, 400),
      theme: lgClean(params.theme, 40) || "general",
      createdAt: lgNow(),
    };
    lgDecks(s, lgActor(ctx)).push(deck);
    saveLing();
    return { ok: true, result: { deck } };
  });

  registerLensAction("linguistics", "deck-list", (ctx, _a, _params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const decks = lgDecks(s, lgActor(ctx));
    const words = lgWords(s, lgActor(ctx));
    const enriched = decks.map((d) => {
      const dws = words.filter((w) => w.deckId === d.id);
      return {
        ...d,
        wordCount: dws.length,
        mastered: dws.filter((w) => w.level >= 5 && lgHasMeaning(w)).length,
      };
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ok: true, result: { decks: enriched, count: enriched.length } };
  });

  registerLensAction("linguistics", "deck-delete", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = lgDecks(s, lgActor(ctx));
    const i = arr.findIndex((d) => d.id === params.id);
    if (i < 0) return { ok: false, error: "deck not found" };
    arr.splice(i, 1);
    // Unassign words from the removed deck (keep the words themselves).
    for (const w of lgWords(s, lgActor(ctx))) {
      if (w.deckId === params.id) w.deckId = null;
    }
    saveLing();
    return { ok: true, result: { deleted: params.id } };
  });

  // deck-import — bulk-add words to a deck. Each word in the list is a
  // real string the user supplies; definitions auto-fetched on demand.
  registerLensAction("linguistics", "deck-import", async (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const deckId = lgClean(params.deckId, 60);
    if (!deckId) return { ok: false, error: "deckId required" };
    const deck = lgDecks(s, lgActor(ctx)).find((d) => d.id === deckId);
    if (!deck) return { ok: false, error: "deck not found" };
    const rawWords = Array.isArray(params.words) ? params.words : [];
    if (!rawWords.length) return { ok: false, error: "words array required" };
    const list = lgWords(s, lgActor(ctx));
    const autoFetch = params.autoFetch !== false;
    const added = [];
    const skipped = [];
    for (const [idx, raw] of rawWords.entries()) {
      if (idx >= 100) { skipped.push("(over the 100-word import cap)"); continue; }
      if (typeof raw !== "string") { skipped.push("(not a word)"); continue; }
      const word = lgClean(raw, 80).toLowerCase();
      if (!word) { skipped.push("(blank)"); continue; }
      if (list.some((w) => w.word === word)) { skipped.push(word); continue; }
      let definition = "";
      let partOfSpeech = null;
      let example = null;
      if (autoFetch) {
        try {
          const r = await fetch(`${FREE_DICTIONARY}/en/${encodeURIComponent(word)}`);
          if (r.ok) {
            const data = await r.json();
            const entry = Array.isArray(data) ? data[0] : null;
            const meaning = entry ? (entry.meanings || [])[0] : null;
            const def = meaning ? (meaning.definitions || [])[0] : null;
            if (def) { definition = lgClean(def.definition, 600); if (def.example) example = lgClean(def.example, 400); }
            if (meaning) partOfSpeech = lgClean(meaning.partOfSpeech, 30) || null;
          }
        } catch (_e) { /* graceful */ }
      }
      const entry = {
        id: lgId("vw"), word, definition, partOfSpeech, example,
        etymology: null, phonetic: null, audio: null,
        tags: [], deckId, level: 0, due: lgNow(),
        reviewCount: 0, correctCount: 0, addedAt: lgNow(),
      };
      list.push(entry);
      added.push(word);
    }
    saveLing();
    return { ok: true, result: { deckId, added, addedCount: added.length, skipped, skippedCount: skipped.length } };
  });

  // ─── Language — The Phrasebook (approved look 2026-12-22) ───────────
  // Pencil to ink: machine/unconfirmed output stays pencil grey and
  // labelled suggested; it inks only on server-confirmed user action
  // (phrase confirmed, segment stored, card mastered). Machine output
  // never inks itself. IPA/example/audio are operator- or source-entered,
  // never generated here. Legacy vocab/decks read through the lexicon.
  function phraseDoc(s, userId) {
    if (!(s.phrasebook instanceof Map)) s.phrasebook = new Map();
    if (!s.phrasebook.has(userId)) {
      s.phrasebook.set(userId, {
        settings: { myLanguage: null, myCode: null, targetLanguage: null, targetCode: null, weeklyGoal: 20 },
        phrases: [], segments: [], reviewLog: [], calendarLinks: {},
      });
    }
    return s.phrasebook.get(userId);
  }
  // Civil-valid: 2026-02-30 must refuse, not roll to Mar 2 (Date.parse
  // normalises impossible dates instead of returning NaN).
  const phraseDateOk = (v) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
    if (!m) return false;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  };
  function phraseView(p) {
    return {
      id: p.id, sourceText: p.sourceText, targetText: p.targetText,
      sourceLang: p.sourceLang || null, targetLang: p.targetLang || null,
      ipa: p.ipa || null, example: p.example || null, note: p.note || null,
      audio: p.audio || null, state: p.state, inked: p.state === "inked",
      sourceKind: p.sourceKind || "operator",
      level: p.level || 0, due: p.due || null,
      reviewCount: p.reviewCount || 0, correctCount: p.correctCount || 0,
      mastered: p.state === "inked" && (p.level || 0) >= 5,
      createdAt: p.createdAt || null, confirmedAt: p.confirmedAt || null,
    };
  }
  function phraseBoard(ctx, params = {}) {
    const s = getLingState(); if (!s) return null;
    const userId = lgActor(ctx);
    const doc = phraseDoc(s, userId);
    const today = phraseDateOk(params.today) ? params.today : new Date().toISOString().slice(0, 10);
    const now = Date.parse(`${today}T23:59:59Z`);
    const phrases = doc.phrases.map(phraseView)
      .sort((a, b) => String(a.sourceText).localeCompare(String(b.sourceText)));
    const vocabRaw = lgWords(s, userId);
    const vocab = vocabRaw.map((w) => ({
      id: w.id, word: w.word, definition: w.definition || null,
      partOfSpeech: w.partOfSpeech || null, example: w.example || null,
      ipa: w.phonetic || null, audio: w.audio || null,
      etymology: w.etymology || null, tags: w.tags || [], deckId: w.deckId || null,
      level: w.level || 0, due: w.due || null, mastered: (w.level || 0) >= 5 && lgHasMeaning(w),
      reviewCount: w.reviewCount || 0, correctCount: w.correctCount || 0,
      legacy: true,
    })).sort((a, b) => a.word.localeCompare(b.word));
    const decksRaw = (s.decks instanceof Map && s.decks.get(userId)) || [];
    const decks = decksRaw.map((d) => ({
      id: d.id, name: d.name, description: d.description || "", theme: d.theme || "general",
      wordCount: vocabRaw.filter((w) => w.deckId === d.id).length,
      mastered: vocabRaw.filter((w) => w.deckId === d.id && (w.level || 0) >= 5 && lgHasMeaning(w)).length,
    }));
    const cards = [
      ...phrases.filter((p) => p.inked).map((p) => ({
        kind: "phrase", id: p.id, front: p.sourceText, back: p.targetText,
        ipa: p.ipa, example: p.example, level: p.level, due: p.due,
        dueNow: !p.due || Date.parse(p.due) <= now, mastered: p.mastered,
      })),
      ...vocab.filter((w) => w.definition).map((w) => ({
        kind: "vocab", id: w.id, front: w.word, back: w.definition || "(no definition recorded)",
        ipa: w.ipa, example: w.example, level: w.level, due: w.due,
        dueNow: !w.due || Date.parse(w.due) <= now, mastered: w.mastered,
      })),
    ].sort((a, b) => String(a.due || "").localeCompare(String(b.due || "")));
    const weekly = [];
    for (let i = 6; i >= 0; i--) {
      const day = new Date(Date.parse(`${today}T12:00:00Z`) - i * 86400000).toISOString().slice(0, 10);
      const rows = doc.reviewLog.filter((r) => String(r.at || "").slice(0, 10) === day);
      weekly.push({ day, reviews: rows.length, correct: rows.filter((r) => r.correct).length });
    }
    const reviewsThisWeek = weekly.reduce((n, d) => n + d.reviews, 0);
    const correctThisWeek = weekly.reduce((n, d) => n + d.correct, 0);
    return {
      today,
      settings: doc.settings,
      phrases,
      segments: doc.segments.map((x) => ({ ...x, inked: false, state: "suggested" })),
      cards,
      lexicon: { vocab, decks },
      aggregate: {
        phrases: phrases.length,
        inked: phrases.filter((p) => p.inked).length,
        suggested: phrases.filter((p) => !p.inked).length,
        vocab: vocab.length,
        decks: decks.length,
        due: cards.filter((c) => c.dueNow).length,
        cardsHeldNoMeaning: vocab.filter((w) => !w.definition).length,
        mastered: cards.filter((c) => c.mastered).length,
        basis: "Phrases count phrasebook entries by pencil/ink state; vocab and decks are the older lexicon records, counted separately. Due/mastered count review cards (inked phrases + vocab with a recorded meaning) by Leitner level; mastered is level 5 only. Vocab without a meaning is held from cards and counted in cardsHeldNoMeaning.",
      },
      progress: {
        weekly, reviewsThisWeek, correctThisWeek,
        accuracyThisWeek: reviewsThisWeek ? Math.round((correctThisWeek / reviewsThisWeek) * 100) : null,
        weeklyGoal: doc.settings.weeklyGoal,
        goalBasis: "Reviews are graded card events recorded in the last 7 days including today; accuracy is correct (Good/Easy) over graded reviews. No streak punishment, points or badges are shown here.",
      },
      calendar: doc.calendarLinks,
      note: "Pencil means suggested — not confirmed yet. Ink means you confirmed it and the server stored it. Machine translation stays pencil and never inks itself.",
    };
  }
  function phraseFind(ctx, id) {
    const s = getLingState(); if (!s) return {};
    const userId = lgActor(ctx);
    const doc = phraseDoc(s, userId);
    return { s, userId, doc, phrase: doc.phrases.find((p) => p.id === id) };
  }

  registerLensAction("linguistics", "phrase-board", (ctx, _a, params = {}) => {
    const board = phraseBoard(ctx, params);
    if (!board) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: board };
  });

  registerLensAction("linguistics", "phrase-settings-save", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = phraseDoc(s, lgActor(ctx));
    const myLanguage = lgClean(params.myLanguage, 60);
    const targetLanguage = lgClean(params.targetLanguage, 60);
    if ((myLanguage.match(/\p{L}/gu) || []).length < 2) return { ok: false, error: "Your language name is required." };
    if ((targetLanguage.match(/\p{L}/gu) || []).length < 2) return { ok: false, error: "Target language name is required." };
    if (myLanguage.toLowerCase() === targetLanguage.toLowerCase()) {
      return { ok: false, error: "Your language and target language are the same — a phrasebook needs two sides." };
    }
    const weeklyGoal = params.weeklyGoal == null || params.weeklyGoal === ""
      ? doc.settings.weeklyGoal : Math.round(Number(params.weeklyGoal));
    if (!Number.isFinite(weeklyGoal) || weeklyGoal < 1 || weeklyGoal > 1000) {
      return { ok: false, error: "Weekly review goal must be 1–1000." };
    }
    const code = (v) => {
      const c = lgClean(v, 12).toLowerCase();
      return /^[a-z]{2,8}(-[a-z0-9]{2,8})?$/.test(c) ? c : null;
    };
    doc.settings = {
      myLanguage, myCode: code(params.myCode),
      targetLanguage, targetCode: code(params.targetCode), weeklyGoal,
    };
    saveLing();
    return { ok: true, result: { settings: doc.settings, note: "Phrasebook languages saved. Left page is yours, right page is the target language." } };
  });

  registerLensAction("linguistics", "phrase-add", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = phraseDoc(s, lgActor(ctx));
    if (typeof params.sourceText !== "string" || typeof params.targetText !== "string") {
      return { ok: false, error: "Source and target phrases must be text." };
    }
    if (params.sourceText.trim().length > 500 || params.targetText.trim().length > 500) {
      return { ok: false, error: "Phrase is over 500 characters — shorten it instead of saving a truncated phrase." };
    }
    const sourceText = lgClean(params.sourceText, 500);
    const targetText = lgClean(params.targetText, 500);
    if (!sourceText) return { ok: false, error: "Source phrase required (left page)." };
    if (!targetText) return { ok: false, error: "Target phrase required (right page) — blank translations do not ink." };
    const existing = params.id ? doc.phrases.find((p) => p.id === params.id) : null;
    if (params.id && !existing) return { ok: false, error: "Phrase not found." };
    const dup = doc.phrases.find((p) => p !== existing
      && p.sourceText.toLowerCase() === sourceText.toLowerCase()
      && p.targetText.toLowerCase() === targetText.toLowerCase());
    if (dup) return { ok: false, error: "That phrase pair is already in your phrasebook — duplicate refused." };
    const dupSource = !existing && doc.phrases.find((p) => p.sourceText.toLowerCase() === sourceText.toLowerCase());
    if (dupSource) return { ok: false, error: "That source phrase is already in your phrasebook — edit it instead of duplicating it." };
    const phrase = existing || {
      id: lgId("ph"), level: 0, due: lgNow(), reviewCount: 0, correctCount: 0, createdAt: lgNow(),
    };
    // Changed wording is a new card (AUDIT-1 P2-2): level/due/review
    // counts reset so mastered never inherits reviews of other words.
    // The weekly graded log keeps past events as history.
    const wordingChanged = Boolean(existing)
      && (existing.sourceText !== sourceText || existing.targetText !== targetText);
    if (wordingChanged) {
      phrase.level = 0; phrase.due = lgNow();
      phrase.reviewCount = 0; phrase.correctCount = 0; phrase.lastReviewedAt = null;
    }
    Object.assign(phrase, {
      sourceText, targetText,
      sourceLang: lgClean(params.sourceLang, 60) || doc.settings.myLanguage,
      targetLang: lgClean(params.targetLang, 60) || doc.settings.targetLanguage,
      ipa: lgClean(params.ipa, 160) || null,
      example: lgClean(params.example, 500) || null,
      note: lgClean(params.note, 500) || null,
      audio: null,
      state: "suggested", confirmedAt: null,
      sourceKind: ["operator", "machine", "import"].includes(params.sourceKind) ? params.sourceKind : "operator",
    });
    if (!existing) doc.phrases.push(phrase);
    saveLing();
    return { ok: true, result: { phrase: phraseView(phrase), note: wordingChanged
      ? "Saved in pencil — wording changed, so level and review counts reset for the new wording; past graded reviews remain in the weekly log as history. Confirm and ink it when the wording is right."
      : "Saved in pencil — suggested, not confirmed yet. Confirm and ink it when the wording is right." } };
  });

  registerLensAction("linguistics", "phrase-confirm", (ctx, _a, params = {}) => {
    const { phrase } = phraseFind(ctx, params.id);
    if (!phrase) return { ok: false, error: "Phrase not found." };
    if (!phrase.targetText) return { ok: false, error: "Target phrase is blank — nothing to ink." };
    if (phrase.state === "inked") {
      return { ok: true, result: { phrase: phraseView(phrase), deduped: true, note: "Already inked — confirmed earlier, not inked twice." } };
    }
    phrase.state = "inked";
    phrase.confirmedAt = lgNow();
    if (!phrase.due) phrase.due = lgNow();
    saveLing();
    return { ok: true, result: { phrase: phraseView(phrase), note: "Confirmed and inked — stored on the server and added to review cards." } };
  });

  registerLensAction("linguistics", "phrase-delete", (ctx, _a, params = {}) => {
    const { doc } = phraseFind(ctx, params.id);
    if (!doc) return { ok: false, error: "STATE unavailable" };
    const i = doc.phrases.findIndex((p) => p.id === params.id);
    if (i < 0) return { ok: false, error: "Phrase not found." };
    doc.phrases.splice(i, 1);
    saveLing();
    return { ok: true, result: { deleted: params.id, note: "Phrase removed from the phrasebook." } };
  });

  registerLensAction("linguistics", "phrase-segment-save", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = phraseDoc(s, lgActor(ctx));
    const sourceText = lgClean(params.sourceText, 2000);
    if (!sourceText) return { ok: false, error: "Source text required." };
    const segment = {
      id: lgId("seg"), sourceText,
      targetText: lgClean(params.targetText, 2000),
      sourceLang: lgClean(params.sourceLang, 60) || doc.settings.myLanguage,
      targetLang: lgClean(params.targetLang, 60) || doc.settings.targetLanguage,
      sourceKind: params.sourceKind === "machine" ? "machine" : "operator",
      model: lgClean(params.model, 120) || null,
      chars: sourceText.length, state: "suggested", createdAt: lgNow(),
    };
    doc.segments.push(segment);
    saveLing();
    return { ok: true, result: { segment: { ...segment, inked: false }, note: "Segment saved in pencil — suggested, not confirmed yet. Edit it if needed, then confirm to ink it as a phrase." } };
  });

  registerLensAction("linguistics", "phrase-translate", async (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = phraseDoc(s, lgActor(ctx));
    const text = lgClean(params.text, 4000);
    if (!text) return { ok: false, error: "Text to translate required." };
    const targetLanguage = lgClean(params.targetLanguage, 60) || doc.settings.targetLanguage;
    if (!targetLanguage) return { ok: false, error: "Set a target language first." };
    const translate = globalThis.__concordLensActions?.get?.("translation.translate");
    if (!translate) {
      return { ok: true, result: { available: false, segment: null, chars: text.length, note: "Machine translation is unavailable here — nothing was fabricated. Write your own translation and save it in pencil, or confirm a phrase you trust." } };
    }
    try {
      const r = await translate(ctx, { id: null, data: {}, meta: {} }, {
        text, targetLanguage,
        sourceLanguage: lgClean(params.sourceLanguage, 60) || doc.settings.myLanguage || "auto",
      });
      const result = r?.result || r;
      if (r?.ok === false || !result?.translated) {
        return { ok: true, result: { available: false, segment: null, chars: text.length, note: "Machine translation is unavailable right now — nothing was fabricated. Write your own translation and save it in pencil." } };
      }
      const segment = {
        id: lgId("seg"), sourceText: text, targetText: lgClean(result.translated, 2000),
        sourceLang: result.sourceLanguage || doc.settings.myLanguage,
        targetLang: result.targetLanguage || targetLanguage,
        sourceKind: "machine", model: result.model || null,
        chars: text.length, state: "suggested", createdAt: lgNow(),
      };
      doc.segments.push(segment);
      saveLing();
      return { ok: true, result: { available: true, segment: { ...segment, inked: false }, chars: text.length, note: "Machine output in pencil — suggested, not confirmed yet. It never inks itself; check it, edit if needed, then confirm." } };
    } catch (_e) {
      return { ok: true, result: { available: false, segment: null, chars: text.length, note: "Machine translation is unavailable right now — nothing was fabricated." } };
    }
  });

  registerLensAction("linguistics", "phrase-segment-confirm", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = phraseDoc(s, lgActor(ctx));
    const i = doc.segments.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "Segment not found." };
    const segment = doc.segments[i];
    const rawTarget = params.targetText != null ? params.targetText : segment.targetText;
    if (typeof rawTarget !== "string") return { ok: false, error: "Target translation must be text — segment kept in pencil." };
    const targetText = lgClean(rawTarget, 500);
    if (!targetText) return { ok: false, error: "Target translation is blank — a blank segment cannot ink. Write the translation first." };
    if (segment.sourceText.length > 500 || rawTarget.trim().length > 500) {
      return { ok: false, error: "Segment is over 500 characters — a phrase that long cannot ink without truncating it. Shorten or split the segment first; it stays in pencil, nothing was truncated." };
    }
    const dup = doc.phrases.find((p) => p.sourceText.toLowerCase() === segment.sourceText.toLowerCase());
    if (dup) return { ok: false, error: "That source phrase is already in your phrasebook — edit/confirm that entry instead." };
    const phrase = {
      id: lgId("ph"), sourceText: segment.sourceText, targetText,
      sourceLang: segment.sourceLang, targetLang: segment.targetLang,
      ipa: lgClean(params.ipa, 160) || null,
      example: lgClean(params.example, 500) || null, note: null, audio: null,
      state: "inked", confirmedAt: lgNow(),
      sourceKind: segment.sourceKind === "machine" ? "machine-confirmed" : "operator",
      level: 0, due: lgNow(), reviewCount: 0, correctCount: 0, createdAt: lgNow(),
    };
    doc.phrases.push(phrase);
    doc.segments.splice(i, 1);
    saveLing();
    return { ok: true, result: { phrase: phraseView(phrase), note: "Segment confirmed and inked as a phrase — your confirmation is what inked it, not the machine." } };
  });

  registerLensAction("linguistics", "phrase-segment-delete", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = phraseDoc(s, lgActor(ctx));
    const i = doc.segments.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "Segment not found." };
    doc.segments.splice(i, 1);
    saveLing();
    return { ok: true, result: { deleted: params.id, note: "Pencil segment discarded. Nothing was inked." } };
  });

  registerLensAction("linguistics", "phrase-grade", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = lgActor(ctx);
    const doc = phraseDoc(s, userId);
    const grade = ["again", "good", "easy"].includes(params.grade) ? params.grade : null;
    if (!grade) return { ok: false, error: "Grade must be again, good or easy." };
    let item = null;
    if (params.kind === "vocab") item = lgWords(s, userId).find((w) => w.id === params.id);
    else {
      item = doc.phrases.find((p) => p.id === params.id);
      if (item && item.state !== "inked") return { ok: false, error: "Suggested pencil phrases are not review cards until confirmed and inked." };
    }
    if (!item) return { ok: false, error: "Card not found." };
    if (params.kind === "vocab" && !lgHasMeaning(item)) return { ok: false, error: lgHeldError };
    if (lgNotDue(item)) return { ok: false, error: lgNotDueError(item) };
    const correct = grade !== "again";
    item.level = grade === "again" ? 0 : Math.min(5, (item.level || 0) + (grade === "easy" ? 2 : 1));
    item.reviewCount = (item.reviewCount || 0) + 1;
    if (correct) item.correctCount = (item.correctCount || 0) + 1;
    item.due = new Date(Date.now() + REVIEW_INTERVALS[item.level] * 86400000).toISOString();
    item.lastReviewedAt = lgNow();
    doc.reviewLog.push({ at: lgNow(), kind: params.kind === "vocab" ? "vocab" : "phrase", id: item.id, grade, correct });
    if (doc.reviewLog.length > 2000) doc.reviewLog = doc.reviewLog.slice(-2000);
    try { lgRecordActivity(s, userId, correct ? 5 : 1); } catch (_e) { /* progress substrate optional */ }
    saveLing();
    return {
      ok: true,
      result: {
        id: item.id, kind: params.kind === "vocab" ? "vocab" : "phrase",
        grade, correct, level: item.level, mastered: item.level >= 5,
        nextReviewInDays: REVIEW_INTERVALS[item.level],
        note: item.level >= 5
          ? "Mastered at level 5 — berry check inked by your graded reviews."
          : grade === "again"
            ? "Again — back to level 0, due again soon. Nothing is broken; pencil is for learning."
            : `Recorded ${grade} — level ${item.level}, next review in ${REVIEW_INTERVALS[item.level]} day${REVIEW_INTERVALS[item.level] === 1 ? "" : "s"}.`,
      },
    };
  });

  registerLensAction("linguistics", "phrase-vocab-add", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (typeof params.word !== "string" || (params.definition != null && typeof params.definition !== "string")) {
      return { ok: false, error: "Word and definition must be text." };
    }
    const word = lgClean(params.word, 80).toLowerCase();
    if (!word) return { ok: false, error: "Word required." };
    const list = lgWords(s, lgActor(ctx));
    if (list.some((w) => w.word === word)) return { ok: false, error: "Word already in your lexicon." };
    const deckId = lgClean(params.deckId, 60) || null;
    if (deckId && !(s.decks instanceof Map && (s.decks.get(lgActor(ctx)) || []).some((d) => d.id === deckId))) {
      return { ok: false, error: "Deck not found." };
    }
    const entry = {
      id: lgId("vw"), word,
      definition: lgClean(params.definition, 600),
      partOfSpeech: lgClean(params.partOfSpeech, 30) || null,
      example: lgClean(params.example, 400) || null,
      etymology: null, phonetic: lgClean(params.ipa, 160) || null, audio: null,
      tags: Array.isArray(params.tags) ? params.tags.map((t) => lgClean(t, 30).toLowerCase()).filter(Boolean).slice(0, 6) : [],
      deckId, level: 0, due: lgNow(), reviewCount: 0, correctCount: 0, addedAt: lgNow(),
    };
    list.push(entry);
    saveLing();
    return { ok: true, result: { word: entry, note: "Word saved to the lexicon from your entry. No definition was auto-fetched or invented." } };
  });

  // Lexicon edit/delete (AUDIT-1 P2-5): a meaning-held word must have
  // a path into the queue from this lens. Validate-then-mutate; a
  // changed meaning resets inherited level/reviews (P2-2 basis).
  registerLensAction("linguistics", "phrase-vocab-update", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const w = lgWords(s, lgActor(ctx)).find((x) => x.id === params.id);
    if (!w) return { ok: false, error: "Word not found." };
    const fields = [["definition", 600], ["example", 400], ["partOfSpeech", 30], ["ipa", 160]];
    for (const [field, max] of fields) {
      if (params[field] == null) continue;
      if (typeof params[field] !== "string") return { ok: false, error: `${field} must be text — word not changed.` };
      if (params[field].trim().length > max) return { ok: false, error: `${field} is over ${max} characters — shorten it instead of saving a truncated value. Word not changed.` };
    }
    const nextDefinition = params.definition != null ? lgClean(params.definition, 600) : (w.definition || "");
    const meaningChanged = nextDefinition !== (w.definition || "");
    const wasHeld = !lgHasMeaning(w);
    if (params.definition != null) w.definition = nextDefinition;
    if (params.example != null) w.example = lgClean(params.example, 400) || null;
    if (params.partOfSpeech != null) w.partOfSpeech = lgClean(params.partOfSpeech, 30) || null;
    if (params.ipa != null) w.phonetic = lgClean(params.ipa, 160) || null;
    if (meaningChanged) {
      w.level = 0; w.due = lgNow(); w.reviewCount = 0; w.correctCount = 0; w.lastReviewedAt = null;
    }
    saveLing();
    return { ok: true, result: { word: w, note: wasHeld && lgHasMeaning(w)
      ? "Meaning saved — this word now joins the review queue as a due card at level 0."
      : meaningChanged
        ? "Meaning saved — level and review counts reset for the new meaning."
        : "Word saved to the lexicon." } };
  });

  registerLensAction("linguistics", "phrase-vocab-delete", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = lgWords(s, lgActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "Word not found." };
    arr.splice(i, 1);
    saveLing();
    return { ok: true, result: { deleted: params.id, note: "Word removed from the lexicon." } };
  });

  registerLensAction("linguistics", "phrase-deck-create", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = lgClean(params.name, 80);
    if (!name) return { ok: false, error: "Deck name required." };
    if (!(s.decks instanceof Map)) s.decks = new Map();
    const userId = lgActor(ctx);
    if (!s.decks.has(userId)) s.decks.set(userId, []);
    const deck = {
      id: lgId("dk"), name,
      description: lgClean(params.description, 400),
      theme: lgClean(params.theme, 40) || "general", createdAt: lgNow(),
    };
    s.decks.get(userId).push(deck);
    saveLing();
    return { ok: true, result: { deck, note: "Deck created. Add words you choose; no word list was generated for you." } };
  });

  registerLensAction("linguistics", "phrase-calendar", async (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = phraseDoc(s, lgActor(ctx));
    const date = lgClean(params.date, 20);
    const title = lgClean(params.title, 160) || "Phrasebook review";
    if (!phraseDateOk(date)) return { ok: false, error: "Calendar date must be a real date." };
    const key = `${date}|${title.toLowerCase()}`;
    // Stable description marker (AUDIT-1 P2-4): survives a Calendar
    // rename, so heal verification does not rely on the title alone.
    let hash = 5381;
    for (const ch of key) hash = ((hash << 5) + hash + ch.codePointAt(0)) >>> 0;
    const marker = `phrasebook-review:${date}:${hash.toString(36)}`;
    const existing = doc.calendarLinks[key];
    if (existing?.confirmed) {
      // Verify the event still lives in Calendar; a deleted event must
      // not keep claiming confirmation (exactly-one lifecycle).
      // Absence is proof of deletion only when every search is
      // conclusive: ok, total reported, and total <= returned page.
      // A truncated page or a rename is inconclusive — keep the
      // confirmed link and dedupe rather than duplicate the event.
      const search = globalThis.__concordLensActions?.get?.("calendar.events-search");
      if (search) {
        const queries = [title, existing.marker || "Phrases stay in Language"];
        let alive = false;
        let conclusive = true;
        for (const query of queries) {
          try {
            const sr = await search(ctx, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (sr?.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => e.id === existing.eventId)) alive = true;
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch (_e) { conclusive = false; /* search unavailable: keep the confirmed link */ }
        }
        if (!alive && conclusive) delete doc.calendarLinks[key];
      }
      if (doc.calendarLinks[key]?.confirmed) {
        return { ok: true, result: { calendarConfirmed: true, deduped: true, eventId: existing.eventId, note: "Already in Calendar for that date and title — not added twice." } };
      }
    }
    const create = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!create) return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar dispatch is not available here — this is a record only, no calendar entry or reminder was created." } };
    try {
      const r = await create(ctx, { id: null, data: {}, meta: {} }, {
        title, start: `${date}T09:00:00`, end: `${date}T09:30:00`,
        description: `Phrasebook ${doc.settings.myLanguage || ""} → ${doc.settings.targetLanguage || ""} review. Phrases stay in Language. [${marker}]`,
      });
      const eventId = r?.result?.event?.id || r?.result?.id || null;
      if (r?.ok === false || !eventId) return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar did not confirm — no reminder is claimed." } };
      doc.calendarLinks[key] = { confirmed: true, eventId, marker, at: lgNow() };
      saveLing();
      return { ok: true, result: { calendarConfirmed: true, deduped: false, eventId, note: "Review block in Calendar. In-app only — no push reminder is claimed." } };
    } catch (_e) {
      return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar did not confirm — no reminder is claimed." } };
    }
  });

  registerLensAction("linguistics", "phrase-export", (ctx, _a, _params = {}) => {
    const board = phraseBoard(ctx, {});
    if (!board) return { ok: false, error: "STATE unavailable" };
    const payload = {
      provenance: `Phrasebook export ${new Date().toISOString()} — operator records and user-confirmed phrases from Concord. Pencil/suggested entries are labelled state:suggested; machine output is not presented as confirmed.`,
      settings: board.settings, phrases: board.phrases, segments: board.segments,
      lexicon: board.lexicon, aggregate: board.aggregate, progress: board.progress,
    };
    return { ok: true, result: { filename: "phrasebook.json", content: JSON.stringify(payload, null, 2), provenance: payload.provenance, note: "Export downloaded with provenance; pencil entries stay labelled suggested." } };
  });

  registerLensAction("linguistics", "phrase-import", (ctx, _a, params = {}) => {
    const s = getLingState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = phraseDoc(s, lgActor(ctx));
    if (!Array.isArray(params.rows)) return { ok: false, error: "Import rows must be a list of phrase pairs." };
    // Counts reconcile (AUDIT-1 P2-3): every row is imported,
    // deduped, or rejected by row number — including rows past the
    // 500-row cap and non-string fields, which are never coerced.
    const rows = params.rows;
    const cap = 500;
    let imported = 0; let deduped = 0; const rejected = [];
    rows.forEach((row, idx) => {
      if (idx >= cap) { rejected.push({ row: idx + 1, reason: `Over the ${cap}-row import cap — import the rest in a second batch.` }); return; }
      if (!row || typeof row !== "object") { rejected.push({ row: idx + 1, reason: "Row is not a phrase pair." }); return; }
      if (typeof row.sourceText !== "string" || typeof row.targetText !== "string"
        || (row.ipa != null && typeof row.ipa !== "string")
        || (row.example != null && typeof row.example !== "string")) {
        rejected.push({ row: idx + 1, reason: "Source, target, IPA and example must be text." }); return;
      }
      if (row.sourceText.trim().length > 500 || row.targetText.trim().length > 500) {
        rejected.push({ row: idx + 1, reason: "Phrase is over 500 characters — shorten it instead of importing a truncated phrase." }); return;
      }
      const sourceText = lgClean(row.sourceText, 500);
      const targetText = lgClean(row.targetText, 500);
      if (!sourceText || !targetText) { rejected.push({ row: idx + 1, reason: "Needs source and target phrase." }); return; }
      if (doc.phrases.some((p) => p.sourceText.toLowerCase() === sourceText.toLowerCase())) { deduped++; return; }
      doc.phrases.push({
        id: lgId("ph"), sourceText, targetText,
        sourceLang: doc.settings.myLanguage, targetLang: doc.settings.targetLanguage,
        ipa: lgClean(row.ipa, 160) || null, example: lgClean(row.example, 500) || null,
        note: null, audio: null, state: "suggested", confirmedAt: null,
        sourceKind: "import", level: 0, due: lgNow(), reviewCount: 0, correctCount: 0, createdAt: lgNow(),
      });
      imported++;
    });
    saveLing();
    return { ok: true, result: { imported, deduped, rejected, total: rows.length, cap, note: "Imported phrases land in pencil — suggested until you confirm and ink each one. Duplicates skipped, rejections named, counts reconcile to the rows sent." } };
  });

  // Generic shell export (full-collector basis): provider rows are the
  // caller's OWN phrasebook + lexicon records exactly once, pencil
  // labelled suggested; excludeStateLeg so the raw linguisticsLens
  // bag (every bucket duplicated, other users' maps in the same bag)
  // never rides beside the sanitized rows. No other-person ids exist
  // in this lens (no sharing surfaced); calendar eventId is the
  // caller's own.
  registerLensExportProvider("linguistics", (ctx) => {
    const s = getLingState();
    if (!s) return [];
    const userId = lgActor(ctx);
    const doc = phraseDoc(s, userId);
    const rows = [];
    if (doc.settings.myLanguage || doc.settings.targetLanguage) {
      rows.push({
        id: "phrasebook-settings", type: "phrasebook-settings",
        title: `${doc.settings.myLanguage || "?"} → ${doc.settings.targetLanguage || "?"}`,
        content: `Weekly review goal ${doc.settings.weeklyGoal}`,
        data: { ...doc.settings },
      });
    }
    for (const p of doc.phrases) {
      rows.push({
        id: p.id, type: "phrase", title: p.sourceText,
        content: `${p.targetText} [${p.state === "inked" ? "inked — confirmed" : "suggested — not confirmed yet"}]`,
        createdAt: p.createdAt || null, updatedAt: p.confirmedAt || null,
        data: phraseView(p),
      });
    }
    for (const seg of doc.segments) {
      rows.push({
        id: seg.id, type: "segment", title: seg.sourceText,
        content: `${seg.targetText || ""} [suggested — not confirmed yet]`,
        createdAt: seg.createdAt || null,
        data: { ...seg, inked: false, state: "suggested" },
      });
    }
    for (const w of lgWords(s, userId)) {
      rows.push({
        id: w.id, type: "vocab_word", title: w.word,
        content: [w.partOfSpeech, w.definition, w.example ? `Example: ${w.example}` : null].filter(Boolean).join(" — "),
        createdAt: w.addedAt || w.createdAt || null,
        data: { word: w.word, definition: w.definition || null, partOfSpeech: w.partOfSpeech || null,
          example: w.example || null, ipa: w.phonetic || null, etymology: w.etymology || null,
          tags: w.tags || [], deckId: w.deckId || null, level: w.level || 0, due: w.due || null },
      });
    }
    for (const d of lgDecks(s, userId)) {
      const members = lgWords(s, userId).filter((w) => w.deckId === d.id);
      rows.push({
        id: d.id, type: "vocab_deck", title: d.name,
        content: [d.description || "", `${members.length} word${members.length === 1 ? "" : "s"}: ${members.map((w) => w.word).join(", ")}`].filter(Boolean).join(" — "),
        createdAt: d.createdAt || null,
        data: { name: d.name, description: d.description || "", theme: d.theme || "general", wordCount: members.length },
      });
    }
    if (doc.reviewLog.length) {
      rows.push({
        id: "review-log", type: "review-log", title: "Graded review log",
        content: `${doc.reviewLog.length} graded reviews recorded`,
        data: { reviews: doc.reviewLog },
      });
    }
    for (const [key, link] of Object.entries(doc.calendarLinks)) {
      if (!link?.confirmed) continue;
      const [date, ...rest] = key.split("|");
      rows.push({
        id: `calendar-${key}`, type: "calendar-link", title: rest.join("|") || "Phrasebook review",
        content: `Calendar review block ${date} (confirmed)`,
        createdAt: link.at || null,
        data: { date, eventId: link.eventId, confirmed: true },
      });
    }
    const prog = s.progress instanceof Map ? s.progress.get(userId) : null;
    if (prog) {
      rows.push({
        id: "progress", type: "progress", title: "Legacy progress record",
        content: `${prog.points || 0} points recorded by the older vocabulary surface`,
        data: { points: prog.points || 0, longestStreak: prog.longestStreak || 0, dailyGoal: prog.dailyGoal || null },
      });
    }
    for (const r of rows) if (r.data && r.content && !r.data.content) r.data = { ...r.data, content: r.content };
    return rows;
  }, { excludeStateLeg: true });
}
