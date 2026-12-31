/**
 * By-id DTU read gate.
 *
 * This is the private/user-scoped half of `userVisibleDTUs` in server.js
 * (the filter GET /api/dtus already applies). By-id reads must use the same
 * predicate: a DTU with privacy private/followers-only, scope "user", or
 * visibility "private" is readable only by its owner.
 *
 * Not `canViewDtu` (lib/federation.js). That helper also denies legacy
 * unscoped DTUs the anonymous list still returns, and it grants an
 * admin/owner/founder/sovereign bypass the list does not. Wiring it here
 * would change what public and null-visibility DTUs return.
 *
 * Followers-only matches the list: owner-only. There is no followers-graph
 * check on the list, so by-id reads do not invent one.
 *
 * Server-internal callers (ctx.internal / actor.internal, the makeInternalCtx
 * stamp) bypass this gate. An HTTP request never carries that stamp.
 *
 * Fail-closed extraction (re-audit 4): a marker home that cannot be
 * extracted exactly — malformed/truncated/comment/single-quote JSON,
 * BOM/VT/FF/NBSP/ZWSP prefixes, array/string top-level, nesting past
 * the cap, oversize blobs — is a restrictive marker, never "no
 * markers". Duplicate JSON keys union most-restrictively (SQLite
 * json_extract reads the first duplicate, JSON.parse the last, so
 * neither alone is safe); duplicate divergent owner/creator keys
 * poison ownership for both claimants. SQL scan projection is an
 * approximation for filtering; every scan-visible candidate is
 * re-verified from its raw blobs (bounded fetch) before serving, so
 * SQL and JS candidate semantics agree.
 */
import { isQuarantined } from "./dtu-quarantine.js";
import { createHash } from "node:crypto";
import {
  SEP_RANGES as _SEP_RANGES, INV_RANGES as _INV_RANGES,
  SEP_SURR as _SEP_SURR, INV_SURR as _INV_SURR,
  SEP_OLD_RANGES as _SEP_OLD_RANGES,
  ASCII_PUNCT as _ASCII_PUNCT,
  INV_BMP_CHARS as _INV_CATEGORY_CHARS,
} from "./unicode-separators.js";

// DTU kinds that hold a user's own work and are private unless published.
const PRIVATE_BY_DEFAULT_KINDS = new Set(["codesnippet", "codesnapshotbundle"]);

// ── Marker normalisation ─────────────────────────────────────────────
// Writers disagree on casing/spacing and occasionally on type. Every
// visibility marker is normalised the same way on every surface:
// zero-width characters stripped, NFKD-folded (fullwidth forms),
// homoglyph-folded (Cyrillic/Greek lookalikes), trimmed, lowercased,
// "_" / whitespace runs folded to "-". Empty string is ABSENT, never
// a value. Arrays are flattened and the MOST-RESTRICTIVE element
// wins. A non-string scalar/object marker is restrictive — type
// confusion must never read as "public".
// Every invisible/format char writers can pad or split a marker
// with: ZWSP/ZWNJ/ZWJ, BOM, word joiner + invisible operators
// (U+2060–2064), soft hyphen, Mongolian vowel separator (U+180E),
// Arabic letter mark, variation selectors (incl. U+FE0F), CGJ,
// Hangul fillers, Khmer inherent vowels, braille blank.
// Shared separator/invisible alphabets (parity with
// mcp-public-tools): dingbat/math/currency/geometric/
// control-picture/enclosed/technical symbols segment a
// marker exactly like ASCII punctuation; controls, unicode
// spaces, combining/enclosing marks, object replacement and
// format controls are invisible pads/separators.
const _SURR_SEP = String.raw`${_INV_SURR}|${_SEP_SURR}`;
const _ZW = new RegExp(`[${_INV_RANGES}]|${_INV_SURR}`, "gu");
const _NONSTRING = "\u0000nonstring";
const _TRUNCATED = "\u0000truncated";
const _isTruncatedValue = (v) =>
  typeof v === "string" && (v.includes(_TRUNCATED) || v.length > 8192);
const _HOMOGLYPH = {
  "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0441": "c",
  "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s",
  "\u04bb": "h", "\u043a": "k", "\u043c": "m", "\u0442": "t", "\u0432": "b",
  "\u043d": "h", "\u03b1": "a", "\u03bf": "o", "\u03c1": "p", "\u03b5": "e",
  "\u03b9": "i", "\u03ba": "k", "\u03bd": "v", "\u03c4": "t", "\u03c7": "x",
  "\u0410": "a", "\u0412": "b", "\u0415": "e", "\u041a": "k", "\u041c": "m",
  "\u041d": "h", "\u041e": "o", "\u0420": "p", "\u0421": "c", "\u0422": "t",
  "\u0425": "x", "\u0406": "i", "\u0408": "j", "\u0405": "s", "\u04ba": "h",
  "\u0391": "a", "\u0392": "b", "\u0395": "e", "\u0397": "h", "\u0399": "i",
  "\u039a": "k", "\u039c": "m", "\u039d": "n", "\u039f": "o", "\u03a1": "p",
  "\u03a4": "t", "\u03a7": "x", "\u0396": "z", "\u03b2": "b", "\u03b7": "n",
  "\u03bc": "u", "\u03c9": "w", "\u0491": "r",
  "\u0433": "r", "\u0434": "d", "\u0437": "3", "\u043b": "n", "\u043f": "n",
  "\u0444": "o", "\u0446": "u", "\u0447": "4", "\u0448": "w", "\u0449": "w",
  "\u044a": "b", "\u044b": "b", "\u044c": "b", "\u044d": "e", "\u044e": "io",
  "\u044f": "r", "\u0451": "e", "\u0457": "i",
};
const _SMALLCAPS = {
  "\u1d00": "a", "\u0299": "b", "\u1d04": "c", "\u1d05": "d", "\u1d07": "e",
  "\ua730": "f", "\u0262": "g", "\u029c": "h", "\u026a": "i", "\u1d0a": "j",
  "\u1d0b": "k", "\u029f": "l", "\u1d0d": "m", "\u0274": "n", "\u1d0f": "o",
  "\u1d18": "p", "\u01eb": "q", "\u0280": "r", "\ua731": "s", "\u1d1b": "t",
  "\u1d1c": "u", "\u1d20": "v", "\u1d21": "w", "\u028f": "y", "\u1d22": "z",
};
// Shared digit-script fold (parity with mcp-public-tools):
// every decimal digit script (Arabic-Indic, Extended Arabic,
// Devanagari and the other Indic scripts, Thai, Tibetan,
// Myanmar, Khmer, Mongolian, fullwidth, math alphanumeric),
// superscript/subscript and circled/parenthesised/dotted
// digits land on ASCII 0-9, so a subkey, channel segment or
// marker token spelled in any digit script folds exactly
// like its ASCII spelling. NFKD already folds fullwidth/
// math/super/sub/circled-1; the table covers the rest.
const _DIGIT_ZEROS = [
  0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6,
  0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50,
  0x0ed0, 0x0f20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946,
  0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50,
  0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0,
  0xff10, 0x104a0, 0x10d30, 0x11066, 0x110f0, 0x11136,
  0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650, 0x116c0,
  0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0,
  0x11f50, 0x16a60, 0x16ac0, 0x16b50, 0x1d7ce, 0x1d7d8,
  0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1fbf0,
];
const _DIGIT_SPECIAL = new Map([
  [0x00b9, "1"], [0x00b2, "2"], [0x00b3, "3"],
  [0x2070, "0"], [0x2074, "4"], [0x2075, "5"], [0x2076, "6"],
  [0x2077, "7"], [0x2078, "8"], [0x2079, "9"],
  [0x2080, "0"], [0x2081, "1"], [0x2082, "2"], [0x2083, "3"],
  [0x2084, "4"], [0x2085, "5"], [0x2086, "6"], [0x2087, "7"],
  [0x2088, "8"], [0x2089, "9"],
  [0x24ea, "0"], [0x24ff, "0"],
]);
for (let d = 1; d <= 9; d++) {
  _DIGIT_SPECIAL.set(0x2460 + d - 1, String(d)); // circled
  _DIGIT_SPECIAL.set(0x2474 + d - 1, String(d)); // parenthesised
  _DIGIT_SPECIAL.set(0x2488 + d - 1, String(d)); // dotted
  _DIGIT_SPECIAL.set(0x24f5 + d - 1, String(d)); // double circled
}
const _DIGIT_HINT = /[\u00b2\u00b3\u00b9\u0660-\u06f9\u07c0-\u07c9\u0966-\u0def\u0e50-\u0ed9\u0f20-\u0f29\u1040-\u1099\u17e0-\u17e9\u1810-\u19d9\u1a80-\u1c59\ua620-\uabf9\uff10-\uff19\u2070-\u209f\u2460-\u24ff]|\u{104a0}-\u{10d39}|\u{11066}-\u{11f59}|\u{16a60}-\u{16b59}|\u{1d7ce}-\u{1d7ff}|\u{1e140}-\u{1e2f9}|\u{1fbf0}-\u{1fbf9}/u;
const _DIGIT_MAP = new Map(_DIGIT_SPECIAL);
for (const zero of _DIGIT_ZEROS) {
  for (let d = 0; d <= 9; d++) _DIGIT_MAP.set(zero + d, String(d));
}
function _foldDigitScripts(s) {
  if (!_DIGIT_HINT.test(s)) return s;
  // Map lookup per code point: a long digit-script token folds
  // in linear time, never zeros-table scan per character.
  let out = "";
  for (const ch of s) {
    const digit = _DIGIT_MAP.get(ch.codePointAt(0));
    out += digit === undefined ? ch : digit;
  }
  return out;
}
// Signed/numeric subkey folded spelling: {"+ 1":...},
// {"1e3":...}, {"+ .5":...}, {"[+ 1]":...}, digit-script
// {"١٢٣":...}, hex/binary/octal {"0x1F"/"0b101"/"0o17":...},
// word scalars {"Infinity"/"NaN"/"null"/"true"/"false":...},
// empty bracket {"[]":...} (folds empty) and exponent stubs
// {".e3"/"e3":...} all name the marker value exactly like
// type/kind/name. One predicate for source/machine/hard
// marker parity, every home and size.
const _SUBKEY_WORDS = new Set([
  "type", "kind", "name", "infinity", "inf", "nan", "null",
  "true", "false", "undefined", "void", "none", "nil",
  "empty", "blank",
]);
// Word numbers/ordinals name the value exactly like digits:
// zero/one/two/.../twentyone/onehundred, first/second/.../
// twentyfirst, negativeone/minusone/plusone, half/dozen.
const _NUMBER_WORDS = [
  "zero", "one", "two", "three", "four", "five", "six",
  "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
  "eighteen", "nineteen", "twenty", "thirty", "forty",
  "fifty", "sixty", "seventy", "eighty", "ninety", "hundred",
  "thousand", "million", "billion", "trillion", "dozen",
  "half", "quarter", "point", "first", "second", "third", "fourth",
  "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth",
  "fifteenth", "sixteenth", "seventeenth", "eighteenth",
  "nineteenth", "twentieth", "thirtieth", "fortieth",
  "fiftieth", "sixtieth", "seventieth", "eightieth",
  "ninetieth", "hundredth", "thousandth", "millionth",
  // Oh/nought zero spellings and fraction plurals:
  // oh, onepointoh, ohpointfive, threequarters, twothirds,
  // fiveeighths name the value exactly like zero/onepointfive.
  "oh", "nought", "quarters", "thirds", "fourths", "fifths",
  "sixths", "sevenths", "eighths", "ninths", "tenths",
  "halves", "dozens", "score", "scores",
  // Alpha/group/ordinal tranche: bakersdozen, gross, pair,
  // trio, doubleoh, zeroth, firstly name the value exactly
  // like dozen/dozenandahalf/onepointoh/first.
  "bakersdozen", "gross", "pair", "trio", "duo", "quartet",
  "quintet", "sextet", "septet", "octet", "nonet", "dectet",
  "couple", "brace", "singleton", "zeroth", "firstly",
  "secondly", "thirdly", "fourthly", "fifthly", "sixthly",
  "seventhly", "eighthly", "ninthly", "tenthly", "once",
  "twice", "thrice", "single", "double", "triple",
  "quadruple", "quintuple", "sextuple", "septuple",
  "octuple", "nonuple", "decuple", "aught", "googol",
  "myriad", "halfgross", "greatgross", "dozenandahalf",
  "oneandahalf", "twoandahalf", "threeandahalf",
  "fourandahalf", "fiveandahalf",
];
const _NUMBER_WORD_SET = new Set(_NUMBER_WORDS);
const _isWordNumberFolded = (folded) => {
  let rest = folded || "";
  for (const prefix of ["negative", "minus", "plus"]) {
    if (rest.startsWith(prefix) && rest.length > prefix.length) {
      rest = rest.slice(prefix.length);
      break;
    }
  }
  if (!rest || rest.length > 48) return false;
  const reachable = new Array(rest.length + 1).fill(false);
  reachable[0] = true;
  for (let at = 0; at < rest.length; at++) {
    if (!reachable[at]) continue;
    for (let end = at + 2; end <= rest.length; end++) {
      if (_NUMBER_WORD_SET.has(rest.slice(at, end))) {
        reachable[end] = true;
      }
    }
  }
  return reachable[rest.length];
};
// Malformed numeric spellings name the value too: 0x / 0b2 /
// 0o8 / 0xzz (radix prefix with missing/invalid digits), 1e /
// e (exponent stub), 1st/2nd/3rd/4th ordinals, inf/undefined
// word scalars above. Any alpha word (note/comment/alpha/
// foo) names the value too: alpha1-3 already governed, a
// 4-letter cutoff had no semantic basis.
// Indexed/mixed slots name it too: a1 / aa1 / x1 (letter+
// digit), 1a / 12a / 1a1 (digit+letter), 00x1 / 000b1
// (zero-padded radix), roman numerals i/v/x/l/c/d/m, iv,
// xiv, mcmxcix (canonical, plus malformed repeats iiii/vv),
// and word decimals onepointfive / pointfive ("point" is a
// number word above, so segmentation covers them).
const _ROMAN_RE = /^m*(?:cm|cd|d{0,2}c{0,4})(?:xc|xl|l{0,2}x{0,4})(?:ix|iv|v{0,2}i{0,4})$/;
const _isRomanFolded = (folded) =>
  !!folded && folded.length <= 32 && _ROMAN_RE.test(folded);
const _isNumericSubkeyFolded = (folded) =>
  folded === ""
  // Alpha slots of any length (a/abc/abcd/note/alpha/foo)
  // and malformed roman il/ic/vx/xm/iix name the value
  // exactly like a1/iv.
  || /^[a-z]+$/.test(folded || "")
  || (/^[ivxlcdm]+$/.test(folded || "") && folded.length <= 64)
  || /^[0-9]+(?:e[0-9]*)?$/.test(folded || "")
  || /^e[0-9]*$/.test(folded || "")
  || /^0[xbo][0-9a-z]*$/.test(folded || "")
  || /^[0-9]+(?:st|nd|rd|th)$/.test(folded || "")
  || (/^[a-z0-9]+$/.test(folded || "")
    && /[a-z]/.test(folded) && /[0-9]/.test(folded))
  || _isRomanFolded(folded)
  || _isWordNumberFolded(folded);
// One subkey alternation for every prose regex, so prose and
// JSON recognise exactly the same spellings.
const _SUBKEY_ALT = "(?:type|kind|name|undefined|infinity|inf"
  + "|nan|null|true|false|void|none|nil|empty|blank"
  + "|(?:negative|minus|plus)?(?:"
  + _NUMBER_WORDS.join("|") + ")+"
  + "|0[xXbBoO][0-9a-zA-Z_]*"
  + "|[a-zA-Z]+[0-9][a-zA-Z0-9_]*"
  + "|[0-9]+[a-zA-Z][a-zA-Z0-9_]*"
  + "|(?=[ivxlcdmIVXLCDM])[mM]*(?:[cC][mM]|[cC][dD]|[dD]{0,2}[cC]{0,4})"
  + "(?:[xX][cC]|[xX][lL]|[lL]{0,2}[xX]{0,4})"
  + "(?:[iI][xX]|[iI][vV]|[vV]{0,2}[iI]{0,4})"
  + "|[ivxlcdmIVXLCDM]{2,64}"
  + "|[a-zA-Z]+"
  + "|[0-9][0-9_]*(?:st|nd|rd|th)"
  + "|[0-9][0-9_]*(?:\\.[0-9_]*)?(?:[eE][+-]?[0-9_]*)?"
  + "|\\.[0-9_]+(?:[eE][+-]?[0-9_]*)?"
  + "|\\.?[eE][0-9_]*"
  + "|[\\u0660-\\u06f9\\u0966-\\u0def\\uff10-\\uff19]+)";
// Cached hot-path patterns (prose scan compiles once).

const _RE_SIGNED_SEG = new RegExp( String.raw`^(?:[+-＋－\u2212][ \t]*){1,3}${_SUBKEY_ALT}(?=[ \t]*\|)`, "i");
const _RE_PAREN_SUBKEY = new RegExp(String.raw`^\(+[ \t]*(?:[+-＋－\u2212][ \t]*){0,3}${_SUBKEY_ALT}[ \t]*\)+`, "i");
const _RE_GLUED_MARKER = new RegExp(String.raw`^(visibility|scope|status|privacy|source|machine(?:_kind|kind)?|tags|federation(?:_tier|tier)?|meta|owner(?:_id|id)?|author(?:_id|id)?|creator(?:_id|id)?|user(?:_id|id)?)((?:\[+[^\]]{0,8192}\]+|\{+[^}]{0,8192}\}+|［+[^］]{0,8192}］+|｛+[^｝]{0,8192}｝+|\(+[ \t]*(?:[+-＋－\u2212][ \t]*){0,3}${_SUBKEY_ALT}[ \t]*\)+))?((?:[:=：＝/_ .+#\\%^&$!?@;~◦¦⟪⟫❘★☆◆◇■□▲△▼▽✦✧⏎\u00a4\u00a7\u00b6\u2020\u2021\u2022\u00b7\u00a9\u00ae\u2122\u00b0\u2030-\u205e\u00ab\u00bb\u00ac\u00b1\u00d7\u00f7\u2016\u2023-\u2027\u034f\u061c\u180b-\u180f\ufeff\ufff0-\ufffb\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\u115f\u1160\u17b4\u17b5\u2800\uffa0` + _SEP_RANGES + _INV_RANGES + String.raw`-]|${_SURR_SEP}|(?:[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff]))+)(.*)$`, "i");
const _RE_SUBKEY_SEP = new RegExp(String.raw`^${_SUBKEY_ALT}[:=/_ .+#\\%^&$!?@;~◦¦⟪⟫❘★\u00a4\u00a7\u00b6\u2020\u2021\u2022\u00b7\u00a9\u00ae\u2122\u00b0\u2030-\u205e\u00ab\u00bb\u00ac\u00b1\u00d7\u00f7\u2016\u2023-\u2027\u034f\u061c\u180b-\u180f\ufeff\ufff0-\ufffb\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\u115f\u1160\u17b4\u17b5\u2800\uffa0` + _SEP_RANGES + _INV_RANGES + String.raw`-]`, "i");
const _RE_SUBKEY_EQ = new RegExp(String.raw`^${_SUBKEY_ALT}[:=](.+)$`, "i");
const _RE_HY_KEY = new RegExp(String.raw`^([A-Za-z]+)(?:[-_./+~#@;,\\%^*!?$&◦¦⟪⟫❘★☆◆◇■□▲△▼▽✦✧⏎\u00a4\u00a7\u00b6\u2020\u2021\u2022\u00b7\u00a9\u00ae\u2122\u00b0\u2030-\u205e\u00ab\u00bb\u00ac\u00b1\u00d7\u00f7\u2016\u2023-\u2027\u034f\u061c\u180b-\u180f\ufeff\ufff0-\ufffb\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\u115f\u1160\u17b4\u17b5\u2800\uffa0` + _SEP_RANGES + _INV_RANGES + String.raw`]|${_SURR_SEP})(.+)$`);
const _RE_BRACKET_SUBKEY = new RegExp( String.raw`^[._/-][ \t]*["']?(?:[+-＋－\u2212][ \t]*){0,3}${_SUBKEY_ALT}["']?(?:\b|(?=[\s:=：＝]))[ \t]*(?:[:=：＝][ \t]*)?`, "i");
const _RE_DOUBLED_SEP = new RegExp(String.raw`^(?:[ \t]*[~;,:=([{<>'"\u0060*>)\\}|#/%^&$!?@+_\].◦¦⟪⟫❘★☆◆◇■□▲△▼▽✦✧⏎\u00a4\u00a7\u00b6\u2020\u2021\u2022\u00b7\u00a9\u00ae\u2122\u00b0\u2030-\u205e\u00ab\u00bb\u00ac\u00b1\u00d7\u00f7\u2016\u2023-\u2027\u034f\u061c\u180b-\u180f\ufeff\ufff0-\ufffb\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\u115f\u1160\u17b4\u17b5\u2800\uffa0` + _SEP_RANGES + _INV_RANGES + String.raw`-]{1,4}){2,6}[ \t]*(?=[A-Za-z0-9])`);
const _RE_GLUED_SEP = new RegExp(String.raw`^(?:[~;,([{<>'"\u0060*_>)\]}|◦¦⟪⟫❘★☆◆◇■□▲△▼▽✦✧⏎\u00a4\u00a7\u00b6\u2020\u2021\u2022\u00b7\u00a9\u00ae\u2122\u00b0\u2030-\u205e\u00ab\u00bb\u00ac\u00b1\u00d7\u00f7\u2016\u2023-\u2027\u034f\u061c\u180b-\u180f\ufeff\ufff0-\ufffb\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\u115f\u1160\u17b4\u17b5\u2800\uffa0` + _SEP_RANGES + _INV_RANGES + String.raw`]|${_SURR_SEP})+(?=[A-Za-z0-9])`);

// Split-marker separator: punctuation generally (the
// shared ASCII punctuation alphabet, single or doubled/
// tripled run), unicode separator/invisible alphabets,
// accented letters (viséibility), and any astral
// character or emoji/flag-ZWJ sequence between marker
// letters (vis,ibility, vis--ibility, vis<flag>ibility)
// splits exactly like vis`ibility.
const _SPLIT_SEP = String.raw`(?:[${_ASCII_PUNCT}${_SEP_RANGES}${_INV_RANGES}\u00c0-\u024f]|[\ud800-\udbff][\udc00-\udfff])+`;
const _RE_SPLIT_KEY = new RegExp(
  String.raw`^[A-Za-z]+(?:${_SPLIT_SEP}[A-Za-z]+)+`);
const _RE_SPLIT_SCAN = new RegExp(
  String.raw`(?<![A-Za-z])[A-Za-z]{1,16}(?:${_SPLIT_SEP}[A-Za-z]{1,16}){1,15}`,
  "g");
const _PROSE_M = String.raw`(?:visibility|scope|status|privacy|source|machine(?:_kind|kind)?|federation(?:_tier)?)`;
const _PROSE_V = String.raw`(?:public|private|global|personal|local|internal|hidden|open|closed|published|draft|active|live|visible|marketplace|syncedglobal|system|user|code|node|codesnippet|personalworld|localworld)`;
// Subkey token: any-script letter word (Greek, CJK, accented),
// digit-start slot (1a), symbol-prefixed slot (%note, ~note,
// !note, &note, *note, +note), quoted/bracketed slot
// ("note", [note], (note), {note}, <note>), emoji-prefixed/
// suffixed or emoji-only slot and dotted/slashed compounds
// name the value exactly like an ASCII alpha subkey. The
// phrase is uncapped (17+ words govern); each token is
// length-bounded and the phrase backtracks one token at a
// time, so the scan stays linear in the phrase length.
const _PROSE_TOK_CORE = String.raw`(?:[\p{L}_][\p{L}\p{N}_-]{0,63}|[0-9][\p{L}\p{N}_-]{0,63})`;
const _PROSE_TOK = String.raw`(?:(?:[${_ASCII_PUNCT}]|[\u{10000}-\u{10ffff}]){0,4}${_PROSE_TOK_CORE}(?:[${_ASCII_PUNCT}]|[\u{10000}-\u{10ffff}]){0,4}|(?:[\u{10000}-\u{10ffff}]){1,4})(?:[./](?:[${_ASCII_PUNCT}]{0,4}${_PROSE_TOK_CORE}[${_ASCII_PUNCT}]{0,4})){0,8}`;
const _PROSE_PHRASE = `${_PROSE_TOK}(?:[ \t]+${_PROSE_TOK})*`;
// Separator runs govern punctuation generally, single,
// doubled, tripled or mixed, exactly like the legacy
// ---, //, ::, ==, ||, >>, << forms between marker, subkey
// phrase and value, forward and reverse (private ~ note ~
// visibility, private ; ; note ; ; visibility). The run
// alphabet is the shared ASCII punctuation + unicode
// separator/invisible alphabets; a bare space run is the
// weak form. Arrow spellings are punctuation runs already.
const _PROSE_SEP_RUN = String.raw`(?:[${_ASCII_PUNCT}${_SEP_RANGES}${_INV_RANGES}]|[\u{10000}-\u{10ffff}])(?:[ \t]*(?:[${_ASCII_PUNCT}${_SEP_RANGES}${_INV_RANGES}]|[\u{10000}-\u{10ffff}]))*`;
const _PROSE_SEP1 = String.raw`(?:[ \t]+|[ \t]*${_PROSE_SEP_RUN}[ \t]*)`;
const _PROSE_SEP2 = String.raw`(?:[ \t]*${_PROSE_SEP_RUN}[ \t]*|[ \t]+)`;
const _RE_PROSE_SUBKEY = [
  new RegExp(String.raw`\b(${_PROSE_M})${_PROSE_SEP1}(${_PROSE_PHRASE})[ \t]*[:=][ \t]*([A-Za-z][A-Za-z0-9_-]*)`, "giu"),
  new RegExp(String.raw`\b(${_PROSE_M})${_PROSE_SEP1}(${_PROSE_PHRASE})${_PROSE_SEP2}(${_PROSE_V})\b`, "giu"),
];
const _RE_PROSE_REVERSE = new RegExp(
  String.raw`\b(${_PROSE_V})${_PROSE_SEP2}(${_PROSE_PHRASE})${_PROSE_SEP2}(${_PROSE_M})\b`, "giu");

const _isSubkeyFolded = (folded, selfKeys = []) =>
  folded != null
  && (_SUBKEY_WORDS.has(folded) || selfKeys.includes(folded)
    || _isNumericSubkeyFolded(folded));
// Marker value vocabulary never rides as a prose subkey:
// visibility[private] / visibility private is the value,
// while visibility[note]=private names it through note.
const _MARKER_VALUE_WORDS = new Set([
  "public", "private", "global", "personal", "local",
  "internal", "hidden", "open", "closed", "published",
  "draft", "active", "live", "visible", "marketplace",
  "syncedglobal", "system", "user", "code", "node",
  "codesnippet", "personalworld", "localworld", "quarantine",
]);
const _isProseSubkeyFolded = (folded) =>
  !_MARKER_VALUE_WORDS.has(folded) && _isSubkeyFolded(folded);
