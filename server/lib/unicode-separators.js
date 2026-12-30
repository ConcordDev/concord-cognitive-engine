// Shared separator/invisible alphabets, derived from Unicode
// general categories instead of hand-maintained range lists:
// separators are punctuation (P), symbols (S), modifier
// letters (Lm), private use (Co) and noncharacters;
// invisibles are marks (M) and format chars (Cf). The legacy
// ranges below stay unioned in (enclosed/number forms,
// letterlike symbols, controls, unicode spaces and the
// combining ranges the old lists carried) so no previously
// governed spelling regresses. BMP categories ride in a
// character-class string; astral categories ride as a
// surrogate-pair alternation beside the class, matching the
// non-u regexes both consumers build. Private use and
// noncharacters are added by definition across all planes;
// the category scan covers the BMP, plane 1 (where every
// assigned P/S/Lm/M/Cf code point lives) and the tags /
// variation-selector supplement plane.
const _SEP_OLD = String.raw`\u00a2-\u00a8\u00aa\u00af\u00b2-\u00b5\u00b8-\u00ba\u00bf\u058f\u060b\u09f2-\u09f3\u0af1\u0bf9\u0e3f\u00a9\u00ab\u00ac\u00ae\u00b0\u00b1\u00b6\u00b7\u00bb\u00bc-\u00be\u00d7\u00f7\u2010-\u2017\u2020-\u2027\u2030-\u205e\u20a0-\u20bf\u2100-\u214f\u2150-\u218f\u2190-\u21ff\u2200-\u22ff\u2300-\u23ff\u2400-\u245f\u2460-\u24ff\u2500-\u257f\u2580-\u259f\u25a0-\u25ff\u2600-\u27bf\u27c0-\u27ef\u27f0-\u27ff\u2900-\u297f\u2980-\u29ff\u2a00-\u2aff\u2b00-\u2bff\u2e00-\u2e7f\u3001-\u303f\u30a0\u30fb\u3200-\u32ff\u3300-\u33ff\ufe50-\ufe6f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\uffe0-\uffef`;
const _SEP_CHAN_OLD = String.raw`\u00a2-\u00a8\u00aa\u00af\u00b4-\u00b5\u00b8\u00ba\u00bf\u058f\u060b\u09f2-\u09f3\u0af1\u0bf9\u0e3f\u00a9\u00ab\u00ac\u00ae\u00b0\u00b1\u00b6\u00b7\u00bb\u00bc-\u00be\u00d7\u00f7\u2010-\u2017\u2020-\u2027\u2030-\u205e\u20a0-\u20bf\u2100-\u214f\u2150-\u218f\u2190-\u21ff\u2200-\u22ff\u2300-\u23ff\u2400-\u245f\u249c-\u24e9\u24eb-\u24f4\u2500-\u257f\u2580-\u259f\u25a0-\u25ff\u2600-\u27bf\u27c0-\u27ef\u27f0-\u27ff\u2900-\u297f\u2980-\u29ff\u2a00-\u2aff\u2b00-\u2bff\u2e00-\u2e7f\u3001-\u3007\u3012-\u3013\u301c-\u303f\u30a0\u30fb\u3200-\u32ff\u3300-\u33ff\ufe50-\ufe6f\uff01-\uff07\uff0a-\uff0f\uff1a-\uff20\uff3c\uff3e-\uff40\uff5c\uff5e-\uff65\uffe0-\uffef`;
const _INV_OLD = String.raw`\u0000-\u001f\u007f-\u009f\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028\u2029\u202a-\u202e\u202f\u205f\u2060-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffd\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed\u0711\u0730-\u074a\u07a6-\u07b0\u07eb-\u07f3\u07fd\u0816-\u082d\u0859-\u085b\u08d3-\u08e1\u08ff\u0900-\u0902\u093a\u093c\u0941-\u0948\u094d\u0951-\u0957\u0962\u0963\u0981\u09bc\u09c1-\u09c4\u09cd\u09e2\u09e3\u0a01\u0a02\u0a3c\u0a41\u0a42\u0a47\u0a48\u0a4b-\u0a4d\u0a51\u0a70\u0a71\u0a75\u0a81\u0a82\u0abc\u0ac1-\u0ac5\u0ac7\u0ac8\u0acd\u0ae2\u0ae3\u0b01\u0b3c\u0b3f\u0b41-\u0b44\u0b4d\u0b56\u0b62\u0b63\u0b82\u0bc0\u0bcd\u0c00\u0c3e-\u0c40\u0c46-\u0c48\u0c4a-\u0c4d\u0c55\u0c56\u0c62\u0c63\u0c81\u0cbc\u0cbf\u0cc6\u0ccc\u0ccd\u0ce2\u0ce3\u0d00\u0d01\u0d41-\u0d44\u0d4d\u0d62\u0d63\u0dca\u0dd2-\u0dd4\u0dd6\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0eb1\u0eb4-\u0eb9\u0ebb\u0ebc\u0ec8-\u0ecd\u0f18\u0f19\u0f35\u0f37\u0f39\u0f71-\u0f7e\u0f80-\u0f84\u0f86\u0f87\u0f8d-\u0fcd\u0fce-\u0fda\u0fdb-\u0fff\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20f0\ufe20-\ufe2f`;
// Ligatures/presentation forms split governed tokens exactly
// like modifier letters (vis<ligature>ibility, blank mids).
const _LIGATURES = String.raw`\ufb00-\ufb06`;
const _esc = (cp) => "\\u" + cp.toString(16).padStart(4, "0");
const _ALL_CODEPOINTS = (() => {
  let all = "";
  const chunk = [];
  const push = (cp) => {
    chunk.push(cp);
    if (chunk.length === 65536) {
      all += String.fromCodePoint(...chunk);
      chunk.length = 0;
    }
  };
  // ASCII punctuation stays explicit in each consumer's
  // pattern (colon/comma/apostrophe are sentence syntax,
  // not strong separators); categories govern from U+0080.
  for (let cp = 0x80; cp <= 0x1ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    push(cp);
  }
  for (let cp = 0xe0000; cp <= 0xe0fff; cp++) push(cp);
  if (chunk.length) all += String.fromCodePoint(...chunk);
  return all;
})();
function _categoryRanges(re) {
  // One native scan over a materialised code-point string;
  // ranges come back merged, BMP and astral together.
  const all = _ALL_CODEPOINTS;
  const ranges = [];
  let start = -1;
  let prev = -2;
  for (const m of all.matchAll(re)) {
    const cp = m[0].codePointAt(0);
    if (cp !== prev + 1) {
      if (start >= 0) ranges.push([start, prev]);
      start = cp;
    }
    prev = cp;
  }
  if (start >= 0) ranges.push([start, prev]);
  return ranges;
}
function _bmpClass(ranges) {
  return ranges.filter(([, b]) => b <= 0xffff)
    .map(([a, b]) => (a === b ? _esc(a) : `${_esc(a)}-${_esc(b)}`))
    .join("");
}
function _astralAlt(ranges) {
  // Merge overlapping ranges first: a code point matched
  // by two alternation branches partitions a long run
  // exponentially in every separator-run regex.
  const merged = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  const parts = [];
  for (const [a, b] of merged) {
    if (b <= 0xffff) continue;
    let cp = Math.max(a, 0x10000);
    while (cp <= b) {
      const blockEnd = Math.min(b, ((cp - 0x10000) | 0x3ff) + 0x10000);
      const high = 0xd800 + ((cp - 0x10000) >> 10);
      const lowA = 0xdc00 + ((cp - 0x10000) & 0x3ff);
      const lowB = 0xdc00 + ((blockEnd - 0x10000) & 0x3ff);
      // Merge a run of whole high-surrogate blocks into one
      // class pair (private-use planes collapse to one part).
      if (lowA === 0xdc00 && lowB === 0xdfff) {
        let end = blockEnd;
        while (end + 0x400 <= b) end += 0x400;
        const highB = 0xd800 + ((end - 0x10000) >> 10);
        parts.push(high === highB
          ? `${_esc(high)}[\\udc00-\\udfff]`
          : `[${_esc(high)}-${_esc(highB)}][\\udc00-\\udfff]`);
        cp = end + 1;
      } else {
        parts.push(lowA === lowB
          ? `${_esc(high)}${_esc(lowA)}`
          : `${_esc(high)}[${_esc(lowA)}-${_esc(lowB)}]`);
        cp = blockEnd + 1;
      }
    }
  }
  return parts.join("|");
}
const _sepRanges = _categoryRanges(/[\p{P}\p{S}\p{Lm}]/gu);
const _invRanges = _categoryRanges(/[\p{M}\p{Cf}]/gu);
// Private use (Co) and noncharacters, by definition, all planes.
const _coNonchar = [
  [0xe000, 0xf8ff], [0xfdd0, 0xfdef], [0xfffe, 0xffff],
  [0xf0000, 0xffffd], [0x100000, 0x10fffd],
  ...Array.from({ length: 16 }, (_, i) => {
    const plane = (i + 1) << 16;
    return [plane | 0xfffe, plane | 0xffff];
  }),
];
// ASCII punctuation, escaped for a character class:
// punctuation generally is a separator (subkey and
// split-marker forms), not only the legacy subset each
// consumer used to list by hand.
export const ASCII_PUNCT = String.raw`!"#$%&'()*+,\-./:;<=>?@\[\\\]^_` + "`" + String.raw`{|}~`;
export const SEP_OLD_RANGES = _SEP_OLD;
export const SEP_RANGES = _SEP_OLD + _LIGATURES
  + _bmpClass(_sepRanges) + _bmpClass(_coNonchar);
export const SEP_RANGES_CHAN = _SEP_CHAN_OLD + _LIGATURES
  + _bmpClass(_sepRanges) + _bmpClass(_coNonchar);
export const INV_RANGES = _INV_OLD + _bmpClass(_invRanges);
// Pictograph planes stay separators whole (legacy shape);
// category astral ranges and private-use/noncharacter planes
// ride beside them.
export const SEP_SURR = _astralAlt([
  ..._sepRanges, ..._coNonchar,
  [0x1f000, 0x1fbff], // pictograph planes (legacy)
  [0x1d360, 0x1d371], // counting-rod numerals
]);
export const INV_SURR = _astralAlt([
  ..._invRanges,
  [0xe0000, 0xe0def], // tags + variation-selector supplement
  [0x1d165, 0x1d17a], // musical format chars (legacy)
]);
// BMP invisible characters as a list, for blank-run scans
// that walk code units instead of regex classes.
export const INV_BMP_CHARS = _invRanges
  .filter(([, b]) => b <= 0xffff)
  .flatMap(([a, b]) => Array.from(
    { length: b - a + 1 }, (_, i) => String.fromCharCode(a + i)));
