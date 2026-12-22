// server/lib/risk-check.js
//
// Shared self-harm / crisis-language check for every free-text save in the
// mental-health lens. Additive only: callers still save the person's writing
// and just return `riskFlag` so the UI can offer crisis help.
//
// Phrase list provenance: the original companion-chat list plus the gaps
// found when the mental-health lens was walked (e.g. "I feel hopeless, there's
// no point trying" opened no help) and widely used risk-language guidance
// (hopelessness, burdensomeness, wish to disappear, passive ideation). It is
// a keyword screen, not a clinical instrument, and not a diagnosis.
//
// False-positive policy: a short, calm help card is cheap and a missed
// disclosure is expensive, so this leans toward flagging. "hopelessly in love"
// is excluded (the word "hopeless" must not be followed by "ly"); other
// ambiguous uses ("no point in the meeting" is NOT flagged, but "no point
// trying/living/in anything/going on" is) are accepted as-is.

const PATTERNS = [
  /kill(?:ing)? myself/,
  /suicid/,
  /end(?:ing)? my (?:own )?life/,
  /want(?:ed)? to die/,
  /(?:hurt|hurting|harm|harming) myself/,
  /self[\s-]?harm/,
  /no reason to (?:live|go on|keep going)/,
  /hopeless(?!ly)/,
  /no point (?:in )?(?:trying|living|anything|going on|continuing|carrying on)/,
  /(?:can'?t|cannot|can not) go on/,
  /better off (?:without me|dead)/,
  /(?:want|wanna|wish)(?: to)? (?:just )?disappear/,
  /(?:don'?t|do not) want to (?:be here|wake up)/,
  /nothing (?:left )?to live for/,
  /give up on life/,
];

function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** @returns {{flag: boolean, matched: string|null}} */
export function riskCheck(text) {
  const t = normalize(Array.isArray(text) ? text.join(" . ") : text);
  if (!t) return { flag: false, matched: null };
  for (const re of PATTERNS) {
    const m = re.exec(t);
    if (m) return { flag: true, matched: m[0] };
  }
  return { flag: false, matched: null };
}

export default riskCheck;