export function foldHomoglyphs(s) {
  // Modifier letters and ligatures are separators, never
  // letters: strip them before NFKD can fold them into
  // a/h/ff inside a marker token (vis<modifier>ibility).
  return _foldDigitScripts(String(s)
    .replace(/\p{Lm}/gu, "")
    .replace(/[\ufb00-\ufb06]/g, "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\u0430-\u04ff\u0370-\u03ff]/g, (c) => _HOMOGLYPH[c] || c)
    .replace(/[\u1d00-\u1d22\u0299\u029c\u029f\u0262\u026a\u0274\u0280\u028f\u01eb\ua730\ua731]/g,
      (c) => _SMALLCAPS[c] || c));
}
/**
 * One folded marker token: NFKD/homoglyph/combining fold, every
 * unicode space, zero-width char and punctuation run removed, so
 * fullwidth / accented / "private." / spaced spellings land on the
 * canonical token. Shared by DTU markers, world status and tags.
 */
export function foldMarkerToken(v) {
  if (typeof v !== "string") return "";
  // Entity/escape/percent spellings decode first (priv&#97;te,
  // &amp;#112;rivate, %70rivate land on "private").
  const decoded = /[&\\%]/.test(v) ? _decodeEntityEscapes(v) : v;
  return foldHomoglyphs(decoded.replace(_ZW, ""))
    .toLowerCase().replace(/[^a-z0-9]+/g, "");
}
export function normalizeMarkerValues(v, out = []) {
  // Iterative flatten with a counted cap: a flood array past the
  // cap is a non-string (restrictive) marker, never silently
  // truncated to its first elements.
  const stack = [v];
  let count = 0;
  while (stack.length) {
    const cur = stack.pop();
    if (cur == null) continue;
    if (Array.isArray(cur)) {
      if (++count > 4096) { out.push(_NONSTRING); return out; }
      for (let i = cur.length - 1; i >= 0; i--) stack.push(cur[i]);
      continue;
    }
    if (++count > 4096) { out.push(_NONSTRING); return out; }
    if (typeof cur !== "string") { out.push(_NONSTRING); continue; }
    // A marker value past the decode cap (or carrying the
    // truncation sentinel) fails closed: the visible prefix can
    // never prove the whole value, padded or not.
    if (cur === _NONSTRING || cur.includes("\u0000")
        || _isTruncatedValue(cur)) { out.push(_NONSTRING); continue; }
    // Punctuation/invisible folding: u.s.e.r, pri-vate, hid_den,
    // pri<U+180E>vate and private<U+FE0F> land on the canonical
    // squashed token, same as foldMarkerToken.
    const n = foldMarkerToken(cur);
    if (n) out.push(n);
  }
  return out;
}
const _markers = (...vals) => vals.flatMap((v) => normalizeMarkerValues(v));

const PUBLISHED = new Set(["public", "published", "marketplace", "global", "syncedglobal", "open"]);
const SCOPE_NEUTRAL = new Set(["global", "syncedglobal", "open"]);
const SCOPE_PUBLISHED = new Set(["public", "published", "marketplace", "open"]);
const PRIVACY_NEUTRAL = new Set(["public", "global", "open", "published", "marketplace"]);
const FED_NEUTRAL = new Set(["global", "syncedglobal", "public", "published", "marketplace", "open"]);
// Structural restrictive vocabulary (squashed tokens): a status /
// scope / world token carrying one of these stems restricts even
// glued (private_world, privates, non-public, invite-only) —
// checked before any published spelling it may contain
// (unpublished). Legit public/active/published/open are exact.
const _RESTRICTIVE_STEMS = [
  "private", "hidden", "secret", "restricted", "unpublished",
  "nonpublic", "inviteonly", "personal", "confidential", "locked",
  "unlisted", "membersonly", "followersonly", "owneronly", "sealed",
  "draft", "archived", "deleted", "internal", "closed", "friends",
  "member", "invite", "password", "protected", "gated", "paywall",
  "premium", "subscriber", "registered", "admin", "staff",
  "authenticated", "login",
];
// Structural public allowlist: a status/scope/world token is
// public ONLY when it is a known public spelling (optionally
// world-suffixed/prefixed: public-world, open-world). Every
// other non-empty status/scope token — closed, friends, member,
// invite, password, protected, gated, paywall, premium,
// subscriber, registered, admin, staff, authenticated, login,
// or a wholly unknown value — is restrictive against a public
// marker elsewhere (most-restrictive wins).
const _PUBLIC_BASE = new Set([
  "public", "active", "live", "open", "published", "global",
  "visible", "marketplace", "syncedglobal",
]);
export function isPublicMarkerToken(token) {
  const t = foldMarkerToken(typeof token === "string" ? token : "");
  if (!t) return false;
  if (_PUBLIC_BASE.has(t)) return true;
  if (t.endsWith("world") && _PUBLIC_BASE.has(t.slice(0, -5))) return true;
  if (t.startsWith("world") && _PUBLIC_BASE.has(t.slice(5))) return true;
  return false;
}
export const PUBLIC_MARKER_TOKENS = Object.freeze([
  ..._PUBLIC_BASE,
  ...[..._PUBLIC_BASE].map((t) => t + "world"),
  ...[..._PUBLIC_BASE].map((t) => "world" + t),
]);
export function isRestrictiveMarkerToken(token) {
  const t = foldMarkerToken(typeof token === "string" ? token : "");
  if (!t) return false;
  return _RESTRICTIVE_STEMS.some((stem) => t.includes(stem));
}
// Hard-restrictive scopes hide even when a published marker rides
// along. Personal/local stay soft (published marker governs).
const SCOPE_HARD = new Set(["user", "internal", "private", "hidden"]);
// Personal/local scope stays soft (a published marker exempts
// it — published personal DTUs are legit); every other
// non-public scope token is hard against a public marker.
const _SCOPE_SOFT = new Set(["personal", "local", "personalworld", "localworld"]);
const _isHardScope = (v) => v === _NONSTRING
  || (!isPublicMarkerToken(v) && !_SCOPE_SOFT.has(v) && v !== "system");

/** Placeholder identities are not a person, in any casing/spacing/ZWSP. */
export function isPlaceholderUserId(id) {
  if (id == null) return true;
  if (typeof id !== "string" && typeof id !== "number") return true;
  const n = String(id).replace(_ZW, "").trim().toLowerCase();
  return !n || n === "anon" || n === "anonymous" || n === "guest";
}
/** A real requesting user id (trimmed), or null for placeholders. */
export function realRequesterId(id) {
  return isPlaceholderUserId(id) ? null : String(id).trim();
}

const _ownerClaim = (v) => (isPlaceholderUserId(v) ? null : String(v).trim());
const _claims = (...vals) => {
  const out = [];
  const seen = new Set();
  const stack = [...vals];
  let count = 0;
  while (stack.length && count <= 8192) {
    const cur = stack.pop();
    if (Array.isArray(cur)) {
      count += cur.length;
      for (let i = cur.length - 1; i >= 0; i--) stack.push(cur[i]);
      continue;
    }
    count++;
    const claim = _ownerClaim(cur);
    if (claim && !seen.has(claim)) { seen.add(claim); out.push(claim); }
  }
  return out;
};
const _isSystemClaim = (c) => typeof c === "string" && c.trim().toLowerCase() === "system";

// ── Candidate ────────────────────────────────────────────────────────
// One candidate shape for every surface. Marker/claim fields are
// arrays (every home merged); _pubVisibility/_pubScope hold only
// root/meta-chain values (a nested "public" never publishes, a
// nested "private" always restricts); _colCreator/_colOwner are the
// DB column claims (provenance the blob cannot forge); _invalid is
// an extraction failure; _poison is a duplicate divergent
// owner/creator key.
function _emptyCandidate() {
  return {
    _isCandidate: true,
    visibility: [], privacy: [], scope: [], federation_tier: [],
    _pubVisibility: [], _pubScope: [],
    source: [], machine: [], machine_kind: [], tags: [], meta: {},
    owner_id: [], owner_user_id: [], ownerId: [], author: [],
    authorId: [], userId: [], createdBy: [], creator_id: [],
    creatorId: [], creator: [], owner: [],
    _colCreator: undefined, _colOwner: undefined,
    _invalid: false, _poison: false, _metaHidden: false, _scanSuspect: 0, _workTokens: 0,
  };
}

// Fold a key for marker recognition: homoglyph/NFKD fold, strip
// zero-width, lowercase, separators (-, space, dot) to "_", trim "_".
// "Visibility", "visibility ", "owner-id", "visibilit\u200by" and
// fullwidth/Cyrillic spellings all land on the canonical name.
const _markerKeyCache = new Map();
// Canonical marker/owner/inner key names (squashed spelling).
const _CANONICAL_KEYS = new Set([
  "visibility", "privacy", "scope", "federationtier", "federation",
  "status", "tags", "source", "machine", "machinekind", "meta",
  "kind", "type", "name", "id", "username", "userid", "ownerid",
  "owneruserid", "author", "authorid", "authoruserid", "createdby",
  "createdbyid", "creator", "creatorid", "creatoruserid", "owner",
  // Underscore spellings stay distinct where claim semantics
  // distinguish them (canonical owner_id vs alias ownerId).
  "owner_id", "owner_user_id", "creator_id", "author_id",
  "user_id", "created_by", "federation_tier", "machine_kind",
]);
const _NS_PREFIXES = ["ns", "x", "data", "meta", "app", "sys"];
function _foldMarkerKey(k) {
  const raw = String(k);
  const cacheable = raw.length <= 128;
  let hit = cacheable ? _markerKeyCache.get(raw) : undefined;
  if (hit !== undefined) return hit;
  // Structural key fold: homoglyph/NFKD fold, combining marks,
  // format/bidi/tag/variation-selector invisibles stripped, and
  // EVERY non-alphanumeric pad/separator removed — so
  // "visibility!!!!", "vis!!!!ibility", "vis<U+202A>ibility",
  // "owner/id", "owner:id", "machine-kind" and fullwidth/
  // Cyrillic spellings all land on the canonical squashed name,
  // small and padded alike.
  // Entity/double-escaped marker letters decode before folding:
  // vis&#105;bility, foo\\u0021visibility, foo\\tvisibility and
  // foo%21visibility land on the canonical segment spelling.
  const decoded = /[&\\%]/.test(raw) ? _decodeEntityEscapes(raw) : raw;
  let under;
  let segments;
  let hasUnderscore = false;
  let ascii = true;
  for (let i = 0; i < decoded.length; i++) {
    if (decoded.charCodeAt(i) > 127) { ascii = false; break; }
  }
  if (ascii) {
    // ASCII fast path, one pass (many-keys blobs fold tens of
    // thousands of distinct keys per row).
    hit = "";
    under = "";
    segments = [];
    let seg = "";
    for (let i = 0; i < decoded.length; i++) {
      let code = decoded.charCodeAt(i);
      if (code >= 65 && code <= 90) code += 32;
      const alnum = (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
      if (alnum) {
        const ch = String.fromCharCode(code);
        hit += ch; under += ch; seg += ch;
      } else {
        if (code === 95) {
          hasUnderscore = true;
          if (under && !under.endsWith("_")) under += "_";
        }
        if (seg) { segments.push(seg); seg = ""; }
      }
    }
    if (seg) segments.push(seg);
    under = under.replace(/^_+|_+$/g, "");
  }
  // Resolve one folded spelling to its canonical key, if any:
  // underscore-canonical (owner_id...) survives pad around it;
  // namespaced/dotted keys take the trailing segment(s); a
  // separator-lost namespace prefix (nsvisibility) still lands.
  const resolve = (h, u, segs, hasU) => {
    let out = h;
    if (u.includes("_") && _CANONICAL_KEYS.has(u)) out = u;
    if (!_CANONICAL_KEYS.has(out)) {
      if (segs.length > 1) {
        // Marker base + subkey segments: source[+1],
        // source[-1], source[[name]], machine[kind],
        // visibility[0] land on the marker itself, in prose
        // pipe segments and JSON keys alike.
        const markerBases = ["visibility", "privacy", "scope",
          "status", "tags", "source", "machine", "machinekind",
          "federationtier", "federation", "meta"];
        if (markerBases.includes(segs[0])
            && segs.slice(1).every((s) => _isProseSubkeyFolded(s))) {
          return segs[0];
        }
        const last = segs[segs.length - 1];
        const lastTwo = segs.slice(-2).join("");
        const lastTwoUnder = segs.slice(-2).join("_");
        const lastThreeUnder = segs.slice(-3).join("_");
        if (_CANONICAL_KEYS.has(lastThreeUnder)) out = lastThreeUnder;
        else if (_CANONICAL_KEYS.has(lastTwoUnder) && hasU) out = lastTwoUnder;
        else if (_CANONICAL_KEYS.has(lastTwo)) out = lastTwo;
        else if (_CANONICAL_KEYS.has(last)) out = last;
      } else {
        for (const ns of _NS_PREFIXES) {
          if (out.startsWith(ns) && _CANONICAL_KEYS.has(out.slice(ns.length))) {
            out = out.slice(ns.length);
            break;
          }
        }
      }
    }
    return out;
  };
  if (ascii) {
    hit = resolve(hit, under, segments, hasUnderscore);
  } else {
    // Invisible pads are SEPARATORS, not glue: foo<ZWSP>visibility,
    // foo<SHY/BOM/WJ/combining x9000>visibility and
    // foo<ZWSP>owner_id canonicalise like foo!visibility. But an
    // invisible INSIDE the marker (vis<ZWSP>ibility) or an accent
    // mark (owne\u0301r_id) must still fold by removal — try the
    // removal spelling first, then the separator spelling, and
    // take whichever lands canonical.
    const variants = [
      foldHomoglyphs(decoded.replace(_ZW, "")).toLowerCase(),
      foldHomoglyphs(decoded.replace(_ZW, ":")
        .replace(/[\p{Cf}\p{M}]+/gu, ":")).toLowerCase(),
      // Accented letter as separator: viséibility folds
      // by removal to viseibility, but the é is a split
      // separator exactly like ß/ø/λ (which fold away);
      // the separator spelling lands on visibility. A
      // genuine accented key (ownér) still resolves by
      // the removal spelling, longest canonical wins.
      foldHomoglyphs(decoded.replace(_ZW, "")
        .replace(/[\u00c0-\u024f]/g, ":")).toLowerCase(),
    ];
    hit = null;
    for (const foldedRaw of variants) {
      const h = foldedRaw.replace(/[^a-z0-9]/g, "");
      const u = foldedRaw.replace(/[^a-z0-9_]/g, "")
        .replace(/_+/g, "_").replace(/^_+|_+$/g, "");
      const resolved = resolve(h, u,
        foldedRaw.split(/[^a-z0-9]+/).filter(Boolean),
        foldedRaw.includes("_"));
      // Longest canonical wins: removal of foo<ZWSP>owner_id
      // resolves only to the trailing "id" segment, while the
      // separator spelling resolves owner_id whole; an accent
      // mark resolves owner_id by removal and only "id" by
      // separator. Equal length keeps the removal spelling.
      if (hit === null
          || (_CANONICAL_KEYS.has(resolved)
            && (!_CANONICAL_KEYS.has(hit) || resolved.length > hit.length))) {
        hit = resolved;
      }
    }
  }
  if (cacheable) {
    if (_markerKeyCache.size > 4096) _markerKeyCache.clear();
    _markerKeyCache.set(raw, hit);
  }
  return hit;
}
const _OWNER_FIELDS = Object.assign(Object.create(null), {
  owner_id: "owner_id", owner_user_id: "owner_user_id", ownerid: "ownerId",
  author: "author", author_id: "authorId", authorid: "authorId",
  user_id: "userId", userid: "userId",
  created_by: "createdBy", createdby: "createdBy",
  createdbyid: "createdBy",
  creator_id: "creator_id", creatorid: "creatorId",
  creator: "creator", owner: "owner",
  owneruserid: "ownerId", authoruserid: "authorId",
  creatoruserid: "creator_id",
});
const _MARKER_FIELDS = Object.assign(Object.create(null), {
  visibility: "visibility", privacy: "privacy", scope: "scope",
  federationtier: "federation_tier", federation_tier: "federation_tier",
  federation: "federation_tier",
});

// Container collectors: iterative, counted caps, fail-closed
// overflow. Inner keys fold through _foldMarkerKey (kind_/Kind/
// type_/userID/owner__id all land canonical), non-string elements
// are restrictive at any container size, and a flood past the cap
// overflows restrictive instead of dropping the tail element.
const _CONTAINER_CAP = 2048;
const _CLAIM_ID_KEYS = new Set([
  "id", "userid", "user_id", "username", "name", "owner_id",
  "creator_id", "owner_user_id", "owneruserid", "author_user_id",
  "authoruserid", "ownerid", "author_id", "authorid", "creatorid",
  "created_by", "createdby",
]);
// Entity/escape spellings decode before folding, iterated so
// double-encoded forms land the same: &#113;, &#113 (no
// semicolon), &#x71;, &amp;#113;, &#38;#113;, %71, %2571,
// literal \u0071, \\u0071 and \t / \\t all decode. Simple
// escapes map to their control char (\t is a separator pad,
// never the letter "t" gluing a prefix to a marker).
const _NAMED_ENTITIES = Object.assign(Object.create(null), {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":",
  sol: "/", period: ".", comma: ",", excl: "!", hyphen: "-",
  lowbar: "_", verbar: "|", commat: "@", tab: "\t", newline: "\n",
  quest: "?", semi: ";", lpar: "(", rpar: ")", lsqb: "[", rsqb: "]",
  lcub: "{", rcub: "}", num: "#", percnt: "%", plus: "+",
  equals: "=", ast: "*", dollar: "$", hat: "^", grave: "`",
  tilde: "~", bsol: "\\",
});
const _SIMPLE_ESCAPES = Object.assign(Object.create(null), {
  t: "\t", n: "\n", r: "\r", b: "\b", f: "\f",
  "/": "/", '"': '"', "\\": "\\",
});
function _decodeEntityEscapes(s) {
  let out = String(s);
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
      .replace(/\\x([0-9a-fA-F]{2})/g,
        (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\([tnrbf/"\\])/g, (_, c) => _SIMPLE_ESCAPES[c])
      .replace(/%([0-9a-fA-F]{2})/g,
        (_, h) => String.fromCharCode(parseInt(h, 16)));
    if (next === out) break;
    out = next;
  }
  return out;
}
// Quarantine boundary (parity with dtu-quarantine.js): the
// word, letters optionally split by separator padding, then a
// tag-internal separator (: ; / | = space dash dot etc, entity
// spellings decoded: &semi; &sol; &colon;) and a reason token.
// Anchored: a glued letter prefix (prequarantine:x,
// notquarantine:x) or one weak separator after a word
// (pre-quarantine:x, a quarantine:x) is legit; structural or
// strong-separator context still governs. Legit quarantined:x /
// quarantinex:x and bare quarantine with no reason are not
// quarantine tags; structural delimiters (quotes/commas/
// brackets) alone never supply the separator, so a bare
// quarantine beside another tag stays legit at any size.
// In a RAW home scan structural delimiters mark \u0004, a hard
// boundary the match cannot cross: a bare trailing-separator
// tag ("quarantine:", "quarantine-") beside an oversize pad
// tag stays legit in any order — the next tag's first word is
// never borrowed as the reason. Per-tag checks fold \u0004 back
// to padding, so a quote inside one tag still counts.
const _QUARANTINE_WORD =
  "q[\\u0001\\u0002\\u0003\\u0007]*u[\\u0001\\u0002\\u0003\\u0007]*a[\\u0001\\u0002\\u0003\\u0007]*"
  + "r[\\u0001\\u0002\\u0003\\u0007]*a[\\u0001\\u0002\\u0003\\u0007]*n[\\u0001\\u0002\\u0003\\u0007]*"
  + "t[\\u0001\\u0002\\u0003\\u0007]*i[\\u0001\\u0002\\u0003\\u0007]*n[\\u0001\\u0002\\u0003\\u0007]*"
  + "e(?![a-z0-9])";
// A zone compound (quarantine-zone, quarantine:zone-x,
// quarantine-zone-1) is a legit place label, never a reason;
// every other reason token after a separator governs. A
// bracket/quote reason after the word or after a zone chain
// (quarantine[reason], quarantine-zone-x [reason],
// quarantine-zone_x [], quarantine [zone] [reason]) governs,
// as does an empty bracket/quote pair (blanked reason slot)
// and a bracketed plural (quarantine [zones] — only the exact
// singular [zone] is a place label). A bracketed zone chain
// followed by a second bracket group — [zone-x][reason],
// [zone][zone], [zone-x][] — governs too: the second group
// is the reason slot whatever it holds. Bare zone compounds
// and a bracketed zone/zone-chain alone stay legit. Bracket
// reason governs
// in raw scans too — the opening bracket hard against the
// word/zone chain cannot be borrowed from a neighbouring tag
// (structural \u0004 boundary blocks it); quote reason in raw
// scans needs a space before the quote, so a bare quarantine
// tag's closing quote is never borrowed.
const _quarantineRe = (br, rawQuote) => {
  // \\u0007 = whitespace, \\u0003 = weak sep (dash/dot/...),
  // \\u0002 = strong sep (: ; / | =). Chains mixing bracket /
  // quote / angle groups with slash/colon/strong separators
  // govern: [zone-x]/[reason], [zone-x]:<reason>,
  // "zone-x"/[reason], [zone-x]/reason, [zone-x] reason.
  // A zone chain whose suffix tokens ride weak separators
  // then a strong separator + reason governs too:
  // quarantine:zone-x:reason, quarantine-zone/reason.
  // Bare zone compounds, a bracketed zone alone and a
  // trailing slash/colon with no reason stay legit.
  const pad = "[\\u0001\\u0002\\u0003\\u0007]*";
  const sep = `${pad}[\\u0002\\u0003\\u0007]${pad}`;
  const weakSep = "[\\u0001]*[\\u0003\\u0007][\\u0001\\u0003\\u0007]*";
  const strongSep = "[\\u0001\\u0003\\u0007]*\\u0002[\\u0001\\u0002\\u0003\\u0007]*";
  const chain = `(?:${sep}zones?(?![a-z0-9])(?:${weakSep}[a-z0-9]+)*)?`;
  const chainRequired =
    `(?:${sep}zones?(?![a-z0-9])(?:${weakSep}[a-z0-9]+)*)`;
  const bracketSeq = (b, lead) =>
    `(?:${lead}${b}+[\\u0001\\u0003\\u0007]*(?:${b}|(?!zone(?![a-z0-9]))[a-z0-9])`
    + `|${lead}${b}+[\\u0001\\u0003\\u0007]*zone(?![a-z0-9])`
    + `(?:${sep}[a-z0-9]+)*[\\u0001\\u0003\\u0007]*${b}+`
    + `(?:${lead}${b}+[\\u0001\\u0003\\u0007]*(?:${b}|[a-z0-9])`
    + `|(?:${strongSep}|[\\u0001]*\\u0007[\\u0001\\u0007]*)[a-z0-9]))`;
  const alts = [chain + bracketSeq(br, pad)];
  if (rawQuote) {
    alts.push(chain
      + bracketSeq("\\u0006",
        "(?:[\\u0001]*\\u0007[\\u0001\\u0003\\u0007]*"
        + "|[\\u0001\\u0003\\u0007]*\\u0002[\\u0001\\u0002\\u0003\\u0007]*)"));
  }
  // Zone chain + strong reason governs; a strong separator
  // straight to the zone word is the legit zone label itself
  // (quarantine/zone-x, quarantine:zone-x), never its reason.
  alts.push(`${chainRequired}${strongSep}[a-z0-9]`);
  alts.push(`${strongSep}(?!zones?(?![a-z0-9]))[a-z0-9]`);
  alts.push(`${sep}(?!zones?(?![a-z0-9]))[a-z0-9]`);
  return new RegExp("(?<![a-z0-9])(?<![a-z0-9][\\u0003\\u0007])"
    + _QUARANTINE_WORD + "(?:" + alts.join("|") + ")");
};
const _QUARANTINE_RE = _quarantineRe("\\u0005", true);
const _QUARANTINE_TAG_RE = _quarantineRe("[\\u0005\\u0006]", false);
const _QUARANTINE_MARK = (() => {
  const table = {};
  for (const ch of ":;/|=") table[ch.charCodeAt(0)] = "\u0002";
  for (const ch of " \t\n\r\f\v") table[ch.charCodeAt(0)] = "\u0007";
  for (const ch of "-._#@!?$%^&*+~\\") {
    table[ch.charCodeAt(0)] = "\u0003";
  }
  for (const ch of ",") table[ch.charCodeAt(0)] = "\u0004";
  for (const ch of "[]{}()<>") table[ch.charCodeAt(0)] = "\u0005";
  for (const ch of "\"'`") table[ch.charCodeAt(0)] = "\u0006";
  return table;
})();
const _quarantineMarked = (s) => {
  const decoded = /[&\\%]/.test(s) ? _decodeEntityEscapes(s) : s;
  // ASCII fast path: no homoglyph/combining fold passes over
  // a huge pad chunk; one separator-marking pass total.
  const folded = /^[\x00-\x7f]*$/.test(decoded) // eslint-disable-line no-control-regex
    ? decoded
    : foldHomoglyphs(decoded.replace(_ZW, ""));
  // Brackets/quotes mark per character, never as a run, so
  // an empty pair ([]) stays two marks, distinct from one
  // structural delimiter.
  return folded.toLowerCase().replace(
    /[:;/|=]+|\s+|[-._#@!?$%^&*+~\\]+|["'[\]{}()<>`]|,+|[^a-z0-9"'[\]{}()<>`,]+/g,
    (m) => _QUARANTINE_MARK[m.charCodeAt(0)] || "\u0001");
};
const _isQuarantineTag = (v) =>
  typeof v === "string"
  && _QUARANTINE_TAG_RE.test(_quarantineMarked(v)
    .replace(/\u0004/g, "\u0001")); // eslint-disable-line no-control-regex

// Claim values from every shape writers use: "victim", ["a","b"],
// {id:"victim"}, {userId:"victim"}, {username:"victim"}.
function _collectClaims(cand, field, value) {
  const stack = [{ v: value, depth: 0 }];
  let count = 0;
  while (stack.length) {
    const { v, depth } = stack.pop();
    if (v == null) continue;
    if (++count > _CONTAINER_CAP || depth > 64) { cand._invalid = true; return; }
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) stack.push({ v: v[i], depth: depth + 1 });
      continue;
    }
    if (typeof v === "object") {
      for (const [k, val] of Object.entries(v)) {
        if (_CLAIM_ID_KEYS.has(_foldMarkerKey(k))) {
          stack.push({ v: val, depth: depth + 1 });
        }
      }
      continue;
    }
    if (_isTruncatedValue(v)) { cand._invalid = true; continue; }
    cand[field].push(v);
  }
}

// Tag strings from every shape: "quarantine:x", ["a"],
// {tags:["a"]}, "[\"a\"]" (JSON string). A nested array/object
// ELEMENT ([["a"]], [{tag:"a"}], [{}], [[]]) is type
// confusion and fails closed in every home, exactly like a
// numeric/bool element; null/string elements stay legit.
// A malformed JSON-string tag home fails closed (_invalid).
// Quarantine
// detection folds homoglyph/fullwidth/escaped spellings; stored
// tags are length-capped so a pad tag cannot bloat the candidate.
// A legit many-tag list (bare quarantine beside thousands of
// other tags) stays visible at any size: every tag is still
// quarantine-checked, only stored copies cap, and only a flood
// past 200k entries fails closed.
function _collectTags(cand, value) {
  const stack = [{ v: value, depth: 0, element: false }];
  let count = 0;
  const pushTag = (t) => {
    if (t === "quarantine:folded") {
      if (!cand.tags.includes(t)) cand.tags.push(t);
    } else if (cand.tags.length < 4096) cand.tags.push(t);
  };
  while (stack.length) {
    const { v, depth, element } = stack.pop();
    if (v == null) continue;
    if (++count > 200000 || depth > 64) { cand._invalid = true; return; }
    if (typeof v === "string") {
      if (v.includes(_TRUNCATED)) {
        // Scanner/parser already quarantine-scanned the whole
        // span: a quarantine core restricts, a legit pad tag
        // (no quarantine anywhere) stays visible.
        if (_isQuarantineTag(v)) {
          pushTag("quarantine:folded");
        }
        continue;
      }
      if (v.length > 8192) {
        if (_isQuarantineTag(v)) {
          pushTag("quarantine:folded");
        }
        continue;
      }
      const t = v.trim();
      // A string ELEMENT of a tag list is a literal tag, never
      // a JSON home: "[reason]", "[]", "{reason}" beside a
      // bare quarantine tag are separate tags and borrow no
      // bracket reason (small/blob/meta parity with the big
      // per-tag scan). Only a non-element string home
      // (tags: "[\"a\"]") parses as JSON.
      if (!element
          && (t.startsWith("[") || t.startsWith("{") || t.startsWith('"'))) {
        if (v.length > 262144) {
          // Huge JSON-string tag home: malformed fails closed
          // like a small home; folded quarantine token scan
          // decides the rest, a legit huge list stays visible.
          const scanned = _scanOversizeTagsHome(cand, t,
            { cand, deadlineMs: 0, workBudget: null, tokens: 0 });
          if (!scanned || scanned.bareScalar) cand._invalid = true;
          else if (scanned.quarantine) pushTag("quarantine:folded");
          continue;
        }
        try {
          stack.push({ v: JSON.parse(t), depth: depth + 1, element });
          continue;
        }
        catch { cand._invalid = true; pushTag(v.slice(0, 256)); continue; }
      }
      if (t) {
        pushTag(_isQuarantineTag(v) ? "quarantine:folded" : v.slice(0, 256));
      }
      continue;
    }
    if (Array.isArray(v)) {
      if (element) cand._invalid = true; // nested array element
      for (let i = v.length - 1; i >= 0; i--) {
        stack.push({ v: v[i], depth: depth + 1, element: true });
      }
      continue;
    }
    if (typeof v === "object") {
      if (element) cand._invalid = true; // nested object element
      for (const val of Object.values(v)) {
        stack.push({ v: val, depth: depth + 1, element: false });
      }
      continue;
    }
    cand._invalid = true; // tags: 123 — type confusion fails closed
  }
}

// Nested hard-marker value unwrap: {visibility:{"1":"public"}},
// {visibility:{type:"public"}}, {visibility:[{"+ 1e3":"public"}]},
// {visibility:{a:{type:"public"}}} name the marker value
// exactly like source/machine subkeys — legit public stays
// visible, private hides. An object naming no recognised
// subkey ({note:"public"} governs like {abc:"public"}; {}) is type confusion and stays
// restrictive; unknown-key scalars never prove a value.
// Nested pair-array ({"visibility":[["note","public"]]})
// names the value through its subkey exactly like the
// object form; a marker-value first element is an ordinary
// value array, never a pair.
const _isPairArray = (v) => Array.isArray(v) && v.length === 2
  && typeof v[0] === "string"
  && _isProseSubkeyFolded(_foldMarkerKey(v[0]));
function _unwrapMarkerValues(value, selfKeys = []) {
  const out = [];
  const stack = [{ v: value, depth: 0, collect: true }];
  let count = 0;
  while (stack.length) {
    const { v, depth, collect } = stack.pop();
    if (v == null) continue;
    if (++count > _CONTAINER_CAP || depth > 64) { out.push({}); return out; }
    if (Array.isArray(v)) {
      if (_isPairArray(v)) {
        stack.push({ v: v[1], depth: depth + 1, collect });
        continue;
      }
      for (let i = v.length - 1; i >= 0; i--) {
        stack.push({ v: v[i], depth: depth + 1, collect });
      }
      continue;
    }
    if (typeof v === "object") {
      const entries = Object.entries(v);
      if (!entries.length) { out.push({}); continue; }
      for (const [k, val] of entries) {
        const folded = _foldMarkerKey(k);
        if (_isSubkeyFolded(folded, selfKeys)) {
          stack.push({ v: val, depth: depth + 1, collect: true });
        } else if (val && typeof val === "object") {
          stack.push({ v: val, depth: depth + 1, collect: false });
        } else if (val != null) {
          out.push({}); // unknown-key scalar: no proven value
        }
      }
      continue;
    }
    if (collect) out.push(v);
    else out.push({});
  }
  return out;
}

// Source provenance strings: "user", ["feed","user"], {type:"user"},
// {kind:"user"}, {userId:...} (user provenance by naming), and
// nested/dotted forms {a:{type:"user"}}, {"a.type":"user"} —
// small-object and lexical-big collection agree. Unknown-key
// scalars ({note:"user"} governs like {abc:"user"}).
function _collectSource(cand, value) {
  const stack = [{ v: value, depth: 0, collect: true }];
  let count = 0;
  while (stack.length) {
    const { v, depth, collect } = stack.pop();
    if (v == null) continue;
    if (++count > _CONTAINER_CAP || depth > 64) {
      cand.source.push(_NONSTRING); return;
    }
    if (typeof v === "string") {
      if (!collect) continue;
      if (_isTruncatedValue(v)) { cand._invalid = true; cand.source.push(_NONSTRING); }
      else cand.source.push(v.slice(0, 256));
      continue;
    }
    if (Array.isArray(v)) {
      if (_isPairArray(v)) {
        stack.push({ v: v[1], depth: depth + 1, collect });
        continue;
      }
      for (let i = v.length - 1; i >= 0; i--) {
        stack.push({ v: v[i], depth: depth + 1, collect });
      }
      continue;
    }
    if (typeof v === "object") {
      for (const [k, val] of Object.entries(v)) {
        const folded = _foldMarkerKey(k);
        if (folded === "userid") cand.source.push("user");
        // Signed/numeric subkey ({"+ 1":"user"}, {"1":...},
        // {"[+ 1]":...} fold to digits) names the value like
        // type/kind/name — source/machine parity with the
        // hard markers, legit system/node stays visible.
        else if (_isSubkeyFolded(folded, ["source"])) {
          stack.push({ v: val, depth: depth + 1, collect: true });
        } else if (val && typeof val === "object") {
          stack.push({ v: val, depth: depth + 1, collect: false });
        }
      }
      continue;
    }
    if (collect) cand.source.push(v); // non-string element: restrictive
  }
}

// Machine kinds: "code_snippet", [{kind:"code_snippet"}],
// {kind:...}, {type:...}, nested/dotted {a:{kind:...}},
// {"a.kind":...}. A machine object naming no kind carries no
// marker (machine:{} on bare DTUs); a named non-string kind or
// a non-string element restricts.
// The standard machine layer also carries free text: `tags` and
// `verifier` ("human_curator", "z3") describe the record, they do
// not name its kind. Reading them as kinds hid public records that
// had any tag, so only a value that is itself a restrictive marker
// word counts there.
const _MACHINE_TEXT_FIELDS = new Set(["tags", "verifier"]);
const _isMarkerWordValue = (v) => {
  const folded = foldMarkerToken(v);
  return _MARKER_VALUE_WORDS.has(folded) || PRIVATE_BY_DEFAULT_KINDS.has(folded);
};
function _collectMachine(cand, value) {
  const stack = [{ v: value, depth: 0, collect: true }];
  let count = 0;
  while (stack.length) {
    const { v, depth, collect } = stack.pop();
    if (v == null) continue;
    if (++count > _CONTAINER_CAP || depth > 64) {
      cand.machine_kind.push(_NONSTRING); return;
    }
    if (typeof v === "string") {
      if (!collect) continue;
      if (collect === "text" && !_isTruncatedValue(v) && !_isMarkerWordValue(v)) continue;
      if (_isTruncatedValue(v)) { cand._invalid = true; cand.machine_kind.push(_NONSTRING); }
      else cand.machine_kind.push(v.slice(0, 256));
      continue;
    }
    if (Array.isArray(v)) {
      if (_isPairArray(v)) {
        stack.push({ v: v[1], depth: depth + 1, collect });
        continue;
      }
      for (let i = v.length - 1; i >= 0; i--) {
        stack.push({ v: v[i], depth: depth + 1, collect });
      }
      continue;
    }
    if (typeof v === "object") {
      for (const [k, val] of Object.entries(v)) {
        const folded = _foldMarkerKey(k);
        if (_MACHINE_TEXT_FIELDS.has(folded)) {
          stack.push({ v: val, depth: depth + 1, collect: "text" });
        } else if (_isSubkeyFolded(folded,
            ["machine", "machinekind", "machine_kind"])) {
          stack.push({ v: val, depth: depth + 1, collect: true });
        } else if (val && typeof val === "object") {
          stack.push({ v: val, depth: depth + 1, collect: false });
        }
      }
      continue;
    }
    if (collect) cand.machine_kind.push(v);
  }
}

// Status column/blob field, structural vocabulary: a known
// public token (public/active/live/open/published/global/
// visible, public-world/open-world) is neutral or publishing
// (published/public at pub tier); EVERY other non-empty token
// — closed/friends/member/invite/password/protected/gated/
// paywall/premium/subscriber/registered/admin/staff/
// authenticated/login, draft, or unknown — restricts hard,
// even against a public marker elsewhere.
function _collectStatus(cand, value, tier = "pub") {
  for (const v of normalizeMarkerValues(
    _unwrapMarkerValues(value, ["status"]))) {
    if (v === _NONSTRING || !isPublicMarkerToken(v)) {
      cand.visibility.push(v === _NONSTRING ? v : "private");
    } else if (v === "published" || v === "public") {
      if (tier === "pub") { cand.visibility.push(v); cand._pubVisibility.push(v); }
    }
  }
}

// Mixed subkey container: one marker object describing
// itself both restrictively and legitimately
// ({"scope":{"a":"personal","b":"public"}},
// {"source":{"a":"user","b":"system"}}) — the restrictive
// subkey value governs uniform across markers, hard,
// never exempted by its own public sibling or a published
// marker elsewhere. A plain scalar array keeps the
// established most-restrictive soft union (published
// exempts personal / unknown source).
// Every container shape counts, plain scalar arrays
// included: scope:["personal","global"] is the same mixed
// container as scope:{"a":"personal","b":"global"}.
const _isSubkeyContainer = (v) => Boolean(v)
  && typeof v === "object";

// Duplicate alias owner forms (owner_id vs ownerId vs owner) with
// divergent claims poison ownership for both claimants — neither
// spelling may win by surface. owner_user_id is a distinct
// canonical form (same person, two spellings) and is exempt.
function _finalizeCandidate(cand) {
  const aliasClaims = _claims(cand.owner_id, cand.ownerId, cand.owner);
  if (aliasClaims.length > 1) cand._poison = true;
  return cand;
}

/**
 * Collect one key/value into the candidate. `tier` is "pub" for
 * root/meta-chain homes (markers + owner claims + published
 * spellings) and "nested" for deeper homes (restrictive markers
 * only — a nested owner claim or nested "public" proves nothing).
 */
function _collectKeyValue(cand, tier, rawKey, value, foldedHint = null,
  opts = null) {
  const key = foldedHint ?? _foldMarkerKey(rawKey);
  if (key === "hidden" && tier === "pub") {
    // meta.hidden rows (seed-trimmed corpus, chat-input captures) are
    // hidden from every surface this gate guards, owner included.
    // Server-internal callers bypass the gate by stamp, not by viewer.
    const vals = Array.isArray(value) ? value.flat(Infinity) : [value];
    if (vals.some((v) => v === true
      || (typeof v === "string" && v.trim().toLowerCase() === "true"))) {
      cand._metaHidden = true;
    }
    return;
  }
  if (key === "meta") {
    // Object meta is entered by the walker/parser as its own home;
    // a non-object meta is itself a restrictive marker.
    if (value != null && (typeof value !== "object" || Array.isArray(value))) {
      cand.visibility.push(value);
      if (tier === "pub") cand._pubVisibility.push(value);
    }
    return;
  }
  if (key === "status") { _collectStatus(cand, value, tier); return; }
  const markerField = _MARKER_FIELDS[key];
  if (markerField) {
    const values = _unwrapMarkerValues(value, [key, markerField]);
    cand[markerField].push(...values);
    if (tier === "pub" && markerField === "visibility") {
      cand._pubVisibility.push(...values);
    }
    if (tier === "pub" && markerField === "scope") {
      cand._pubScope.push(...values);
    }
    if (opts?.subkeyContainer || _isSubkeyContainer(value)) {
      const vals = normalizeMarkerValues(values);
      // Restrictive-wins triggers on ANY distinct sibling
      // value uniformly: scope personal beside global /
      // visible / live / active / closed / internal /
      // hidden, exactly like source/machine/federation.
      // A uniform container (every value the same) keeps
      // the established soft union.
      const distinct = new Set(vals);
      const mixed = distinct.size > 1 && (
        markerField === "scope"
          ? vals.some((v) => !SCOPE_NEUTRAL.has(v)
              && !SCOPE_PUBLISHED.has(v) && v !== "system")
          : markerField === "federation_tier"
            ? vals.some((v) => !FED_NEUTRAL.has(v))
            : false);
      if (mixed) cand.visibility.push("private");
    }
    return;
  }
  if (key === "tags") { _collectTags(cand, value); return; }
  if (key === "source") {
    const before = cand.source.length;
    _collectSource(cand, value);
    if (opts?.subkeyContainer || _isSubkeyContainer(value)) {
      const vals = cand.source.slice(before);
      // Any distinct sibling (visible/live/active/closed/
      // internal/hidden/system/node) makes user hard; a
      // uniform container keeps the soft union.
      if (vals.some((v) => _isUserSource(v))
          && new Set(vals.map((v) => (typeof v === "string"
            ? foldMarkerToken(v) : v))).size > 1) {
        cand.visibility.push("private");
      }
    }
    return;
  }
  if (key === "machine" || key === "machinekind"
      || key === "machine_kind") {
    const before = cand.machine_kind.length;
    _collectMachine(cand, value);
    if (opts?.subkeyContainer || _isSubkeyContainer(value)) {
      const vals = cand.machine_kind.slice(before);
      // Any distinct sibling (syncedglobal/visible/
      // marketplace/live/active/closed/internal/hidden/
      // node) makes a restrictive kind hard; a uniform
      // container keeps the soft union.
      if (vals.some((v) => _isRestrictiveMachine(v))
          && new Set(vals.map((v) => (typeof v === "string"
            ? foldMarkerToken(v) : v))).size > 1) {
        cand.visibility.push("private");
      }
    }
    return;
  }
  if (tier !== "pub") return;
  const ownerField = _OWNER_FIELDS[key];
  if (ownerField) _collectClaims(cand, ownerField, value);
}

// Walk a plain object (in-memory DTU / parsed blob) into the
// candidate. Meta chain (meta, meta.meta, ...) stays "pub" tier;
// everything deeper is "nested". Depth/node budgets fail closed.
function _collectFromObject(cand, root, budget) {
  // Iterative walk (depth 5000 in-memory DTUs must not overflow or
  // fail closed on depth alone); node budget still fails closed.
  const path = new Set();
  const stack = [{ obj: root, tier: "pub", depth: 0, exit: false }];
  while (stack.length) {
    const frame = stack.pop();
    const { obj, tier, depth } = frame;
    if (frame.exit) { path.delete(obj); continue; }
    if (!obj || typeof obj !== "object") continue;
    if (depth > 10000 || path.has(obj)) { cand._invalid = true; continue; }
    if (++budget.nodes > 500000) { cand._invalid = true; return; }
    path.add(obj);
    stack.push({ obj, exit: true });
    if (Array.isArray(obj)) {
      budget.nodes += obj.length;
      if (budget.nodes > 500000) { cand._invalid = true; return; }
      for (let i = obj.length - 1; i >= 0; i--) {
        const e = obj[i];
        if (e && typeof e === "object") {
          stack.push({ obj: e, tier: "nested", depth: depth + 1, exit: false });
        }
      }
      continue;
    }
    const keys = Object.keys(obj);
    for (let i = keys.length - 1; i >= 0; i--) {
      const k = keys[i];
      const v = obj[k];
      if (++budget.nodes > 500000) { cand._invalid = true; return; }
      const foldedK = _foldMarkerKey(k);
      _collectKeyValue(cand, tier, k, v, foldedK);
      if (v && typeof v === "object") {
        const isMeta = foldedK === "meta" && tier === "pub"
          && !Array.isArray(v);
        stack.push({ obj: v, tier: isMeta ? "pub" : "nested", depth: depth + 1, exit: false });
      }
    }
  }
}

function _candidateFromObject(d, opts = {}) {
  const cand = _emptyCandidate();
  try { return _candidateFromObjectInner(cand, d, opts); }
  catch { cand._invalid = true; return _finalizeCandidate(cand); }
}
function _candidateFromObjectInner(cand, d, opts = {}) {
  if (d._dtuMarkerInvalid) cand._invalid = true;
  if (d._dtuMarkerPoison) cand._poison = true;
  if (d._dtuColCreator !== undefined) cand._colCreator = d._dtuColCreator;
  if (d._dtuColOwner !== undefined) cand._colOwner = d._dtuColOwner;
  _collectFromObject(cand, d, { nodes: 0 });
  // String blob homes on an in-memory object are marker homes too
  // (a prose-typed content string carrying explicit private
  // markers governs unless a published column/field already does).
  const governingPublished = normalizeMarkerValues(cand._pubVisibility)
    .some((v) => PUBLISHED.has(v))
    || normalizeMarkerValues(cand._pubScope).some((v) => SCOPE_PUBLISHED.has(v));
  const proseType = _isProseType(d.content_type ?? d.type);
  for (const [col, proseOk] of _BLOB_HOMES) {
    if (typeof d[col] === "string") {
      _parseRawBlob(cand, d[col], {
        proseOk,
        proseType: proseType && col === "content",
        governingPublished,
        deadlineMs: opts.deadlineMs || 0,
        workBudget: opts.workBudget || null,
      });
    }
  }
  if (typeof d.tags_json === "string") _parseTagsJson(cand, d.tags_json, opts);
  return _finalizeCandidate(cand);
}

// ── Raw blob analysis ────────────────────────────────────────────────
// Strict JSON tokenizer (recursion capped at depth 256, so a
// 2000-deep nest fails closed instead of overflowing). Duplicate
// keys are seen at every object: marker duplicates union into the
// candidate, duplicate divergent owner/creator keys poison it.
export const DTU_RAW_BLOB_CAP = 2 * 1024 * 1024;
const _RAW_DEPTH_CAP = 1024;
const _RAW_NODE_CAP = 1000000;
// Above this, marker extraction is lexical (bounded head/tail
// publish + full restrictive scan) instead of a full parse: legit
// art/studio/pipeline blobs >512KB stay visible when published,
// and node-heavy floods cannot burn seconds per blob.
const _LEXICAL_THRESHOLD = 262144;

class _RawParseError extends Error {}
class _RawBudgetError extends Error {}

// ── Iterative lexical tokenizer ──────────────────────────────────────
// One structural pass over the WHOLE blob, any length: no regex
// ever spans a string body (single-char token searches only, so a
// marker/container after an 8MB+ pad cannot backtrack or overflow
// the stack), tier is decided from the token stack (root/meta-chain
// publishes, nested only restricts), and marker containers collect
// through counted collectors with fail-closed overflow. Deadline
// and deterministic work-token budgets are checked per token batch
// and per chunk, inside container scans included.
const _STRUCT_RE = /["{}[\]]/g;
const _TOKEN_CAP = 4000000;

function _workCheck(cand, state) {
  if (state.deadlineMs && Date.now() > state.deadlineMs) {
    cand._invalid = true; cand._deadlineExceeded = true; return false;
  }
  if (state.workBudget) {
    if (state.workBudget.tokens <= 0) {
      cand._invalid = true; cand._deadlineExceeded = true; return false;
    }
  }
  return true;
}
function _workTick(cand, state, n = 1) {
  cand._workTokens += n;
  const before = state.tokens;
  state.tokens += n;
  if (state.workBudget) {
    state.workBudget.tokens -= n;
    if (state.workBudget.tokens <= 0) {
      cand._invalid = true; cand._deadlineExceeded = true; return false;
    }
  }
  if (Math.floor(before / 4096) !== Math.floor(state.tokens / 4096)
      || state.tokens > _TOKEN_CAP) {
    if (state.tokens > _TOKEN_CAP) {
      cand._invalid = true; cand._deadlineExceeded = true; return false;
    }
    return _workCheck(cand, state);
  }
  return true;
}

// Scan a double-quoted JSON string at raw[start] iteratively:
// closing quote by native indexOf with backslash-parity check
// (an 8MB plain or escaped pad is one native search, never a
// backtracking regex or per-escape JS loop), decoded value capped.
function _scanJsonString(raw, start, state = null) {
  let searchFrom = start + 1;
  let end = -1;
  let escaped = 0;
  for (;;) {
    const quote = raw.indexOf('"', searchFrom);
    if (quote < 0) return null;
    let backslashes = 0;
    for (let j = quote - 1; j > start && raw[j] === "\\"; j--) backslashes++;
    if (backslashes % 2 === 0) { end = quote; break; }
    // Escaped-quote flood: deadline/work checked inside the scan,
    // never an unbounded JS loop past the budget.
    if (state && (++escaped & 4095) === 0
        && !_workTick(state.cand, state, 4096)) {
      return { end: quote + 1, value: _TRUNCATED, truncated: true,
        invalid: true, deadline: true };
    }
    searchFrom = quote + 1;
  }
  let out = "";
  let truncated = false;
  let invalid = false;
  let i = start + 1;
  const decodeLimit = Math.min(end, start + 1 + 32768);
  while (i < decodeLimit && out.length < 8192) {
    const bs = raw.indexOf("\\", i);
    if (bs < 0 || bs >= decodeLimit) {
      const take = Math.min(decodeLimit - i, 8192 - out.length);
      out += raw.slice(i, i + take);
      i += take;
      break;
    }
    if (bs > i) {
      const take = Math.min(bs - i, 8192 - out.length);
      out += raw.slice(i, i + take);
      i += take;
      if (i < bs) break;
    }
    const e = raw[bs + 1];
    const simple = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
    if (e === "u") {
      const hex = raw.slice(bs + 2, bs + 6);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i = bs + 6;
      } else {
        invalid = true;
        out += "u";
        i = bs + 2;
      }
    } else if (Object.prototype.hasOwnProperty.call(simple, e)) {
      out += simple[e];
      i = bs + 2;
    } else {
      invalid = true;
      out += e ?? "";
      i = bs + 2;
    }
  }
  if (i < end) truncated = true;
  if (truncated) {
    // Whole-span quarantine summary so a quarantine tag past the
    // decode cap still restricts, while a legit pad tag does not.
    const q = _rawContainsQuarantine(raw.slice(start, end + 1), state);
    if (q === null) {
      return { end: end + 1, value: _TRUNCATED, truncated, invalid: true,
        deadline: true };
    }
    return { end: end + 1, truncated, invalid,
      value: q ? "quarantine:folded" + _TRUNCATED : out + _TRUNCATED };
  }
  return { end: end + 1, value: out, truncated, invalid };
}

// Significant core of a padded key string: escapes decoded
// (JSON \uXXXX and literal \uXXXX/\xXX/entity spellings), then
// every non-letter pad run — punctuation, combining marks,
// bidi/format/tag/variation-selector invisibles, separators —
// collapses to ONE segment separator, so segment boundaries
// survive past the decode cap: "foo" + 9000 pad + "visibility"
// cores to "foo:visibility" and the trailing segment
// canonicalises exactly like the short-pad key, small and big.
// A long letter prefix keeps its trailing segment (bounded
// suffix); a letter-glued key ("visibility" + "xxxx...") cores
// to a different field name and is NOT a marker, at any length.
function _keyCoreFromSpan(raw, start, end) {
  // Decode escape spellings until stable: JSON simple escapes
  // (\t\n\r\b\f pads are separators, not letters), literal
  // double-escaped forms (\\u0021, \\t), entities and percent.
  const inner = _decodeEntityEscapes(raw.slice(start + 1, end - 1));
  // Invisible separator pads (ZWSP/soft-hyphen/BOM/word-joiner/
  // combining, any count) core as a segment separator, exactly
  // like punctuation pad; an invisible inside the marker cores
  // by removal. Prefer whichever core folds canonical.
  const cores = [
    foldHomoglyphs(inner.replace(_ZW, "")),
    foldHomoglyphs(inner.replace(_ZW, ":")
      .replace(/[\p{Cf}\p{M}]+/gu, ":")),
  ].map((s) => {
    let core = s.toLowerCase().replace(/[^a-z0-9_]+/g, ":")
      .replace(/_+/g, "_").replace(/^[:_]+|[:_]+$/g, "");
    // Bounded suffix: the trailing segment(s) decide, and a
    // suffix cut mid-segment stays glued to its prefix letters,
    // so it can never manufacture a canonical segment.
    if (core.length > 256) core = core.slice(-256).replace(/^[:_]+/, "");
    return core;
  });
  let best = null;
  for (const core of cores) {
    const folded = _foldMarkerKey(core);
    if (_CANONICAL_KEYS.has(folded)
        && (!best || folded.length > best.folded.length)) {
      best = { core, folded };
    }
  }
  return best ? best.core : cores[0];
}

// Closing-quote end only (no decode) for value strings nobody
// collects: native indexOf + backslash parity.
function _scanJsonStringEnd(raw, start, state = null) {
  let searchFrom = start + 1;
  let escaped = 0;
  for (;;) {
    const quote = raw.indexOf('"', searchFrom);
    if (quote < 0) return -1;
    let backslashes = 0;
    for (let j = quote - 1; j > start && raw[j] === "\\"; j--) backslashes++;
    if (backslashes % 2 === 0) return quote + 1;
    if (state && (++escaped & 4095) === 0
        && !_workTick(state.cand, state, 4096)) return -2;
    searchFrom = quote + 1;
  }
}
function _skipWs(raw, i) {
  while (i < raw.length) {
    const c = raw[i];
    if (c !== " " && c !== "\t" && c !== "\n" && c !== "\r") break;
    i++;
  }
  return i;
}
function _readScalar(raw, i) {
  if (raw.startsWith("true", i)) return { value: true, end: i + 4 };
  if (raw.startsWith("false", i)) return { value: false, end: i + 5 };
  if (raw.startsWith("null", i)) return { value: null, end: i + 4 };
  let j = i;
  if (raw[j] === "-") j++;
  let digits = 0;
  while (j < raw.length && raw[j] >= "0" && raw[j] <= "9") { j++; digits++; }
  if (!digits) return null;
  if (raw[j] === ".") {
    j++;
    while (j < raw.length && raw[j] >= "0" && raw[j] <= "9") j++;
  }
  if (raw[j] === "e" || raw[j] === "E") {
    j++;
    if (raw[j] === "+" || raw[j] === "-") j++;
    while (j < raw.length && raw[j] >= "0" && raw[j] <= "9") j++;
  }
  return { value: Number(raw.slice(i, j)), end: j };
}

// Folded quarantine search over a raw home, streamed chunk by
// chunk: only a bounded separator-marked tail carries across
// chunk boundaries (separator runs compress to one marker, so
// split padding of any length collapses), so a quarantine
// split by any amount of punctuation/ZWSP/escaped padding —
// including straddling a chunk boundary — still folds to the
// token with its separator+reason boundary, while legit
// quarantined/quarantinex/bare quarantine stays clean.
// Escaped (\u0071...), fullwidth and homoglyph spellings fold
// the same as parsed tags; an escape split at a chunk
// boundary carries over. Returns true/false, or null past
// deadline/budget.
function _rawContainsQuarantine(raw, state = null) {
  const CHUNK = 65536;
  let tail = "";
  let carry = "";
  for (let start = 0; start < raw.length; start += CHUNK) {
    if (state && !_workTick(state.cand, state, 64)) return null;
    let chunk = carry + raw.slice(start, start + CHUNK);
    carry = "";
    // Hold back a trailing partial escape (\, \u, \u00) or
    // entity (&#11, &#x7) so it decodes whole in the next chunk.
    const partial = /(?:\\(?:u[0-9a-fA-F]{0,3}|x[0-9a-fA-F]?)?|&(?:amp;?|#38;?|#(?:x[0-9a-fA-F]{0,6}|[0-9]{0,7})?|[A-Za-z]{0,10})?|%(?:[0-9a-fA-F])?)$/
      .exec(chunk);
    if (partial && start + CHUNK < raw.length) {
      carry = partial[0];
      chunk = chunk.slice(0, chunk.length - carry.length);
    }
    const folded = _quarantineMarked(chunk);
    if (_QUARANTINE_RE.test(tail + folded)) return true;
    tail = (tail + folded).slice(-64);
    if (raw.length <= CHUNK) break;
  }
  return false;
}

const _MARKER_CONTAINER_KINDS = new Set([
  "tags", "source", "machine", "machinekind", "machine_kind",
  "visibility", "privacy", "scope", "federationtier",
  "federation_tier", "status",
]);
function _isMarkerFolded(folded) {
  return Boolean(_MARKER_FIELDS[folded] || _MARKER_CONTAINER_KINDS.has(folded)
    || _OWNER_FIELDS[folded]);
}

function _lexicalScan(cand, raw, { deadlineMs = 0, prose = false, workBudget = null } = {}) {
  const state = { cand, deadlineMs, workBudget, tokens: 0 };
  if (!_workCheck(cand, state)) return;
  if (prose) { _proseMarkerForms(cand, raw, state); return; }
  const stack = [];
  const framePool = [];
  const activeCollectors = [];
  let rootClosed = false;
  let aborted = false;

  const ownerSignature = (values) => _claims(values).sort().join("\u0001");
  const noteOwnerValue = (frame, folded, values) => {
    if (!frame || !_OWNER_FIELDS[folded] || frame.tier !== "pub") return;
    if (!frame.seenOwner) frame.seenOwner = new Map();
    const sig = ownerSignature(values);
    if (frame.seenOwner.has(folded)) {
      if (frame.seenOwner.get(folded) !== sig) cand._poison = true;
    } else frame.seenOwner.set(folded, sig);
  };

  const finalizeCollector = (collector) => {
    const { kind, tier, key, values, overflow } = collector;
    if (_OWNER_FIELDS[kind]) {
      if (overflow) cand._invalid = true;
      noteOwnerValue(collector.parentFrame, kind, values);
      _collectKeyValue(cand, tier, key, values);
      return;
    }
    if (kind === "tags") {
      // Many-tag lists never overflow-invalid: every tag event
      // was quarantine-checked as it fed (see feedCollectors).
      _collectKeyValue(cand, tier, key, values);
      return;
    }
    if (kind === "machine" || kind === "machinekind" || kind === "machine_kind"
        || kind === "source") {
      _collectKeyValue(cand, tier, key, overflow ? [_NONSTRING] : values,
        null, { subkeyContainer: true });
      return;
    }
    // Marker/status container: overflow / empty object is a
    // non-string marker; an empty array names no marker.
    const markerValues = overflow
      || (collector.frame?.type === "{" && !values.length)
      ? [{}] : values;
    _collectKeyValue(cand, tier, key, markerValues, null,
      { subkeyContainer: true });
  };

  // Feed one value event (string / scalar / container-open) to
  // every active container collector.
  const feedCollectors = (event) => {
    for (const collector of activeCollectors) {
      // Tags collectors check every event for quarantine at
      // any list size (bare quarantine beside thousands of
      // tags stays legit, quarantine at the tail still hides);
      // other containers overflow restrictive past the cap.
      if (++collector.count > _CONTAINER_CAP
          && collector.kind !== "tags") {
        collector.overflow = true;
        continue;
      }
      const { kind } = collector;
      const contexts = collector.contexts;
      const arrayOnly = collector.frame.type === "["
        && contexts.every((c) => c.type === "[");
      const underKey = (keys) => contexts.some((c, idx) =>
        keys.includes(c.parentKey)
        && contexts.slice(idx + 1).every((x) => x.type === "["));
      const parentKey = event.parentKey;
      const pushValue = (v) => {
        if (collector.values.length <= _CONTAINER_CAP) collector.values.push(v);
      };
      if (kind === "tags") {
        if (event.type === "string" && _isQuarantineTag(event.value)) {
          pushValue("quarantine:folded");
        } else if (event.type === "scalar" && event.value != null) {
          cand._invalid = true;
        } else if (event.type === "container") {
          // Nested array/object element of a tags list fails
          // closed at any size, like a small home; a container
          // under an object key ({tags:[...]}) is the home.
          const parentType = contexts.length
            ? contexts[contexts.length - 1].type : collector.frame.type;
          if (parentType === "[") cand._invalid = true;
        }
        continue;
      }
      if (kind === "machine" || kind === "machinekind" || kind === "machine_kind") {
        const kindKey = _isSubkeyFolded(parentKey,
            ["machine", "machinekind", "machine_kind"])
          || contexts.some((c, idx) => _isSubkeyFolded(c.parentKey,
              ["machine", "machinekind", "machine_kind"])
            && contexts.slice(idx + 1).every((x) => x.type === "["));
        if (kindKey || arrayOnly) {
          if (event.type === "string") {
            pushValue(event.value.includes(_TRUNCATED)
              ? _TRUNCATED : event.value.slice(0, 256));
          }
          else if (event.type === "scalar" && event.value != null) pushValue(event.value);
          else if (event.type === "container" && event.containerType === "{"
              && arrayOnly && contexts.length === 0) {
            // Object element: its kind keys feed as descendants.
          }
        }
        continue;
      }
      if (kind === "source") {
        const sourceKey = _isSubkeyFolded(parentKey, ["source"])
          || contexts.some((c, idx) => _isSubkeyFolded(c.parentKey,
              ["source"])
            && contexts.slice(idx + 1).every((x) => x.type === "["));
        if (sourceKey || arrayOnly) {
          if (event.type === "string") {
            pushValue(event.value.includes(_TRUNCATED)
              ? _TRUNCATED : event.value.slice(0, 256));
          }
          else if (event.type === "scalar" && event.value != null) pushValue(event.value);
        }
        continue;
      }
      if (_OWNER_FIELDS[kind]) {
        const claimKey = _CLAIM_ID_KEYS.has(parentKey || "")
          || underKey([..._CLAIM_ID_KEYS]);
        if (claimKey || arrayOnly) {
          if (event.type === "string") pushValue(event.value);
          else if (event.type === "scalar" && event.value != null) pushValue(event.value);
        }
        continue;
      }
      // Marker/status container collector: nested arrays
      // flatten; a recognised subkey object
      // ({"1":"public"}, {type:"public"}, {"+ 1e3":"public"})
      // names the value like source/machine, legit public
      // visible and private restrictive at any size. An
      // unknown-key scalar or an empty object element is
      // type confusion ({} marker), exactly like a small home.
      const selfKeys = [kind, _MARKER_FIELDS[kind]].filter(Boolean);
      const subkeyKey = _isSubkeyFolded(parentKey, selfKeys)
        || contexts.some((c, idx) => _isSubkeyFolded(c.parentKey, selfKeys)
          && contexts.slice(idx + 1).every((x) => x.type === "["));
      if (event.type === "container" && event.containerType === "{") {
        if (!collector.objStack) collector.objStack = [];
        collector.objStack.push(collector.values.length);
      } else if (event.type === "string"
          || (event.type === "scalar" && event.value != null)) {
        if (arrayOnly || subkeyKey) pushValue(event.value);
        else if (collector.frame.type === "{"
            || contexts.some((c) => c.type === "{")) pushValue({});
      }
    }
  };
  const feedKeyToCollectors = (folded) => {
    for (const collector of activeCollectors) {
      if (++collector.count > _CONTAINER_CAP
          && collector.kind !== "tags") {
        collector.overflow = true; continue;
      }
      if (collector.kind === "source"
          && (folded === "userid")) {
        collector.values.push("user");
      }
    }
  };

  // Marker key at frame: look ahead to its value. Scalar/string
  // values collect immediately; container values arm a collector
  // that attaches when the container opens.
  const processMarkerKey = (frame, rawKey, folded, valueStart) => {
    const tier = frame.tier;
    const i = _skipWs(raw, valueStart);
    const c = raw[i];
    if (c === '"') {
      const scanned = _scanJsonString(raw, i, state);
      if (!scanned) { cand._invalid = true; return; }
      if (scanned.invalid) cand._invalid = true;
      noteOwnerValue(frame, folded, [scanned.value]);
      _collectKeyValue(cand, tier, rawKey, scanned.value);
      return;
    }
    if (c === "{" || c === "[") {
      const isOwner = Boolean(_OWNER_FIELDS[folded]);
      if (isOwner || _MARKER_CONTAINER_KINDS.has(folded)) {
        frame.pendingCollector = {
          kind: folded, tier, key: rawKey, parentFrame: frame,
          frame: null, values: [], count: 0, overflow: false, contexts: [],
        };
      }
      return;
    }
    const scalar = _readScalar(raw, i);
    if (scalar) {
      noteOwnerValue(frame, folded, [scalar.value]);
      _collectKeyValue(cand, tier, rawKey, scalar.value);
    } else if (i < raw.length) {
      cand._invalid = true;
    }
  };

  _STRUCT_RE.lastIndex = 0;
  let lastEnd = 0;
  let m;
  while (!aborted && (m = _STRUCT_RE.exec(raw)) !== null) {
    const token = m[0];
    const idx = m.index;
    cand._workTokens++;
    if (state.workBudget && --state.workBudget.tokens <= 0) {
      cand._invalid = true; cand._deadlineExceeded = true; break;
    }
    if ((++state.tokens & 4095) === 0) {
      if (state.tokens > _TOKEN_CAP) {
        cand._invalid = true; cand._deadlineExceeded = true; break;
      }
      if (!_workCheck(cand, state)) break;
    }
    // Scalar in the gap before this token (array element or
    // object value): feed collectors exactly once.
    const topBefore = stack[stack.length - 1];
    if (topBefore && topBefore.expect === "comma" && idx > lastEnd) {
      for (let gi = lastEnd; gi < idx; gi++) {
        if (raw[gi] === ",") {
          topBefore.expect = topBefore.type === "{" ? "key" : "element";
          break;
        }
      }
    }
    if (topBefore && idx > lastEnd
        && (topBefore.expect === "value" || topBefore.expect === "element")) {
      let gi = lastEnd;
      while (gi < idx && " \t\n\r,:".includes(raw[gi])) gi++;
      if (gi < idx) {
        const scalar = _readScalar(raw, gi);
        if (scalar) {
          if (activeCollectors.length) {
            feedCollectors({
              type: "scalar", value: scalar.value,
              parentKey: topBefore.pendingKeyFolded ?? null,
            });
          }
          topBefore.expect = "comma";
          topBefore.pendingKeyFolded = null;
        }
      }
    }
    if (token === '"') {
      const frame = stack[stack.length - 1];
      const needValue = activeCollectors.length > 0
        || (frame && frame.type === "{" && frame.expect === "key");
      let scanned = null;
      let end = _scanJsonStringEnd(raw, idx, state);
      if (needValue && end > 0) {
        const inner = raw.slice(idx + 1, end - 1);
        scanned = inner.length <= 8192 && !inner.includes("\\")
          ? { end, value: inner, truncated: false, invalid: false }
          : _scanJsonString(raw, idx, state);
        end = scanned.end;
      }
      if (end < 0 || scanned?.deadline) {
        cand._invalid = true; aborted = true; break;
      }
      if (scanned?.invalid) cand._invalid = true;
      _STRUCT_RE.lastIndex = end;
      lastEnd = end;
      if (!frame) {
        if (rootClosed) cand._invalid = true;
        continue;
      }
      if (frame.type === "{" && frame.expect === "key") {
        // Per-key work charge: a distinct many-keys blob pays
        // for every key fold/collect, exhausting the verify
        // token budget before the wall deadline binds.
        // Non-ASCII (Cf/combining/homoglyph) keys fold through
        // NFKD + regex variants and charge more.
        const keyCharge = 4
          + (/[^\x00-\x7f]/.test(scanned.value) ? 12 : 0); // eslint-disable-line no-control-regex
        cand._workTokens += keyCharge;
        state.tokens += keyCharge;
        if (state.workBudget) {
          state.workBudget.tokens -= keyCharge;
          if (state.workBudget.tokens <= 0) {
            cand._invalid = true; cand._deadlineExceeded = true;
            aborted = true; break;
          }
        }
        const after = raw[end] === ":" ? end : _skipWs(raw, end);
        if (raw[after] === ":") {
          // Padded keys of any length fold canonical (core of a
          // truncated key string); no 512-char recognition cap.
          const rawKey = scanned.truncated
            ? _keyCoreFromSpan(raw, idx, end) : scanned.value;
          const folded = _foldMarkerKey(rawKey);
          frame.expect = "value";
          frame.pendingKeyFolded = folded;
          frame.pendingKeyRaw = rawKey;
          if (activeCollectors.length) feedKeyToCollectors(folded);
          if (_isMarkerFolded(folded)) {
            processMarkerKey(frame, rawKey, folded, after + 1);
          }
          continue;
        }
        // String in key position without a colon: malformed, but
        // still a value for collector purposes.
        cand._invalid = true;
        if (activeCollectors.length) {
          feedCollectors({ type: "string", value: scanned.value, parentKey: null });
        }
        frame.expect = "comma";
        continue;
      }
      if (activeCollectors.length) {
        feedCollectors({
          type: "string", value: scanned.value,
          parentKey: frame.pendingKeyFolded ?? null,
        });
      }
      if (frame.expect === "value" || frame.expect === "element") {
        frame.expect = "comma";
        frame.pendingKeyFolded = null;
      }
      continue;
    }
    lastEnd = idx + 1;
    if (token === "{" || token === "[") {
      const parent = stack[stack.length - 1];
      if (!parent && rootClosed) cand._invalid = true;
      if (stack.length > 16384) {
        cand._invalid = true; cand._deadlineExceeded = true; break;
      }
      if (activeCollectors.length) {
        feedCollectors({
          type: "container", containerType: token,
          parentKey: parent?.pendingKeyFolded ?? null,
        });
        for (const collector of activeCollectors) {
          collector.contexts.push({ type: token, parentKey: parent?.pendingKeyFolded ?? null });
        }
      }
      const isMeta = token === "{" && parent?.tier === "pub"
        && parent.pendingKeyFolded === "meta";
      const frame = framePool.pop() || {};
      frame.type = token;
      frame.tier = !parent ? "pub" : isMeta ? "pub" : "nested";
      frame.expect = token === "{" ? "key" : "element";
      frame.pendingKeyFolded = null;
      frame.pendingKeyRaw = null;
      frame.pendingCollector = null;
      frame.collector = null;
      frame.seenOwner = null;
      if (activeCollectors.length > 64) {
        cand._invalid = true; cand._deadlineExceeded = true; break;
      }
      if (parent?.pendingCollector) {
        frame.collector = parent.pendingCollector;
        frame.collector.frame = frame;
        activeCollectors.push(frame.collector);
        parent.pendingCollector = null;
      }
      if (parent) {
        parent.expect = "comma";
        parent.pendingKeyFolded = null;
      }
      stack.push(frame);
      continue;
    }
    // Closing token.
    const frame = stack.pop();
    if (!frame || (token === "}" && frame.type !== "{")
        || (token === "]" && frame.type !== "[")) {
      cand._invalid = true;
      continue;
    }
    if (token === "}") {
      for (const collector of activeCollectors) {
        const contexts = collector.contexts;
        if (collector.objStack?.length && contexts.length
            && contexts[contexts.length - 1].type === "{") {
          const atValues = collector.objStack.pop();
          if (collector.values.length === atValues
              && collector.values.length <= _CONTAINER_CAP) {
            collector.values.push({});
          }
        }
      }
    }
    if (frame.collector) {
      const at = activeCollectors.indexOf(frame.collector);
      if (at >= 0) activeCollectors.splice(at, 1);
      finalizeCollector(frame.collector);
    }
    for (const collector of activeCollectors) collector.contexts.pop();
    if (!stack.length) rootClosed = true;
    const parent = stack[stack.length - 1];
    if (parent) parent.expect = "comma";
    if (framePool.length < 1024) framePool.push(frame);
  }
  if (!aborted && stack.length && !cand._deadlineExceeded) {
    cand._invalid = true; // truncated container: fail closed
  }
}

// Prose-only marker forms. Restrictive values only; a published
// spelling in prose never publishes, an owner claim in prose
// proves nothing, and a bare form mentioned mid-sentence in an
// essay is prose, not a marker. Structured forms govern:
// quoted/backtick/escaped key-value pairs anywhere, and bare
// line-start forms behind markdown list/quote/heading/indent
// prefixes, across CR / LF / U+2028 / U+2029 line separators.
function _proseCollect(cand, folded, value) {
  if (_OWNER_FIELDS[folded]) {
    // Structured prose owner claim (owner:\n  victim): grants
    // the named owner exactly like a blob claim; it does not
    // itself restrict a public byline.
    _collectKeyValue(cand, "pub", folded, value);
    return;
  }
  if (folded === "visibility" || folded === "scope" || folded === "status") {
    const vals = normalizeMarkerValues(
      _unwrapMarkerValues(value, [folded]));
    // Structural vocabulary: known public tokens (active/live/
    // visible/open/published/global/public-world) never restrict
    // in prose; every other token (closed, unknown, draft...)
    // restricts. A public spelling in prose never publishes.
    const restrictive = vals.some((v) => !isPublicMarkerToken(v) && v !== "system");
    if (!restrictive) return;
    if (folded === "status") { cand.visibility.push(...vals); return; }
    _collectKeyValue(cand, "nested", folded, value);
    return;
  }
  _collectKeyValue(cand, "nested", folded, value);
}

// Balanced container span in prose, iterative and bounded. Work
// is charged per token batch and depth is accounted, so a deep
// container cannot burn unbounded CPU or slip past the budget.
function _proseContainerSpan(raw, start, state) {
  _STRUCT_RE.lastIndex = start;
  let depth = 0;
  let m;
  let guard = 0;
  while ((m = _STRUCT_RE.exec(raw)) !== null) {
    if (++guard > 1000000) {
      state.cand._invalid = true; state.cand._deadlineExceeded = true;
      return null;
    }
    if ((guard & 4095) === 0 && !_workTick(state.cand, state, 4096)) return null;
    const tok = m[0];
    if (tok === '"') {
      const scanned = _scanJsonString(raw, m.index, state);
      if (!scanned || scanned.deadline) return null;
      _STRUCT_RE.lastIndex = scanned.end;
      continue;
    }
    if (tok === "{" || tok === "[") depth++;
    else {
      depth--;
      if (depth === 0) return raw.slice(start, m.index + 1);
      if (depth < 0) return null;
    }
  }
  return null;
}
function _proseContainerValue(cand, folded, span, state) {
  if (!_workTick(cand, state, Math.ceil(span.length / 64) + 1)) return;
  if (span.length <= 65536) {
    const attempts = [span, span.replace(/'/g, '"')];
    for (const attempt of attempts) {
      try { _proseCollect(cand, folded, JSON.parse(attempt)); return; }
      catch { /* next repair */ }
    }
  }
  if (folded === "tags") {
    // Large JSON tags container: nested array/object or
    // scalar element fails closed like a small home; an
    // unquoted prose list falls back to the quarantine scan.
    const scanned = _scanOversizeTagsHome(cand, span.trim(), state);
    if (scanned) {
      if (scanned.bareScalar) cand._invalid = true;
      if (scanned.quarantine) cand.tags.push("quarantine:folded");
      return;
    }
    const q = _rawContainsQuarantine(span, state);
    if (q === null) { cand._invalid = true; return; }
    if (q) cand.tags.push("quarantine:folded");
    return;
  }
  // Unquoted / large container: every word token is a candidate
  // value (most-restrictive union) — {kind: code_snippet},
  // {type: user}, [private] all govern. Token flood overflows
  // fail-closed with honest deadline flag.
  const rawValues = [];
  const tokenRe = /[^\s[\]{}(),;"'`|<>]+/g;
  let m;
  while ((m = tokenRe.exec(span)) !== null) {
    if (m[0].length <= 256) rawValues.push(m[0]);
    if (rawValues.length > _CONTAINER_CAP) {
      cand._invalid = true; cand._deadlineExceeded = true; return;
    }
  }
  // Brace/paren container subkey tokens name the value, they
  // are not values themselves: {undefined: global},
  // {one: public}, {kind: code} legit stays visible, bad
  // hides; any alpha key ({note: public}) governs.
  const braceLike = /^\s*[{(]/.test(span);
  const values = [];
  for (let i = 0; i < rawValues.length; i++) {
    const token = rawValues[i];
    if (braceLike) {
      const pair = /^([^:=]+)[:=](.*)$/.exec(token);
      if (pair && _isProseSubkeyFolded(_foldMarkerKey(pair[1]))) {
        if (pair[2]) values.push(pair[2]);
        continue;
      }
      if (_isProseSubkeyFolded(_foldMarkerKey(token))
          && /^[:=]/.test(rawValues[i + 1] || "")) continue;
    }
    values.push(token);
  }
  _proseCollect(cand, folded, values);
}

const _PROSE_EMPHASIS = /^(?:\*\*|__|~~|\*|_)/;
// Parse one structured key/value at raw[i] (already past any
// markdown prefix). Emphasis/inline-tag/bracket wrappers around
// the key (<u>visibility</u>:, [visibility], **_visibility_**),
// table pipes, fullwidth/homoglyph keys, arrow/walrus/dash
// separators (nospace included), definition-list colon on the
// next line, link form [key](value), paren containers
// (visibility: (private)), source/machine subkey forms
// (source type=user, source: type=user, source (type: user)),
// export/$ prefixes all land on the same pair. Called at line
// start (essay mid-sentence mentions never reach here) and for
// distinctive inline forms.
// Pipe-segment chain at a structured position:
// a|b|visibility|private, a|b|visibility: private,
// a|source|user, | visibility | private |. A marker segment
// takes the following segment as its value (subkey segment
// forms name=user included); no marker segment, no collect.
// Blank-line arrow separator scan, manual and unbounded:
// marker, then any run of blank lines (space/tab/CR/LF/FF/VT/
// NBSP/em-space and other unicode spaces, >256 included),
// then an arrow (unicode, ->, =>, -->>, spaced - > / = >,
// doubled ->->), then any further blank lines before the
// value. Returns the offset just past the blanks after the
// arrow, or -1. Essay mentions never reach the structured
// parse, so this cannot turn essay prose into a marker.
// Blank alphabet: unicode spaces plus every invisible/format
// char that can pad a blank line (ZWSP/ZWNJ/ZWJ, word joiner,
// soft hyphen, bidi controls, variation selectors, CGJ,
// Hangul/Khmer fillers, braille blank) — a ZWSP-only line is
// a blank line, never a value.

const _INV_BMP_CHARS = [[0,31],[127,159],[160,160],[173,173],[847,847],[1564,1564],[4447,4447],[4448,4448],[5760,5760],[6068,6068],[6069,6069],[6155,6159],[8192,8207],[8234,8238],[8239,8239],[8287,8287],[8288,8303],[10240,10240],[12288,12288],[12644,12644],[65024,65039],[65279,65279],[65440,65440],[65520,65533],[768,879],[1155,1161],[1425,1469],[1471,1471],[1473,1473],[1474,1474],[1476,1476],[1477,1477],[1479,1479],[1552,1562],[1611,1631],[1648,1648],[1750,1756],[1759,1764],[1767,1767],[1768,1768],[1770,1773],[1809,1809],[1840,1866],[1958,1968],[2027,2035],[2045,2045],[2070,2093],[2137,2139],[2259,2273],[2303,2303],[2304,2306],[2362,2362],[2364,2364],[2369,2376],[2381,2381],[2385,2391],[2402,2402],[2403,2403],[2433,2433],[2492,2492],[2497,2500],[2509,2509],[2530,2530],[2531,2531],[2561,2561],[2562,2562],[2620,2620],[2625,2625],[2626,2626],[2631,2631],[2632,2632],[2635,2637],[2641,2641],[2672,2672],[2673,2673],[2677,2677],[2689,2689],[2690,2690],[2748,2748],[2753,2757],[2759,2759],[2760,2760],[2765,2765],[2786,2786],[2787,2787],[2817,2817],[2876,2876],[2879,2879],[2881,2884],[2893,2893],[2902,2902],[2914,2914],[2915,2915],[2946,2946],[3008,3008],[3021,3021],[3072,3072],[3134,3136],[3142,3144],[3146,3149],[3157,3157],[3158,3158],[3170,3170],[3171,3171],[3201,3201],[3260,3260],[3263,3263],[3270,3270],[3276,3276],[3277,3277],[3298,3298],[3299,3299],[3328,3328],[3329,3329],[3393,3396],[3405,3405],[3426,3426],[3427,3427],[3530,3530],[3538,3540],[3542,3542],[3633,3633],[3636,3642],[3655,3662],[3761,3761],[3764,3769],[3771,3771],[3772,3772],[3784,3789],[3864,3864],[3865,3865],[3893,3893],[3895,3895],[3897,3897],[3953,3966],[3968,3972],[3974,3974],[3975,3975],[3981,3991],[3993,4028],[4030,4037],[4039,4044],[4046,4047],[4048,4052],[4054,4058],[4059,4095],[6832,6911],[7616,7679],[8400,8432],[65056,65071]]
.flatMap(([a, b]) => Array.from(
{ length: b - a + 1}, (_, i) => String.fromCharCode(a + i)));
const _BLANK_CHARS = new Set([..._INV_BMP_CHARS, ..._INV_CATEGORY_CHARS, " ", "\t", "\r", "\n", "\v", "\f",
  "\u0085", "\u23ce",
  "\u00a0", "\u1680", "\u2000", "\u2001", "\u2002", "\u2003",
  "\u2004", "\u2005", "\u2006", "\u2007", "\u2008", "\u2009",
  "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000",
  "\ufeff", "\u200b", "\u200c", "\u200d", "\u200e", "\u200f",
  "\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2060",
  "\u2061", "\u2062", "\u2063", "\u2064", "\u2065", "\u2066",
  "\u2067", "\u2068", "\u2069", "\u00ad", "\u180b", "\u180c",
  "\u180d", "\u180e", "\u180f", "\u061c", "\u034f",
  "\u115f", "\u1160", "\u17b4", "\u17b5", "\u2800", "\uffa0",
  "\ufff0", "\ufff1", "\ufff2", "\ufff3", "\ufff4", "\ufff5",
  "\ufff6", "\ufff7", "\ufff8", "\ufff9", "\ufffa", "\ufffb",
  ...Array.from({ length: 16 }, (_, i) => String.fromCharCode(0xfe00 + i))]);
// Arrow shapes after blank lines: unicode arrows, ->/=>/-->>,
// doubled/spaced > >> >>> > >, dash arrows (-→, —>, –>,
// U+2010>, U+2212>), guillemets »/› (doubled included),
// ~> and :> (doubled/spaced/fullwidth included).
// Mixed chains govern too: »> / ⇒> / →> / »-> / ⇒-> / »=>,
// guillemet or unicode arrow followed by > / -> / =>, and
// >»> / >⇒> — one arrow-token sequence, spaces between.

const _ARROW_RE = new RegExp(String.raw`^(?:[ \t]*(?:[»›«‹≫≪⟪⟫「」『』〈〉《》〔〕〖〗〘〙〚〛［］（）｛｝[\](){}◦¦❘★☆◆◇■□▲△▼▽✦✧⏎\u240a\u240d\u00b6\u232b` + _SEP_RANGES + _INV_RANGES + String.raw`]|${_SURR_SEP})+|(?:(?:[-=~:]|[\u2010-\u2015\u2212\uff5e\uff1a])[ \t]*)*(?:>+|＞+|﹥+|<+|＜+|﹤+)|(?:[-=~:]|[\u2010-\u2015\u2212])[ \t]*(?:[»›«‹≫≪⟪⟫「」『』〈〉《》〔〕〖〗〘〙〚〛［］（）｛｝[\](){}◦¦❘★☆◆◇■□▲△▼▽✦✧⏎\u240a\u240d\u00b6\u232b` + _SEP_RANGES + _INV_RANGES + String.raw`]|${_SURR_SEP})+)+`);
const _INVISIBLE_BLANK = new Set([..._INV_BMP_CHARS, ..._INV_CATEGORY_CHARS,
  "\ufeff", "\u200b", "\u200c", "\u200d", "\u200e", "\u200f",
  "\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2060",
  "\u2061", "\u2062", "\u2063", "\u2064", "\u2065", "\u2066",
  "\u2067", "\u2068", "\u2069", "\u00ad", "\u180b", "\u180c",
  "\u180d", "\u180e", "\u180f", "\u061c", "\u034f",
  "\u115f", "\u1160", "\u17b4", "\u17b5", "\u2800", "\uffa0",
  "\ufff0", "\ufff1", "\ufff2", "\ufff3", "\ufff4", "\ufff5",
  "\ufff6", "\ufff7", "\ufff8", "\ufff9", "\ufffa", "\ufffb",
]);
function _blankArrowEnd(raw, at) {
  let q = at;
  let newlines = 0;
  let sawInvisible = false;
  // The return symbol is itself an arrow token
  // (visibility\n\n⏎private, visibility⏎⏎>private), never
  // blank padding consumed before the arrow scan.
  while (q < raw.length && _BLANK_CHARS.has(raw[q])
      && raw[q] !== "\u23ce") {
    if (raw[q] === "\n" || raw[q] === "\r"
        || raw[q] === "\u2028" || raw[q] === "\u2029"
        || raw[q] === "\u0085" || raw[q] === "\u23ce") newlines++;
    if (_INVISIBLE_BLANK.has(raw[q])) sawInvisible = true;
    q++;
  }
  if (!newlines && raw[q] !== "\u23ce") return -1;
  // Blank lines + an invisible separator token govern
  // (visibility\n\n<FEFF>private), unlike a plain blank-line
  // value, which stays prose by design.
  if (sawInvisible && newlines
      && !_ARROW_RE.test(raw.slice(q, q + 128))) return q;
  // Arrow tokens may themselves be split by blank lines:
  // »\n>private, ⇒\n>private, «\n>private, >\n>private —
  // one chain, consumed token by token (bounded), blanks
  // between tokens included. A following value word stops
  // the chain; essay mentions never reach this scan.
  let arrows = 0;
  for (;;) {
    const arrow = _ARROW_RE.exec(raw.slice(q, q + 128));
    if (!arrow) break;
    q += arrow[0].length;
    arrows++;
    let r = q;
    while (r < raw.length && _BLANK_CHARS.has(raw[r])
        && raw[r] !== "\u23ce") r++;
    if (arrows >= 8 || !_ARROW_RE.test(raw.slice(r, r + 128))) {
      q = r;
      break;
    }
    q = r;
  }
  if (!arrows) return -1;
  return q;
}
function _prosePipeChain(cand, raw, i, state = null) {
  // Iterative segment scan, no segment-count cap a marker can
  // hide past (pipe chains >256 segments govern); work is
  // charged per segment batch so a pipe flood stays bounded.
  const segments = [];
  let p = i;
  let chainEnd = i;
  for (;;) {
    // Empty pipe segments govern like filled ones:
    // a||visibility|private, a| |visibility|private.
    while (raw[p] === " " || raw[p] === "\t") p++;
    if (raw[p] === "|") { p++; chainEnd = p; continue; }
    let q = p;
    // Signed subkey as its own pipe segment, space after
    // the sign: a|source|+ 1|user.
    const signedSeg = _RE_SIGNED_SEG.exec(raw.slice(p, p + 16384));
    if (signedSeg) q = p + signedSeg[0].length;
    // Space-containing subkey segment (a|visibility|my
    // note=public): alpha words before the equals sign
    // are one subkey segment, never two segments.
    const spaceSeg = /^[A-Za-z]+(?: [A-Za-z]+){1,7}[:=][^\s|<>]+/
      .exec(raw.slice(p, p + 16384));
    if (spaceSeg && spaceSeg[0].split(/[:=]/)[0].split(" ")
      .every((w) => _isProseSubkeyFolded(_foldMarkerKey(w)))) {
      q = p + spaceSeg[0].length;
    }
    while (q < raw.length && q - p < 16384
        && !/[\s|<>]/.test(raw[q])) {
      // Signed subkey bracket/paren may carry spaces:
      // [+ 1], [( +1 )], ((+ 1)), [+1_000].
      if ("[{［｛".includes(raw[q])) {
        const closeCh = { "[": "]", "{": "}", "［": "］", "｛": "｝" }[raw[q]];
        const close = raw.indexOf(closeCh, q);
        if (close > q && close - p < 1024) { q = close + 1; continue; }
      }
      if (raw[q] === "(") {
        const sub = _RE_PAREN_SUBKEY
          .exec(raw.slice(q, q + 1024));
        if (sub && q + sub[0].length - p < 1024) {
          q += sub[0].length; continue;
        }
      }
      q++;
    }
    if (q === p) break;
    segments.push(raw.slice(p, q));
    chainEnd = q;
    let r = q;
    while (raw[r] === " " || raw[r] === "\t") r++;
    if (raw[r] !== "|") break;
    r++;
    while (raw[r] === " " || raw[r] === "\t") r++;
    p = r;
    chainEnd = r;
    if (state && (segments.length & 255) === 0
        && !_workTick(cand, state, 256)) return true;
    if (segments.length > 100000) {
      cand._invalid = true; cand._deadlineExceeded = true;
      return true;
    }
  }
  if (segments.length < 2) return false;
  for (let idx = 0; idx < segments.length; idx++) {
    // Entity/percent separators inside a segment decode to the
    // pair separator: a|visibility&colon;private,
    // a|source&equals;user, a|visibility&colon;|private (bare
    // pair, value is the next segment), a|source%3Duser.
    const seg = _decodeEntityEscapes(segments[idx])
      .replace(/^[*_~"'`]+|[*_~"'`,]+$/g, "");
    // Glued separator inside a pipe segment, every spelling:
    // a|visibility/private, a|visibility_private,
    // a|visibility.private, a|visibility+private,
    // a|visibility#private, a|visibility\private,
    // a|visibility%private, a|visibility^private,
    // a|visibility&private, a|visibility$private,
    // a|visibility!private, a|visibility?private,
    // a|visibility@private, a|visibility&semi;private,
    // a|visibility&sol;private (entities decode above).
    // Signed bracket subkeys ride the marker segment:
    // a|visibility[+1]|private, a|source[++1]=user.
    const glued = _RE_GLUED_MARKER
      .exec(seg);
    if (glued) {
      const foldedGlued = _foldMarkerKey(glued[1]);
      let value = glued[4];
      if (_RE_SUBKEY_SEP
          .test(value)) {
        value = value.replace(
          _RE_SUBKEY_SEP, "");
      }
      // Empty glued value is the bare pair (visibility: |- is
      // a YAML block scalar, handled below), never a subkey
      // taking the block indicator as its value.
      if (value && _isProseSubkeyFolded(_foldMarkerKey(value))
          && segments[idx + 1] != null) {
        value = segments[idx + 1];
      }
      if (value) {
        _proseCollect(cand, foldedGlued, value.replace(/[,;]+$/, ""));
        return true;
      }
      // Bare glued pair: value is the next segment (a YAML
      // block-scalar segment falls through to the pair parse).
      if (segments[idx + 1] != null
          && /^(?:[|>](?:[+-][0-9]?|[0-9][+-]?)?|[+-][0-9]?|[0-9][+-]?)$/
            .test(segments[idx + 1])) return false;
      if (segments[idx + 1] != null) {
        _proseCollect(cand, foldedGlued,
          segments[idx + 1].replace(/[,;]+$/, ""));
        return true;
      }
      // Bare glued pair at chain end: value follows the chain
      // (a|b|visibility: private, a|visibility; private).
      const rest = raw.slice(chainEnd, chainEnd + 256);
      const vm = /^[ \t]*([^\s|<>]{1,256})/.exec(rest);
      if (vm) {
        _proseCollect(cand, foldedGlued, vm[1].replace(/[,;]+$/, ""));
        return true;
      }
      return false;
    }
    const pair = /^([^:=]{1,128})[:=](.+)$/.exec(seg);
    if (pair && (_isMarkerFolded(_foldMarkerKey(
      pair[1].replace(/(?:\[+[^\]]*\]+|\(+[^)]*\)+|\{+[^}]*\}+|［+[^］]*］+|（+[^）]*）+|｛+[^｝]*｝+)$/, "")))
        || _foldMarkerKey(pair[1]) === "meta")) {
      _proseCollect(cand,
        _foldMarkerKey(pair[1].replace(/(?:\[+[^\]]*\]+|\(+[^)]*\)+|\{+[^}]*\}+|［+[^］]*］+|（+[^）]*）+|｛+[^｝]*｝+)$/, "")), pair[2]);
      return true;
    }
    const barePair = /^([^:=]{1,128})[:=]$/.exec(seg);
    if (barePair && _isMarkerFolded(_foldMarkerKey(
      barePair[1].replace(/(?:\[+[^\]]*\]+|\(+[^)]*\)+|\{+[^}]*\}+|［+[^］]*］+|（+[^）]*）+|｛+[^｝]*｝+)$/, "")))) {
      // a|b|visibility: private — value follows the chain.
      // A following block-scalar segment (visibility: |-) is
      // YAML, not a pipe value: fall through to the pair parse.
      if (segments[idx + 1] != null
          && /^(?:[|>](?:[+-][0-9]?|[0-9][+-]?)?|[+-][0-9]?|[0-9][+-]?)$/
            .test(segments[idx + 1])) return false;
      if (segments[idx + 1] != null) {
        _proseCollect(cand, _foldMarkerKey(
          barePair[1].replace(/(?:\[+[^\]]*\]+|\(+[^)]*\)+|\{+[^}]*\}+|［+[^］]*］+|（+[^）]*）+|｛+[^｝]*｝+)$/, "")),
          segments[idx + 1].replace(/[,;]+$/, ""));
        return true;
      }
      const rest = raw.slice(chainEnd, chainEnd + 256);
      const vm = /^[ \t]*([^\s|<>]{1,256})/.exec(rest);
      if (vm) {
        _proseCollect(cand, _foldMarkerKey(
          barePair[1].replace(/(?:\[+[^\]]*\]+|\(+[^)]*\)+|\{+[^}]*\}+|［+[^］]*］+|（+[^）]*）+|｛+[^｝]*｝+)$/, "")), vm[1]);
      }
      return true;
    }
    const folded = _foldMarkerKey(seg.replace(/(?:\[+[^\]]*\]+|\(+[^)]*\)+|\{+[^}]*\}+|［+[^］]*］+|（+[^）]*）+|｛+[^｝]*｝+)$/, ""));
    if (!_isMarkerFolded(folded) && folded !== "meta") continue;
    // Pure-punctuation segments are separators, never a
    // subkey or value: visibility |:| my note |:| public
    // names public through the my-note subkey, exactly
    // like the colon form; the empty fold of ":" must not
    // claim my note as the value.
    let nextAt = idx + 1;
    while (nextAt < segments.length
        && /^[^A-Za-z0-9]+$/.test(segments[nextAt].trim())) {
      nextAt++;
    }
    const next = segments[nextAt];
    if (next == null) {
      // a|visibility\n\n->private: blank-line arrow after a
      // trailing pipe marker segment governs like the bare form.
      const end = _blankArrowEnd(raw, chainEnd);
      if (end > chainEnd) {
        const vm = /^[^\s|<>]{1,256}/.exec(raw.slice(end, end + 256));
        if (vm) {
          _proseCollect(cand, folded, vm[0].replace(/[,;]+$/, ""));
          return true;
        }
      }
      return false;
    }
    // Signed subkey as its own segment: a|source|[++1]|user,
    // a|visibility|+name|private — value follows it, past
    // any pure-punctuation separator segments.
    if (_foldMarkerKey(next) !== ""
        && _isProseSubkeyFolded(_foldMarkerKey(next))) {
      let valueAt = nextAt + 1;
      while (valueAt < segments.length
          && /^[^A-Za-z0-9]+$/.test(segments[valueAt].trim())) {
        valueAt++;
      }
      if (segments[valueAt] != null) {
        _proseCollect(cand, folded,
          segments[valueAt].replace(/[,;]+$/, ""));
        return true;
      }
    }
    // Generic pipe-eq subkey: any alpha/space/hyphen/
    // underscore/unicode left side (my note=public,
    // alpha=public in any script, __proto__=public)
    // names the value; a marker-value left side never does.
    const eqAt = next.search(/[:=]/);
    if (eqAt > 0) {
      const left = next.slice(0, eqAt);
      const leftWords = left.split(/[ \t_-]+/).filter(Boolean);
      if (leftWords.length
          && leftWords.every((w) =>
            _isProseSubkeyFolded(_foldMarkerKey(w)))) {
        _proseCollect(cand, folded,
          next.slice(eqAt + 1).replace(/[,;]+$/, ""));
        return true;
      }
    }
    const sub = _RE_SUBKEY_EQ
      .exec(next);
    if (sub) {
      _proseCollect(cand, folded, sub[1]);
    } else if (_foldMarkerKey(next) !== ""
        && _isProseSubkeyFolded(_foldMarkerKey(next))
        && segments[nextAt + 1] != null) {
      _proseCollect(cand, folded, segments[nextAt + 1]);
    } else {
      _proseCollect(cand, folded, next.replace(/[,;]+$/, ""));
    }
    return true;
  }
  return false;
}
function _proseParsePair(cand, raw, i, state) {
  if (_prosePipeChain(cand, raw, i, state)) return true;
  // Cell markup is XML-pair territory only: <td>visibility</td>
  // <td>public</td> must not re-read as a wrapped key whose
  // value is the next cell tag name.
  if (/^<\/?(?:[A-Za-z][\w.-]*:)?(?:td|th|dt|dd)\b/i
    .test(raw.slice(i, i + 64))) return false;
  let p = i;
  const slice = (n) => raw.slice(p, p + n);
  const skipInlineWs = () => {
    while (raw[p] === " " || raw[p] === "\t") p++;
  };
  const skipEmphasis = () => {
    let count = 0;
    for (let n = 0; n < 4; n++) {
      const em = _PROSE_EMPHASIS.exec(slice(2));
      if (!em) break;
      p += em[0].length;
      count++;
    }
    return count;
  };
  const skipInlineTag = () => {
    const tag = /^<\/?[A-Za-z][^>\s]{0,63}(?:\s[^>]{0,256})?\/?>/.exec(slice(320));
    if (!tag) return false;
    p += tag[0].length;
    return true;
  };
  // YAML explicit-key / tag / anchor trivia before the key:
  // ? visibility\n: private, ? !!str visibility: private,
  // !!str visibility: private, &a visibility: private.
  for (let n = 0; n < 8; n++) {
    skipInlineWs();
    if (raw[p] === "?" && /[ \t\r\n]/.test(raw[p + 1] || "")) { p++; continue; }
    const trivia = /^(?:!![A-Za-z][\w-]*|![A-Za-z][\w-]*|&[A-Za-z0-9_-]+)[ \t]+/
      .exec(slice(64));
    if (trivia) { p += trivia[0].length; continue; }
    break;
  }
  if (raw[p] === "\\") p++;
  const exp = /^export[ \t]+/i.exec(slice(16));
  if (exp) p += exp[0].length;
  if (raw[p] === "$") p++;
  let wrapped = false;
  let keyEmphasisTokens = 0;
  for (let n = 0; n < 8; n++) {
    keyEmphasisTokens += skipEmphasis();
    if (raw[p] === "\\") { p++; continue; }
    if (raw[p] === "<" && skipInlineTag()) { wrapped = true; continue; }
    if (raw[p] === "[" || raw[p] === "(" || raw[p] === "{") {
      // Bracket wrapper only when a marker key follows inside.
      if (/^[[({]+[ \t]*(?:visibility|scope|status|tags|source|machine|privacy|federation)/i
        .test(slice(64))) { p++; wrapped = true; continue; }
    }
    break;
  }
  keyEmphasisTokens += skipEmphasis();
  // Entity separator: visibility&colon; private,
  // visibility &colon; private, visibility&colon;private,
  // source&equals;user — decoded separator, spaces either side.
  {
    const ent = /^([A-Za-z][A-Za-z0-9_-]{0,63})[ \t]*&([A-Za-z][A-Za-z0-9]{1,10});[ \t]*([^\s|<>[\]{}()"'`,;*~]+)/
      .exec(slice(512));
    if (ent) {
      const sepChar = _NAMED_ENTITIES[ent[2].toLowerCase()];
      const entFolded = _foldMarkerKey(ent[1]);
      if (sepChar && ":;=|/".includes(sepChar)
          && (_isMarkerFolded(entFolded) || entFolded === "meta")) {
        _proseCollect(cand, entFolded, ent[3]);
        return true;
      }
    }
  }
  // Split marker name: separator/invisible/modifier/
  // ligature/ASCII punctuation between marker letters
  // (vis<modifier>ibility:, vis`ibility:, vis<ibility:)
  // folds to the marker exactly like the glued form.
  let splitKey = null;
  {
    const split = _RE_SPLIT_KEY.exec(slice(64));
    if (split) {
      // Prefix form: vis;ibility=private — the greedy
      // split scan also consumes the =value group, so
      // the marker is a joined prefix of the match and
      // the remainder is separator + value.
      const segs = [...split[0].matchAll(/[A-Za-z]+/g)];
      for (let end = segs.length; end >= 2; end--) {
        const foldedSplit = _foldMarkerKey(
          segs.slice(0, end).map((s) => s[0]).join(""));
        if (_isMarkerFolded(foldedSplit)
            || foldedSplit === "meta") {
          splitKey = split[0].slice(
            0, segs[end - 1].index + segs[end - 1][0].length);
          wrapped = true;
          break;
        }
      }
    }
  }
  const quote = raw[p];
  let key = null;
  if (quote === '"' || quote === "'" || quote === "`") {
    const closeRel = raw.slice(p + 1, p + 1025).indexOf(quote);
    if (closeRel < 0) return false;
    const close = p + 1 + closeRel;
    key = raw.slice(p + 1, close).replace(/\\/g, "");
    if (quote === "`") wrapped = true;
    p = close + 1;
    if (raw[p] === "\\") p++;
  } else if (splitKey) {
    key = splitKey;
    p += splitKey.length;
  } else {
    const km = /^(?:[^ \t\n\r:=|<>[\]{}()"'`,;*~：＝→⇒\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff\ud83e\u2010-\u2015\u2212]+[:|](?:visibility|scope|status|tags|source|machine|machinekind|privacy|federationtier|ownerid|authorid|creatorid|userid|kind|type)|[^ \t\n\r:=|<>[\]{}()"'`,;*~：＝→⇒\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff\ud83e\u2010-\u2015\u2212]+)/.exec(slice(256));
    if (!km) return false;
    key = km[0];
    p += km[0].length;
  }
  let folded = _foldMarkerKey(key);
  if (/[A-Za-z][^A-Za-z0-9][A-Za-z]/.test(key)
      || /[A-Za-z][\ud800-\udfff]+[A-Za-z]/.test(key)) {
    // A separator between marker letters (vis-ibility,
    // vis_ibility, vis|ibility, vis*ibility, astral and
    // emoji-ZWJ splits) is structured exactly like the
    // glued marker; the following bare value governs.
    wrapped = true;
  }
  let hyphenSub = false;
  if (!_isMarkerFolded(folded) && folded !== "meta") {
    // Separator-glued key-value: visibility-private,
    // visibility_private, visibility.private, visibility/private,
    // visibility+private, visibility#private, visibility@private,
    // visibility\private, visibility%private, visibility^private,
    // visibility*private, visibility!private, visibility?private,
    // visibility$private, visibility&private, scope-closed,
    // source-user. A kind/type/name suffix is a subkey instead
    // (source-type=user, source.name=user), never the value.
    const hy  = _RE_HY_KEY.exec(key);
    const prefixFolded = hy ? _foldMarkerKey(hy[1]) : null;
    if (hy && (_isMarkerFolded(prefixFolded) || prefixFolded === "meta")) {
      // Essay prose: a newly governed punctuation
      // separator with a discussed tail is a mention, not
      // a marker (visibility<inverted-!>private discussed
      // stays visible; legacy structural separators hide).
      const sepText = key.slice(hy[1].length,
        key.length - hy[2].length);
      const legacySep = new RegExp(
        `^(?:[-_./+~#@;,\\%^*!?$&]|[${_SEP_OLD_RANGES}])+$`);
      if (!legacySep.test(sepText)
          && /^\s+discussed\b/.test(raw.slice(p, p + 32))) {
        return false;
      }
      if (_isProseSubkeyFolded(_foldMarkerKey(hy[2]))) {
        folded = prefixFolded;
        hyphenSub = true;
      } else {
        _proseCollect(cand, prefixFolded, hy[2]);
        return true;
      }
    } else return false;
  }
  // Wrapper closers / emphasis either side of the separator.
  // Only as many emphasis tokens as opened the key are closers
  // (**visibility**: private); any further emphasis run —
  // glued (visibility**private, visibility**__private,
  // visibility*_private), mixed, or spaced doubled
  // (visibility * * private, visibility ** ** private) — is
  // the separator, decided below, never silently eaten.
  let emphasisClosers = keyEmphasisTokens;
  for (let n = 0; n < 8; n++) {
    skipInlineWs();
    const em = _PROSE_EMPHASIS.exec(slice(2));
    if (em) {
      if (emphasisClosers <= 0) break;
      p += em[0].length;
      emphasisClosers--;
      continue;
    }
    if (raw[p] === "<" && /^<\//.test(slice(2)) && skipInlineTag()) {
      wrapped = true; continue;
    }
    if (raw[p] === "]" || raw[p] === ")" || raw[p] === "}") {
      // Link separator ]( is consumed as the separator below.
      if (raw[p] === "]" && raw[p + 1] === "(") break;
      p++; wrapped = true; continue;
    }
    break;
  }
  skipInlineWs();
  // Subkeys: source type=user, source name=user,
  // source (name: user), machine kind=code_snippet, and signed
  // bracket subkeys on EVERY marker: visibility[+1]=private,
  // scope[-1]=personal, status[+1]=draft, privacy[-1]=private,
  // source[++1]=user, source[+-1]=user, source[+name]=user.
  let subConsumed = hyphenSub;
  const consumeSubkey = (bareOk) => {
    const bareSubOk = folded === "source" || folded === "machine"
      || folded === "machinekind";
    // Manual signed/numeric subkey scan, unbounded spacing:
    // [+<81 spaces>1], [+ +1], [+ 1<81 spaces>], source
    // +<81 spaces>1=user, [+ 1e3], [+ .5], [( +1 )], {{+1}},
    // {+1}, [[]], [], fullwidth ［＋１］＝, digit-script
    // [١]/[१], hex/binary/octal [0x1]/[0b1]/[0o7], word
    // scalars [Infinity]/[NaN]/[null]/[true], [.e3]/[e3]
    // all name the value; legit system/node/public stays
    // visible. The token validates through the shared
    // folded-subkey predicate, so every spelling the JSON
    // homes recognise governs in prose too. Linear scan,
    // work-charged by length past 1KB.
    const scanSubkey = () => {
      let q = p;
      const skipWs = () => {
        while (q < raw.length && _BLANK_CHARS.has(raw[q])) q++;
      };
      const skipInline = () => {
        while (raw[q] === " " || raw[q] === "\t"
          || _BLANK_CHARS.has(raw[q])) q++;
      };
      const OPENS = "[({［（｛【";
      const CLOSES = "])}］）｝】";
      const SIGNS = "+-＋－\u2212\u2010\u2011\u2012\u2013\u2014\u2015";
      const QUOTES = "\"'`＂＇｀";
      const SEPS = ":=：＝";
      let lastTokenRaw = "";
      const token = () => {
        const start = q;
        while (q < raw.length
            && !_BLANK_CHARS.has(raw[q])
            && !OPENS.includes(raw[q]) && !CLOSES.includes(raw[q])
            && !SEPS.includes(raw[q]) && raw[q] !== "|") q++;
        if (q === start) return false;
        lastTokenRaw = raw.slice(start, q);
        return _isProseSubkeyFolded(_foldMarkerKey(lastTokenRaw));
      };
      const signs = () => {
        let n = 0;
        for (;;) {
          skipWs();
          if (SIGNS.includes(raw[q] ?? "\u0000") && n < 6) { q++; n++; continue; }
          break;
        }
        skipWs();
        return n;
      };
      skipInline();
      if (OPENS.includes(raw[q] ?? "\u0000")) {
        let opens = 0;
        while (OPENS.includes(raw[q] ?? "\u0000") && opens < 8) { q++; opens++; }
        skipWs();
        if (QUOTES.includes(raw[q] ?? "\u0000")) q++;
        if (OPENS.includes(raw[q] ?? "\u0000")) { q++; skipWs(); }
        signs();
        // Empty bracket subkey ([] / [[]] / {{}}) names the
        // value like the JSON "[]" key; a non-subkey token
        // ([private] as a value word) never consumes alone.
        if (!CLOSES.includes(raw[q] ?? "\u0000") && !token()) return 0;
        // Space-containing subkey inside brackets:
        // [my note]=public, (my note)=public.
        for (let words = 1; words < 8; words++) {
          const save = q;
          skipWs();
          if (CLOSES.includes(raw[q] ?? "\u0000")
              || QUOTES.includes(raw[q] ?? "\u0000")) break;
          if (!token()) { q = save; break; }
        }
        skipWs();
        if (QUOTES.includes(raw[q] ?? "\u0000")) q++;
        skipWs();
        let closes = 0;
        while (CLOSES.includes(raw[q] ?? "\u0000") && closes < 8) { q++; closes++; }
        if (!closes) return 0;
        skipInline();
        if (SEPS.includes(raw[q] ?? "\u0000")) { q++; skipInline(); }
        else if (/[;/&%]/.test(lastTokenRaw)) return 0;
        return q - p;
      }
      // Bare signed/numeric/word subkey: the separator after
      // it keeps ordinary signed prose out. A bare-space
      // subkey before a known marker value governs too
      // (visibility one private / source undefined user /
      // machine first code, legit public/system/node
      // visible); an unknown following word stays prose.
      if (QUOTES.includes(raw[q] ?? "\u0000")) q++;
      signs();
      if (!token()) return 0;
      if (QUOTES.includes(raw[q] ?? "\u0000")) q++;
      // Space-containing subkey (my note=private,
      // my note private, +my note=private): alpha words
      // up to a separator or a marker-value word, which
      // itself is never consumed as a subkey word.
      for (let words = 1; words <= 8; words++) {
        skipInline();
        if (SEPS.includes(raw[q] ?? "\u0000")) {
          q++;
          skipInline();
          return q - p;
        }
        const vm = /^[A-Za-z][A-Za-z0-9_-]*/.exec(raw.slice(q, q + 64));
        if (vm && ["public", "private", "global", "personal",
          "local", "internal", "hidden", "open", "closed",
          "published", "draft", "active", "live", "visible",
          "marketplace", "syncedglobal", "system", "user",
          "code", "node", "codesnippet", "personalworld",
          "localworld"].includes(foldMarkerToken(vm[0]))) {
          return q - p;
        }
        if (words === 8 || !token()) return 0;
        if (QUOTES.includes(raw[q] ?? "\u0000")) q++;
      }
      return 0;
    };
    let consumed = false;
    for (let n = 0; n < 4; n++) {
      const manual = scanSubkey();
      if (manual > 0) {
        if (manual > 1024 && state
            && !_workTick(cand, state, Math.ceil(manual / 1024))) {
          return consumed;
        }
        p += manual;
        subConsumed = true;
        consumed = true;
        continue;
      }
      // Dot / slash / underscore subkeys: source.name=user,
      // source/name=user, machine[kind]=code_snippet forms
      // the manual scan does not claim, and a subkey word
      // carrying its own signed bracket (source type[+ 1]=user).
      const bracket = _RE_BRACKET_SUBKEY.exec(slice(512))
        || /^[ \t]*\(?[ \t]*(?:type|kind|name)(?:[ \t]*\[+[^\]]{0,512}\]+|[ \t]*\(+[^)]{0,512}\)+)[ \t]*[:=][ \t]*/i
          .exec(slice(1024));
      const sub = bracket || (!bareSubOk ? null : bareOk
        ? /^\(?[ \t]*(?:type|kind|name)[ \t]*(?:[:=][ \t]*|[ \t]+)/i.exec(slice(32))
        : /^\(?[ \t]*(?:type|kind|name)[ \t]*[:=][ \t]*/i.exec(slice(32)));
      if (!sub) break;
      const subWord = /[A-Za-z]+/.exec(sub[0]);
      if (subWord && _MARKER_VALUE_WORDS.has(
        _foldMarkerKey(subWord[0]))) break;
      p += sub[0].length;
      subConsumed = true;
      consumed = true;
    }
    return consumed;
  };
  consumeSubkey(true);
  skipInlineWs();
  if (subConsumed && !/^[_*~]+(?=[A-Za-z0-9])/.test(slice(16))) {
    skipEmphasis();
  }
  skipInlineWs();
  // Doubled arrows, mixed arrows, spaced doubled separators:
  // visibility->->private, visibility=>=>private,
  // visibility->=>private, visibility --> private,
  // visibility -> -> private, visibility * * private,
  // visibility ** ** private, visibility ( ( private,
  // visibility : : private, visibility - - private,
  // visibility # # private, visibility / / private.
  // A single spaced punctuation mark stays essay punctuation;
  // two separator tokens at a structured position govern.
  // YAML comment (visibility: # note) and container values
  // (visibility: [private], source: {kind: code}) keep their
  // existing paths.
  let sep = null;
  {
    const arrow = /^(?:[ \t]*(?:-{1,3}>|={1,3}>|:=|==|(?:[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff])))+(?=[ \t]*[A-Za-z0-9])/
      .exec(slice(64))
      || (key.endsWith("-")
        ? /^>(?:[ \t]*(?:-{1,3}>|={1,3}>|(?:[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff])))*(?=[ \t]*[A-Za-z0-9])/
          .exec(slice(64))
        : null);
    if (arrow) {
      const tokens = arrow[0].match(/-{1,3}>|={1,3}>|:=|==|>|(?:[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff])/g) || [];
      if (tokens.length >= 2 || /^(?:-->|==>)/.test(arrow[0].trim())) {
        sep = arrow;
      }
    }
    if (!sep) {
      // Bounded token count: an unbounded repetition over a
      // long punctuation run (deep container brackets) backtracks
      // exponentially when the value lookahead fails in-slice.
      const doubled  = _RE_DOUBLED_SEP
        .exec(slice(48));
      if (doubled) {
        const text = doubled[0];
        const tokens = text.trim().split(/[ \t]+/).filter(Boolean);
        const punct = text.replace(/[ \t]/g, "");
        const yamlComment = /^[:=][ \t]*#/.test(text.trim());
        const container = /^[:=][ \t]*[[{]/.test(text.trim());
        // YAML value trivia / block scalar after the colon
        // (visibility: !!str public, visibility: &a public,
        // visibility: |2- then public) keeps its existing
        // value-trivia path; the doubled stage must not eat
        // the trivia and read its name as the value.
        const yamlTrivia = /^[:=][ \t]*(?:!![A-Za-z]|![A-Za-z]|&[A-Za-z0-9_-]+[ \t]|\*[A-Za-z0-9_-]+[ \t]|[|>](?:[+-][0-9]?|[0-9][+-]?)?[ \t]*(?:#.*)?(?:\r\n|[\r\n\u2028\u2029]|$))/
          .test(slice(256));
        if (punct.length >= 2 && !yamlComment && !container
            && !yamlTrivia) sep = doubled;
      }
    }
    if (!sep && /[^A-Za-z0-9]$/.test(key)) {
      // Key carries the first separator char, the second is
      // spaced and glued to the value: visibility# #private,
      // visibility/ /private, visibility\\ \\private.
      const tail = /^[ \t]*[^A-Za-z0-9\s]{1,4}(?=[A-Za-z0-9])/
        .exec(slice(16));
      if (tail) sep = tail;
    }
  }
  // Glued separator run with the value hard against it, single
  // or doubled: visibility~private, visibility;private,
  // visibility,private, visibility(private), visibility[private],
  // visibility{private}, visibility<private>, visibility>private,
  // visibility'private', visibility"private", visibility`private`,
  // visibility*private, visibility((private, visibility[[private,
  // visibility<<private, visibility''private, visibility""private,
  // visibility``private, visibility**private, visibility>>private,
  // visibility{{private, visibility||private, visibility~~private,
  // visibility;;private, visibility,,private (a spaced
  // comma/semicolon stays essay punctuation).
  if (!sep) sep  = _RE_GLUED_SEP.exec(slice(16));
  if (!sep) {
    sep = /^(?:->|=>|:=|==|:|=|\||：|＝|\]\()/.exec(slice(2))
      || /^(?:[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff])/.exec(slice(2));
  }
  if (!sep && key.endsWith("-") && raw[p] === ">") sep = [">"];
  if (!sep) {
    // Inline arrow separators, spaced or glued: visibility
    // >> private, » private, › private, ~> private,
    // :> private, -→ private, —> private, > private.
    sep = /^[ \t]*(?:(?:[»›«‹≫≪⟪⟫【】「」『』〈〉《》〔〕〖〗〘〙〚〛［］（）｛｝[\](){}◦¦❘★☆◆◇■□▲△▼▽✦✧⏎\u240a\u240d\u00b6\u232b\u00a4\u00a7\u2020\u2021\u2022\u00b7\u00a9\u00ae\u2122\u00b0\u2030-\u205e\u00ab\u00bb\u00ac\u00b1\u00d7\u00f7\u2016\u2023-\u2027]+|[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff]|${_SURR_SEP})(?:[ \t]*(?:>+|＞+|<+|＜+|->|=>))*|(?:[-=~:]|[\u2010-\u2015\u2212\uff5e\uff1a])?[ \t]*(?:>+|＞+|<+|＜+)|(?:[-=~:]|[\u2010-\u2015\u2212])[ \t]*(?:[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff]|[»›«‹≫≪⟪⟫【】「」『』〈〉《》〔〕〖〗〘〙〚〛［］（）｛｝[\](){}◦¦❘★☆◆◇■□▲△▼▽✦✧⏎\u240a\u240d\u00b6\u232b\u00a4\u00a7\u2020\u2021\u2022\u00b7\u00a9\u00ae\u2122\u00b0\u2030-\u205e\u00ab\u00bb\u00ac\u00b1\u00d7\u00f7\u2016\u2023-\u2027]+))[ \t]*/
      .exec(slice(32));
    if (sep && !/[»›«‹≫≪⟪⟫【】「」『』〈〉《》〔〕〖〗〘〙〚〛［］（）｛｝[\](){}◦¦❘★⏎<>＞＜\u2190-\u21ff\u240a\u240d\u00b6\u232b]|${_SURR_SEP}/.test(sep[0])) sep = null;
  }
  if (!sep) {
    // Dash-variant separator: visibility — private, – / - /
    // nospace em-dash forms.
    sep = /^[ \t]*[\u2010-\u2015\u2212-][ \t]*/.exec(slice(16));
    if (sep && !/[\u2010-\u2015\u2212-]/.test(sep[0])) sep = null;
  }
  if (!sep) {
    // Blank-line arrow (manual scan, _blankArrowEnd):
    // NBSP/em-space/FF/VT blank lines, -->> and spaced
    // - > arrows, >256 blanks, arrow-then-newlines all
    // govern; legit public stays visible.
    const end = _blankArrowEnd(raw, p);
    if (end > p) {
      if (end - p > 1024 && state) {
        _workTick(cand, state, Math.ceil((end - p) / 1024));
      }
      sep = [raw.slice(p, end)];
    }
  }
  if (!sep) {
    // Definition list: term alone on its line, ": value" next,
    // blank lines of any length/blank alphabet between.
    let q = p;
    let newlines = 0;
    while (q < raw.length && _BLANK_CHARS.has(raw[q])) {
      if (raw[q] === "\n" || raw[q] === "\r"
          || raw[q] === "\u2028" || raw[q] === "\u2029"
          || raw[q] === "\u0085" || raw[q] === "\u23ce") newlines++;
      q++;
    }
    if (newlines && raw[q] === ":") {
      q++;
      while (raw[q] === " " || raw[q] === "\t") q++;
      sep = [raw.slice(p, q)];
    }
  }
  if (!sep && (wrapped || subConsumed)) {
    // Wrapped/subkey key then bare value: [visibility] private,
    // source type=user, source (type: user).
    sep = [""];
  }
  if (!sep) return false;
  p += sep[0].length;
  skipInlineWs(); skipEmphasis(); skipInlineWs();
  // YAML value trivia: visibility:\n  private, blank lines,
  // list markers (- private, - - private, -\n private), block
  // scalars (visibility: | / > / |- / >+ then the value),
  // comments (visibility: # note\n private, comment lines
  // between), source:\n  type: user, tags:\n  - quarantine:x,
  // owner:\n  victim. Essay mentions never reach here
  // (line-start rule), so mid-sentence forms stay prose.
  {
    let sawNewline = false;
    for (let rounds = 0; rounds < 32; rounds++) {
      skipInlineWs(); skipEmphasis(); skipInlineWs();
      const c = raw[p];
      if (_BLANK_CHARS.has(c)) {
        // Whole blank run (any length/alphabet) in one round,
        // so >32 blank lines before the value still govern
        // and legit public after them stays visible.
        while (p < raw.length && _BLANK_CHARS.has(raw[p])) {
          if (raw[p] === "\n" || raw[p] === "\r"
              || raw[p] === "\u2028" || raw[p] === "\u2029"
              || raw[p] === "\u0085" || raw[p] === "\u23ce") {
            sawNewline = true;
          }
          p++;
        }
        continue;
      }
      if (c === "#") {
        // Comment to end of line, then the value line follows.
        while (p < raw.length && raw[p] !== "\n" && raw[p] !== "\r"
            && raw[p] !== "\u2028" && raw[p] !== "\u2029") p++;
        continue;
      }
      if ((c === "|" || c === ">")
          && /^[|>](?:[+-][0-9]?|[0-9][+-]?)?[ \t]*(?:#.*)?(?:\r\n|[\r\n\u2028\u2029]|$)/.test(slice(256))) {
        // Block scalar indicator, chomping/indent in either
        // order (|-, |2-, |-2, >2+, |+2): consume it (and its
        // comment), the value is on the following line(s).
        p++;
        for (let n = 0; n < 2; n++) {
          if (raw[p] === "+" || raw[p] === "-"
              || (raw[p] >= "0" && raw[p] <= "9")) p++;
          else break;
        }
        continue;
      }
      // YAML tag/anchor trivia before the value:
      // visibility: !!str private, visibility: &a public —
      // the trivia names no value; the following token decides
      // (legit !!str/&a public stays visible).
      const trivia = /^(?:!![A-Za-z][\w-]*|![A-Za-z][\w-]*|&[A-Za-z0-9_-]+|\*[A-Za-z0-9_-]+)(?:[ \t]+|(?=[\r\n]))/
        .exec(slice(64));
      if (trivia) { p += trivia[0].length; continue; }
      if (sawNewline && c === "-"
          && (raw[p + 1] === " " || raw[p + 1] === "\t"
            || raw[p + 1] === "\n" || raw[p + 1] === "\r")) {
        p++;
        continue;
      }
      if (consumeSubkey(false)) continue;
      break;
    }
    skipInlineWs();
  }
  if (raw[p] === "\\") p++;
  skipEmphasis();
  const vq = raw[p];
  if (vq === '"' || vq === "'" || vq === "`") {
    const closeRel = raw.slice(p + 1, p + 8193).indexOf(vq);
    if (closeRel < 0) return false;
    const close = p + 1 + closeRel;
    _proseCollect(cand, folded, raw.slice(p + 1, close).replace(/\\+$/, ""));
    return true;
  }
  if (vq === "{" || vq === "[") {
    const span = _proseContainerSpan(raw, p, state);
    if (span == null) { cand._invalid = true; return true; }
    _proseContainerValue(cand, folded, span, state);
    return true;
  }
  if (vq === "(") {
    // Paren container: (private), (kind: code_snippet),
    // (quarantine:x) — balanced, work-accounted.
    let depth = 0;
    let q = p;
    for (; q < raw.length && q - p <= 262144; q++) {
      if (raw[q] === "(") depth++;
      else if (raw[q] === ")") { depth--; if (depth === 0) { q++; break; } }
    }
    if (depth !== 0) { cand._invalid = true; return true; }
    _proseContainerValue(cand, folded, raw.slice(p, q), state);
    return true;
  }
  // Arrow subkey chain: visibility>>my note>>public names
  // the value through its subkey exactly like the equals
  // form — legit public stays visible, private hides.
  // The subkey phrase is never itself the value.
  const chain = /^([A-Za-z][A-Za-z0-9_-]*(?:[ \t]+[A-Za-z][A-Za-z0-9_-]*){0,7})[ \t]*(?:>>+|->|=>|»+|›+|>)[ \t]*([^\s|<>[\]{}()"'`,;*~]+)/
    .exec(slice(512));
  if (chain && chain[1].split(/[ \t]+/).every(
    (w) => _isProseSubkeyFolded(_foldMarkerKey(w)))) {
    _proseCollect(cand, folded, chain[2]);
    return true;
  }
  const vm = /^[^\s|<>[\]{}()"'`,;*~：＝]+/.exec(slice(256));
  if (!vm) return false;
  if ((folded === "source" || folded === "machine" || folded === "machinekind")
      && vm[0].includes("=")) {
    // source: type=user — both sides are candidate values.
    _proseCollect(cand, folded, vm[0].split(/[=:]/).filter(Boolean));
    return true;
  }
  _proseCollect(cand, folded, vm[0]);
  return true;
}

// XML forms: <visibility>private</visibility>,
// <ns:visibility>private</ns:visibility>,
// <visibility value="private"/>, any-tag marker attributes
// <x visibility="private"/>, <meta name="visibility"
// content="private"> (either attribute order, property too),
// cell pairs <td>visibility</td><td>private</td> and
// definition pairs <dt>visibility</dt><dd>private</dd>,
// nested markup inside the marker element.
function _proseParseXml(cand, raw, i, state = null) {
  // Comments (incl. abrupt <!--> / <!--->), CDATA sections and
  // processing instructions are trivia, never a marker element;
  // dispatching them here also made a comment flood quadratic
  // in the attribute scan below. TD cell pairs skip/unwrap
  // them internally.
  if (raw.startsWith("<!--", i) || raw.startsWith("<![CDATA[", i)
      || raw.startsWith("<?", i)) return false;
  const m = /^<([^\s/>]{1,128})([^>]{0,512})>/.exec(raw.slice(i, i + 768));
  if (!m) return false;
  const tagName = m[1].toLowerCase();
  const localTag = tagName.split(":").pop();
  const folded = _foldMarkerKey(m[1]);
  const attrs = new Map();
  const attrRe = /(?:^|[\s/])([^\s=/>]{1,128})\s*=\s*(?:"([^"]{0,512})"|'([^']{0,512})'|([^\s/>]{1,512}))/g;
  let am;
  while ((am = attrRe.exec(m[2])) !== null) {
    attrs.set(_foldMarkerKey(am[1]), am[2] ?? am[3] ?? am[4]);
    attrs.set(am[1].toLowerCase(), am[2] ?? am[3] ?? am[4]);
  }
  // Any-tag marker attribute.
  for (const [name, value] of attrs) {
    const f = _foldMarkerKey(name);
    if ((_isMarkerFolded(f) || f === "meta") && f !== folded
        && !["name", "property", "content", "value"].includes(f)) {
      _proseCollect(cand, f, value);
      return true;
    }
  }
  if (localTag === "meta") {
    const named = attrs.get("name") ?? attrs.get("property");
    const content = attrs.get("content");
    if (named != null && content != null) {
      const f = _foldMarkerKey(named);
      if (_isMarkerFolded(f) || f === "meta") {
        _proseCollect(cand, f, content);
        return true;
      }
    }
    if (content != null && folded === "meta") {
      _proseCollect(cand, "meta", content);
      return true;
    }
    return false;
  }
  if (["td", "th", "dt", "dd"].includes(localTag)) {
    // Cell pair, iterative scan (no tempered-greedy regex: a
    // comment flood between cells backtracked for minutes).
    // Nested inline markup inside either cell, any depth
    // (<td><span><b><i>visibility</i></b></span></td>
    // <td><div><span><b>private</b></span></div></td>) and
    // entity letters strip/decode to the cell text. Close tags
    // may carry trailing space (</td >, </td\n>); comments
    // inside/between cells are any length and any count.
    // Uppercase TD/TH/DT/DD land the same as lowercase.
    if (state && state._tdFailFrom != null && i >= state._tdFailFrom) {
      return false; // an earlier scan reached end: no pair after
    }
    const charge = (from, to) => !state
      || _workTick(cand, state, Math.ceil(Math.max(0, to - from) / 1024) + 1);
    // Trivia end at lt: abrupt comments <!--> / <!--->,
    // ordinary comments, CDATA sections, processing
    // instructions. Returns end index, -1 unterminated,
    // 0 not trivia. CDATA content is cell text (unwrapped in
    // stripTags); comment/PI content is not.
    const triviaEnd = (text, lt) => {
      if (text.startsWith("<!-->", lt)) return lt + 5;
      if (text.startsWith("<!--->", lt)) return lt + 6;
      if (text.startsWith("<!--", lt)) {
        const end = text.indexOf("-->", lt + 4);
        return end < 0 ? -1 : end + 3;
      }
      if (text.startsWith("<![CDATA[", lt)) {
        const end = text.indexOf("]]>", lt + 9);
        return end < 0 ? -1 : end + 3;
      }
      if (text.startsWith("<?", lt)) {
        const end = text.indexOf("?>", lt + 2);
        if (end >= 0) return end + 2;
        const gt = text.indexOf(">", lt + 2);
        return gt < 0 ? -1 : gt + 1;
      }
      // Declarations: <!DOCTYPE html>, <!DOCTYPE html
      // PUBLIC "x" "y">, <!ENTITY x "y">, internal subset
      // <!DOCTYPE x [ <!ENTITY y "z"> ]> — trivia whole,
      // quoted > and subset brackets respected.
      if (/^<![A-Za-z]/.test(text.slice(lt, lt + 16))) {
        let quote = null;
        let depth = 0;
        for (let q = lt + 2; q < text.length; q++) {
          const c = text[q];
          if (quote) { if (c === quote) quote = null; continue; }
          if (c === '"' || c === "'") { quote = c; continue; }
          if (c === "[") depth++;
          else if (c === "]") depth = Math.max(0, depth - 1);
          else if (c === ">" && depth === 0) return q + 1;
        }
        return -1;
      }
      return 0;
    };
    const scanCell = (start) => {
      let pos = start;
      for (;;) {
        const lt = raw.indexOf("<", pos);
        if (lt < 0) return null;
        const trivia = triviaEnd(raw, lt);
        if (trivia < 0) return null;
        if (trivia > 0) { pos = trivia; continue; }
        // Empty nested cell is trivia: <td><td></td>visibility</td>,
        // <td>visibility</td><td><td> </td>private</td>.
        const emptyCell = /^<(?:[A-Za-z][\w.-]*:)?(?:td|th|dt|dd)(?:\s[^>]{0,512})?>\s*<\/(?:[A-Za-z][\w.-]*:)?(?:td|th|dt|dd)\s*>/i
          .exec(raw.slice(lt, lt + 640));
        if (emptyCell) { pos = lt + emptyCell[0].length; continue; }
        const close = /^<\/(?:[A-Za-z][\w.-]*:)?(?:td|th|dt|dd)\s*>/i
          .exec(raw.slice(lt, lt + 64));
        if (close) {
          return { text: raw.slice(start, lt), end: lt + close[0].length };
        }
        pos = lt + 1;
      }
    };
    const stripTags = (s) => {
      let out = "";
      let pos = 0;
      for (;;) {
        const lt = s.indexOf("<", pos);
        if (lt < 0) { out += s.slice(pos); break; }
        out += s.slice(pos, lt) + " ";
        if (s.startsWith("<![CDATA[", lt)) {
          const end = s.indexOf("]]>", lt + 9);
          if (end < 0) break;
          out += s.slice(lt + 9, end) + " ";
          pos = end + 3;
          continue;
        }
        const trivia = triviaEnd(s, lt);
        if (trivia < 0) break;
        if (trivia > 0) { pos = trivia; continue; }
        const gt = s.indexOf(">", lt + 1);
        if (gt < 0) break;
        pos = gt + 1;
      }
      return out.trim();
    };
    const failEnd = () => {
      if (state && state._tdFailFrom == null) state._tdFailFrom = i;
      return false;
    };
    const cell1 = scanCell(i + m[0].length);
    if (!cell1) return failEnd();
    let pos = cell1.end;
    for (;;) {
      while (pos < raw.length && /\s/.test(raw[pos])) pos++;
      const trivia = triviaEnd(raw, pos);
      if (trivia < 0) return failEnd();
      if (trivia > 0) { pos = trivia; continue; }
      // Empty cell between cells is trivia:
      // <td>visibility</td><td></td><td>private</td>.
      const emptyBetween = /^<(?:[A-Za-z][\w.-]*:)?(?:td|th|dt|dd)(?:\s[^>]{0,512})?>\s*<\/(?:[A-Za-z][\w.-]*:)?(?:td|th|dt|dd)\s*>/i
        .exec(raw.slice(pos, pos + 640));
      if (emptyBetween) { pos += emptyBetween[0].length; continue; }
      // Markup-only between cells: <br>, </br>, <p>, <span>,
      // </tr><tr> — skip tags until the value cell opens.
      // Text between cells breaks the pair.
      if (raw[pos] === "<"
          && !/^<(?:[A-Za-z][\w.-]*:)?(?:td|th|dt|dd)(?=[\s>])/i
            .test(raw.slice(pos, pos + 64))) {
        const gt = raw.indexOf(">", pos);
        if (gt < 0) return failEnd();
        const tagMatch = /^<(\/?)([A-Za-z][\w.-]*)[^>]{0,512}>/
          .exec(raw.slice(pos, gt + 1));
        if (!tagMatch) break;
        pos = gt + 1;
        // Inline element with text between cells
        // (<span>x</span>) is markup trivia whole.
        if (!tagMatch[1]
            && ["span", "b", "i", "em", "strong", "a", "font",
              "small", "sub", "sup", "u", "s", "div", "p",
              "section", "article", "header", "footer", "main",
              "nav", "aside", "figure", "figcaption",
              "blockquote", "pre", "code"].includes(
              tagMatch[2].toLowerCase())) {
          const closeRel = raw.slice(pos, pos + 4096).toLowerCase()
            .indexOf("</" + tagMatch[2].toLowerCase());
          const closeAt = closeRel < 0 ? -1 : pos + closeRel;
          if (closeAt >= 0) {
            const closeGt = raw.indexOf(">", closeAt);
            if (closeGt >= 0) pos = closeGt + 1;
          }
        }
        continue;
      }
      break;
    }
    if (pos >= raw.length) return failEnd();
    const openHead = /^<(?:[A-Za-z][\w.-]*:)?(?:td|th|dt|dd)(?=[\s>])/i
      .exec(raw.slice(pos, pos + 64));
    if (!openHead) return false;
    const gt = raw.indexOf(">", pos);
    if (gt < 0) return failEnd();
    const cell2Start = gt + 1;
    const cell2 = scanCell(cell2Start);
    if (!charge(i, cell2 ? cell2.end : raw.length)) return true;
    const f = _foldMarkerKey(stripTags(cell1.text));
    if (!_isMarkerFolded(f) && f !== "meta") return false;
    if (cell2) {
      _proseCollect(cand, f, stripTags(cell2.text));
      return true;
    }
    // Unclosed value cell: text up to the next tag still
    // governs (<td>visibility</td><td>private</tr>).
    const lt = raw.indexOf("<", cell2Start);
    const tail = stripTags(lt < 0 ? raw.slice(cell2Start)
      : raw.slice(cell2Start, lt));
    if (tail) _proseCollect(cand, f, tail);
    return failEnd();
  }
  if (!_isMarkerFolded(folded) && folded !== "meta") return false;
  for (const attrName of ["value", "content", "status", "type", "kind"]) {
    if (attrs.has(attrName)) {
      _proseCollect(cand, folded, attrs.get(attrName));
      return true;
    }
  }
  const rest = raw.slice(i + m[0].length, i + m[0].length + 1024);
  const text = /^([^<]{1,256})</.exec(rest);
  if (text && text[1].trim()) {
    _proseCollect(cand, folded, text[1].trim());
    return true;
  }
  // Nested markup: <visibility><b>private</b></visibility>.
  const stripped = rest.replace(/<[^>]{0,512}>/g, " ").trim();
  const tok = /^[^\s]{1,256}/.exec(stripped);
  if (tok) _proseCollect(cand, folded, tok[0]);
  return true;
}

function _proseMarkerForms(cand, raw, state) {
  // Whole-prose work accounting up front: every regex scan
  // below is linear in the prose length, so charge it before
  // scanning — a quote/backtick/colon/Cf flood with no matches
  // still exhausts a starved budget and fails closed, never
  // reads as clean prose for free.
  if (!_workTick(cand, state, Math.ceil(raw.length / 128) + 1)) return;
  // Inline quoted/backtick/escaped pairs anywhere. Candidate
  // search is structural (quoted span), so a quote flood is one
  // native scan with work charged per candidate, never a
  // per-quote JS slice loop.
  const quoteRe = /(["'`])([^"'`\r\n]{1,1024})\1/g;
  let m;
  let guard = 0;
  while ((m = quoteRe.exec(raw)) !== null) {
    if (!_workTick(cand, state, Math.ceil(m[0].length / 16) + 1)) return;
    if (++guard > 2000000) {
      cand._invalid = true; cand._deadlineExceeded = true; return;
    }
    const inner = m[2].trim();
    if (/^[^\s:=|<>[\]{}()"'`,;*~]+\s*(?:[:=]|->|=>|:=)/.test(inner)) {
      _proseParsePair(cand, inner, 0, state);
    }
    _proseParsePair(cand, raw, m.index, state);
  }
  // Distinctive inline forms anywhere: export/$ prefix, arrow /
  // walrus separators, XML tags. Plain colon mid-sentence stays
  // essay prose (line-start rule below).
  const inlineRe = /(?:\bexport[ \t]+|\$)(?:visibility|scope|status|tags|source|machine(?:_kind|kind)?|privacy|federation(?:_tier)?)\b|\b(?:visibility|scope|status|tags|source|machine(?:_kind|kind)?|privacy|federation(?:_tier)?)\b(?:[ \t]*(?:->|=>|:=|(?:[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff]))|[ \t]*(?:\r\n|[\r\n\u2028\u2029\u0085\u23ce])[ \t]*(?:->|=>|(?:[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]|\ud83e[\udc00-\udcff])))/gi;
  while ((m = inlineRe.exec(raw)) !== null) {
    if (!_workTick(cand, state, 4)) return;
    // Essay framing is prose, not a marker: "essay
    // visibility→private discussed" mentions the pair; a
    // bare/structured arrow pair still governs.
    const lineStart = Math.max(raw.lastIndexOf("\n", m.index),
      raw.lastIndexOf("\r", m.index)) + 1;
    const before = raw.slice(lineStart, m.index);
    const after = raw.slice(m.index + m[0].length,
      m.index + m[0].length + 128);
    if (!/[\r\n\u2028\u2029\u0085\u23ce]/.test(m[0])
        && /\bessay\b/i.test(before)
        && /^[ \t]*[»›«‹≫≪⟪⟫【】「」『』〈〉《》〔〕〖〗〘〙〚〛［］（）｛｝◦¦❘★⏎<>＞＜\u2190-\u21ff=-]*[ \t]*[A-Za-z0-9_-]+[ \t]+discussed\b/i.test(after)) {
      continue;
    }
    _proseParsePair(cand, raw, m.index, state);
  }
  // Essay exemption is narrow — arrow only. A structured
  // pipe/equals/colon pair hard against the essay frame
  // (essay visibility|private discussed, essay
  // visibility=private discussed, essay visibility: private
  // discussed, essay a|source|user discussed) governs;
  // genuine essay prose (essay we discussed visibility:
  // private in class, a|b|visibility|private discussed
  // today) and legit public values stay visible.
  const essayRe = /\bessay[ \t]+(?:[A-Za-z][A-Za-z0-9_-]*\|)?(visibility|scope|status|privacy|source|machine(?:_kind|kind)?|federation(?:_tier)?)[ \t]*[|=:][ \t]*([A-Za-z][A-Za-z0-9_-]*)(?=[ \t]+discussed\b|[ \t]*(?:\r|\n|$|[.!?]))/gi;
  while ((m = essayRe.exec(raw)) !== null) {
    if (!_workTick(cand, state, 4)) return;
    _proseCollect(cand, _foldMarkerKey(m[1]), m[2]);
  }
  // Embedded/prefixed prose subkey anywhere: x visibility
  // my note=private y, note: visibility my note=private,
  // visibility > my note > private, visibility -- my
  // note -- private, visibility / my note / private,
  // visibility: my note: private, visibility=my note=
  // private, my.note=/my/note= subkeys, numeric/__proto__/
  // unicode subkeys, long subkey phrases, and the reverse
  // chain private << my note << visibility — the subkey
  // form is distinctive structured syntax, so it governs
  // mid-sentence exactly like the bare line-start form;
  // legit public/system/node stays visible.
  {
    for (const subkeyRe of _RE_PROSE_SUBKEY) {
      subkeyRe.lastIndex = 0;
      while ((m = subkeyRe.exec(raw)) !== null) {
        if (!_workTick(cand, state, 4)) return;
        const [, marker, subkey, value] = m;
        if (!subkey.split(/[ \t]+/).every(
          (w) => _isProseSubkeyFolded(_foldMarkerKey(w)))) continue;
        // Glued bracket/tag subkey mid-sentence is essay
        // index/markup syntax (essay source[name]=user
        // discussed, <u>visibility</u>: private in
        // class); line-start glued and space-separated
        // bracket subkeys govern.
        const afterMarker = m[0].slice(marker.length);
        if (/^[[({<]/.test(afterMarker)) {
          const lineStart = raw.lastIndexOf("\n", m.index - 1) + 1;
          if (/\S/.test(raw.slice(lineStart, m.index))) continue;
        }
        _proseCollect(cand, _foldMarkerKey(marker), value);
      }
    }
    const reverseRe = _RE_PROSE_REVERSE;
    reverseRe.lastIndex = 0;
    while ((m = reverseRe.exec(raw)) !== null) {
      if (!_workTick(cand, state, 4)) return;
      const [, value, subkey, marker] = m;
      if (!subkey.split(/[ \t]+/).every(
        (w) => _isProseSubkeyFolded(_foldMarkerKey(w)))) continue;
      _proseCollect(cand, _foldMarkerKey(marker), value);
    }
  }
  // Marker split by a separator anywhere (vis`ibility
  // private, vis§ibility, vis†ibility, emoji and plane-16
  // noncharacter splits) governs exactly like the glued
  // marker; legit public stays visible.
  {
    const splitRe = _RE_SPLIT_SCAN;
    splitRe.lastIndex = 0;
    while ((m = splitRe.exec(raw)) !== null) {
      if (!_workTick(cand, state, 4)) return;
      // Exact joined marker only: ns|visibility is a
      // namespaced pair (essay prose mid-sentence), never
      // a split marker; vis|ibility joins to the marker.
      // Prefix form vis;ibility=private: the greedy scan
      // consumes the =value group too, so a joined prefix
      // of the match is the marker and the remainder is
      // separator + value.
      const segs = [...m[0].matchAll(/[A-Za-z]+/g)];
      for (let end = segs.length; end >= 2; end--) {
        const foldedSplit = segs.slice(0, end)
          .map((s) => s[0]).join("").toLowerCase();
        if (!_isMarkerFolded(foldedSplit)
            && foldedSplit !== "meta") continue;
        if (!_proseParsePair(cand, raw, m.index, state)) {
          // Astral/emoji split: the pair parse re-derives
          // the key through NFKD (astral letter folds to a
          // letter) and misses; collect the following
          // value directly under the split marker.
          const at = m.index + segs[end - 1].index
            + segs[end - 1][0].length;
          const vm = /^[ \t]*(?:[:=|][ \t]*)?([A-Za-z][A-Za-z0-9_-]*)/
            .exec(raw.slice(at, at + 256));
          if (vm) _proseCollect(cand, foldedSplit, vm[1]);
        }
        break;
      }
    }
  }
  const xmlRe = /<[^\s/>]{1,128}[\s/>]/g;
  while ((m = xmlRe.exec(raw)) !== null) {
    if (!_workTick(cand, state, 4)) return;
    _proseParseXml(cand, raw, m.index, state);
  }
  // Bracket/link structured forms anywhere: [visibility](private),
  // [visibility: private]. Plain bracket mentions in an essay
  // ([visibility] was discussed) carry no value and stay prose.
  const linkRe = /\[(visibility|scope|status|tags|source|machine(?:_kind|kind)?|privacy|federation(?:_tier)?)\]\(([^)]{1,512})\)|\[(visibility|scope|status|tags|source|machine(?:_kind|kind)?|privacy|federation(?:_tier)?)[ \t]*[:=][ \t]*([^\]]{1,512})\]/gi;
  while ((m = linkRe.exec(raw)) !== null) {
    if (!_workTick(cand, state, 4)) return;
    _proseCollect(cand, _foldMarkerKey(m[1] || m[3]), (m[2] || m[4]).trim());
  }
  // Bare line-start forms behind markdown structure (list, quote,
  // heading, indent, table pipe), across CR / LF / U+2028 / U+2029.
  const lineRe = /[\r\n\u2028\u2029\u0085\u23ce]/g;
  let start = 0;
  while (start < raw.length) {
    lineRe.lastIndex = start;
    const next = lineRe.exec(raw);
    const lineEnd = next ? next.index : raw.length;
    // Per-line pair parse + key fold: prose lines charge
    // structurally, not by length alone.
    if (!_workTick(cand, state,
      6 + Math.ceil((lineEnd - start) / 256))) return;
    let p = start;
    for (let rounds = 0; rounds < 8; rounds++) {
      const slice = raw.slice(p, p + 64);
      const indent = /^[ \t]+/.exec(slice);
      if (indent && rounds === 0) { p += indent[0].length; continue; }
      const md = /^(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d{1,3}[.)][ \t]+|[[ xX]\][ \t]+|\|[ \t]?)/.exec(slice);
      if (md) { p += md[0].length; continue; }
      break;
    }
    if (raw[p] === "<") _proseParseXml(cand, raw, p, state);
    _proseParsePair(cand, raw, p, state);
    if (!next) break;
    start = next.index + 1;
  }
}

function _parseRawBlob(cand, raw, { proseOk = false, proseType = false, governingPublished = false, deadlineMs = 0, workBudget = null } = {}) {
  if (raw == null) return;
  if (typeof raw === "object") {
    if (Array.isArray(raw)) { cand._invalid = true; return; }
    _collectFromObject(cand, raw, { nodes: 0 });
    return;
  }
  if (typeof raw !== "string") { cand._invalid = true; return; }
  if ((deadlineMs && Date.now() > deadlineMs)
      || (workBudget && workBudget.tokens <= 0)) {
    cand._invalid = true; cand._deadlineExceeded = true; return;
  }
  // Prose-typed content (content_type text/markdown): a governing
  // published column decides and the body is not a marker home.
  // Absent that column, explicit private markers in the body
  // govern — the prose type alone never nullifies them. Prose
  // with no restrictive markers stays visible.
  if (proseType && governingPublished) return;
  let i = 0;
  while (i < raw.length && (raw[i] === " " || raw[i] === "\t" || raw[i] === "\n" || raw[i] === "\r")) i++;
  if (i >= raw.length) return; // empty / whitespace-only: absent
  const first = raw[i];
  if (first !== "{") {
    if (/[\ufeff\u000b\u000c\u00a0\u200b-\u200d\u2060]/.test(first)) { // eslint-disable-line no-control-regex
      cand._invalid = true; // extractor-disagreement prefix
      return;
    }
    if (first === "[" || first === '"' || first === "'") {
      // Array/string top-level in a JSON home fails closed; in the
      // prose-capable content home it is prose unless a restrictive
      // marker pattern rides inside.
      if (proseOk) { _lexicalScan(cand, raw, { prose: true, deadlineMs, workBudget }); return; }
      cand._invalid = true;
      return;
    }
    // A published field decides over untyped prose too, as it does for
    // prose-typed content above: "scope: two bathrooms" in the body of
    // a public note is a sentence, not a marker.
    if (proseOk && governingPublished) return;
    // Plain prose (data/content homes carry prose writers): no
    // markers unless a restrictive marker pattern is embedded.
    _lexicalScan(cand, raw, { prose: true, deadlineMs, workBudget });
    return;
  }
  if (raw.length > _LEXICAL_THRESHOLD) {
    // Malformed oversize JSON home fails closed exactly like
    // a small one (metadata/meta/body/data trailing comma /
    // missing comma past the lexical threshold never reads
    // as a legit pad blob). Prose-capable content falls back
    // to the prose scan, same as small brace-led prose.
    // No extra work charge: home bytes already charged by
    // the caller and the lexical scan charges its tokens;
    // double-charging validity would starve legit oversize.
    // Native parse decides validity up to 2MB (bounded
    // materialisation, far faster than a JS token loop on
    // node-heavy legit art/studio blobs); larger homes use
    // the streaming validity scan.
    let valid;
    if (raw.length <= 2097152) {
      try { JSON.parse(raw); valid = true; } catch { valid = false; }
    } else valid = _isValidJsonText(raw);
    if (!valid) {
      if (proseOk) {
        _lexicalScan(cand, raw, { prose: true, deadlineMs, workBudget });
      } else cand._invalid = true;
      return;
    }
    _lexicalScan(cand, raw, { deadlineMs, workBudget });
    return;
  }
  // Small-JSON path work accounting: charge the blob length up
  // front (a quote/escape flood is linear in length) and nodes
  // as they parse, so a starved budget fails closed here
  // exactly like the lexical/prose paths — and a cached
  // candidate carries the same _workTokens a fresh parse paid,
  // so cache state cannot change the truncated shape.
  const workState = { cand, deadlineMs, workBudget, tokens: 0 };
  if (!_workTick(cand, workState, Math.ceil(raw.length / 128) + 1)) return;
  let nodes = 0;
  const deadline = deadlineMs
    ? Math.min(Date.now() + 50, deadlineMs) : Date.now() + 50;
  const fail = () => { throw new _RawParseError("malformed"); };
  const skipWs = () => {
    while (i < raw.length && (raw[i] === " " || raw[i] === "\t" || raw[i] === "\n" || raw[i] === "\r")) i++;
  };
  const parseString = (isKey = false) => {
    // raw[i] === '"'; collect at most 8192 chars, mark truncation.
    const start = i;
    i++;
    let out = "";
    let total = 0;
    const push = (str) => {
      total += str.length;
      if (out.length < 8192) out += str.slice(0, 8192 - out.length);
    };
    for (;;) {
      let j = i;
      while (j < raw.length) {
        const c = raw[j];
        if (c === '"' || c === "\\" || c < " ") break;
        j++;
      }
      if (j > i) { push(raw.slice(i, j)); i = j; }
      if (i >= raw.length) fail();
      const c = raw[i++];
      if (c === '"') {
        if (total <= 8192) return out;
        if (isKey) return _keyCoreFromSpan(raw, start, i);
        return _rawContainsQuarantine(raw.slice(start, i))
          ? "quarantine:folded" + _TRUNCATED : out + _TRUNCATED;
      }
      if (c < " ") fail();
      if (i >= raw.length) fail();
      const e = raw[i++];
      const simple = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
      if (e === "u") {
        const hex = raw.slice(i, i + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail();
        i += 4;
        push(String.fromCharCode(parseInt(hex, 16)));
      } else if (Object.prototype.hasOwnProperty.call(simple, e)) {
        push(simple[e]);
      } else fail();
    }
  };
  // collect=true builds the value (marker/owner/tags/source/machine
  // homes); collect=false walks for nested markers and discards —
  // node-heavy subtrees never materialise.
  const parseValue = (tier, depth, collect) => {
    if (depth > _RAW_DEPTH_CAP) throw new _RawBudgetError("depth");
    if (++nodes > _RAW_NODE_CAP) throw new _RawBudgetError("nodes");
    if ((nodes & 1023) === 0) {
      // One work token per node: a many-keys blob pays for
      // every key it makes the parser fold/collect, so a
      // distinct-keys flood exhausts the verify budget (and
      // truncates honestly) instead of burning seconds.
      if (!_workTick(cand, workState, 1024)) {
        throw new _RawBudgetError("work");
      }
      if (Date.now() > deadline) throw new _RawBudgetError("time");
    }
    skipWs();
    if (i >= raw.length) fail();
    const c = raw[i];
    if (c === "{") return parseObject(tier, depth, collect);
    if (c === "[") {
      i++;
      const arr = collect ? [] : null;
      skipWs();
      if (raw[i] === "]") { i++; return arr; }
      for (;;) {
        const v = parseValue("nested", depth + 1, collect);
        if (collect) arr.push(v);
        skipWs();
        if (raw[i] === ",") { i++; continue; }
        if (raw[i] === "]") { i++; return arr; }
        fail();
      }
    }
    if (c === '"') return parseString();
    if (raw.startsWith("true", i)) { i += 4; return true; }
    if (raw.startsWith("false", i)) { i += 5; return false; }
    if (raw.startsWith("null", i)) { i += 4; return null; }
    // Manual number scan (no regex slice per node).
    let j = i;
    if (raw[j] === "-") j++;
    if (raw[j] === "0") j++;
    else if (raw[j] >= "1" && raw[j] <= "9") { while (raw[j] >= "0" && raw[j] <= "9") j++; }
    else fail();
    if (raw[j] === ".") {
      j++;
      if (!(raw[j] >= "0" && raw[j] <= "9")) fail();
      while (raw[j] >= "0" && raw[j] <= "9") j++;
    }
    if (raw[j] === "e" || raw[j] === "E") {
      j++;
      if (raw[j] === "+" || raw[j] === "-") j++;
      if (!(raw[j] >= "0" && raw[j] <= "9")) fail();
      while (raw[j] >= "0" && raw[j] <= "9") j++;
    }
    const num = Number(raw.slice(i, j));
    i = j;
    return num;
  };
  let keyCount = 0;
  const parseObject = (tier, depth, collect) => {
    i++; // {
    const obj = collect ? Object.create(null) : null;
    const seen = new Map(); // folded key -> first claim signature
    skipWs();
    if (raw[i] === "}") { i++; return obj; }
    for (;;) {
      skipWs();
      if (raw[i] !== '"') fail();
      if ((++keyCount & 1023) === 0
          && !_workTick(cand, workState, 4096)) {
        throw new _RawBudgetError("work");
      }
      const key = parseString(true);
      // Non-ASCII (Cf/combining) key folding charges extra,
      // same basis as the lexical path.
      if (/[^\x00-\x7f]/.test(key) // eslint-disable-line no-control-regex
          && !_workTick(cand, workState, 12)) {
        throw new _RawBudgetError("work");
      }
      skipWs();
      if (raw[i] !== ":") fail();
      i++;
      const folded = _foldMarkerKey(key);
      const childTier = folded === "meta" && tier === "pub" ? "pub" : "nested";
      const wantValue = collect || _MARKER_FIELDS[folded] || folded === "status"
        || folded === "tags" || folded === "source" || folded === "machine"
        || folded === "machinekind" || folded === "machine_kind"
        || (tier === "pub" && (folded === "hidden" || _OWNER_FIELDS[folded]));
      const value = parseValue(childTier, depth + 1, !!wantValue);
      const ownerField = _OWNER_FIELDS[folded];
      if (ownerField && tier === "pub") {
        const tmp = _emptyCandidate();
        _collectClaims(tmp, ownerField, value);
        const sig = _claims(tmp[ownerField]).sort().join("\u0001");
        if (seen.has(folded)) {
          if (sig !== seen.get(folded)) cand._poison = true;
        } else seen.set(folded, sig);
      }
      _collectKeyValue(cand, tier, key, value, folded);
      if (collect) {
        // Duplicate keys union, never overwrite: a
        // duplicate subkey ({"a":"personal","a":"public"})
        // names both values exactly like distinct subkeys.
        obj[key] = Object.hasOwn(obj, key)
          ? [obj[key], value] : value;
      }
      skipWs();
      if (raw[i] === ",") { i++; continue; }
      if (raw[i] === "}") { i++; return obj; }
      fail();
    }
  };
  // Prose-capable home: brace-led prose that is not JSON is prose,
  // not malformed JSON. Snapshot so a partial parse's publish /
  // owner claims cannot ride along; restrictive prose markers
  // still collect via the lexical prose scan.
  const snapshot = proseOk ? Object.fromEntries(Object.entries(cand)
    .map(([k, v]) => [k, Array.isArray(v) ? [...v] : v])) : null;
  const proseFallback = () => {
    for (const [k, v] of Object.entries(snapshot)) cand[k] = v;
    _lexicalScan(cand, raw, { prose: true, deadlineMs, workBudget });
  };
  try {
    parseObject("pub", 0, false);
    skipWs();
    if (i < raw.length) {
      if (proseOk) { proseFallback(); return; }
      cand._invalid = true; // trailing garbage
    }
  } catch (err) {
    if (err instanceof _RawBudgetError) {
      // Deep/node/time budget: lexical extraction decides instead
      // of failing closed on shape alone. Markers already
      // collected by the partial parse stand (union).
      _lexicalScan(cand, raw, { deadlineMs, workBudget });
      return;
    }
    // No caller ever sees a throw from marker extraction:
    // malformed / RangeError / unexpected shapes fail closed
    // (prose homes fall back to the prose scan).
    if (proseOk) { proseFallback(); return; }
    cand._invalid = true;
  }
}


// Iterative JSON validity scan (no materialisation): oversize
// JSON-shaped homes must be well-formed exactly like small
// ones — a malformed oversize tags_json (trailing comma,
// unclosed, missing comma) fails closed at any size, never
// reads as a legit pad list because the raw quarantine scan
// found nothing. Returns true/false, or null past budget.
function _isValidJsonText(raw, state = null) {
  if (state && !_workTick(state.cand, state,
    Math.ceil(raw.length / 128) + 1)) return null;
  const stack = [];
  let expect = "value";
  let i = 0;
  const skipWs = () => {
    while (i < raw.length
        && (raw[i] === " " || raw[i] === "\t"
          || raw[i] === "\n" || raw[i] === "\r")) i++;
  };
  const scanString = () => {
    // raw[i] === '"'; native jumps over plain pad spans.
    i++;
    while (i < raw.length) {
      const quote = raw.indexOf('"', i);
      const slash = raw.indexOf("\\", i);
      if (quote < 0) return false;
      if (slash < 0 || quote < slash) {
        if (/[\x00-\x1f]/.test(raw.slice(i, quote))) return false; // eslint-disable-line no-control-regex
        i = quote + 1;
        return true;
      }
      if (/[\x00-\x1f]/.test(raw.slice(i, slash))) return false; // eslint-disable-line no-control-regex
      const e = raw[slash + 1];
      if (e === "u") {
        if (!/^[0-9a-fA-F]{4}$/.test(raw.slice(slash + 2, slash + 6))) return false;
        i = slash + 6;
      } else if ('"\\/bfnrt'.includes(e || "")) i = slash + 2;
      else return false;
    }
    return false;
  };
  const afterValue = () => {
    expect = stack.length ? "commaOrEnd" : "end";
  };
  for (;;) {
    skipWs();
    if (expect === "end") return i >= raw.length;
    if (i >= raw.length) return false;
    const c = raw[i];
    if (expect === "value" || expect === "valueOrEnd") {
      if (c === "]" && expect === "valueOrEnd") {
        stack.pop(); i++; afterValue(); continue;
      }
      if (c === "{" || c === "[") {
        if (stack.length > 8192) return false;
        stack.push(c);
        i++;
        expect = c === "{" ? "keyOrEnd" : "valueOrEnd";
        continue;
      }
      if (c === '"') {
        if (!scanString()) return false;
        afterValue(); continue;
      }
      if (raw.startsWith("true", i)) { i += 4; afterValue(); continue; }
      if (raw.startsWith("false", i)) { i += 5; afterValue(); continue; }
      if (raw.startsWith("null", i)) { i += 4; afterValue(); continue; }
      const num = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/
        .exec(raw.slice(i, i + 64));
      if (num) { i += num[0].length; afterValue(); continue; }
      return false;
    }
    if (expect === "keyOrEnd" || expect === "key") {
      if (c === "}" && expect === "keyOrEnd") {
        stack.pop(); i++; afterValue(); continue;
      }
      if (c !== '"') return false;
      if (!scanString()) return false;
      expect = "colon";
      continue;
    }
    if (expect === "colon") {
      if (c !== ":") return false;
      i++;
      expect = "value";
      continue;
    }
    // commaOrEnd
    const top = stack[stack.length - 1];
    if (c === ",") {
      i++;
      expect = top === "{" ? "key" : "value";
      continue;
    }
    if ((c === "}" && top === "{") || (c === "]" && top === "[")) {
      stack.pop(); i++; afterValue(); continue;
    }
    return false;
  }
}

// Oversize tags home streaming scan: validity, per-tag
// quarantine (bracket/quote reason, zone legit — exact tag
// boundaries, never borrowed from a neighbour) and bare
// numeric/bool element parity with a small home (type
// confusion fails closed at any size; null/legit strings
// stay visible). No materialisation of the whole list.
function _scanOversizeTagsHome(cand, raw, state) {
  if (!_workTick(cand, state, Math.ceil(raw.length / 1024) + 1)) {
    return null;
  }
  const stack = [];
  let expect = "value";
  let i = 0;
  let quarantine = false;
  let bareScalar = false;
  const skipWs = () => {
    while (i < raw.length
        && (raw[i] === " " || raw[i] === "\t"
          || raw[i] === "\n" || raw[i] === "\r")) i++;
  };
  const scanString = (isKey) => {
    const start = i;
    i++;
    while (i < raw.length) {
      const quote = raw.indexOf('"', i);
      const slash = raw.indexOf("\\", i);
      if (quote < 0) return false;
      if (slash >= 0 && slash < quote) {
        if (/[\x00-\x1f]/.test(raw.slice(i, slash))) return false; // eslint-disable-line no-control-regex
        const e = raw[slash + 1];
        if (e === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(raw.slice(slash + 2, slash + 6))) return false;
          i = slash + 6;
        } else if ('"\\/bfnrt'.includes(e || "")) i = slash + 2;
        else return false;
        continue;
      }
      if (/[\x00-\x1f]/.test(raw.slice(i, quote))) return false; // eslint-disable-line no-control-regex
      i = quote;
      const c = raw[i];
      if (c === '"') {
        i++;
        if (!isKey && !quarantine) {
          const token = raw.slice(start, i);
          if (token.length <= 65536) {
            try {
              if (_isQuarantineTag(JSON.parse(token))) quarantine = true;
            } catch { return false; }
          } else if (_rawContainsQuarantine(token, state)
              || _isQuarantineTag(token.slice(1, 65536))) {
            quarantine = true;
          }
        }
        return true;
      }
      if (c === "\\") {
        const e = raw[i + 1];
        if (e === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(raw.slice(i + 2, i + 6))) return false;
          i += 6;
        } else if ('"\\/bfnrt'.includes(e || "")) i += 2;
        else return false;
        continue;
      }
      if (c < " ") return false;
      i++;
    }
    return false;
  };
  const afterValue = () => {
    expect = stack.length ? "commaOrEnd" : "end";
  };
  for (;;) {
    skipWs();
    if (expect === "end") {
      return i >= raw.length ? { quarantine, bareScalar } : false;
    }
    if (i >= raw.length) return false;
    const c = raw[i];
    if (expect === "value" || expect === "valueOrEnd") {
      if (c === "]" && expect === "valueOrEnd") {
        stack.pop(); i++; afterValue(); continue;
      }
      if (c === "{" || c === "[") {
        if (stack.length > 8192) return false;
        // Nested array/object element fails closed like a
        // small home (bareScalar = invalid element).
        if (stack[stack.length - 1] === "[") bareScalar = true;
        stack.push(c);
        i++;
        expect = c === "{" ? "keyOrEnd" : "valueOrEnd";
        continue;
      }
      if (c === '"') {
        if (!scanString(false)) return false;
        afterValue(); continue;
      }
      if (raw.startsWith("true", i)) { i += 4; bareScalar = true; afterValue(); continue; }
      if (raw.startsWith("false", i)) { i += 5; bareScalar = true; afterValue(); continue; }
      if (raw.startsWith("null", i)) { i += 4; afterValue(); continue; }
      const num = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/
        .exec(raw.slice(i, i + 64));
      if (num) { i += num[0].length; bareScalar = true; afterValue(); continue; }
      return false;
    }
    if (expect === "keyOrEnd" || expect === "key") {
      if (c === "}" && expect === "keyOrEnd") {
        stack.pop(); i++; afterValue(); continue;
      }
      if (c !== '"') return false;
      if (!scanString(true)) return false;
      expect = "colon";
      continue;
    }
    if (expect === "colon") {
      if (c !== ":") return false;
      i++;
      expect = "value";
      continue;
    }
    const top = stack[stack.length - 1];
    if (c === ",") {
      i++;
      expect = top === "{" ? "key" : "value";
      continue;
    }
    if ((c === "}" && top === "{") || (c === "]" && top === "[")) {
      stack.pop(); i++; afterValue(); continue;
    }
    return false;
  }
}

// tags_json column: absent when empty; otherwise every shape the
// tags collector knows, malformed JSON fails closed. Oversize
// homes are streaming-scanned whole (legit huge tag lists stay
// visible, quarantine at any offset restricts, numeric/bool
// elements fail closed like a small home); past the deadline
// the scan is honest-invalid, never assumed clean.
function _parseTagsJson(cand, raw, { deadlineMs = 0, workBudget = null } = {}) {
  if (raw == null) return;
  if (Array.isArray(raw) || (raw && typeof raw === "object")) {
    // An object tags home carrying marker containers
    // ({scope:{a:"personal",b:"global"}}) governs exactly
    // like every other home, nested/long-key/__proto__
    // included.
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      _collectFromObject(cand, raw, { nodes: 0 });
    }
    _collectTags(cand, raw);
    return;
  }
  if (typeof raw !== "string") { cand._invalid = true; return; }
  const t = raw.trim();
  if (!t) return;
  // Parseable homes decide exactly per tag (a bare quarantine
  // beside another tag is legit); the raw chunk scan decides
  // only oversize/malformed homes it cannot parse.
  if (raw.length <= 262144
      && (t.startsWith("[") || t.startsWith("{") || t.startsWith('"'))) {
    try {
      const parsed = JSON.parse(t);
      // Object home: marker containers inside govern with
      // duplicate keys unioned (lexical scan), exactly like
      // a data/body home; the tags collector still decides
      // quarantine/type-confusion for the tag shapes.
      if (t.startsWith("{")) _parseRawBlob(cand, t, {});
      _collectTags(cand, parsed);
      return;
    } catch { cand._invalid = true; }
  }
  const state = { cand, deadlineMs, workBudget, tokens: 0 };
  if (raw.length > 262144
      && (t.startsWith("[") || t.startsWith("{") || t.startsWith('"'))) {
    const scanned = _scanOversizeTagsHome(cand, t, state);
    if (scanned === null) {
      cand._invalid = true; cand._deadlineExceeded = true; return;
    }
    if (!scanned) { cand._invalid = true; return; }
    if (scanned.bareScalar) cand._invalid = true;
    if (scanned.quarantine) cand.tags.push("quarantine:folded");
    return;
  }
  const quarantine = _rawContainsQuarantine(raw, state);
  if (quarantine === null) { cand._invalid = true; cand._deadlineExceeded = true; return; }
  if (quarantine) cand.tags.push("quarantine:folded");
  if (raw.length > 262144) return; // chunk scan above decided
  if (t.startsWith("[") || t.startsWith("{") || t.startsWith('"')) return;
  _collectTags(cand, raw); // plain single tag, e.g. "quarantine:x"
}

const _BLOB_HOMES = [
  ["data", false], ["meta_json", false], ["content", true],
  ["body_json", false], ["metadata_json", false],
];

/**
 * ONE candidate construction for a full row: column claims keep
 * their provenance, every blob home is raw-analysed (duplicate /
 * malformed / case-variant aware), tags_json merges. `blob` may be
 * one parsed blob or an array of them (legacy callers); then blob
 * homes come from those objects instead of the row's raw columns.
 */
export function dtuCandidateFromRow(row, blob, opts = {}) {
  const cand = _emptyCandidate();
  try { return _dtuCandidateFromRowInner(cand, row, blob, opts); }
  catch { cand._invalid = true; return _finalizeCandidate(cand); }
}
function _dtuCandidateFromRowInner(cand, row, blob, opts = {}) {
  const r = row || {};
  cand._colCreator = r.creator_id ?? undefined;
  cand._colOwner = r.owner_user_id ?? undefined;
  // Column markers (bounded strings; oversize fails closed).
  for (const [col, field] of [
    ["visibility", "visibility"], ["privacy", "privacy"],
    ["scope", "scope"], ["federation_tier", "federation_tier"],
  ]) {
    const v = r[col];
    if (v == null || v === "") continue;
    if (typeof v === "string" && v.length > 512) { cand._invalid = true; continue; }
    cand[field].push(v);
    if (field === "visibility") cand._pubVisibility.push(v);
    if (field === "scope") cand._pubScope.push(v);
  }
  if (r.status != null && r.status !== "") _collectStatus(cand, r.status);
  if (r.source != null && r.source !== "") _collectSource(cand, r.source);
  if (r.machine_kind != null && r.machine_kind !== "") _collectMachine(cand, r.machine_kind);
  if (blob !== undefined && blob !== null) {
    const blobs = Array.isArray(blob) ? blob : [blob];
    for (const b of blobs) {
      if (b && typeof b === "object" && !Array.isArray(b)) {
        _collectFromObject(cand, b, { nodes: 0 });
      } else if (b != null) cand._invalid = true;
    }
  } else {
    const proseType = _isProseType(r.content_type ?? r.type);
    const governingPublished = normalizeMarkerValues(cand._pubVisibility)
      .some((v) => PUBLISHED.has(v))
      || normalizeMarkerValues(cand._pubScope).some((v) => SCOPE_PUBLISHED.has(v));
    for (const [col, proseOk] of _BLOB_HOMES) {
      if (r[col] !== undefined) {
        _parseRawBlob(cand, r[col], {
          proseOk, proseType: proseType && col === "content", governingPublished,
          deadlineMs: opts.deadlineMs || 0,
          workBudget: opts.workBudget || null,
        });
      }
    }
  }
  _parseTagsJson(cand, r.tags_json, opts);
  return _finalizeCandidate(cand);
}

const _PROSE_TYPES = new Set([
  "text", "prose", "plain", "plaintext", "text/plain", "markdown", "md",
]);
function _isProseType(v) {
  return typeof v === "string" && _PROSE_TYPES.has(v.trim().toLowerCase());
}

// ── Owner resolution ─────────────────────────────────────────────────
// Column claims are provenance; blob claims are stamps anyone who
// wrote the blob could forge. A canonical blob claim is honoured
// only when it is consistent with the creator/owner column or no
// creator claim exists:
//  - owner column present: it alone decides (stamped divergent
//    claims ignored — victim-stamped-by-attacker is not readable
//    by the victim, and the attacker keeps their own row).
//  - real-user creator column: the creator decides; a divergent
//    stamped owner/author claim is claim abuse and is ignored.
//  - system creator column: system-made-for-user claims are
//    honoured (all divergent user claims must match the viewer's
//    id forms — same person, two spellings, resolves).
//  - no columns: canonical claims must all match viewer forms;
//    a blob creator_id divergent from the canonical owner is a
//    provenance conflict and hides from both.
// Duplicate divergent owner/creator keys (_poison) hide from both
// claimants regardless.
function _viewerOwns(cand, viewerId) {
  if (cand._poison) return false;
  if (viewerId == null || (Array.isArray(viewerId) && !viewerId.length)) return false;
  const forms = _claims(Array.isArray(viewerId) ? viewerId : [viewerId]);
  if (!forms.length) return false;
  const colOwner = _ownerClaim(cand._colOwner);
  if (colOwner) return forms.includes(colOwner);
  const colCreator = _ownerClaim(cand._colCreator);
  const canonical = _claims(cand.owner_id, cand.owner_user_id);
  const creatorClaims = _claims(cand.creator_id);
  const nonCanonical = _claims(
    cand.author, cand.ownerId, cand.authorId, cand.userId, cand.createdBy,
    cand.creatorId, cand.creator, cand.owner,
  );
  if (colCreator && !_isSystemClaim(colCreator)) {
    return forms.includes(colCreator);
  }
  if (colCreator && _isSystemClaim(colCreator)) {
    // Owner/author assignment claims are honoured; a blob
    // creator_id divergent from the system column is provenance
    // forgery — it poisons the system corpus (see
    // _isTrueSystemCorpus) but grants the stamper nothing.
    const userClaims = [...canonical, ...nonCanonical]
      .filter((c) => !_isSystemClaim(c));
    if (canonical.some(_isSystemClaim) && userClaims.length) {
      return canonical.every((c) => forms.includes(c));
    }
    if (userClaims.length) return [...new Set(userClaims)].every((c) => forms.includes(c));
    return forms.some(_isSystemClaim);
  }
  if (canonical.length) {
    const realCreator = creatorClaims.filter((c) => !_isSystemClaim(c));
    if (realCreator.length && !realCreator.some((c) => canonical.includes(c))) {
      return false; // blob creator vs blob owner provenance conflict
    }
    return canonical.every((c) => forms.includes(c));
  }
  const all = [...new Set([...nonCanonical, ...creatorClaims])];
  if (!all.length) return false;
  const userClaims = all.filter((c) => !_isSystemClaim(c));
  if (!userClaims.length) return forms.some(_isSystemClaim);
  return userClaims.every((c) => forms.includes(c))
    && (!all.some(_isSystemClaim) || forms.some(_isSystemClaim));
}
/** Exported owner check (same resolution the predicate uses). */
export function dtuViewerOwns(d, viewerId) {
  if (!d || typeof d !== "object") return false;
  try {
    return _viewerOwns(d._isCandidate ? d : _candidateFromObject(d), viewerId);
  } catch { return false; }
}

/**
 * True system corpus: canonical creator "system" (column, or blob
 * creator_id with no column contradiction), NO divergent real-user
 * claim in any owner form, no extraction failure. A user-stamped
 * scope:'system' row is not system corpus.
 */
function _isTrueSystemCorpus(cand) {
  if (cand._invalid || cand._poison) return false;
  const colOwner = _ownerClaim(cand._colOwner);
  if (colOwner && !_isSystemClaim(colOwner)) return false;
  const colCreator = _ownerClaim(cand._colCreator);
  const creatorClaims = _claims(cand.creator_id, cand.creatorId);
  if (colCreator) {
    if (!_isSystemClaim(colCreator)) return false;
  } else if (!creatorClaims.length || !creatorClaims.every(_isSystemClaim)) {
    return false;
  }
  const others = _claims(
    cand.owner_id, cand.owner_user_id, cand.author, cand.ownerId,
    cand.authorId, cand.userId, cand.createdBy, cand.creator, cand.owner,
    creatorClaims,
  );
  return others.every(_isSystemClaim);
}

// Source/machine vocabulary, structural: a value is neutral
// ONLY when it is a known legit system spelling (system/feed/
// api/model/solver/compute/import/machine/generated/seed/
// deterministic/sensor/template/scheduled/pipeline/service/
// engine/kernel/simulation/...). Every other value — human
// synonyms (individual/customer/client/employee/student/
// visitor/contributor/editor/writer/developer/operator/admin/
// owner/subscriber/account/profile/identity...), machine
// synonyms (script/program/executable/binary/repository/
// sourcecode/notebook/document...), code/snippet/snapshot
// kinds, or a wholly unknown value — soft-restricts: a
// published marker exempts it, scope-global alone does not.
// A restrictive stem anywhere wins over a legit substring
// (user-feed, human-api, code-engine still restrict).
const _SOURCE_LEGIT = [
  "system", "feed", "model", "solver", "compute", "import",
  "machine", "generated", "seed", "deterministic", "sensor",
  "template", "scheduled", "autonomous", "oracle", "pipeline",
  "service", "server", "platform", "engine", "kernel",
  "simulation", "simulator", "sync", "archive", "dataset",
  "database", "crawler", "cron", "worker", "runtime", "index",
  "search", "public", "global", "open", "published",
  "marketplace", "ollama", "brain", "lens", "dtu", "heartbeat",
  "evolved", "learned", "recorded", "weather", "arxiv",
  "crossref", "courtlistener", "coingecko", "concordia",
  "github", "world", "bank", "data", "stream", "utility",
  "meteo", "skill", "cast", "test", "memory", "conversation",
  "event", "json", "sqlite", "applehealth", "after", "error",
  "synced", "syncedglobal", "tool", "rss", "http", "https", "web",
  "news", "openai", "wikipedia", "pubmed", "semantic", "scholar",
  "learning", "apple", "google", "microsoft", "samsung",
  "garmin", "fitbit", "health", "fitness", "activity",
  "watch", "kit", "sports", "music", "strava", "fit",
  "sleep", "wellness", "market", "stock", "finance",
  // Device/service brands: appleTV, googleHome, whoop, oura,
  // and their app compounds (appleTVApp, googleHomeApp,
  // whoopApp, ouraApp).
  "tv", "home", "whoop", "oura", "app",
];
const _SOURCE_LEGIT_SHORT = ["api", "ai", "llm"];
// Segment-exact vocabulary: a legit stem must be a WHOLE
// token/segment, and every segment must be legit. Substring
// bypasses (banana-system, victimfeed, apiary, systematic,
// code-engine as a source) restrict; legit compounds
// (github-api, crossref-feed, system-feed) stay neutral.
const _vocabSegments = (v) => {
  if (typeof v !== "string") return null;
  if (v.includes(_TRUNCATED) || v.includes("\u0000")) return null;
  // CamelCase segments split like separator segments:
  // systemFeed / githubApi / APIFeed / githubAPI land on
  // [system, feed] / [github, api]; bananaSystem and
  // victimFeed still carry a non-legit segment and restrict.
  return _decodeEntityEscapes(v)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((seg) => foldMarkerToken(seg)).filter(Boolean);
};
// Glue pieces that only legitimise inside a lower-glued
// compound whose every piece is legit: feedback (feed+back),
// feedstock (feed+stock), machineLearning (machine+learning),
// nodejs (node+js). A restrictive piece anywhere (userfeed,
// feeduser, bananaSystem, apiary, systematic, codeengine —
// "code" is never a legit piece) still restricts. Engine is a
// legit piece like any other: enginefeed / systemengine /
// feedengine are neutral compounds.
const _VOCAB_GLUE_PIECES = ["learning", "back", "stock", "js"];
const _isLegitSegment = (seg, legit, allowGlue = false) => {
  if (legit.includes(seg) || _SOURCE_LEGIT_SHORT.includes(seg)) return true;
  if (/^[0-9]+$/.test(seg) || /^[a-z][0-9]+$/.test(seg)) return true;
  // Versioned legit stem: api2 / feed3 / rss2.
  const versioned = /^([a-z]+)[0-9]+$/.exec(seg);
  if (versioned && (legit.includes(versioned[1])
      || _SOURCE_LEGIT_SHORT.includes(versioned[1]))) return true;
  if ((seg.endsWith("s") && legit.includes(seg.slice(0, -1)))
    || (seg.endsWith("es") && legit.includes(seg.slice(0, -2)))) return true;
  // Lower-glued compound: systemfeed / githubapi / apifeed /
  // feedapi / enginefeed / api2feed segment into legit pieces
  // exactly (DP over the bounded segment, every piece legit —
  // a piece may carry a version digit run, api2+feed — at
  // least two pieces).
  if (!allowGlue || seg.length < 5 || seg.length > 64) return false;
  const pieces = new Set([...legit, ..._SOURCE_LEGIT_SHORT,
    ..._VOCAB_GLUE_PIECES]);
  const reachable = new Array(seg.length + 1).fill(false);
  reachable[0] = true;
  for (let at = 0; at < seg.length; at++) {
    if (!reachable[at]) continue;
    for (let end = at + 2; end <= seg.length; end++) {
      if (at === 0 && end === seg.length) continue;
      const piece = seg.slice(at, end);
      if (pieces.has(piece)) { reachable[end] = true; continue; }
      const vp = /^([a-z]+)[0-9]+$/.exec(piece);
      if (vp && pieces.has(vp[1])) reachable[end] = true;
    }
  }
  return reachable[seg.length];
};
const _isLegitVocabValue = (v, legit, allowGlue = false) => {
  const segments = _vocabSegments(v);
  if (!segments) return false;
  if (!segments.length) return true; // empty is absent
  // Whole-value spelling first: camelCase javaScript /
  // TypeScript split into java+script / type+script, but the
  // unsplit folded value is itself a legit kind.
  const whole = segments.join("");
  if (legit.includes(whole) || _SOURCE_LEGIT_SHORT.includes(whole)) {
    return true;
  }
  // Camel compound of legit kinds: JavaScriptNode /
  // TypeScriptNode / GoLangNode / NodeJavaScript split into
  // java+script+node etc, but the joined value segments
  // exactly into legit pieces (javascript+node). A restrictive
  // piece anywhere (userNode, codeNode, appleUserFeed) still
  // restricts. Source brands/health compounds segment the
  // same way: appleHealthFeed, googleHealthFeed,
  // fitbitHealthFeed, healthDataFeed, marketFeed.
  if (allowGlue && _isLegitSegment(whole, legit, true)) return true;
  return segments.every((seg) => _isLegitSegment(seg, legit, allowGlue));
};
const _isUserSource = (v) => !_isLegitVocabValue(v, _SOURCE_LEGIT, true);
// Machine vocabulary: known legit kinds (model/system/solver/
// compute/engine/kernel/simulation/runtime/pipeline/service/
// tool/utility/brain/oracle/sensor/device/hardware) are
// neutral; code/snippet/snapshot and every unknown/synonym
// kind soft-restricts the same way.
const _MACHINE_LEGIT = [
  "model", "system", "solver", "compute", "engine", "kernel",
  "simulation", "simulator", "runtime", "pipeline", "service",
  "server", "platform", "tool", "utility", "brain", "oracle",
  "sensor", "device", "hardware", "deterministic", "generated",
  "ollama", "feed", "import", "machine", "seed", "template",
  "scheduled", "autonomous", "dataset", "database", "crawler",
  "cron", "worker", "index", "search", "public", "global",
  "open", "published", "github", "crossref", "data", "stream",
  "utility", "world", "event", "memory", "conversation",
  "gpu", "cpu", "wasm", "node", "python",
  // Runtime/language kinds are neutral machine vocabulary:
  // nodeJS/nodejs, typescript, rust, deno, bun, java, golang.
  "nodejs", "typescript", "javascript", "rust", "deno", "bun",
  "java", "golang", "go", "js", "ruby", "php", "kotlin", "swift",
  // Go/JS glue and app compounds: gojs, jsgo, GoApp, appGo.
  "gojs", "jsgo", "app",
  "scriptnode", "scriptruntime", "scriptengine",
];
// Machine kinds glue like source values: denojs, nodepython,
// rustjs, javascriptnode segment into legit pieces exactly;
// pythonscript / codeengine carry a non-legit piece and
// restrict.
const _isRestrictiveMachine = (v) =>
  (typeof v === "string" && PRIVATE_BY_DEFAULT_KINDS.has(foldMarkerToken(v)))
  || !_isLegitVocabValue(v, _MACHINE_LEGIT, true);

/**
 * THE visibility predicate. Search, verify, expert gather, facets
 * and trending build the same candidate and run it through here,
 * so a row is visible on every surface or on none. Extraction
 * failure (_invalid/_poison) is hard-restrictive. Soft markers
 * (personal/local/unknown scope, federation tier below global,
 * user source, private-by-default machine kind) hide unless an
 * explicit published marker is present at a root/meta home; hard
 * markers (private/internal visibility or privacy, user/internal
 * scope, quarantine) hide regardless. Scope/visibility 'system'
 * is soft with one exception: true system corpus is visible.
 */
function _classifyCandidate(cand) {
  const visibility = normalizeMarkerValues(cand.visibility);
  const privacy = normalizeMarkerValues(cand.privacy);
  const scope = normalizeMarkerValues(cand.scope);
  const federation = normalizeMarkerValues(cand.federation_tier);
  const published = normalizeMarkerValues(cand._pubVisibility).some((v) => PUBLISHED.has(v))
    || normalizeMarkerValues(cand._pubScope).some((v) => SCOPE_PUBLISHED.has(v));
  const sourceVals = cand.source;
  const machineKinds = cand.machine_kind;
  const systemMarker = scope.includes("system") || visibility.includes("system");
  const hard =
    cand._metaHidden || cand._invalid || cand._poison ||
    (cand.tags.length > 0 && isQuarantined({ tags: cand.tags })) ||
    visibility.some((v) => !PUBLISHED.has(v) && v !== "system") ||
    privacy.some((v) => !PRIVACY_NEUTRAL.has(v)) ||
    scope.some((v) => _isHardScope(v)) ||
    federation.some((v) => v === _NONSTRING);
  const soft = !published && (
    scope.some((v) => !SCOPE_NEUTRAL.has(v) && v !== "system") ||
    federation.some((v) => !FED_NEUTRAL.has(v)) ||
    sourceVals.some((v) => _isUserSource(v)) ||
    machineKinds.some((v) => _isRestrictiveMachine(v))
  );
  const systemSoft = systemMarker && !published && !_isTrueSystemCorpus(cand);
  return { hard, soft, systemSoft, published };
}

export function privateDtuHiddenFrom(d, viewerId) {
  if (!d || typeof d !== "object") return true;
  try {
    const cand = d._isCandidate ? d : _candidateFromObject(d);
    if (cand._metaHidden) return true;
    const { hard, soft, systemSoft } = _classifyCandidate(cand);
    if (!hard && !soft && !systemSoft) return false;
    return !_viewerOwns(cand, viewerId);
  } catch { return true; }
}

// ── SQL marker projection (scan approximation) ───────────────────────
// Surfaces must not transfer/parse full blobs per scanned row. One
// multi-path json_extract per blob column, guarded per-row by
// json_valid, substr-bounded so transfer stays small. The scan is
// an approximation with two honest outcomes: scan-visible rows are
// raw-verified before serving, and scan-hidden rows that the
// projection may have misread (truncated/oversize/malformed
// sentinel, case-variant or deep-meta publish, prose-typed
// content) are raw-verified as suspects within the same budget —
// so SQL and JS candidate semantics agree on every surface.
const _SCAN_FIELDS = [
  "scope", "visibility", "privacy", "federation_tier", "federationTier",
  "status", "source", "tags", "machine", "machine_kind", "machineKind",
  "owner_id", "owner_user_id", "ownerId", "ownerUserId", "author",
  "authorId", "author_user_id", "userId",
  "createdBy", "created_by", "creator_id", "creatorId", "creator", "owner",
];
const _SCAN_MARKER_SUBSET = [
  "scope", "visibility", "privacy", "federation_tier", "status",
  "source", "tags", "machine", "machine_kind",
];
const _SCAN_PATHS = [
  ..._SCAN_FIELDS.map((f) => [f, f]),
  ["hidden", "hidden"], ["hidden", "meta.hidden"],
  // One meta level in the projection; deeper meta publish/owner
  // shapes read as soft/hard suspects and raw verification (which
  // walks the full meta chain) decides them.
  ...[..._SCAN_MARKER_SUBSET, "owner_id", "owner_user_id", "author", "creator_id"]
    .map((f) => [f, "meta." + f]),
];
const _BLOB_COLS = ["data", "content", "body_json", "metadata_json", "meta_json"];
const _MARKER_COLS = ["visibility", "privacy", "scope", "federation_tier", "source", "machine_kind", "owner_user_id", "creator_id", "status", "content_type", "type"];
const _SCAN_MARKER_CAP = 4096;
const _INVALID_SENTINEL = `'"__dtu_invalid__"'`;

const _SCAN_BLOB_CAP = 8192;
// No SQL instr() lexical flag: 55 patterns over a 16MB blob cost
// seconds in SQLite, and a quoted marker in a note false-hides a
// legit public row. Oversize blobs are suspects; raw verification
// scans the whole blob exactly (quoted examples included) within
// the deadline, truncated honestly past it.
function _blobScanExpr(alias, col, i) {
  const c = `${alias}${col}`;
  const paths = _SCAN_PATHS.map(([, p]) => `'$.${p}'`).join(", ");
  // Plain prose carries no scan markers (raw verification lexically
  // checks embedded restrictive patterns); a JSON attempt must
  // extract cleanly or become a suspect for raw verification.
  // Oversize blobs are suspects, never JSON-parsed in SQL.
  return `(CASE WHEN ${c} IS NULL THEN NULL `
    + `WHEN length(${c}) > ${_SCAN_BLOB_CAP} THEN ${_INVALID_SENTINEL} `
    + `WHEN trim(${c}, char(9,10,13,32)) = '' THEN NULL `
    + `WHEN substr(ltrim(${c}, char(9,10,13,32,65279,11,12,160,8203,8204,8205,8288)), 1, 1) != '{' THEN NULL `
    + `WHEN json_valid(${c}) = 0 THEN ${_INVALID_SENTINEL} `
    + `ELSE substr(json_extract(${c}, ${paths}), 1, ${_SCAN_MARKER_CAP}) END) AS _mk${i}`;
}

/**
 * Projection plan for a dtus table shape. `selectExprs` are SQL
 * expressions (aliased _mk<i> / _col_<name> / _tags_json) to add to
 * a SELECT; `candidate(row)` rebuilds the scan candidate;
 * `verify(db, id)` / `verifyMany(db, ids)` raw-verify candidates
 * from bounded blob fetches — the exact candidate
 * dtuCandidateFromRow builds from the full row.
 */
export function dtuMarkerProjection(cols, alias = "") {
  const colSet = cols instanceof Set ? cols : new Set(cols || []);
  const blobCols = _BLOB_COLS.filter((c) => colSet.has(c));
  const markerCols = _MARKER_COLS.filter((c) => colSet.has(c));
  const selectExprs = blobCols.map((c, i) => _blobScanExpr(alias, c, i));
  const colExprs = markerCols.map(
    (c) => `CAST(substr(CAST(${alias}${c} AS BLOB), 1, 512) AS TEXT) AS _col_${c}`);
  if (colSet.has("tags_json")) {
    colExprs.push(`(CASE WHEN ${alias}tags_json IS NULL THEN NULL`
      + ` WHEN LENGTH(${alias}tags_json) <= 16384 THEN ${alias}tags_json`
      + ` ELSE '["quarantine:oversize-tags"]' END) AS _tags_json`);
  }
  selectExprs.push(...colExprs);
  // Deterministic window heaviness: total blob bytes per row,
  // independent of query matches, cache state and timing.
  const byteCols = [...blobCols, ...(colSet.has("tags_json") ? ["tags_json"] : [])];
  const blobBytesExpr = byteCols.length
    ? byteCols.map((c) => `coalesce(length(cast(${alias}${c} as blob)), 0)`).join(" + ")
    : "0";
  selectExprs.push(`(${blobBytesExpr}) AS _blob_bytes`);
  const selectExprsFast = selectExprs;

  function candidate(row) {
    const cand = _emptyCandidate();
    cand._colCreator = row?._col_creator_id ?? row?.creator_id ?? undefined;
    cand._colOwner = row?._col_owner_user_id ?? row?.owner_user_id ?? undefined;
    for (let i = 0; i < blobCols.length; i++) {
      const raw = row?.[`_mk${i}`];
      if (typeof raw !== "string") continue;
      let vals;
      try { vals = JSON.parse(raw); } catch { cand._scanSuspect = 2; continue; }
      if (!Array.isArray(vals)) { cand._scanSuspect = 2; continue; }
      if (raw.length >= _SCAN_MARKER_CAP) cand._scanSuspect = Math.max(cand._scanSuspect, 2);
      for (let j = 0; j < vals.length; j++) {
        const v = vals[j];
        if (v == null) continue;
        const field = _SCAN_PATHS[j][0];
        if (field === "hidden") _collectKeyValue(cand, "pub", field, v);
        else if (field === "tags") _collectTags(cand, v);
        else if (field === "source") _collectSource(cand, v);
        else if (field === "machine" || field === "machine_kind" || field === "machineKind") {
          _collectMachine(cand, v);
        } else if (field === "status") _collectStatus(cand, v);
        else if (["visibility", "scope", "privacy",
          "federation_tier", "federationTier"].includes(field)) {
          // Nested hard-marker objects unwrap exactly like
          // raw verification (recognised subkey names the
          // value; unknown-key scalar stays restrictive).
          _collectKeyValue(cand, "pub", field, v);
        } else {
          const ownerField = _OWNER_FIELDS[_foldMarkerKey(field)] || field;
          if (typeof v === "object") _collectClaims(cand, ownerField, v);
          else cand[ownerField].push(v);
        }
      }
    }
    for (const c of markerCols) {
      const v = row?.[`_col_${c}`] ?? null;
      if (v == null || v === "") continue;
      // Column hard markers decide regardless of blob content:
      // raw verification cannot unhide the row for anon.
      if (c === "visibility" && normalizeMarkerValues(v)
          .some((x) => !PUBLISHED.has(x) && x !== "system")) cand._scanColumnHard = true;
      if (c === "privacy" && normalizeMarkerValues(v)
          .some((x) => !PRIVACY_NEUTRAL.has(x))) cand._scanColumnHard = true;
      if (c === "scope" && normalizeMarkerValues(v)
          .some((x) => _isHardScope(x))) cand._scanColumnHard = true;
      if (c === "status" && normalizeMarkerValues(v)
          .some((x) => x === _NONSTRING || !isPublicMarkerToken(x))) {
        cand._scanColumnHard = true;
      }
      if (c === "source") _collectSource(cand, v);
      else if (c === "machine_kind") _collectMachine(cand, v);
      else if (c === "status") _collectStatus(cand, v);
      else if (c === "content_type" || c === "type") {
        // Prose-typed content markers extracted above may not
        // govern; raw verification decides.
        if (_isProseType(v)) cand._scanSuspect = Math.max(cand._scanSuspect, 1);
      } else if (c === "owner_user_id" || c === "creator_id") continue;
      else {
        cand[c].push(v);
        if (c === "visibility") cand._pubVisibility.push(v);
        if (c === "scope") cand._pubScope.push(v);
      }
    }
    _parseTagsJson(cand, row?._tags_json);
    // Oversize tags_json sentinel: scan-hidden, raw verification
    // (anon included) decides — a legit big tag list stays
    // visible, a quarantine tag at any offset still hides. The
    // sentinel is matched on the RAW projection value, never on
    // cand.tags: tag folding rewrites "quarantine:oversize-tags"
    // to "quarantine:folded", so a folded-tag match misses and
    // the row reads column-hard with suspect level 0 — legit
    // oversize rows silently dropped, never raw-verified.
    const oversizeTags = row?._tags_json === '["quarantine:oversize-tags"]';
    if (oversizeTags) {
      cand._scanSuspect = Math.max(cand._scanSuspect, 2);
    }
    if (cand.tags.length && isQuarantined({ tags: cand.tags })
        && !oversizeTags) {
      cand._scanColumnHard = true;
    }
    return _finalizeCandidate(cand);
  }

  // Raw verification: the WHOLE of every marker home is examined
  // at any length — no head/tail window and no size cap a private
  // marker can hide past. Homes up to 64KB ride the bulk fetch;
  // larger homes are assembled in one whole-column fetch
  // (deadline-checked first, one row at a time) and scanned by
  // the chunked iterative tokenizer, most-restrictive across the
  // whole home even against a governing published column. Past
  // the deadline assembly/scan fails closed with an honest
  // _deadlineExceeded (owner column still reads), never a
  // governing-public tradeoff. tags_json assembles whole too.
  const rawCols = [
    ...markerCols.filter((c) => c !== "owner_user_id" && c !== "creator_id"),
    ...(colSet.has("creator_id") ? ["creator_id"] : []),
    ...(colSet.has("owner_user_id") ? ["owner_user_id"] : []),
  ];
  const _HEAD = 65536;
  const rawSelect = [
    "id",
    ...rawCols.map((c) => `CAST(substr(CAST(${c} AS BLOB), 1, 512) AS TEXT) AS ${c}`),
    ...blobCols.map((c) => `CAST(substr(CAST(${c} AS BLOB), 1, ${_HEAD}) AS TEXT) AS ${c}, length(CAST(${c} AS BLOB)) AS _len_${c}`),
    ...(colSet.has("tags_json")
      ? [`CAST(substr(CAST(tags_json AS BLOB), 1, 262144) AS TEXT) AS tags_json, length(CAST(tags_json AS BLOB)) AS _len_tags_json`] : []),
  ].join(", ");
  const _wholeStmts = new Map();
  function assemble(db, id, col, len, head, deadlineMs, prefetched) {
    if (len <= head.length) return head;
    if (prefetched && typeof prefetched[col] === "string") return prefetched[col];
    if (deadlineMs && Date.now() > deadlineMs) return null;
    // One whole-column fetch: substr chunking is quadratic in
    // SQLite (each chunk rescans from the start for UTF-8), a
    // single fetch is linear; the lexical scan over it is the
    // chunked, deadline/work-checked part.
    let stmt = _wholeStmts.get(col);
    if (!stmt) {
      stmt = db.prepare(`SELECT ${col} AS whole FROM dtus WHERE id = ?`);
      _wholeStmts.set(col, stmt);
    }
    const row = stmt.get(id);
    return typeof row?.whole === "string" ? row.whole : null;
  }
  // Candidate cache: hash keys only (never full-blob retention),
  // byte + entry caps actually counted with LRU eviction, so
  // heap stays bounded however many distinct homes verify.
  const _CACHE_MAX_ENTRIES = 512;
  const _CACHE_MAX_BYTES = 64 * 1024 * 1024;
  const _candCache = new Map();
  let _candCacheBytes = 0;
  function cacheStats() {
    return {
      entries: _candCache.size, bytes: _candCacheBytes,
      maxEntries: _CACHE_MAX_ENTRIES, maxBytes: _CACHE_MAX_BYTES,
    };
  }
  function candidateFromRawRow(db, row, deadlineMs = 0, prefetched = null, workBudget = null) {
    if (!row) return null;
    const homeBytes = blobCols.reduce((n, c) => n + (row[`_len_${c}`] ?? 0), 0)
      + (row._len_tags_json ?? 0);
    const budgetPlaceholder = () => {
      const copy = { ...row, tags_json: null };
      for (const c of blobCols) copy[c] = null;
      const cand = dtuCandidateFromRow(copy, undefined, {});
      cand._invalid = true;
      cand._deadlineExceeded = true;
      return _finalizeCandidate(cand);
    };
    if ((workBudget && workBudget.tokens <= 0)
        || (deadlineMs && Date.now() > deadlineMs)) {
      if (workBudget) workBudget.tokens = -1;
      return budgetPlaceholder();
    }
    if (workBudget) {
      // Deterministic work accounting: bytes count whether the
      // candidate is cached or freshly scanned, so truncated
      // shape cannot depend on cache state.
      if (workBudget.bytes < homeBytes) {
        workBudget.bytes = -1;
        return budgetPlaceholder();
      }
      workBudget.bytes -= homeBytes;
    }
    const copy = { ...row };
    let assemblyFailed = false;
    for (const c of blobCols) {
      const len = row[`_len_${c}`] ?? 0;
      if (len > _HEAD && typeof row[c] === "string") {
        const full = assemble(db, row.id, c, len, row[c], deadlineMs, prefetched);
        if (full == null) { assemblyFailed = true; copy[c] = null; }
        else copy[c] = full;
      }
    }
    if ((row._len_tags_json ?? 0) > 262144 && typeof row.tags_json === "string") {
      const full = assemble(db, row.id, "tags_json", row._len_tags_json, row.tags_json, deadlineMs, prefetched);
      if (full == null) { assemblyFailed = true; copy.tags_json = null; }
      else copy.tags_json = full;
    }
    const cacheParts = [...rawCols.map((c) => copy[c]),
      ...blobCols.map((c) => copy[c]), copy.tags_json]
      .map((v) => (typeof v === "string" ? v : ""));
    const representedBytes = cacheParts.reduce((n, part) => n + part.length, 0);
    let cacheKey = null;
    if (!assemblyFailed && representedBytes <= _CACHE_MAX_BYTES) {
      const hash = createHash("sha256");
      for (const part of cacheParts) {
        hash.update(String(part.length));
        hash.update("\u0000");
        hash.update(part);
        hash.update("\u0000");
      }
      cacheKey = hash.digest("hex");
      const hit = _candCache.get(cacheKey);
      if (hit) {
        if (workBudget) {
          if (workBudget.tokens < hit.cand._workTokens) {
            workBudget.tokens = -1;
            return budgetPlaceholder();
          }
          workBudget.tokens -= hit.cand._workTokens;
        }
        _candCache.delete(cacheKey);
        _candCache.set(cacheKey, hit); // LRU refresh
        return hit.cand;
      }
    }
    const cand = dtuCandidateFromRow(copy, undefined, { deadlineMs, workBudget });
    if (assemblyFailed) {
      cand._invalid = true;
      cand._deadlineExceeded = true;
    }
    _finalizeCandidate(cand);
    // Never cache a budget/deadline-exceeded candidate: its
    // extraction is partial, so caching it would poison later
    // fresh-budget verifies and make shape depend on whichever
    // corpus/query happened to scan it first.
    const budgetExceeded = cand._deadlineExceeded
      || (workBudget && workBudget.tokens <= 0)
      || (deadlineMs && Date.now() > deadlineMs && cand._invalid);
    if (cacheKey && !assemblyFailed && !budgetExceeded) {
      while (_candCache.size >= _CACHE_MAX_ENTRIES
          || _candCacheBytes + representedBytes > _CACHE_MAX_BYTES) {
        const oldest = _candCache.entries().next().value;
        if (!oldest) break;
        _candCache.delete(oldest[0]);
        _candCacheBytes -= oldest[1].bytes;
      }
      _candCache.set(cacheKey, { cand, bytes: representedBytes });
      _candCacheBytes += representedBytes;
    }
    return cand;
  }
  let verifyStmt = null;
  function verify(db, id, opts = {}) {
    try {
      verifyStmt = verifyStmt || db.prepare(`SELECT ${rawSelect} FROM dtus WHERE id = ?`);
      return candidateFromRawRow(
        db, verifyStmt.get(id), opts.deadlineMs || 0, null, opts.workBudget || null);
    } catch { return null; }
  }
  function verifyMany(db, ids, opts = {}) {
    const out = new Map();
    for (let s = 0; s < ids.length; s += 128) {
      const chunk = ids.slice(s, s + 128);
      try {
        const rows = db.prepare(
          `SELECT ${rawSelect} FROM dtus WHERE id IN (${chunk.map(() => "?").join(",")})`,
        ).all(...chunk);
        const byId = new Map(rows.map((r) => [r.id, r]));
        // Bulk-assemble oversize homes for the chunk in one query
        // per column (bounded total bytes); per-row assembly
        // queries let a flood chunk burn the deadline before a
        // legit row later in the queue is even evaluated.
        const prefetched = new Map();
        const needCols = [
          ...blobCols.map((c) => [c, _HEAD]),
          ...(colSet.has("tags_json") ? [["tags_json", 262144]] : []),
        ];
        for (const [col, headCap] of needCols) {
          const need = rows.filter((r) => (r[`_len_${col}`] ?? 0) > headCap);
          const total = need.reduce((n, r) => n + (r[`_len_${col}`] ?? 0), 0);
          if (!need.length || total > 67108864) continue;
          const whole = db.prepare(
            `SELECT id, ${col} AS whole FROM dtus WHERE id IN (${need.map(() => "?").join(",")})`,
          ).all(...need.map((r) => r.id));
          for (const w of whole) {
            if (!prefetched.has(w.id)) prefetched.set(w.id, {});
            prefetched.get(w.id)[col] = w.whole;
          }
        }
        // Queue order, not DB order: scan-visible legit rows
        // verify before suspect flood rows in the same chunk.
        for (const id of chunk) {
          const row = byId.get(id);
          if (!row) continue;
          out.set(row.id, candidateFromRawRow(
            db, row, opts.deadlineMs || 0,
            prefetched.get(row.id) || null, opts.workBudget || null));
        }
      } catch { /* missing verification fails closed at the caller */ }
    }
    return out;
  }
  return { blobCols, markerCols, selectExprs, selectExprsFast, candidate, verify, verifyMany, cacheStats };
}

/**
 * Suspect level for a scan-hidden candidate: 2 = projection may
 * have misread it (truncated/oversize/malformed/prose-typed),
 * 1 = soft-hidden (a missed publish marker could show it) or
 * hard-hidden for an authed viewer (a missed owner claim could
 * show it), 0 = not worth raw verification. Surfaces raw-verify
 * suspects in level order within the scan budget.
 */
export function dtuScanSuspectLevel(cand, viewerId) {
  if (!cand || !privateDtuHiddenFrom(cand, viewerId)) return 0;
  // Anon + column hard marker: no blob content can unhide it,
  // so suspect raw verification is pure CPU burn (flood shape).
  if (!viewerId && cand._scanColumnHard) return 0;
  if (cand._scanSuspect >= 2) return 2;
  const { hard } = _classifyCandidate(cand);
  if (!hard) return 1;
  if (cand._scanSuspect >= 1) return 1;
  return viewerId ? 1 : 0;
}

/** True for the SQLite malformed-JSON error (legacy callers). */
export function isMalformedJsonError(err) {
  return /malformed JSON/i.test(String(err?.message || err || ""));
}

/**
 * Legacy helper: run a projected query. The per-row json_valid
 * guard means malformed blobs no longer raise, so there is no
 * retry — a retry would null every neighbour's markers.
 */
export function runProjectedQuery(projection, build) {
  const frag = projection.selectExprs.length
    ? ", " + projection.selectExprs.join(", ") : "";
  return build(frag);
}

/**
 * Deterministic verify work budget shared by search/expert (and
 * aggregates): total home bytes + lexical tokens examined in the
 * fixed window. Truncated shape derives from corpus/window
 * heaviness against this budget — never from wall-clock timing,
 * cache state, row order or whether the query matched hidden
 * rows — so identity and nonexistent queries read the same.
 */
export const DTU_VERIFY_WORK_BYTES = 128 * 1024 * 1024;
export const DTU_VERIFY_WORK_TOKENS = 16 * 1024 * 1024;
export const dtuVerifyWorkBudget = () => ({
  bytes: DTU_VERIFY_WORK_BYTES, tokens: DTU_VERIFY_WORK_TOKENS,
});

/**
 * Whole-row structural work expression for search/expert: count
 * of ASCII punctuation / newline characters plus non-ASCII
 * extra UTF-8 bytes (Cf/combining/accented folding work) across
 * the WHOLE of every blob home (plus tags_json), summed per
 * row — never a head sample and never the densest home only.
 * A pad-first many-keys blob, a string/number/object array, a
 * deep nest, prose lines/colons, HTML comment / TD-cell floods
 * (<!-- --> and <td> punctuation) and Cf/combining floods all
 * charge wherever they sit, so the deterministic truncated
 * basis cannot be dodged by moving the dense part past a sample
 * window or into another home. An oversize tags_json home
 * (>256KB) charges its raw quarantine scan by length too: a
 * plain-letter pad tag carries almost no punctuation, yet raw
 * verification marks every character. Nested replace is one
 * shrinking pass per character class in SQLite C, bounded by
 * the scan window byte cap.
 */
const _structuralFnRegistered = new WeakSet();
/**
 * Register the single-pass structural counter on a db handle.
 * One native regex scan counts every class (JSON structure,
 * prose colon/newlines, non-ASCII Cf/combining) instead of a
 * replace pass per class in SQL — a 33MB legit pad scans in
 * one pass, so the scan deadline cannot drop it silently.
 * Returns false when registration is unavailable; callers
 * then use the replace-chain expression.
 */
export function ensureDtuStructuralFunction(db) {
  if (!db || typeof db.function !== "function") return false;
  if (_structuralFnRegistered.has(db)) return true;
  try {
    db.function("concord_structural", { deterministic: true },
      (v) => {
        if (typeof v !== "string" || !v) return 0;
        // Hybrid single-pass count, capped: dense heads
        // (comma/Cf/prose floods) count by char loop with an
        // early cap; sparse legit pads count by native regex
        // replace in 1MB chunks, cap checked between chunks.
        // The cap charges past the allocation cap on its own
        // (70k structural = 150k allocation cap, 210k estimated
        // work), so capping never changes allocation, and a
        // dense flood window truncates on row count; the early
        // exit keeps scan cost bounded per dense row.
        const CAP = 70000;
        // Every ASCII punctuation class drives tokenizer/prose
        // work (JSON structure, comment/TD markup, glued
        // separators, quotes); letters/digits/space pads do not.
        const isS = (k) => (k >= 33 && k <= 47) || (k >= 58 && k <= 64)
          || (k >= 91 && k <= 96) || (k >= 123 && k <= 126)
          || k === 10 || k === 13 || k >= 128;
        const sample = Math.min(v.length, 65536);
        let c = 0;
        for (let i = 0; i < sample; i++) {
          if (isS(v.charCodeAt(i))) c++;
        }
        if (c > sample / 16) {
          for (let i = sample; i < v.length; i++) {
            if (isS(v.charCodeAt(i)) && ++c >= CAP) return c;
          }
          return c;
        }
        c = 0;
        for (let at = 0; at < v.length; at += 1048576) {
          const chunk = v.slice(at, at + 1048576);
          c += chunk.length
            - chunk.replace(/[!-/:-@[-`{-~\n\r\u0080-\uffff]/g, "").length;
          if (c >= CAP) return c;
        }
        return c;
      });
    _structuralFnRegistered.add(db);
    return true;
  } catch { return false; }
}
export function dtuStructuralWorkExpr(cols, alias = "", useFn = false) {
  const colSet = cols instanceof Set ? cols : new Set(cols || []);
  const homes = [..._BLOB_COLS.filter((c) => colSet.has(c)),
    ...(colSet.has("tags_json") ? ["tags_json"] : [])];
  if (!homes.length) return "0";
  return homes.map((c) => {
    const col = `${alias}${c}`;
    // Oversize tags_json: raw quarantine scan marks every
    // character, punctuation or not — charge by length.
    const tagsCharge = c === "tags_json"
      ? ` + (CASE WHEN length(${col}) > 262144 THEN length(${col}) / 12 ELSE 0 END)`
      : "";
    if (useFn) return `(coalesce(concord_structural(${col}), 0)${tagsCharge})`;
    let stripped = col;
    for (const ch of ['"', ",", "{", "}", "[", "]", ":", "<", ">", "!",
      "-", "/", "=", ";", "'", "`", "|", "(", ")", "*", "&", "%", "^",
      "#", "@", "~", "$", "?", "\\", "_", ".", "+"]) {
      stripped = `replace(${stripped}, '${ch.replace(/'/g, "''")}', '')`;
    }
    return `(coalesce(length(${col}) - length(replace(replace(${stripped}, char(10), ''), char(13), '')), 0)`
      + ` + coalesce(length(cast(${col} as blob)) - length(${col}), 0)${tagsCharge})`;
  }).join(" + ");
}
/**
 * Deterministic verify-work estimate from whole-row structural
 * count + blob bytes. The multiplier is conservative against
 * the wall deadline (key folding / cache hashing cost more per
 * structural token than the token charge), so estimated work
 * past the token budget truncates honestly and identically for
 * identity and nonexistent queries, cold or cache-warm, owner
 * or anon — truncated never depends on match, cache or timing.
 */
export const dtuEstimatedVerifyWork = (structural, blobBytes) =>
  (structural || 0) * 3 + (blobBytes || 0) / 512;
/**
 * Deterministic verify allocation charge per row in a heavy
 * window: conservative against actual parse CPU (a comment
 * flood row charges ~48k; a single legit oversize row caps
 * at 150k so big public rows are never starved outright), so
 * the set of rows that fits the token budget verifies cold or
 * cache-warm, in any row order — served count never depends
 * on cache state, timing, or insertion order. Cheapest rows
 * allocate first, so a legit light row is never crowded out
 * by a heavy flood wherever it sits in rank order.
 */
export const dtuAllocationWork = (structural, blobBytes) => {
  const base = Math.min(150000,
    (structural || 0) * 3 + (blobBytes || 0) / 512);
  // Dense structural work in a small blob (many-keys rows)
  // parses far slower per structural token than a sparse
  // oversize legit row; charge the dense excess so the
  // allocated set stays inside the CPU bound.
  if ((structural || 0) > 50000 && blobBytes > 0
      && structural / blobBytes > 0.15) {
    return base + (structural - 50000) * 6;
  }
  return base;
};

/**
 * Fair deterministic allocation order: interleave rank,
 * cheapest, reverse-rank (oldest) and priciest, so a legit
 * oversize row (dense public blob, allocation cap) is
 * served newest, oldest or middle, and a legit light row
 * behind a heavy flood never starves.
 * Entries arrive in rank order; allocOf reads each row's
 * deterministic allocation charge. Identical cold,
 * cache-warm, and under insertion permutation (rank and
 * charge are both corpus-derived, never timing).
 */
export function dtuFairAllocationOrder(entries, allocOf) {
  const indexed = entries.map((entry, rankIdx) => ({ entry, rankIdx }));
  const byAlloc = (dir) => [...indexed]
    .sort((a, b) => dir * ((allocOf(a.entry) || 0) - (allocOf(b.entry) || 0))
      || a.rankIdx - b.rankIdx)
    .map(({ entry }) => entry);
  // Four deterministic lanes interleaved: rank (newest),
  // cheapest, reverse-rank (oldest) and priciest (legit
  // oversize). A legit oversize row is served wherever it
  // sits — newest, oldest or middle — and a legit light row
  // behind a heavy flood still fits.
  const lanes = [entries, byAlloc(1), [...entries].reverse(), byAlloc(-1)];
  const seen = new Set();
  const out = [];
  const pos = [0, 0, 0, 0];
  while (out.length < entries.length) {
    for (let lane = 0; lane < lanes.length; lane++) {
      while (pos[lane] < lanes[lane].length
          && seen.has(lanes[lane][pos[lane]])) pos[lane]++;
      if (pos[lane] < lanes[lane].length) {
        seen.add(lanes[lane][pos[lane]]);
        out.push(lanes[lane][pos[lane]]);
      }
    }
  }
  return out;
}

/** Scan budget shared by anon surfaces: rows, wall-clock, marker bytes. */
export function dtuScanBudget({ anon = true, rows = 10000 } = {}) {
  return {
    rows,
    anon,
    deadlineMs: Date.now() + (anon ? 4000 : 8000),
    maxMarkerBytes: anon ? 8 * 1024 * 1024 : 32 * 1024 * 1024,
  };
}
/**
 * Scan and raw-verify are separate phases with separate deadlines:
 * a scan that legitimately used its budget must not starve the
 * verify phase that decides crowding (legit public past raw-hidden
 * rows), and vice versa. Each phase stays bounded.
 */
export function dtuScanResetDeadline(budget, ms) {
  budget.deadlineMs = Date.now() + (ms ?? (budget.anon ? 4000 : 8000));
  return budget;
}
export function dtuScanExhausted(budget, scanned, markerBytes) {
  if (markerBytes > budget.maxMarkerBytes) return true;
  // Clock check is amortised by callers (every batch of rows).
  return Date.now() > budget.deadlineMs;
}
export function dtuMarkerBytes(row) {
  let n = 0;
  for (const [k, v] of Object.entries(row || {})) {
    if ((k.startsWith("_mk") || k === "_tags_json") && typeof v === "string") n += v.length;
  }
  return n;
}


/**
 * Viewer id for a macro ctx or an Express req.
 * Prefers actor.id (what dtu.list uses). Falls back to a real actor.userId
 * so owner-scoped callers that only stamp userId can still read their own
 * DTUs. The makeCtx anonymous placeholder "anon" is not a viewer.
 */
export function viewerIdFromCtx(ctx) {
  if (!ctx) return null;
  const actor = ctx.actor || null;
  const id = actor?.id || actor?.odId || ctx.user?.id || null;
  if (!isPlaceholderUserId(id)) return String(id).trim();
  const uid = actor?.userId || ctx.user?.userId;
  if (!isPlaceholderUserId(uid)) return String(uid).trim();
  return null;
}

/**
 * FIX-platform-001: every distinct id form the session stamps for the
 * viewer (actor.id / odId / userId and the ctx.user mirrors), in
 * viewerIdFromCtx's preference order. Owner checks in the list paths
 * compare against the whole set: dtu.create stamps ownerId from
 * `actor.userId || actor.id` — the opposite preference — so a viewer
 * whose forms differ would otherwise never match their own rows.
 */
export function viewerIdFormsFromCtx(ctx) {
  if (!ctx) return [];
  const actor = ctx.actor || null;
  const raw = [actor?.id, actor?.odId, ctx.user?.id, actor?.userId, ctx.user?.userId];
  const out = [];
  for (const v of raw) {
    const c = _ownerClaim(v); if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

/**
 * FIX-platform-001-remainder2: complete a ctx form set from a user store
 * (a Map keyed by username whose rows carry id + username — the STATE.users
 * shape). The list surfaces complete the set from the account DB inside
 * server.js; surfaces that only hold STATE (the emergent macros) complete
 * it here, so a viewer whose ctx stamps one form still matches rows
 * stamped under their other form. Returns a new array; the input set is
 * not mutated. A form that resolves to no account row passes through
 * unchanged — completion is best-effort, never inventive.
 */
export function completeViewerFormsFromUsers(forms, users) {
  const out = Array.isArray(forms) ? [...forms] : [];
  if (!out.length || !users) return out;
  let acct = null;
  try {
    if (typeof users.get === "function") acct = users.get(out[0]) || null;
    if (!acct && typeof users.values === "function") {
      for (const u of users.values()) {
        if (u && (u.id === out[0] || u.username === out[0])) { acct = u; break; }
      }
    }
  } catch { /* best-effort */ }
  if (acct) {
    if (acct.id && !out.includes(acct.id)) out.push(acct.id);
    if (acct.username && !out.includes(acct.username)) out.push(acct.username);
  }
  return out;
}

// ── Platform-ACL grant consultation (ACL surfacing build) ─────────────
// The artifact-acl model's grants live behind a database handle this
// module deliberately does not own. The ACL wiring (lib/dtu-acl.js)
// installs a hook — (dtuId, viewerId) -> "view" | "edit" | "owner" |
// null — and a private DTU hidden by the predicate below becomes
// readable by an account holding a live grant on it. No hook
// installed (unit contexts, partial boots) means behaviour is
// byte-identical to before the surfacing existed.
let _grantReadHook = null;
export function setDtuGrantReadHook(fn) {
  _grantReadHook = typeof fn === "function" ? fn : null;
}

function authMode() {
  const raw = String(process.env.AUTH_MODE || "").toLowerCase().trim();
  if (raw === "public" || raw === "apikey" || raw === "jwt" || raw === "hybrid") return raw;
  if (raw) return "hybrid";
  const legacy = String(process.env.AUTH_ENABLED || "true").toLowerCase() === "true";
  return legacy ? "hybrid" : "public";
}

/** True when this caller may receive the DTU's content. */
export function ctxMayReadDtu(ctx, dtu) {
  if (ctx?.internal === true || ctx?.actor?.internal === true) return true;
  // Boot normalization stamps ownerless oracle answers (and other
  // non-public system rows) visibility "internal". Lists already drop
  // those. By-id reads must too, or the id is still a public oracle.
  // A server-internal caller above is exempt; an HTTP request is not.
  // Public system content (news, genesis, summaries) stays visibility
  // "public" and is unaffected.
  let cand = null;
  try {
    cand = dtu && typeof dtu === "object"
      ? (dtu._isCandidate ? dtu : _candidateFromObject(dtu)) : null;
  } catch { cand = null; }
  if (cand && _markers(cand.visibility).includes("internal")) return false;
  // AUTH_MODE=public is the solo notebook. dtu.create stamps those rows
  // ownerId "anon" and visibility private, and viewerIdFromCtx refuses to
  // treat "anon" as a viewer so hybrid anonymous reads stay closed. In
  // public mode that same anon is the owner, and a create that get cannot
  // read back is a phantom success. A row owned by a real user id stays
  // owner-only even in public mode.
  if (authMode() === "public") {
    const owner = dtu?.owner_id || dtu?.owner_user_id || dtu?.author || dtu?.ownerId || dtu?.userId || dtu?.createdBy || null;
    if (isPlaceholderUserId(owner)) return true;
  }
  // All stamped id forms decide ownership (same person, two
  // spellings, resolves); a single preferred form would lock the
  // owner out of rows stamped under their other form.
  const forms = viewerIdFormsFromCtx(ctx);
  if (!privateDtuHiddenFrom(dtu, forms.length ? forms : viewerIdFromCtx(ctx))) return true;
  // Extraction-failure rows are hidden unless owner/admin: an
  // operator may inspect a malformed/poisoned row by id, but this
  // does not open clean private rows to admins.
  if (cand && (cand._invalid || cand._poison)
      && (ctx?.actor?.role === "admin" || ctx?.actor?.role === "operator"
        || ctx?.actor?.isAdmin === true)) return true;
  // The DTU is private and this viewer is not its owner. A live
  // platform-ACL grant (view or edit) is the one other way in; the
  // internal-visibility refusal above is NOT overridden by a grant.
  if (_grantReadHook && dtu?.id) {
    for (const viewerId of forms) {
      try {
        const level = _grantReadHook(String(dtu.id), viewerId);
        if (level === "view" || level === "edit" || level === "owner") return true;
      } catch { /* a failing grant lookup fails closed */ }
    }
  }
  return false;
}

/**
 * Rebuild a DTU-shaped object from a dtu_store row so the private predicate
 * can run on sqlite-backed reads (export, attachments). `scope` is NOT copied
 * from the column: it defaults to 'global' and would disagree with a missing
 * in-memory scope. Visibility / privacy / owner are filled only when the
 * stored object lacks them.
 */
/**
 * Ids that are not a person. Stamping one of these as ownerId makes the
 * chat consent filter treat the DTU as world-readable (`anon` / `system` /
 * `founder`) or leaves it ownerless (`anonymous`).
 */
const NOT_AN_OWNER = new Set(["anon", "anonymous", "system", "founder"]);

/** A real requesting user, or null when the id is missing or a placeholder. */
export function realDtuOwnerId(userId) {
  if (typeof userId !== "string") return null;
  const id = userId.trim();
  if (!id || NOT_AN_OWNER.has(id.toLowerCase())) return null;
  return id;
}

/**
 * Owner + private stamp for a DTU that captures someone's prompt.
 * Null when there is no real user — callers must not persist in that case
 * if the row would otherwise be anonymous-readable.
 */
export function privateOwnerStamp(userId) {
  const owner = realDtuOwnerId(userId);
  if (!owner) return null;
  return {
    ownerId: owner,
    author: owner,
    userId: owner,
    createdBy: owner,
    visibility: "private",
    privacy: "private",
    scope: "user",
  };
}

/**
 * Mark `dtu` private. A real user id also becomes the owner. An existing
 * non-global scope (for example forge `local`) is left alone so list-scope
 * tests keep their contract. Returns false when no real owner was applied.
 */
export function applyPrivateOwner(dtu, userId) {
  if (!dtu || typeof dtu !== "object") return false;
  dtu.visibility = "private";
  dtu.privacy = "private";
  if (!dtu.scope || dtu.scope === "global") dtu.scope = "user";
  const owner = realDtuOwnerId(userId);
  if (!owner) return false;
  dtu.ownerId = owner;
  dtu.author = owner;
  dtu.userId = owner;
  dtu.createdBy = owner;
  return true;
}

export function dtuFromStoreRow(row) {
  if (!row || typeof row !== "object") return null;
  let obj = null;
  if (typeof row.data === "string") {
    try { obj = JSON.parse(row.data); } catch { obj = null; }
  } else if (row.data && typeof row.data === "object") {
    obj = row.data;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) obj = {};
  // Every marker home merges (columns, data/content/body_json/
  // metadata_json blobs, tags_json, source/machine_kind columns); the
  // predicate takes the most restrictive, and an empty column never
  // overrides a restrictive blob.
  const cand = dtuCandidateFromRow(row);
  // Preserve the historical field shape when markers agree: a single
  // non-empty value stays a string, none stays absent, divergent
  // column/blob values become an array the predicate flattens.
  const mergeField = (field, values) => {
    const present = [...new Set([values].flat(Infinity).filter((v) => v != null && v !== ""))];
    if (!present.length) { delete obj[field]; return; }
    obj[field] = present.length === 1 ? present[0] : present;
  };
  mergeField("visibility", cand.visibility);
  mergeField("privacy", cand.privacy);
  const blobScope = obj.scope;
  mergeField("scope", cand.scope);
  // A lone 'global' scope column is the store default, not a marker.
  if (!blobScope && typeof obj.scope === "string" && obj.scope.trim().toLowerCase() === "global"
      && !(obj.meta && typeof obj.meta === "object" && obj.meta.scope)) delete obj.scope;
  mergeField("federation_tier", cand.federation_tier);
  if (cand.source.length) obj.source = cand.source.length === 1 ? cand.source[0] : cand.source;
  const tags = [cand.tags].flat(Infinity).filter((v) => v != null);
  if (tags.length) obj.tags = tags;
  const machineKinds = [cand.machine_kind].flat(Infinity).filter((v) => v != null && v !== "");
  if (machineKinds.length && !obj.machine_kind) obj.machine_kind = machineKinds[0];
  const canonical = _claims(cand.owner_id, cand.owner_user_id);
  if (canonical.length) obj.owner_id = canonical.length === 1 ? canonical[0] : canonical;
  const creators = _claims(cand.creator_id);
  if (creators.length) obj.creator_id = creators.length === 1 ? creators[0] : creators;
  // Provenance + extraction state ride along so the predicate on
  // this rebuilt object agrees with the raw-row candidate exactly
  // (column creator wins over stamped claims; malformed/duplicate
  // homes stay fail-closed). Underscore fields are internal shape,
  // stripped by identity shaping on public surfaces.
  if (cand._invalid) obj._dtuMarkerInvalid = true;
  if (cand._poison) obj._dtuMarkerPoison = true;
  if (!obj.ownerId && !obj.author && !obj.userId && !obj.createdBy && row.owner_user_id) {
    obj.ownerId = row.owner_user_id;
  }
  if (cand._colCreator !== undefined) obj._dtuColCreator = cand._colCreator;
  if (cand._colOwner !== undefined) obj._dtuColOwner = cand._colOwner;
  return obj;
}
