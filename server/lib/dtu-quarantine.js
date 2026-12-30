/**
 * A DTU tagged quarantine:* (e.g. quarantine:injection-review) is never
 * public or listed to anyone but its user owner (and server-internal callers).
 * Tag spelling is normalised (trim, case, zero-width, NFKD/homoglyph
 * fold) so a padded or lookalike tag cannot slip past the gate. Tags
 * UNION across every home (top-level, meta, and any candidate-merged
 * list): an empty tags:[] in one home must never shadow a quarantine
 * tag in another. Every tag shape writers use is walked: strings,
 * nested arrays, {tag:"..."} objects, {tags:[...]} objects, and
 * JSON-string tag lists.
 */
const _HOMOGLYPH = {
  "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0441": "c",
  "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s",
};
const _NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":",
  sol: "/", period: ".", comma: ",", excl: "!", hyphen: "-",
  lowbar: "_", verbar: "|", commat: "@", tab: "\t", newline: "\n",
  quest: "?", semi: ";", lpar: "(", rpar: ")", lsqb: "[", rsqb: "]",
  lcub: "{", rcub: "}", num: "#", percnt: "%", plus: "+",
  equals: "=", ast: "*", dollar: "$", hat: "^", grave: "`",
  tilde: "~", bsol: "\\", space: " ",
};
const _decodeTag = (t) => {
  // Entity/percent spellings decode first, iterated so
  // double-encoded forms (&amp;#113;, &#38;#113;, %71, %2571)
  // and named entities (&Tab;, &colon;, &excl;, &amp;colon;)
  // land on the plain spelling — parity with candidate tag
  // folding, so isQuarantined agrees on every home.
  let out = t;
  for (let round = 0; round < 4; round++) {
    const next = out
      .replace(/&#(?:x([0-9a-fA-F]+)|([0-9]+));?/gi, (_, hex, dec) => {
        const cp = hex ? parseInt(hex, 16) : parseInt(dec, 10);
        return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      })
      .replace(/&([A-Za-z][A-Za-z0-9]{1,10});/g, (m, name) =>
        _NAMED_ENTITIES[name.toLowerCase()] ?? m)
      .replace(/\\u([0-9a-fA-F]{4})/g,
        (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/%([0-9a-fA-F]{2})/g,
        (_, h) => String.fromCharCode(parseInt(h, 16)));
    if (next === out) break;
    out = next;
  }
  return out;
};
// Quarantine boundary, parity with candidate tag folding: the
// word (letters may be split by separator padding) followed by
// a tag-internal separator (: ; / | = space dash dot etc,
// entity spellings decoded: &semi; &sol; &colon;) and a reason
// token. The word is anchored: a letter glued before it
// (prequarantine:x, notquarantine:x) or a word joined by one
// weak separator (pre-quarantine:x, a quarantine:x) is a legit
// prefixed compound, never a quarantine tag; structural or
// strong-separator context (["quarantine:x"], tags: quarantine:x,
// - quarantine:x) still governs. Legit quarantined:x /
// quarantinex:x and a bare quarantine tag with no reason are
// NOT quarantine tags. Structural delimiters (quotes/commas/
// brackets) alone never supply the separator, so a bare
// quarantine beside another tag stays legit at any size.
// A zone compound (quarantine-zone, quarantine-zone-x,
// quarantine-zone-1) is a legit place label, never a reason.
// A bracket/quote reason after the word or after a zone
// chain (quarantine-zone-x [reason], quarantine-zone_x [],
// quarantine [zone] [reason]), an empty bracket/quote pair
// (blanked reason slot), and a bracketed plural
// (quarantine [zones] — only exact singular [zone] is a
// place label) all govern. A bracketed zone chain followed
// by a second bracket group — [zone-x][reason],
// [zone][zone], [zone-x][] — governs too: the second group
// is the reason slot whatever it holds. Bare zone compounds
// and a bracketed zone/zone-chain alone stay legit. Parity
// with candidate tag folding in dtu-read-access.js.
const _QUARANTINE_RE = (() => {
  // Parity with dtu-read-access: \\u0007 whitespace, \\u0003
  // weak sep, \\u0002 strong sep (: ; / | =). Bracket/quote/
  // angle zone chains with slash/colon/strong separators or
  // a bare reason govern; bare zone / trailing sep legit.
  const pad = "[\\u0001\\u0002\\u0003\\u0007]*";
  const sep = `${pad}[\\u0002\\u0003\\u0007]${pad}`;
  const weakSep = "[\\u0001]*[\\u0003\\u0007][\\u0001\\u0003\\u0007]*";
  const strongSep = "[\\u0001\\u0003\\u0007]*\\u0002[\\u0001\\u0002\\u0003\\u0007]*";
  const chain = `(?:${sep}zones?(?![a-z0-9])(?:${weakSep}[a-z0-9]+)*)?`;
  const chainRequired =
    `(?:${sep}zones?(?![a-z0-9])(?:${weakSep}[a-z0-9]+)*)`;
  const br = "[\\u0005\\u0006]";
  const bracketSeq =
    `(?:${pad}${br}+[\\u0001\\u0003\\u0007]*`
    + `(?:${br}|(?!zone(?![a-z0-9]))[a-z0-9])`
    + `|${pad}${br}+[\\u0001\\u0003\\u0007]*zone(?![a-z0-9])`
    + `(?:${sep}[a-z0-9]+)*[\\u0001\\u0003\\u0007]*${br}+`
    + `(?:${pad}${br}+[\\u0001\\u0003\\u0007]*(?:${br}|[a-z0-9])`
    + `|(?:${strongSep}|[\\u0001]*\\u0007[\\u0001\\u0007]*)[a-z0-9]))`;
  return new RegExp(
    "(?<![a-z0-9])(?<![a-z0-9][\\u0003\\u0007])"
    + "q[\\u0001\\u0002\\u0003\\u0007]*u[\\u0001\\u0002\\u0003\\u0007]*a[\\u0001\\u0002\\u0003\\u0007]*"
    + "r[\\u0001\\u0002\\u0003\\u0007]*a[\\u0001\\u0002\\u0003\\u0007]*n[\\u0001\\u0002\\u0003\\u0007]*"
    + "t[\\u0001\\u0002\\u0003\\u0007]*i[\\u0001\\u0002\\u0003\\u0007]*n[\\u0001\\u0002\\u0003\\u0007]*"
    + "e(?![a-z0-9])"
    + "(?:" + chain + bracketSeq
    + "|" + chainRequired + strongSep + "[a-z0-9]"
    + "|" + strongSep + "(?!zones?(?![a-z0-9]))[a-z0-9]"
    + "|" + sep + "(?!zones?(?![a-z0-9]))[a-z0-9])");
})();
const _isQuarantineTag = (t) => {
  const marked = _decodeTag(t)
    .replace(/[\u200b-\u200d\ufeff\u2060\u00ad]/g, "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u0430-\u04ff]/g, (c) => _HOMOGLYPH[c] || c)
    .toLowerCase()
    .replace(/[:;/|=]+/g, "\u0002")
    .replace(/\s+/g, "\u0007")
    .replace(/[-._#@!?$%^&*+~\\]+/g, "\u0003")
    .replace(/[[\]{}()<>]/g, "\u0005")
    .replace(/["'`]/g, "\u0006")
    .replace(/[^a-z0-9\u0002\u0003\u0005\u0006\u0007]+/g, // eslint-disable-line no-control-regex
      "\u0001");
  return _QUARANTINE_RE.test(marked);
};

function _tagStrings(value, out, depth) {
  if (value == null || depth > 8) return out;
  if (typeof value === "string") {
    const t = value.trim();
    if (t.startsWith("[") || t.startsWith("{") || t.startsWith('"')) {
      try { return _tagStrings(JSON.parse(t), out, depth + 1); }
      catch { out.push(value); return out; }
    }
    if (t) out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const e of value) _tagStrings(e, out, depth + 1);
    return out;
  }
  if (typeof value === "object") {
    for (const v of Object.values(value)) _tagStrings(v, out, depth + 1);
  }
  return out;
}

export function isQuarantined(d) {
  const lists = [d?.tags, d?.meta?.tags, d?.meta?.meta?.tags];
  for (const tags of lists) {
    const strings = _tagStrings(tags, [], 0);
    if (strings.some((t) => _isQuarantineTag(t))) return true;
  }
  return false;
}
