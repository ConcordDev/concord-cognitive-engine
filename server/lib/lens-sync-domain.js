// server/lib/lens-sync-domain.js
//
// Which app, if any, gets a copy of a public DTU.
//
// Auto-tagging adds up to seven domain tags by looking for keywords anywhere in
// the text, even inside other words. Copying a DTU into every tagged app put one
// AI paper into the feed, AI, fitness and sports apps with an empty summary. A
// DTU now goes to the one app it is about, and only if it can say what it is.

// Keywords that are the start of several words ("ontolog" → ontology, ontological).
const STEMS = new Set(["ontolog", "chronolog", "deontolog", "oceanograph", "fabricat"]);
const MIN_SCORE = 2; // one passing mention is not what a DTU is about
const TITLE_WEIGHT = 2;

const FIXTURE_TAGS = new Set(["qa-walker", "qa_walker", "test-fixture", "test_fixture"]);
const FIXTURE_TITLE = /\bqa[-_ ]?walk(er)?\b|\btest[-_ ]fixture\b/i;
const FIXTURE_TITLE_CAPS = /^\W*TEST\b|\bTEST[_-]/;

const patterns = new Map();
function patternFor(word) {
  let re = patterns.get(word);
  if (!re) {
    const body = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    re = new RegExp(`(?<![a-z0-9])${body}${STEMS.has(word) ? "" : "(?:s|es|ed|ing)?(?![a-z0-9])"}`);
    patterns.set(word, re);
  }
  return re;
}

const own = (map, key) => typeof key === "string" && Object.hasOwn(map, key);

export function dtuSummary(dtu) {
  const human = typeof dtu?.human === "string" ? dtu.human : dtu?.human?.summary;
  return String(human || dtu?.cretiHuman || "").trim();
}

/** A row a test or a QA walk left behind, recognised by its own markers. */
export function isTestFixture(dtu) {
  if (dtu?.meta?.testFixture === true) return true;
  if ((Array.isArray(dtu?.tags) ? dtu.tags : []).some((t) => FIXTURE_TAGS.has(String(t).toLowerCase()))) return true;
  const title = String(dtu?.title || "");
  return FIXTURE_TITLE.test(title) || FIXTURE_TITLE_CAPS.test(title);
}

/**
 * The one domain a DTU belongs in, or null for none.
 * Its own stated domain wins. Otherwise the domain tag its title, summary and
 * claims talk about most. Ties go to the earlier tag, so tags the writer chose
 * beat tags added afterwards.
 *
 * @param {object} dtu
 * @param {Record<string, string[]>} keywordsByDomain
 */
export function lensSyncDomain(dtu, keywordsByDomain) {
  const summary = dtuSummary(dtu);
  if (!summary || isTestFixture(dtu)) return null;
  for (const stated of [dtu.domain, dtu.meta?.domain, dtu.meta?.lens, dtu.meta?.lensId]) {
    if (own(keywordsByDomain, stated)) return stated;
  }

  const title = String(dtu.title || "").toLowerCase();
  const claims = (Array.isArray(dtu.core?.claims) ? dtu.core.claims : [])
    .map((c) => (typeof c === "string" ? c : c?.text || "")).join(" ");
  const text = `${summary} ${claims}`.toLowerCase().slice(0, 4000);
  let best = null;
  let bestScore = MIN_SCORE - 1;
  for (const domain of new Set(Array.isArray(dtu.tags) ? dtu.tags : [])) {
    if (!own(keywordsByDomain, domain)) continue;
    let score = 0;
    for (const word of new Set([domain, ...keywordsByDomain[domain]])) {
      const re = patternFor(word);
      if (re.test(title)) score += TITLE_WEIGHT;
      else if (re.test(text)) score += 1;
    }
    if (score > bestScore) { best = domain; bestScore = score; }
  }
  return best;
}
