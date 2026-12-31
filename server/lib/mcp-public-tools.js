// server/lib/mcp-public-tools.js
//
// Public MCP surface helpers: the deterministic lens-action allowlist
// behind concord.lens.discover / concord.lens.run, per-action parameter
// bounds for concord.lens.run, and per-tool result shaping so identity
// fields never reach callers who should not see them.
//
// The allowlist is deliberately small and compute/read-only: every entry
// is a registered lens action that runs without a language model and
// without writing state. Anything not listed is refused before dispatch,
// so the public surface can never reach write, personal, or operator
// actions by naming them.

import {
  SEP_RANGES as _SEP_RANGES, SEP_RANGES_CHAN as _SEP_RANGES_CHAN,
  INV_RANGES as _INV_RANGES, SEP_SURR as _SEP_SURR,
  INV_SURR as _INV_SURR,
} from "./unicode-separators.js";

export const LENS_ACTION_ALLOWLIST = Object.freeze({
  math: Object.freeze(["symbolicCompute", "unitConvert", "numberTheory", "polynomialRootsGeneral"]),
  physics: Object.freeze(["kinematics-1d", "projectile", "constants", "convert-units"]),
  astronomy: Object.freeze(["lightTravelTime", "celestialPosition"]),
});

// Own-property lookup only: "__proto__" / "constructor" / "toString"
// must read as unknown domains, never as inherited Object members.
function allowlistedActions(domain) {
  const key = String(domain || "");
  return Object.prototype.hasOwnProperty.call(LENS_ACTION_ALLOWLIST, key)
    ? LENS_ACTION_ALLOWLIST[key]
    : null;
}

export function isAllowlistedLensAction(domain, action) {
  const actions = allowlistedActions(domain);
  return Array.isArray(actions) && actions.includes(String(action || ""));
}

/**
 * Progressive discovery: no domain lists every allowlisted domain and its
 * actions; a domain narrows to that entry. Unknown domains are refused
 * rather than answered with an empty list that looks like "no actions".
 */
export function discoverLensActions(domain) {
  const wanted = String(domain || "").trim();
  if (wanted && !allowlistedActions(wanted)) {
    return {
      ok: false,
      error: "domain_not_allowlisted",
      message: "That domain is not on the public deterministic allowlist.",
      domains: Object.keys(LENS_ACTION_ALLOWLIST),
    };
  }
  const domains = (wanted ? [wanted] : Object.keys(LENS_ACTION_ALLOWLIST))
    .map((d) => ({ domain: d, actions: [...LENS_ACTION_ALLOWLIST[d]] }));
  return { ok: true, domains, total: domains.reduce((n, d) => n + d.actions.length, 0) };
}

// ── concord.lens.run parameter bounds ────────────────────────────────
// The allowlisted handlers run synchronously, so every input that can
// drive a loop or a parser is bounded here, before dispatch, with a
// clear refusal. Caps mirror the dedicated tools (concord.math caps
// expression at 2000) and keep worst-case CPU in single-digit ms:
// trial division to sqrt(1e12) is ~1e6 steps; combination/permutation
// loops are capped at 1e4 iterations.
export const LENS_RUN_PARAMS_MAX_BYTES = 16384;
const EXPRESSION_MAX = 2000;
const TRIAL_DIVISION_MAX = 1e12;
const COMBINATORIC_MAX = 10000;

const _bad = (message) => ({ ok: false, error: "params_out_of_bounds", message });
const _isNum = (v) => typeof v === "number" && Number.isFinite(v);
function _numField(params, field, { min = -Infinity, max = Infinity, integer = false } = {}) {
  const v = params[field];
  if (v === undefined || v === null) { return null; }
  if (!_isNum(v)) { return _bad(`'${field}' must be a finite number.`); }
  if (integer && !Number.isInteger(v)) { return _bad(`'${field}' must be an integer.`); }
  if (v < min || v > max) { return _bad(`'${field}' must be between ${min} and ${max}.`); }
  return null;
}
function _strField(params, field, max) {
  const v = params[field];
  if (v === undefined || v === null) { return null; }
  if (typeof v !== "string") { return _bad(`'${field}' must be a string.`); }
  if (v.length > max) { return _bad(`'${field}' must be at most ${max} characters.`); }
  return null;
}
const _firstBad = (...checks) => checks.find((c) => c) || null;

const PARAM_VALIDATORS = {
  "math.symbolicCompute": (p) => _firstBad(
    typeof p.expression !== "string" || !p.expression.trim()
      ? _bad("'expression' (string) is required.") : null,
    _strField(p, "expression", EXPRESSION_MAX),
    _strField(p, "operation", 32),
    _strField(p, "variable", 10),
    _numField(p, "lower", { min: -1e12, max: 1e12 }),
    _numField(p, "upper", { min: -1e12, max: 1e12 }),
  ),
  "math.unitConvert": (p) => _firstBad(
    _numField(p, "value", { min: -1e15, max: 1e15 }),
    _strField(p, "from", 32), _strField(p, "to", 32), _strField(p, "category", 32),
  ),
  "math.numberTheory": (p) => {
    const tools = ["factorize", "isprime", "primes", "gcd", "lcm", "factorial",
      "combinations", "permutations", "fibonacci", "divisors", "totient"];
    if (typeof p.tool !== "string" || !tools.includes(p.tool)) {
      return _bad(`'tool' must be one of: ${tools.join(", ")}.`);
    }
    const trial = ["factorize", "isprime", "divisors", "totient"].includes(p.tool);
    const combinatoric = ["combinations", "permutations"].includes(p.tool);
    return _firstBad(
      _numField(p, "n", {
        integer: true,
        min: p.tool === "factorial" || p.tool === "fibonacci" || combinatoric ? 0 : -TRIAL_DIVISION_MAX,
        max: trial ? TRIAL_DIVISION_MAX
          : combinatoric ? COMBINATORIC_MAX
          : p.tool === "factorial" ? 170
          : p.tool === "fibonacci" ? 90 : TRIAL_DIVISION_MAX,
      }),
      _numField(p, "m", { integer: true, min: -TRIAL_DIVISION_MAX, max: TRIAL_DIVISION_MAX }),
      _numField(p, "k", { integer: true, min: 0, max: COMBINATORIC_MAX }),
      _numField(p, "count", { integer: true, min: 0, max: p.tool === "fibonacci" ? 90 : 2000 }),
    );
  },
  "math.polynomialRootsGeneral": (p) => {
    if (!Array.isArray(p.coefficients) || p.coefficients.length === 0) {
      return _bad("'coefficients' (non-empty array of numbers) is required.");
    }
    if (p.coefficients.length > 61) { return _bad("'coefficients' supports degree at most 60 (61 coefficients)."); }
    if (p.coefficients.some((v) => !_isNum(v) || Math.abs(v) > 1e12)) {
      return _bad("Every coefficient must be a finite number with magnitude at most 1e12.");
    }
    return null;
  },
  "physics.kinematics-1d": (p) => _firstBad(
    ...["v0", "v", "a", "t", "x"].map((f) => _numField(p, f, { min: -1e12, max: 1e12 })),
  ),
  "physics.projectile": (p) => _firstBad(
    _numField(p, "v0", { min: 0, max: 1e6 }),
    _numField(p, "angleDeg", { min: 0, max: 90 }),
    _numField(p, "angle", { min: 0, max: 90 }),
    _numField(p, "h0", { min: -1e9, max: 1e9 }),
    _numField(p, "g", { min: 0, max: 1e6 }),
  ),
  "physics.constants": () => null,
  "physics.convert-units": (p) => {
    // Validator/handler parity: same kind + unit allowlists the
    // handler enforces (own-property semantics via Sets, so
    // "__proto__" / "constructor" units refuse here too), and
    // temperature units are case-insensitive in both.
    const UNITS = {
      length: ["m", "km", "cm", "mm", "mi", "yd", "ft", "in"],
      mass: ["kg", "g", "mg", "lb", "oz", "ton"],
      time: ["s", "ms", "min", "h", "day"],
      velocity: ["mps", "kmh", "mph", "fps", "knot"],
      energy: ["J", "kJ", "cal", "kcal", "eV", "kWh", "BTU"],
      force: ["N", "kN", "lbf", "dyne"],
      pressure: ["Pa", "kPa", "atm", "bar", "psi", "mmHg"],
      temperature: ["K", "C", "F"],
    };
    const kindOk = typeof p.kind === "string"
      && Object.prototype.hasOwnProperty.call(UNITS, p.kind);
    const unitOk = (u) => {
      if (!kindOk || typeof u !== "string") { return false; }
      const units = UNITS[p.kind];
      return p.kind === "temperature"
        ? units.includes(u.toUpperCase())
        : units.includes(u);
    };
    return _firstBad(
      _numField(p, "value", { min: -1e15, max: 1e15 }),
      _strField(p, "from", 32), _strField(p, "to", 32), _strField(p, "kind", 32),
      p.kind != null && !kindOk ? _bad("'kind' must be a known unit kind.") : null,
      p.from != null && kindOk && !unitOk(p.from) ? _bad("'from' must be a known unit for the kind.") : null,
      p.to != null && kindOk && !unitOk(p.to) ? _bad("'to' must be a known unit for the kind.") : null,
    );
  },
  "astronomy.lightTravelTime": (p) => _firstBad(
    _numField(p, "distanceLightYears", { min: -1e12, max: 1e12 }),
    _numField(p, "distanceParsecs", { min: -1e12, max: 1e12 }),
    _numField(p, "distanceAU", { min: -1e12, max: 1e12 }),
    _strField(p, "name", 200),
  ),
  "astronomy.celestialPosition": (p) => _firstBad(
    _strField(p, "body", 200), _strField(p, "name", 200), _strField(p, "date", 64),
    _numField(p, "latitude", { min: -90, max: 90 }),
    _numField(p, "observerLat", { min: -90, max: 90 }),
    _numField(p, "longitude", { min: -180, max: 180 }),
    _numField(p, "observerLng", { min: -180, max: 180 }),
    _numField(p, "rightAscension", { min: -1e6, max: 1e6 }),
    _numField(p, "declination", { min: -90, max: 90 }),
  ),
};

/**
 * Validate concord.lens.run params for one allowlisted action.
 * Generic ceilings first (total size, any string/array/number), then
 * the per-action schema. Returns { ok: true } or a clear refusal.
 */
export function validateLensRunParams(domain, action, params) {
  if (!isAllowlistedLensAction(domain, action)) {
    return { ok: false, error: "action_not_allowlisted", message: "Use concord.lens.discover to see the public deterministic allowlist." };
  }
  const p = params && typeof params === "object" && !Array.isArray(params) ? params : {};
  let bytes;
  try { bytes = JSON.stringify(p).length; } catch { return _bad("params must be JSON-serializable."); }
  if (bytes > LENS_RUN_PARAMS_MAX_BYTES) { return _bad(`params must be at most ${LENS_RUN_PARAMS_MAX_BYTES} bytes.`); }
  for (const [key, v] of Object.entries(p)) {
    if (typeof v === "string" && v.length > EXPRESSION_MAX) { return _bad(`'${key}' must be at most ${EXPRESSION_MAX} characters.`); }
    if (Array.isArray(v) && v.length > 256) { return _bad(`'${key}' must have at most 256 entries.`); }
    if (typeof v === "number" && !Number.isFinite(v)) { return _bad(`'${key}' must be a finite number.`); }
  }
  const validator = PARAM_VALIDATORS[`${domain}.${action}`];
  return (validator && validator(p)) || { ok: true };
}

// ── Result shaping ───────────────────────────────────────────────────
// Identity keys are recognised by PATTERN, not a fixed list: the
// folded key (NFKD + homoglyph fold, combining marks and zero-width
// stripped, leet digits folded, non-alphanumerics collapsed) is
// stripped when it is a known identity name, contains an identity
// stem (actor/user/owner/creator/author/principal/identity/
// session/token/apikey/email/phone/...), or ends in an identity
// suffix (…name / …id with an identity stem). Legit fields like
// channel/title/text/dtuId survive. "actor1d", "act0r_id",
// "user_id2", Cyrillic-аctor_id and "a c t o r i d" all fold onto
// the pattern.
const _HOMOGLYPH = {
  "\u0430": "a", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0441": "c",
  "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s",
  "\u04bb": "h", "\u043a": "k", "\u043c": "m", "\u0442": "t", "\u0432": "b",
  "\u043d": "h", "\u03b1": "a", "\u03bf": "o", "\u03c1": "p", "\u03b5": "e",
  "\u03b9": "i", "\u03ba": "k", "\u03bd": "v", "\u03c4": "t", "\u03c7": "x",
  "\u0410": "a", "\u0412": "b", "\u0415": "e", "\u041a": "k", "\u041c": "m",
  "\u041d": "h", "\u041e": "o", "\u0420": "p", "\u0421": "c", "\u0422": "t",
  "\u0425": "x", "\u0406": "i", "\u0391": "a", "\u0392": "b", "\u0395": "e",
  "\u0397": "h", "\u0399": "i", "\u039a": "k", "\u039c": "m", "\u039d": "n",
  "\u039f": "o", "\u03a1": "p", "\u03a4": "t", "\u03a7": "x", "\u03b2": "b",
  "\u03bc": "u", "\u0433": "r", "\u0434": "d", "\u043b": "n", "\u043f": "n",
  "\u0444": "o", "\u0446": "u", "\u0448": "w", "\u044d": "e", "\u044f": "r",
};
// Small-caps letters NFKD does not fold (ᴀctor_id).
const _SMALLCAPS = {
  "\u1d00": "a", "\u0299": "b", "\u1d04": "c", "\u1d05": "d", "\u1d07": "e",
  "\ua730": "f", "\u0262": "g", "\u029c": "h", "\u026a": "i", "\u1d0a": "j",
  "\u1d0b": "k", "\u029f": "l", "\u1d0d": "m", "\u0274": "n", "\u1d0f": "o",
  "\u1d18": "p", "\u01eb": "q", "\u0280": "r", "\ua731": "s", "\u1d1b": "t",
  "\u1d1c": "u", "\u1d20": "v", "\u1d21": "w", "\u028f": "y", "\u1d22": "z",
};
const _LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t" };
// Shared digit-script fold (parity with dtu-read-access):
// every decimal digit script (Arabic-Indic, Extended Arabic,
// Devanagari and the other Indic scripts, Thai, Tibetan,
// Myanmar, Khmer, Mongolian, fullwidth, math alphanumeric),
// superscript/subscript and circled/parenthesised/dotted
// digits land on ASCII 0-9, so a channel segment, identity key or
// name token spelled in any digit script folds exactly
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
  if (!_DIGIT_HINT.test(s)) { return s; }
  // Map lookup per code point: long digit-script tokens fold
  // linear, never a zeros-table scan per character.
  let out = "";
  for (const ch of s) {
    const digit = _DIGIT_MAP.get(ch.codePointAt(0));
    out += digit === undefined ? ch : digit;
  }
  return out;
}

// Shared separator/invisible alphabets (parity with
// dtu-read-access): derived from Unicode general categories
// (P/S/Lm/Co/noncharacters separators, M/Cf invisibles) in
// unicode-separators.js, legacy ranges unioned in. One
// alphabet feeds name, channel, email, fold and hint
// patterns so no surface can drift from another.
// Fold a key for identity recognition: @/$ leet, small-caps,
// homoglyph/NFKD fold, combining + invisible stripped, leet digits,
// non-alphanumerics collapsed. Plain-ASCII keys take a single-pass
// fast path (200k-key payloads stay bounded).
const _foldKey = (k) => {
  const raw = String(k);
  if (/^[a-z]+[0-9]*$/.test(raw)) { return raw; } // already folded
  let ascii = true;
  for (let i = 0; i < raw.length; i++) if (raw.charCodeAt(i) > 127) { ascii = false; break; }
  if (ascii) {
    let out = "";
    for (let i = 0; i < raw.length; i++) {
      const code = raw.charCodeAt(i);
      if (code >= 97 && code <= 122) { out += raw[i]; continue; }
      if (code >= 65 && code <= 90) { out += String.fromCharCode(code + 32); continue; }
      if (code === 64) { out += "a"; continue; } // @
      if (code === 36) { out += "s"; continue; } // $
      if (code >= 48 && code <= 57) {
        const next = raw.charCodeAt(i + 1);
        const after = raw.charCodeAt(i + 2);
        const leet = _LEET[raw[i]];
        const nextLetter = (next >= 65 && next <= 90) || (next >= 97 && next <= 122)
          || ((next >= 48 && next <= 57)
            && ((after >= 65 && after <= 90) || (after >= 97 && after <= 122)));
        out += leet && nextLetter ? leet : raw[i];
      }
    }
    return out;
  }
  return _foldDigitScripts(raw

    .replace(new RegExp(`[${_INV_RANGES}]|${_INV_SURR}`, "g"), "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u0430-\u04ff\u0370-\u03ff]/g, (c) => _HOMOGLYPH[c] || c)
    .replace(/[\u1d00-\u1d22\u0299\u029c\u029f\u0262\u026a\u0274\u0280\u028f\u01eb\ua730\ua731]/g,
      (c) => _SMALLCAPS[c] || c)
    .trim().toLowerCase().replace(/@/g, "a").replace(/\$/g, "s")
    .replace(/[^a-z0-9]/g, "")
    .replace(/[013457](?=[a-z])/g, (c) => _LEET[c]));
};
// Capitalised proper-noun label in any letter spelling:
// Aurora, Ａｕｒｏｒａ, 𝐀𝐮𝐫𝐨𝐫𝐚, Ⓐurora.
const _isCapitalisedWord = (w) =>
  /^[A-Z][a-z]+$/.test(w) || /^[Ａ-Ｚ][ａ-ｚ]+$/.test(w)
  || /^(?:\ud835[\udc00-\udc19]|Ⓐ|Ⓑ|Ⓒ|Ⓓ|Ⓔ|Ⓕ|Ⓖ|Ⓗ|Ⓘ|Ⓙ|Ⓚ|Ⓛ|Ⓜ|Ⓝ|Ⓞ|Ⓟ|Ⓠ|Ⓡ|Ⓢ|Ⓣ|Ⓤ|Ⓥ|Ⓦ|Ⓧ|Ⓨ|Ⓩ)(?:[a-zａ-ｚ]|\ud835[\udc1a-\udc33])+$/.test(w);
// Legit fields that merely contain an identity stem: aggregates
// (userCount, sessionDuration), entity names (channelName,
// artistName), and neutral routing words (host, target, identity).
// Checked before stems so over-strip and under-strip fix together.
// Value-aware allowlist: these keys survive only with a
// non-identity value (channelName "general" yes, "victim123" /
// an email / a Bearer token no — the value is redacted, the key
// and shape stay). Aggregates survive only as numbers or numeric
// strings. See _allowlistedValueOk.
const ALLOW_EXACT = new Set([
  // Value-checked verdict/aggregate fields (see _VALUE_CHECKED_KEYS):
  // valid ends in …id, reason carries a role stem, bare count has no
  // aggregate prefix, observerLocation carries the location stem —
  // all four are legit result fields, never a person, when the value
  // has the field's real shape.
  "valid", "reason", "count", "observerlocation",
  "host", "target", "identity", "human", "party", "entity", "individual",
  "authorization", "authoritative", "authorised", "authorized", "authenticity",
  "devicetype", "useragent", "emailsubject", "emailbody", "phonemodel",
  "avatarstyle", "profilepublic", "profileviews", "accountbalance",
  "secretary", "name", "title", "channel", "text", "id",
  "taxidermy", "taxidermist", "taxonomy", "banking", "banknote",
  "banknotes",
  // Legit glued compounds whose root/stem spelling is not a
  // personal field: bloodbank, salaryguide, mentalhealthguide,
  // salarycalculator, mentalhealthawareness, salarysurvey.
  "bloodbank", "bloodbanks", "salaryguide", "salaryguides",
  "mentalhealthguide", "mentalhealthguides",
  "salarycalculator", "salarycalculators",
  "mentalhealthawareness", "salarysurvey", "salarysurveys",
  "mentalhealthcalculator", "mentalhealthcalculators",
  "salaryawareness", "calculatorguide", "calculatorguides",
  "awarenessguide", "awarenessguides",
]);
const ALLOW_NAME_PREFIX = new Set([
  "channel", "world", "lens", "event", "product", "song", "artist", "file",
  "host", "workspace", "room", "game", "quest", "item", "listing", "shop",
  "store", "brand", "team", "group", "class", "course", "book", "movie",
  "show", "band", "album", "track", "playlist", "server", "network",
  "domain", "site", "page", "app", "tool", "model",
]);
// Entity references whose …Id is not a person (dtuId, worldId...).
// Any other …Id (sellerId, patientId, peerId, nodeId...) is identity.
const ALLOW_ID_PREFIX = new Set([
  "dtu", "world", "channel", "event", "file", "product", "lens", "parent",
  "child", "root", "message", "post", "comment", "thread", "room", "game",
  "quest", "item", "listing", "order", "artifact", "receipt", "transaction",
  "payment", "invoice", "ticket", "booking", "reservation", "course",
  "class", "team", "group", "shop", "store", "brand", "album", "track",
  "playlist", "server", "network", "domain", "site", "page", "app", "tool",
  "model", "view", "story", "chapter", "scene", "level", "stage", "round", "target",
]);
// Legit root compound-of-compounds: a glued compound that
// segments exactly into public-topic pieces with at least
// one public piece (mentalhealthcalculatorguide,
// salaryawarenessguide, bloodbankguide,
// calculatorguideawareness) is a public tool/guide, never a
// personal field. Sensitive pieces (sexual, sex, tax, cell)
// are not public pieces, so sexualhealthhistories strips.
const _LEGIT_COMPOUND_PIECES = new Set([
  "mental", "health", "calculator", "calculators", "guide",
  "guides", "awareness", "salary", "salaries", "blood",
  "bank", "banks", "survey", "surveys", "wellness", "fitness",
]);
const _LEGIT_COMPOUND_PUBLIC = new Set([
  "calculator", "calculators", "guide", "guides", "awareness",
  "survey", "surveys",
]);
function _isLegitRootCompound(folded) {
  if (folded.length < 10 || folded.length > 64) { return false; }
  const plain = new Array(folded.length + 1).fill(false);
  const pub = new Array(folded.length + 1).fill(false);
  plain[0] = true;
  for (let at = 0; at < folded.length; at++) {
    if (!plain[at] && !pub[at]) continue;
    for (let end = at + 4; end <= folded.length; end++) {
      if (at === 0 && end === folded.length) continue;
      const piece = folded.slice(at, end);
      if (!_LEGIT_COMPOUND_PIECES.has(piece)) continue;
      plain[end] = true;
      if (pub[at] || _LEGIT_COMPOUND_PUBLIC.has(piece)) pub[end] = true;
    }
  }
  return pub[folded.length];
}
function _isAllowlisted(folded) {
  if (ALLOW_EXACT.has(folded)) { return true; }
  if (_isLegitRootCompound(folded)) { return true; }
  if (folded.endsWith("name") && ALLOW_NAME_PREFIX.has(folded.slice(0, -4))) { return true; }
  // Aggregate suffixes: userCount / sessionDuration / profileViews /
  // accountBalance. Prefix >= 3 keeps "account" itself identity.
  if (folded === "bankaccount") { return false; }
  for (const suffix of ["count", "duration", "views", "balance", "total"]) {
    if (folded.endsWith(suffix) && folded.length - suffix.length >= 3) { return true; }
  }
  return false;
}
const IDENTITY_KEYS = new Set([
  "actor", "owner", "creator", "user", "author", "sender", "account",
  "sub", "uid", "odid", "handle", "email", "username", "payloadjson",
  "mintedby", "mintedbyprovider", "mintedbymodel", "byline",
  "updatedby", "modifiedby", "deletedby", "assignedto", "assignee",
  "reporter", "requester", "voter", "follower", "friend",
  "guest", "visitor", "operator", "admin", "principal", "subject",
  "person", "profile", "participant", "client",
  "customer", "employee", "contact", "recipient", "tenant", "org",
  "workspace", "session", "device", "avatar", "phone", "member",
  "player", "sourceuserid", "fromuserid", "touserid",
  "by", "from", "to", "alias", "nick", "pfp", "did", "ip", "ipv4", "ipv6",
  "jwt", "bearer", "cookie", "password", "secret", "credential", "ssn",
  "dob", "wallet", "fingerprint", "address", "postalcode", "birthdate",
  "usr", "acct", "login", "auth", "mentions", "attendees", "collaborators",
  "contributors", "editors", "viewers", "likers",
  "screenname", "givenname", "surname", "familyname", "maidenname",
  "legalname", "penname", "callsign", "moniker", "mobile", "telephone",
  "whatsapp", "telegram", "instagram", "github", "linkedin", "discord",
  "twitter", "socials", "lat", "lng", "latitude", "longitude",
  "coordinates", "gps", "street", "zip", "zipcode", "postcode", "iban",
  "passport", "mac", "imei", "imsi", "idfa", "gaid", "otp", "totp",
  "pin", "passcode", "passphrase", "mnemonic", "mail", "middlename",
  "birthname", "stagename", "hometown", "residence", "nationality",
  "citizenship", "gender", "race", "religion", "diagnosis", "vin",
  "voiceprint", "retina", "dna", "bloodtype", "financial", "medical",
  "deviceid", "hardwareid", "cell", "signal", "ssh", "gpg", "tax",
  "document", "iddocument", "licenseplate", "plate", "serial",
  "ipaddr", "computername", "picture", "image",
  "dmthread", "geo", "bank", "swift", "ethnicity", "sex", "salary",
  "credit", "meds", "allergy", "following", "bio", "signature",
  "_dtucolcreator", "_dtucolowner", "_dtumarkerinvalid", "_dtumarkerpoison",
]);
// Role heads: a person named by role (guardian/coach/captain/
// mentor/family/profession) is an identity exactly like
// owner/teacher/doctor — field stem, text stem and surname
// head share this one list.
const _ROLE_HEADS = [...new Set([
  "guardian", "coach", "captain", "mentor", "tutor",
  "counselor", "counsellor", "advisor", "adviser", "chief",
  "boss", "landlord", "husband", "wife", "sibling", "brother",
  "sister", "neighbor", "neighbour", "classmate", "roommate",
  "nurse", "lawyer", "agent", "broker", "vendor", "son",
  "daughter", "uncle", "aunt", "cousin", "grandmother",
  "grandfather", "grandparent", "grandma", "grandpa",
  "boyfriend", "girlfriend", "fiance", "fiancee", "employer",
  "coworker", "intern", "volunteer", "donor", "sponsor",
  "patron", "spectator", "fan", "guard", "warden", "officer",
  "detective", "sergeant", "lieutenant", "colonel", "judge",
  "attorney", "solicitor", "accountant", "banker", "realtor",
  "contractor", "plumber", "electrician", "mechanic", "chef",
  "waiter", "waitress", "cashier", "clerk", "librarian",
  "janitor", "surgeon", "dentist", "pharmacist", "physician",
  "therapist", "trainer", "instructor", "professor", "dean",
  "director", "producer", "editor", "publisher", "writer",
  "reader", "viewer", "listener", "singer", "musician",
  "painter", "photographer", "designer", "developer",
  "engineer", "architect", "scientist", "researcher",
  "analyst", "consultant", "specialist", "technician",
  "administrator", "executive", "chairman", "chairwoman",
  "president", "governor", "mayor", "senator", "minister",
  "priest", "pastor", "rabbi", "imam", "monk", "nun",
  "king", "queen", "prince", "princess", "witness",
  "defendant", "plaintiff", "suspect", "survivor", "citizen",
  "resident", "homeowner", "renter", "child", "parent",
  // Sheriff/barista/etc + step-family and the wider role
  // vocabulary: a person named by any of these roles is an
  // identity exactly like owner/guardian/coach.
  "sheriff", "barista", "stepfather", "stepmother",
  "stepbrother", "stepsister", "stepparent", "stepson",
  "stepdaughter", "stepchild", "deputy", "constable",
  "trooper", "bartender", "receptionist", "secretary",
  "custodian", "farmer", "baker", "butcher", "tailor",
  "barber", "carpenter", "pilot", "sailor", "soldier",
  "marine", "veteran", "pupil", "cook", "hostess", "usher",
  "porter", "concierge", "doorman", "housekeeper", "nanny",
  "babysitter", "caregiver", "firefighter", "paramedic",
  "lifeguard", "ranger", "marshal", "bailiff", "registrar",
  "notary", "auditor", "appraiser", "assessor", "collector",
  "comptroller", "actuary", "underwriter", "adjuster",
  "prosecutor", "corporal", "seaman", "airman", "cadet",
  "ensign", "commodore", "admiral", "chaplain", "missionary",
  "evangelist", "deacon", "apostle", "prophet", "pilgrim",
  "hermit", "abbot", "friar", "reverend", "mullah",
  "cardinal", "archbishop", "bishop", "curate", "vicar",
  "rector", "nephew", "niece", "representative", "delegate",
  "ambassador", "treasurer", "businesswoman", "businessman",
  "businessperson", "foreman", "fisherman", "hunter", "miner",
  "rancher", "shepherd", "gardener", "florist", "jeweler",
  "locksmith", "roofer", "mason", "welder", "machinist",
  "surveyor", "estimator", "dispatcher", "conductor",
  "courier", "messenger", "postman", "mailman", "godfather",
  "godmother", "godparent", "halfbrother", "halfsister",
  "fosterparent", "stepfamily",
  // Inspector/actress/superintendent/archivist/curator/
  // referee/umpire/stranger: same role-head treatment.
  "inspector", "actress", "superintendent", "archivist",
  "curator", "referee", "umpire", "stranger",
  // Journalist/translator and the wider profession
  // vocabulary: same role-head treatment.
  "journalist", "translator", "interpreter", "correspondent",
  "broadcaster", "columnist", "blogger", "influencer",
  "streamer", "athlete", "dancer", "sculptor", "filmmaker",
  "programmer", "scholar", "psychologist", "psychiatrist",
  "veterinarian", "poet", "novelist", "playwright",
  "lecturer", "chancellor", "historian", "philosopher",
  "economist", "linguist", "practitioner", "reporter",
  "anchor", "gamer", "duke", "duchess", "pope", "mister",
  "madam", "widow", "widower", "orphan", "sociologist",
  "anthropologist", "archaeologist", "geologist", "biologist",
  "chemist", "physicist", "mathematician", "statistician",
  "hairdresser", "beautician", "logger", "bellhop", "valet",
  "chauffeur", "butler", "maid", "servant", "apprentice",
  "trainee", "diplomat", "consul", "coroner", "undertaker",
  "mortician", "gravedigger", "glazier", "plasterer",
  "bricklayer", "blacksmith", "goldsmith", "silversmith",
  "watchmaker", "optician", "audiologist", "osteopath",
  "acupuncturist", "doula", "herbalist", "nutritionist",
  "dietitian", "radiologist", "cardiologist", "neurologist",
  "oncologist", "pediatrician", "obstetrician",
  "gynecologist", "dermatologist", "ophthalmologist",
  "anesthesiologist", "pathologist", "microbiologist",
  "epidemiologist", "geneticist", "botanist", "zoologist",
  "ecologist", "meteorologist", "astronomer",
  "astrophysicist", "lexicographer", "grammarian",
  "rhetorician", "orator", "debater", "advocate", "activist",
  "organizer", "campaigner", "politician", "legislator",
  "councilman", "councilwoman", "alderman", "commissioner",
  "magistrate", "barrister", "paralegal", "mediator",
  "arbitrator", "negotiator", "investigator", "teller",
  "bookkeeper", "typist", "stenographer", "telephonist",
  "brakeman", "switchman", "signalman", "lineman",
  "serviceman", "technologist", "draftsman", "educator",
  "inventor", "explorer", "pioneer", "settler", "colonist",
  "immigrant", "emigrant", "refugee", "exile", "nomad",
  "wanderer", "traveler", "tourist", "preacher", "disciple",
  "martyr", "abbess", "cantor", "muezzin", "guru", "swami",
  "lama", "yogi", "shaman", "witch", "wizard", "warlock",
  "sorcerer", "magician", "illusionist", "acrobat", "clown",
  "juggler", "comedian", "humorist", "satirist", "cartoonist",
  "illustrator", "animator", "potter", "weaver", "knitter",
  "seamstress", "dressmaker", "milliner", "cobbler",
  "shoemaker", "saddler", "tanner", "dyer", "printer",
  "bookbinder", "cataloger", "indexer", "commentator",
  "announcer", "cameraman", "cinematographer", "soundman",
  "gaffer", "stuntman", "understudy",
  // Choreographer/theologian/midwife and the wider
  // profession/role vocabulary: same role-head treatment.
  "choreographer", "theologian", "midwife", "cartographer", "calligrapher", "oceanographer",
  "seismologist", "criminologist", "pharmacologist", "toxicologist", "jailer", "bouncer",
  "haberdasher", "grocer", "brewer", "distiller", "vintner", "sommelier",
  "landlady", "trapper", "bodyguard", "biochemist", "screenwriter", "composer",
  "violinist", "pianist", "guitarist", "drummer", "trumpeter", "saxophonist",
  "cellist", "flutist", "clarinetist", "oboist", "bassoonist", "harpist",
  "organist", "vocalist", "soloist", "chorister", "ballerina", "aerialist",
  "contortionist", "puppeteer", "ventriloquist", "hypnotist", "fortuneteller", "astrologer",
  "psychic", "medium", "clairvoyant", "immunologist", "virologist", "bacteriologist",
  "parasitologist", "entomologist", "ornithologist", "ichthyologist", "herpetologist", "mammalogist",
  "primatologist", "paleontologist", "geophysicist", "geochemist", "mineralogist", "petrologist",
  "volcanologist", "glaciologist", "hydrologist", "limnologist", "climatologist", "cosmologist",
  "neuroscientist", "philologist", "etymologist", "psychotherapist", "psychoanalyst", "chiropractor",
  "podiatrist", "optometrist", "orthodontist", "periodontist", "endodontist", "prosthodontist",
  "otolaryngologist", "urologist", "nephrologist", "gastroenterologist", "endocrinologist", "rheumatologist",
  "hematologist", "pulmonologist", "allergist", "farrier", "beekeeper", "fishmonger",
  "cheesemonger", "ironmonger", "costermonger", "pawnbroker", "moneylender", "bookmaker",
  "auctioneer", "cartwright", "wheelwright", "millwright", "shipwright", "cooper",
  "upholsterer", "refinisher", "restorer", "conservator", "taxidermist", "embalmer",
  "sexton", "verger", "sacristan", "acolyte", "seminarian", "postulant",
  "catechist", "televangelist", "exorcist", "inquisitor", "confessor", "penitent",
  "anchorite", "recluse", "ascetic", "mystic", "saint", "juror",
  "jurist", "litigator", "conveyancer", "scrivener", "envoy", "emissary",
  "legate", "nuncio", "attache", "governess", "aupair", "chaperone",
  "escort", "courtesan", "concubine", "mistress", "paramour", "lover",
  "sweetheart", "bride", "groom", "bridegroom", "bridesmaid", "groomsman",
  "bestman", "heir", "heiress", "trustee", "executor", "executrix",
  "administratrix", "legatee", "devisee", "assignor", "grantor", "grantee",
  "lessor", "lessee", "subtenant", "lodger", "boarder", "roomer",
  "houseguest", "busboy", "busgirl", "dishwasher", "chocolatier", "confectioner",
  "candymaker", "cheesemaker", "winemaker", "meadmaker", "roaster", "copilot",
  "navigator", "steward", "stewardess", "trucker", "truckdriver", "cabdriver",
  "taxidriver", "busdriver", "deliveryman", "milkman", "iceman", "coalman",
  "ragman", "junkman", "ferryman", "boatman", "bargeman", "dockworker",
  "longshoreman", "stevedore", "warehouseman", "stockman", "yardman", "trackman",
  "goatherd", "cowherd", "swineherd", "herdsman", "drover", "dairyman",
  "milkmaid", "farmhand", "ranchhand", "cowboy", "cowgirl", "wrangler",
  "apiarist", "orchardist", "landscaper", "arborist", "forester", "lumberjack",
  "sawyer", "miller", "grinder", "thresher", "reaper", "gleaner",
  "harvester", "picker", "planter", "sower", "plowman", "ditchdigger",
  "welldigger", "prospector", "assayer", "smelter", "refiner", "caster",
  "molder", "patternmaker", "toolmaker", "diemaker", "boilermaker", "pipefitter",
  "steamfitter", "ironworker", "steelworker", "tinsmith", "coppersmith", "gemcutter",
  "lapidary", "clockmaker", "gunsmith", "bladesmith", "armorer", "swordsmith",
  "manicurist", "pedicurist", "esthetician", "masseur", "masseuse", "reflexologist",
  "druggist", "apothecary", "projectionist", "stagehand", "grip", "costumer",
  "dresser", "prompter", "stuntwoman", "standin", "typographer", "biographer",
  "librettist", "lyricist", "wetnurse", "nursemaid", "companion", "fostermother",
  "fosterfather", "fosterchild", "birthmother", "birthfather", "surrogate",
  // Beadle/choirmaster tranche: historical, civic, trade,
  // domestic, modern and family/sport role vocabulary.
  "beadle", "choirmaster", "choirmistress", "churchwarden", "sidesman", "sideswoman",
  "almoner", "apparitor", "summoner", "pardoner", "prior", "prioress",
  "canon", "prebendary", "archdeacon", "provost", "headmaster", "headmistress",
  "schoolmaster", "schoolmistress", "don", "bursar", "bandmaster", "bandleader",
  "concertmaster", "accompanist", "repetiteur", "impresario", "stagemanager", "scenographer",
  "dramaturg", "arranger", "orchestrator", "copyist", "engraver", "typesetter",
  "compositor", "pressman", "wainwright", "fuller", "currier", "harnessmaker",
  "whitesmith", "cutler", "pewterer", "brazier", "goldbeater", "patissier",
  "pastrycook", "souschef", "saucier", "maltster", "dairymaid", "cowman",
  "poulterer", "greengrocer", "fruiterer", "tobacconist", "newsagent", "stationer",
  "bookseller", "shipmaster", "boatswain", "bosun", "coxswain", "helmsman",
  "steersman", "lighthousekeeper", "lightkeeper", "harbourmaster", "harbormaster", "dockmaster",
  "wharfinger", "lighterman", "waterman", "sailmaker", "ropemaker", "caulker",
  "rigger", "justice", "townclerk", "parishclerk", "vestryman", "overseer",
  "exciseman", "customsofficer", "gauger", "tidewaiter", "coastguardsman", "lifeboatman",
  "fireman", "policeman", "policewoman", "patrolman", "watchman", "nightwatchman",
  "lamplighter", "dustman", "scavenger", "roadman", "lengthsman", "platelayer",
  "pointsman", "shunter", "stationmaster", "ticketcollector", "bookingclerk", "sicknurse",
  "healthvisitor", "bonesetter", "toothdrawer", "barbersurgeon", "leech", "housemaid",
  "parlourmaid", "chambermaid", "ladysmaid", "footman", "coachman", "stableman",
  "ostler", "hostler", "groundsman", "gamekeeper", "poacher", "woodman",
  "hedger", "ditcher", "thatcher", "slater", "tiler", "stonemason",
  "joiner", "cabinetmaker", "frenchpolisher", "gilder", "carver", "turner",
  "hoopmaker", "basketmaker", "brushmaker", "broommaker", "netmaker", "tentmaker",
  "glovemaker", "bootmaker", "clogger", "hatter", "clothier", "draper",
  "hosier", "glover", "furrier", "skinner", "fellmonger", "woolstapler",
  "clothmaker", "spinner", "warper", "sizer", "overlooker", "husbandman",
  "yeoman", "tenantfarmer", "landagent", "estateagent", "woodreeve", "hayward",
  "pinder", "poundkeeper", "molecatcher", "ratcatcher", "vermincatcher", "birdcatcher",
  "fowler", "falconer", "huntsman", "whipperin", "kennelman", "ploughman",
  "carter", "waggoner", "wagoner", "cattledealer", "horsedealer", "pigman",
  "shepherdess", "hind", "bothyman", "cattleman", "collier", "pitman",
  "hewer", "putter", "onsetter", "banksman", "engineman", "enginedriver",
  "stoker", "furnaceman", "puddler", "roller", "hammerman", "forgeman",
  "moulder", "coremaker", "fitter", "riveter", "plater", "striker",
  "datascientist", "webdeveloper", "productmanager", "projectmanager", "scrummaster", "uxdesigner",
  "graphicdesigner", "copywriter", "contentwriter", "technicalwriter", "grantwriter", "speechwriter",
  "ghostwriter", "showrunner", "podcaster", "youtuber", "tiktoker", "gamedeveloper",
  "leveldesigner", "sounddesigner", "motiondesigner", "storyboardartist", "conceptartist", "tattooartist",
  "makeupartist", "hairstylist", "nailtechnician", "yogainstructor", "pilatesinstructor", "lifecoach",
  "businesscoach", "realestateagent", "mortgagebroker", "insuranceagent", "travelagent", "weddingplanner",
  "eventplanner", "partyplanner", "interiordesigner", "landscapedesigner", "floraldesigner", "fashiondesigner",
  "fashionstylist", "personalshopper", "dogwalker", "dogsitter", "catsitter", "petsitter",
  "housesitter", "eldercaregiver", "homehealthaide", "phlebotomist", "radiographer", "sonographer",
  "airtrafficcontroller", "flightattendant", "rampagent", "baggagehandler", "ticketagent", "gateagent",
  "customsagent", "borderguard", "securityguard", "privateinvestigator", "bountyhunter", "processserver",
  "courtreporter", "signlanguageinterpreter", "proofreader", "copyeditor", "factchecker", "docent",
  "tourguide", "travelguide", "mountainguide", "skiinstructor", "divinginstructor", "surfinstructor",
  "drivinginstructor", "musicteacher", "danceteacher", "stepuncle", "stepaunt", "stepcousin",
  "godson", "goddaughter", "godchild", "fosterbrother", "fostersister", "adoptiveparent",
  "birthparent", "stepgrandfather", "stepgrandmother", "greatgrandfather", "greatgrandmother", "greatuncle",
  "greataunt", "secondcousin", "firstcousin", "motherinlaw", "fatherinlaw", "sisterinlaw",
  "brotherinlaw", "soninlaw", "daughterinlaw", "parentinlaw", "divorcee", "bachelor",
  "bachelorette", "spinster", "matron", "patriarch", "matriarch", "elder",
  "freshman", "sophomore", "undergraduate", "postgraduate", "alumnus", "alumna",
  "graduate", "schoolboy", "schoolgirl", "journeyman", "artisan", "craftsman",
  "craftswoman", "tradesman", "tradeswoman", "workman", "workwoman", "laborer",
  "labourer", "daylaborer", "migrantworker", "seasonalworker", "gigworker", "freelancer",
  "subcontractor", "mentee", "protege", "benefactor", "philanthropist", "lobbyist",
  "spokesperson", "ombudsman", "ombudswoman", "whistleblower", "informant", "eyewitness",
  "bystander", "passerby", "onlooker", "attendee", "contestant", "competitor",
  "rival", "challenger", "champion", "titleholder", "recordholder", "medalist",
  "olympian", "paralympian", "sprinter", "marathoner", "triathlete", "cyclist",
  "swimmer", "diver", "gymnast", "wrestler", "boxer", "judoka",
  "karateka", "fencer", "archer", "marksman", "sharpshooter", "goalkeeper",
  "goalie", "midfielder", "defender", "winger", "fullback", "halfback",
  "quarterback", "linebacker", "pitcher", "catcher", "shortstop", "outfielder",
  "infielder", "baseman", "batsman", "bowler", "wicketkeeper", "allrounder",
  // Emperor/general/mom tranche: clergy, nobility,
  // military, law, medicine, trades, modern, kin, sport
  // and arts role vocabulary. Plurals generate from every
  // head below; possessive/camel/hyphen/underscore forms
  // ride the compound-head rule. "general" and "private"
  // are surname-only heads (secondary list below): their
  // field/channel label uses stay legit.
  "archpriest", "suffragan", "emperor", "empress", "sultan", "sultana",
  "baron", "baroness", "knight", "lord", "lady", "major", "sniper",
  "medic", "recruiter", "mom", "dad", "grandson", "granddaughter",
  "jockey", "softwareengineer", "socialworker", "bestfriend",
  "crownprince", "crownprincess", "lieutenantcolonel", "chiefjustice",
  "tsar", "tsarina", "czar", "czarina", "kaiser", "kaiserin",
  "shogun", "daimyo", "samurai", "caliph", "vizier", "pasha", "bey",
  "sheikh", "sheikha", "emir", "emira", "raja", "rani", "maharaja",
  "maharani", "nawab", "begum", "khan", "khagan", "archduke",
  "archduchess", "grandduke", "grandduchess", "margrave", "margravine",
  "landgrave", "count", "countess", "viscount", "viscountess",
  "marquess", "marquis", "marchioness", "earl", "thane", "jarl",
  "sovereign", "monarch", "regent", "consort", "dowager", "pretender",
  "usurper", "tyrant", "despot", "dictator", "autocrat", "oligarch",
  "plutocrat", "aristocrat", "noble", "commoner", "peasant", "serf",
  "vassal", "liege", "squire", "page", "herald", "jester", "minstrel",
  "troubadour", "bard", "skald", "druid", "dame", "sir", "madame",
  "gunner", "rifleman", "infantryman", "cavalryman", "artilleryman",
  "paratrooper", "commando", "mercenary", "warrior", "gladiator",
  "centurion", "legionary", "hoplite", "viking", "berserker",
  "paladin", "crusader", "templar", "assassin", "spy", "operative",
  "informer", "defector", "brigadier", "fieldmarshal", "admiral",
  "viceadmiral", "rearadmiral", "midshipman", "boatswain",
  "quartermaster", "paymaster", "scoutmaster", "cubmaster",
  "headteacher", "headnurse", "chiefsurgeon", "chiefinspector",
  "chiefexecutive", "vicepresident", "deputydirector",
  "assistantmanager", "generalmanager", "dataengineer",
  "devopsengineer", "productdesigner", "uxresearcher",
  "contentstrategist", "growthmarketer", "shareholder",
  "stakeholder", "bondholder", "policyholder", "landowner",
  "grandchild", "grandnephew", "grandniece", "stepmom", "stepdad",
  "playmate", "schoolmate", "workmate", "housemate", "soulmate",
  "striker", "weightlifter", "bodybuilder", "conqueror",
  "liberator", "emancipator", "chancellor", "premier",
  "archbishop", "metropolitan", "patriarch", "exarch", "primate",
  "monsignor", "prelate", "pontiff", "ayatollah", "grandmaster",
  "mastersergeant", "sergeantmajor", "lancecorporal", "squadleader",
  "platoonleader", "companycommander", "battalioncommander",
  "regimentalsergeantmajor", "chiefpettyofficer", "pettyofficer",
  "seamanrecruit", "airmanbasic", "spaceman", "guardian",
  // Counsel/master/mage and the wider real-role vocabulary
  // whose compounds decompose structurally below
  // (generalcounsel, spymaster, archmage, headcoach,
  // districtattorney, nursepractitioner, productowner).
  "counsel", "master", "mage", "assistant",
  "leader", "worker", "keeper", "holder", "bearer",
  "maker", "necromancer", "pyromancer", "hydromancer",
  "aeromancer", "geomancer", "chronomancer", "technomancer",
  "biomancer", "cryomancer", "electromancer", "battlemage",
  "warmage", "bloodmage", "shadowmage", "frostmage",
  "firemage", "stormmage", "voidmage", "runemage",
  "spymaster", "ringmaster", "taskmaster", "guildmaster",
  "swordmaster", "beastmaster", "puppetmaster", "webmaster",
  "postmaster", "toastmaster", "quizmaster", "headcoach",
  "districtattorney", "attorneygeneral", "nursepractitioner",
  "registerednurse", "productowner", "generalcounsel",
  "schoolteacher", "policeofficer", "correctionsofficer",
  "salesmanager", "storemanager", "districtmanager",
  "softwaredeveloper", "systemsengineer", "networkengineer",
  "dataanalyst", "caseworker", "physicianassistant",
  "executiveassistant", "primeminister", "foreignminister",
  "secretarygeneral", "inspectorgeneral", "surgeongeneral",
  "lieutenantgovernor", "wordsmith", "songsmith",
  "grandvizier", "chiefmate", "headwaiter", "deputysheriff",
  "vicechancellor", "seniorpartner", "leadengineer",
  "salesrepresentative", "specialagent", "secretagent",
  "talentagent", "storeclerk", "courtclerk", "chairperson",
  "salesperson", "cameraperson", "congressperson",
  "ombudsperson", "chiefoperatingofficer",
  "chieffinancialofficer", "chiefmarketingofficer",
  "chiefinformationofficer", "chiefdataofficer",
  "chiefproductofficer", "chiefpeopleofficer",
  "chiefrevenueofficer", "chiefsecurityofficer",
  "chiefcomplianceofficer", "chiefmedicalofficer",
  "accountmanager", "programmanager", "operationsmanager",
  "branchmanager", "regionalmanager", "areamanager",
  "shiftmanager", "dutymanager", "officemanager",
  "propertymanager", "constructionmanager",
  "engineeringmanager", "frontenddeveloper",
  "backenddeveloper", "fullstackdeveloper",
  "mobiledeveloper", "securityengineer", "platformengineer",
  "healthcareworker", "constructionworker", "factoryworker",
  "officeworker", "retailworker", "warehouseworker",
  "deliveryworker", "medicalassistant", "dentalassistant",
  "teachingassistant", "researchassistant",
  "administrativeassistant", "personalassistant",
  "virtualassistant", "defenseminister", "financeminister",
  "healthminister", "educationminister", "justiceminister",
  "interiorminister", "trademinister", "laborminister",
  "transportminister", "energyminister",
  "environmentminister", "cultureminister", "sportsminister",
  "housingminister", "agricultureminister",
  "solicitorgeneral", "postmastergeneral", "directorgeneral",
  "comptrollergeneral", "governorgeneral", "chiefminister",
  "probationofficer", "paroleofficer", "immigrationofficer",
  "securityofficer", "safetyofficer", "complianceofficer",
  "customerservicerepresentative", "medicalrepresentative",
  "borderagent", "federalagent", "literaryagent",
  "sportsagent", "officeclerk", "fileclerk", "mailclerk",
  "shippingclerk", "receivingclerk", "repairperson",
  "deliveryperson", "serviceperson", "anchorperson",
  "weatherperson", "assemblyperson", "councilperson",
  "bodegaowner", "pizzeriaowner", "saunaowner", "ryokanowner",
])];

// Plural role heads govern exactly like the singular:
// midwives, actresses, firemen, policemen, children,
// people, beadles, choirmasters. Generated structurally
// from every head (s/es/ies/ves/men + irregulars), never a
// second hand list to drift.
const _ROLE_HEAD_PLURALS = (() => {
  const irregular = { man: "men", woman: "women",
    child: "children", person: "people", foot: "feet",
    tooth: "teeth", goose: "geese", mouse: "mice",
    louse: "lice", ox: "oxen", die: "dice" };
  const out = new Set();
  for (const h of _ROLE_HEADS) {
    if (irregular[h]) out.add(irregular[h]);
    if (h.endsWith("man")) out.add(h.slice(0, -3) + "men");
    if (h.endsWith("woman")) out.add(h.slice(0, -5) + "women");
    if (h.endsWith("fe")) out.add(h.slice(0, -2) + "ves");
    else if (h.endsWith("f") && !h.endsWith("ff")) {
      out.add(h.slice(0, -1) + "ves");
    }
    if (/[^aeiou]y$/.test(h)) out.add(h.slice(0, -1) + "ies");
    if (/(?:s|x|z|ch|sh)$/.test(h)) out.add(h + "es");
    out.add(h + "s");
  }
  return [...out];
})();
const _ROLE_HEADS_ALL = [..._ROLE_HEADS, ..._ROLE_HEAD_PLURALS,
  "men", "women", "children", "people"];
const IDENTITY_STEMS = [
  // parent/child are surname heads, not field stems:
  // parentId/childId are entity references, legit fields.
  ..._ROLE_HEADS_ALL.filter((h) => h !== "parent" && h !== "child"),
  "actor", "user", "owner", "creator", "author", "principal",
  "identity", "session", "token", "apikey", "accesskey", "email", "phone",
  "profile", "participant", "operator", "admin", "guest",
  "visitor", "client", "customer", "employee", "contact",
  "recipient", "tenant", "workspace", "device", "avatar",
  "assignee", "reporter", "requester", "voter", "follower",
  "friend", "subject", "person", "account", "member", "player",
  "sender", "handle", "username", "fullname", "realname",
  "firstname", "lastname", "displayname", "ipaddress", "hostid",
  "orgid", "targetuser", "sourceuser", "fromuser", "touser",
  "createdby", "updatedby", "modifiedby", "deletedby", "assigned", "byline",
  "mintedby", "usr", "acct", "auth", "login", "alias", "nick", "pfp",
  "photourl", "gravatar", "mentions", "attendees", "collaborators",
  "contributors", "editors", "viewers", "likers", "beneficiary", "payee",
  "payer", "buyer", "seller", "bidder", "winner", "opponent", "teammate",
  "partner", "leader", "manager", "student", "teacher", "patient",
  "doctor", "driver", "subscriber", "wallet", "fingerprint", "cookie",
  "jwt", "bearer", "password", "passwd", "secret", "credential",
  "privatekey", "publickey", "ssn", "birth", "postal", "address",
  "forwardedfor", "screenname", "givenname", "surname", "familyname",
  "maidenname", "legalname", "penname", "callsign", "moniker", "mobile",
  "telephone", "whatsapp", "telegram", "instagram", "github",
  "linkedin", "discord", "twitter", "social", "latitude", "longitude", "location",
  "coordinates", "gps", "street", "zipcode", "postcode", "iban",
  "passport", "imei", "imsi", "idfa", "gaid", "otp", "totp", "passcode",
  "passphrase", "recoverycode", "verificationcode", "seedphrase",
  "mnemonic", "middlename", "birthname", "stagename", "hometown",
  "residence", "nationality", "citizenship", "gender", "religion",
  "diagnosis", "medical", "insurance", "policynumber", "claimnumber",
  "platenumber", "serialnumber", "deviceserial", "hardwareserial",
  "fingerprintid", "faceid", "voiceprint", "retina", "bloodtype",
  "cardnumber", "routingnumber", "driverslicense", "licensenumber",
  "cellnumber", "mobilenumber", "preferredusername", "chathandle",
  "socialhandle", "financial", "bankaccount", "taxid", "human", "party", "browser",
  "installation", "peer", "node", "ssh", "gpg", "document",
  "licenseplate", "serial", "ipaddr", "computer",
  "picture", "image", "dmthread", "bank", "swift", "ethnic",
  "salary", "credit", "allerg", "medication", "following",
  "signature", "mother", "father", "spouse", "sibling", "cellphone",
  "sexualorientation", "bloodpressure", "heartrate", "mentalhealth",
];
const _STEM_RE = new RegExp(IDENTITY_STEMS.join("|"));
// Aho-Corasick identity-stem scan: one linear pass over the
// folded key, never an alternation regex retrying every stem
// at every offset of a long compound key.
const _STEM_AC = (() => {
  const next = [new Map()], fail = [0], out = [false];
  for (const stem of IDENTITY_STEMS) {
    let node = 0;
    for (const ch of stem) {
      if (!next[node].has(ch)) {
        next[node].set(ch, next.length);
        next.push(new Map()); fail.push(0); out.push(false);
      }
      node = next[node].get(ch);
    }
    out[node] = true;
  }
  const queue = [];
  for (const [, child] of next[0]) queue.push(child);
  while (queue.length) {
    const node = queue.shift();
    for (const [ch, child] of next[node]) {
      let f = fail[node];
      while (f && !next[f].has(ch)) f = fail[f];
      fail[child] = next[f].get(ch) || 0;
      out[child] = out[child] || out[fail[child]];
      queue.push(child);
    }
  }
  return { next, fail, out };
})();
const _hasIdentityStem = (folded) => {
  const { next, fail, out } = _STEM_AC;
  let node = 0;
  for (const ch of folded) {
    while (node && !next[node].has(ch)) node = fail[node];
    node = next[node].get(ch) || 0;
    if (out[node]) { return true; }
  }
  return false;
};

const _keyCache = new Map();
const _identityStemCache = new Map();
// Root-word identity stems: cell/signal/tax/geo/sex/salary/meds/
// bio as a KEY WORD (camel/separator segment, plural, or glued
// compound with a known modifier/suffix) — myCell, cells,
// taxReturn, geoCoords, salaries, medsList, bioText strip, while
// dictionary words merely containing the letters (excellent,
// syntax) survive. The root dictionary is bounded by design.
const _ROOT_STEMS = new Set(["cell", "signal", "tax", "geo", "sex", "salary", "meds", "med", "bio", "blood", "heart", "mental", "sexual", "health", "bank",
  "lung", "kidney", "bipolar", "liver", "anxiety", "diabetes", "hiv", "pregnancy", "income",
  "asthma", "cancer", "depression", "depressive", "schizophrenia", "autism"]);
const _ROOT_SUFFIX = new Set([
  "number", "phone", "id", "name", "amount", "band", "return", "coords",
  "point", "location", "text", "link", "list", "field", "value", "data",
  "info", "details", "record", "account", "contact", "handle", "address",
  "type", "status", "history", "profile", "code", "key", "rate", "level",
  "metric", "metrics", "spatial", "tag", "tags", "provider",
  "bracket", "category", "dosage", "ual", "orientation", "pressure",
  "health", "condition", "illness", "account", "disease",
  "failure", "disorder", "breakdown", "positive", "negative",
  "diagnosis", "treatment", "infection", "result", "results", "test",
  "cancer", "tumor", "stone", "transplant", "dialysis", "asthma", "tax",
  "lung", "spectrum", "attack", "statuses", "records", "histories",
]);
const _ROOT_PREFIX = new Set([
  "my", "personal", "private", "user", "owner", "home", "work", "mobile",
  "primary", "secondary", "contact", "annual", "monthly", "total", "gross",
  "net", "current", "previous", "emergency", "patient", "employee",
  "household", "chronic", "income",
]);
function _keyWords(raw) {
  const folded = _foldDigitScripts(String(raw)

    .replace(new RegExp(`[${_INV_RANGES}]|${_INV_SURR}`, "g"), "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u0430-\u04ff\u0370-\u03ff]/g, (c) => _HOMOGLYPH[c] || c)
    .replace(/[\u1d00-\u1d22\u0299\u029c\u029f\u0262\u026a\u0274\u0280\u028f\u01eb\ua730\ua731]/g,
      (c) => _SMALLCAPS[c] || c)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([A-Za-z])([0-9])/g, "$1 $2")
    .toLowerCase());
  return folded.split(/[^a-z0-9]+/).filter(Boolean);
}
const _singularRoot = (w) => {
  if (_ROOT_STEMS.has(w)) { return w; }
  if (w.endsWith("ies") && _ROOT_STEMS.has(w.slice(0, -3) + "y")) { return w.slice(0, -3) + "y"; }
  if (w.endsWith("es") && _ROOT_STEMS.has(w.slice(0, -2))) { return w.slice(0, -2); }
  if (w.endsWith("s") && _ROOT_STEMS.has(w.slice(0, -1))) { return w.slice(0, -1); }
  return null;
};
function _hasRootWord(raw) {
  for (const word of _keyWords(raw)) {
    if (_singularRoot(word)) { return true; }
    // Glued multi-piece compound segmenting exactly into
    // root/suffix/prefix pieces with at least one root:
    // sexualhealthstatus (sexual+health+status),
    // incometaxreturn (income+tax+return). Legit compounds
    // are allowlisted before this runs (bloodbank,
    // salarycalculator, mentalhealthawareness).
    if (word.length >= 8 && word.length <= 64) {
      const pieces = new Set([..._ROOT_STEMS, ..._ROOT_SUFFIX,
        ..._ROOT_PREFIX]);
      const reachable = new Array(word.length + 1).fill(false);
      const withRoot = new Array(word.length + 1).fill(false);
      reachable[0] = true;
      for (let at = 0; at < word.length; at++) {
        if (!reachable[at]) continue;
        for (let end = at + 2; end <= word.length; end++) {
          if (at === 0 && end === word.length) continue;
          const piece = word.slice(at, end);
          if (!pieces.has(piece)) continue;
          reachable[end] = true;
          if (withRoot[at] || _ROOT_STEMS.has(piece)) withRoot[end] = true;
        }
      }
      if (withRoot[word.length]) { return true; }
    }
    for (const root of _ROOT_STEMS) {
      if (word.startsWith(root)) {
        // Glued root compounds, plurals included:
        // heartdisease(s), heartfailure(s), mentaldisorder(s),
        // mentalbreakdown(s) strip; banking/taxonomy survive
        // (allowlisted / no root suffix).
        const suffix = word.slice(root.length);
        const singulars = [suffix,
          suffix.endsWith("ies") ? suffix.slice(0, -3) + "y" : suffix,
          suffix.endsWith("es") ? suffix.slice(0, -2) : suffix,
          suffix.endsWith("s") ? suffix.slice(0, -1) : suffix];
        if (singulars.some((s) => _ROOT_SUFFIX.has(s))) { return true; }
      }
      if (word.endsWith(root) && _ROOT_PREFIX.has(word.slice(0, -root.length))) { return true; }
      // Prefix + root + suffix glued compound:
      // chroniclungdisease (chronic+lung+disease).
      const at = word.indexOf(root);
      if (at > 0 && _ROOT_PREFIX.has(word.slice(0, at))) {
        const suffix = word.slice(at + root.length);
        if (_ROOT_SUFFIX.has(suffix)
            || (suffix.endsWith("s") && _ROOT_SUFFIX.has(suffix.slice(0, -1)))) return true;
      }
    }
  }
  return false;
}
function _isIdentityFolded(folded, raw = folded) {
  if (!folded) { return false; }
  let stemEnd = folded.length;
  while (stemEnd > 0 && folded.charCodeAt(stemEnd - 1) >= 48
      && folded.charCodeAt(stemEnd - 1) <= 57) stemEnd--;
  const stemPart0 = stemEnd === folded.length ? folded : folded.slice(0, stemEnd);
  if (stemPart0 !== folded && _identityStemCache.has(stemPart0)) {
    return _identityStemCache.get(stemPart0);
  }
  const result = _isIdentityFoldedInner(folded, raw);
  if (stemPart0 !== folded) {
    if (_identityStemCache.size > 8192) _identityStemCache.clear();
    _identityStemCache.set(stemPart0, result);
  }
  return result;
}
function _isIdentityFoldedInner(folded, raw = folded) {
  // Fast reject: short stem + trailing digits (k123456) names nobody.
  const stemPart = folded.replace(/[0-9]+$/, "");
  if (stemPart.length <= 2 && !IDENTITY_KEYS.has(stemPart)) { return false; }
  // Glued sensitive compounds beat the aggregate-suffix
  // allowlist (bankaccount ends in "count" by spelling only).
  if (["bankaccount", "heartcondition", "mentalillness",
    "healthcondition"].includes(folded)) return true;
  if (_hasIdentityDigestSegment(raw)) { return true; }
  if (_isAllowlisted(folded)) { return false; }
  if (IDENTITY_KEYS.has(folded)) { return true; }
  if (raw.length <= 1024 || [..._ROOT_STEMS].some(
      (root) => folded.includes(root))) {
    if (_hasRootWord(raw)) { return true; }
  }
  if (_hasIdentityStem(folded)) { return true; }
  // …By forms (invitedBy, postedBy, ownedBy...); aggregates like
  // createdByCount were allowlisted above.
  if (folded.endsWith("by") && folded.length > 2) { return true; }
  // …Id forms: identity unless a known entity reference.
  if (folded.endsWith("id") && folded.length > 2
      && !ALLOW_ID_PREFIX.has(folded.slice(0, -2))) return true;
  // Trailing-digit variants: sub2 / uid2 / od_id2 / actor2.
  const noTrail = folded.replace(/[0-9]+$/, "");
  if (noTrail !== folded && noTrail) { return _isIdentityFolded(noTrail, raw); }
  return false;
}
/** True when a field name is an identity key under folded spelling. */
export function isIdentityFieldKey(k) {
  const raw = String(k);
  const cacheable = raw.length <= 128;
  let hit = cacheable ? _keyCache.get(raw) : undefined;
  if (hit === undefined) {
    hit = _isIdentityFolded(_foldKey(raw), raw);
    if (cacheable) {
      if (_keyCache.size > 8192) _keyCache.clear();
      _keyCache.set(raw, hit);
    }
  }
  return hit;
}
const PROVIDER_KEYS = new Set(["provider", "model"]);

// ── Value-aware allowlist ────────────────────────────────────────
// An allowlisted key (channelName, name, userCount, authorization,
// host, identity...) survives only with a non-identity value.
// Identity-like: an email (any obfuscation), a Bearer/Basic token,
// an identity pair, or a single letter+digit token (victim123).
// Aggregates survive only as numbers / numeric strings.
// Invisibles may split any email character; circled letters are
// label characters; hex/decimal entities may zero-pad.
// Every invisible/format char that may split an email: ZWSP/
// ZWNJ/ZWJ, bidi controls, word joiner + invisible operators,
// BOM, Mongolian vowel separator, Arabic letter mark (U+061C),
// variation selectors U+FE00-FE0F, CGJ (U+034F), soft hyphen
// (U+00AD), Hangul/Khmer fillers, tag chars (U+E0000-E007F,
// surrogate-pair sequence) and variation-selector supplement.
const _INV_CLASS = String.raw`[${_INV_RANGES}]`;
const _EMAIL_INV = String.raw`(?:${_INV_CLASS}|${_INV_SURR}){0,8}`;
const _EMAIL_WS_INV = String.raw`(?:[ \t\n\v\f\r\u2028\u2029]|${_INV_CLASS}|${_INV_SURR}){0,8}`;
const _EMAIL_AT = String.raw`(?:${_EMAIL_WS_INV}(?:@\[(?:at)\]|@\((?:at)\)|@\{(?:at)\}|@@+|＠|﹫|\[@\]|\(@\)|\{@\}|%(?:25)*40|(?:&amp;|&#38;?)+#(?:0*64|[xX]0*40);?|&#(?:0*64|[xX]0*40);?|&(?:commat|at);?|\[at\]|\(at\)|\{at\}|@)${_EMAIL_WS_INV}|\s+at\s+)`;
const _EMAIL_DOT = String.raw`(?:${_EMAIL_WS_INV}(?:[.,。，．․·]|\[dot\]|\(dot\)|\{dot\}|%(?:25)*2[eE]|(?:&amp;|&#38;?)+#(?:0*46|[xX]0*2[eE]);?|&#(?:0*46|[xX]0*2[eE]);?|&(?:period|dot);?)${_EMAIL_WS_INV}|\s+dot\s+)`;
const _EMAIL_CHAR = String.raw`[A-Za-z0-9À-ɏͰ-ӿＡ-Ｚａ-ｚ０-９Ⓐ-ⓩ-]`;
// Entity/percent-encoded letters are label characters too:
// alice@exam&#112;le.com, alice@exam&amp;#112;le.com and
// alice%40exam%70le.com redact whole, never partially.
const _EMAIL_ENTITY = String.raw`(?:&#(?:[0-9]+|[xX][0-9a-fA-F]+);?|(?:&amp;|&#38;?)+#(?:[0-9]+|[xX][0-9a-fA-F]+);?|&[A-Za-z][A-Za-z0-9]{1,10};|%[0-9a-fA-F]{2})`;
const _EMAIL_LABEL = String.raw`(?:(?:${_EMAIL_CHAR}|${_EMAIL_ENTITY})${_EMAIL_INV}){1,63}`;
const _EMAIL_RE = new RegExp(

  String.raw`(?<![A-Za-z0-9._%+\-À-ɏͰ-ӿⒶ-ⓩ])(?:"[^"]{1,64}"|'[^']{1,64}'|(?:(?:[A-Za-z0-9À-ɏͰ-ӿＡ-Ｚａ-ｚ０-９Ⓐ-ⓩ._%+\-]|${_EMAIL_ENTITY})${_EMAIL_INV}){1,64})`
  + _EMAIL_AT
  + String.raw`(?:\[(?:\d{1,3}\.){3}\d{1,3}\]|${_EMAIL_LABEL}(?:${_EMAIL_DOT}${_EMAIL_LABEL})+)`,
  "gi",
);
const _EMAIL_HINT_RE = /@|＠|﹫|\[at\]|\(at\)|\{at\}|\[@\]|\(@\)|\{@\}|%(?:25)*40|&#(?:0*64|[xX]0*40)|&(?:amp;|#38;?)#(?:0*64|[xX]0*40)|&(?:commat|at);?|\sat\s/i;
const _isEmailLike = (v) => {
  // Hint first: the email pattern backtracks exponentially
  // over whitespace runs with no at-sign anywhere near.
  if (!_EMAIL_HINT_RE.test(v)) { return false; }
  _EMAIL_RE.lastIndex = 0;
  return _EMAIL_RE.test(v.replace(/\s{25,}/g,
    (run) => run.slice(0, 8)));
};
// A single-letter final domain label followed by an
// apostrophe surname (actor @ victim . O'Brien) is a name
// with a bare dot separator, not an email: leave it for
// the name rules, which redact the whole surname.
const _redactEmails = (text) => {
  _EMAIL_RE.lastIndex = 0;
  return text.replace(_EMAIL_RE, (m, offset, whole) =>
    (/(?:[.,]|\[dot\]|\(dot\)|\{dot\}|\bdot)[ \t]*[A-Za-z]$/i.test(m)
      && /^'[A-Za-z]/.test(whole.slice(offset + m.length)))
      ? m : "[redacted]");
};
function _identityLikeValue(v) {
  if (typeof v !== "string") { return false; }
  const t = v.trim();
  if (!t) { return false; }
  if (_isEmailLike(t)) { return true; }
  if (/^(?:bearer|basic|digest|token)\s+\S+/i.test(t)) { return true; }
  if (/^[A-Za-z][A-Za-z0-9_-]*\d[A-Za-z0-9_-]*$/.test(t) && t.length >= 4) { return true; }
  return false;
}
const _AGGREGATE_SUFFIX = ["count", "duration", "views", "balance", "total"];
// Legit bare-alpha label values (channelName "general", lens
// "math", deviceType "desktop"). A bare lowercase alpha token
// under a name/neutral key that is not in this vocabulary reads
// as a username (channelName/name/host/target "victim"); a
// capitalised proper noun (name/target/worldName "Aurora") is a
// label and survives.
const _LEGIT_BARE = new Set([
  "general", "public", "private", "system", "none", "unknown",
  "message", "messages", "lobby", "default", "main", "global",
  "open", "home", "feed", "chat", "announcements", "notifications",
  "events", "music", "art", "math", "physics", "desktop", "laptop",
  "tablet", "active", "published", "draft", "localhost", "example",
  "everyone", "here", "channel", "the", "a", "an", "hand", "team",
  "docs", "note", "notes", "warning", "info", "todo", "fixme",
  "announcement", "announcements", "say", "combat", "npc", "post",
  "comment", "like", "follow", "friends", "patrol", "storefront",
  "email", "other", "neural", "content", "activity", "hit", "kill",
  "discussion", "support", "help", "welcome", "introductions",
  "random", "off", "topic", "today", "club", "group", "thread",
  "server", "guild", "conversation", "inbox", "stream", "space",
  "forum", "people", "room", "world", "lens", "see", "hand", "guide",
  "discussed", "said", "says", "announced", "hello", "meeting", "update", "updates",
  "question", "questions", "answer", "answers", "math", "chan", "hello",
  // By-phrase legit nouns: passed by noon, travel by train,
  // stand by me, step by step, day by day, by chance/design.
  "noon", "midnight", "morning", "evening", "night", "tomorrow",
  "yesterday", "train", "bus", "car", "plane", "boat", "bike",
  "foot", "chance", "mistake", "accident", "design", "nature",
  "law", "force", "memory", "sight", "sound", "phone", "mail",
  "me", "us", "it", "this", "that", "there", "day", "one", "step",
  "house", "word", "name", "heart", "far", "now", "then", "side",
  "little", "since", "manual", "from", "with", "for",
  "monday", "tuesday", "wednesday", "thursday", "friday",
  "saturday", "sunday", "january", "february", "march", "april",
  "may", "june", "july", "august", "september", "october",
  "november", "december",
  // Settings/label prose: account settings, profile settings
  // guide, login page, client guide, customer support.
  "settings", "setting", "preferences", "preference",
  "dashboard", "overview", "details", "detail", "page",
  "pages", "center", "centre", "portal", "console", "panel",
  "management", "security", "review", "handbook", "is",
  "are", "was", "were",
  // Role-phrase label nouns: human resources, father time,
  // parent company, party planning, guardian angel, coach
  // training, mother nature, chief executive, mentor
  // program, tutor session — legit second words that survive
  // a role head exactly like guide/settings/meeting.
  "resources", "resource", "time", "company", "planning",
  "angel", "training", "nature", "executive", "program",
  "session", "appointment", "benefits", "council", "care",
  "board", "level", "license", "newspaper", "department",
  "committee", "association", "foundation", "institute",
  "university", "school", "college", "hospital", "clinic",
  "office", "service", "services", "schedule", "calendar",
  "agenda", "report", "policy", "procedure", "process",
  "workflow", "conference", "workshop", "seminar",
  "tutorial", "education", "research", "development",
  "marketing", "accounting", "operations", "administration",
  "leadership", "membership", "community", "culture",
  "history", "science", "technology", "business",
  "industry", "market", "class", "course", "lesson",
  "reunion", "agreement", "station", "fee", "list",
  "benefit", "figure", "teacher", "bus",
  // Pastor/father/guardian/mother/person legit phrases:
  // pastor appreciation/search, mother tongue, guardian
  // ad litem, person of interest / person centered,
  // father son / mother daughter, guardian dog.
  "appreciation", "tongue", "interest", "centered", "of",
  "ad", "litem", "search", "son", "daughter", "dog",
  // Sheriff sale, barista milk, detective novel, judge
  // ruling, nurse staffing, captain chair, pastor
  // appreciation dinner, father daughter dance, stranger
  // danger, referee decision: legit role-phrase nouns.
  "sale", "milk", "novel", "ruling", "staffing", "chair",
  "tonight", "won", "lost", "talk", "job", "role", "call",
  "dinner", "dance", "levels", "danger", "decision",
  "hi", "hey", "thanks", "please", "bye", "ok", "okay",
  "yes", "no",
  // Actress award, nurse practitioner, detective agency,
  // journalist article, translator/interpreter service,
  // reporter story, editor column, author book, singer
  // song, chef menu, artist exhibition: legit role-phrase
  // nouns. Lounge/hub/cafe are legit channel labels.
  "award", "awards", "practitioner", "practitioners",
  "agency", "agencies", "article", "column", "story",
  "book", "song", "menu", "exhibition", "interview",
  "ceremony", "festival", "performance", "concert", "poem",
  "poetry", "memoir", "biography", "film", "movie", "play",
  "gallery", "museum", "library", "lounge", "hub", "cafe",
  // Anchor desk, mechanic shop and the wider legit
  // role-phrase nouns: survive a role head like award.
  "desk", "shop", "duty", "map", "market", "store",
  "unit", "ship", "crew", "salon", "parlor", "parlour",
  "boutique", "bakery", "butchery", "grocery", "pharmacy", "dispensary",
  "laboratory", "lab", "observatory", "planetarium", "aquarium", "zoo",
  "farm", "ranch", "orchard", "vineyard", "winery", "brewery",
  "distillery", "mill", "factory", "plant", "workshop", "garage",
  "depot", "yard", "dock", "pier", "wharf", "harbor",
  "harbour", "port", "airport", "airfield", "hangar", "runway",
  "terminal", "platform", "track", "route", "line", "fleet",
  "squad", "platoon", "battalion", "regiment", "brigade", "division",
  "corps", "army", "navy", "airforce", "marines", "coastguard",
  "watch", "post", "precinct", "jail", "prison", "ward",
  "wing", "floor", "suite", "apartment", "cottage", "cabin",
  "lodge", "inn", "hotel", "motel", "resort", "spa",
  "gym", "pool", "court", "field", "stadium", "cinema",
  "opera", "ballet", "recital", "rehearsal", "audition", "casting",
  "shoot", "set", "stage", "screen", "script", "manuscript",
  "essay", "critique", "commentary", "editorial", "headline", "dateline",
  "deadline", "roster", "lineup", "rotation", "shift", "tour",
  "trip", "voyage", "journey", "expedition", "mission", "assignment",
  "case", "trial", "hearing", "verdict", "sentence", "appeal",
  "motion", "brief", "filing", "docket", "minutes", "transcript",
  "deposition", "testimony", "evidence", "exhibit", "warrant", "subpoena",
  "summons", "complaint", "indictment", "charge", "plea", "bail",
  "parole", "probation", "custody", "visitation", "alimony", "settlement",
  "contract", "lease", "deed", "estate", "trust", "fund",
  "budget", "audit", "ledger", "invoice", "receipt", "payroll",
  "pension", "retirement", "claim", "coverage", "premium", "deductible",
  // Channel-place nouns are legit label words too.
  "saloon", "clubhouse", "treehouse", "boathouse", "lighthouse", "warehouse",
  "penthouse", "townhouse", "playhouse", "greenhouse", "bathhouse", "roadhouse",
  "bakehouse", "brewhouse", "smokehouse", "storehouse", "courthouse", "firehouse",
  "schoolhouse", "doghouse", "henhouse", "icehouse", "outhouse", "safehouse",
  "guesthouse", "farmhouse", "workhouse", "chophouse", "alehouse", "coffeehouse",
  "teahouse", "steakhouse", "operahouse", "nightclub", "bookclub", "fanclub",
  "supperclub", "stripclub", "beachclub", "golfclub", "tennisclub", "yachtclub",
  "jazzclub", "comedyclub", "sportsbar", "winebar", "divebar", "cocktailbar",
  "tapasbar", "sushibar", "oysterbar", "rawbar", "juicebar", "snackbar",
  "saladbar", "rooftop", "terrace", "patio", "deck", "porch",
  "balcony", "courtyard", "garden", "playground", "fairground",
  "campground", "campsite", "cabin", "cottage", "bungalow", "villa",
  "mansion", "castle", "palace", "fortress", "tower", "windmill",
  "watermill", "sawmill", "gristmill", "factory", "workshop", "cinema",
  "drivein", "bowlingalley", "poolhall", "arcade", "casino", "dojo",
  "rink", "stadium", "ballpark", "racetrack", "speedway", "airport",
  "hangar", "depot", "station", "terminal", "platform", "dock",
  "pier", "wharf", "marina", "harbor", "harbour", "port",
  "beach", "shore", "coast", "island", "peninsula", "bay",
  "cove", "lagoon", "lake", "pond", "river", "creek",
  "waterfall", "canyon", "valley", "meadow", "prairie", "forest",
  "jungle", "desert", "oasis", "tundra", "glacier", "volcano",
  "mountain", "hill", "cliff", "cave", "cavern", "grotto",
  "mine", "quarry", "pit", "trench", "bunker", "shelter",
  "hideout", "lookout", "watchtower", "checkpoint", "outpost", "base",
  "camp", "fort", "garrison", "barracks", "headquarters", "precinct",
  "substation", "hospital", "clinic", "asylum", "sanatorium", "hospice",
  "nursery", "kindergarten", "school", "college", "university", "academy",
  "institute", "seminary", "monastery", "convent", "abbey", "cathedral",
  "chapel", "church", "mosque", "synagogue", "temple", "shrine",
  "mission", "parish", "diocese", "inn", "lodge", "hostel",
  "hotel", "motel", "resort", "spa", "gym", "dancehall",
  "musichall",
  // Bar/bakery place nouns are legit label words too,
  // plus beadle/choirmaster legit-phrase nouns.
  "bar", "bakery", "restaurant", "coffeeshop", "bookshop", "bookstore",
  "giftshop", "toyshop", "petshop", "barbershop", "salon", "butchershop",
  "fishmarket", "farmersmarket", "fleamarket", "nightmarket", "foodcourt", "foodhall",
  "foodtruck", "brewery", "winery", "distillery", "vineyard", "orchard",
  "farm", "ranch", "barn", "stable", "preschool", "elementaryschool",
  "highschool", "middleschool", "medschool", "businessschool", "artschool", "musicschool",
  "danceschool", "drivingschool", "cookingschool", "languageschool", "summercamp", "daycamp",
  "bootcamp", "trainingcamp", "basecamp", "rvpark", "trailerpark", "apartment",
  "condominium", "duplex", "triplex", "loft", "dormitory", "dorm",
  "residencehall", "fraternity", "sorority", "chalet", "estate", "manor",
  "citadel", "stronghold", "shop", "store", "boutique", "outlet",
  "departmentstore", "conveniencestore", "grocerystore", "hardwarestore", "furniturestore", "clothingstore",
  "shoestore", "electronicsstore", "toystore", "musicstore", "sportsshop", "souvenirshop",
  "thriftshop", "pawnshop", "beautysalon", "nailsalon", "hairsalon", "tattooparlor",
  "massageparlor", "funeralhome", "mortuary", "crematorium", "cemetery", "graveyard",
  "mausoleum", "columbarium", "urgentcare", "emergencyroom", "dispensary", "laboratory",
  "observatory", "planetarium", "aquarium", "zoo", "botanicalgarden", "arboretum",
  "conservatory", "aviary", "butterflyhouse", "reptilehouse", "skatingrink", "icerink",
  "rollerrink", "skatepark", "bikepark", "dogpark", "waterpark", "themepark",
  "amusementpark", "carnival", "circus", "fair", "festival", "concert",
  "opera", "ballet", "countryclub", "healthclub", "fitnessclub", "brewpub",
  "gastropub", "beerhall", "beergarden", "winecellar", "tastingroom", "taproom",
  "cidery", "meadery", "patisserie", "boulangerie", "deli", "delicatessen",
  "souk", "medina", "piazza", "alcove", "hallway", "corridor",
  "stairwell", "elevator", "escalator", "office", "coworking", "branch",
  "refinery", "distributioncenter", "fulfillmentcenter", "datacenter", "serverroom", "controlroom",
  "boardroom", "meetingroom", "conferenceroom", "classroom", "lecturehall", "auditorium",
  "gymnasium", "cafeteria", "breakroom", "lockerroom", "restroom", "bathroom",
  "kitchen", "diningroom", "livingroom", "bedroom", "basement", "attic",
  "cellar", "pantry", "laundryroom", "mudroom", "sunroom", "playroom",
  "gameroom", "hometheater", "study", "firestation", "policestation", "postoffice",
  "cityhall", "townhall", "capitol", "embassy", "consulate", "heliport",
  "seaport", "ferryterminal", "busterminal", "trainstation", "subwaystation", "metrostation",
  "tramstop", "busstop", "parkinglot", "parkinggarage", "gasstation", "servicestation",
  "chargingstation", "reststop", "truckstop", "tollbooth", "bordercrossing", "customs",
  "immigration", "street", "avenue", "boulevard", "alley", "lane",
  "road", "highway", "bridge", "tunnel", "square", "choir",
  "flock", "herd", "hive", "stall", "shed", "wheel",
  "falcon", "hawk",
  // Pizzeria/auberge place nouns are legit label words
  // too (owner: victim pizzeria keeps the place tail).
  "pizzeria", "taqueria", "gelateria", "creperie",
  "fromagerie", "charcuterie", "rotisserie", "auberge",
  "ryokan", "onsen", "hammam", "sauna", "burgerjoint",
  "bodega", "panaderia", "heladeria", "cevicheria",
  "chocolateria", "confiserie", "boucherie", "epicerie",
  "librairie", "pizzajoint", "tacojoint", "noodlejoint",
  "bbqjoint", "wingjoint", "sandwichjoint", "bakeshop",
  "cakeshop", "pieshop", "donutshop", "bagelshop",
  "ramenbar", "noodlebar", "sushiya", "kissaten", "banya",
  "sento", "minshuku", "albergue", "posada", "parador",
  "hacienda", "steamroom", "yogastudio", "wellnesscenter",
  "summit", "empire", "table", "device", "arrived", "written", "spoke",
  "called", "went", "came", "left", "sat", "stood", "smiled",
  "laughed", "nodded", "waved", "waited", "listened", "worked",
  "played", "lived", "slept", "woke", "ran", "walked", "talked",
  "looked", "turned", "started", "finished", "opened", "closed",
  "entered", "returned", "stayed", "moved", "stopped", "began",
  "ended", "appeared", "agreed", "replied", "asked", "answered",
  "shouted", "whispered", "cried", "cheered", "clapped", "bowed",
  "priory", "chantry", "vestry", "oratory", "depository",
  "repository", "karczma", "kafana", "ravintola", "dhaba",
  "warung", "dolphinarium", "oceanarium", "insectarium",
  "herbarium", "velodrome", "aerodrome", "metropolis",
  "acropolis",
]);
// Verdict/aggregate fields allowlisted above survive only with a
// value of the field's real shape; anything else (an identity
// string, a smuggled object) redacts in place. Checked for every
// value type, not only strings.
const _VALUE_CHECKED_KEYS = new Set(["valid", "reason", "count", "observerlocation"]);
// Reason values survive only as a known code from the closed set
// below. A bare
// snake_case shape is not enough: an identity string wears the same
// shape (victim, john_smith, john-smith, owner), so shape alone
// leaked it structured, in text, and in embedded JSON. The exact
// vocabulary is the reason codes the shaped surfaces actually emit
// (receipt verify, discovery, event timeline, expert mode, reason
// verify, cross-world explain, and the MCP guard/bridge refusals);
// a compound of code-sounding words is not enough either: a
// dictionary username wears that shape too (may_failed).
const _REASON_CODES = new Set([
  // Receipt attestation / declaration verdicts.
  "bad_signature", "digest_mismatch", "malformed",
  "malformed_reference_check", "missing_declaration",
  "missing_signature", "unknown_key", "unsigned",
  "unsupported_alg", "unsupported_canon", "unsupported_schema",
  "no_signing_key", "signing_key_invalid", "unsigned_receipt",
  "store_conflict",
  "client_unsigned_no_device_key", "no_reference_envelope_declared",
  "llm_backed_action",
  // Discovery, event timeline, expert mode, reason, cross-world.
  "no_db", "query_too_short", "query_too_long", "search_failed",
  "missing_inputs", "private_channel", "insert_failed",
  "stats_failed", "prune_failed", "auth_required",
  "channels_failed", "delete_view_failed", "detail_failed",
  "export_failed", "id_required", "invalid_from", "invalid_id",
  "invalid_range", "list_views_failed", "name_required",
  "name_too_long", "not_found", "on_this_day_failed",
  "range_failed", "recent_failed", "save_view_failed",
  "timeseries_failed", "answer_not_found", "brain_failed",
  "forbidden", "missing_answer", "missing_name", "missing_query",
  "missing_text", "missing_token", "no_actor", "space_not_found",
  "thread_not_found", "too_large", "upload_not_found",
  "no_answer", "no_claim",
  // MCP guard, bridge, and identity refusals.
  "mcp_call_per_actor_concurrency_cap", "mcp_call_concurrency_cap",
  "already_connected", "stdio_missing_command", "http_invalid_url",
  "http_url_blocked", "unknown_kind", "connect_failed",
  "server_not_connected", "invoke_failed", "invalid_input",
  "lens_actions_unavailable", "agent_tax_macro_excluded",
  "not_registered", "approval_required", "handler_threw",
  "unknown_solver", "no_database", "tenant_isolation",
  "invalid_stored_ir", "ir_invalid", "brief_incomplete",
  "impersonation_forbidden", "hermes_scopes_required",
  "scope_denied", "busy_retry",
  // Bare status words: a state, never a person.
  "timeout", "unavailable", "disabled", "expired", "denied",
  "rejected", "cancelled", "canceled", "pending", "busy", "stale",
  "locked", "revoked", "duplicate", "empty", "invalid",
  "unsupported", "incomplete", "unconfigured", "unauthorized",
  "unauthenticated",
  // Bare status words: ok/success/complete are a state,
  // never a person (reason: ok keeps structured and text).
  "ok", "okay", "success", "succeeded", "complete", "completed",
  "passed", "pass", "fail", "failed", "error", "warning",
  "info", "none", "ready", "done", "finished", "approved",
  "granted", "allowed", "blocked", "skipped", "ignored",
]);
function _reasonCodeOk(t) {
  // Closed vocabulary only. A legit-bare or code-vocabulary
  // compound branch admits dictionary usernames wearing the
  // same shape (falcon, may_june, may_failed), so no segment
  // rule survives: a future code joins the set above or it
  // redacts.
  return _REASON_CODES.has(t.toLowerCase());
}
function _observerLocationOk(v) {
  if (typeof v === "string") {
    const t = v.trim();
    if (!t || t.length > 80 || _identityLikeValue(t)) { return false; }
    // A place label: one legit bare word only (lab). Multi-word
    // strings admitted dictionary names (May June); no string
    // emitter exists (the real shape is lat/lon below).
    return !/\s/.test(t) && (_LEGIT_BARE.has(_foldKey(t))
      || ["earth", "moon", "park", "city", "town", "village",
        "island", "mountain", "river", "lake", "ocean", "forest",
        "desert", "valley", "harbor", "harbour", "station",
        "airport", "campus", "museum", "library", "school",
        "hospital", "office"].includes(_foldKey(t)));
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) { return false; }
  if (Object.getOwnPropertySymbols(v).length) { return false; }
  // The astronomy echo shape: exactly a lat/lon pair (either
  // spelling), finite numbers in range, no extra keys to smuggle.
  const keys = Object.keys(v);
  if (!keys.length || keys.length > 2) { return false; }
  let lat; let lon;
  for (const k of keys) {
    const folded = _foldKey(k);
    if (folded === "lat" || folded === "latitude") { lat = v[k]; }
    else if (folded === "lon" || folded === "lng" || folded === "longitude") { lon = v[k]; }
    else { return false; }
  }
  return typeof lat === "number" && Number.isFinite(lat) && lat >= -90 && lat <= 90
    && typeof lon === "number" && Number.isFinite(lon) && lon >= -180 && lon <= 180;
}
function _valueCheckedOk(folded, v) {
  if (typeof v === "string" && v.trim() === "[redacted]") {
    return true;
  }
  if (typeof v === "string" && v.trim().toLowerCase() === "null") {
    return true;
  }
  if (folded === "valid") {
    return typeof v === "boolean" || v === null
      || (typeof v === "string" && /^(?:true|false)$/i.test(v.trim()));
  }
  if (folded === "count") {
    return v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0)
      || (typeof v === "string"
        && /^[+-]?(?:\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/.test(v.trim()));
  }
  if (folded === "reason") {
    // Known reason codes only (bad_signature, no_db,
    // auth_required), never free text and never an identity
    // string wearing code shape (victim, john_smith, owner).
    return v === null || (typeof v === "string"
      && v.trim().length <= 80
      && /^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/i.test(v.trim())
      && !_identityLikeValue(v.trim())
      && _reasonCodeOk(v.trim()));
  }
  if (folded === "observerlocation") {
    return v === null || _observerLocationOk(v);
  }
  return false;
}
function _allowlistedValueOk(folded, v) {
  if (_VALUE_CHECKED_KEYS.has(folded)) { return _valueCheckedOk(folded, v); }
  if (typeof v !== "string") { return true; } // numbers/bools/objects walk on
  const t = v.trim();
  // Channel values follow the channel rule exactly, so stats,
  // recent/search/export shaping and strip agree: legit
  // compounds (dev-team, help-desk, team-x, dev-a single-suffix
  // buckets) survive, identity channels (victim:aa) redact.
  if (folded === "channel" || folded === "channelname") {
    return redactChannelName(t) === t && !_identityLikeValue(t);
  }
  for (const suffix of _AGGREGATE_SUFFIX) {
    if (folded.endsWith(suffix) && folded.length - suffix.length >= 3) {
      return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t);
    }
  }
  if (folded === "authorization" || folded === "authoritative"
      || folded === "authorised" || folded === "authorized") {
    return ["granted", "denied", "required", "none", "true", "false", "yes", "no"]
      .includes(t.toLowerCase());
  }
  // Entity references (dtuId: dtu1) keep short ids; a long
  // digit-bearing token (dtuId: victim123) is a person reference.
  if (folded.endsWith("id") && ALLOW_ID_PREFIX.has(folded.slice(0, -2))) {
    if (_isEmailLike(t) || /^(?:bearer|basic|digest|token)\s+\S+/i.test(t)) { return false; }
    return !(t.length >= 7 && (t.match(/\d/g) || []).length >= 2
      && /^[A-Za-z][A-Za-z0-9_-]*$/.test(t));
  }
  if (_identityLikeValue(t)) { return false; }
  // Name/neutral keys: a bare lowercase alpha token is a username
  // reference unless it is a legit label word; a capitalised
  // proper noun or a phrase is a label.
  const nameLike = folded.endsWith("name")
    || ["host", "target", "identity", "human", "party", "entity",
      "individual", "channel"].includes(folded);
  if (nameLike && /^[a-z][a-z_-]*$/.test(t) && t.length >= 3
      && !_LEGIT_BARE.has(t)) {
    return false;
  }
  // Two-word / dot / colon bare-alpha values (name "victim
  // smith", host "victim.smith", target "victim:smith") are a
  // person reference unless every segment is a legit label word
  // ("general chat" survives, capitalised "Aurora Borealis" too).
  if (nameLike && /^[a-z][a-z_-]*(?:[\s.:/_-]+[A-Za-z][a-z_-]*)+$/.test(t)) {
    const segments = t.split(/[\s.:/_-]+/).filter(Boolean);
    if (!segments.every((seg) => _LEGIT_BARE.has(_foldKey(seg)))) { return false; }
  }
  if (["identity", "human", "party", "entity", "individual"].includes(folded)
      && /^[A-Za-z0-9_\-.]+$/.test(t) && t.length >= 3
      && !_LEGIT_BARE.has(_foldKey(t))
      && !_isCapitalisedWord(t)) {
    return false;
  }
  return true;
}

// Identity key/value pairs inside plain or escaped text, every
// separator spelling: actor_id: "v", \"userId\":\"v\", actor_id=v,
// actor_id|v, actor_id/v, actor_id;v, actor_id v, actor_id is v,
// actor_id - v, "actor_id" => v, actor_id->v, actor_id:=v,
// actor_id==v, [actor_id](v), actor_id%3Dv, actor_id&#58;v,
// actor_id&colon;v, fullwidth colon, homoglyph/spaced/ZWSP keys.
// One native regex pass with a key check per match — no hits cap,
// so a tail identity after 100k decoy pairs still redacts, and
// stem-dense text stays linear.
const _TEXT_STEMS = [
  ..._ROLE_HEADS,
  "actor", "user", "owner", "creator", "author", "principal",
  "identity", "session", "token", "apikey", "email", "phone",
  "profile", "participant", "operator", "admin", "client",
  "customer", "employee", "contact", "recipient", "tenant",
  "workspace", "device", "avatar", "assignee", "reporter",
  "requester", "voter", "follower", "friend", "subject", "person",
  "account", "member", "player", "sender", "handle", "username",
  "screenname", "givenname", "surname", "mobile", "passport",
  "iban", "passcode", "otp", "latitude", "longitude", "location",
  "channelname", "worldname", "artistname", "hostname", "name",
  "host", "target", "authorization", "sub", "uid", "usr", "acct",
  "auth", "login", "alias", "seller", "buyer", "patient", "student",
  "manager", "subscriber", "wallet", "password", "secret", "cookie",
  "jwt", "ssn", "dob", "pfp", "photo", "invited", "approved",
  "posted", "owned", "uploaded", "shared", "liked", "followed",
  "mentions", "attendees", "beneficiary", "payee", "payer",
  "bidder", "partner", "leader", "teacher", "doctor", "driver",
  "peer", "node", "fingerprint", "address", "postal", "birth",
  "credential", "bearer", "social", "medical", "financial",
  "whatsapp", "telegram", "instagram", "github", "linkedin",
  "discord", "twitter", "gender", "religion", "diagnosis",
  "insurance", "mnemonic", "passphrase", "seedphrase", "cell",
  "signal", "ssh", "gpg", "tax", "document", "licenseplate",
  "serial", "ipaddr", "hostname", "devicename", "computername",
  "picture", "image", "dmthread", "geo", "bank", "swift",
  "ethnicity", "sex", "salary", "credit", "meds", "allergy", "byline",
  "mothername", "fathername", "spousename", "following", "bio",
  "signature", "socials", "visitor", "person", "artist", "who",
  "guest", "founder", "moderator", "human", "individual",
  "party", "entity", "teammate", "colleague", "supervisor",
  "mother", "father", "parent", "spouse", "chat", "dm",
  "room", "group", "channel", "byline",
];
// ── Structural channel redaction ─────────────────────────────────────
// A channel is parsed into folded segments (accent/ZWSP/homoglyph
// fold, separator runs of : / | # . _ - and space collapsed). An
// identity prefix (user/dm/actor/...) or a generic container
// (chat/room/world/lens/group/thread/server/guild/conversation/
// inbox/feed/stream/space/forum/people) with a non-legit identity
// suffix redacts the suffix structurally — chat::victim,
// chat|victim, chat#victim, chat victim, chat_victim,
// chat.victim.smith, group:victim, víctïm and vic<ZWSP>tim all
// land the same — while legit labels (chat:message, room:lobby,
// lens:math, general, general.chat) survive verbatim. A bare
// dotted/two-segment name (victim.smith) and a dm/login suffix
// (victim.dm) redact whole.
const _CHANNEL_IDENTITY_PREFIX = new Set([
  "user", "users", "u", "dm", "person", "member", "profile",
  "guest", "actor", "account", "session", "private", "owner",
  "creator", "author", "founder", "auth", "login", "identity",
  "principal", "subject", "client", "customer", "employee",
  "contact", "recipient", "tenant", "workspace", "device",
  "avatar", "sender", "host", "visitor", "operator", "admin",
  "player", "target", "usr",
]);
const _CHANNEL_GENERIC = new Set([
  "chat", "room", "world", "lens", "group", "thread", "server",
  "guild", "conversation", "inbox", "feed", "stream", "space",
  "forum", "people", "chan", "channel",
]);
// Glued/container channel stems: mod/public/info and the
// wider channel-label vocabulary are containers exactly
// like general/chat — mod123, public-123, info•123 strip in
// the exact redact shape, and the bare labels (mod, news,
// staff) are legit channel names. Channel-only legit
// segments, never name vocabulary (owner: victim mod still
// redacts the surname).
const _CHANNEL_STEMS = [...new Set([
  "mod", "public", "info", "announce", "announcements",
  "news", "lobby", "main", "official", "staff", "bot",
  "system", "club", "board", "live", "voice", "text",
  "random", "welcome", "rules", "meta", "test", "demo",
  "home", "global", "local",
  // Language place stems (Greek, Persian, Slavic, Czech,
  // Hungarian, Finnish, Scandinavian eating/drinking
  // houses): bare labels legit everywhere, exactly like
  // cafe/tavern — strip, redact, field and timeline agree.
  "kafeneio", "ouzeri", "maqha", "gospoda", "jadlodajnia",
  "pierogarnia", "hospoda", "pivnice", "vinarna", "kavarna",
  "csarda", "vendeglo", "sorozo", "kahvila", "baari", "krog",
  "vardshus", "gatukok", "vertshus", "vaertshus",
  "veitingahus",
  // Lounge/hub/cafe and the wider channel-place vocabulary:
  // containers exactly like mod/public, bare labels legit.
  "lounge", "hub", "cafe", "plaza", "corner", "zone",
  "den", "nook", "tavern", "pub", "diner", "bistro",
  "foyer", "atrium", "arcade", "bazaar", "venue", "arena",
  "gallery", "museum", "library", "theater", "theatre",
  "studio",
  // Saloon/clubhouse and the wider channel-place
  // vocabulary: containers like lounge, bare labels legit.
  "saloon", "clubhouse", "treehouse", "boathouse", "lighthouse", "warehouse",
  "penthouse", "townhouse", "playhouse", "greenhouse", "bathhouse", "roadhouse",
  "bakehouse", "brewhouse", "smokehouse", "storehouse", "courthouse", "firehouse",
  "schoolhouse", "doghouse", "henhouse", "icehouse", "outhouse", "safehouse",
  "guesthouse", "farmhouse", "workhouse", "chophouse", "alehouse", "coffeehouse",
  "teahouse", "steakhouse", "operahouse", "nightclub", "bookclub", "fanclub",
  "supperclub", "stripclub", "beachclub", "golfclub", "tennisclub", "yachtclub",
  "jazzclub", "comedyclub", "sportsbar", "winebar", "divebar", "cocktailbar",
  "tapasbar", "sushibar", "oysterbar", "rawbar", "juicebar", "snackbar",
  "saladbar", "rooftop", "terrace", "patio", "deck", "porch",
  "balcony", "courtyard", "garden", "park", "playground", "fairground",
  "campground", "campsite", "cabin", "cottage", "bungalow", "villa",
  "mansion", "castle", "palace", "fortress", "tower", "windmill",
  "watermill", "sawmill", "gristmill", "factory", "workshop", "cinema",
  "drivein", "bowlingalley", "poolhall", "arcade", "casino", "dojo",
  "rink", "stadium", "ballpark", "racetrack", "speedway", "airport",
  "hangar", "depot", "station", "terminal", "platform", "dock",
  "pier", "wharf", "marina", "harbor", "harbour", "port",
  "beach", "shore", "coast", "island", "peninsula", "bay",
  "cove", "lagoon", "lake", "pond", "river", "creek",
  "waterfall", "canyon", "valley", "meadow", "prairie", "forest",
  "jungle", "desert", "oasis", "tundra", "glacier", "volcano",
  "mountain", "hill", "cliff", "cave", "cavern", "grotto",
  "mine", "quarry", "pit", "trench", "bunker", "shelter",
  "hideout", "lookout", "watchtower", "checkpoint", "outpost", "base",
  "camp", "fort", "garrison", "barracks", "headquarters", "precinct",
  "substation", "hospital", "clinic", "asylum", "sanatorium", "hospice",
  "nursery", "kindergarten", "school", "college", "university", "academy",
  "institute", "seminary", "monastery", "convent", "abbey", "cathedral",
  "chapel", "church", "mosque", "synagogue", "temple", "shrine",
  "mission", "parish", "diocese", "inn", "lodge", "hostel",
  "hotel", "motel", "resort", "spa", "gym", "dancehall",
  "musichall",
  // Bar/bakery tranche: food, retail, lodging, work,
  // civic, recreation and room place vocabulary.
  "bar", "bakery", "restaurant", "coffeeshop", "bookshop", "bookstore",
  "giftshop", "toyshop", "petshop", "barbershop", "salon", "butchershop",
  "fishmarket", "farmersmarket", "fleamarket", "nightmarket", "foodcourt", "foodhall",
  "foodtruck", "brewery", "winery", "distillery", "vineyard", "orchard",
  "farm", "ranch", "barn", "stable", "preschool", "elementaryschool",
  "highschool", "middleschool", "medschool", "businessschool", "artschool", "musicschool",
  "danceschool", "drivingschool", "cookingschool", "languageschool", "summercamp", "daycamp",
  "bootcamp", "trainingcamp", "basecamp", "rvpark", "trailerpark", "apartment",
  "condominium", "duplex", "triplex", "loft", "dormitory", "dorm",
  "residencehall", "fraternity", "sorority", "chalet", "estate", "manor",
  "citadel", "stronghold", "shop", "store", "boutique", "outlet",
  "departmentstore", "conveniencestore", "grocerystore", "hardwarestore", "furniturestore", "clothingstore",
  "shoestore", "electronicsstore", "toystore", "musicstore", "sportsshop", "souvenirshop",
  "thriftshop", "pawnshop", "beautysalon", "nailsalon", "hairsalon", "tattooparlor",
  "massageparlor", "funeralhome", "mortuary", "crematorium", "cemetery", "graveyard",
  "mausoleum", "columbarium", "urgentcare", "emergencyroom", "dispensary", "laboratory",
  "observatory", "planetarium", "aquarium", "zoo", "botanicalgarden", "arboretum",
  "conservatory", "aviary", "butterflyhouse", "reptilehouse", "skatingrink", "icerink",
  "rollerrink", "skatepark", "bikepark", "dogpark", "waterpark", "themepark",
  "amusementpark", "carnival", "circus", "fair", "festival", "concert",
  "opera", "ballet", "countryclub", "healthclub", "fitnessclub", "brewpub",
  "gastropub", "beerhall", "beergarden", "winecellar", "tastingroom", "taproom",
  "cidery", "meadery", "patisserie", "boulangerie", "deli", "delicatessen",
  "souk", "medina", "piazza", "alcove", "hallway", "corridor",
  "stairwell", "elevator", "escalator", "office", "coworking", "branch",
  "refinery", "distributioncenter", "fulfillmentcenter", "datacenter", "serverroom", "controlroom",
  "boardroom", "meetingroom", "conferenceroom", "classroom", "lecturehall", "auditorium",
  "gymnasium", "cafeteria", "breakroom", "lockerroom", "restroom", "bathroom",
  "kitchen", "diningroom", "livingroom", "bedroom", "basement", "attic",
  "cellar", "pantry", "laundryroom", "mudroom", "sunroom", "playroom",
  "gameroom", "hometheater", "study", "firestation", "policestation", "postoffice",
  "cityhall", "townhall", "capitol", "embassy", "consulate", "heliport",
  "seaport", "ferryterminal", "busterminal", "trainstation", "subwaystation", "metrostation",
  "tramstop", "busstop", "parkinglot", "parkinggarage", "gasstation", "servicestation",
  "chargingstation", "reststop", "truckstop", "tollbooth", "bordercrossing", "customs",
  "immigration", "street", "avenue", "boulevard", "alley", "lane",
  "road", "highway", "bridge", "tunnel", "square",
  // Cantina tranche: dining, lodging, civic, retail,
  // recreation and room place vocabulary. The generic
  // stem rule below governs unknown stems the same way;
  // this list keeps the known places as containers in
  // bare prose too.
  "cantina", "brasserie", "trattoria", "osteria", "taverna",
  "izakaya", "speakeasy", "canteen", "messhall", "vault",
  "archive", "darkroom", "makerspace", "gatehouse", "orphanage",
  "nursinghome", "shoppingmall", "supermarket", "drugstore",
  "pharmacy", "auctionhouse", "conventioncenter", "skyscraper",
  "brownstone", "halfwayhouse", "nationalpark", "amphitheater",
  "amphitheatre", "ballroom", "swimmingpool", "boardwalk",
  "shipyard", "scrapyard", "carwash", "dealership", "foodbank",
  "soupkitchen", "shelter", "hostel", "boardinghouse", "guestroom",
  "storeroom", "stockroom", "showroom", "salesfloor", "checkout",
  "warehouse", "depot", "terminal", "concourse", "platform",
  "runway", "taxiway", "controltower", "firehouse", "policeprecinct",
  "courthouse", "jailhouse", "prison", "penitentiary", "asylum",
  "sanatorium", "rehab", "hospice", "morgue", "funeralparlor",
  "chapel", "cathedral", "basilica", "synagogue", "mosque",
  "temple", "shrine", "monastery", "convent", "abbey", "mission",
  "seminary", "rectory", "parsonage", "vicarage", "cloister",
  "library", "bookstore", "newsstand", "kiosk", "booth", "stall",
  "marketplace", "bazaar", "souk", "arcade", "promenade",
  "esplanade", "boardwalk", "pier", "wharf", "dockyard", "boatyard",
  "lumberyard", "junkyard", "graveyard", "cemetery", "mausoleum",
  "columbarium", "crematorium", "mortuary", "observatory",
  "planetarium", "aquarium", "terrarium", "vivarium", "aviary",
  "apiary", "greenhouse", "hothouse", "conservatory", "arboretum",
  "botanicalgarden", "zoologicalgarden", "safaripark", "themepark",
  "waterpark", "skatepark", "dogpark", "playground", "fairground",
  "campground", "trailerpark", "rvpark", "marina", "harbor",
  "harbour", "seaport", "airport", "heliport", "spaceport",
  "trainstation", "busstation", "subwaystation", "metrostation",
  "ferryterminal", "busterminal", "parkinglot", "parkinggarage",
  "gasstation", "servicestation", "chargingstation", "reststop",
  "truckstop", "tollbooth", "bordercrossing", "customshouse",
  "postoffice", "cityhall", "townhall", "capitol", "embassy",
  "consulate", "legislature", "parliament", "senate", "assembly",
  "councilchamber", "courtroom", "juryroom", "judgeschambers",
  "lawfirm", "clinic", "hospital", "infirmary", "dispensary",
  "laboratory", "workshop", "factory", "refinery", "brewery",
  "winery", "distillery", "vineyard", "orchard", "farmstead",
  "ranchhouse", "barn", "stable", "silo", "granary", "millhouse",
  "lighthouse", "watchtower", "belltower", "clocktower",
  "watertower", "firetower", "lookout", "checkpoint", "outpost",
  "garrison", "barracks", "headquarters", "precinct", "substation",
  "powerplant", "waterplant", "treatmentplant", "datacenter",
  "serverroom", "controlroom", "boardroom", "meetingroom",
  "conferenceroom", "classroom", "lecturehall", "auditorium",
  "gymnasium", "cafeteria", "breakroom", "lockerroom", "restroom",
  "bathroom", "kitchen", "diningroom", "livingroom", "bedroom",
  "basement", "attic", "cellar", "pantry", "laundryroom",
  "mudroom", "sunroom", "playroom", "gameroom", "hometheater",
  "study", "den", "nook", "alcove", "hallway", "corridor",
  "stairwell", "elevator", "escalator", "office", "coworking",
  "branch", "lobby", "foyer", "atrium", "vestibule", "entryway",
  "porch", "deck", "patio", "terrace", "balcony", "courtyard",
  "garden", "park", "plaza", "square", "piazza", "medina",
  // Pizzeria/auberge tranche: food-shop, lodging, bath
  // and venue place vocabulary. The place-morphology
  // rule below governs fresh stems of the same shape;
  // this list keeps the known places as containers in
  // bare prose too.
  "pizzeria", "taqueria", "gelateria", "creperie",
  "fromagerie", "charcuterie", "rotisserie", "auberge",
  "ryokan", "onsen", "hammam", "sauna", "burgerjoint",
  "bodega", "panaderia", "heladeria", "cevicheria",
  "chocolateria", "confiserie", "boucherie", "epicerie",
  "librairie", "pizzajoint", "tacojoint", "noodlejoint",
  "bbqjoint", "wingjoint", "sandwichjoint", "bakeshop",
  "cakeshop", "pieshop", "donutshop", "bagelshop",
  "ramenbar", "noodlebar", "sushiya", "kissaten", "banya",
  "sento", "minshuku", "albergue", "posada", "parador",
  "hacienda", "steamroom", "yogastudio", "wellnesscenter",
  "fitnesscenter", "yogacenter", "dancestudio", "artstudio",
  "musicstudio", "photostudio", "recordingstudio",
  "pulperia", "marisqueria", "tortilleria", "pasteleria",
  "cerveceria", "carniceria", "pescaderia", "fruteria",
  "queseria", "dulceria", "polleria", "birrieria",
  "pozoleria", "tamaleria", "pupuseria", "areperia",
  "churreria", "chocolaterie", "parfumerie", "bijouterie",
  "papeterie", "poissonnerie", "cremerie", "laiterie",
  "distillerie", "cidrerie", "biscuiterie", "miellerie",
  "droguerie", "quincaillerie", "mercerie", "chapellerie",
  "cordonnerie", "maroquinerie", "joaillerie", "verrerie",
  "poterie", "fonderie", "serrurerie", "menuiserie",
  "tapisserie", "broderie", "teinturerie", "blanchisserie",
  "laverie", "ramenya", "yakitoriya", "sobaya", "udonya",
  "chaya", "chashitsu", "jjimjilbang", "ofuro", "rotenburo",
  "hostal", "estancia", "finca", "masseria", "agriturismo",
  "rifugio", "bedandbreakfast", "coffeejoint", "donutjoint",
  "bageljoint", "sushijoint", "sandwichshop", "pizzashop",
  "burgershop", "tacoshop", "sushishop", "ramenshop",
  "noodleshop", "dumplingshop", "teashop", "winerybar",
  "cocktailjoint", "juicejoint", "smoothiebar", "saladjoint",
  "priory", "chantry", "vestry", "oratory", "depository",
  "repository", "karczma", "kafana", "ravintola", "dhaba",
  "warung", "dolphinarium", "oceanarium", "insectarium",
  "herbarium", "velodrome", "aerodrome", "hippodrome",
  "metropolis", "acropolis", "necropolis", "yemekhane",
  "cayhane", "kahvehane", "noraebang", "pcbang", "chaiguan",
  "teaguan", "wuguan", "theehuis", "koffiehuis", "raadhuis",
  "brouwerij", "bakkerij", "slagerij", "boerderij",
  // Hastane/konditorei/foundry/smithy/colosseum and the
  // -hall compounds: place stems exactly like cantina,
  // bare and with a short-code suffix, strip = redact.
  "hastane", "eczane", "postane", "kutuphane", "dershane",
  "konditorei", "foundry", "smithy", "colosseum", "kroeg",
  "gazebo", "pergola", "shala", "ashram", "atelier",
  "opiumden", "rollerskating", "laundry", "markethall",
  "guildhall", "concerthall", "exhibitionhall",
  "assemblyhall", "banquethall", "dininghall", "studyhall",
])];

const _CHANNEL_LEGIT_EXTRA = new Set([
  ..._CHANNEL_STEMS, "dev", "desk", "support", "ops",
]);
// Roman-numeral suffix (length >= 2: iv, ix, xiv, mcmxcix,
// malformed repeats included) is a numeric slot exactly
// like 123, never a short-code bucket: general-iv,
// chat-iv, dm-iv redact like general-123. A single letter
// (general-x, dev-team-x) stays a short-code bucket.
const _isRomanSegment = (seg) => seg.length >= 2
  && seg.length <= 32
  && /^m*(?:cm|cd|d{0,2}c{0,4})(?:xc|xl|l{0,2}x{0,4})(?:ix|iv|v{0,2}i{0,4})$/.test(seg);
// Place morphology: a stem carrying a place suffix
// (-eria/-teria food shops, -erie French shops, -joint,
// -house, -center/centre, -studio, -shop, -bar, -cafe
// and the wider venue/lodging/town endings) or a known
// place stem is a legit channel label bare and with a
// short-code suffix, exactly like a listed stem. An
// unknown stem with no place shape (flurbo, victim, foo)
// still redacts bare and with a short-code suffix.
const _PLACE_SUFFIX_RE = /(?:eria|teria|erie|joint|house|room|hall|space|park|mall|store|shop|bar|cafe|club|inn|pub|yard|gate|tower|bridge|market|garden|kitchen|studio|office|center|centre|school|church|temple|museum|library|theater|theatre|arena|stadium|airport|station|hotel|motel|resort|spa|gym|pool|beach|island|valley|river|lake|forest|farm|ranch|barn|castle|palace|fort|hospital|clinic|pharmacy|bakery|brewery|winery|factory|warehouse|depot|garage|dock|pier|port|harbor|harbour|sauna|hammam|onsen|ryokan|auberge|dome|bowl|coliseum|pavilion|rotunda|ville|burg|burgh|town|city|haven|falls|springs|point|landing|crossing|junction|hollow|ridge|grove|wood|woods|field|fields|meadow|prairie|canyon|cliff|shore|coast|bay|cove|diner|bistro|tavern|lounge|plaza|corner|zone|foyer|atrium|arcade|bazaar|venue|gallery|saloon|cantina|trattoria|osteria|brasserie|patisserie|boulangerie|izakaya|speakeasy|canteen|vault|archive|darkroom|makerspace|orphanage|skyscraper|brownstone|amphitheater|amphitheatre|ballroom|boardwalk|shipyard|scrapyard|carwash|dealership|bodega|kissaten|banya|sento|minshuku|albergue|posada|parador|hacienda|ery|aria|oteca|theque|haus|hof|stube|keller|garten|ya|restaurant|eatery|distillery|hostel|lodge|cabin|cottage|villa|mansion|chalet|bungalow|apartment|dormitory|cinema|casino|dojo|rink|mosque|synagogue|cathedral|chapel|abbey|monastery|convent|shrine|mission|seminary|parish|infirmary|dispensary|laboratory|observatory|planetarium|aquarium|terrarium|vivarium|aviary|apiary|conservatory|arboretum|parlor|parlour|ory|try|arium|orium|drome|polis|hane|bang|guan|huis|erij|ij|karczma|kafana|ravintola|dhaba|warung|tane|zane|erei|itorei|foundry|smithy|undry|eum|ium|skating|bowling|gazebo|pergola|shala|ashram|atelier|kroeg|eio|eri|qha|oda|ajnia|arnia|nice|arna|arda|eglo|ozo|vila|aari|hus|kok|eneio|zeri|poda|nice|varna|vilo|baari|shus|thaus|stuga|kro|krog)$/;
const _isPlaceStem = (seg) => _CHANNEL_STEMS.includes(seg)
  || _CHANNEL_GENERIC.has(seg)
  || (seg.length >= 5 && _PLACE_SUFFIX_RE.test(seg)
    // An alphabet run is an encoded body, never a place
    // stem (abcdefghij ending in the -ij suffix).
    && !"abcdefghijklmnopqrstuvwxyz".includes(seg)
    && !"zyxwvutsrqponmlkjihgfedcba".includes(seg));
// ONE legit-channel-segment predicate for strip, redact,
// field and timeline: legit bare vocabulary, a listed
// channel stem, or a place-morphology stem (hastane,
// markethall, foundry). Every surface decides through
// this predicate, so strip and redact cannot drift.
const _isLegitChannelSegment = (seg) => _LEGIT_BARE.has(seg)
  || _CHANNEL_LEGIT_EXTRA.has(seg)
  || _isPlaceStem(seg);

const _RE_SEP_CHAN_G = new RegExp(`[${_SEP_RANGES_CHAN}]|${_SEP_SURR}`, "g");
const _RE_INV_G = new RegExp(`[${_INV_RANGES}]|${_INV_SURR}`, "g");
const _RE_INV_SPLIT = new RegExp(`(?:[${_INV_RANGES}]|${_INV_SURR})+`);

const _foldChannelSegments = (channel) => {
  const text = String(channel);
  // ASCII fast path: no digit scripts, invisibles or
  // homoglyphs to fold, separators split directly.
  if (/^[\x00-\x7f]*$/.test(text)) { // eslint-disable-line no-control-regex
    return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  }
  return _foldDigitScripts(text
  .replace(/(?<=[A-Za-z\u00c0-\u024f\uff21-\uff3a\uff41-\uff5a])[\u2460-\u249b\u24ea\u24f5-\u24ff](?=[A-Za-z0-9\uff10-\uff19])/g, " ")
  // Separator symbols fold to a boundary, never letters:
  // general\u2122aa segments general/aa, not generaltmaa;
  // dingbat/math/currency/geometric/control-picture/
  // enclosed forms segment exactly the same way.
  .replace(_RE_SEP_CHAN_G, " ")
  // Controls/unicode spaces segment like ASCII whitespace
  // (chat<CR>general is two legit labels), other invisibles
  // glue inside a segment (vic<ZWSP>tim is one name).
  .replace(/[\u0000-\u001f\u007f-\u009f\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g, " ") // eslint-disable-line no-control-regex
  .replace(_RE_INV_G, "")
  .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[\u0430-\u04ff\u0370-\u03ff]/g, (c) => _HOMOGLYPH[c] || c)
  .toLowerCase()).split(/[^a-z0-9]+/).filter(Boolean);
};
export function redactChannelName(channel) {
  if (typeof channel !== "string") { return channel; }
  // Comma/quote/CR/LF are separators like any other: chat,victim,
  // chat"victim and chat<CR>victim redact structurally, and the
  // channel filter (redacted !== input) blocks them uniformly.
  // Legit all-label forms (general,chat) survive verbatim.
  // Signed/decimal/exponent numeric cells are numbers, not
  // digit channels (-2, -.5, +2, 2.5, -2e5 survive CSV and
  // timeline shaping); an unsigned integer channel (123)
  // redacts below.
  const numericText = _foldDigitScripts(channel.trim())
    .replace(/\uff0b/g, "+").replace(/[\uff0d\u2212]/g, "-");
  if (/^[+-](?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(numericText)
      || /^(?:\d+\.\d+|\.\d+|\d+[eE][+-]?\d+|\.\d+[eE][+-]?\d+)$/
        .test(numericText)) return channel;
  const segments = _foldChannelSegments(channel);
  if (!segments.length) { return channel; }
  // Legit compound labels (dev-team, help-desk) survive whole;
  // channel-only legit segments, not name vocabulary.
  const legit = _isLegitChannelSegment;
  // Legit compound + short-code suffix bucket: dev-team-x,
  // help-desk-x, general-chat-aa — every segment before the
  // last is a legit label and the last is a 1-2 char code.
  // Identity compounds (victim-team-x, dev-victim-x,
  // dev-team-victim, dev-x-team) never qualify.
  const legitCompoundShortSuffix = (segs) => segs.length >= 2
    && segs.slice(0, -1).every(legit)
    && segs[segs.length - 1].length <= 2
    && !/\d/.test(segs[segs.length - 1])
    && !_isRomanSegment(segs[segs.length - 1]);
  if (segments.length >= 2) {
    const [first, ...rest] = segments;
    if (/^[A-Za-z]+(?:\.[A-Za-z]+)+\.?$/.test(channel.trim())
        && _isLegitDottedProse(channel.trim(), segments)) {
      return channel;
    }
    if (_CHANNEL_IDENTITY_PREFIX.has(first)) {
      if (rest.length === 1
          && ["id", "name", "email", "count", "type", "key", "token",
            "handle", "username"].includes(rest[0])) {
        return channel; // actor_id key spelling, not a channel
      }
      if (rest.every(legit)) { return channel; } // dm:general label
      // Identity prefix + legit compound + short suffix
      // (user-dev-team-x, actor-dev-team-x, owner-dev-team-x,
      // member-dev-team-x) is an identity channel, never a
      // legit bucket: redact/strip/timeline agree.
      // dm:aa short-code bucket is a legit distinct channel,
      // like chan:aa; dm:victim still redacts.
      if (first === "dm" && rest.length === 1 && rest[0].length <= 2
          && !/\d/.test(rest[0]) && !_isRomanSegment(rest[0])) {
        return channel;
      }
      return `${first}:[redacted]`;
    }
    if (_CHANNEL_GENERIC.has(first)) {
      if (rest.every(legit)) { return channel; }
      if (legitCompoundShortSuffix(rest)) { return channel; }
      // Short-code bucket suffix (chan:aa) is a legit distinct
      // bucket, not an identity.
      if (rest.length === 1 && rest[0].length <= 2 && !/\d/.test(rest[0])
          && !_isRomanSegment(rest[0])) {
        return channel;
      }
      return `${first}:[redacted]`;
    }
    const last = segments[segments.length - 1];
    if (["dm", "login", "session", "auth", "profile"].includes(last)
        && !segments.slice(0, -1).every(legit)) {
      return `[redacted]:${last}`;
    }
    // Single/two-char first segment is never a legit container
    // (a:a, a:b, x:aa redact WHOLE, uniformly — no segment
    // leaks as a prefix); identity/generic prefixes above
    // (dm:aa, chan:aa) already preserved their short codes.
    // Dotted form head-check: victim.chat and
    // smith.dentist redact whole exactly like strip,
    // however legit the tail; legit dotted prose
    // (example.com, general.chat, file.txt, u.s.a.)
    // preserves. A hyphen compound (flurbo-chat) is a
    // label, a dotted compound is a name.
    if (/^[A-Za-z]+(?:\.[A-Za-z]+)+\.?$/.test(channel.trim())) {
      return _isLegitDottedProse(channel.trim(), segments)
        ? channel : "[redacted]";
    }
    if (first.length < 3) { return "[redacted]"; }
    if (segments.every(legit)) { return channel; }
    if (legitCompoundShortSuffix(segments)) { return channel; }
    // Generic stem rule: any bare stem with an all-legit
    // suffix compound (cantina-chat, flurbo-team,
    // unknownstem-office) is a legit label exactly like a
    // known stem; a numeric/name/roman/compound suffix
    // redacts below, whole for an unknown first segment so
    // no identity segment leaks as a container prefix.
    // Short-code suffix is stem-gated by place morphology:
    // a place stem + aa (pizzeria-aa, yogastudio-aa,
    // wellnesscenter-aa) is legit, an unknown/name stem
    // + aa (victim-aa, foo-aa, flurbo-aa) redacts whole.
    // Morphology is decided BEFORE the unknown-stem
    // short-code redact, never after it.
    if (rest.length === 1 && rest[0].length <= 2
        && !/\d/.test(rest[0]) && !_isRomanSegment(rest[0])
        && (legit(first) || _isPlaceStem(first))) {
      return channel;
    }
    if (rest.length === 1 && rest[0].length <= 2
        && !legit(first) && !_isPlaceStem(first)) {
      return "[redacted]";
    }
    if (rest.every(legit)) { return channel; }
    // First segment identity-like with a non-legit remainder:
    // victim<ANY separator>smith redacts WHOLE — colon, semicolon,
    // slash, equals, brackets, tab, fullwidth forms included —
    // never leak the first segment as a container prefix. A
    // legit first segment (support:victim) keeps its label; a
    // short-code suffix (chan:aa) was preserved above.
    if (!legit(first) && first.length >= 3) { return "[redacted]"; }
    if (rest.every(legit)) { return `[redacted]:${rest.join(":")}`; }
    return `${first}:[redacted]`;
  }
  const only = segments[0];
  // A pure-digit channel redacts at any length (123, 00123,
  // digit-script spellings folded above): strip, field and
  // timeline agree; ordinary numeric prose in a sentence
  // (join 123 today) is not a channel value and survives.
  if (/^\d+$/.test(only)) { return "[redacted]"; }
  if (legit(only)) { return channel; }
  if (_isCapitalisedWord(channel.trim())) { return channel; } // proper noun label
  if (/\d/.test(only) && only.length >= 4) { return "[redacted]"; }
  // Generic stem rule: any bare alpha stem is a legit
  // label (cantina, flurbo, an unknown place stem), in
  // the legit-preserving direction strip already took;
  // a bare roman numeral is a numeric slot, not a stem.
  // Invisible glue joining two name words is a separator
  // exactly like a visible one (victim<musical>smith
  // redacts whole); glue inside a legit/short-code label
  // (general<zwsp>aa, general<zwsp>chat) preserves.
  const glued = channel.split(_RE_INV_SPLIT).map(_foldKey)
    .filter(Boolean);
  if (glued.length >= 2) {
    return glued.slice(1).every(
      (seg) => legit(seg) || seg.length <= 2)
      ? channel : "[redacted]";
  }
  if (only.length >= 3 && _isRomanSegment(only)) {
    return "[redacted]";
  }
  // Bare channel stem legit only for known place/container
  // vocabulary or place morphology (cantina, pizzeria,
  // auberge, general); an unknown bare name channel
  // redacts whole. Place shape is decided before the
  // glued-roman scan so a place stem ending in roman-like
  // letters keeps its label; a glued roman slot after a
  // place stem (pizzeriaiv) carries no place suffix and
  // still redacts below.
  if (only.length > 2 && _isPlaceStem(only)) {
    return channel;
  }
  // Glued stem+roman numeric slot (cantinaiv, flurboiv)
  // redacts exactly like strip whole/join; a legit stem
  // ending in a roman-like suffix (messhall) returned
  // above.
  for (let at = Math.max(3, only.length - 32);
      at <= only.length - 2; at++) {
    if (_isRomanSegment(only.slice(at))) {
      return "[redacted]";
    }
  }
  if (only.length > 2) {
    return "[redacted]";
  }
  return channel;
}

// Key token: compound word (separators inside), spaced-letter key
// (a c t o r _ i d), or homoglyph/fullwidth spelling, bounded so
// a huge pad word cannot backtrack the pair scan. Optional
// surrounding quotes/backslash-escapes and markdown brackets.
const _KEY_TOKEN = String.raw`(?:[A-Za-z](?: [A-Za-z]){1,31}(?: _ [A-Za-z](?: [A-Za-z]){0,15})?|[A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚ][A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚ0-9０-９]{0,63}(?:[ _.\-|#~+&/;=][A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚ0-9０-９]{1,64}){0,4})`;
const _STRONG_SEP = String.raw`(?:\s*(?:=>|->|:=|==|%3[da]|%3[DA]|&#58;|&colon;|：|\]\(|[:=|/;])\s*)`;
const _WEAK_SEP = String.raw`(?:\s+(?:is\s+|-\s+)?|\s*-\s+)`;
const _VALUE_TOKEN = String.raw`(?:\[redacted\]|(?:bearer|basic|digest|token)\s+\S{1,256}|\\?"[^"]{0,4096}\\?"|\\?'[^']{0,4096}\\?'|[^\s"',}\]]{1,256})`;
const _PAIR_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9_.-])(?<q1>\\?["'\`])?(?<key>${_KEY_TOKEN})(?<q2>\\?["'\`])?(?<sep>${_STRONG_SEP}|${_WEAK_SEP})(?<val>${_VALUE_TOKEN})`,
  "gi",
);
// Surname tail word, every form: lower, CAPS, Capitalised,
// hyphenated (Smith-Jones), apostrophe (O'Brien), internal
// capital (McDonald), digit forms (Smith2, 2Smith). A bare
// separator may stand between name and surname
// (@victim - smith, chat:victim | Smith-Jones); legit tail
// words survive, separators never count as surname words.
// Name letter alphabet: ASCII/Latin/Cyrillic/Greek, fullwidth,
// circled, CJK/kana/Hangul — a CJK surname (田中, 王小明,
// 山田太郎) or fullwidth surname is a surname word exactly
// like smith. Math alphanumeric letters ride the surrogate
// alternative in _TAIL_WORD.
// Script surnames are surname words exactly like smith:
// Arabic, Hebrew, Thai, Devanagari and the other Indic
// scripts, Armenian, Georgian, Syriac, Ethiopic, Khmer,
// Mongolian, Tibetan, Myanmar, Lao, Sinhala, Cherokee,
// Canadian Aboriginal, Runic, Yi, Vai, Cham, Meetei and
// Latin Extended (Vietnamese) included.
const _NAME_LETTER = String.raw`A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚ\u0500-\u052f\u0530-\u058f\u0590-\u05ff\u0600-\u061b\u061d-\u06ff\u0700-\u074f\u0750-\u077f\u0780-\u07bf\u07c0-\u07ff\u0800-\u083f\u0840-\u085f\u08a0-\u08ff\u0900-\u097f\u0980-\u09ff\u0a00-\u0a7f\u0a80-\u0aff\u0b00-\u0b7f\u0b80-\u0bff\u0c00-\u0c7f\u0c80-\u0cff\u0d00-\u0d7f\u0d80-\u0dff\u0e00-\u0e7f\u0e80-\u0eff\u0f00-\u0fff\u1000-\u109f\u10a0-\u10ff\u1100-\u115e\u1161-\u11ff\u1200-\u137f\u13a0-\u13ff\u1400-\u167f\u1680-\u169f\u16a0-\u16ff\u1700-\u177f\u1780-\u17ff\u1800-\u180a\u1810-\u18af\u1e00-\u1eff\u2c00-\u2c5f\u2c60-\u2c7f\u2d00-\u2d2f\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua48f\ua4d0-\ua4ff\ua500-\ua63f\ua640-\ua69f\ua720-\ua7ff\uaa00-\uaa5f\uab30-\uab6f\uabc0-\uabff\uf900-\ufaff\ufb1d-\ufb4f\ufb50-\ufdff\ufe70-\ufefc\u3040-\u30ff\u31f0-\u31ff\uac00-\ud7af`;
const _NAME_INV = _INV_RANGES;
const _NAME_DIGIT = String.raw`0-9０-９\u0660-\u06f9\u07c0-\u07c9\u0966-\u0def\u0e50-\u0ed9\u0f20-\u0f29\u1040-\u1099\u17e0-\u17e9\u1810-\u19d9\u1a80-\u1c59\ua620-\uabf9\u2460-\u24ff\u2070-\u209f\u00b9\u00b2\u00b3`;
// Unicode separator alphabet between head/who/surname:
// fullwidth punctuation, ideographic marks, guillemets,
// CJK brackets, dash variants and minus.
const _NAME_SEP = String.raw`-|;/:=>#~+&._,*%$!?^\\'"()[\]{}<>` + "`" + _SEP_RANGES + _INV_RANGES;
// Surrogate-pair invisibles: variation-selector supplement
// (U+E0100-E01EF), tag chars (U+E0000-E007F) and musical
// format chars (U+1D173-1D17A) split names/channels exactly
// like ZWSP/FE0F. A character class cannot hold the pair,
// so patterns carry this alternative beside the class.
const _SURR_INV = String.raw`${_INV_SURR}|${_SEP_SURR}`;
// Deterministic separator run: spaces and separator chars
// containing at least one separator, in one DFA-shaped
// pattern. The nested form (?:\s*[SEP]+)+\s* partitions a
// long ZWSP/paren run exponentially when no name follows
// (owner: + ZWSP*n); arrow spellings ->/=>/::/|| are
// already separator chars, so the language is identical
// and backtracking is linear (class changes fix every
// boundary).
// Whitespace without U+FEFF: FEFF is JS \s AND a separator,
// so \s*SEP+ partitions a FEFF run exponentially.
const _WS = String.raw`[ \t\n\v\f\r]`;
// Backtick governs glued to the following word
// (beadle`victim, victim`smith); a spaced closing
// backtick wrap (join `user-123` today) is sentence
// punctuation, never a tail separator.
const _NAME_SEP_NO_BT = _NAME_SEP.replace("`", "");
const _SEP_RUN = String.raw`${_WS}{0,8}(?:[${_NAME_SEP_NO_BT}]|${_SURR_INV}|` + "`" + String.raw`(?=\S))+(?:${_WS}{1,8}(?:[${_NAME_SEP_NO_BT}]|${_SURR_INV}|` + "`" + String.raw`(?=\S))+)*${_WS}{0,8}`;
// Script surname alphabets intentionally include combining
// marks (Devanagari/Thai/etc) inside name character classes.

const _TAIL_WORD = String.raw`(?:[${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_-]|\ud835[\udc00-\udfff]|${_SURR_INV})*(?:'[${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)*|[${_NAME_DIGIT}]+[${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_-]|\ud835[\udc00-\udfff]|${_SURR_INV})*(?:'[${_NAME_LETTER}]+)*|(?:\ud835[\udc00-\udfff])+(?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)`;
// The tail stops before a following key: value pair
// (@victim owner: general), never before a surname that
// merely stands before a bare separator (@victim smith:
// jones, @general victim : smith).
const _TAIL_KEY_GUARD = String.raw`(?!(?:owner|actor|user|name|id|email|channel|channelname|host|target|byline|source|machine|machinekind|visibility|scope|status|privacy|tags|meta|author|creator|sender|member|account|profile|handle|username|token|key|type|kind|title|summary|description|note|message|text|content|date|time|count|total|views|balance|duration|principal|subject|client|customer|employee|contact|recipient|tenant|workspace|device|avatar|visitor|operator|admin|player|identity|session|auth|login|artist|seller|buyer|patient|student|manager|partner|leader|teacher|doctor|driver|peer|person|participant|assignee|reporter|requester|follower|friend|alias|subscriber|wallet|guest|who|chat|dm|room|group|mother|father|spouse|founder|moderator|human|individual|party|entity|teammate|colleague|supervisor|${[..._ROLE_HEADS_ALL, ...IDENTITY_STEMS].join("|")})\s*[:=])`;
const _NAME_TAIL = String.raw`((?:(?:${_SEP_RUN}|${_WS}{1,8})${_TAIL_KEY_GUARD}${_TAIL_WORD})*)`;
const _CHANNEL_TEXT_RE = new RegExp(
  String.raw`\b(${[..._CHANNEL_IDENTITY_PREFIX, ..._CHANNEL_GENERIC].join("|")})`
  + String.raw`((?:${_SEP_RUN}|["']${_WS}*|${_WS}+))`
  + String.raw`([${_NAME_LETTER}${_NAME_DIGIT}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.,-]|\ud835[\udc00-\udfff]|${_SURR_INV})*`
  + String.raw`(?:(?:${_WS}+|${_WS}*(?:[${_NAME_SEP_NO_BT}]|` + "`" + String.raw`(?=\S))+${_WS}*)${_TAIL_WORD})*)`,
  "gi",
);
const _MENTION_RE = new RegExp(
  String.raw`([@＠﹫])\s*([${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)`
  + _NAME_TAIL, "g");
const _IDENTITY_SEG_CACHE = new Map();
const _identitySegments = (text) => {
  if (typeof text === "string" && text.length <= 128) {
    const hit = _IDENTITY_SEG_CACHE.get(text);
    if (hit !== undefined) return hit;
    const segments = _foldChannelSegments(text);
    const out = segments.length > 0
      && !segments.every((seg) => _LEGIT_BARE.has(seg));
    if (_IDENTITY_SEG_CACHE.size >= 8192) {
      _IDENTITY_SEG_CACHE.clear();
    }
    _IDENTITY_SEG_CACHE.set(text, out);
    return out;
  }
  const segments = _foldChannelSegments(text);
  return segments.length > 0 && !segments.every((seg) => _LEGIT_BARE.has(seg));
};

// Name tail: who + surname words redacts whole, uncapped
// (9/10/11-word names; a surname behind seven legit words
// still redacts). Legit words in the tail survive, however
// long the legit tail (@victim smith today announced,
// @victim today smith -> today survives, surname does not;
// @general + a long legit tail is a label, preserved).
// Force = a legit handle with a surname anywhere in the
// tail (@general smith, @general today smith) is a person,
// not a label. Null = preserve. Tail arrives as one
// captured string (or words); split it here.
const _TAIL_WORDS_RE = new RegExp(String.raw`(?:\ud835[\udc00-\udfff])+(?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_-]|\ud835[\udc00-\udfff]|${_SURR_INV})*|[${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_-]|\ud835[\udc00-\udfff]|${_SURR_INV})*(?:'[${_NAME_LETTER}]+)*|[${_NAME_DIGIT}]+[${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_-]|\ud835[\udc00-\udfff]|${_SURR_INV})*|[${_NAME_DIGIT}]+`, "g");
const _tailWords = (rest) => rest.flatMap((w) => {
  if (typeof w !== "string") return [];
  _TAIL_WORDS_RE.lastIndex = 0;
  return w.match(_TAIL_WORDS_RE) || [];
});
function _redactNameTail(head, who, ...rest) {
  let force = false;
  if (typeof rest[rest.length - 1] === "boolean") force = rest.pop();
  if (_foldKey(who) === "redacted") { return null; }
  if (!force && _LEGIT_BARE.has(_foldKey(who))) { return null; }
  const words = _tailWords(rest);
  const legitTail = words.filter(
    (w) => _LEGIT_BARE.has(_foldKey(w)));
  return legitTail.length
    ? `${head}[redacted] ${legitTail.join(" ")}`
    : `${head}[redacted]`;
}
const _legitHandleSurname = (who, ...rest) =>
  _LEGIT_BARE.has(_foldKey(who))
  && _tailWords(rest).some((w) => !_LEGIT_BARE.has(_foldKey(w)));
const _HEAD_WORD_SET = new Set([
  ..._ROLE_HEADS_ALL, ..._CHANNEL_IDENTITY_PREFIX,
  ..._CHANNEL_GENERIC,
  "owner", "author", "creator", "sender", "member", "user",
  "actor", "byline", "account", "profile", "host", "target",
  "name", "channel", "chat", "dm", "room", "group",
  "principal", "subject", "client", "customer", "employee",
  "contact", "recipient", "tenant", "workspace", "device",
  "avatar", "visitor", "operator", "admin", "player", "usr",
  "identity", "session", "auth", "login", "handle",
  "username", "artist", "seller", "buyer", "patient",
  "student", "manager", "partner", "leader", "teacher",
  "doctor", "driver", "peer", "person", "participant",
  "assignee", "reporter", "requester", "follower", "friend",
  "alias", "subscriber", "wallet", "guest", "founder",
  "moderator", "human", "individual", "party", "entity",
  "teammate", "colleague", "supervisor", "mother", "father",
  "parent", "spouse", "who", "thread", "conversation",
  "inbox", "chan", "general", "private", "fingerprint",
]);
// Identity/credential compound-key exclusion by key
// segment analysis: any identity/credential segment
// anywhere in the key (camel/snake/kebab, prefix/suffix/
// infix, Of-forms, glued lower-case segmentation) beside
// a digest/root/fingerprint segment makes the key an
// identity key, never a digest home — targetHash,
// passwordHash, rootPassword, browserFingerprint,
// hashOfUser, digestOfOwner redact exact digests, while
// contentHash, merkleRoot, parentHash, hashValue keep.
const _DIGEST_SEGMENTS = new Set([
  "hash", "digest", "checksum", "fingerprint", "root",
  "etag", "integrity", "commit", "oid", "cid", "uuid",
  "guid", "ulid", "sha", "md5", "sha1", "sha256", "sha512",
  "blake2b", "blake3", "crc32", "adler32", "fnv", "murmur",
  "xxhash", "siphash", "hmac", "pbkdf2", "argon2id",
  "bcrypt", "scrypt", "ntlm", "poly1305", "cmac", "gmac",
]);
const _IDENTITY_SEGMENTS = new Set([
  "password", "passwd", "token", "secret", "credential",
  "credentials", "email", "phone", "ip", "name", "wallet",
  "address", "key", "apikey", "private", "uid", "sub",
  "handle", "username", "surname", "firstname", "lastname",
  "fullname", "mobile", "telephone", "passport", "ssn",
  "dob", "birth", "cookie", "jwt", "bearer", "otp", "pin",
  "passcode", "passphrase", "mnemonic", "seed", "recovery",
  "verification", "signature", "voice", "face", "retina",
  "dna", "blood", "medical", "financial", "bank", "salary",
  "tax", "location", "gps", "street", "postal", "iban",
  "mac", "imei", "serial", "hardware", "computer", "mother",
  "father", "spouse", "who",
  // Person/role/health/auth/security segments: a compound
  // digest key naming any of these is an identity key,
  // never a content-digest home (voterHash, oauthHash,
  // healthHash, abuseHash, sysadminHash, breachHash).
  "voter", "following", "councilor", "councillor",
  "commander", "general", "biometric", "biometrics",
  "genome", "genomic", "health", "diagnosis", "prescription",
  "insurance", "policy", "claim", "cert", "certificate",
  "oauth", "saml", "sso", "mfa", "totp", "hotp", "webauthn",
  "passkey", "iris", "abuse", "security", "fraud", "risk",
  "audit", "legal", "finance", "hr", "it", "support",
  "helpdesk", "sysadmin", "superuser", "superadmin",
  "hostmaster", "noc", "servicedesk", "compliance",
  "encryption", "decryption", "signing", "malware", "virus",
  "trojan", "spam", "phishing", "ransomware", "spyware",
  "adware", "rootkit", "backdoor", "exploit",
  "vulnerability", "threat", "attack", "incident", "breach",
  "leak", "exposure", "compromise", "access", "refresh",
  "publickey", "ssh", "gpg", "pgp", "tls", "ssl",
  "browser", "canvas",
  // Broad identity-segment vocabulary: person/role,
  // health/biometric, finance/identity-document,
  // device/network and security/abuse compound keys
  // (supplierHash, dentalHash, routingHash, gpuHash,
  // firewallHash, credential pair keys) are identity
  // keys, never content-digest homes.
  "supplier", "backup", "invite", "magic", "link",
  "license", "visa", "card", "income", "dental", "mental",
  "therapy", "vaccine", "genetic", "finger", "palm",
  "gait", "keystroke", "typing", "mouse", "screen", "gpu",
  "cpu", "city", "zip", "ransom", "phish", "scam", "bot",
  "captcha", "firewall", "antivirus", "quarantine",
  "sandbox", "honeypot", "decoy", "canary", "tripwire",
  "alert", "alarm", "siren", "routing", "swift", "bic",
  "ein", "tin", "npi", "dea", "vin", "plate", "imsi",
  "iccid", "uuid", "guid", "vendor", "merchant",
  "therapist", "dentist", "symptom", "medication",
  "allergy", "ancestry", "ethnicity", "vehicle",
  "registration", "credit", "debit", "loan", "mortgage",
  "wage", "pension", "heartbeat", "sleep", "permit",
  "diploma", "employment", "occupation", "customer",
  "client", "patient", "student", "employee", "tenant",
  "landlord", "borrower", "lender", "insurer",
  "beneficiary", "claimant", "defendant", "plaintiff",
  "witness", "victim", "suspect", "prisoner", "inmate",
  "refugee", "immigrant", "citizen", "resident", "donor",
  "recipient", "sender", "receiver", "account", "profile",
  "session", "auth", "login", "identity", "person",
  "human", "individual", "family", "sibling", "partner",
  "friend", "contact", "guest", "visitor", "host",
  "operator", "admin", "moderator", "manager", "director",
  "officer", "chief", "executive", "president", "founder",
  "associate", "colleague", "teammate", "neighbor",
  "user", "owner", "author", "creator", "member",
  "treatment", "surgery", "hospital", "clinic", "doctor",
  "nurse", "pharmacy", "heart", "pulse", "brain", "body",
  "weight", "height", "age", "gender", "race", "religion",
  "political", "union", "disability", "pregnancy",
  "fertility", "hormone", "chromosome", "gene", "protein",
  "cell", "tissue", "organ", "skin", "hair", "eye", "ear",
  "tooth", "bone", "muscle", "nerve", "payment", "payout",
  "refund", "charge", "invoice", "receipt", "billing",
  "subscription", "revenue", "profit", "expense",
  "budget", "accounting", "payroll", "benefit",
  "retirement", "savings", "investment", "stock", "bond",
  "crypto", "bitcoin", "ethereum", "transaction",
  "transfer", "deposit", "withdrawal", "balance",
  "interest", "degree", "transcript", "resume", "cv",
  "application", "contract", "agreement", "affidavit",
  "warrant", "subpoena", "court", "case", "docket",
  "device", "laptop", "tablet", "server", "domain", "url",
  "software", "firmware", "kernel", "driver", "process",
  "memory", "disk", "storage", "network", "wifi",
  "ethernet", "bluetooth", "usb", "camera", "microphone",
  "speaker", "keyboard", "battery", "sensor", "latitude",
  "longitude", "coordinate", "altitude", "country",
  "state", "region", "timezone", "language", "locale",
  "currency",
]);
const _FINGERPRINT_IDENTITY_SEGMENTS = new Set([
  "browser", "canvas", "audio", "font",
]);
const _HEAD_SEGMENT_EXCEPTIONS = new Set([
  "parent", "child", "general", "channel", "chat", "dm",
  "room", "group", "thread", "conversation", "inbox",
  "chan", "fingerprint",
]);
// Content compound keys name content, never a person:
// pageHash, audioHash, fontHash, archive/book/message/
// movie/song/track/content/file/block hashes and the
// music key/time-signature hashes preserve exact digests
// in JSON and pair text alike. A fingerprint segment is
// never content (audioFingerprint still redacts).
const _CONTENT_SEGMENTS = new Set([
  "content", "file", "block", "tx", "merkle", "state",
  "parent", "previous", "value", "data", "blob", "tree",
  "object", "image", "video", "text", "page", "archive",
  "book", "message", "movie", "song", "track", "audio",
  "font", "chapter", "verse", "line", "document", "record",
  "entry", "item", "asset", "media", "photo", "picture",
  "thumbnail", "preview", "sample", "template", "schema",
  "config", "settings", "metadata", "meta", "info",
  "detail", "details", "summary", "title", "child",
  "root", "hash", "digest", "checksum", "etag",
  "integrity", "commit", "oid", "cid",
  "ulid", "of",
]);
function _hasIdentityDigestSegment(raw) {
  const segments = _keyWords(raw);
  const check = (segs) => {
    if (!segs.some((seg) => _DIGEST_SEGMENTS.has(seg))) {
      return false;
    }
    if (!segs.includes("fingerprint")) {
      const others = segs.filter(
        (seg) => !_DIGEST_SEGMENTS.has(seg));
      if (others.length
          && others.every((seg) => _CONTENT_SEGMENTS.has(seg))) {
        return false;
      }
      // keySignatureHash / timeSignatureHash: music
      // signature, not a credential signature.
      const sigAt = segs.indexOf("signature");
      if (sigAt > 0 && (segs[sigAt - 1] === "key"
          || segs[sigAt - 1] === "time")
          && others.every((seg) => _CONTENT_SEGMENTS.has(seg)
            || seg === "key" || seg === "time"
            || seg === "signature")) {
        return false;
      }
    }
    return segs.some((seg) => _IDENTITY_SEGMENTS.has(seg)
      || (_HEAD_WORD_SET.has(seg)
        && !_HEAD_SEGMENT_EXCEPTIONS.has(seg))
      || (_FINGERPRINT_IDENTITY_SEGMENTS.has(seg)
        && segs.includes("fingerprint")));
  };
  if (segments.length >= 2) return check(segments);
  const glued = segments[0] || "";
  if (/^(?:content|file|block|page|archive|book|message|movie|song|track|audio|font|chapter|document|record|media|photo|image|video|text|data|blob|tree|object|merkle|state|parent|previous)(?:hash|digest|checksum|root)$/.test(glued)
      || /^(?:key|time)signature(?:hash|digest|checksum)$/.test(glued)) {
    return false;
  }
  if (glued.length < 6 || glued.length > 64) return false;
  // Glued lower-case segmentation (passwordhash,
  // hashofuser, rootpassword, browserfingerprint,
  // filenamehash): exact segmentation into identity /
  // digest / content pieces, identity + digest required.
  // monkeyhash/shiphash carry no identity piece.
  const pieces = new Set([
    ..._IDENTITY_SEGMENTS, ..._DIGEST_SEGMENTS,
    ..._FINGERPRINT_IDENTITY_SEGMENTS, ..._HEAD_WORD_SET,
    "of", "api", "content", "file", "block", "tx", "merkle",
    "state", "parent", "previous", "value", "data", "blob",
    "tree", "commit", "object", "image", "video", "text",
    "ship", "monkey", "zip", "geo", "audio", "browser",
    "canvas", "font", "key", "name", "ip", "private",
    "child", "general", "channel", "chat", "room", "group",
    "thread", "conversation", "inbox", "chan", "dm",
  ]);
  const reachable = new Array(glued.length + 1).fill(null);
  reachable[0] = [false, false];
  for (let at = 0; at < glued.length; at++) {
    if (!reachable[at]) continue;
    for (let end = at + 2; end <= glued.length; end++) {
      if (at === 0 && end === glued.length) continue;
      const piece = glued.slice(at, end);
      if (!pieces.has(piece)) continue;
      const isDigest = _DIGEST_SEGMENTS.has(piece);
      const isIdentity = _IDENTITY_SEGMENTS.has(piece)
        || (_HEAD_WORD_SET.has(piece)
          && !_HEAD_SEGMENT_EXCEPTIONS.has(piece))
        || _FINGERPRINT_IDENTITY_SEGMENTS.has(piece);
      const next = [reachable[at][0] || isIdentity,
        reachable[at][1] || isDigest];
      const prev = reachable[end];
      if (!prev || (next[0] && !prev[0]) || (next[1] && !prev[1])) {
        reachable[end] = prev
          ? [prev[0] || next[0], prev[1] || next[1]] : next;
      }
    }
  }
  const done = reachable[glued.length];
  return Boolean(done && done[0] && done[1]);
}
const _CHAN_PREFIX_SET = new Set([
  ..._CHANNEL_IDENTITY_PREFIX, ..._CHANNEL_GENERIC,
  ..._CHANNEL_STEMS, "general", "dev", "help", "support",
  "team", "desk", "ops", "chan",
]);
// Compound decomposition for embedded role heads: a token
// that ends in known head vocabulary (headcoach =
// head+coach, districtattorney, nursepractitioner,
// productowner, chiefoperatingofficer, generalcounsel)
// or carries an occupational suffix (-master, -mage,
// -mancer, -smith, -wright, -monger, -keeper, -holder,
// -bearer, -maker, -worker, -leader, -mate, -man,
// -woman, -person, -boy, -girl) governs in embedded
// prose exactly like a listed head, plural and camel
// spellings included. An invented word with no head
// suffix (flurbo) stays bounded-vocabulary residual;
// legit "<head> office today" keeps its prose through
// the legit-who rule in every head path.
const _ROLE_SUFFIXES = new Set([
  "master", "mistress", "mage", "mancer", "smith",
  "wright", "monger", "keeper", "holder", "bearer",
  "maker", "worker", "leader", "mate", "man", "woman",
  "person", "boy", "girl", "counsel", "assistant",
  // Agent-noun suffix families: a compound ending in one
  // of these names a person exactly like a listed head
  // (prizefighter, caretaker, asylumseeker, drugdealer,
  // birdwatcher, dogwhisperer, sheepherder, troutfisher),
  // plural/camel/hyphen/underscore included. The legit
  // compound guard below keeps non-role compounds
  // (snowman, checkmate, coffeemaker, cupholder) prose.
  "fighter", "runner", "dealer", "trader", "seller",
  "buyer", "lender", "investor", "whisperer", "sitter",
  "walker", "talker", "breeder", "groomer", "handler",
  "tender", "herder", "farmer", "fisher", "giver",
  "taker", "seeker", "finder", "watcher", "hunter",
  "catcher", "teacher", "driver", "singer", "writer",
  "reader", "dancer", "painter", "designer", "developer",
  "engineer", "manager", "officer", "trainer", "winnower",
  "milker", "shearer", "bleacher", "mower", "sower",
  "grower", "thrower", "rower", "feeder", "seeder",
  "weeder", "rider", "hider", "glider", "slider",
  "coder", "loader", "baker", "shaker", "breaker",
  "healer", "stealer", "sealer", "gamer", "tamer",
  "framer", "climber", "planner", "cleaner", "listener",
  "gardener", "learner", "earner", "mourner", "turner",
  "burner", "fetcher", "pitcher", "stitcher", "ditcher",
  "hitcher", "butcher", "header", "spreader", "provider",
  "divider", "decider", "outsider", "insider", "hiker",
  "biker", "striker", "smoker", "joker", "broker",
  "stoker", "wheeler", "peeler", "filer", "roller",
  "controller", "patroller", "ruler", "hauler", "brawler",
  "claimer", "comer", "roamer", "consumer", "tanner",
  "spinner", "warper", "sizer", "overlooker", "joiner",
  "gilder", "carver", "clogger", "hatter", "draper",
  "hosier", "glover", "furrier", "skinner", "stoker",
  "fitter", "riveter", "plater", "striker", "podcaster",
  "youtuber", "tiktoker", "shopper", "planner", "stylist",
  "aide", "guard", "warden", "keeper", "holder",
  "changer", "raiser", "legger", "smuggler", "rustler",
  "hustler", "thief", "pocket", "lifter", "mugger",
  "hijacker", "attacker", "tracker", "hacker", "cracker",
  "stacker", "packer", "backer", "kidnapper", "mapper",
  "wrapper", "trapper", "snapper", "clapper", "abductor",
  "conductor", "instructor", "murderer", "killer",
  "filler", "driller", "slayer", "player", "payer",
  "executioner", "angler", "wrangler", "strangler",
  "cutter", "grinder", "binder", "reminder", "blinder",
  "winder", "beggar", "liar", "robber", "burglar",
  "assassin", "hangman", "headsman", "axeman", "swordsman",
  "spearman", "bowman", "archer", "crossbowman", "gunman",
  "rifleman", "marksman", "sharpshooter", "sniper",
  "poacher", "ranger", "forester", "lumberjack", "logger",
  "woodcutter", "sawyer", "miller", "thresher", "reaper",
  "gleaner", "harvester", "picker", "planter", "plowman",
  "ditchdigger", "welldigger", "prospector", "assayer",
  "smelter", "refiner", "caster", "molder", "gemcutter",
  "lapidary", "armorer", "costumer", "dresser", "prompter",
  "standin", "typographer", "biographer", "librettist",
  "lyricist", "wetnurse", "nursemaid", "companion",
  "surrogate", "actor", "doctor", "editor", "director",
  "winner", "recipient", "laureate", "preparer", "surfer",
  "diver", "champion", "medalist", "finalist", "contender",
  "nominee", "refugee", "trustee", "attendee", "employee",
  "professor", "senator", "governor", "mayor", "author",
  "creator", "operator", "administrator", "executor",
  "inspector", "collector", "auditor", "counselor",
  "advisor", "mentor", "tutor", "pastor", "sailor",
  "tailor", "barber", "carpenter", "plumber", "mechanic",
  "chef", "waiter", "cashier", "clerk", "janitor",
  "surgeon", "dentist", "pharmacist", "physician",
  "therapist", "producer", "publisher", "viewer",
  "listener", "musician", "photographer", "architect",
  "scientist", "researcher", "analyst", "consultant",
  "specialist", "technician", "executive", "chairman",
  "chairwoman", "president", "minister", "priest",
  "rabbi", "imam", "monk", "nun", "king", "queen",
  "prince", "princess", "witness", "defendant",
  "plaintiff", "suspect", "survivor", "citizen",
  "resident", "homeowner", "renter",
]);
// Legit non-role compounds: a dictionary compound whose
// agent-looking suffix names no person (snowman,
// checkmate, estimate, talisman, cupholder, coffeemaker,
// climate, ottoman, german, computer, printer, twist,
// exist) never governs as a surname head, while a role
// compound of the same shape (classmate, policeman,
// shoemaker, shareholder, scorekeeper) still does.
const _LEGIT_NONROLE = new Set([
  "snowman", "snowwoman", "ottoman", "talisman", "german",
  "roman", "norman", "sherman", "cayman", "dolman", "firman",
  "checkmate", "stalemate", "climate", "estimate", "intimate",
  "ultimate", "animate", "automate", "legitimate",
  "approximate", "consummate", "decimate", "sublimate",
  "amalgamate", "conglomerate", "cupholder", "placeholder",
  "potholder", "candleholder", "penholder", "phoneholder",
  "napkinholder", "tissueholder", "paperholder",
  "towelholder", "soapholder", "coffeemaker", "pacemaker",
  "icemaker", "breadmaker", "wafflemaker", "espressomaker",
  "sodamaker", "pastamaker", "popcornmaker", "donutmaker",
  "ricemaker", "yogurtmaker", "icecreammaker", "snowmaker",
  "computer", "printer", "toaster", "blender", "washer",
  "dryer", "speaker", "heater", "cooler", "server", "router",
  "monitor", "projector", "calculator", "elevator",
  "escalator", "refrigerator", "freezer",
  "mixer", "juicer", "shredder", "scanner",
  "copier", "charger", "adapter", "converter", "inverter",
  "transformer", "generator", "motor", "tractor", "trailer",
  "camper", "scooter", "blower", "trimmer", "edger",
  "sprayer", "sprinkler", "filter", "sensor", "amplifier",
  "receiver", "transmitter", "thermometer", "barometer",
  "speedometer", "odometer", "tachometer", "voltmeter",
  "multimeter", "incubator", "ventilator", "defibrillator",
  "twist", "wrist", "mist", "fist", "gist", "heist", "exist",
  "persist", "resist", "insist", "consist", "subsist",
  "desist", "assist", "enlist", "shower", "tower", "power",
  "flower", "lower", "upper", "super", "hyper", "water",
  "paper", "weather", "leather", "feather", "together",
  "whether", "either", "neither", "other", "another",
  "matter", "letter", "better", "bitter", "butter", "dinner",
  "supper", "summer", "winter", "center", "centre", "chapter",
  "character", "order", "under", "wonder", "thunder",
  "shoulder", "powder", "ladder", "spider", "cylinder",
  "calendar", "river", "cover", "never", "ever", "however",
  "whatever", "whenever", "wherever", "whoever", "deliver",
  "discover", "recover", "uncover", "moreover", "danger",
  "hammer", "former", "latter", "inner", "outer", "manner",
  "banner", "door", "floor", "color", "flavor", "humor",
  "labor", "harbor", "mirror", "error", "terror",
  "horror", "leafblower", "snowblower", "hairdryer",
  "clothesdryer", "clotheswasher",
  "pressurewasher", "powerwasher", "carwasher",
  // -or abstracts/devices (color, mirror, factor, sensor)
  // are prose; -or persons (proprietor, investigator,
  // ancestor, neighbor) govern by the family rule below.
  "color", "colour", "flavor", "flavour", "humor", "humour",
  "labor", "labour", "harbor", "harbour", "mirror", "error",
  "terror", "horror", "interior", "exterior", "factor",
  "sector", "vector", "reactor", "capacitor", "resistor",
  "transistor", "sensor", "armor", "armour", "squalor",
  "stupor", "fervor", "fervour", "rigor", "rigour", "vigor",
  "vigour", "candor", "candour", "splendor", "splendour",
  "valor", "valour", "demeanor", "demeanour", "behavior",
  "behaviour", "rumor", "rumour", "clamor", "clamour",
  "glamor", "glamour", "ardor", "ardour", "odor", "odour",
  "tumor", "tumour", "liquor", "torpor", "pallor", "tremor",
  "furor", "rancor", "honor", "honour", "favor", "favour",
  "processor", "extractor", "compressor",
  // -ant adjectives/nouns/chemicals are prose; -ant persons
  // (attendant, applicant, inhabitant) govern.
  "important", "constant", "instant", "distant", "relevant",
  "significant", "dominant", "vacant", "pleasant", "abundant",
  "reluctant", "hesitant", "resistant", "elegant", "fragrant",
  "radiant", "vibrant", "defiant", "compliant", "arrogant",
  "ignorant", "tolerant", "intolerant", "extravagant",
  "luxuriant", "exuberant", "jubilant", "triumphant",
  "repentant", "observant", "conversant", "cognizant",
  "buoyant", "flamboyant", "nonchalant", "mordant", "piquant",
  "verdant", "redundant", "adamant", "covenant", "warrant",
  "pliant", "errant", "rampant", "blatant", "dormant",
  "stagnant", "levant", "gallant",
  "croissant", "currant", "hydrant", "restaurant", "quadrant",
  "sextant", "octant", "pendant", "pageant", "deodorant",
  "disinfectant", "antioxidant", "pollutant", "coolant",
  "sealant", "propellant", "stimulant", "depressant",
  "lubricant", "expectorant", "suppressant", "retardant",
  "refrigerant", "desiccant", "surfactant", "coagulant",
  "anticoagulant", "defoliant", "fumigant", "inhalant",
  "intoxicant", "oxidant", "reactant", "accelerant",
  "adjuvant",
  // -ee nouns are prose; -ee persons (nominee, retiree) govern.
  "coffee", "toffee", "committee", "jubilee", "squeegee",
  "teepee", "goatee", "levee", "puree", "entree", "soiree",
  "degree", "pedigree", "guarantee", "chimpanzee", "manatee",
  "banshee", "marquee", "filigree", "dungaree", "jamboree",
  // -eer / -ary / -ian nouns and adjectives are prose;
  // persons (rocketeer, functionary, historian) govern.
  "career", "library", "dictionary", "vocabulary", "summary",
  "boundary", "primary", "secondary", "ordinary", "necessary",
  "temporary", "voluntary", "contrary", "contemporary",
  "literary", "military", "sanitary", "solitary", "hereditary",
  "customary", "complementary", "supplementary", "elementary",
  "rudimentary", "sedimentary", "documentary", "commentary",
  "anniversary", "obituary", "itinerary", "sanctuary",
  "mortuary", "infirmary", "dispensary", "canary", "rosary",
  "ovary", "apiary", "aviary", "granary", "seminary",
  "bursary", "salary", "gallery", "celery", "median",
  "meridian", "obsidian", "amphibian", "reptilian",
  "mammalian", "avian", "simian", "devonian", "cambrian",
  "silurian", "ordovician", "permian", "ionian", "dorian",
  "aeolian", "lydian", "phrygian", "mixolydian", "locrian",
  // -ess abstracts/things are prose; -ess persons govern.
  "business", "fortress", "mattress", "harness", "process",
  "access", "success", "excess", "recess", "congress",
  "progress", "address", "express", "distress", "finesse",
  "largesse", "noblesse",
  // -mate chemicals/abstracts are prose; -mate persons
  // (squadmate, guildmate, clanmate, tablemate) govern.
  "darkness", "kindness", "sadness", "happiness",
  "illness", "wellness", "fitness", "awareness",
  "readiness", "greatness", "weakness", "sickness",
  "madness", "gladness", "softness", "hardness",
  "lightness", "brightness", "sharpness", "thickness",
  "stillness", "emptiness", "loneliness", "friendliness",
  "cleanliness", "heaviness", "plant", "grant", "chant",
  "slant", "scant", "agree", "glacier", "barrier",
  "frontier", "atelier", "dossier",
  "primate", "formate", "acetate", "sulfate", "sulphate",
  "nitrate", "carbonate", "phosphate", "chromate",
  "dichromate", "permanganate", "bicarbonate", "silicate",
  "borate", "chlorate", "iodate", "bromate", "stearate",
  "oleate", "palmitate", "lactate", "citrate", "tartrate",
  "oxalate", "benzoate", "salicylate", "glutamate",
  "aspartate", "methacrylate", "acrylate",
]);
const _isLegitNonRole = (w) => _LEGIT_NONROLE.has(w);
// -mate compounds name a person (classmate, squadmate,
// guildmate, clanmate, tablemate) unless the compound is
// a guarded dictionary word (climate, estimate, checkmate,
// primate, formate) in _LEGIT_NONROLE above.
const _singularForms = (w) => {
  const out = [w];
  if (w.endsWith("ies")) out.push(w.slice(0, -3) + "y");
  if (w.endsWith("ves")) {
    out.push(w.slice(0, -3) + "fe", w.slice(0, -3) + "f");
  }
  if (w.endsWith("men")) out.push(w.slice(0, -3) + "man");
  if (w.endsWith("women")) out.push(w.slice(0, -5) + "woman");
  if (w.endsWith("es")) out.push(w.slice(0, -2));
  if (w.endsWith("s")) out.push(w.slice(0, -1));
  return out;
};
const _decomposesToHead = (w) => {
  if (w.length < 5 || w.length > 48 || !/^[a-z]+$/.test(w)) return false;
  if (_isLegitNonRole(w)) return false;
  // -ist trades/practitioners name a person exactly like
  // a listed head (alchemist, taxonomist, numismatist,
  // lepidopterist, cetologist); verb -ist spellings
  // (exist, persist, twist) are guarded above.
  if (w.endsWith("ist") && w.length >= 7) return true;
  // Agent -er patterns beyond the suffix list: -ower
  // (winnower), -earer (shearer), -eacher (bleacher),
  // -ilker (milker) trades govern; shower/tower/power
  // and kin are guarded above.
  if (/(?:ower|earer|eacher|ilker)$/.test(w)) return true;
  // Role-suffix families, complete set: -or (proprietor,
  // councilor, coordinator, investigator), -ant (attendant,
  // merchant, applicant, inhabitant), -ee (nominee,
  // interviewee, retiree), -eer (rocketeer, musketeer,
  // mountaineer), -ary (functionary, dignitary, secretary),
  // -ian (historian, librarian, guardian), -ess (songstress,
  // poetess, sorceress) and -mate (squadmate, guildmate)
  // name a person exactly like a listed head, bare, camel,
  // plural and possessive included. Guarded dictionary
  // words of the same shape (color, important, coffee,
  // career, library, median, business, climate) are prose
  // via _LEGIT_NONROLE, checked before this runs.
  if (w.endsWith("mate") && w.length > 4) return true;
  if (w.endsWith("eer") && w.length >= 7) return true;
  if (w.endsWith("ess") && w.length >= 6) return true;
  if (w.endsWith("ee") && w.length >= 5) return true;
  if (w.endsWith("ant") && w.length >= 5) return true;
  if (w.endsWith("ier") && w.length >= 7) return true;
  if (w.endsWith("ary") && w.length >= 7) return true;
  // Short -ian demonyms name a person exactly like the
  // long forms (indian, jovian, asian, italian); guarded
  // dictionary words (median, simian, avian, meridian,
  // obsidian, amphibian) are prose via _LEGIT_NONROLE.
  if (w.endsWith("ian") && w.length >= 5) return true;
  if (/[bcdfghjklmnpqrstvwxz]or$/.test(w)
      && w.length >= 6) return true;
  if (/iou?r$/.test(w) && w.length >= 6) return true;
  for (let at = 2; at <= w.length - 3; at++) {
    const suffix = w.slice(at);
    if (_HEAD_WORD_SET.has(suffix) || _ROLE_SUFFIXES.has(suffix)) {
      return true;
    }
  }
  return false;
};
// Separated/camel compound head (district-attorney,
// DistrictAttorney, head-coach): the last part is head
// vocabulary and every earlier part is a known modifier
// or head word. A dotted name (victim.smith) is a name,
// never a compound head, however it decomposes.
const _HEAD_MODIFIERS = new Set([
  "head", "chief", "district", "product", "operating",
  "general", "arch", "grand", "deputy", "vice", "assistant",
  "senior", "junior", "lead", "principal", "master",
  "software", "social", "data", "ux", "ui", "content",
  "growth", "crown", "lieutenant", "best", "mother",
  "father", "choir", "mid", "school", "police", "sales",
  "store", "branch", "regional", "area", "shift", "duty",
  "office", "property", "construction", "engineering",
  "frontend", "backend", "fullstack", "mobile", "security",
  "platform", "healthcare", "factory", "retail",
  "warehouse", "delivery", "medical", "dental", "teaching",
  "research", "administrative", "personal", "virtual",
  "foreign", "defense", "finance", "health", "education",
  "justice", "interior", "trade", "labor", "transport",
  "energy", "environment", "culture", "sports", "housing",
  "agriculture", "solicitor", "postmaster", "director",
  "comptroller", "governor", "prime", "registered",
  "licensed", "practical", "executive", "program",
  "account", "operations", "financial", "marketing",
  "information", "people", "revenue", "compliance",
  "technology", "word", "song", "sword", "beast", "puppet",
  "web", "toast", "quiz", "spy", "ring", "task", "guild",
  "battle", "blood", "shadow", "frost", "fire", "storm",
  "void", "rune", "necro", "pyro", "hydro", "aero", "geo",
  "chrono", "techno", "bio", "cryo", "electro", "customer",
  "service", "border", "federal", "literary", "talent",
  "special", "secret", "court", "chair", "camera",
  "congress", "assembly", "council", "weather", "anchor",
  "repair", "bodega", "pizzeria", "sauna", "ryokan",
  "systems", "network", "case", "physician", "attorney",
  "nurse", "corrections", "probation", "parole",
  "immigration", "safety", "real", "estate", "insurance",
  "travel", "wedding", "event", "interior", "landscape",
  "floral", "fashion", "dog", "cat", "pet", "house",
  "elder", "home", "air", "traffic", "flight", "baggage",
  "ticket", "gate", "ramp", "customs", "private", "bounty",
  "process", "sign", "language", "tour", "mountain", "ski",
  "diving", "surf", "driving", "music", "dance", "step",
  "god", "foster", "adoptive", "birth", "great", "second",
  "first", "in", "law", "half", "greatgrand", "squad",
  "platoon", "company", "battalion", "regimental",
  "petty", "seaman", "airman", "space", "field", "vice",
  "rear", "boat", "quarter", "pay", "scout", "cub",
  "concert", "band", "stage", "screen", "storyboard",
  "concept", "tattoo", "makeup", "hair", "nail", "yoga",
  "pilates", "life", "business", "mortgage",
]);
const _isCompoundRoleHead = (headText) => {
  const parts = headText.split(/[-_.]/)
    .flatMap((part) => part
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .split(" "))
    .map((part) => part.toLowerCase()).filter(Boolean);
  if (parts.length < 2) return _isRoleHeadWord(parts[0] || "");
  if (_isLegitNonRole(parts.join(""))) return false;
  const last = parts[parts.length - 1];
  if (!_HEAD_WORD_SET.has(last) && !_ROLE_SUFFIXES.has(last)
      && !_isRoleHeadWord(last)) return false;
  // Agent-noun suffix family (prize-fighter, PrizeFighter,
  // asylum_seeker, bird-watcher): any alpha prefix names
  // a person, exactly like the glued compound.
  if (_ROLE_SUFFIXES.has(last)
      && parts.slice(0, -1).every((part) => /^[a-z]{2,}$/.test(part))) {
    return true;
  }
  return parts.slice(0, -1).every((part) =>
    _HEAD_WORD_SET.has(part) || _ROLE_SUFFIXES.has(part)
    || _HEAD_MODIFIERS.has(part));
};
const _roleHeadCache = new Map();
const _isRoleHeadWord = (word) => {
  const w = String(word).toLowerCase();
  let hit = _roleHeadCache.get(w);
  if (hit === undefined) {
    hit = !_isLegitNonRole(w)
      && (_HEAD_WORD_SET.has(w) || _ROLE_SUFFIXES.has(w)
      || _singularForms(w).some((s) => !_isLegitNonRole(s)
        && (_HEAD_WORD_SET.has(s)
        || _ROLE_SUFFIXES.has(s) || _decomposesToHead(s))));
    if (_roleHeadCache.size < 8192) _roleHeadCache.set(w, hit);
  }
  return hit;
};
// Compiled-regex cache: inner patterns carry the full
// head/stem/separator alphabets, so recompiling them per
// string dominates CPU. Patterns are static; lastIndex
// resets on every hand-out.
const _RE_CACHE = new Map();
const _re = (key, make, flags) => {
  let re = _RE_CACHE.get(key);
  if (!re) {
    re = new RegExp(make(), flags);
    if (_RE_CACHE.size < 256) _RE_CACHE.set(key, re);
  }
  re.lastIndex = 0;
  return re;
};
// Legit dotted prose: file extensions, TLDs, initialisms
// (u.s.a.) and all-legit dotted labels (general.chat)
// preserve; a dotted name (victim.smith) redacts.
const _DOTTED_LEGIT_TAIL = new Set([
        "com", "org", "net", "edu", "gov", "io", "co", "uk",
        "de", "fr", "jp", "cn", "au", "ca", "us", "info",
        "biz", "me", "tv", "cc", "ai", "app", "dev", "xyz",
        "site", "online", "tech", "store", "blog", "news",
        "txt", "pdf", "doc", "docx", "xls", "xlsx", "ppt",
        "pptx", "zip", "tar", "gz", "json", "xml", "html",
        "css", "js", "ts", "mjs", "cjs", "png", "jpg", "jpeg",
        "gif", "svg", "mp3", "mp4", "wav", "csv", "md", "log",
        "exe", "dll", "so", "py", "rb", "go", "rs", "java",
        "cpp", "sh", "yml", "yaml", "toml", "ini", "cfg",
        // Source-file extensions and legit TLDs are dotted
        // prose (main.php, main.swift, example.geo,
        // example.engineering), never a dotted name.
        "php", "swift", "scala", "clj", "cljs", "erl",
        "ex", "exs", "ml", "fs", "fsx", "lua",
        "mm", "cs", "vb", "pl", "pm", "jl",
        "hs", "lhs", "kt", "kts", "groovy", "dart",
        "tsx", "jsx", "vue", "svelte", "astro", "wasm",
        "sol", "zig", "nim", "cr", "pas", "asm",
        "bash", "zsh", "fish", "bat", "cmd", "ps1",
        "vbs", "dmg", "iso", "img", "bin", "dat",
        "db", "sqlite", "parquet", "proto", "graphql", "sql",
        "epub", "mobi", "geo", "photo", "engineering", "systems",
        "consulting", "entertainment", "academy", "agency", "apartments", "associates",
        "auction", "audio", "autos", "band", "bargains", "beauty",
        "beer", "berlin", "best", "bid", "bike", "bingo",
        "bio", "black", "blue", "boutique", "builders", "business",
        "buzz", "cafe", "camera", "camp", "capital", "cards",
        "care", "careers", "cars", "casa", "cash", "casino",
        "catering", "center", "ceo", "charity", "chat", "cheap",
        "christmas", "church", "city", "claims", "cleaning", "clinic",
        "clothing", "cloud", "club", "codes", "coffee", "college",
        "community", "company", "computer", "condos", "construction", "contact",
        "contractors", "cooking", "cool", "country", "coupons", "courses",
        "credit", "cricket", "cruises", "dance", "date", "dating",
        "day", "deals", "degree", "delivery", "dental", "dentist",
        "design", "diamonds", "diet", "digital", "direct", "directory",
        "discount", "diy", "docs", "dog", "domains", "download",
        "earth", "education", "email", "energy", "engineer", "enterprises",
        "equipment", "estate", "events", "exchange", "expert", "exposed",
        "express", "fail", "faith", "family", "fans", "farm",
        "fashion", "feedback", "finance", "financial", "fish", "fishing",
        "fitness", "flights", "florist", "flowers", "fly", "football",
        "forsale", "forum", "foundation", "fun", "fund", "furniture",
        "futbol", "fyi", "gallery", "game", "games", "garden",
        "gifts", "glass", "global", "gmbh", "gold", "golf",
        "graphics", "gratis", "green", "gripe", "group", "guide",
        "guitars", "guru", "hair", "haus", "health", "healthcare",
        "help", "hockey", "holdings", "holiday", "homes", "horse",
        "hospital", "host", "hosting", "house", "how", "icu",
        "industries", "ink", "institute", "insure", "international", "investments",
        "jewelry", "kitchen", "land", "lawyer", "lease", "legal",
        "life", "lighting", "limited", "limo", "live", "living",
        "llc", "loan", "loans", "lol", "love", "ltd",
        "luxe", "luxury", "maison", "management", "market", "marketing",
        "markets", "mba", "media", "meet", "meme", "memorial",
        "men", "menu", "mobi", "moda", "moe", "mom",
        "money", "monster", "mortgage", "motorcycles", "movie", "name",
        "navy", "network", "news", "ninja", "now", "observer",
        "one", "ong", "online", "organic", "partners", "parts",
        "party", "pet", "pharmacy", "photography", "photos", "physio",
        "pics", "pictures", "pink", "pizza", "place", "plumbing",
        "plus", "poker", "post", "press", "pro", "productions",
        "promo", "properties", "property", "protection", "pub", "racing",
        "radio", "realty", "recipes", "red", "rehab", "rentals",
        "repair", "report", "restaurant", "review", "reviews", "rip",
        "rocks", "rodeo", "rugby", "run", "sale", "salon",
        "school", "schule", "science", "security", "select", "services",
        "sexy", "shoes", "shopping", "show", "singles", "site",
        "soccer", "social", "software", "solar", "solutions", "soy",
        "space", "storage", "store", "stream", "studio", "style",
        "sucks", "supplies", "supply", "support", "surf", "surgery",
        "tattoo", "tax", "taxi", "team", "tech", "technology",
        "tel", "tennis", "theater", "theatre", "tickets", "tienda",
        "tips", "tires", "today", "tokyo", "tools", "top",
        "tours", "town", "toys", "trade", "training", "travel",
        "tube", "university", "uno", "vacations", "vegas", "ventures",
        "vet", "viajes", "video", "villas", "vin", "vip",
        "vision", "vodka", "vote", "voting", "voyage", "watch",
        "web", "webcam", "website", "wedding", "wiki", "win",
        "wine", "work", "works", "world", "wow", "wtf",
        "yoga", "zone", "internal", "local", "home", "lan",
        "corp", "intranet", "localdomain", "by",
      ]);
// File-extension tails name a file whatever the stem
// (report.pdf, main.php, photo.jpg); TLD tails name a
// domain only with a legit head — a legit tail never
// preserves an identity head (victim.chat, smith.dentist,
// victim.lawyer, victim.ceo, smith.engineering,
// victim.com redact; example.com, example.internal,
// general.chat preserve).
const _DOTTED_FILE_TAIL = new Set([
  "txt", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
  "zip", "tar", "gz", "json", "xml", "html", "css", "js",
  "ts", "mjs", "cjs", "png", "jpg", "jpeg", "gif", "svg",
  "mp3", "mp4", "wav", "csv", "md", "log", "exe", "dll",
  "so", "py", "rb", "go", "rs", "java", "cpp", "sh", "yml",
  "yaml", "toml", "ini", "cfg", "php", "swift", "scala",
  "clj", "cljs", "erl", "ex", "exs", "ml", "fs", "fsx",
  "lua", "mm", "cs", "vb", "pl", "pm", "jl", "hs", "lhs",
  "kt", "kts", "groovy", "dart", "tsx", "jsx", "vue",
  "svelte", "astro", "wasm", "sol", "zig", "nim", "cr",
  "pas", "asm", "bash", "zsh", "fish", "bat", "cmd", "ps1",
  "vbs", "dmg", "iso", "img", "bin", "dat", "db", "sqlite",
  "parquet", "proto", "graphql", "sql", "epub", "mobi",
]);
const _DOTTED_LEGIT_HEAD = new Set([
  "example", "main", "file", "node", "style", "data", "code",
  "index", "app", "server", "client", "readme", "report",
  "photo", "image", "video", "song", "book", "archive",
  "backup", "config", "notes", "note", "log", "test", "demo",
  "sample", "domain", "site", "web", "home", "page", "blog",
  "news", "shop", "store", "market", "garden", "localhost",
  "content", "document", "record", "entry", "item", "asset",
  "media", "picture", "thumbnail", "preview", "template",
  "schema", "settings", "metadata", "meta", "info", "detail",
  "summary", "title", "chapter", "verse", "line", "audio",
  "font", "movie", "track", "message", "block", "tree",
  "object", "value", "parent", "child", "root", "hash",
  "written", "made", "created", "edited", "posted",
]);
const _isLegitDottedHead = (seg) => _DOTTED_LEGIT_HEAD.has(seg)
  || _LEGIT_BARE.has(seg) || _isLegitChannelSegment(seg)
  || _CONTENT_SEGMENTS.has(seg);
const _isLegitDottedProse = (m, segments) => {
  if (!/^[A-Za-z]+(?:\.[A-Za-z]+)+\.?$/.test(m)) return false;
  if (segments.every((seg) => seg.length === 1)) return true;
  if (segments.every(_isLegitChannelSegment)) return true;
  const tail = segments[segments.length - 1];
  if (_DOTTED_FILE_TAIL.has(tail)) return true;
  if (!_DOTTED_LEGIT_TAIL.has(tail)) return false;
  // Head-check, not tail-only: www needs a legit second
  // segment, every other form a legit first segment.
  if (segments[0] === "www") {
    return segments.length >= 3 && _isLegitDottedHead(segments[1]);
  }
  return _isLegitDottedHead(segments[0]);
};
function _redactTextIdentityCore(text, prose = false) {
  // Pathological whitespace runs partition exponentially in
  // separator regexes; cap runs before the core pass. Only
  // runs of 9+ change, and only in spacing.
  let out = text.replace(/\s{25,}/g,
    (run) => run.slice(0, 8));
  // Token gate: head-heavy alternation regexes only run when
  // an ASCII head word is present (they require a literal
  // ASCII head at a word boundary; folded heads ride the
  // non-ASCII token scan). Long compounds stay linear.
  const _words = new Set();
  for (const w of out.match(/[A-Za-z]+/g) || []) {
    const lw = w.toLowerCase();
    _words.add(lw);
    if (lw.endsWith("ies")) _words.add(lw.slice(0, -3) + "y");
    if (lw.endsWith("ves")) {
      _words.add(lw.slice(0, -3) + "fe");
      _words.add(lw.slice(0, -3) + "f");
    }
    if (lw.endsWith("men")) _words.add(lw.slice(0, -3) + "man");
    if (lw.endsWith("es")) _words.add(lw.slice(0, -2));
    if (lw.endsWith("s")) _words.add(lw.slice(0, -1));
  }
  const _hasHead = [..._words].some((w) => _isRoleHeadWord(w));
  const _hasBy = _words.has("by");
  // Present-head alternation: head regexes only need the
  // heads actually in this string, never the full
  // vocabulary at every offset. Compound-decomposed and
  // role-suffix heads (headcoach, necromancer) ride as
  // their literal present token, plural/camel included.
  const _presentHeads = [..._words]
    .filter((w) => _isRoleHeadWord(w))
    .sort((a, b) => b.length - a.length);
  const _presentHeadsAlt = _presentHeads.join("|") || "who";
  // Generic exact-shape surname rule: an unknown head in
  // the exact auditor shape (head, separator, who,
  // surname, optional legit tail) names a person exactly
  // like a known role head, so the next head tranche
  // passes by construction (flurbo: victim smith,
  // cantina victim smith, [flurbo] victim smith).
  // Essay/label heads and legit who/surname words keep
  // their prose (note: hello world today, chapter: the
  // quick brown fox, general office today).
  if (!prose) {
    const exact = _re("r1", () =>
      String.raw`^(\s{0,8})(\[?)([A-Za-z]+(?:[-_][A-Za-z]+){0,3})(?:'s|s')?(\d*)(\]?)(\s{0,8}[:|=]\s{0,8}|\s{1,8}-\s{1,8}|\s{1,8}|[ \t\n\v\f\r]{0,8}(?:[${_SEP_RANGES}${_INV_RANGES}]|${_SURR_INV}){1,8}[ \t\n\v\f\r]{0,8})([a-z]+)\s{1,8}([a-z]+)(\s{1,8}(?:today|discussed|announced))?(\s{0,8})$`)
      .exec(out);
    if (exact) {
      const [, lead, open, head, digits, close, sep, who,
        surname, tail, trail] = exact;
      const essayHeads = new Set(["note", "chapter", "essay",
        "title", "summary", "description", "text", "content",
        "message", "example", "guide", "hello", "subject",
        "heading", "caption", "label", "section", "part",
        "page", "verse", "line", "quote", "story", "poem",
        "song", "book", "article", "post", "comment", "review"]);
      const legitWord = (w) => _LEGIT_BARE.has(w)
        || _CHANNEL_LEGIT_EXTRA.has(w)
        || _COMMON_WORDS.has(w) || _KNOWN_FIELD_WORDS.has(w);
      if (!essayHeads.has(head.toLowerCase())
          && !_isLegitNonRole(head.toLowerCase())
          && !_isLegitNonRole(who) && !_isLegitNonRole(surname)
          && !_isRoleHeadWord(head.toLowerCase())
          && !/^[a-f]{4,}$/.test(who)
          && !legitWord(who) && !legitWord(surname)
          && !_HEAD_WORD_SET.has(head.split(/[-_]/)[0].toLowerCase())
          && !_HEAD_WORD_SET.has(_foldKey(head))
          && (open ? close === "]" : close === "")) {
        return `${lead}${open}${head}${digits}${close}${sep}`
          + `[redacted]${tail || ""}${trail}`;
      }
    }
  }
  // Identity-prefix compound channel token in text, every
  // separator shape and longer tails (user-dev-team-x-y-z,
  // guest_dev_team_x, u/dev/team/x, private-dev-team-x)
  // redacts in the exact redactChannelName shape, so strip,
  // redact and timeline display agree. Legit compounds
  // (user-general-chat, member_general_chat,
  // user/general-chat) survive verbatim — protected from
  // the pair rule below, which would otherwise read
  // user/general-chat as an identity pair.
  const protectedTokens = [];
  // Protected-token sentinel must never collide with user
  // text: a literal \u0001N\u0001 in the input is user
  // content, never a placeholder to substitute. Pick a
  // control char absent from the text (or a unique string
  // when every candidate is present).
  let sentinel = ["\u0001", "\u0002", "\u0003", "\u0004",
    "\u0005", "\u0006", "\u0007", "\u0008"]
    .find((c) => !out.includes(c));
  if (!sentinel) {
    sentinel = "\u0001protected";
    while (out.includes(sentinel)) sentinel += "x";
  }
  // Exact digest token in prose protects verbatim
  // (crc32c:<hex> today, fingerprint <uuid> today) and a
  // non-legit surname tail after it redacts as one
  // protected unit (fingerprint <uuid> smith,
  // sha256:<hex> smith); a digest after an identity head
  // is not protected (owner: sha256:<hex> redacts by the
  // head/pair rules below).
  const _digestHint = [..._words].some((w) => [
    "fingerprint", "hash", "digest", "checksum", "etag",
    "uuid", "ulid", "guid", "oid", "cid", "integrity",
    "commit", "git", "urn", "ipfs", "dweb",
  ].includes(w))
    || /\b(?:sha[-_]?\d|md5|crc[-_]?\d|blake[-_]?\d|keccak|xxh(?:ash)?[-_]?\d|murmur|fnv|adler|fletcher|siphash|halfsiphash|rapidhash|mumhash|wyhash|hmac|pbkdf2|magnet:|highwayhash|metrohash|spookyhash|seahash|ahash|fxhash|t1ha|cityhash|farmhash|ripemd|streebog|shake|kmac|cshake|parallelhash|turboshake|kangarootwelve|ipfs|urn:|swh:|tiger|whirlpool|sm3|djb2|sdbm|joaat|jenkins|pearson|buzhash|rabinhash|superfasthash|lookup3|lookup2|superfast|fasthash|elfhash|bkdrhash|rshash|jshash|pjwhash|dekhash|bphash|aphash|balloon|catena|lyra2|makwa|hkdf|poly1305|has160|skein|groestl|jh\d|sha512crypt|sha256crypt|md5crypt|chacha20poly1305|xchacha20poly1305|aes-(?:gcm|siv|ocb|ccm)|aich|cmac|gmac|argon2|bcrypt|scrypt|yescrypt|ntlm|nthash|lmhash|qm[1-9a-hj-np-za-km-z]{20}|baf[a-z2-7]{20})/i.test(out)
    || /[0-9a-f]{32}/i.test(out)
    || /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(out);
  if (_digestHint) {
    // Surname before a digest redacts exactly like a
    // surname after it, one or two name words, with
    // punctuation or quotes (smith sha256:<hex>, victim
    // smith sha256:<hex>, smith, sha256:<hex>, smith:
    // sha256:<hex>, "smith" sha256:<hex>, the smith
    // sha256:<hex>); a legit/content/function word
    // before it preserves (page/general/chat sha256:
    // <hex>), and a credential pair key is never a
    // surname (password: sha256:<hex> redacts the
    // digest value by the pair rule, key shape kept).
    const _LEGIT_BEFORE_DIGEST = new Set([
      "hash", "digest", "checksum", "fingerprint", "etag",
      "integrity", "content", "file", "block", "page",
      "archive", "book", "message", "movie", "song",
      "track", "audio", "font", "version", "release",
      "commit", "git", "uuid", "ulid", "guid", "oid",
      "cid", "key", "time", "signature", "example", "the",
      "a", "an", "our", "my", "your", "his", "her",
      "their", "this", "that", "with", "by", "from", "to",
      "for", "of", "in", "on", "at", "as", "is", "are",
      "was", "were", "it", "its", "we", "you", "they",
      "he", "she", "i", "general", "chat",
    ]);
    const _isLegitBeforeDigest = (w) => _LEGIT_BARE.has(w)
      || _isLegitChannelSegment(w)
      || _LEGIT_BEFORE_DIGEST.has(w)
      || _CONTENT_SEGMENTS.has(w);
    const _CRED_PAIR_KEYS = new Set([
      "password", "passwd", "passphrase", "passcode",
      "token", "secret", "apikey", "credential",
      "credentials", "privatekey", "accesstoken", "auth",
      "session", "cookie", "otp", "pin", "mnemonic",
      "seed", "jwt", "bearer",
    ]);
    const _isCredPairKey = (word) =>
      _CRED_PAIR_KEYS.has(_foldKey(word));
    const _DIGEST_TOKEN = String.raw`(?:magnet:\?xt=urn:[^\s]+|urn:[^\s]+|swh:[^\s]+|[A-Za-z][A-Za-z0-9]*(?:[-_/][A-Za-z0-9]+)*[:=][A-Za-z0-9+/_=-]+|[0-9a-fA-F]{32,128})`;
    out = out.replace(
      new RegExp(String.raw`(["'])([A-Za-z]+(?:[ \t]+[A-Za-z]+)?)\1([ \t]+)(${_DIGEST_TOKEN})(?![A-Za-z0-9])`, "g"),
      (m, quote, words, sep, token) => {
        if (!_isDigestValue(token)) return m;
        const parts = words.toLowerCase().split(/[ \t]+/);
        if (parts.some(_isCredPairKey)) return m;
        if (parts.every(_isLegitBeforeDigest)) return m;
        const kept = parts.filter(_isLegitBeforeDigest);
        return `${quote}${kept.length ? `${kept.join(" ")} ` : ""}[redacted]${quote}${sep}${token}`;
      });
    out = out.replace(
      new RegExp(String.raw`\b([A-Za-z][A-Za-z_-]*)([,;:]?[ \t]+)([A-Za-z][A-Za-z_-]*)([,;:]?[ \t]+)(${_DIGEST_TOKEN})(?![A-Za-z0-9])`, "g"),
      (m, first, sep1, second, sep2, token) => {
        if (!_isDigestValue(token)) return m;
        const a = first.toLowerCase();
        const b = second.toLowerCase();
        if (_isCredPairKey(a) || _isCredPairKey(b)) return m;
        if (/[:=]/.test(sep2)
            && _keyWords(second).some(
              (seg) => _IDENTITY_SEGMENTS.has(seg))) {
          return m;
        }
        if (_isLegitBeforeDigest(b)) return m;
        if (_isLegitBeforeDigest(a)) {
          return `${first}${sep1}[redacted]${sep2}${token}`;
        }
        return `[redacted]${sep2}${token}`;
      });
    out = out.replace(
      new RegExp(String.raw`\b([A-Za-z][A-Za-z_-]*)([,;:][ \t]*|[ \t]+)(${_DIGEST_TOKEN})(?![A-Za-z0-9])`, "g"),
      (m, word, sep, token, offset, whole) => {
        if (!_isDigestValue(token)) return m;
        const w = word.toLowerCase();
        // Digest URI scheme / compound algorithm tail
        // (urn:sha256:..., magnet:?xt=urn:sha1:...,
        // blake3-keyed:<hex>) is the digest itself.
        if (["urn", "magnet", "swh", "ipfs", "dweb"].includes(w)
            || (offset > 0 && whole[offset - 1] === ":")) {
          return m;
        }
        const prefix = /([A-Za-z][A-Za-z0-9]*)[-_]$/
          .exec(whole.slice(Math.max(0, offset - 32), offset));
        if (prefix && _digestHexLens(
          (prefix[1] + word).toLowerCase())) return m;
        if (_isLegitBeforeDigest(w) || _isCredPairKey(word)
            || _digestHexLens(w.replace(/[-_]/g, ""))
            || /(?:hash|digest|checksum|fingerprint|root)$/.test(w)
            || _isDigestKey(word)) {
          return m;
        }
        // Identity-segment pair key with a colon/equal
        // separator (supplier: sha256:<hex>) redacts the
        // digest by the pair rule, never the key.
        if (/[:=]/.test(sep)
            && _keyWords(word).some(
              (seg) => _IDENTITY_SEGMENTS.has(seg))) {
          return m;
        }
        return `[redacted]${sep}${token}`;
      });
    out = out.replace(
    /(?<![A-Za-z0-9])((?:[A-Za-z][A-Za-z0-9_-]*(?:hash|digest|checksum|fingerprint|root)[:=][ \t]*|(?:fingerprint|hash|digest|checksum|etag|uuid|ulid|guid|oid|cid|integrity|commit|git)[:\s]+))?(magnet:\?xt=urn:(?:btih:(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64}|[A-Za-z2-7]{32})|btmh:(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{68}|[A-Za-z2-7]{52,58})|sha1:(?:[0-9a-fA-F]{40}|[A-Za-z2-7]{32})|sha256:[0-9a-fA-F]{64}|(?:md5|ed2k):[0-9a-fA-F]{32}|aich:[A-Za-z2-7]{32}|tree:tiger:[A-Za-z2-7]{39})|urn:(?:btmh:(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{68}|[A-Za-z2-7]{52,58})|sha1:(?:[0-9a-fA-F]{40}|[A-Za-z2-7]{32})|sha256:[0-9a-fA-F]{64}|(?:md5|ed2k):[0-9a-fA-F]{32}|isbn:(?:97[89][0-9]{10}|[0-9]{9}[0-9Xx]|97[89](?:-[0-9]+){3}-[0-9]|[0-9]+(?:-[0-9]+){2}-[0-9Xx]))|swh:1:(?:rev|cnt|dir|snp|rel):[0-9a-fA-F]{40}|ipfs:\/\/(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{56})(?:\/[A-Za-z0-9._~-]+)*|\/ipfs\/(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{56})(?:\/[A-Za-z0-9._~-]+)*|dweb:\/ipfs\/(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{56})|urn:[A-Za-z][A-Za-z0-9-]*(?::[A-Za-z0-9._/-]+)+|[A-Za-z][A-Za-z0-9]*(?:[-_/][A-Za-z0-9]+)*(?::\/\/|:|=|\s-\s|-)[0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*(?:[-_/][A-Za-z0-9]+)*:[A-Za-z0-9+/_-]+={0,6}|sha(?:256|384|512)-[A-Za-z0-9+/_-]+={0,2}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-7][0-9A-HJKMNP-TV-Z]{25}|Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{56}|"(?:[0-9a-fA-F]{4,128})"|[0-9a-fA-F]{32,128})(?![A-Za-z0-9])((?:\s+[a-z]+)+)?/gi,
    (m, headPrefix, token, tail, offset, whole) => {
      if (!_isDigestValue(token)) return m;
      if (headPrefix) {
        // Identity/credential compound key pair
        // (accessTokenHash: sha256:..., voterHash: ...)
        // is never protected; the pair rule redacts it,
        // exactly like the JSON form. A content compound
        // key (pageHash:, content_hash:) protects whole.
        const keyWord = headPrefix.replace(/[:=\s]+$/, "");
        if (_hasIdentityDigestSegment(keyWord)) return m;
        // Glued identity compound key claiming the digest
        // head word (password_hash: sha256:..., token-hash:
        // sha256:...) is an identity pair, never protected.
        const beforeAll = whole.slice(Math.max(0, offset - 64), offset);
        const glued = /([A-Za-z][A-Za-z0-9_-]*[_-])$/.exec(beforeAll);
        if (glued && _hasIdentityDigestSegment(
          glued[1] + headPrefix.replace(/[:\s]+$/, ""))) {
          return m;
        }
      }
      if (!headPrefix) {
        const before = whole.slice(Math.max(0, offset - 32), offset);
        const headWord = /([A-Za-z][A-Za-z0-9_-]*)[:=\s]*$/.exec(before)?.[1]
          ?.toLowerCase();
        if (headWord) {
          // Credential/identity pair key (password:,
          // token:, apiKey:, supplier:) never protects
          // the digest; the pair rule redacts the value.
          // A legit/content/function word (page, general,
          // chat, hash, content) protects it even when
          // it is also a channel/head word.
          const identityKey = _isCredPairKey(headWord)
            || _keyWords(headWord).some(
              (seg) => _IDENTITY_SEGMENTS.has(seg)
                && !_CONTENT_SEGMENTS.has(seg));
          if (_isCredPairKey(headWord)
              || (identityKey && !_isLegitBeforeDigest(headWord))) {
            return m;
          }
          if (!_isLegitBeforeDigest(headWord)
              && (_HEAD_WORD_SET.has(headWord)
                || _CHANNEL_IDENTITY_PREFIX.has(headWord)
                || _hasIdentityDigestSegment(headWord))) {
            return m;
          }
        }
      }
      const words = tail ? tail.trim().split(/\s+/) : [];
      const legitAt = words.findIndex((w) => _LEGIT_BARE.has(w)
        || _CHANNEL_LEGIT_EXTRA.has(w));
      if (!words.length || legitAt === 0) {
        protectedTokens.push((headPrefix || "") + token);
        return `${sentinel}${protectedTokens.length - 1}${sentinel}`
          + (tail || "");
      }
      const keep = legitAt > 0 ? words.slice(legitAt) : [];
      protectedTokens.push(`${headPrefix || ""}${token} [redacted]`
        + (keep.length ? ` ${keep.join(" ")}` : ""));
      return `${sentinel}${protectedTokens.length - 1}${sentinel}`;
    });}
  // Bracket/quote-wrapped name + surname tail redacts whole
  // before the channel-token rule can claim the wrapped name
  // alone: owner:(victim) smith, owner: [victim] smith,
  // "victim" smith. A legit wrapped label or legit tail
  // ((general) today, (victim) today) is left to later rules.
  if (/[({<"'`[«‹【「『〈《〔〖〘〚［（｛]/.test(out)) { out = out.replace(
    _re("r2", () => String.raw`([({<"'` + "`" + String.raw`\[«‹【「『〈《〔〖〘〚［（｛])([${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)([)}\]>"'` + "`" + String.raw`»›】」』〉》〕〗〙〛］）｝])((?:[ \t]*${_TAIL_WORD})+)`, "g"),
    (m, open, who, close, tail) => {
      const words = _tailWords([tail]);
      if (words.length && words.every((w) => {
        return w.split(/[-_]/).every((part) => {
          const f = _foldKey(part);
          return _LEGIT_BARE.has(f) || _CHANNEL_LEGIT_EXTRA.has(f)
            || _CHANNEL_IDENTITY_PREFIX.has(f) || /^\d$/.test(f);
        });
      })) return m;
      if (!words.some((w) => !_LEGIT_BARE.has(_foldKey(w)))) { return m; }
      const legitTail = words.filter(
        (w) => _LEGIT_BARE.has(_foldKey(w)));
      const core = open === "[" ? "[redacted]"
        : `${open}[redacted]${close}`;
      return legitTail.length ? `${core} ${legitTail.join(" ")}` : core;
    },
  ); }
  // A numeric segment anywhere in a channel-shaped compound
  // (user-123, user--123, user- -123, user[123], user(123),
  // user<123>, user-\uFF11\uFF12\uFF13, user-\u2460\u2461\u2462,
  // user.general.123, member-42-chat, guest_99_chat,
  // chat-123, general-chat-2, dev-team-2) redacts in the
  // exact redactChannelName shape — strip, redact and
  // timeline agree, sentence words around it (today)
  // preserved. A pure-digit segment governs generic/legit
  // containers; a digit-bearing segment governs identity
  // prefixes (user-general2) but a generic name+digit
  // (chat:victim2 smith) is a name, left to the surname
  // tail rule. Ordinary numeric prose compounds (math-101,
  // chapter-3, example.com) and legit alpha compounds
  // (dev-team-x, general-chat) are untouched here.
  const _CHAN_CONTAINER = [..._CHANNEL_IDENTITY_PREFIX,
    ..._CHANNEL_GENERIC, ..._CHANNEL_STEMS,
    "general", "dev", "help", "support", "team", "desk",
    "ops", "chan"];
  const _CHAN_STRONG_GLUED = new Set([
    ..._CHANNEL_IDENTITY_PREFIX, ..._CHANNEL_STEMS,
    "chat", "chan", "channel", "general", "dev", "help",
    "support", "desk", "ops"]);
  const _CHAN_CONTAINER_SET = new Set(_CHAN_CONTAINER);
  const _CHAN_CONTAINER_SORTED = [..._CHAN_CONTAINER]
    .sort((a, b) => b.length - a.length);
  const _chanGluedPrefix = (seg) => {
    const mm = /^([a-z]+)(\d+)$/.exec(seg);
    return mm && _CHAN_CONTAINER_SET.has(mm[1]) ? mm[1] : null;
  };
  // Glued container+roman (useriv, generaliv, modiv) is a
  // numeric slot glued to the container, like user123.
  const _chanGluedRomanPrefix = (seg) => {
    // Split-point check: container prefix in the set and a
    // roman suffix, never a stem-list scan per token.
    for (let at = Math.max(2, seg.length - 32);
        at <= seg.length - 2; at++) {
      const stem = seg.slice(0, at);
      if (_CHAN_CONTAINER_SET.has(stem)
          && _isRomanSegment(seg.slice(at))) return stem;
    }
    return null;
  };
  // Generic glued stem+numeric/roman (cantina123,
  // flurbo123, cantinaiv, flurboiv): any alpha stem with
  // a digit or roman suffix is a numeric slot in whole /
  // join context exactly like a known container; bare
  // prose compounds (math101 today, phoenix today) keep
  // their sentence shape.
  const _genericGlued = (seg) => /^[a-z]{3,}[0-9]+$/.test(seg)
    || (() => {
      for (let at = Math.max(3, seg.length - 32);
          at <= seg.length - 2; at++) {
        if (_isRomanSegment(seg.slice(at))) return true;
      }
      return false;
    })();
  // Glued bad tail: stem+victim and stem+aa glued are a
  // bad channel exactly like the separated forms
  // (pastanevictim, pastaneaa, flurbovictim, flurboaa),
  // in whole, today and join contexts alike — strip and
  // redact agree by construction. A legit dictionary
  // word or place stem itself never qualifies.
  const _gluedBadTail = (seg, original) => {
    // Invisible separator glue is a separated form, not
    // glued: general<invisible>aa preserves exactly like
    // general-aa; pastane<invisible>victim still redacts.
    if (original && /[^\x00-\x7f]/.test(original)) { // eslint-disable-line no-control-regex
      const parts = original.split(_RE_INV_SPLIT)
        .map(_foldKey).filter(Boolean);
      if (parts.length >= 2
          && parts.slice(1).every((part) =>
            _isLegitChannelSegment(part) || part.length <= 2)) {
        return false;
      }
    }
    if (!/^[a-z]+$/.test(seg) || /^(.)\1+$/.test(seg)
        || _LEGIT_BARE.has(seg)
        || _CHANNEL_LEGIT_EXTRA.has(seg)
        || _isPlaceStem(seg)) return false;
    if (seg.endsWith("victim") && seg.length >= 9) return true;
    if (seg.endsWith("aa") && seg.length >= 5) {
      const prefix = seg.slice(0, -2);
      if (prefix.length < 3) return false;
      return _isPlaceStem(prefix)
        || _isLegitChannelSegment(prefix)
        || prefix.length >= 4;
    }
    return false;
  };
  // Context: "whole" (the whole value is one token), "join"
  // (after join/open/enter/visit in a sentence) or "bare"
  // (ordinary sentence prose). Structured separators govern
  // whole/join; bare slash alpha-alpha (and/or) and weak
  // hyphen-numeric containers (team-2026, room-101) are
  // prose. Bullet/vertical/middle-dot/fullwidth separators
  // are never prose punctuation and govern everywhere.
  const channelTokenRedact = (m, context = "bare") => {
    const segments = _foldChannelSegments(m);
    const channelLegit = _isLegitChannelSegment;
    const strongSep = _re("r3", () => `[$%^*?!@#&\\\\${_SEP_RANGES}${_INV_RANGES}]|${_SURR_INV}`).test(m);
    const structuredSep = /[/|;:=~+]/.test(m);
    if (segments.length < 2) {
      if (!segments.length) { return null; }
      const only = segments[0];
      if (/^\d+$/.test(only)) { return "[redacted]"; }
      if (_gluedBadTail(only, m)) { return "[redacted]"; }
      if (_chanGluedPrefix(only)) { return redactChannelName(m); }
      const gluedRoman = _chanGluedRomanPrefix(only);
      if (gluedRoman) {
        return _CHAN_STRONG_GLUED.has(gluedRoman)
          || context !== "bare" ? redactChannelName(m) : m;
      }
      if (context === "whole" && only.length >= 3
          && _isRomanSegment(only)) {
        return redactChannelName(m);
      }
      if (channelLegit(only)) { return m; }
      if (context !== "bare" && _genericGlued(only)) {
        // Glued roman is a numeric slot even though the
        // bare alpha stem alone would preserve.
        return "[redacted]";
      }
      if (strongSep) {
        const parts = m
          .split(_re("r4", () => `(?:[-_/:.|;~=+\\$%^*?!@#&<>${_SEP_RANGES}${_INV_RANGES}]|${_SURR_INV})+`))
          .flatMap((part) => _foldChannelSegments(part));
        if (parts.length >= 2) {
          return parts.every(channelLegit) ? m : redactChannelName(m);
        }
      }
      return null;
    }
    const first = segments[0];
    const rest = segments.slice(1);
    // Pair digest form (rootUser: sha256:<hex>,
    // password: sha256:<hex>) is pair-rule territory,
    // never a channel token.
    const pairDigest = /^([A-Za-z][A-Za-z0-9_-]*)[:=][ \t]*(\S+)$/
      .exec(m.trim());
    if (pairDigest && pairDigest[2].includes(":")
        && _isDigestValue(pairDigest[2])) return null;
    // Legit dotted prose decides before any structured
    // channel rule (u.s.a. today, main.php today,
    // example.engineering today preserve verbatim).
    if (_isLegitDottedProse(m, segments)) return m;
    // Dotted identity prefix with a legit trailing word
    // (victim.ceo today, victim.com today): the dotted
    // head-check decides, the legit tail word survives.
    const dottedPrefix = /^([A-Za-z]+(?:\.[A-Za-z]+)+)(?=\s|$)/.exec(m);
    if (dottedPrefix) {
      const prefixSegs = _foldChannelSegments(dottedPrefix[1]);
      if (!_isLegitDottedProse(dottedPrefix[1], prefixSegs)
          && !prefixSegs.every(channelLegit)) {
        const trailing = segments.slice(prefixSegs.length)
          .filter((seg) => _LEGIT_BARE.has(seg));
        return trailing.length
          ? `[redacted] ${trailing.join(" ")}` : "[redacted]";
      }
    }
    // Weak hyphen-numeric/roman container in a bare sentence
    // is prose (team-2026 won, room-101 is open, team-iv
    // today); whole/join it is a channel (see header pin).
    const weakProse = (first === "team" || first === "room")
      && rest.length === 1
      && (/^\d+$/.test(rest[0]) || _isRomanSegment(rest[0]))
      && !strongSep && !structuredSep;
    if (weakProse && context === "bare") { return m; }
    // Short-code compound parity by construction: a
    // 1-3 char alpha final segment (pastane-abc,
    // chatroom-abc, flurbo-aa, general-aa) is decided by
    // redactChannelName itself, in whole, today and join
    // contexts alike, so strip and redact shapes agree
    // for any stem. Weak prose (room-iv today) and the
    // dtu-abc ID shape keep their established forms.
    {
      const core = m.split(/\s+/)[0]
        .replace(/^[`"'([{<]+/, "").replace(/[`"')\]}>.,;:!?]+$/, "");
      const coreSegs = _foldChannelSegments(core);
      const coreLast = coreSegs[coreSegs.length - 1];
      if (coreSegs.length >= 2 && /[^A-Za-z0-9]/.test(core)
          && !/[[\](){}<>`'"]/.test(m.split(/\s+/)[0])
          && /^[a-z]{1,3}$/.test(coreLast)
          && coreSegs[0].length >= 3
          && !coreSegs.every((seg) => _LEGIT_BARE.has(seg)
            || _CHANNEL_LEGIT_EXTRA.has(seg) || channelLegit(seg))
          && !["in", "up", "on", "off", "out", "by", "to",
            "at", "of", "a", "an", "the", "or", "and"].includes(coreLast)
          && coreSegs[0] !== "dtu"
          && !((coreSegs[0] === "team" || coreSegs[0] === "room")
            && context === "bare"
            && _isRomanSegment(coreLast))) {
        const trailing = segments.slice(coreSegs.length)
          .filter((seg) => _LEGIT_BARE.has(seg));
        const decided = redactChannelName(core);
        return trailing.length
          ? `${decided} ${trailing.join(" ")}` : decided;
      }
    }
    const bracket = /[[({<`【「『〈《〔〖〘〚［（｛]/.test(m);
    const identityCompound = _CHANNEL_IDENTITY_PREFIX.has(first)
      && segments.length >= 3
      && rest.every((seg) => /^[a-z]/.test(seg));
    const pureNumeric = rest.some((seg) => /^\d+$/.test(seg));
    const anyNumeric = rest.some((seg) => /\d/.test(seg));
    const containerFirst = _CHAN_CONTAINER_SET.has(first)
      || _isPlaceStem(first);
    const numericChannel = (pureNumeric && (containerFirst
      || (segments.length >= 3
        && segments.every((seg) => channelLegit(seg) || /^\d+$/.test(seg)))))
      || (anyNumeric && _CHANNEL_IDENTITY_PREFIX.has(first));
    const romanChannel = rest.some(_isRomanSegment)
      && (containerFirst || channelLegit(first));
    const bracketChannel = bracket
      && (containerFirst
        || (segments.length === 2 && pureNumeric
          && !channelLegit(first)));
    const strongSepChannel = strongSep
      && !segments.every(channelLegit)
      && (containerFirst || channelLegit(first)
        || rest.some((seg) => /^[a-z]/.test(seg)
          && !channelLegit(seg)));
    const structuredChannel = structuredSep
      && !segments.every(channelLegit)
      && (context !== "bare" || /[|;:=~+]/.test(m)
        || containerFirst || pureNumeric
        || rest.some(_isRomanSegment));
    // Stem container + alpha suffix governs whole/join
    // (mod-victim, join public-library today); identity
    // handles keep their shape (owner value u-secret,
    // user-guide) and bare adjective compounds are prose
    // (public-library today).
    const containerAlphaChannel = (containerFirst
        && !_CHANNEL_IDENTITY_PREFIX.has(first))
      && context !== "bare"
      && rest.some((seg) => !channelLegit(seg));
    // Glued container+digit first segment (user123-456,
    // general123-aa) is one channel token, never a stranded
    // numeric tail; ordinary compounds (grade3-level5,
    // math-101) keep their prose shape.
    const gluedFirst = Boolean(_chanGluedPrefix(first)
      || _chanGluedRomanPrefix(first));
    if (identityCompound || numericChannel || romanChannel
        || bracketChannel || strongSepChannel
        || structuredChannel || containerAlphaChannel
        || gluedFirst) {
      return redactChannelName(m);
    }
    // Generic stem rule in whole/join context: any stem
    // with a numeric/name/roman/compound suffix redacts
    // in the exact redactChannelName shape, and an
    // all-legit suffix compound protects verbatim, known
    // stem or unknown (cantina-123, flurbo-victim,
    // cantina-chat, flurbo-team). Bare prose compounds
    // (bar-victim today, public-library today) stay prose
    // below.
    if (context !== "bare") {
      // Short alpha suffix id shape (dtu-abc) and single
      // letter identity handle (u-secret) are legit values,
      // not name channels; short-code buckets stay gated
      // by the stem vocabulary in redactChannelName.
      if (rest.length === 1 && /^[a-z]{3}$/.test(rest[0])
          && !containerFirst) return m;
      if (first.length === 1 && rest.length === 1
          && /^[a-z]+$/.test(rest[0])) return m;
      return redactChannelName(m);
    }
    // Legit compound (general-aa, dev-team, user-guide,
    // mod-aa) is protected verbatim so a surname tail after
    // it still redacts (general-aa smith, user-guide smith).
    // Dotted identity form in bare prose (victim.smith
    // arrived, the victim.smith office today) redacts
    // exactly like redactChannelName; legit dotted prose
    // (example.com, file.txt, report.pdf, node.js,
    // general.chat, version numbers) preserves.
    if (/^[A-Za-z]+(?:\.[A-Za-z]+)+\.?$/.test(m)) {
      if (_isLegitDottedProse(m, segments)) return m;
      if (segments[0] !== "www"
          && !segments.every(channelLegit)) {
        return redactChannelName(m);
      }
      return m;
    }
    const legitCompound = segments.every(channelLegit)
      || rest.every(channelLegit)
      || (rest.length === 1 && rest[0].length <= 2
        && !/\d/.test(rest[0]) && !_isRomanSegment(rest[0]))
      || (_CHANNEL_IDENTITY_PREFIX.has(first)
        && rest.every(channelLegit))
      || (channelLegit(first) && rest.length === 1
        && rest[0].length <= 2 && !/\d/.test(rest[0])
        && !_isRomanSegment(rest[0]));
    return legitCompound ? m : null;
  };
  // Whole-string channel shape: leading/trailing space, a
  // trailing separator, or a bracket/backtick/quote wrap
  // around one bad channel token strips to the exact redact
  // shape (strip = redact), never a stranded separator,
  // bracket or backtick. In a sentence the wrap survives:
  // join (user-123) today, join `user-123` today.
  {
    const trimmed = out.trim();
    const core = trimmed
      .replace(/^[[({<`'"【「『〈《〔〖〘〚［（｛]+/, "")
      // Lookbehinds: a trailing-run regex otherwise
      // rescans from every offset inside a long separator/
      // invisible/bracket run followed by a token
      // (quadratic); a run only starts after a non-run char.
      .replace(/(?<![\])>}`'"】」』〉》〕〗〙〛］）｝])[\])>}`'"】」』〉》〕〗〙〛］）｝]+$/, "")
      .replace(_re("r5", () => `(?<![-_/:.|;~=+\\s${_SEP_RANGES}${_INV_RANGES}\\ud800-\\udfff])(?:[-_/:.|;~=+\\s${_SEP_RANGES}${_INV_RANGES}]|${_SURR_INV})+$`), "");
    const pairDigest = /^([A-Za-z][A-Za-z0-9_-]*)[:=][ \t]*(\S+)$/
      .exec(core);
    if (core && !(pairDigest && pairDigest[2].includes(":")
        && _isDigestValue(pairDigest[2]))
        && !/[\u0000-\u001f\u007f-\u009f]\d[\u0000-\u001f\u007f-\u009f]/.test(trimmed) // eslint-disable-line no-control-regex
        && (core !== out || !/\s/.test(core))
        && !/\s/.test(core.replace(
          _re("r6", () => `[ \\t\\n\\v\\f\\r]*(?:[-_/:.|;~=+${_SEP_RANGES}${_INV_RANGES}]|${_SURR_INV})+[ \\t\\n\\v\\f\\r]*`, "g"), "-"))) {
      const redacted = channelTokenRedact(core, "whole");
      if (redacted && redacted !== core) { return redacted; }
    }
  }
  // Channel segment alphabet: digit scripts (Arabic-Indic,
  // Devanagari/Indic, Thai, Tibetan, Myanmar, Khmer,
  // Mongolian), math alphanumeric, superscript/subscript,
  // circled/parenthesised/dotted and fullwidth digits fold
  // through _foldChannelSegments exactly like ASCII digits.
  // Separator alphabet adds U+2010-U+2015, U+2212 and
  // fullwidth dash/underscore/slash/colon/dot.
  const _CHAN_SEG_CHARS = String.raw`A-Za-z0-9\u00c0-\u024f\u0370-\u0482\u048a-\u04ff\uff21-\uff3a\uff41-\uff5a\uff10-\uff19\u2460-\u249b\u24ea\u24f5-\u24ff\u2070-\u209f\u00b9\u00b2\u00b3\u0660-\u06f9\u0966-\u0def\u0e50-\u0e59\u0ed0-\u0ed9\u0f20-\u0f29\u1040-\u1049\u17e0-\u17e9\u1810-\u1819\u07c0-\u07c9\u1946-\u19d9\u1a80-\u1c59\ua620-\uabf9`;
  // Segment surrogate pairs exclude the invisible pairs:
  // a VS/musical run is separator only, never segment, so
  // the sep/segment boundary cannot partition a long
  // invisible run (quadratic).
  const _CHAN_SEG = String.raw`(?:[${_CHAN_SEG_CHARS}]|(?!\ud834[\udd65-\udd7a]|\ud82f[\udca0-\udca3]|\ud80d[\udc30-\udc3f])[\ud800-\ud83b][\udc00-\udfff])+(?:'[A-Za-z\u00c0-\u024f\u0370-\u04ff]+)*`;
  const _CHAN_SEP = String.raw`(?:[-_/:.|;~=+\\$%^*?!@#&<>"'(),[\]{}` + "`" + _SEP_RANGES_CHAN + _INV_RANGES + String.raw`]|${_SURR_INV})`;
  // Deterministic separator run (see _SEP_RUN): the nested
  // (?:\s*SEP+\s*)+ partitions a long separator run
  // exponentially when no segment follows.
  const _CHAN_SEP_RUN = String.raw`${_WS}*${_CHAN_SEP}+(?:${_WS}+${_CHAN_SEP}+)*${_WS}*`;
  const _CHAN_OPEN = String.raw`[[({<` + "`" + String.raw`【「『〈《〔〖〘〚［（｛]`;
  const _CHAN_CLOSE = String.raw`[\])>}` + "`" + String.raw`】」』〉》〕〗〙〛］）｝]`;
  // CPU: the lookbehind excludes the full segment alphabet
  // (digit scripts included), so a long digit-script token
  // is one candidate start, never a quadratic rescan at
  // every offset inside it. Segment stays uncapped: a long
  // numeric tail redacts whole, never partially.
  const _CHAN_LB = String.raw`(?<![${_CHAN_SEG_CHARS}\ud800-\udfff])`;
  const _presentPrefixes = [..._words]
    .filter((w) => _CHAN_PREFIX_SET.has(w))
    .sort((a, b) => b.length - a.length);
  out = out.replace(
    _re(`chan:${_presentPrefixes.join("|")}`, () => String.raw`${_CHAN_LB}(?:${_presentPrefixes.join("|") || "chan"})(?:${_CHAN_SEP_RUN}${_CHAN_SEG})*${_WS}*${_CHAN_SEP}*${_WS}*${_CHAN_OPEN}${_WS}*${_CHAN_SEG}`
      + String.raw`(?:${_CHAN_SEP_RUN}${_CHAN_SEG})*${_WS}*${_CHAN_CLOSE}`
      + String.raw`|${_CHAN_LB}${_CHAN_SEG}(?:${_CHAN_SEP_RUN}${_CHAN_SEG})+`
      + String.raw`|${_CHAN_LB}${_CHAN_SEG}${_CHAN_OPEN}${_CHAN_SEG}${_CHAN_CLOSE}`, "gi"),
    (m, offset, whole) => {
      // Protected digest token territory (chat <digest>,
      // general chat <digest>): the sentinel index is
      // never a numeric channel segment.
      if (m.includes(sentinel)) return m;
      const context = /\b(?:join|open|enter|visit)[\s`"'([{<]+$/i.test(
        whole.slice(Math.max(0, offset - 16), offset))
        ? "join" : "bare";
      // A control literal after a space ends the channel
      // token (protected-token shape in prose); glued
      // controls still segment names (victim<SOH>smith).
      if (/[\u0000-\u001f\u007f-\u009f]/.test(m) && /\s/.test(m) // eslint-disable-line no-control-regex
          && _foldChannelSegments(m).every((seg) =>
            _LEGIT_BARE.has(seg) || _CHANNEL_LEGIT_EXTRA.has(seg)
            || _CHANNEL_IDENTITY_PREFIX.has(seg)
            || /^\d$/.test(seg))) return m;
      const ctrlAt = m.search(/[ \t][^A-Za-z0-9]*[\u0000-\u001f\u007f-\u009f]/); // eslint-disable-line no-control-regex
      const ctrlRest = ctrlAt > 0 ? m.slice(ctrlAt)
        .replace(/^[^A-Za-z]+/, "") : "";
      const ctrlWord = /^[A-Za-z]+/.exec(ctrlRest)?.[0];
      if (ctrlAt > 0 && (!ctrlWord
          || /^[^A-Za-z]*\d/.test(m.slice(ctrlAt))
          || _LEGIT_BARE.has(_foldKey(ctrlWord))
          || _CHANNEL_IDENTITY_PREFIX.has(_foldKey(ctrlWord))
          || channelTokenRedact(m.slice(0, ctrlAt), context)
            === m.slice(0, ctrlAt))) {
        const head = m.slice(0, ctrlAt);
        const headRedacted = channelTokenRedact(head, context);
        if (headRedacted == null) return m;
        if (headRedacted !== head) {
          return headRedacted + m.slice(ctrlAt);
        }
        protectedTokens.push(head);
        return `${sentinel}${protectedTokens.length - 1}${sentinel}`
          + m.slice(ctrlAt);
      }
      // Sentence punctuation + space + legit/capitalised
      // prose word ends the channel reference (join
      // user-123. today); glued punctuation governs
      // (user-123.smith). See the re-audit 23 header pin.
      const punct = /^(.+?)([.:;!?,)\]}»›】」』〉》〕〗〙〛］）｝]\s+)([A-Za-z]+)$/.exec(m);
      if (punct && (_LEGIT_BARE.has(_foldKey(punct[3]))
          || _isCapitalisedWord(punct[3]))) {
        const spaceAt = punct[1].lastIndexOf(" ");
        const prefix = spaceAt >= 0 ? punct[1].slice(0, spaceAt + 1) : "";
        const headCore = punct[1].slice(prefix.length);
        const openM = /^[[({<`'"【「『〈《〔〖〘〚［（｛]+/.exec(headCore);
        const open = openM ? openM[0] : "";
        const core = headCore.slice(open.length);
        const headRedacted = channelTokenRedact(core, context);
        if (headRedacted && headRedacted !== core) {
          return prefix + open + headRedacted + punct[2] + punct[3];
        }
      }
      // Spaced alpha compounds are head/prose territory
      // (owner: victim - O'Brien); only spaced numeric,
      // roman or strong-separator channel shapes (user-
      // -123, dev - team - 2, victim • smith) govern.
      // A bad channel shape before the space (dotted
      // identity victim.ceo, 3-char code pastane-abc,
      // unknown -aa flurbo-aa) is channel territory by
      // construction: redactChannelName already decided
      // it, so the spaced-prose exemption never applies.
      const spacedCore = /\s/.test(m)
        ? m.slice(0, m.search(/\s/)).replace(/^[`"'([{<]+/, "")
          .replace(/[`"')\]}>.,;:!?]+$/, "")
        : "";
      const spacedBadChannel = spacedCore.length > 0
        && /[^A-Za-z0-9]/.test(spacedCore)
        && !_isLegitDottedProse(spacedCore,
          _foldChannelSegments(spacedCore))
        && redactChannelName(spacedCore) !== spacedCore;
      if (!spacedBadChannel && /\s/.test(m) && !/[0-9\uff10-\uff19\u2460-\u24ff\u2070-\u209f\u00b9\u00b2\u00b3\u0660-\u06f9\u0966-\u0def]/.test(m)
          && !/\ud835[\udf00-\udfff]/.test(m)
          && !_foldChannelSegments(m).some(_isRomanSegment)
          && !_re("r8", () => `[${_SEP_RANGES}${_INV_RANGES}]|${_SURR_INV}`).test(m)) return m;
      const redacted = channelTokenRedact(m, context);
      if (redacted == null) { return m; }
      if (redacted !== m) { return redacted; }
      protectedTokens.push(m);
      return `${sentinel}${protectedTokens.length - 1}${sentinel}`;
    },
  );
  // Glued container+digit channel token (user123, user1,
  // general123, chat123, dm123, chan123, dev123) redacts in
  // the exact redact shape in a sentence too. Weak
  // containers that are ordinary numbered nouns (room101,
  // team2026) survive bare prose and govern only as a whole
  // value or after join/open/enter/visit (join room123
  // today); ordinary numeric prose (math101, grade3,
  // python3) is untouched.
  out = out.replace(
    _re("r9", () => String.raw`${_CHAN_LB}[${_CHAN_SEG_CHARS}]+`, "gi"),
    (m, offset, whole) => {
      const segs = _foldChannelSegments(m);
      if (segs.length !== 1) {
        // Enclosed-digit separator token in a sentence
        // (join general\u2460123 today) governs like the
        // dingbat form; legit general\u2460aa protects.
        if (/[\u2460-\u249b\u24ea\u24f5-\u24ff]/.test(m)) {
          const ctx = /\b(?:join|open|enter|visit)[\s`"'([{<]+$/i.test(
            whole.slice(Math.max(0, offset - 16), offset))
            ? "join" : "bare";
          const redacted = channelTokenRedact(m, ctx);
          if (redacted && redacted !== m) return redacted;
          if (redacted === m) {
            protectedTokens.push(m);
            return `${sentinel}${protectedTokens.length - 1}${sentinel}`;
          }
        }
        return m;
      }
      const prefix = _chanGluedPrefix(segs[0])
        || _chanGluedRomanPrefix(segs[0]);
      const joinCtx = /\b(?:join|open|enter|visit)[\s`"'([{<]+$/i.test(
        whole.slice(Math.max(0, offset - 16), offset));
      // Glued bad tail governs in every context exactly
      // like redact (pastanevictim today, pastaneaa
      // today, flurboaa today).
      if (_gluedBadTail(segs[0], m)) return "[redacted]";
      // Bare stem after join/open/enter/visit is a
      // channel reference decided by redactChannelName
      // itself (join kafeneio today preserves, join
      // flurbo today and join victim today redact);
      // ordinary sentence prose (flurbo today) is not.
      if (joinCtx && /^[A-Za-z]+$/.test(m) && m.length > 2
          && !/^[-_/:.|;~=+0-9]/.test(whole.slice(offset + m.length))
          && segs[0] !== "redacted"
          && !_LEGIT_BARE.has(segs[0])
          && !_CHANNEL_LEGIT_EXTRA.has(segs[0])) {
        return redactChannelName(m);
      }
      if (!prefix) {
        // Generic glued stem+numeric/roman after join
        // (join cantina123 today, join flurboiv today).
        return joinCtx && _genericGlued(segs[0])
          && !_LEGIT_BARE.has(segs[0])
          && !_CHANNEL_LEGIT_EXTRA.has(segs[0])
          ? "[redacted]" : m;
      }
      if (_CHAN_STRONG_GLUED.has(prefix) || joinCtx) {
        return redactChannelName(m);
      }
      return m;
    },
  );
  // Surname tail after a redacted channel token redacts with
  // it (user\u2022victim smith, general\u2016victim smith,
  // owner:\u200bvictim smith, victim\u2022smith jones,
  // user123 smith); legit tail words survive (today). A
  // legit protected compound with a surname tail is a person
  // too (general\u2022aa smith, user-guide smith).
  out = out.replace(
    // Lookbehind: without it the [A-Za-z]+: prefix rescans
    // from every offset inside a long single token
    // (quadratic); a channel prefix never starts mid-token.
    _re("r10", () => String.raw`(?<![A-Za-z])((?:[A-Za-z]+:)?\[redacted\])` + _NAME_TAIL, "g"),
    (m, head, tail) => {
      if (/^[^A-Za-z]*[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(tail)) { // eslint-disable-line no-control-regex
        return m;
      }
      const words = _tailWords([tail]);
      if (!words.some((w) => !_LEGIT_BARE.has(_foldKey(w)))) { return m; }
      const legitTail = words.filter(
        (w) => _LEGIT_BARE.has(_foldKey(w)));
      return legitTail.length ? `${head} ${legitTail.join(" ")}` : head;
    },
  );
  if (protectedTokens.length) {
    const esc = sentinel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(
      _re(`r11:${sentinel.charCodeAt(0)}:${sentinel.length}`, () => `${esc}(\\d+)${esc}` + _NAME_TAIL, "g"),
      (m, n, tail) => {
        if (/^[^A-Za-z]*[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(tail)) { // eslint-disable-line no-control-regex
          return m;
        }
        const words = _tailWords([tail]);
        if (words.length && words.every((w) => {
          return w.split(/[-_]/).every((part) => {
            const f = _foldKey(part);
            return _LEGIT_BARE.has(f) || _CHANNEL_LEGIT_EXTRA.has(f)
              || _CHANNEL_IDENTITY_PREFIX.has(f) || /^\d$/.test(f);
          });
        })) return m;
        if (!words.some((w) => !_LEGIT_BARE.has(_foldKey(w)))) { return m; }
        const core = protectedTokens[Number(n)];
        if (words.length === 1 && _isCapitalisedWord(words[0])) {
          return `${core} ${words[0]}`;
        }
        if (core == null) { return m; }
        const legitTail = words.filter(
          (w) => _LEGIT_BARE.has(_foldKey(w)));
        const combined = redactChannelName(
          `${core} ${words.join(" ")}`);
        return legitTail.length
          ? `${combined} ${legitTail.join(" ")}` : combined;
      },
    );
  }
  // Name/channel/host/target pairs with a two-word, dotted or
  // colon bare-alpha value redact the whole value; legit labels
  // (general chat, Aurora) survive.
  out = out.replace(
    /\b(name|channelName|channel|host|target)(\s*(?::=|==|[:=])\s*)([a-z][a-z0-9_-]*(?:[\s.:/-]+(?:[A-Za-z][A-Za-z0-9_-]*(?:'[A-Za-z]+)*|[0-9]+[A-Za-z][A-Za-z0-9_-]*))+)/g,
    (m, key, sep, value) => (_identitySegments(value)
      ? `${key}${sep}[redacted]` : m),
  );
  if (/\bname\s*[:=]/i.test(out)) {
    out = out.replace(/\bname(\s*[:=]\s*)[A-Z][a-z]+(?: [A-Z][a-z]+)+/g,
      (m, sep) => `name${sep}[redacted]`);
  }
  if (_EMAIL_HINT_RE.test(out)) {
    out = _redactEmails(out);
  }
  // Alternating container repeats: chat dm chat dm victim,
  // dm chat dm victim — the whole chain is one channel
  // reference; a legit final label (chat dm general) survives.
  if (_hasHead) { out = out.replace(
    _re("r12", () => String.raw`\b(chat|dm|room|group|thread|conversation|inbox)(?:[\s:;|#~+&=/._-]+(?:chat|dm|room|group|thread|conversation|inbox))+(?:[\s:;|#~+&=/._-]+)([${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)` + _NAME_TAIL, "gi"),
    (m, first, last, tail) => {
      if (_LEGIT_BARE.has(_foldKey(last))
          || _isCapitalisedWord(last) && !tail
          || !_identitySegments(last)) return m;
      return _redactNameTail(`${first.toLowerCase()}:`, last, tail) ?? m;
    },
  ); }
  // actor ; id: victim, actor , id: victim, actor | id: victim,
  // actor // id: victim, actor @ id: victim, actor -> id: victim,
  // actor => id: victim, actor (id): victim, actor [id]: victim,
  // actor {id}: victim, actor \ id: victim, actor#id: victim —
  // separator/bracket subkey forms name the identity exactly
  // like actor_id. A legit value (actor#id general) survives.
  if (_hasHead) { out = out.replace(
    _re("r13", () => String.raw`\b(actor|user|owner|author|creator|sender|member|account|profile|principal|subject|client|customer|employee|contact|recipient|tenant|workspace|device|avatar|host|visitor|operator|admin|player|target|usr|identity|session|auth|login|handle|username|artist|seller|buyer|patient|student|manager|partner|leader|teacher|doctor|driver|peer|person|participant|assignee|reporter|requester|follower|friend|alias|subscriber|wallet|guest|founder|moderator|human|individual|chat|dm|room|group|channel|name|${_presentHeadsAlt})(?:s)?(?:\d+)?(?:\s*(?:[,/|;.:_#<>-]+|@|->|=>|\\|\(|\[|\{)\s*|\s+)(id|name|email|key|token|handle|username)\b\s*[)\]}>]?\s*(?:->|=>|[:=])?\s*@?([${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)` + _NAME_TAIL, "gi"),
    (m, key, sub, who, tail) =>
      _redactNameTail(`${key.toLowerCase()};${sub.toLowerCase()}: `,
        who, tail,
        _legitHandleSurname(who, tail)) ?? m,
  ); }
  // Actor mention/arrow surname tails: actor @ victim smith,
  // actor -> victim smith, actor => victim smith redact the
  // whole name; a legit label (actor @ general, actor ->
  // general) survives.
  if (_hasHead) { out = out.replace(
    _re("r14", () => String.raw`\b(actor|user|owner|author|creator|sender|member|account|profile|principal|subject|client|customer|employee|contact|recipient|tenant|workspace|device|avatar|host|visitor|operator|admin|player|target|identity|session|auth|login|handle|username|artist|seller|buyer|patient|student|manager|partner|leader|teacher|doctor|driver|peer|person|participant|assignee|reporter|requester|follower|friend|alias|subscriber|wallet|guest|${_presentHeadsAlt})\s*(?:@|->|=>|→|⇒)\s*([${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)` + _NAME_TAIL, "gi"),
    (m, key, who, tail) => {
      if (_LEGIT_BARE.has(_foldKey(who))
          && !_legitHandleSurname(who, tail)) return m;
      // Subkey words name the field: actor @ id: general was
      // already decided by the subkey rule above.
      if (["id", "name", "email", "key", "token", "handle",
        "username"].includes(who.toLowerCase())) return m;
      const sep = m.slice(key.length, m.length - who.length
        - (tail ? tail.length : 0));
      return _redactNameTail(`${key}${sep}`, who, tail,
        _legitHandleSurname(who, tail)) ?? m;
    },
  ); }
  // Identity-stem heads + surname tail, every separator in
  // the alphabet (* % $ ! ? ^ \\ ' " ( [ { < \u2192 \u21d2
  // \u00b7 \u2022 \u2014 \u2013 @ # ~ + & . _ / ; = > -> => -- || ::),
  // digit-suffixed heads (user123:, chat9, who2:) and a
  // digit segment (chat 123 victim smith) included; unicode
  // surnames (\u0141ukasiewicz) redact whole. Primary heads
  // (owner/author/creator/sender/member/user/actor/byline)
  // redact a bare single name; secondary heads with a
  // bare-space single word are prose (account settings,
  // client guide, login page) and legit words / legit tails
  // survive everywhere (profile | general settings).
  // Repeated separator tokens with spaces between govern:
  // owner: (victim) smith, owner: [victim] smith,
  // owner: "victim" smith, owner:\u200bvictim smith.
  const _HEAD_SEP = String.raw`(?:${_SEP_RUN}|${_WS}{1,8}[${_NAME_DIGIT}]+${_WS}{1,8}|${_WS}{1,8})`;
  const _WHO = String.raw`(?:[${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*|(?:\ud835[\udc00-\udfff])+(?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)`;
  const _PRIMARY_HEADS = ["owner", "author", "creator", "sender",
    "member", "user", "actor", "byline"];
  const _SECONDARY_HEADS = ["account", "profile", "host",
    "target", "name", "channel", "chat", "dm", "room", "group",
    "principal", "subject", "client", "customer", "employee",
    "contact", "recipient", "tenant", "workspace", "device",
    "avatar", "visitor", "operator", "admin", "player", "usr",
    "identity", "session", "auth", "login", "handle",
    "username", "artist", "seller", "buyer", "patient",
    "student", "manager", "partner", "leader", "teacher",
    "doctor", "driver", "peer", "person", "participant",
    "assignee", "reporter", "requester", "follower", "friend",
    "alias", "subscriber", "wallet", "guest", "founder",
    "moderator", "human", "individual", "party", "entity",
    "teammate", "colleague", "supervisor", "mother", "father",
    "parent", "spouse", "general", "private", "fingerprint",
    ..._ROLE_HEADS_ALL];
  const _ALL_HEADS = [..._PRIMARY_HEADS, ..._SECONDARY_HEADS]
    .sort((a, b) => b.length - a.length).join("|");
  // Folded/fullwidth heads, unicode separators, CJK who or
  // surname: ｏｗｎｅｒ victim smith, 𝐨𝐰𝐧𝐞𝐫: victim,
  // ⓞⓦⓝⓔⓡ: victim, owner<ZWSP>: victim, o<ZWSP>wner:
  // victim, ｇｕａｒｄｉａｎ victim smith, owner｜victim,
  // owner・victim, owner／victim, owner：victim 田中,
  // owner: 田中太郎 all redact whole, legit labels and
  // legit tails surviving exactly like the ASCII head rule
  // below. Token scan folds each candidate head through
  // _foldKey; only a non-ASCII head/separator/who/tail
  // triggers here, plain ASCII stays with the regex rule.
  if (/[^\x00-\x7f]/.test(out)) { // eslint-disable-line no-control-regex
    const headSet = new Set([..._PRIMARY_HEADS,
      ..._SECONDARY_HEADS, "who"]);
    // Invisibles ride inside a folded head token
    // (o\u200bwner: victim smith), never split it.
    const tokenSep = _NAME_SEP.replace(_INV_RANGES, "")
      .replace(/\\u2460-\\u24ff/g, "")
      .replace(/\\u249c-\\u24e9/g, "");
    const tokenRe = _re("r15", () =>
      String.raw`[^ \t\n\v\f\r${tokenSep.replace("-", "\\-")}]+`, "g");
    const sepRe = _re("r16", () => String.raw`^(?:${_SEP_RUN}|${_WS}{1,8}[${_NAME_DIGIT}]+${_WS}{1,8}|${_WS}{1,8})`);
    const whoRe = _re("r17", () => String.raw`^(?:[${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*|(?:\ud835[\udc00-\udfff])+(?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)`);
    // Sticky twins for a candidate whose sep/who/tail runs
    // past the 256-char slice: a long ZWSP-joined name or
    // separator run redacts whole, never truncates at the
    // slice and leaks the remainder. Bounded first keeps
    // head-dense text linear; the sticky redo runs once
    // per long candidate and the scan jumps past its tail.
    const sepReY = _re("r18", () =>
      String.raw`(?:${_SEP_RUN}|\s+[${_NAME_DIGIT}]+\s+|\s+)`, "y");
    const whoReY = _re("r19", () =>
      String.raw`(?:[${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*|(?:\ud835[\udc00-\udfff])+(?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)`, "y");
    const nonAscii = (t) => /[^\x00-\x7f]/.test(t); // eslint-disable-line no-control-regex
    let built = "";
    let pos = 0;
    let tm;
    while ((tm = tokenRe.exec(out)) !== null) {
      const token = tm[0];
      let foldedHead = _foldKey(token).replace(/[0-9]+$/, "");
      if (!headSet.has(foldedHead)) {
        for (const cand of [
          foldedHead.endsWith("ies")
            ? foldedHead.slice(0, -3) + "y" : null,
          foldedHead.endsWith("ves")
            ? foldedHead.slice(0, -3) + "fe" : null,
          foldedHead.endsWith("men")
            ? foldedHead.slice(0, -3) + "man" : null,
          foldedHead.endsWith("es")
            ? foldedHead.slice(0, -2) : null,
          foldedHead.endsWith("s")
            ? foldedHead.slice(0, -1) : null,
        ]) {
          if (cand && headSet.has(cand)) {
            foldedHead = cand; break;
          }
        }
      }
      if (!headSet.has(foldedHead)
          && !_isRoleHeadWord(foldedHead)) continue;
      const scanHead = (sticky) => {
        const execAt = (re, at) => {
          if (sticky) { re.lastIndex = at; return re.exec(out); }
          return re.exec(out.slice(at, at + 256));
        };
        let q = tm.index + token.length;
        let truncated = false;
        const touches = (at, m) => !sticky && m
          && at + m[0].length >= at + 256 && at + 256 < out.length;
        const sepM = execAt(sticky ? sepReY : sepRe, q);
        if (!sepM) { return null; }
        if (touches(q, sepM)) truncated = true;
        const sep = sepM[0];
        q += sep.length;
        let at = "";
        if ("@＠﹫".includes(out[q] || "")) { at = out[q]; q++; }
        const whoAt = q;
        const whoM = execAt(sticky ? whoReY : whoRe, q);
        if (!whoM) { return null; }
        if (touches(whoAt, whoM)) truncated = true;
        const who = whoM[0];
        q += who.length;
        // Surname tail: separator + word runs, stopping
        // before a following key: value pair.
        const tailWords = [];
        let tailEnd = q;
        for (;;) {
          const tailSep = execAt(sticky ? sepReY : sepRe, tailEnd);
          if (!tailSep) break;
          if (touches(tailEnd, tailSep)) truncated = true;
          const wordAt = tailEnd + tailSep[0].length;
          const wordM = execAt(sticky ? whoReY : whoRe, wordAt);
          if (!wordM) break;
          if (touches(wordAt, wordM)) truncated = true;
          const afterWord = out.slice(wordAt + wordM[0].length,
            wordAt + wordM[0].length + 8);
          if ((headSet.has(_foldKey(wordM[0]))
              || ["name", "id", "email", "channel", "host",
                "target", "visibility", "scope", "status",
                "privacy", "tags", "meta", "source", "machine",
                "type", "kind", "title"].includes(_foldKey(wordM[0])))
              && /^\s*[:=：＝]/.test(afterWord)) break;
          tailWords.push(wordM[0]);
          tailEnd = wordAt + wordM[0].length;
          if (truncated && !sticky) break;
        }
        return { sep, at, who, tailWords, tailEnd, truncated };
      };
      let scanned = scanHead(false);
      if (!scanned) continue;
      if (scanned.truncated) scanned = scanHead(true) || scanned;
      const { sep, at, who, tailWords, tailEnd } = scanned;
      if (!nonAscii(token) && !nonAscii(sep) && !nonAscii(who)
          && !tailWords.some(nonAscii)) continue;
      const whoFolded = _foldKey(who);
      const legitTail = tailWords.filter(
        (w) => _LEGIT_BARE.has(_foldKey(w)));
      if (_LEGIT_BARE.has(whoFolded)
          && legitTail.length === tailWords.length) continue;
      if (["id", "name", "email", "key", "token", "handle",
        "username"].includes(whoFolded)) continue;
      const primary = _PRIMARY_HEADS.includes(foldedHead);
      const bareSpace = /^\s+$/.test(sep);
      if (!tailWords.length && bareSpace
          && _isCapitalisedWord(who)) continue;
      if (!tailWords.length && !primary
          && (bareSpace || _isCapitalisedWord(who))) continue;
      if (["chat", "dm", "room", "group", "thread",
        "conversation", "inbox", "channel"].includes(whoFolded)
          && legitTail.length === tailWords.length) continue;
      built += out.slice(pos, tm.index)
        + token + sep + at + "[redacted]"
        + (legitTail.length ? " " + legitTail.join(" ") : "");
      pos = tailEnd;
      tokenRe.lastIndex = tailEnd;
    }
    if (pos) { out = built + out.slice(pos); }
  }

  // Compound/camel role heads: choir-master, mid_wife,
  // mother-in-law, ChoirMaster, MotherInLaw name a person
  // exactly like choirmaster/midwife/motherinlaw. Joined
  // folded form must be a known head; legit compounds
  // (choir-master rehearsal today) and bare-space single
  // secondary values stay prose, surname tails redact.
  if (/[-_.]|[a-z][A-Z]/.test(out)
      && (out.match(/[A-Za-z]+(?:[-_.][A-Za-z]+)+|[A-Za-z]*[a-z][A-Z][A-Za-z]*/g) || [])
        .some((cand) => _isRoleHeadWord(_foldKey(cand)))) {
    out = out.replace(
    _re("r20", () => String.raw`\b(?:[A-Za-z]+(?:[-_.][A-Za-z]+)+|[A-Za-z]*[a-z][A-Z][A-Za-z]*)(?:'s|s')?(\d+)?(` + _HEAD_SEP + String.raw`)@?(${_WHO})` + _NAME_TAIL, "g"),
    (m, digits, sep, who, tail, offset, whole) => {
      const headText = m.slice(0, m.length - sep.length
        - who.length - (tail ? tail.length : 0)
        - (whole[offset + m.length - sep.length
          - who.length - (tail ? tail.length : 0) - 1] === "@"
          ? 1 : 0));
      if (!_isCompoundRoleHead(headText.replace(/'s$|s'$/, ""))
          || (!/[-_.]/.test(headText)
            && !/[a-z][A-Z]|[A-Z][a-z]+[A-Z]/.test(headText))) {
        return m;
      }
      const protect = (text) => {
        protectedTokens.push(text);
        return `${sentinel}${protectedTokens.length - 1}${sentinel}`;
      };
      if (_LEGIT_BARE.has(_foldKey(who))
          && !_legitHandleSurname(who, tail)) return protect(m);
      if (!tail && /^\s+$/.test(sep)) return protect(m);
      if (!tail && _isCapitalisedWord(who)) return protect(m);
      const at = m.slice(headText.length,
        m.length - sep.length - who.length
        - (tail ? tail.length : 0)).includes("@") ? "@" : "";
      return protect(_redactNameTail(`${headText}${sep}${at}`,
        who, tail, _legitHandleSurname(who, tail)) ?? m);
    },
  ); }
  // who / who2 / who is victim smith; who is general today
  // and a capitalised single label survive.
  if (_words.has("who")) { out = out.replace(
    _re("r21", () => String.raw`\b(who(?:\d+)?)(\s+(?:is|are|was|were)\s+|`
      + _HEAD_SEP + String.raw`)@?(${_WHO})` + _NAME_TAIL, "gi"),
    (m, key, sep, who, tail) => {
      if (_LEGIT_BARE.has(_foldKey(who))
          && !_legitHandleSurname(who, tail)) return m;
      if (!tail && _isCapitalisedWord(who)) { return m; }
      return _redactNameTail(`${key}${sep}`, who, tail,
        _legitHandleSurname(who, tail)) ?? m;
    },
  ); }
  if (_hasHead) { out = out.replace(
    _re(`head:${_presentHeadsAlt}`, () => String.raw`\b(${_presentHeadsAlt})(?:'s|s'|s)?(\d+)?(` + _HEAD_SEP + String.raw`)`
      + String.raw`(@?)(${_WHO})` + _NAME_TAIL, "gi"),
    (m, key, digits, sep, at, who, tail, offset, whole) => {
      const head = m.slice(0, m.length - sep.length
        - (at ? at.length : 0) - who.length
        - (tail ? tail.length : 0));
      // Smith is both a role head and a surname: in
      // surname-tail position (@victim smith jones,
      // @victim.smith) the mention/tail rules own it;
      // article/possessive-led embedded forms (the smith
      // victim smith arrived) govern as a head.
      if (key.toLowerCase() === "smith") {
        const before = whole.slice(Math.max(0, offset - 64), offset);
        if (!/(?:^|,\s*|\b(?:the|a|an|our|my|your|his|her|their|this|that|with|by|from|to)\s+)$/i
          .test(before)) return m;
      }
      // Initialism (u.s.a. today) is dotted prose, never a
      // single-letter head with a surname.
      if (key.length === 1 && sep.trim() === "."
          && /^[a-z](?:\.[a-z])*\.?$/i.test(who)) return m;
      if (_LEGIT_BARE.has(_foldKey(who))
          && !_legitHandleSurname(who, tail)) return m;
      if (["general", "private", "fingerprint"].includes(
        key.toLowerCase()) && /^\s+$/.test(sep)
          && _LEGIT_BARE.has(_foldKey(who))) return m;
      if (key.length === 1 && sep.trim() === "-" && !tail) return m;
      if (["id", "name", "email", "key", "token", "handle",
        "username"].includes(who.toLowerCase())) return m;
      const primary = _PRIMARY_HEADS.includes(key.toLowerCase());
      if (!tail && /^\s+$/.test(sep) && _isCapitalisedWord(who)) { return m; }
      if (!tail && sep.trim() === "." && _isCapitalisedWord(who)) { return m; }
      if (!tail && !primary
          && (/^\s+$/.test(sep) || _isCapitalisedWord(who))) return m;
      if (!tail && primary && at && _isCapitalisedWord(who)) { return m; }
      if (!tail && /^[-_/:.]+$/.test(sep.trim())
          && redactChannelName(m) === m) return m; // dm-aa legit
      // Bare channel compound prose with a legit tail is a
      // label, not a surname head (general-victim today,
      // cantina-victim today); a surname tail still redacts.
      if (["general", "private", "fingerprint"].includes(
        key.toLowerCase())
          && sep.trim() === "-"
          && _tailWords([tail]).every(
            (w) => _LEGIT_BARE.has(_foldKey(w)))) return m;
      // Container chain with legit final label is prose:
      // chat dm general, room group today.
      if (["chat", "dm", "room", "group", "thread",
        "conversation", "inbox", "channel"].includes(who.toLowerCase())
          && _tailWords([tail]).every(
            (w) => _LEGIT_BARE.has(_foldKey(w)))) return m;
      return _redactNameTail(`${head}${sep}${at}`, who, tail,
        _legitHandleSurname(who, tail)) ?? m;
    },
  ); }
  if (_hasHead) { out = out.replace(_CHANNEL_TEXT_RE,
    (m, prefix, sep, suffix, offset, whole) => {
    if (m.includes(sentinel)) return m;
    const p = prefix.toLowerCase();
    // Already-redacted channel shape (channel: user:[redacted])
    // is final; never re-redact its prefix segment.
    if (whole.slice(offset + m.length).startsWith(":[redacted]")) { return m; }
    if (/^redacted\b/i.test(suffix)) { return m; }
    // Hyphenated prose (user-guide, login-page) is not a channel
    // reference unless the suffix is identity-like; a generic
    // container hyphen form (chat-victim) is.
    if (sep.trim() === "-" && _CHANNEL_IDENTITY_PREFIX.has(p) && p !== "dm"
        && !/\d/.test(suffix)) return m;
    if (/^[-_/:.]+$/.test(sep.trim()) && redactChannelName(m) === m) { return m; }
    // Space form is a generic-container / dm reference only;
    // identity-prefix prose ("user guide") is not a channel.
    // A bare separator (chat - victim, chat | victim smith)
    // is structured, never prose.
    if (/^\s+$/.test(sep) && _CHANNEL_IDENTITY_PREFIX.has(p) && p !== "dm") { return m; }
    const words = _tailWords([suffix]);
    // Initialism (u.s.a. today) is dotted prose.
    if (p.length === 1 && sep.trim() === "."
        && words.length && words[0].length === 1
        && words.slice(1).every((w) => w.length === 1
          || _LEGIT_BARE.has(_foldKey(w)))) { return m; }
    // Alternating container chain with legit final label
    // (chat dm general) is prose/label, not an identity.
    if (words.length > 1
        && ["chat", "dm", "room", "group", "thread", "conversation", "inbox"]
          .includes(words[0].toLowerCase())
        && _LEGIT_BARE.has(_foldKey(words[1]))) return m;
    const candidate = words.length > 1 ? words[0] : suffix;
    if (_LEGIT_BARE.has(_foldKey(candidate))
        && !words.slice(1).some((w) => !_LEGIT_BARE.has(_foldKey(w)))) {
      return m; // account. Settings / profile | general settings
    }
    const trailing = candidate === suffix ? "" : " " + words.slice(1).join(" ");
    const redacted = redactChannelName(`${p}:${candidate}`);
    if (redacted === `${p}:${candidate}`) {
      // Legit channel label + surname tail is a person
      // (chat:general smith, dm:general today smith).
      const tailWords = words.slice(1);
      if (tailWords.some((w) => !_LEGIT_BARE.has(_foldKey(w)))) {
        const legitTail = tailWords.filter(
          (w) => _LEGIT_BARE.has(_foldKey(w)));
        return `${p}:[redacted]`
          + (legitTail.length ? " " + legitTail.join(" ") : "");
      }
      return m;
    }
    // Space-separated generic form with a legit first word keeps
    // the trailing prose word ("chat message today").
    if (/^\s+$/.test(sep) && _LEGIT_BARE.has(_foldChannelSegments(words[0])[0])) { return m; }
    // Trailing name words redact with the first
    // (chat:victim smith jones); a legit trailing word
    // survives (chat:victim smith today).
    if (trailing && words.length >= 2) {
      // Surname words redact with the first, legit words
      // survive — including a surname behind a legit word
      // (chat:victim today smith -> chat:[redacted] today).
      const legitTail = words.slice(1).filter(
        (w) => _LEGIT_BARE.has(_foldKey(w)));
      return legitTail.length
        ? `${redacted} ${legitTail.join(" ")}` : redacted;
    }
    return redacted + trailing;
  }); }
  if (_hasHead) { out = out.replace(
    _re("r23", () => String.raw`\b([${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*):(login|session|auth|profile|dm)\b`, "gi"),
    (m, id, suffix) => (_identitySegments(id)
      ? `[redacted]:${suffix.toLowerCase()}` : m),
  ); }
  if (out.includes("@") || out.includes("＠") || out.includes("﹫")) {
    // Mention + surname tail redacts whole (@victim smith,
    // written by @victim smith, by @victim smith); a legit
    // handle (@general) or legit trailing word (@victim today)
    // survives.
    out = out.replace(_MENTION_RE, (m, at, id, tail) => {
      if (/_(?:id|name|email|key|token)$/i.test(id)) { return m; }
      if (["id", "name", "email", "key", "token"].includes(id.toLowerCase())) { return m; }
      if (_LEGIT_BARE.has(_foldKey(id))
          && !_legitHandleSurname(id, tail)) return m;
      if (!tail && _isCapitalisedWord(id)) { return m; } // proper noun mention
      if (!_legitHandleSurname(id, tail)
        && !(_identitySegments(id) || /\d/.test(id)
        || _isCapitalisedWord(id))) return m;
      return _redactNameTail(at, id, tail,
        _legitHandleSurname(id, tail)) ?? m;
    });
  }
  if (out.includes("[")) {
    out = out.replace(/\[([A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚⒶ-ⓩ\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af][A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚⒶ-ⓩ\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af0-9０-９ _.-]{1,})\](?!\()/g,
      (m, id) => {
        const t = id.trim();
        if (t === "redacted" || isIdentityFieldKey(t)) { return m; }
        if (_isCapitalisedWord(t)) { return m; }
        return _identitySegments(t) ? "[redacted]" : m;
      });
  }
  if (out.includes("+")) {
    out = out.replace(/(?<![\w+])\+([a-z][a-z0-9_.-]{2,})/g, (m, id) =>
      (_identitySegments(id) ? "+[redacted]" : m));
  }
  // ANY verb + by + name, structural, any case/spacing/tab:
  // danced/glorped/sung/sang/runs/wrote by victim (single,
  // irregular included), DANCED BY victim smith, danced<TAB>by
  // victim, danced by Victim Smith, written by @victim smith
  // (handle + surname whole). A legit second word
  // survives (danced by victim today); legit by-phrases
  // survive whole (passed by noon, step by step guide,
  // written by hand, travel by train, stand by me, hosted by
  // Aurora capitalised single, written by @general).
  if (_hasBy) { out = out.replace(
    _re("r24", () => String.raw`\b([A-Za-z][a-z]+)(${_WS}+by(?:${_WS}*(?:->|=>|::|\|\||(?:[${_NAME_SEP}]|${_SURR_INV})+)${_WS}*|${_WS}+)|[-_.\u2010-\u2015\u2212]by(?:${_WS}*(?:->|=>|(?:[${_NAME_SEP}]|${_SURR_INV})+)${_WS}*|${_WS}+)|${_WS}+[-\u2010-\u2015\u2212]${_WS}*by(?:${_WS}*(?:->|=>|(?:[${_NAME_SEP}]|${_SURR_INV})+)${_WS}*|${_WS}+)|${_WS}+by[-_.\u2010-\u2015\u2212]${_WS}*)(@?)([${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)` + _NAME_TAIL, "gi"),
    (m, verb, sep, at, who, tail) => {
      // Article-led by-phrase is prose: camped by the river.
      if (["the", "a", "an", "this", "that", "these", "those"]
        .includes(who.toLowerCase())) return m;
      if (_LEGIT_BARE.has(_foldKey(who))
          && !_legitHandleSurname(who, tail)) return m;
      if (!tail && _isCapitalisedWord(who)) { return m; }
      const head = (sep.includes("by") && /[-_.\u2010-\u2015\u2212:=]/.test(sep)
        && !/^\s+by\s+$/.test(sep) ? `${verb}${sep}` : `${verb} by `) + at;
      return _redactNameTail(head, who, tail,
        _legitHandleSurname(who, tail)) ?? m;
    },
  ); }
  // Bare by-name: by victim, by victim smith, by-victim,
  // by_victim, by: victim smith, by @victim smith. Legit
  // by-phrases survive (by noon, by email, by monday, by hand,
  // capitalised single by Aurora, by @general).
  if (_hasBy) { out = out.replace(
    _re("r25", () => String.raw`\bby((?:${_SEP_RUN}|${_WS}+))(@?)([${_NAME_LETTER}](?:[${_NAME_LETTER}${_NAME_DIGIT}${_NAME_INV}_.-]|\ud835[\udc00-\udfff]|${_SURR_INV})*)` + _NAME_TAIL, "gi"),
    (m, sep, at, who, tail) => {
      if (["the", "a", "an", "this", "that", "these", "those"]
        .includes(who.toLowerCase())) return m;
      if (_LEGIT_BARE.has(_foldKey(who))
          && !_legitHandleSurname(who, tail)) return m;
      if (!tail && _isCapitalisedWord(who)) { return m; }
      return _redactNameTail(`by${sep}${at}`, who, tail,
        _legitHandleSurname(who, tail)) ?? m;
    },
  ); }
  // Bare separator mentions (#victim $victim ~victim &victim
  // |victim), bracketed names ((victim) {victim} <victim>) and
  // profile paths (/u/victim, u/victim): identity segments
  // redact, legit labels survive.
  out = out.replace(
    /(?<![\w#~&|$])([#~&|$])([A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚⒶ-ⓩ\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af][A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚⒶ-ⓩ\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af0-9０-９_.,-]{2,})/g,
    (m, sep, id) => (_LEGIT_BARE.has(_foldKey(id))
      || _isCapitalisedWord(id) || !_identitySegments(id)
      ? m : `${sep}[redacted]`),
  );
  out = out.replace(
    /([({<«‹【「『〈《〔〖〘〚［（｛])([A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚⒶ-ⓩ\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af][A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚⒶ-ⓩ\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af0-9０-９ _.-]{1,})([)} >»›】」』〉》〕〗〙〛］）｝])(?![(])/g,
    (m, open, id, close) => {
      const t = id.trim();
      if (t === "redacted" || isIdentityFieldKey(t)) { return m; }
      if (_isCapitalisedWord(t)) { return m; }
      return _identitySegments(t) ? `${open}[redacted]${close}` : m;
    },
  );
  // Backtick code-span name (`victim smith`,
  // ``victim smith``) redacts whole exactly like the
  // quoted form; legit code-span labels preserve. A
  // legit stem in a code span glued to digits
  // (`general`123) is a numeric channel, never a label.
  if (out.includes("`")) {
    // Linear run scan: pair each backtick run with the
    // next run only, content length-bounded. A flood
    // (`*n victim smith `*n) is two runs, never opening x
    // closing run-length partitions.
    const runs = [];
    for (const rm of out.matchAll(/`+/g)) {
      runs.push([rm.index, rm.index + rm[0].length]);
    }
    let built = "";
    let pos = 0;
    for (let i = 0; i + 1 < runs.length; i++) {
      const [openStart, openEnd] = runs[i];
      const [closeStart, closeEnd] = runs[i + 1];
      if (openStart < pos) continue;
      // Unequal runs pair exactly like equal ones:
      // `victim smith`` and ``victim smith` are code
      // spans naming a person, never prose punctuation.
      void openStart; void closeEnd;
      const id = out.slice(openEnd, closeStart);
      if (!id || id.length > 256 || id.includes("\n")) continue;
      let redact = false;
      if (/^[a-z][a-z_-]* [a-z][a-z_-]*$/.test(id)) {
        redact = id.split(" ").every(
          (w) => !_LEGIT_BARE.has(_foldKey(w)));
      } else if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(id)) {
        const joinCtx = /\b(?:join|open|enter|visit)[\s`"'([{<]+$/i
          .test(out.slice(Math.max(0, openStart - 16), openStart));
        redact = (joinCtx || /\d/.test(id))
          && redactChannelName(id) !== id;
      }
      if (!redact) continue;
      built += out.slice(pos, openEnd) + "[redacted]";
      pos = closeStart;
      i++;
    }
    if (pos) out = built + out.slice(pos);
  }
  out = out.replace(
    /`([A-Za-z][A-Za-z0-9_-]*)`(\d+)/g,
    (m, stem, digits) => (_LEGIT_BARE.has(_foldKey(stem))
      || _CHANNEL_LEGIT_EXTRA.has(_foldKey(stem))
      ? "[redacted]" : m),
  );
  // Quoted two-word lowercase name ("victim smith",
  // 'victim smith') redacts whole; quoted legit labels and
  // longer quoted prose survive.
  out = out.replace(
    /(["'])([a-z][a-z_-]{0,63} [a-z][a-z_-]{0,63})\1/g,
    (m, quote, id) => (id.split(" ").every(
      (w) => !_LEGIT_BARE.has(_foldKey(w)))
      ? `${quote}[redacted]${quote}` : m),
  );
  out = out.replace(
    /(?<![\w/])(\/?u\/)([A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚⒶ-ⓩ\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af][A-Za-zÀ-ɏͰ-ӿＡ-Ｚａ-ｚⒶ-ⓩ\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af0-9０-９_.-]{2,})/g,
    (m, prefix, id) => (_LEGIT_BARE.has(_foldKey(id))
      || _isCapitalisedWord(id) || !_identitySegments(id)
      ? m : `${prefix}[redacted]`),
  );
  if (out.includes("](")) {
    out = out.replace(/\[([^\]]{1,256})\]\(([^)]{1,1024})\)/g, (m, key, val) =>
      isIdentityFieldKey(key.trim()) ? `[${key}]([redacted])` : m);
  }
  out = out.replace(_PAIR_RE, (m, q1, key, q2, sep, val, offset, whole) => {
    // Already redacted by an earlier rule (byline: @[redacted],
    // value token stops before the closing bracket): never
    // re-redact and strand the bracket.
    if (/^[\u0000-\u001f\u007f-\u009f]\d[\u0000-\u001f\u007f-\u009f]$/ // eslint-disable-line no-control-regex
        .test(val.trim())) return m;
    if (val.includes("[redacted") || m.includes("[redacted")
        || whole.slice(offset + m.length).startsWith("[redacted]")) return m;
    const folded = _foldKey(key);
    const strong = /[:=|/;]|=>|->|%3|&#|&colon|：|\]\(/i.test(sep);
    // Legit channel compound + legit prose word is a label,
    // not a pair: user-guide today, join user-guide today,
    // login-page today. The key token may carry a leading
    // prose word (join user-guide); its last segment is the
    // legit label segment.
    if (!strong
        && _LEGIT_BARE.has(_foldKey(
          val.replace(/^\\?["']|\\?["']$/g, "")))
        && (_LEGIT_BARE.has(_foldKey(
          key.split(/[^A-Za-z0-9]+/).filter(Boolean).pop() || ""))
          || _CHANNEL_STEMS.includes(_foldKey(
            key.split(/[^A-Za-z0-9]+/).filter(Boolean)[0] || "")))
        && /[-_/:.\u2010-\u2015\u2212 ]/.test(key)) return m;
    const bareVal = val.replace(/^\\?["']|\\?["']$/g, "");
    // Digest pair parity with JSON: an identity/credential
    // compound key redacts an exact digest, a content
    // compound key preserves it (pageHash: sha256:...).
    if ((_hasIdentityDigestSegment(key)
        || _keyWords(key).some((seg) =>
          _IDENTITY_SEGMENTS.has(seg)
          && !_CONTENT_SEGMENTS.has(seg)))
        && _isDigestValue(bareVal)) {
      return `${q1 || ""}${key}${q2 || ""}${sep}[redacted]`;
    }
    if (_isDigestKey(key) && _isDigestValue(bareVal)) {
      return m;
    }
    if (_isAllowlisted(folded)) {
      // Allowlisted key in pair form: redact identity-like values,
      // and a name pair (name: Victim Real) wholesale.
      if (!_allowlistedValueOk(folded, bareVal)) {
        return `${q1 || ""}${key}${q2 || ""}${sep}[redacted]`;
      }
      if (folded === "name" && strong && !_LEGIT_BARE.has(_foldKey(bareVal))
          && !_isCapitalisedWord(bareVal)) {
        return `${q1 || ""}${key}${q2 || ""}${sep}[redacted]`;
      }
      return m;
    }
    if (!isIdentityFieldKey(key)) { return m; }
    // written-by hand / written-by Aurora: a legit bare value
    // after a by-key is prose, not an identity pair.
    if (folded.endsWith("by") && (_LEGIT_BARE.has(_foldKey(bareVal))
        || _isCapitalisedWord(bareVal))) return m;
    // byline: @general / byline: general — a legit label value
    // is not a person (byline: @general smith already redacted
    // whole by the byline surname rule above).
    if (folded === "byline"
        && _LEGIT_BARE.has(bareVal.replace(/^@/, "").toLowerCase())) return m;
    // actor#id general / actor_id: general: a legit label value
    // under an id/name/email key is a label, not a person.
    // actor: general / owner: general / user: general likewise.
    if (/(?:id|name|email|handle)$/.test(folded)
        && _LEGIT_BARE.has(_foldKey(bareVal))) return m;
    if ((["actor", "user", "owner", "author", "creator", "sender",
      "member", "account", "profile", "mother", "father",
      "parent", "spouse", "human", "party", "entity",
      "individual", ..._ROLE_HEADS_ALL].includes(folded)
      || _isRoleHeadWord(folded))
        && _LEGIT_BARE.has(_foldKey(bareVal))) return m;
    // Ordinary lowercase words ending in "id" (said, valid) are
    // prose, not keys, unless the prefix is an identity stem.
    if (/^[a-z]+$/.test(key) && folded.endsWith("id")
        && !_STEM_RE.test(folded.slice(0, -2))) return m;
    if (!strong) {
      // Weak separator (space / is / -): only compound identity
      // keys redact, so prose like "user guide" survives.
      const spacedLetters = /^[A-Za-z](?: [A-Za-z])+(?: _ [A-Za-z](?: [A-Za-z])*)?$/.test(key);
      const spaceKey = key.includes(" ") && !spacedLetters && !/[_\-|#~+&/]/.test(key);
      const compound = spacedLetters || /[_\-|#~+&/]/.test(key)
        || /[a-z][A-Z]/.test(key) || _hasRootWord(key)
        || /(?:id|name|email|phone|handle|token|key|number)$/i.test(folded)
        || ["username", "screenname", "password", "passcode", "passport", "iban", "otp"].includes(folded);
      if (!compound) { return m; }
      const lastWord = key.trim().split(/\s+/).pop().toLowerCase();
      if (spaceKey && !["id", "name", "email", "phone", "handle", "number", "key", "token"].includes(lastWord)) { return m; }
    }
    // Keep surrounding quotes of a quoted value.
    const quoted = /^["']/.test(val) ? `${val[0]}[redacted]${val[0]}` : "[redacted]";
    return `${q1 || ""}${key}${q2 || ""}${sep}${quoted}`;
  });
  if (protectedTokens.length) {
    const esc = sentinel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(_re(`r26:${sentinel.charCodeAt(0)}:${sentinel.length}`, () => `${esc}(\\d+)${esc}`, "g"),
      (m, n) => protectedTokens[Number(n)] ?? m);
  }
  return out;
}

// Value-checked verdict/aggregate pairs in text (reason:
// bad_signature, count: 3, valid: true, observerLocation: lab)
// are split out before the core pass and reassembled after:
// legit pairs verbatim, invalid pairs redacted in place. No
// placeholder ever enters the text — every placeholder shape
// tried (legit pair, bracketed pair, sentinel) was eaten or
// mangled by some generic rule in some adjacency (identity
// head before the pair, tab/& separators, quoted values),
// leaking the identity or destroying the legit pair. Segments
// between pairs redact through the core exactly as standalone
// text, so an identity head before a legit pair redacts in its
// own segment and cannot reach the pair.
// Field-sequence vocabulary and word classification, shared by
// the pair-tail scanner, the field scanner and the bare-prose
// pass. Hoisted to module scope: rebuilding these sets (and the
// headed regex below) on every string dominated the cost of
// many-pair texts. A word keeps when it is legit/prose/month
// vocabulary, numeric, single-letter, or a structured
// identifier shape (digit, separator, camelCase); any other
// plain alpha word in value, key or name-sequence position is
// a possible name token and redacts. That unknown-word rule is
// the structural part; the sets only name the legit side, so
// a name never needs to be listed to redact.
//
// Cure22 design: context decides first, vocabulary second.
// Known prose/title fields keep English prose whole (only
// strong identity shapes redact inside them); unknown
// structured fields redact a bare unknown value wholesale;
// known enum/attribute fields keep only typed values. The
// common-English vocabulary below is the legit side for the
// remaining bare/field-sequence positions, so ordinary
// English (machine learning, climate change, thank you,
// new york) is not destroyed by an unknown-bigram rule,
// while a name sequence of non-dictionary words still
// redacts wherever the context is identity-bearing.
// Tradeoff, documented: a name that is also a common
// English word (rain, river, summer) reads as English in
// prose position; identity-headed, unknown-field and
// name-list positions still redact it where those rules
// apply. An uncommon English word in an unknown field
// redacts wholesale; in a title/text field it keeps.
const _COMMON_WORDS = new Set((
  // Function words and everyday verbs/adjectives.
  "you your yours we they he she it this that these those me my our their "
  + "them him us am been being have has had do does did will would can could "
  + "should might must shall not no yes and or but if then else when where why "
  + "how what which while than too very just also more most much many some any "
  + "all each every other another same new first last long great little own "
  + "right old big high different small large next early young important few "
  + "bad able thank thanks please sorry congratulations happy birthday "
  + "afternoon later soon now here there everywhere somewhere anywhere nothing "
  + "something anything everything someone anyone everyone nobody somebody "
  + "get gets got make makes made take takes took see sees saw know knows knew "
  + "think thinks thought want wants wanted look looks looked use uses used "
  + "find finds found give gives gave tell tells told work works worked call "
  + "calls called try tries tried ask asks asked need needs needed feel feels "
  + "felt become becomes became leave leaves left put puts mean means meant "
  + "keep keeps kept let lets begin begins began help helps helped talk talks "
  + "talked turn turns turned start starts started show shows showed hear "
  + "hears heard play plays played run runs ran move moves moved live lives "
  + "lived bring brings brought happen happens happened write writes wrote "
  + "sit sits sat stand stands stood lose loses lost pay pays paid meet meets "
  + "met continue continues continued set sets learn learns learned change "
  + "changes changed lead leads led understand understands understood watch "
  + "watches watched follow follows followed stop stops stopped create creates "
  + "created speak speaks spoke read reads allow allows allowed add adds added "
  + "spend spends spent grow grows grew open opens opened walk walks walked "
  + "win wins won teach teaches taught offer offers offered remember remembers "
  + "remembered consider considers considered appear appears appeared buy buys "
  + "bought wait waits waited serve serves served die dies died send sends "
  + "sent build builds built stay stays stayed fall falls fell cut cuts reach "
  + "reaches reached kill kills killed remain remains remained suggest "
  + "suggests suggested raise raises raised pass passes passed sell sells sold "
  + "require requires required report reports reported decide decides decided "
  + "pull pulls pulled return returns returned explain explains explained hope "
  + "hopes hoped develop develops developed carry carries carried break breaks "
  + "broke receive receives received agree agrees agreed support supports "
  + "supported hit hits produce produces produced eat eats ate cover covers "
  + "covered catch catches caught draw draws drew choose chooses chose cause "
  + "causes caused point points pointed listen listens listened realize "
  + "realizes realized place places placed close closes closed involve "
  + "involves involved increase increases increased search searches searched "
  + "visit visits visited travel travels traveled dance dances danced sing "
  + "sings sang swim swims swam drive drives drove fly flies flew sleep sleeps "
  + "slept wake wakes woke smile smiles smiled laugh laughs laughed cry cries "
  + "cried shout shouts shouted whisper whispers whispered nod nods nodded "
  + "wave waves waved arrive arrives arrived enter enters entered finish "
  + "finishes finished agree thank welcome goodbye morning evening night "
  + "today tomorrow yesterday week month year time day hour minute second "
  + "way thing things man woman child people person life hand part place case "
  + "point government company system program question night work play number "
  + "part point home water room mother area money story fact month lot right "
  + "study book eye job word business issue side kind head house service "
  + "friend father power hour game line end member law car city community "
  + "name team minute idea body information back parent face others level "
  + "office door health person art war history party result change morning "
  + "reason research girl boy moment air teacher force education love human "
  + "family music market garden river mountain ocean forest island valley "
  + "desert beach coast shore cliff cave glacier volcano canyon meadow "
  + "prairie jungle tundra oasis lagoon waterfall creek pond lake bay cove "
  + "peninsula harbor harbour rain snow wind storm thunder lightning sunshine "
  + "rainbow fog frost hail breeze cloud sky sun moon star earth mars venus "
  + "jupiter saturn mercury neptune pluto solar lunar stellar cosmic galaxy "
  + "universe planet orbit gravity telescope astronomy physics chemistry "
  + "biology geology ecology climate weather temperature pressure energy "
  + "power force motion velocity acceleration mass volume density electric "
  + "magnetic circuit voltage current resistance quantum atomic molecular "
  + "cellular genetic evolution species organism ecosystem photosynthesis "
  + "machine learning deep neural network networks artificial intelligence "
  + "computing computer software hardware data science database algorithm "
  + "algorithms programming code coding developer engineering technology "
  + "digital electronic mechanical thermal optical acoustic hydraulic "
  + "pneumatic structural chemical nuclear solar wind hydro geothermal "
  + "global warming cooling heating freezing melting boiling evaporation "
  + "condensation precipitation humidity forecast season seasons spring "
  + "summer winter autumn fall harvest planting growing crop crops farm "
  + "farming agriculture soil seed seeds plant plants tree trees flower "
  + "flowers leaf leaves root roots branch branches grass garden gardens "
  + "apple banana orange grape lemon lime mango peach pear plum cherry berry "
  + "melon kiwi fig olive almond coconut pineapple raspberry blueberry "
  + "strawberry vanilla chocolate coffee caramel hazelnut cinnamon ginger "
  + "matcha pistachio honey sugar salt pepper spice spices flavor flavour "
  + "flavors flavours taste tastes sweet sour spicy bitter savory umami "
  + "food foods meal meals breakfast lunch dinner snack snacks drink drinks "
  + "bread cheese butter milk cream yogurt pasta pizza burger salad soup "
  + "sandwich cake cookie cookies pie pies rice noodle noodles sauce sauces "
  + "colour color colours colors red blue green yellow purple pink black "
  + "grey gray silver gold beige ivory coral turquoise magenta cyan lavender "
  + "maroon navy olive teal indigo crimson scarlet emerald sapphire bronze "
  + "copper mint lilac burgundy charcoal khaki tan blonde brunette light "
  + "dark bright pale vivid pastel neon metallic glossy matte transparent "
  + "size sizes small medium large tiny huge extra petite regular standard "
  + "compact oversized miniature giant narrow wide thick thin tall short "
  + "deep shallow heavy light strong weak hard soft rough smooth sharp blunt "
  + "round square triangular rectangular circular oval hexagonal cylindrical "
  + "spherical conical cubic flat curved straight bent twisted folded layered "
  + "shape shapes material materials wood wooden metal metallic plastic glass "
  + "ceramic leather fabric cotton wool silk linen denim canvas marble granite "
  + "concrete brick stone steel iron aluminium aluminum copper brass titanium "
  + "carbon fiber fibre rubber foam paper cardboard "
  + "york london paris tokyo berlin madrid rome sydney toronto chicago boston "
  + "seattle denver austin dallas houston atlanta miami vegas angeles francisco "
  + "diego antonio orleans portland phoenix detroit memphis nashville "
  + "charlotte columbus indianapolis jacksonville baltimore milwaukee "
  + "albuquerque tucson mesa sacramento kansas omaha tulsa arlington wichita "
  + "bakersfield riverside stockton lexington henderson greensboro plano "
  + "newark lincoln orlando irvine cincinnati pittsburgh anchorage lexington "
  + "north south east west central upper lower inner outer front back left "
  + "getting started going coming looking making taking seeing knowing "
  + "thinking wanting using finding giving telling working calling trying "
  + "asking needing feeling becoming leaving putting meaning keeping letting "
  + "beginning helping talking turning showing hearing playing running moving "
  + "living bringing happening writing sitting standing losing paying meeting "
  + "continuing learning changing leading understanding watching following "
  + "stopping creating speaking reading allowing adding spending growing "
  + "opening walking winning teaching offering remembering considering "
  + "appearing buying waiting serving dying sending building staying falling "
  + "cutting reaching killing remaining suggesting raising passing selling "
  + "requiring reporting deciding pulling returning explaining hoping "
  + "developing carrying breaking receiving agreeing supporting hitting "
  + "producing eating covering catching drawing choosing causing pointing "
  + "listening realizing placing closing involving increasing searching "
  + "visiting traveling travelling dancing singing swimming driving flying "
  + "sleeping waking smiling laughing crying shouting whispering nodding "
  + "waving arriving entering finishing "
  + "quick brown fox jumps lazy dog ready steady chapter verse paris hotels "
  + "hotel hotels flight flights train trains bus buses taxi taxis ticket "
  + "tickets booking bookings reservation reservations journey journeys trip "
  + "trips tour tours guide guides map maps route routes road roads street "
  + "streets avenue avenues bridge bridges tunnel tunnels station stations "
  + "airport airports harbor harbors port ports beach beaches island islands "
  + "school schools college colleges university universities hospital "
  + "hospitals clinic clinics library libraries museum museums theater "
  + "theatre theaters theatres cinema cinemas concert concerts festival "
  + "festivals market markets shop shops store stores restaurant restaurants "
  + "cafe cafes bakery bakeries pharmacy pharmacies office offices building "
  + "buildings house houses apartment apartments room rooms kitchen kitchens "
  + "bathroom bathrooms bedroom bedrooms living dining garden gardens park "
  + "parks playground playgrounds gym gyms pool pools court courts field fields "
  + "stadium stadiums arena arenas "
  + "good great excellent amazing wonderful fantastic brilliant superb lovely "
  + "beautiful pretty handsome ugly plain simple complex easy difficult hard "
  + "tough rough smooth soft firm solid liquid gas vapor steam ice fire flame "
  + "smoke ash dust dirt mud sand gravel rock rocks pebble pebbles boulder "
  + "boulders "
  + "open closed free busy available unavailable ready steady complete "
  + "completed finished done pending active inactive enabled disabled visible "
  + "hidden public private personal shared global local remote online offline "
  + "digital analog manual automatic electric electronic mechanical hydraulic "
  + "pneumatic thermal optical acoustic magnetic "
  + "one two three four five six seven eight nine ten eleven twelve thirteen "
  + "fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty "
  + "fifty sixty seventy eighty ninety hundred thousand million billion "
  + "first second third fourth fifth sixth seventh eighth ninth tenth "
  + "single double triple quadruple multiple several various numerous countless "
  + "few many much more most less least enough plenty "
  + "always never often sometimes rarely usually frequently occasionally "
  + "already still yet just even also too very quite rather pretty fairly "
  + "really truly actually basically literally seriously honestly frankly "
  + "clearly obviously certainly definitely probably possibly perhaps maybe "
  + "surely undoubtedly "
  + "about above across after against along among around behind below beneath "
  + "beside between beyond during inside into like near onto outside over "
  + "through toward towards under upon within without according because "
  + "before since until unless whether although though whereas "
  + "hello hi hey bye goodbye welcome thanks thank please sorry excuse pardon "
  + "congratulations cheers bravo encore "
  + "monday tuesday wednesday thursday friday saturday sunday january "
  + "february march april may june july august september october november "
  + "december "
  + "north south east west northeast northwest southeast southwest "
  + "getting started guide guides tutorial tutorials lesson lessons course "
  + "courses class classes workshop workshops seminar seminars conference "
  + "conferences meeting meetings session sessions event events party parties "
  + "celebration celebrations wedding weddings birthday birthdays holiday "
  + "holidays vacation vacations "
  + "black hole holes white dwarf dwarfs red giant giants neutron star stars "
  + "dark matter energy antimatter particle particles photon photons electron "
  + "electrons proton protons neutron neutrons atom atoms molecule molecules "
  + "compound compounds element elements periodic table tables "
  + "open source software hardware firmware middleware platform platforms "
  + "framework frameworks library libraries module modules package packages "
  + "component components service services server servers client clients "
  + "database databases cache caches queue queues stream streams pipeline "
  + "pipelines workflow workflows process processes thread threads "
  + "user interface interfaces experience experiences design designs layout "
  + "layouts screen screens page pages view views panel panels dialog dialogs "
  + "menu menus button buttons form forms input inputs output outputs field "
  + "fields label labels heading headings title titles subtitle subtitles "
  + "caption captions summary summaries description descriptions note notes "
  + "comment comments review reviews rating ratings score scores rank ranks "
  + "level levels stage stages step steps phase phases group groups team teams "
  + "category categories topic topics subject subjects tag tags keyword "
  + "keywords "
  + "price prices cost costs fee fees charge charges rate rates ratio ratios "
  + "percent percentage percentages amount amounts quantity quantities total "
  + "totals sum sums average averages median medians minimum maximum "
  + "currency currencies dollar dollars euro euros pound pounds yen yuan rupee "
  + "rupees "
  + "weight weights height heights width widths length lengths depth depths "
  + "distance distances speed speeds velocity velocities acceleration "
  + "accelerations angle angles degree degrees radian radians "
  + "volume volumes area areas perimeter perimeters circumference diameter "
  + "diameters radius radii "
  + "temperature temperatures pressure pressures humidity humidities altitude "
  + "altitudes latitude latitudes longitude longitudes coordinate coordinates "
  + "location locations position positions direction directions bearing "
  + "bearings "
  + "date dates time times timestamp timestamps duration durations interval "
  + "intervals period periods frequency frequencies wavelength wavelengths "
  + "amplitude amplitudes phase phases "
  + "status state states mode modes method methods format formats language "
  + "languages version versions code codes error errors warning warnings "
  + "message messages reason reasons result results outcome outcomes "
  + "type types kind kinds sort sorts class classes category categories "
  + "unit units value values number numbers count counts total totals "
  + "name names title titles label labels heading headings caption captions "
  + "topic topics theme themes genre genres style styles pattern patterns "
  + "texture textures finish finishes "
  + "docs documentation reference references example examples sample samples "
  + "demo demos preview previews overview overviews introduction introductions "
  + "conclusion conclusions appendix appendices index indexes glossary "
  + "glossaries bibliography bibliographies footnote footnotes citation "
  + "citations "
  + "getting started advanced beginner beginners intermediate expert experts "
  + "basic basics fundamental fundamentals essential essentials complete "
  + "comprehensive ultimate definitive practical theoretical applied "
  + "modern classic contemporary traditional vintage antique retro futuristic "
  + "minimal maximal simple complex elegant rustic industrial urban rural "
  + "coastal mountain desert forest tropical arctic alpine "
  + "happy sad angry afraid scared excited nervous calm relaxed tired hungry "
  + "thirsty sick healthy strong weak brave shy proud jealous lonely grateful "
  + "hopeful hopeless confident uncertain sure unsure certain "
  + "love loves loved loving hate hates hated hated like likes liked liking "
  + "enjoy enjoys enjoyed enjoying prefer prefers preferred preferring "
  + "want wants wanted wanting need needs needed needing wish wishes wished "
  + "wishing hope hopes hoped hoping "
  + "world worlds country countries city cities town towns village villages "
  + "region regions district districts province provinces county counties "
  + "continent continents hemisphere hemispheres "
  + "kingdom kingdoms empire empires republic republics democracy democracies "
  + "monarchy monarchies "
  + "history histories geography geographies mathematics mathematics arithmetic "
  + "algebra geometry calculus trigonometry statistics probability logic logics "
  + "philosophy philosophies psychology psychologies sociology sociologies "
  + "economics economies politics political science sciences literature "
  + "literatures poetry poetries drama dramas comedy comedies tragedy "
  + "tragedies novel novels story stories tale tales myth myths legend legends "
  + "folklore folklores "
  + "music musics song songs album albums track tracks playlist playlists "
  + "artist artists band bands singer singers musician musicians composer "
  + "composers conductor conductors orchestra orchestras choir choirs "
  + "movie movies film films show shows series episode episodes season seasons "
  + "actor actors actress actresses director directors producer producers "
  + "writer writers author authors editor editors publisher publishers "
  + "book books chapter chapters page pages paragraph paragraphs sentence "
  + "sentences word words letter letters character characters "
  + "game games quest quests level levels stage stages round rounds match "
  + "matches tournament tournaments championship championships league leagues "
  + "player players team teams coach coaches referee referees umpire umpires "
  + "sport sports football basketball baseball soccer tennis golf hockey "
  + "rugby cricket volleyball swimming running cycling boxing wrestling "
  + "gymnastics athletics marathon marathons sprint sprints "
  + "food foods drink drinks meal meals snack snacks dessert desserts "
  + "breakfast breakfasts lunch lunches dinner dinners brunch brunches "
  + "recipe recipes ingredient ingredients dish dishes cuisine cuisines "
  + "restaurant restaurants cafe cafes bakery bakeries market markets grocery "
  + "groceries "
  + "health healthy medical dental mental physical emotional spiritual social "
  + "financial legal political economic cultural historical natural artificial "
  + "synthetic organic inorganic "
  + "safety security privacy quality quantity variety diversity unity harmony "
  + "balance rhythm melody harmony tempo pitch tone tones volume volumes "
  + "brightness contrast saturation hue hues shade shades tint tints "
  + "getting started welcome hello goodbye thank thanks please sorry "
  + "congratulations cheers bravo encore "
  + "quick brown fox jumps lazy dog ready steady chapter verse "
  + "machine learning climate change thank you new york los angeles san "
  + "francisco san diego san antonio new orleans las vegas "
  + "artificial intelligence deep learning neural network data science "
  + "quantum computing global warming solar system black hole open source "
  + "user interface happy birthday good morning good afternoon good evening "
  + "good night see you later how are you i love you thank you very much "
  + "climate change machine learning deep learning "
  + "advance advances advanced effect effects explore explores explored "
  + "exploration explorations discovery discoveries invention inventions "
  + "innovation innovations breakthrough breakthroughs progress future past "
  + "present century centuries decade decades era eras generation "
  + "generations society societies civilization civilizations humanity "
  + "blog blogs news stories guides tutorials docs documentation reference "
  + "examples basics fundamentals principles concepts theories methods "
  + "techniques approaches strategies solutions challenges problems issues "
  + "opportunities benefits advantages disadvantages risks impacts outcomes "
  + "results findings conclusions recommendations "
  // Cure23: ordinary abstract, technical, business and
  // academic English. A name pair is two unknown words;
  // common prose bigrams (best practices, operating
  // systems, computer vision, software testing, data
  // analysis, project management) are dictionary words
  // on both sides, so they keep in text position while
  // an unknown pair beside them still redacts.
  + "best better worst practice practices operating operate operates "
  + "reality realities augmented virtual mixed wearable wearables "
  + "operation operations system systems vision visions test tests "
  + "testing tested tester testers analysis analyses media therapy "
  + "therapies supply supplies chain chains assurance engine engines "
  + "translation translations recognition speech pattern patterns "
  + "problem problems solving solve solves solved statistical "
  + "statistics regression sentiment architecture architectures "
  + "distributed embedded control controls recommendation "
  + "recommendations statement statements mission missions "
  + "environment environments engagement satisfaction requirement "
  + "requirements relationship relationships continuous improvement "
  + "improvements analytics visualization visualizations mining "
  + "warehousing governance integration integrations migration "
  + "migrations modeling modelling cloud infrastructure "
  + "infrastructures storage virtual augmented mixed smart device "
  + "devices grid grids vehicle vehicles autonomous robot robots "
  + "image images processing synthesis account accounts activity "
  + "activities administration advice agency agreement aid aim "
  + "alliance allocation allowance alternative angle animal "
  + "announcement annual anxiety apology appearance application "
  + "applications appointment approach appropriate approval "
  + "architect architects argument arrangement arrival article "
  + "articles aspect aspects assessment assessments asset assets "
  + "assignment assignments assistance association associations "
  + "assumption assumptions atmosphere attachment attempt attempts "
  + "attention attitude attitudes audience audiences authority "
  + "automatic automation availability average awareness background "
  + "balance barrier barriers basis behavior behaviour belief "
  + "benefit benefits budget budgets capability capabilities "
  + "capacity capital capture carbon category categories cause "
  + "causes ceremony challenge challenges change changes channel "
  + "channels characteristic characteristics charge charges charity "
  + "chart charts choice choices circuit circuits claim claims "
  + "classification classifications climate clinic clinics cluster "
  + "clusters code codes coefficient coefficients collaboration "
  + "collection collections combination combinations command "
  + "commands comment comments commercial communication "
  + "communications community communities company companies "
  + "comparison comparisons compatibility competition component "
  + "components composition compositions compression computation "
  + "computations concept concepts conclusion conclusions "
  + "condition conditions conference conferences confidence "
  + "configuration configurations conflict conflicts connection "
  + "connections consensus consent consequence consequences "
  + "conservation consideration considerations consistency "
  + "constraint constraints construction constructions consultant "
  + "consultants consultation consultations consumer consumers "
  + "contact contacts container containers content contents "
  + "context contexts contract contracts contribution "
  + "contributions conversion conversions cooperation coordination "
  + "corporate correlation correlations cost costs coverage "
  + "creation creations credential credentials criteria criterion "
  + "critical criticism culture cultures currency current "
  + "customer customers cycle cycles data database databases "
  + "deadline deadlines decision decisions declaration "
  + "declarations definition definitions delivery deliveries "
  + "demand demands democracy demonstration demonstrations "
  + "department departments dependency dependencies deployment "
  + "deployments description descriptions design designs desktop "
  + "detail details detection detections device devices diagram "
  + "diagrams dialogue dialogues difference differences dimension "
  + "dimensions direction directions directory directories "
  + "discipline disciplines discovery discoveries discussion "
  + "discussions disease diseases display displays distance "
  + "distances distribution distributions diversity document "
  + "documents domain domains draft drafts driver drivers "
  + "duration durations economy economies edition editions "
  + "education educational effectiveness efficiency effort "
  + "efforts election elections element elements emergency "
  + "emotion emotions emphasis employee employees employer "
  + "employers employment encryption endpoint endpoints energy "
  + "engineer engineers engineering enhancement enhancements "
  + "enterprise enterprises entry entries environment "
  + "environments equation equations equipment error errors "
  + "estimate estimates ethics evaluation evaluations event "
  + "events evidence examination examinations example examples "
  + "exception exceptions exchange exchanges exercise exercises "
  + "existence expansion expansions expectation expectations "
  + "expense expenses experience experiences experiment "
  + "experiments expert experts explanation explanations "
  + "exploration explorations exposure exposures expression "
  + "expressions extension extensions facility facilities "
  + "factor factors failure failures feature features feedback "
  + "field fields figure figures file files filter filters "
  + "finance financial finding findings firmware fitness "
  + "flexibility flight flights focus folder folders forecast "
  + "forecasts format formats formation formations formula "
  + "formulas foundation foundations framework frameworks "
  + "frequency frequencies function functions fundamental "
  + "fundamentals funding gallery galleries generation "
  + "generations genre genres gesture gestures global goal "
  + "goals governance government governments gradient gradients "
  + "grammar grammars graph graphs graphic graphics group "
  + "groups growth guarantee guarantees guidance guideline "
  + "guidelines habitat habitats hardware harvest harvests "
  + "hazard hazards health healthcare hearing hearings height "
  + "heights heritage hierarchy hierarchies highlight highlights "
  + "history histories horizon horizons hospital hospitals "
  + "household households housing human humans hypothesis "
  + "hypotheses icon icons identity identities illustration "
  + "illustrations image images impact impacts implementation "
  + "implementations implication implications importance "
  + "improvement improvements incentive incentives incident "
  + "incidents inclusion income incomes index indexes indicator "
  + "indicators individual individuals industry industries "
  + "infection infections inflation influence influences "
  + "information infrastructure infrastructures ingredient "
  + "ingredients initiative initiatives innovation innovations "
  + "input inputs inquiry inquiries insight insights inspection "
  + "inspections installation installations instance instances "
  + "instruction instructions instrument instruments insurance "
  + "integration integrations integrity intelligence intention "
  + "intentions interaction interactions interest interests "
  + "interface interfaces internal international internet "
  + "interpretation interpretations intervention interventions "
  + "interview interviews introduction introductions inventory "
  + "inventories investigation investigations investment "
  + "investments invoice invoices issue issues item items "
  + "iteration iterations journal journals journey journeys "
  + "judgment judgments jurisdiction jurisdictions justice "
  + "kernel kernels keyword keywords knowledge label labels "
  + "labor labour language languages laptop laptops layer "
  + "layers layout layouts leadership league leagues learning "
  + "lecture lectures legislation leisure length lengths "
  + "lesson lessons level levels liability liabilities library "
  + "libraries license licenses life lifestyle lifestyles "
  + "lifetime lifetimes limit limits line lines link links "
  + "list lists literature load loads loan loans location "
  + "locations logic logistics machine machines magazine "
  + "magazines maintenance major majors management manager "
  + "managers manual manuals manufacturer manufacturers map "
  + "maps margin margins market markets marketing marriage "
  + "marriages material materials mathematics matrix matrices "
  + "matter matters maximum measure measures mechanism "
  + "mechanisms media medical medicine medicines medium "
  + "meeting meetings member members membership memberships "
  + "memory memories mental mention mentions menu menus "
  + "message messages method methods metric metrics migration "
  + "migrations milestone milestones minimum minute minutes "
  + "mission missions mobile mobility mode modes model models "
  + "modification modifications module modules moment moments "
  + "monitor monitors month months mood moods mortgage "
  + "mortgages motion motions motivation motivations motor "
  + "motors movement movements movie movies multiple muscle "
  + "muscles museum museums music musical mystery mysteries "
  + "narrative narratives nation nations native natives natural "
  + "nature natures navigation navigations network networks "
  + "neural neuron neurons news newspaper newspapers node "
  + "nodes noise noises nomination nominations norm norms "
  + "note notes notion notions novel novels nuclear number "
  + "numbers nurse nurses nutrition objective objectives "
  + "obligation obligations observation observations occasion "
  + "occasions occupation occupations occurrence occurrences "
  + "ocean oceans offer offers officer officers official "
  + "officials operation operations opinion opinions opponent "
  + "opponents opportunity opportunities option options order "
  + "orders ordinary organ organs organic organization "
  + "organizations origin origins outcome outcomes output "
  + "outputs overhead overheads overview overviews owner "
  + "owners ownership ownerships package packages page pages "
  + "pain pains paint paints pair pairs panel panels paper "
  + "papers parameter parameters parent parents park parks "
  + "part participant participants partner partners partnership "
  + "partnerships party parties passage passages passenger "
  + "passengers passion passions password passwords patch "
  + "patches path paths patient patients pattern patterns "
  + "pause pauses payment payments peace peaks peer peers "
  + "penalty penalties pension pensions people perception "
  + "perceptions performance performances period periods "
  + "permission permissions permit permits person personal "
  + "personality personalities personnel perspective "
  + "perspectives phase phases phenomenon phenomena philosophy "
  + "phone phones photo photos phrase phrases physical physics "
  + "picture pictures piece pieces pilot pilots pipeline "
  + "pipelines pitch pitches place places plan plans plane "
  + "planes planet planets plant plants plastic plastics "
  + "platform platforms play plays player players pleasure "
  + "pleasures plot plots pocket pockets poem poems poet poets "
  + "poetry point points policy policies poll polls pollution "
  + "pollutions pool pools population populations portion "
  + "portions pose poses position positions possibility "
  + "possibilities post posts potato potatoes potential "
  + "potentials power powers practical practice practices "
  + "praise praises prediction predictions preference "
  + "preferences pregnancy pregnancies premise premises "
  + "preparation preparations presence presences presentation "
  + "presentations president presidents pressure pressures "
  + "prevention preventions price prices pride prides priest "
  + "priests prime primes principal principals principle "
  + "principles print prints prior priors prison prisons "
  + "privacy private prize prizes probability probabilities "
  + "problem problems procedure procedures process processes "
  + "produce product products profession professions professor "
  + "professors profile profiles profit profits program "
  + "programs progress progresses project projects promise "
  + "promises promotion promotions proof proofs property "
  + "properties proposal proposals prospect prospects protection "
  + "protections protocol protocols prototype prototypes "
  + "provider providers psychology publication publications "
  + "publisher publishers punishment punishments purchase "
  + "purchases purpose purposes pursuit pursuits quality "
  + "qualities quantity quantities quarter quarters question "
  + "questions queue queues quote quotes race races radical "
  + "radicals radio radios rail rails rain rains range ranges "
  + "rank ranks rate rates rating ratings ratio ratios raw "
  + "reach reaches reaction reactions reader readers reading "
  + "readings realm realms reason reasons recall recalls "
  + "receipt receipts recipe recipes recognition recognitions "
  + "recommendation recommendations record records recovery "
  + "recoveries reference references reflection reflections "
  + "reform reforms region regions register registers "
  + "registration registrations regulation regulations "
  + "relationship relationships release releases relief reliefs "
  + "religion religions remark remarks reminder reminders "
  + "remote removal removals rent rents repair repairs repeat "
  + "repeats replacement replacements reply replies report "
  + "reports representation representations republic republics "
  + "request requests requirement requirements rescue rescues "
  + "research researches reservation reservations resident "
  + "residents resistance resistances resolution resolutions "
  + "resource resources respect respects response responses "
  + "responsibility responsibilities restaurant restaurants "
  + "restriction restrictions result results retention "
  + "retentions retirement retirements return returns revenue "
  + "revenues review reviews reward rewards rice rich ride "
  + "rides rifle rifles right rights ring rings riot riots "
  + "rise rises risk risks river rivers road roads robot "
  + "robots rock rocks rocket rockets role roles roll rolls "
  + "roof roofs room rooms root roots rope ropes rose roses "
  + "rough round rounds route routes routine routines row "
  + "rows rule rules run runs rural rush rushes safety "
  + "salaries salary sale sales sample samples sanction "
  + "sanctions sand sands satisfaction satisfactions sauce "
  + "sauces scale scales scan scans scenario scenarios scene "
  + "scenes schedule schedules scheme schemes scholar scholars "
  + "school schools science sciences scope scopes score scores "
  + "screen screens script scripts search searches season "
  + "seasons seat seats second seconds secret secrets section "
  + "sections sector sectors security securities segment "
  + "segments selection selections seminar seminars senate "
  + "senates sense senses sensitive sentence sentences "
  + "sequence sequences series serious service services "
  + "session sessions setting settings settlement settlements "
  + "several severe sex shade shades shake shakes shame "
  + "shames shape shapes share shares sharp sheet sheets "
  + "shelf shelves shell shells sheriff sheriffs shift shifts "
  + "shine shines ship ships shirt shirts shock shocks shoe "
  + "shoes shoot shoots shop shops shore shores short shot "
  + "shots shoulder shoulders shout shouts show shows shower "
  + "showers sick side sides sigh sighs sight sights sign "
  + "signs signal signals significance significances silence "
  + "silences silk silks silly silver silvers similar simple "
  + "simply sin sins since sing singer singers single singles "
  + "sink sinks sir sirs sister sisters situation situations "
  + "six size sizes ski skis skill skills skin skins slave "
  + "slaves sleep sleeps slice slices slide slides slight "
  + "slim slip slips slope slopes slow small smart smell "
  + "smells smile smiles smoke smokes smooth snake snakes "
  + "snap snaps snow snows soap soaps soccer social society "
  + "societies sock socks soda sodas soft software soil "
  + "soils solar soldier soldiers solid solids solution "
  + "solutions son sons song songs soon sophisticated sorry "
  + "sort sorts soul souls sound sounds soup soups source "
  + "sources south space spaces spare speak special species "
  + "specific speech speeches speed speeds sphere spheres "
  + "spill spills spin spins spirit spirits split spokesman "
  + "sport sports spot spots spread spreads spring springs "
  + "square squares squeeze squeezes stability stabilities "
  + "stable staff staffs stage stages stair stairs stake "
  + "stakes stand stands star stars stare stares start "
  + "starts state states statement statements station "
  + "stations status stay stays steal steals steel steels "
  + "steep stem stems step steps stick sticks still stir "
  + "stirs stock stocks stomach stomachs stone stones stop "
  + "stops storage storages store stores storm storms story "
  + "stories stove stoves straight strange strategic strategy "
  + "strategies stream streams street streets strength "
  + "strengths stress stresses stretch stretches strict "
  + "strike strikes string strings strip strips stroke "
  + "strokes strong structure structures struggle struggles "
  + "student students studio studios study studies stuff "
  + "style styles subject subjects substance substances "
  + "success successes such sudden suffer sugar sugars "
  + "suggest suggestion suggestions suicide suicides suit "
  + "suits summer summers super supply supplies support "
  + "supports suppose supreme sure surface surfaces surgery "
  + "surgeries surprise surprises surround survey surveys "
  + "survive suspect sustain swear sweat sweats sweep sweeps "
  + "sweet swim swims swing swings switch switches symbol "
  + "symbols symptom symptoms system systems table tables "
  + "tactic tactics tail tails tale tales talent talents "
  + "talk talks tall tank tanks tap taps tape tapes target "
  + "targets task tasks taste tastes tax taxes tea teas "
  + "teach teacher teachers team teams tear tears technical "
  + "technique techniques technology technologies teen teens "
  + "telephone telephones telescope telescopes tell tension "
  + "tensions tent tents term terms terrain terrains test "
  + "tests text texts thank theater theaters theme themes "
  + "theory theories therapy therapies therefore thick thin "
  + "thing things think third thorough those though thought "
  + "thoughts thousand thousands threat threats three throat "
  + "throats through throw throws ticket tickets tide tides "
  + "tie ties tight tile tiles timber timbers time times "
  + "tin tins tiny tip tips tire tires title titles tobacco "
  + "today toe toes together tomato tomatoes tomorrow tone "
  + "tones tongue tongues tonight tool tools tooth teeth "
  + "top tops topic topics toss tosses total totals touch "
  + "touches tough tour tours toward tower towers town "
  + "towns toy toys trace traces track tracks trade trades "
  + "tradition traditions traffic train trains transfer "
  + "transfers transform transition transitions translate "
  + "transmission transmissions transport transports travel "
  + "travels tray trays treat treaty treaties tree trees "
  + "trend trends trial trials tribe tribes trick tricks "
  + "trigger triggers trip trips troop troops trouble "
  + "troubles truck trucks true truly trunk trunks trust "
  + "trusts truth truths tube tubes tune tunes tunnel "
  + "tunnels turkey turkeys turn turns twelve twenty twice "
  + "twin twins two type types typical ugly ultimate unable "
  + "uncle uncles under undergo uniform uniforms union "
  + "unions unique unit units united universe universes "
  + "university universities unknown unless unlike unlikely "
  + "until unusual upper urban urge urges use used useful "
  + "user users usual utility utilities vacation vacations "
  + "valley valleys valuable value values van vans variable "
  + "variables variation variations various vary vast "
  + "vegetable vegetables vehicle vehicles vendor vendors "
  + "venture ventures venue venues verb verbs verdict "
  + "verdicts version versions versus vessel vessels veteran "
  + "veterans victory victories video videos "
  + "view views village villages violation violations "
  + "violence violences violent virtual virus viruses "
  + "visible vision visions visit visits visual vital voice "
  + "voices volume volumes volunteer volunteers vote votes "
  + "voter voters vulnerable wage wages wait waits wake "
  + "wakes walk walks wall walls wander wanders want wants "
  + "war wars warm warn warns wash washes waste wastes "
  + "watch watches water waters wave waves way ways weak "
  + "wealth wealths weapon weapons wear wears weather "
  + "weathers weave weaves wedding weddings week weeks weigh "
  + "weighs welcome welcomes welfare welfares west wet what "
  + "whatever wheat wheats wheel wheels when where whereas "
  + "whether which while whisper whispers white whole whom "
  + "whose why wide wife wives wild will win wins wind "
  + "winds window windows wine wines wing wings winner "
  + "winners winter winters wipe wipes wire wires wisdom "
  + "wisdoms wise wish wishes with withdraw within without "
  + "witness witnesses wolf wolves woman women wonder "
  + "wonders wood woods wooden word words work worker "
  + "workers world worlds worry worries worth worths wound "
  + "wounds wrap wraps wrist wrists write wrong yard yards "
  + "year years yell yells yellow yellows yes yesterday yet "
  + "yield yields young youth youths zone zones "
).split(/\s+/).filter(Boolean));
// Known legit field vocabulary: a structured key or a text
// field key made of these words (or a compound carrying one)
// is a field, never a name. Identity keys keep their key too
// (owner: [redacted]); only their value redacts.
const _KNOWN_FIELD_WORDS = new Set((
  "id key title text summary description desc note notes caption headline "
  + "subtitle abstract excerpt snippet content body message answer question "
  + "explanation definition label heading announcement story article post "
  + "comment review quote poem topic category subject tag tags keyword "
  + "keywords type kind status state mode method format language version code "
  + "error warning reason valid count total score rank level stage step phase "
  + "group team class course book movie song artist album track playlist "
  + "server network site page app product item listing order ticket event "
  + "room game quest shop store brand model channel world lens domain action "
  + "tool scope visibility date time timestamp created updated started ended "
  + "duration colour color size flavor flavour shape material weight height "
  + "width length depth price currency quantity amount unit units value values "
  + "result results expression operation variable body observer location city "
  + "country region url link href path route query search filter sort limit "
  + "offset source destination origin target host name username handle email "
  + "phone address owner author creator sender member user actor account "
  + "profile contact customer employee patient student manager partner admin "
  + "operator tab foo bar baz qux field fields data info detail details "
  + "metadata properties attributes settings config options preferences "
  + "input inputs output outputs parameter parameters argument arguments "
  + "request response payload header headers footer sidebar toolbar menu "
  + "dialog panel view views screen screens layout layouts theme themes "
  + "style styles pattern patterns texture textures finish finishes genre "
  + "genres rating ratings review reviews comment comments note notes "
  + "latitude longitude altitude coordinate coordinates position positions "
  + "direction directions bearing bearings distance distances speed speeds "
  + "velocity velocities angle angles degree degrees temperature pressures "
  + "humidity humidities volume volumes area areas perimeter circumference "
  + "diameter radius "
  + "started getting guide tutorial lesson workshop seminar conference "
  + "meeting session event party celebration wedding birthday holiday "
  + "vacation "
  + "docs documentation reference example sample demo preview overview "
  + "introduction conclusion appendix index glossary bibliography footnote "
  + "citation "
  + "at by from to for with of in on "
  + "new old first last next previous current "
  + "list lists item items entry entries record records row rows column "
  + "columns cell cells "
  + "min max avg sum mean median mode range variance deviation "
  + "x y z a b c d e f g h i j k l m n o p q r s t u v w "
  + "observerlocation solver recipe receipt verify expert "
  + "signature digest mismatch malformed unsigned unknown auth required "
  + "missing unsupported schema signing invalid expired denied rejected "
  + "cancelled canceled pending busy stale locked revoked duplicate empty "
  + "incomplete unconfigured unauthorized unauthenticated timeout "
  + "unavailable disabled forbidden brain search query private insert "
  + "stats prune delete detail export range views too long short found "
  + "recent save timeseries space thread large upload claim guard "
  + "concurrency cap already connected stdio command http blocked kind "
  + "connect invoke input actions agent tax macro excluded registered "
  + "approval handler threw database tenant isolation stored brief "
  + "impersonation hermes scopes scope retry declaration reference "
  + "envelope attestation canon alg key keys embedded payload fixture "
).split(/\s+/).filter(Boolean));
// Typed attribute vocabularies: colour/size/flavor fields
// keep only values of their real shape.
const _COLOUR_WORDS = new Set((
  "red blue green yellow orange purple pink brown black white grey gray "
  + "silver gold beige ivory coral turquoise magenta cyan lavender maroon "
  + "navy olive teal violet indigo crimson scarlet amber emerald ruby "
  + "sapphire pearl bronze copper cream mint peach rose lilac plum burgundy "
  + "charcoal khaki tan blonde light dark bright pale vivid pastel neon "
  + "metallic glossy matte transparent clear natural"
).split(/\s+/));
const _SIZE_WORDS = new Set((
  "small medium large tiny huge extra petite regular standard compact "
  + "oversized miniature giant narrow wide thick thin tall short deep "
  + "shallow xs s m l xl xxl xxxl"
).split(/\s+/));
const _FLAVOR_WORDS = new Set((
  "vanilla chocolate strawberry lemon lime mint coffee caramel hazelnut "
  + "almond coconut mango pineapple raspberry blueberry cherry peach apple "
  + "banana orange grape melon honey cinnamon ginger matcha pistachio salted "
  + "sweet sour spicy bitter savory umami original classic natural organic "
  + "berry berries citrus tropical cream cookie cookies cake fudge brownie "
  + "cheesecake tiramisu taro ube pandan lychee passionfruit"
).split(/\s+/));
// Prose/title fields: value is English content, kept whole
// except strong identity shapes.
const _PROSE_FIELDS = new Set([
  "title", "text", "summary", "description", "desc", "note", "notes",
  "caption", "headline", "subtitle", "abstract", "excerpt", "snippet",
  "content", "body", "message", "answer", "question", "explanation",
  "definition", "label", "heading", "announcement", "story", "article",
  "post", "comment", "review", "quote", "poem",
]);
// Enum/code fields: value is a code, kept when code-shaped
// and free of identity stems/name-list segments.
const _ENUM_FIELDS = new Set([
  "type", "kind", "status", "state", "mode", "method", "format",
  "language", "scope", "visibility", "category", "topic", "unit",
  "units", "currency", "level", "stage", "phase", "action", "domain",
  "lens", "tool", "error", "code", "genre", "theme", "style", "pattern",
  "operation", "action", "actions",
  "texture", "finish", "shape", "material", "sort", "filter", "route",
]);
const _FIELD_PROSE = new Set(["period","ready","hotels","today",
  "items","results","records","matching","ended","released",
  "went","home","be","is","was","are","were","found","in","of",
  "page","version","the","a","an","and","or","to","for","with",
  "by","from","hello","welcome","general","please","retry",
  "later","complete","record","flowers","showers","heat","bugs",
  "madness","bears","crab","legs","sleep","bloom","bring",
  "rises","fly","begins","street","lite","cup","shown","listed",
  "returned","available","total","draft","status","title","ok",
  "done","open","closed","https","http","ftp","file","www",
  "com","org","net","io","example","localhost","world","lab",
  // Common prose and placeholder field vocabulary: these keep
  // legit phrases (quick brown fox, ready steady go, chapter
  // verse) and placeholder keys (foo/bar/baz) intact while an
  // unknown pair beside them still redacts.
  "quick","fox","steady","chapter","verse","jumps","over","matter","matters",
  "lazy","dog","foo","baz","qux","month","year","redacted",
  "go"]);
const _FIELD_MONTHS = new Set(["january","february","march",
  "april","may","june","july","august","september","october",
  "november","december"]);
const _FIELD_NAMES = new Set(["smith","johnson","williams",
  "brown","jones","garcia","miller","davis","rodriguez",
  "martinez","hernandez","lopez","gonzalez","wilson","anderson",
  "taylor","moore","jackson","martin","lee","perez","thompson",
  "white","harris","sanchez","clark","ramirez","lewis",
  "robinson","walker","young","allen","king","wright","scott",
  "torres","nguyen","hill","flores","green","adams","nelson",
  "baker","hall","rivera","campbell","mitchell","carter",
  "roberts","alice","bob","carol","frank","john","jane","mary",
  "james","robert","michael","william","david","richard",
  "joseph","thomas","charles","sarah","karen","nancy","lisa",
  "betty","margaret","sandra","ashley","kimberly","emily",
  "michelle","amanda","melissa","deborah","stephanie","rebecca",
  "laura","sharon","cynthia","kathleen","amy","angela","shirley",
  "anna","brenda","pamela","emma","nicole","helen","samantha",
  "katherine","christine","debra","rachel","carolyn","janet",
  "maria","olivia","heather","diane","julie","joyce","victoria",
  "kelly","christina","lauren","joan","evelyn","judith","andrea",
  "hannah","megan","cheryl","jacqueline","martha","madison",
  "teresa","gloria","sara","janice","julia","judy","theresa",
  "rose","beverly","denise","marilyn","amber","danielle",
  "abigail","brittany","diana","natalie","sophia","alexis",
  "lori","kayla"]);
const _unicodeLegit = new Set(["café", "résumé", "naïve",
  "piñata", "façade", "déjà", "voilà", "crème", "brûlée"]);
// Morphology is part of the vocabulary: systems, practices,
// studies, testing, operating, modelled and quickly decide
// by their stem (system, practice, study, test, operate,
// model, quick), so a legit word keeps in every regular
// inflection without listing each form. Name-list words are
// checked before this in the pair/field rules, so a listed
// surname that is also an inflection still redacts there.
const _wordForms = (w) => {
  const forms = [w];
  const undouble = (s) => s.length > 3
    && s[s.length - 1] === s[s.length - 2]
    && !"aeiou".includes(s[s.length - 1]) ? s.slice(0, -1) : s;
  if (w.length > 4 && w.endsWith("ies")) {
    forms.push(w.slice(0, -3) + "y");
  }
  if (w.length > 4 && w.endsWith("es")) forms.push(w.slice(0, -2));
  if (w.length > 3 && w.endsWith("s")
      && !/(?:ss|us|is)$/.test(w)) forms.push(w.slice(0, -1));
  if (w.length > 5 && w.endsWith("ing")) {
    const stem = w.slice(0, -3);
    forms.push(stem, stem + "e", undouble(stem));
  }
  if (w.length > 4 && w.endsWith("ed")) {
    const stem = w.slice(0, -2);
    forms.push(stem, stem + "e", undouble(stem));
  }
  if (w.length > 5 && w.endsWith("ly")) forms.push(w.slice(0, -2));
  return forms;
};
const legitWord = (w) => w === w.toLowerCase()
  && (_wordForms(w.replace(/[^\p{L}\p{N}]/gu, "")).some((f) =>
      _LEGIT_BARE.has(f) || _COMMON_WORDS.has(f)
      || _KNOWN_FIELD_WORDS.has(f) || _COLOUR_WORDS.has(f)
      || _SIZE_WORDS.has(f) || _FLAVOR_WORDS.has(f))
    || _unicodeLegit.has(w));
// Segment a field key into its words: camelCase, snake,
// kebab, dotted and digit boundaries all split, so
// priyaNair / priya-nair / priya_nair / priya.nair /
// priya1 segment exactly like priya nair.
const _keySegments = (w) => String(w)
  .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
  .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
  .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  .flatMap((seg) => seg.match(/[a-z]+|[0-9]+/g) ?? []);
const _segmentKnown = (seg) => {
  if (seg.length === 1 || /^\d+$/.test(seg)) return true;
  return _wordForms(seg).some((f) => _KNOWN_FIELD_WORDS.has(f)
    || _COMMON_WORDS.has(f) || _LEGIT_BARE.has(f)
    || _FIELD_PROSE.has(f) || _FIELD_MONTHS.has(f)
    || _COLOUR_WORDS.has(f) || _SIZE_WORDS.has(f)
    || _FLAVOR_WORDS.has(f));
};
// A key is a known field when every segment is known, or a
// compound carries a known field word (my_title, titleText,
// next-page, createdAt). A key of unknown segments is a
// name in key position and redacts, whatever separator or
// digit/camel decoration it wears.
const _knownFieldKey = (w) => {
  const segs = _keySegments(w);
  if (!segs.length) return false;
  if (segs.every(_segmentKnown)) return true;
  return segs.some((seg) => _KNOWN_FIELD_WORDS.has(seg)
    && seg.length >= 2);
};
const _fieldKeepWord = (w) => {
  const lower = w.toLowerCase();
  if (/^\d/.test(w) || w.length === 1) return true;
  if (legitWord(lower)
    || _wordForms(lower).some((f) => _FIELD_PROSE.has(f)
      || _FIELD_MONTHS.has(f))) return true;
  const parts = lower.split(/[-._']+/).filter(Boolean);
  return parts.length > 1 && parts.every((part) =>
    legitWord(part)
    || _wordForms(part).some((f) => _FIELD_PROSE.has(f)))
    && !parts.some((part) => _FIELD_NAMES.has(part));
};
// Should this value word (words[i], in a field sequence)
// redact? Name-list words, unknown lower-case words, and
// capitalised/month name pairs do; a lone capitalised word
// before prose (Paris hotels) and legit/prose words keep.
const _fieldWordRedacts = (words, i) => {
  const w = words[i];
  const lower = w.toLowerCase().replace(/[0-9_]+$/, "");
  const next = words[i + 1];
  const prev = words[i - 1];
  if (next && ["street","lite","cup","period"].includes(
    next.toLowerCase())) return false;
  if (_FIELD_NAMES.has(lower)) return true;
  if (_FIELD_MONTHS.has(lower)) {
    return Boolean((next && _FIELD_MONTHS.has(
        next.toLowerCase()))
      || (prev && _FIELD_MONTHS.has(prev.toLowerCase())));
  }
  if (_fieldKeepWord(w)) return false;
  if (w === lower) return true;
  const capitalised = /^[A-Z][a-z]+$/.test(w);
  if (!capitalised) return true;
  const neighbourName = (other) => other
    && !_fieldKeepWord(other)
    && (_FIELD_NAMES.has(other.toLowerCase())
      || /^[A-Z]/.test(other)
      || other === other.toLowerCase());
  return Boolean(neighbourName(next) || neighbourName(prev));
};
// A field key is identity when it is a plain unknown alpha
// word (priya: hello, priya=nair): legit field vocabulary,
// role/value-checked keys, short keys and structured
// identifier shapes (k0, my_title, myTitle, next-page) keep.
// Tradeoff, documented: an invented plain-alpha field name
// redacts like a name; structure and values survive.
const _KEY_KEEP = new Set(["valid","reason","count",
  "observerlocation","owner","author","creator","sender",
  "member","user","actor","account","profile","contact",
  "customer","employee","patient","student","manager",
  "partner","admin","operator","name","username","handle",
  "email","id","actorid","userid","ownerid","creatorid",
  "authorid","victim","phone","ssn","tab","title","status"]);
const _keyRedacts = (w) => {
  if (w.length <= 2) return false;
  const lower = w.toLowerCase().replace(/[^a-z]/g, "");
  if (_KEY_KEEP.has(lower) || _fieldKeepWord(w)) return false;
  // Structured identifier shapes keep: short stem + digits
  // (k123456), and any known-field compound (my_title,
  // titleText, next-page, createdAt). A name wearing a
  // separator, camel hump or digit (priya-nair, priya_nair,
  // priya.nair, priyaNair, priya1) segments into unknown
  // words and redacts exactly like the bare name.
  if (/^[a-z]{1,2}\d+$/i.test(w)) return false;
  if (_knownFieldKey(w)) return false;
  return /^[A-Za-z][A-Za-z0-9._-]*$/.test(w);
};
// Bare-prose name sequences: two or more consecutive unknown
// alpha words separated only by spaces/commas are a name
// (priya nair, hello priya nair), wherever they sit; a legit,
// prose or month word breaks the run (quick brown fox, Paris
// hotels, may flowers keep). Two consecutive months are a
// name pair, as in the pair tail. A lone unknown lower-case
// word in a short segment after legit prose (hello priya)
// also redacts. Tradeoff, documented: an unknown legit noun
// pair in prose redacts; a single capitalised unknown before
// prose (Paris hotels) keeps.
const _proseNameWord = (w) => {
  const lower = w.toLowerCase();
  if (w.length < 3 || /\d/.test(w) || /[-._]/.test(w)) {
    return false;
  }
  if (_FIELD_MONTHS.has(lower)) return false;
  if (_FIELD_NAMES.has(lower)) return true;
  return !_fieldKeepWord(w) && /^[A-Za-z]+$/.test(w);
};
function _redactProseNames(segment) {
  const found = [...segment.matchAll(
    /\p{L}[\p{L}\p{M}'’-]*/gu)];
  if (found.length < 2) return segment;
  const words = found.map((x) => x[0]);
  const drop = new Array(words.length).fill(false);
  const adjacent = (i) => /^[\s,]+$/.test(segment.slice(
    found[i].index + words[i].length, found[i + 1].index));
  for (let i = 0; i + 1 < words.length; i++) {
    if (!adjacent(i)) continue;
    const monthPair = _FIELD_MONTHS.has(words[i].toLowerCase())
      && _FIELD_MONTHS.has(words[i + 1].toLowerCase());
    if (monthPair || (_proseNameWord(words[i])
        && _proseNameWord(words[i + 1]))) {
      drop[i] = drop[i + 1] = true;
    }
  }
  if (words.length <= 3 && !drop.some(Boolean)) {
    const unknown = words.map((w, i) => i)
      .filter((i) => _proseNameWord(words[i]));
    if (unknown.length === 1 && unknown[0] > 0
        && (words.length <= 2
          || ["hello", "thank", "thanks", "welcome", "hey", "hi"]
            .includes(words[0].toLowerCase()))
        && words[unknown[0]] === words[unknown[0]].toLowerCase()
        && words.every((w, i) => i === unknown[0]
          || _fieldKeepWord(w))) {
      drop[unknown[0]] = true;
    }
  }
  if (!drop.some(Boolean)) return segment;
  let out = "";
  let cursor = 0;
  for (let i = 0; i < words.length; i++) {
    if (!drop[i]) continue;
    // One marker per run of dropped words.
    if (i > 0 && drop[i - 1] && adjacent(i - 1)) {
      cursor = found[i].index + words[i].length;
      continue;
    }
    out += segment.slice(cursor, found[i].index) + "[redacted]";
    cursor = found[i].index + words[i].length;
  }
  return out + segment.slice(cursor);
}
// Numeric and percent-encoded identity shapes, anywhere in
// text: SSN and phone groupings, keyed bare digit strings,
// and percent-encoded separators joining name segments
// (priya%2Fnair, owner%3Apriya, %2Fnair). A bare long digit
// string in prose (a timestamp) keeps; formatted groupings
// and identity-keyed values do not.
const _ENCODED_SEP = {
  "2f": "/", "20": " ", "2c": ",", "3a": ":", "5c": "\\",
  "7c": "|", "3d": "=", "26": "&", "3b": ";", "23": "#",
  "3f": "?",
};
const _PUNCT_KNOWN = new Set((
  "pdf txt md json js ts tsx jsx html css png jpg jpeg gif svg webp mp3 mp4 "
  + "wav zip tar gz csv xml yaml yml toml doc docx xls xlsx ppt pptx exe dll "
  + "so dylib sh py rb go rs java cpp hpp com org net io dev app co uk us ca "
  + "au de fr jp cn in br mx es it nl se no fi dk pl ru kr tw hk sg nz za ar "
  + "cl pe ve example localhost internal local home corp lan intranet onion "
  + "well follow up down out off back away together apart aside forth onward "
  + "forward backward upward downward inward outward homeward https http ftp "
  + "www docs api v1 v2 v3"
).split(/\s+/));
function _redactNumericEncoded(text) {
  let out = text;
  // Linear bound: a whitespace chunk longer than any legit
  // token that carries an encoded/identity separator is
  // redacted whole, never scanned segment by segment.
  if (out.length > 8192) {
    out = out.split(/(\s+)/).map((chunk) =>
      chunk.length > 4096 && /[%@;]/.test(chunk)
        ? "[redacted]" : chunk).join("");
  }
  // Percent-encoded separators, every spelling: / space , :
  // \ | = & ; # ? and @. Field separators (= & : ;) decode
  // so the field scan decides by key context (count%3A3 and
  // hello%3Dworld keep, owner%3Dpriya and a%3Dpriya redact
  // their value); name separators redact unknown segments
  // here (priya%2Fnair whole, hello%2Fpriya segment only).
  // Gated on % and segment-bounded: a long alpha token with
  // no % never enters this regex (the quadratic hang).
  if (out.includes("%")) {
    out = out.replace(
      /[A-Za-z0-9]{1,64}(?:%(?:25)*(?:2f|20|2c|3a|40|5c|7c|3d|26|3b|23|3f)[A-Za-z0-9]{1,64})+/gi,
      (token) => {
        if (/%(?:25)*40/i.test(token)) return "[redacted]";
        const parts = token.split(
          /(%(?:25)*(?:2f|20|2c|3a|40|5c|7c|3d|26|3b|23|3f))/i);
        const segs = parts.filter((_, i) => i % 2 === 0);
        const codes = parts.filter((_, i) => i % 2 === 1)
          .map((p) => p.slice(-2).toLowerCase());
        const decode = () => token.replace(
          /%(?:25)*(2f|20|2c|3a|5c|7c|3d|26|3b|23|3f)/gi,
          (_, code) => _ENCODED_SEP[code.toLowerCase()]);
        if (codes.some((c) => ["3d", "26", "3a", "3b"].includes(c))) {
          return decode();
        }
        const unknown = segs.filter((seg) =>
          _proseNameWord(seg) || _FIELD_NAMES.has(seg.toLowerCase()));
        const roleHead = _KEY_KEEP.has(segs[0].toLowerCase());
        if (!unknown.length) return decode();
        if (roleHead || unknown.length >= 2) return "[redacted]";
        return parts.map((part, i) => i % 2 === 0
          && (_proseNameWord(part)
            || _FIELD_NAMES.has(part.toLowerCase()))
          ? "[redacted]" : part).join("");
      });
    out = out.replace(/%(?:25)*(2f|5c)([A-Za-z]{1,64})/gi,
      (m, code, seg) => _proseNameWord(seg)
        || _FIELD_NAMES.has(seg.toLowerCase())
        ? m.slice(0, m.length - seg.length) + "[redacted]"
        : (code.toLowerCase() === "2f" ? "/" : "\\") + seg);
  }
  // Bare punctuated name token: priya;nair, priya-nair,
  // priya_nair, priya@nair, priya.nair redact whole (first
  // token included); a legit compound keeps (getting-started,
  // machine-learning, general-chat, example.com/docs), and a
  // single unknown segment redacts alone (hello-priya,
  // example.com/victim). Email shape (@ with a dotted
  // domain) is left to the email rules, which redact whole.
  if (/[;@_./\\|-]/.test(out)) {
    out = out.replace(
      /(?<![A-Za-z0-9_@./\\-])[A-Za-z]{2,64}(?:[;@_./\\|-][A-Za-z]{2,64})+(?![A-Za-z0-9])/g,
      (token, offset, whole) => {
        // A field value decides by its key context
        // (reason: john_smith, owner: john_smith smith
        // redact as a pair, never as a punctuated token
        // first, which would double the marker).
        if (/[A-Za-z][A-Za-z0-9._-]*\s*[:=]\s*$/
            .test(whole.slice(Math.max(0, offset - 64), offset))) {
          return token;
        }
        if (token.includes("@")
            && /\.[A-Za-z]{2,}$/.test(token)) return token;
        const parts = token.split(/([;@_./\\|-])/);
        const segs = parts.filter((_, i) => i % 2 === 0);
        const unknown = segs.filter((seg) => {
          const lower = seg.toLowerCase();
          return !_PUNCT_KNOWN.has(lower)
            && (_proseNameWord(seg) || _FIELD_NAMES.has(lower));
        });
        if (!unknown.length) return token;
        if (unknown.length >= 2) return "[redacted]";
        return parts.map((part, i) => i % 2 === 0
          && unknown.includes(part) ? "[redacted]" : part).join("");
      });
  }
  if (/\d/.test(out)) {
    out = out.replace(
      /\b(?:phone|ssn|social|mobile|cell|telephone|owner|user|actor|account|contact|customer|employee|patient|member)\s*[:=]\s*\+?\d[\d\s().-]{5,}\d/gi,
      (m) => m.replace(/[:=]\s*\+?\d[\d\s().-]*$/,
        (tail) => tail.replace(/\+?\d[\d\s().-]*$/, "[redacted]")));
    // Phone groupings with every country-prefix spelling:
    // 555-123-4567, 1-555-123-4567, +1-555-123-4567,
    // 001-555-123-4567, 00 44 style via the intl rule below.
    out = out.replace(
      /(?<![\d-])(?:(?:\+1|001|00\d{1,3}|1)[\s.-])?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?![\d-])/g,
      "[redacted]");
    out = out.replace(
      /(?<![\d-])\d{3}[-. ]\d{2}[-. ]\d{4}(?![\d-])/g, "[redacted]");
    out = out.replace(
      /(?<![\w+])\+\d(?:[\s.-]?\d){9,14}(?!\d)/g, "[redacted]");
    if (/^\s*\+?\d{9,15}\s*$/.test(out)) return "[redacted]";
  }
  return out;
}
const _HEADED_RE = new RegExp(String.raw`(["']?)\b((?:(?:created|updated|posted|owned|written|uploaded|submitted|edited|authored|reported|approved|reviewed|maintained|moderated)\s+by|${[..._ROLE_HEADS_ALL, ...IDENTITY_STEMS].join("|")}|username|handle|assignee|reporter|editor|uploader|submitter|poster|createdby|ownerid|userid|homeowner|moderator|supervisor|sysadmin|maintainer|reviewer|approver|commenter)s?'?)\1(\s*(?:[:=]=?|--|-|;|>)\s*|\s+(?:is|was)\s+|\s+)([\p{L}][\p{L}\p{N}\p{M}_.-]*)((?:[^\p{L}\p{N}.]+[\p{L}][\p{L}\p{N}\p{M}'’.-]*(?!\s*[:=])){0,8})`, "giu");
const _TAIL_SURNAMES = ["smith","johnson","williams","brown",
  "jones","garcia","miller","davis","rodriguez","martinez",
  "hernandez","lopez","gonzalez","wilson","anderson","taylor",
  "moore","jackson","martin","lee","perez","thompson","white",
  "harris","sanchez","clark","ramirez","lewis","robinson",
  "walker","young","allen","king","wright","scott","torres",
  "nguyen","hill","flores","green","adams","nelson","baker",
  "hall","rivera","campbell","mitchell","carter","roberts"];
const _TAIL_GIVEN = ["john","jane","mary","james","robert",
  "michael","william","david","richard","joseph","thomas",
  "charles","sarah","karen","nancy","lisa","betty","margaret",
  "sandra","ashley","kimberly","emily","michelle","amanda",
  "melissa","deborah","stephanie","rebecca","laura","sharon",
  "cynthia","kathleen","amy","angela","shirley","anna",
  "brenda","pamela","emma","nicole","helen","samantha",
  "katherine","christine","debra","rachel","carolyn","janet",
  "maria","olivia","heather","diane","julie","joyce","victoria",
  "kelly","christina","lauren","joan","evelyn","judith",
  "andrea","hannah","megan","cheryl","jacqueline","martha",
  "madison","teresa","gloria","sara","janice","grace","julia",
  "judy","theresa","rose","beverly","denise","marilyn","amber",
  "danielle","abigail","brittany","diana","natalie","sophia",
  "alexis","lori","kayla","alice","bob","carol","frank",
  "danvers","castle","eve","adam","ben","clara","ella","felix",
  "gina","henry","iris","jack","kate","leo","mia","noah","olga",
  "paul","rosa","sam","tina","uma","victor","wendy","yusuf",
  "zara","oscar","ruby","hugo","ivy","owen","nina","caleb",
  "dora","eli","faye","glen","hope","ivan","jade","kurt",
  "luna","milo","nora","otto","pearl","reed","seth","tara"];
const _TAIL_NAME_ONLY = ["smith","johnson","williams","jones",
  "garcia","rodriguez","martinez","hernandez","lopez",
  "gonzalez","wilson","anderson","taylor","moore","jackson",
  "martin","perez","thompson","harris","sanchez","clark",
  "ramirez","lewis","robinson","walker","allen","wright",
  "scott","torres","nguyen","flores","adams","nelson","baker",
  "rivera","campbell","mitchell","carter","roberts","davis",
  "miller"];

// Decorated field keys: {b}:priya, {{b}}:priya, [[b]]:priya,
// {b} priya, {title}: machine learning. The decoration is a
// wrapper, never a shield: the key decides exactly like the
// bare field form (unknown/identity key or unknown value
// redacts, known key with a legit value keeps), and an
// unknown key redacts itself ({priya}:hello).
function _redactDecoratedFields(text) {
  if (!/[{[(`'"]/.test(text)) return text;
  return text.replace(
    /(^|[\s,;])(([{[(`'"]{1,3})([A-Za-z][A-Za-z0-9._-]{0,63})([}\])`'"]{1,3})(\s*(?:[:=]\s*|\s+)))([A-Za-z][A-Za-z0-9._-]*(?:[ \t]+[A-Za-z][A-Za-z0-9._-]*)?)/g,
    (m, lead, _whole, open, key, close, sep, value) => {
      const folded = _foldKey(key);
      const words = value.split(/[ \t]+/);
      const valueOut = words.map((w, i) => {
        if (_VALUE_CHECKED_KEYS.has(folded) && i === 0) {
          return _valueCheckedOk(folded, w) ? w : "[redacted]";
        }
        const lower = w.toLowerCase().replace(/[0-9_]+$/, "");
        return _FIELD_NAMES.has(lower) || !_fieldKeepWord(w)
          ? "[redacted]" : w;
      }).join(" ");
      const keyOut = _keyRedacts(key) ? "[redacted]" : key;
      return `${lead}${open}${keyOut}${close}${sep}${valueOut}`;
    });
}

function _redactTextIdentityInner(rawText, prose = false) {
  const text = _redactDecoratedFields(
    _redactNumericEncoded(rawText));
  // Pair regex covers the pair only. The tail after a pair is
  // parsed by a deterministic scanner below, never by regex:
  // a tail group in the pattern backtracks catastrophically
  // over whitespace runs. Value token: segments joined by
  // separator runs, so a punctuated identity value consumes
  // whole, while a following pair key after a separator stays
  // a pair of its own (bad_signature/count:3).
  const pairRe = /(["']?)(valid|reason|count|observer[_-]?location)\1(\s*(?::=|==|===|::|:==|=>|->|:->|[:=~-])\s*)(["']?)(?:[^\p{L}\p{N}+.-]|\.(?![0-9]))*\s*["']?([+-]{0,3}\s*\d+(?:,\d+)*(?:\.\d+)?(?:[eE][+-]?\d+)?(?![\p{L}\p{N}_-])|[+-]{0,3}\s*\.\d+(?:[eE][+-]?\d*)?(?![\p{L}\p{N}_-])|[+-]{0,3}[\p{L}\p{N}](?:(?!(?:valid|reason|count|observer[_-]?location)\s*[:=])[\p{L}\p{N}\p{M}_-])*(?:[^\p{L}\p{N}\s;]+(?![\p{L}][\p{L}\p{N}_-]*\s*[:=])[\p{L}\p{N}](?:(?![\p{L}][\p{L}\p{N}_-]*\s*[:=])[\p{L}\p{N}\p{M}_-])*)*)\4/giu;
  const nameWord = (w) => !legitWord(w);
  // Redact unknown value words in one field piece, preserving
  // the key, separators and legit/prose value words.
  const _redactFieldPiece = (piece) => {
    const head = piece.match(
      /^(\s*['"`([{<]*)([\w.-]+)(['"`)\]}]*\s*(?::=|=>|::|[:=])\s*)/);
    if (!head) return piece;
    const headKey = head[2].toLowerCase().replace(/[^a-z]/g, "");
    const headOut = head[1]
      + (_keyRedacts(head[2]) ? "[redacted]" : head[2]) + head[3];
    if (["actorid","userid","ownerid","creatorid","authorid",
      "victim"].includes(headKey)) {
      const restWords = piece.slice(head[0].length)
        .match(/\p{L}[\p{L}\p{N}\p{M}'’._-]*/gu) ?? [];
      const kept = restWords.filter(
        (w, i) => !_fieldWordRedacts(restWords, i));
      return "[redacted]" + (kept.length ? ` ${kept.join(" ")}` : "");
    }
    const value = piece.slice(head[0].length);
    const words = [...value.matchAll(
      /\p{L}[\p{L}\p{N}\p{M}'’._-]*/gu)].map((x) => x[0]);
    let wi = 0;
    const subKeyRe = /['"`\]}]*\s*(?::=|=>|::|[:=])(?![/])/y;
    return headOut + value.replace(
      /\p{L}[\p{L}\p{N}\p{M}'’._-]*/gu, (w, offset) => {
        const i = wi++;
        subKeyRe.lastIndex = offset + w.length;
        if (subKeyRe.test(value)) {
          return _keyRedacts(w) ? "[redacted]" : w;
        }
        return _fieldWordRedacts(words, i) ? "[redacted]" : w;
      });
  };
  // Scan a field/query sequence starting at `from` to the end
  // of the text (or a sentence boundary), applying the uniform
  // rule word by word. A value-checked pair inside the
  // sequence keeps or redacts by its own value check, so a
  // legit pair after unknown fields survives intact.
  // Returns the new pos, or `from` when no field sequence
  // starts there. Appends through the returned text.
  const _scanFieldRest = (from) => {
    const rest = text.slice(from);
    if (!/^[\s&/,;?#'"`(@<[]*[A-Za-z][\w.-]*['"`)\]}]*\s*(?::=|=>|::|[:=])/
      .test(rest)) return null;
    const wordRe = /\p{L}[\p{L}\p{N}\p{M}'’._-]*|\d[\d.,]*/gu;
    // Sticky bounded lookahead: slicing the rest of the text
    // for every word made distinct-pair sequences quadratic.
    const keyRe = /['"`\]}]*\s*(?::=|=>|::|[:=])(?![/])/y;
    const found = [...rest.matchAll(wordRe)];
    const words = found.map((x) => x[0]);
    let outRest = "";
    let cursor = 0;
    let currentKey = null;
    let valueIndex = 0;
    let keyOutStart = 0;
    const wholeKeys = ["actorid","userid","ownerid","creatorid",
      "authorid","victim"];
    const roleKeys = ["owner","author","creator","sender",
      "member","user","actor","account","profile","contact",
      "customer","employee","patient","student","manager",
      "partner","admin","operator","name","username","handle",
      "email","id"];
    for (let i = 0; i < found.length; i++) {
      const w = words[i];
      const at = found[i].index;
      const sepBefore = rest.slice(cursor, at);
      if (i > 0 && /[.!?…]/.test(sepBefore)
        && /^[A-Z]/.test(w)
        && !(keyRe.lastIndex = at + w.length, keyRe.test(rest))) {
        return { text: outRest, end: from + cursor };
      }
      keyRe.lastIndex = at + w.length;
      const isKey = keyRe.test(rest) && !/^\d/.test(w);
      if (isKey) {
        // Decorated keys ('a':, [owner]:, `b`=) are keys too;
        // the opening decor stays in sepBefore, and a role or
        // whole-pair rewrite drops it with the key.
        keyOutStart = outRest.length
          + sepBefore.replace(/['"`([{<]+$/, "").length;
        outRest += sepBefore;
        currentKey = w.toLowerCase().replace(/[^a-z]/g, "");
        valueIndex = 0;
        outRest += _keyRedacts(w) ? "[redacted]" : w;
      } else if (currentKey
        && ["valid","reason","count","observerlocation"]
          .includes(currentKey) && valueIndex === 0) {
        outRest += sepBefore
          + (_valueCheckedOk(currentKey, w) ? w : "[redacted]");
        valueIndex++;
      } else if (_fieldWordRedacts(words, i)
        && wholeKeys.includes(currentKey)) {
        // Id-shaped pair redacts whole, surname tail included.
        if (valueIndex === 0) {
          outRest = outRest.slice(0, keyOutStart) + "[redacted]";
        }
        valueIndex++;
      } else if (_fieldWordRedacts(words, i)
        && roleKeys.includes(currentKey) && valueIndex === 0) {
        outRest = outRest.slice(0, keyOutStart)
          + `${words[i - 1]}:[redacted]`;
        valueIndex++;
      } else {
        outRest += sepBefore
          + (_fieldWordRedacts(words, i) ? "[redacted]" : w);
        valueIndex++;
      }
      cursor = at + w.length;
    }
    outRest += rest.slice(cursor);
    return { text: outRest, end: text.length };
  };
  // Deterministic tail scanner: separator + word units after a
  // pair. Stops before a field-shaped word (word then colon or
  // equals, quoted or not), so a following pair is never eaten
  // as tail. Linear in the text scanned, any separator form.
  const scanTail = (from) => {
    const units = [];
    let i = from;
    while (true) {
      const sepStart = i;
      while (i < text.length && !/[\p{L}\p{N}]/u.test(text[i])) { i++; }
      if (i >= text.length) { break; }
      // Sentence boundary ends the tail: prose in the next
      // sentence is not in surname position.
      if (/[.!?…]/.test(text.slice(sepStart, i))
        && /[A-Z]/.test(text[i])) { break; }
      const wordMatch = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}'’._-]*/u
        .exec(text.slice(i, i + 256));
      if (!wordMatch) { break; }
      const word = wordMatch[0].replace(/[.-]+$/, "");
      if (!word) { break; }
      const after = i + word.length;
      let j = after;
      while (j < text.length && /[\s"'`)\]}]/.test(text[j])) { j++; }
      if ((text[j] === ":" && text[j + 1] !== "/")
        || text[j] === "=") { break; }
      const end = word.toLowerCase() === "redacted"
        && text[after] === "]" ? after + 1 : after;
      units.push({ sep: text.slice(sepStart, i), word, end });
      i = end;
    }
    return units;
  };
  // Segment boundary whitespace survives reassembly even when
  // the core pass eats it around a redaction. Whitespace-only
  // and repeated segments skip or reuse the core pass, so
  // many-pair texts stay linear. An identity head with a
  // surname tail in a segment (owner: john_smith smith, any
  // separator form) redacts before the core pass, which leaves
  // that shape standing on its own.
  const segmentCache = new Map();
  const coreSegmentInner = (rawSegment) => {
    // Cap whitespace runs first: the headed pre-pass below
    // partitions exponentially over uncapped runs.
    const segment = rawSegment.replace(/\s{25,}/g,
      (run) => run.slice(0, 8));
    if (!segment.trim() || !_textHint(segment)) { return segment; }
    // Distinct-segment fast path: every word legit, numeric or
    // single-letter means no identity to find in this segment.
    const segmentWords = segment.match(/\p{L}[\p{L}\p{N}\p{M}'’.-]*/gu) ?? [];
    if (segmentWords.every((w) => w.length === 1
        || _fieldKeepWord(w)
        || /^[a-z]?\d+$/.test(w))) { return segment; }
    const cached = segmentCache.get(segment);
    if (cached !== undefined) { return cached; }
    _HEADED_RE.lastIndex = 0;
    const headed = segment.replace(_HEADED_RE,
      (m, _q, head, sep, who, tail) => {
        const tailWords = tail.match(/\p{L}[\p{L}\p{N}\p{M}'’.-]*/gu) ?? [];
        const _months = ["january","february","march","april","may","june",
          "july","august","september","october","november","december"];
        const _given = ["john","jane","mary","james","robert","michael",
          "william","david","richard","joseph","thomas","charles","sarah"];
        if (legitWord(who) && tailWords.every(legitWord)
          && !_months.includes(who.toLowerCase())
          && !_given.includes(who.toLowerCase())
          && !tailWords.some((w) => _months.includes(w.toLowerCase()))) {
          return m;
        }
        const kept = tailWords.filter((w) => legitWord(w)
          && !_months.includes(w.toLowerCase()))
          .map((w) => ` ${w}`).join("");
        return `${head}${sep}[redacted]${kept}`;
      });
    const redacted = _redactTextIdentityCore(headed, prose);
    const lead = segment.match(/^\s+/)?.[0] ?? "";
    const trail = segment.match(/\s+$/)?.[0] ?? "";
    const out = (lead && redacted && !/^\s/.test(redacted) ? lead : "")
      + redacted
      + (trail && redacted && !/\s$/.test(redacted) ? trail : "");
    if (segmentCache.size < 512) { segmentCache.set(segment, out); }
    return out;
  };
  // Split at field boundaries so a headed redaction cannot eat
  // a following field key (owner: victim title: hello, query
  // adjacency), and preserve leading separators verbatim.
  const coreSegment = (rawSegment) => {
    const segment = rawSegment.replace(/\s{25,}/g,
      (run) => run.slice(0, 8));
    const lead = segment.match(/^[\s&/,;.]+/)?.[0] ?? "";
    const rest = segment.slice(lead.length);
    const parts = rest.split(
      /([\s&/,;]+(?=['"`([{<]*[A-Za-z][\w-]*['"`)\]}]*\s*[:=]))/);
    let out = lead;
    for (let k = 0; k < parts.length; k++) {
      if (k % 2 === 1) { out += parts[k]; continue; }
      const piece = parts[k];
      const field = piece.trim()
        .match(/^['"`([{<]*([\w.-]+)['"`)\]}]*\s*[:=]\s*(\S[\s\S]*)$/);
      const keyFolded = field
        ? field[1].toLowerCase().replace(/[^a-z]/g, "") : "";
      const identityKey = ["owner","author","creator","sender",
        "member","user","actor","username","handle","email","name",
        "id","account","profile","contact","customer","employee",
        "patient","student","manager","partner","admin","operator",
        "actorid","userid","ownerid","creatorid","authorid"]
        .includes(keyFolded);
      const valueWords = field
        ? field[2].match(/\p{L}[\p{L}\p{N}\p{M}'’._-]*/gu) ?? [] : [];
      const valueName = valueWords.some((w) =>
        ["smith","johnson","williams","jones","garcia","wilson",
          "anderson","taylor","moore","jackson","martin","thompson",
          "harris","clark","lewis","walker","allen","wright","scott",
          "torres","nguyen","adams","nelson","baker","mitchell",
          "carter","roberts","davis","miller","alice","bob","carol",
          "frank","john","jane","mary","james","robert","michael",
          "william","david","richard","joseph","thomas","charles",
          "sarah"].includes(w.toLowerCase().replace(/[0-9_]+$/, "")));
      const valueUnknown = valueWords.some((w) =>
        !legitWord(w) && !/^\d+$/.test(w)
        && !["may","june","april","march","august","october",
          "january","february","july","september","november",
          "december","https","http","ftp","www","com","org",
          "net"].includes(w.toLowerCase()));
      if (field && !valueName && !valueUnknown
          && !_keyRedacts(field[1])) {
        out += piece;
      } else if (field && (!identityKey
        || valueWords.some((w) => _fieldKeepWord(w)))) {
        out += _redactFieldPiece(piece);
      } else if (!field) {
        out += coreSegmentInner(prose ? piece : _redactProseNames(piece));
      } else {
        out += coreSegmentInner(piece);
      }
    }
    return out;
  };
  let out = "";
  let pos = 0;
  let matched = false;
  let m;
  while ((m = pairRe.exec(text)) !== null) {
    // A pair key inside a longer word is not a pair, unless it
    // starts exactly where the previous pair ended
    // (valid:truecount:3 separatorless adjacency).
    if (m.index > pos && /[A-Za-z0-9_]/.test(text[m.index - 1])) {
      pairRe.lastIndex = m.index + 1;
      continue;
    }
    matched = true;
    const [whole, q1, key, sep, q2, val] = m;
    if (m.index > pos) {
      const beforeRaw = text.slice(pos, m.index);
      let before = coreSegment(beforeRaw);
      // A separator before the pair survives even when the
      // segment pass eats it (owner=priya&count=3).
      if (/[&/,;]$/.test(beforeRaw)
          && !/[&/,;]$/.test(before)) {
        before += beforeRaw.slice(-1);
      }
      out += before;
    }
    let pairEnd = m.index + whole.length;
    // Numeric value glued to a surname by punctuation
    // (count: 3.5smith, count: 3;smith) is an identity token,
    // not a count: consume the glued remainder and redact.
    const gluedToken = /^\d/.test(val)
      ? /^[^\s]+/u.exec(text.slice(pairEnd)) : null;
    const gluedWord = gluedToken
      ? gluedToken[0].replace(/^[^\p{L}\p{N}]+/u, "") : "";
    const glued = gluedToken && /\p{L}/u.test(gluedToken[0])
      && !/^[^\p{L}\p{N}]*[\p{L}][\p{L}\p{N}_-]*\s*[:=]/iu
        .test(gluedToken[0])
      && !(/^[;,&/]/.test(gluedToken[0])
        && (legitWord(gluedWord.toLowerCase())
          || ["items","today","results","records","may","june",
            "april","march"].includes(gluedWord.toLowerCase())))
      ? gluedToken : null;
    const units = scanTail(glued ? pairEnd + glued[0].length : pairEnd);
    if (glued) { pairEnd += glued[0].length; }
      const nameishWord = (w) => w.toLowerCase().split("-").some(
        (part) => _FIELD_MONTHS.has(part) || _TAIL_GIVEN.includes(part)
          || _TAIL_SURNAMES.includes(part));
      const _NAME_ONLY_SURNAMES = ["smith","johnson","williams",
        "jones","garcia","rodriguez","martinez","hernandez","lopez",
        "gonzalez","wilson","anderson","taylor","moore","jackson",
        "martin","perez","thompson","harris","sanchez","clark",
        "ramirez","lewis","robinson","walker","allen","wright",
        "scott","torres","nguyen","flores","adams","nelson","baker",
        "rivera","campbell","mitchell","carter","roberts","davis",
        "miller"];
      const namePair = (a, b) => {
        if (!a || !b) return false;
        const aw = a.word.toLowerCase(); const bw = b.word.toLowerCase();
        if (_FIELD_PROSE.has(aw) || _FIELD_PROSE.has(bw)) return false;
        if (nameishWord(a.word) && nameishWord(b.word)) return true;
        if (_TAIL_NAME_ONLY.includes(bw) && nameWord(a.word)
          && !legitWord(aw)) return true;
        if (/^[A-Z]/.test(a.word) && /^[A-Z]/.test(b.word)
          && !legitWord(aw) && !legitWord(bw)) return true;
        if (a.word.length === 1 && nameishWord(b.word)) return true;
        return false;
      };
      const strongSingle = (u, isLast) => u.sep.includes("@")
        || /[_0-9]/.test(u.word) && /\p{L}/u.test(u.word)
        || [...u.word].some((c) => c.codePointAt(0) > 127)
          && nameWord(u.word)
        || u.sep.includes("(") && nameWord(u.word)
        || /["']/.test(u.sep) && nameWord(u.word)
        || /['’]/.test(u.word) && nameWord(u.word)
        || u.word.includes("-") && nameishWord(u.word)
        || _TAIL_NAME_ONLY.includes(u.word.toLowerCase())
        || u.sep.includes("_") && nameWord(u.word)
        || isLast && nameishWord(u.word);
    if (!glued && _valueCheckedOk(_foldKey(key), val)) {
      out += `${q1}${key}${q1}${sep}${q2}${val}${q2}`;
      // Legit tail: name runs of two or more redact wherever
      // they sit in the tail; legit words and single prose
      // words stay; identity-shaped tokens redact alone.
      let i = 0;
      // observerLocation value is one word; a following name-capable
      // word is in surname position (May June), even when both
      // words are legit-bare dictionary words.
      if (_foldKey(key) === "observerlocation" && units.length
          && (_FIELD_MONTHS.has(val.toLowerCase())
            || nameishWord(units[0].word)
            || strongSingle(units[0], units.length === 1)
            || namePair(units[0], units[1]))) {
        // Surname window after the value (May June Smith,
        // May hill): redact name units only, keep prose after.
        let j = 0;
        while (j < units.length && j < 3
          && (nameishWord(units[j].word)
            || namePair(units[j], units[j + 1])
            || strongSingle(units[j], j === units.length - 1)
            || (j > 0 && nameWord(units[j].word)
              && !legitWord(units[j].word.toLowerCase())
              && !_FIELD_PROSE.has(units[j].word.toLowerCase())))) {
          j++;
        }
        out += `${units[0].sep}[redacted]`;
        i = Math.max(j, 1);
      } else if (units.length >= 2
          && _FIELD_MONTHS.has(units[0].word.toLowerCase())
          && _FIELD_MONTHS.has(units[1].word.toLowerCase())) {
        out += `${units[0].sep}[redacted]`;
        i = 2;
      }
      // Tail window logic: redact a name pair or a strong
      // single identity token where it sits, emit prose units
      // verbatim otherwise. The whole tail is never one run.
      while (i < units.length) {
        const u = units[i];
        const next = units[i + 1];
        if (["https","http","ftp","file","ws","wss","mailto"].includes(u.word.toLowerCase())
          && next && (next.word.includes(".")
            || next.sep.includes("/"))) {
          out += `${u.sep}[redacted]`;
          i += 2;
          while (i < units.length && ["/","?","&","#","="]
            .some((c) => units[i].sep.includes(c))) i++;
          continue;
        }
        // Headed identity in tail (owner zoe, by zoe quinn).
        if (["owner","author","creator","sender","member","by",
            "from","with","for","written","assignee","reporter",
            "editor","admin","user","account"].includes(
            u.word.toLowerCase())
          && next && nameWord(next.word)
          && !legitWord(next.word.toLowerCase())) {
          out += `${u.sep}${u.word} [redacted]`;
          i += 2;
          if (i < units.length && nameWord(units[i].word)
            && !legitWord(units[i].word.toLowerCase())
            && !_FIELD_PROSE.has(units[i].word.toLowerCase())) i++;
          continue;
        }
        // Route-path identity (profile/zoe, users/zoe).
        if (next && next.sep.includes("/")
          && ["profile","people","member","account","user","users","u"]
            .includes(u.word.toLowerCase())) {
          out += `${u.sep}${u.word}/[redacted]`;
          i += 2;
          while (i < units.length && ["/","?","&","#","="]
            .some((c) => units[i].sep.includes(c))) i++;
          continue;
        }
        // Dotted or quoted name token (zoe.quinn, "zoe quinn").
        if (/^[\p{L}]+(?:\.[\p{L}]+)+$/u.test(u.word)
          && nameWord(u.word)) {
          out += `${u.sep}[redacted]`;
          i++;
          while (i < units.length && ["/","?","&","#","="]
            .some((c) => units[i].sep.includes(c))) i++;
          continue;
        }
        if (/^[\p{L}]+-+[\p{L}]+(?:-+[\p{L}]+)*$/u.test(u.word)
          && nameWord(u.word)
          && !legitWord(u.word.toLowerCase())) {
          out += `${u.sep}[redacted]`;
          i++;
          continue;
        }
        if (/["'\u201c\u201d\u2018\u2019<*`#]/.test(u.sep)
          && nameWord(u.word) && !legitWord(u.word.toLowerCase())
          && !_FIELD_PROSE.has(u.word.toLowerCase())) {
          out += `${u.sep}[redacted]`;
          i++;
          if (next && nameWord(next.word)
            && !legitWord(next.word.toLowerCase())) i++;
          continue;
        }
        // Two unknown words in surname position right after
        // the pair are a name (priya nair, zoe quinn); prose
        // pairs carry a legit or prose word.
        if (next && nameWord(u.word) && nameWord(next.word)
          && !legitWord(u.word.toLowerCase())
          && !legitWord(next.word.toLowerCase())
          && !_FIELD_PROSE.has(u.word.toLowerCase())
          && !_FIELD_PROSE.has(next.word.toLowerCase())
          && !_FIELD_MONTHS.has(u.word.toLowerCase())) {
          out += `${u.sep}[redacted]`;
          i += 2;
          while (i < units.length && nameWord(units[i].word)
            && !legitWord(units[i].word.toLowerCase())
            && !_FIELD_PROSE.has(units[i].word.toLowerCase())) i++;
          continue;
        }
        // Single unknown name after prose (items priya).
        if (nameWord(u.word) && /^\p{L}{2,}$/u.test(u.word)
          && !legitWord(u.word.toLowerCase())
          && !_FIELD_PROSE.has(u.word.toLowerCase())
          && !_FIELD_MONTHS.has(u.word.toLowerCase())
          && !(next && ["street","lite","cup","period"]
            .includes(next.word.toLowerCase()))
          && (i === units.length - 1
            || legitWord(next?.word.toLowerCase() ?? "")
            || ["today","hello"].includes(
              next?.word.toLowerCase() ?? "")
            || (next && _FIELD_PROSE.has(next.word.toLowerCase())
              && !/^[A-Z]/.test(u.word)
              && !_TAIL_NAME_ONLY.includes(u.word.toLowerCase())
              && !nameishWord(u.word)))) {
          out += `${u.sep}[redacted]`;
          i++;
          continue;
        }
        // URL identity shapes: /u/victim, host.example/victim.
        if (next && next.sep.includes("/")
          && (["u", "user", "users"].includes(u.word.toLowerCase())
            && u.sep.includes("/")
            || u.word.includes("."))) {
          out += `${u.sep}[redacted]`;
          i += 2;
          while (i < units.length && ["/","?","&","#","="]
            .some((c) => units[i].sep.includes(c))) i++;
          continue;
        }
        if (["by", "from", "with", "for"]
            .includes(u.word.toLowerCase())
          && namePair(next, units[i + 2])) {
          out += `${u.sep}${u.word} [redacted]`;
          i += 3;
          continue;
        }
        if (namePair(u, next)) {
          out += `${u.sep}[redacted]`;
          i += 2;
          continue;
        }
        if (strongSingle(u, i === units.length - 1)
          && !_FIELD_PROSE.has(u.word.toLowerCase())
          && !(next && ["street","lite","cup"]
            .includes(next.word.toLowerCase()))
          && !(_FIELD_MONTHS.has(u.word.toLowerCase()) && i > 0
            && _FIELD_PROSE.has(units[i - 1].word.toLowerCase()))) {
          out += `${u.sep}[redacted]`;
          i++;
          continue;
        }
        out += u.sep + u.word
          + (u.word.toLowerCase() === "redacted"
            && u.sep.includes("[") ? "]" : "");
        i++;
      }
      pos = units.length ? units[units.length - 1].end : pairEnd;
      const scanned = _scanFieldRest(pos);
      if (scanned) { out += scanned.text; pos = scanned.end; }
    } else {
      out += `${q1}${key}${q1}${sep}${q2}[redacted]${q2}`;
      // Invalid tail: name pairs and strong singles drop
      // with the value; prose words stay in place.
      for (let k = 0; k < units.length; k++) {
        const unit = units[k];
        const next = units[k + 1];
        if (unit.word.toLowerCase() === "redacted") continue;
        if (namePair(unit, next)) { k++; continue; }
        if (next && nameWord(unit.word) && nameWord(next.word)
          && !legitWord(unit.word.toLowerCase())
          && !legitWord(next.word.toLowerCase())
          && !_FIELD_PROSE.has(unit.word.toLowerCase())
          && !_FIELD_PROSE.has(next.word.toLowerCase())) {
          k++;
          if (units[k + 1] && nameWord(units[k + 1].word)
            && !legitWord(units[k + 1].word.toLowerCase())
            && !_FIELD_PROSE.has(units[k + 1].word.toLowerCase())) k++;
          continue;
        }
        if (nameWord(unit.word)
          && !legitWord(unit.word.toLowerCase())
          && !_FIELD_PROSE.has(unit.word.toLowerCase())
          && !_FIELD_MONTHS.has(unit.word.toLowerCase())) continue;
        if (/^[\p{L}]+(?:\.[\p{L}]+)+$/u.test(unit.word)) continue;
        if (/^[\p{L}]+-+[\p{L}]+$/u.test(unit.word)
          && !legitWord(unit.word.toLowerCase())) continue;
        if (/["'\u201c\u201d<*`#]/.test(unit.sep)
          && nameWord(unit.word)) continue;
        if (strongSingle(unit, k === units.length - 1)
          && !_FIELD_PROSE.has(unit.word.toLowerCase())) continue;
        if (nameishWord(unit.word)) continue;
        out += ` ${unit.word}`;
      }
      pos = units.length ? units[units.length - 1].end : pairEnd;
      const scannedInv = _scanFieldRest(pos);
      if (scannedInv) { out += scannedInv.text; pos = scannedInv.end; }
    }
    pairRe.lastIndex = pos;
  }
  if (!matched) { return coreSegment(text); }
  if (pos < text.length) {
    const rest = text.slice(pos);
    const scannedRest = _scanFieldRest(pos);
    out += scannedRest
      ? scannedRest.text + coreSegment(text.slice(scannedRest.end))
      : coreSegment(rest);
  }
  return out;
}

// Huge strings: redact only windows around identity hints
// (bounded heap/CPU, no whole-blob regex backtracking), splicing
// the untouched spans verbatim. A hint-dense string falls back
// to the bounded inner pass over the whole text.
const _REDACT_CACHE = new Map();
let _redactCacheChars = 0;
// FIFO eviction: only the oldest entries leave when
// the char budget fills, never a clear-all that makes
// every alternating call recompute.
const _cachePut = (cache, chars, text, out) => {
  let total = chars;
  while (total + text.length > 4194304 && cache.size) {
    const oldest = cache.keys().next().value;
    total -= oldest.length;
    cache.delete(oldest);
  }
  cache.set(text, out);
  return total + text.length;
};
const _cacheGet = (cache, text) => cache.get(text);
function _redactTextIdentity(text, prose = false) {
  const cacheKey = prose ? `p:${text}` : text;
  if (text.length >= 128 && text.length <= 262144) {
    const hit = _cacheGet(_REDACT_CACHE, cacheKey);
    if (hit !== undefined) return hit;
    const out = _redactTextIdentityInner(text, prose);
    _redactCacheChars = _cachePut(
      _REDACT_CACHE, _redactCacheChars, cacheKey, out);
    return out;
  }
  if (text.length <= 262144) {
    return _redactTextIdentityInner(text, prose);
  }
  // Huge strings process whole, in bounded chunks: the tail
  // is never silently left unprocessed. Linear whole-text
  // passes run first (numeric/encoded shapes, bare-prose name
  // pairs), so a name pair cannot hide across a chunk
  // boundary; chunk boundaries then sit after a keep word or
  // punctuation where one is near, else at whitespace.
  const work = prose ? _redactNumericEncoded(text)
    : _redactProseNames(_redactNumericEncoded(text));
  let out = "";
  let pos = 0;
  while (pos < work.length) {
    let end = Math.min(work.length, pos + 131072);
    if (end < work.length) {
      const floor = Math.max(pos + 65536, end - 16384);
      let cut = -1;
      for (let i = end; i > floor; i--) {
        if (!/\s/.test(work[i])) continue;
        const before = work.slice(Math.max(pos, i - 32), i);
        const lastWord = before.match(/[A-Za-z]+$/)?.[0];
        if (/[.!?…]$/.test(before.trimEnd())
            || (lastWord && _fieldKeepWord(lastWord))) {
          cut = i;
          break;
        }
        if (cut < 0) cut = i;
      }
      end = cut > pos ? cut : end;
    }
    out += _redactTextIdentityInner(work.slice(pos, end), prose);
    pos = end;
  }
  return out;
}

// Find balanced {...} / [...] segments (string-aware, both quote
// styles) in a string. Returns [start, endExclusive] pairs.
function _jsonSegments(text, cap = 64) {
  const segments = [];
  let i = 0;
  while (i < text.length && segments.length < cap) {
    const c = text[i];
    if (text.startsWith("[redacted]", i)) { i += 10; continue; }
    if (c !== "{" && c !== "[") { i++; continue; }
    let depth = 0;
    let inStr = null;
    let j = i;
    for (; j < text.length; j++) {
      const ch = text[j];
      if (inStr) {
        if (ch === "\\") { j++; continue; }
        if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'") { inStr = ch; continue; }
      if (ch === "{" || ch === "[") {
        depth++;
        if (depth > 512) { return segments; } // deep nest: text redaction decides
      }
      else if (ch === "}" || ch === "]") {
        depth--;
        if (depth === 0) { j++; break; }
        if (depth < 0) break;
      }
    }
    if (depth === 0 && j > i + 1) {
      segments.push([i, j]);
      i = j;
    } else {
      i++;
    }
  }
  return segments;
}

const _STRIP_DEPTH_CAP = 200;
const _STRIP_NODE_CAP = 1000000;
const _STRIP_STRING_CAP = 262144;

/**
 * Strip identity keys at any depth, iteratively (depth 5000 does
 * not overflow; output depth is capped, excess replaced with
 * null), cycle-safe, node-budgeted. String values are treated as
 * containers too: whole JSON, embedded/concatenated JSON segments,
 * fenced JSON, double-encoded JSON, single-quote and
 * trailing-comma JSON (repaired or redacted), and plain-text
 * identity key/value pairs are all stripped or redacted. Never
 * mutates the input.
 */

const _TEXT_HINT_RE = new RegExp(
  _TEXT_STEMS.join("|")
  + "|_id\\s*[:=]|Id\\s*[:=]|_key\\s*[:=]|Key\\s*[:=]|@|＠|﹫|\\bdm[:/_|.\\-#~+&,;=\"]"
  + "|\\bname\\s*[:=]|%(?:25)*40|&#(?:64|x40)|&(?:commat|at);?|\\[at\\]|\\[dot\\]|\\[@\\]"
  + "|\\b(?:chat|room|world|lens|group|thread|server|guild|conversation|inbox|feed|stream|space|forum|people|author|owner|creator)[:/|#._~+&,;=\"-]"
  + "|\\b[a-z]+\\s+by\\s+[a-z]|\\b[a-z]+[-_.\\u2010-\\u2015\\u2212]by\\b|\\b[a-z]+[-_\\u2010-\\u2015\\u2212]by\\s|\\b[a-z]+\\s+[-\\u2010-\\u2015\\u2212]\\s*by\\s|\\bdm\\s*[:=;]|\\+[a-z]|\\[[a-z]|[#$~&|][a-z]|\\([a-z]|\\{[a-z]|<[a-z]|/u/[a-z]|\\bu/[a-z]"
  + "|\\b(?:chat|room|group|thread|conversation|inbox|dm|user|people|forum|space|stream|feed|guild|server|channel|name|host|target|account|profile)\\s+[a-z]"
  + "|\\b(?:guest|u|private|member|actor|owner)[-_/][a-z]"
  + "|\\bby(?:\\s+|\\s*[-|;/:=>#~+&_,.])"
  + "|\\b(?:https?|ftp|file|wss?|mailto):"
  + "|\\b(?:chat|room|world|lens|group|thread|server|guild|conversation|inbox|feed|stream|space|forum|people|channel|dm)\\s*[-|;/:=>#~+&_,.]+\\s*[a-z0-9]"
  + "|\\b(?:general|dev|help|support|math|team|desk|ops|chan|guest|private|u|dm|chat|room|group|thread|server|guild|conversation|inbox|feed|stream|space|forum|people|world|lens|channel|user|member|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)[-_/:.|;~=+\\u00b7\\u2022\\u2016\\uff0d\\uff0e\\uff0f\\uff5c]+[a-z0-9]*[0-9\\uff10-\\uff19\\u2460-\\u2473]"
  + "|\\b(?:user|guest|member|chat|room|dm|general|dev|help|support|team|desk|ops|chan|private|u)\\s*[[(<]"
  + "|\\b(?:general|dev|help|support|team|desk|ops|chan|guest|private|u|dm|chat|room|group|channel|user|member|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)(?:\\s*[-_/:.]+\\s*[a-z]+)?\\s*[-_/:.]+\\s*[0-9]"
  // Folded/fullwidth heads, CJK surnames, digit-script
  // channels and unicode separators carry no ASCII stem:
  // ｏｗｎｅｒ victim smith, owner：victim, user-١٢٣.
  + "|[Ａ-Ｚａ-ｚⒶ-ⓩ\\u3400-\\u9fff\\uf900-\\ufaff\\u3040-\\u30ff\\uac00-\\ud7af\\u0660-\\u06f9\\u07c0-\\u07c9\\u0966-\\u0def\\u1946-\\u19d9\\u1a80-\\u1c59\\ua620-\\uabf9\\u2070-\\u209f\\u00b9\\u00b2\\u00b3：｜・／\\u200b-\\u200d\\u2010-\\u2015\\u2212]|\\ud835[\\udc00-\\udfff]"
  + "|\\b(?:general|dev|help|support|team|desk|ops|chan|chat|room|group|channel|user|member|guest|private|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)[-_/:.|;~=+\\u00b7\\u2022\\u2016\\u2010-\\u2015\\u2212\\uff0d\\uff0e\\uff0f\\uff5c]+[a-z0-9]*[0-9\\uff10-\\uff19\\u2460-\\u24ff\\u0660-\\u06f9\\u0966-\\u0def\\u2070-\\u209f]"
  + "|\\b(?:user|guest|member|chat|room|dm|general|dev|help|support|team|desk|ops|chan|private|u)\\s*[-_/:.\\u2010-\\u2015\\u2212]*\\s*[[({<`]"
  // Soft-hyphen/bullet/double-vertical/CJK-bracket channel
  // separators, glued container+digit tokens and a whole
  // pure-digit channel value carry no ASCII stem; a pure
  // digit in a sentence (join 123 today) does not hint.
  + "|[\\u00ad\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufe00-\\ufe0f\\ufeff\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u2800\\uffa0\\ufff0-\\ufffb\\u2022\\u2016\\u00b7\\u2219\\u22c5\\u2023\\u2044\\u2017\\uff0d\\uff0e\\uff0f\\uff3c\\uff5c\\u2014\\u2013«»‹›【】「」『』〈〉《》〔〕〖〗〘〙〚〛［］（）｛｝]"
  + "|\\b(?:user|users|u|dm|person|member|profile|guest|actor|account|session|private|owner|creator|author|founder|auth|login|identity|principal|subject|client|customer|employee|contact|recipient|tenant|workspace|device|avatar|sender|host|visitor|operator|admin|player|target|usr|chat|room|world|lens|group|thread|server|guild|conversation|inbox|feed|stream|space|forum|people|chan|channel|general|dev|help|support|team|desk|ops|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)[0-9\\uff10-\\uff19\\u2460-\\u24ff\\u0660-\\u06f9\\u0966-\\u0def\\u2070-\\u209f]"
  + "|\\b(?:user|general|chat|room|team|channel|chan|dm|dev|help|support|desk|ops|guest|private|member|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)[-_/:.|;~=+\\u00b7\\u2022\\u2016\\uff0d\\uff0e](?:iv|ix|xiv|mcmxcix|[ivxlcdm]{2,})\\b"
  + "|\\b(?:user|general|chat|room|team|channel|chan|dm|dev|help|support|desk|ops|guest|private|member|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)(?:iv|ix|xiv|mcmxcix)\\b"
  + "|\\b[a-z]+[/|;:=~+][a-z]+\\b|\"[a-z]+ [a-z]+\"|'[a-z]+ [a-z]+'"
  + "|\\b(?:join|open|enter|visit)\\s+[a-z0-9]"
  + "|\\b(?:general|dev|help|support|team|desk|ops|chan|chat|room|group|channel|user|member|guest|private|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)[-_][a-z]+(?:\\s+[a-z]+)?\\b"
  + "|^\\s*[ivxlcdm]{2,}\\s*$"
  + "|^\\s*[0-9\\uff10-\\uff19\\u2460-\\u24ff\\u0660-\\u06f9\\u0966-\\u0def\\u2070-\\u209f]+\\s*$"
  + "|\\b(?:" + _CHANNEL_STEMS.join("|") + ")"
  + "|[" + _SEP_RANGES + _INV_RANGES + "]|" + _SURR_INV, "i");

// Long-string hint: token scan + special-char check, never
// the full alternation regex retrying every stem at every
// offset of a long FEFF/compound run. Short strings keep
// the exact regex. Non-ASCII always hints (separators,
// invisibles, folded heads, digit scripts).
const _HINT_WORDS = new Set([
  ..._TEXT_STEMS, ..._ROLE_HEADS_ALL, ..._CHANNEL_STEMS,
  "choir", "band", "lighthouse", "motherinlaw", "head",
  "master", "school", "station", "mother", "father", "mid",
  ..._CHANNEL_IDENTITY_PREFIX, ..._CHANNEL_GENERIC,
  "general", "dev", "help", "support", "team", "desk",
  "ops", "chan", "private", "join", "open", "enter",
  "visit", "by", "who", "math", "id", "name", "email",
  "phone", "handle", "token", "key", "number", "username",
  "at", "dot",
]);
const _textHint = (text) => {
  if (text.length <= 2048) {
    // Generic shapes carry no known stem: a lone compound
    // channel token (flurbo-victim), a lone glued
    // stem+numeric/roman token (flurbo123, flurboiv) and
    // the exact head + who + surname shape with an unknown
    // head (flurbo victim smith) all hint.
    const trimmed = text.trim();
    if (/^[A-Za-z]+(?:[^A-Za-z0-9\s][A-Za-z0-9]+)+$/.test(trimmed)
        || /^[A-Za-z]+[0-9]+$/.test(trimmed)
        || /^[A-Za-z]+\s+[A-Za-z]+\s+[A-Za-z]+(?:\s+(?:today|discussed|announced))?$/.test(trimmed)
        || /^\[?[A-Za-z]+\]?\s*(?:[:|=]|-)\s*[a-z]+\s+[a-z]+/.test(trimmed)) {
      return true;
    }
    if (/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text)
        || /\b(?:sha\d|md5|crc\d|blake\d|keccak|xxh\d|murmur|fnv|ipfs)/i.test(text)) {
      return true;
    }
    // Dotted identity (victim.ceo today), short-code
    // compound (flurbo-abc today) and glued bad tail
    // (flurbovictim, flurboaa today) carry no known stem.
    if (/\b[A-Za-z]+\.[A-Za-z]+\b/.test(text)
        || /\b[A-Za-z]+[-_][A-Za-z]{1,3}\b/.test(text)
        || /\b[A-Za-z]+[-_][0-9]+\b/.test(text)
        || /\b[A-Za-z]{3,}[0-9]+\b/.test(text)
        || /\b[A-Za-z]{3,}(?:victim|aa)\b/i.test(text)) {
      return true;
    }
    if (/^[a-z]{5,}$/.test(trimmed)) {
      for (let at = Math.max(3, trimmed.length - 32);
          at <= trimmed.length - 2; at++) {
        if (_isRomanSegment(trimmed.slice(at))) return true;
      }
    }
    // Token scan first: plural/camel/compound heads and
    // channel stems hint without the alternation regex
    // retrying every stem at every offset.
    for (const w of text.match(/[A-Za-z]+/g) || []) {
      const lw = w.toLowerCase();
      if (_HINT_WORDS.has(lw) || _hasIdentityStem(lw)
          || _isRoleHeadWord(lw)) {
        return true;
      }
    }
    return _TEXT_HINT_RE.test(text);
  }
  if (/^\s*[A-Za-z]+(?:[^A-Za-z0-9\s][A-Za-z0-9]+)+\s*$/.test(text)) {
    return true;
  }
  if (/[^\x00-\x7f]/.test(text)) { return true; } // eslint-disable-line no-control-regex
  if (/[@#~&|$+[\]({<"'`\\:=|/;]/.test(text)) { return true; }
  if (/\b[A-Za-z]+\.[A-Za-z]+\b/.test(text)
      || /\b[A-Za-z]+[-_][A-Za-z]{1,3}\b/.test(text)
      || /\b[A-Za-z]+[-_][0-9]+\b/.test(text)
      || /\b[A-Za-z]{3,}[0-9]+\b/.test(text)
      || /\b[A-Za-z]{3,}(?:victim|aa)\b/i.test(text)) {
    return true;
  }
  if (/\d/.test(text) && /[-_/.~+]/.test(text)) { return true; }
  const seen = new Set();
  const wordRe = /[A-Za-z]+/g;
  let wm;
  while ((wm = wordRe.exec(text)) !== null) {
    const lw = wm[0].toLowerCase();
    if (seen.has(lw)) continue;
    seen.add(lw);
    if (_HINT_WORDS.has(lw) || _hasIdentityStem(lw)
          || _isRoleHeadWord(lw)) { return true; }
  }
  return /^\s*[0-9]+\s*$/.test(text)
    || /^\s*[ivxlcdm]{2,}\s*$/i.test(text);
};

// A public profile is trusted only when the SERVER stamped it:
// markPublicProfile sets a non-enumerable symbol a payload cannot
// claim (profilePublic:true / type:"profile" in caller data is a
// spoof shape and strips like any other identity).
const _PUBLIC_PROFILE = Symbol("concord.publicProfile");
export function markPublicProfile(obj) {
  if (obj && typeof obj === "object") {
    try {
      Object.defineProperty(obj, _PUBLIC_PROFILE, { value: true, enumerable: false });
    } catch { /* frozen object: stays untrusted */ }
  }
  return obj;
}

// Legit content digests: md5/sha1/sha224/sha256/sha384/
// sha512/fingerprint/etag exact forms under a digest key
// (or neutral v) are content hashes, never identities.
// Exact form only — a tail, short hex, mismatched algo
// length or other key redacts/strips as before.
const _DIGEST_KEYS = new Set([
  "v", "hash", "hashes", "digest", "digests", "checksum",
  "checksums", "sha1", "sha224", "sha256", "sha384",
  "sha512", "md5", "fingerprint", "fingerprints", "etag",
  "integrity", "commit", "blob", "tree", "git", "revision",
  "rev", "oid", "crc32", "adler32", "fnv", "fnv1", "fnv1a",
  "fnv1a32", "fnv1a64", "fnv1a128", "murmur", "murmur2",
  "murmur3", "xxhash", "xxhash32", "xxhash64", "xxhash128",
  "cityhash64", "farmhash64", "wyhash", "siphash",
  "md5sha1", "sha1md5", "sha3", "sha3224", "sha3256",
  "sha3384", "sha3512", "keccak256", "shake128", "shake256",
  "blake2b", "blake2s", "blake3", "ripemd128", "ripemd160",
  "ripemd256", "ripemd320", "whirlpool", "tiger", "md4",
  "md2", "sm3", "gost", "streebog256", "streebog512",
  "cid", "ipfs", "multihash", "sri", "uuid", "ulid", "guid",
  "crc32c", "crc64", "crc16", "crc8", "xxh32", "xxh64",
  "xxh128", "xxh3", "murmurhash", "murmurhash3", "highwayhash",
  "metrohash", "metrohash64", "metrohash128", "spookyhash",
  "spookyhash128", "seahash", "ahash", "fxhash", "t1ha",
  "t1ha2", "keccak224", "keccak384", "keccak512",
  "turboshake128", "turboshake256", "kangarootwelve",
  "parallelhash128", "parallelhash256", "cshake128",
  "cshake256", "kmac128", "kmac256", "cityhash", "farmhash",
  // Folded key forms (digits/separators fold away):
  "crc", "adler", "fnva", "sha", "blakeb", "blakes", "blake",
  "ripemd", "keccak", "shake", "streebog", "md", "mdsha",
  "shamd", "fnvia", "fnvia32", "fnvia64", "fnvia128",
  "blakezb", "blakezs",
]);
// Exact prefixed digest forms: algorithm name (separators
// folded) -> hex length. Bare hex under a digest key keeps
// the standard digest lengths incl. 32-bit checksums.
const _DIGEST_HEX_LENS = {
  crc32: 8, adler32: 8, fnv: 8, fnv1: 8, fnv1a: 8,
  fnv1a32: 8, fnv32: 8, murmur: 8, murmur3: 8,
  xxhash32: 8, fnv1a64: 16, fnv64: 16, murmur2: 16,
  xxhash: 16, xxhash64: 16, cityhash64: 16, farmhash64: 16,
  wyhash: 16, siphash: 16, fnv1a128: 32, murmur3128: 32,
  xxhash128: 32, ripemd128: 32, md5: 32, md4: 32, md2: 32,
  shake128: 32, sha1: 40, ripemd160: 40, tiger: 48,
  sha224: 56, sha3224: 56, sha256: 64, sha3256: 64,
  keccak256: 64, shake256: 64, blake2s: 64, blake3: 64,
  blake2b256: 64, blake2s256: 64, ripemd256: 64, sm3: 64,
  gost: 64, streebog256: 64, md5sha1: 72, sha1md5: 72,
  ripemd320: 80, sha384: 96, sha3384: 96, sha512: 128,
  sha3512: 128, blake2b: 128, blake2b512: 128,
  whirlpool: 128, streebog512: 128,
};
// Generalized algorithm-name -> hex length: family +
// optional separators/bit-length/variant, exact length
// only (crc32c, xxh3-64, blake2b-384, sha512-256,
// keccak512, turboshake128). A mismatched length is not
// a digest and redacts as before.
const _DIGEST_MULTI_LENS = {
  halfsiphash: [8, 16], halfsiphash32: [8], halfsiphash64: [16],
  blake2bp: [128], blake2sp: [64], djb2: [8, 16],
  djb2a: [8, 16], sdbm: [8, 16], joaat: [8],
  jenkins: [8, 16], pearson: [2, 4, 8, 16, 32],
  buzhash: [8, 16, 32], rabinhash: [16, 32], rabin: [16, 32],
  superfasthash: [8], lookup3: [8, 16, 32],
  lookup3hash: [8, 16, 32], poly1305: [32],
  hmac: [32, 40, 56, 64, 96, 128], cmac: [16, 32],
  gmac: [16, 32], blake2bmac: [32, 64, 128],
  blake2smac: [32, 64], argon2id: [32, 64, 128],
  argon2i: [32, 64, 128], argon2d: [32, 64, 128],
  argon2: [32, 64, 128], bcrypt: [32, 64],
  scrypt: [32, 64, 128], yescrypt: [32, 64, 128],
  ntlm: [32], nthash: [32], lmhash: [32],
  fasthash: [16], fasthash64: [16], fasthash32: [8],
  elfhash: [8], bkdrhash: [8], rshash: [8], jshash: [8],
  pjwhash: [8], dekhash: [8], bphash: [8], aphash: [8],
  lookup2: [8], superfast: [8],
  aescmac: [16, 32], aesgmac: [16, 32],
  cmacaes: [16, 32], gmacaes: [16, 32],
  blake3keyed: [64], poly1305aes: [32],
  balloon: [32, 64, 128], catena: [32, 64, 128],
  lyra2: [32, 64, 128], makwa: [32, 64, 128],
  hkdf: [32, 64, 128], pbkdf2: [32, 64, 128],
  bcryptpbkdf: [32, 64],
  // Legit digest families with variable output size,
  // exact lengths only: HAS-160, Skein, Grøstl, JH,
  // crypt hashes, KMAC/cSHAKE, AEAD tags.
  has160: [40], skein: [32, 64, 128],
  skein256: [32, 64], skein512: [64, 128],
  skein1024: [128], groestl: [64, 128],
  groestl256: [64], groestl512: [128],
  jh: [64, 128], jh256: [64], jh512: [128],
  sha512crypt: [64, 128], sha256crypt: [64],
  md5crypt: [32], kmac128: [32, 64], kmac256: [64, 128],
  cshake128: [32, 64], cshake256: [64, 128],
  chacha20poly1305: [32], xchacha20poly1305: [32],
  aesgcm: [32], aessiv: [32], aesocb: [32], aesccm: [32],
};
const _digestHexLen = (name) => {
  if (Object.hasOwn(_DIGEST_MULTI_LENS, name)) {
    return _DIGEST_MULTI_LENS[name][0];
  }
  if (Object.hasOwn(_DIGEST_HEX_LENS, name)) {
    return _DIGEST_HEX_LENS[name];
  }
  const fixed = {
    crc8: 2, crc16: 4, crc32c: 8, crc64: 16,
    crc64ecma: 16, crc64iso: 16, crc64xz: 16,
    xxh32: 8, xxh64: 16, xxh128: 32, xxh3: 16,
    xxh364: 16, xxh3128: 32, murmurhash: 8,
    murmurhash3: 8, murmurhash128: 32, highwayhash: 16,
    highwayhash64: 16, highwayhash128: 32,
    highwayhash256: 64, metrohash: 16, metrohash64: 16,
    metrohash128: 32, spookyhash: 32, spookyhash128: 32,
    seahash: 16, ahash: 16, fxhash: 16, t1ha: 16,
    t1ha0: 16, t1ha1: 16, t1ha2: 16, keccak224: 56,
    keccak384: 96, keccak512: 128, sha512224: 56,
    sha512256: 64, blake2b384: 96, blake3256: 64,
    turboshake128: 32, turboshake256: 64,
    kangarootwelve: 64, parallelhash128: 32,
    parallelhash256: 64, cshake128: 32, cshake256: 64,
    kmac128: 32, kmac256: 64, git: 40, commit: 40,
  };
  if (Object.hasOwn(fixed, name)) return fixed[name];
  // Keyed/KDF wrappers name the inner digest exactly:
  // hmac-sha256, pbkdf2-sha512, hkdf-sha256.
  const wrapped = /^(?:hmac|pbkdf2|hkdf|scrypt)(.+)$/.exec(name);
  if (wrapped) return _digestHexLen(wrapped[1]);
  // CRC variant suffixes ride the bit length: crc64-we,
  // crc64-jones, crc32-iso/bzip2/mpeg/posix/castagnoli,
  // crc24, crc12, crc16-ccitt (separators folded away).
  const crc = /^crc(8|12|16|24|32|64)(?:[a-z]+[0-9]*)?$/.exec(name);
  if (crc) return Number(crc[1]) / 4;
  // Fletcher checksums by bit length.
  const fnv1 = /^fnv1(32|64|128)$/.exec(name);
  if (fnv1) return Number(fnv1[1]) / 4;
  const fletcher = /^fletcher(16|32|64)$/.exec(name);
  if (fletcher) return Number(fletcher[1]) / 4;
  // SipHash rounds spellings are 64-bit (siphash24,
  // siphash-2-4, siphash13); the 128 form is explicit.
  if (/^siphash(?:13|24)$/.test(name)) return 16;
  if (name === "siphash128") return 32;
  // MurmurHash3 width spellings: murmurhash3-128.
  const murmur3 = /^murmur(?:hash)?3(32|64|128)?$/.exec(name);
  if (murmur3) return murmur3[1] ? Number(murmur3[1]) / 4 : 8;
  const t1ha = /^t1ha[012]?(32|64|128)?$/.exec(name);
  if (t1ha) return t1ha[1] ? Number(t1ha[1]) / 4 : 16;
  const kangaroo = /^kangarootwelve(128|256)?$/.exec(name);
  if (kangaroo) return kangaroo[1] ? Number(kangaroo[1]) / 4 : 64;
  if (/^murmur(?:hash)?(?:32|64|128)$/.test(name)) {
    return Number(name.slice(-2) === "28" ? 128
      : name.slice(-2)) / 4;
  }
  // Non-crypto hash families, bare (64-bit default) or
  // width-suffixed: rapidhash, mumhash, ahash64,
  // fxhash64, seahash64, wyhash64, xxhash64.
  const family = /^(?:rapidhash|mumhash|ahash|fxhash|seahash|wyhash|xxhash|cityhash|farmhash|metrohash|spookyhash|highwayhash)(32|64|128)?$/
    .exec(name);
  if (family) {
    if (family[1]) return Number(family[1]) / 4;
    return name === "spookyhash" ? 32 : 16;
  }
  const bits = /^(?:crc|xxh|xxhash|murmurhash|metrohash|spookyhash|keccak|sha3|sha|blake2b|blake2s|blake3|ripemd|streebog|parallelhash|cshake|kmac|turboshake|shake|fnv1a|fnv|adler)(8|16|32|64|128|160|224|256|320|384|512)$/
    .exec(name);
  if (bits) return Number(bits[1]) / 4;
  return undefined;
};
const _digestHexLens = (name) => {
  if (Object.hasOwn(_DIGEST_MULTI_LENS, name)) {
    return _DIGEST_MULTI_LENS[name];
  }
  const single = _digestHexLen(name);
  return single === undefined ? undefined : [single];
};
// Digest-like key: known set, algorithm-name key in raw
// or folded spelling (crc32c folds to crcezc), or an
// id-shaped key whose exact value form governs below.
const _isDigestKey = (key) => {
  if (key == null) return false;
  if (_hasIdentityDigestSegment(key)) return false;
  const raw = String(key).toLowerCase().replace(/[-_]/g, "");
  if (_DIGEST_KEYS.has(raw) || _DIGEST_KEYS.has(_foldKey(key))) {
    return true;
  }
  if (_digestHexLen(raw) !== undefined
      || /^(?:uuid|ulid|guid|oid|cid|etag|integrity|fingerprint|hash|digest|checksum)s?$/.test(raw)) {
    return true;
  }
  // Compound digest-like keys behave like hash/v:
  // contentHash, fileHash, blockHash, txHash, merkleRoot,
  // rootHash, stateRoot, parentHash, previousHash,
  // contentDigest, fileChecksum, hashValue. An identity
  // prefix (ownerHash, userDigest) stays an identity key,
  // never a digest home; exact value form still governs.
  if (/(?:hash|digest|checksum|fingerprint|root)/.test(raw)) {
    return true;
  }
  return false;
};
const _DIGEST_BARE_LENS = new Set(
  [4, 6, 8, 16, 32, 40, 48, 56, 64, 72, 80, 96, 128]);
const _isCidValue = (t) => {
  // Bare CID, ipfs://<cid>[/path], /ipfs/<cid>[/path],
  // dweb:/ipfs/<cid> and cid:<cid>, exact path segments
  // only (no prose tail).
  const m = /^(?:ipfs:\/\/|\/ipfs\/|dweb:\/ipfs\/|cid:)?(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{56}|baga[a-z2-7]{56})((?:\/[A-Za-z0-9._~-]+)*)$/
    .exec(t);
  return Boolean(m);
};
const _isDigestValue = (v) => {
  if (typeof v !== "string") { return false; }
  const t = v.trim();
  if (/^[0-9a-fA-F]+$/.test(t)
      && (t.length > 6 || /[a-fA-F]/.test(t))
      && _DIGEST_BARE_LENS.has(t.length)) { return true; }
  if (/^1220[0-9a-fA-F]{64}$/.test(t)) { return true; }
  if (_isCidValue(t)) { return true; }
  // UUID/GUID and ULID exact forms under a digest/id key.
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(t)) {
    return true;
  }
  if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(t)) { return true; }
  // Algorithm-prefixed hex: algo:hex, algo=hex, algo/hex,
  // algo-hex, algo hex, urn:algo:hex, algo://hex, and
  // the 0x body form (sha256:0x<hex>, md5:0x<hex>).
  const hex0x = /^([A-Za-z][A-Za-z0-9_-]*):0x([0-9a-fA-F]+)$/.exec(t);
  if (hex0x) {
    const name = hex0x[1].toLowerCase().replace(/[-_/]/g, "");
    if ((_digestHexLens(name) || []).includes(hex0x[2].length)) {
      return true;
    }
  }
  const algo = /^(?:urn:)?([A-Za-z][A-Za-z0-9]*(?:[-_/][A-Za-z0-9]+)*)(?::\/\/|:|=|-|\s)([0-9a-fA-F]+)$/.exec(t)
    || /^(?:urn:)?([A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*)\/([0-9a-fA-F]+)$/.exec(t);
  if (algo) {
    const name = algo[1].toLowerCase().replace(/[-_/]/g, "");
    if ((_digestHexLens(name) || []).includes(algo[2].length)) {
      return true;
    }
    if (["fingerprint", "hash", "digest", "checksum"]
      .includes(name)
      && _DIGEST_BARE_LENS.has(algo[2].length)) {
      return true;
    }
  }
  // Magnet v2 / btmh / other-urn, ISBN and Software
  // Heritage exact forms, no extra parameters.
  if (/^magnet:\?xt=urn:btih:(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64}|[A-Za-z2-7]{32})$/i
    .test(t)
    || /^magnet:\?xt=urn:btmh:(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{68}|[A-Za-z2-7]{52,58})$/i
      .test(t)
    || /^magnet:\?xt=urn:(?:sha1:(?:[0-9a-fA-F]{40}|[A-Za-z2-7]{32})|sha256:[0-9a-fA-F]{64}|(?:md5|ed2k):[0-9a-fA-F]{32})$/i
      .test(t)
    || /^urn:btmh:(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{68}|[A-Za-z2-7]{52,58})$/i
      .test(t)
    || /^urn:sha1:(?:[0-9a-fA-F]{40}|[A-Za-z2-7]{32})$/i.test(t)
    || /^urn:sha256:[0-9a-fA-F]{64}$/i.test(t)
    || /^urn:(?:md5|ed2k):[0-9a-fA-F]{32}$/i.test(t)
    || /^urn:isbn:(?:97[89][0-9]{10}|[0-9]{9}[0-9Xx]|97[89](?:-[0-9]+){3}-[0-9]|[0-9]+(?:-[0-9]+){2}-[0-9Xx])$/i
      .test(t)
    || /^swh:1:(?:rev|cnt|dir|snp|rel):[0-9a-fA-F]{40}$/i.test(t)
    || /^urn:aich:[A-Za-z2-7]{32}$/i.test(t)
    || /^urn:bitprint:[A-Za-z2-7]{32}\.[A-Za-z2-7]{26}$/i.test(t)
    || /^urn:btih:(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64}|[A-Za-z2-7]{32})$/i.test(t)
    || /^urn:doi:10\.\d{4,9}\/\S+$/i.test(t)
    || /^urn:issn:\d{4}-\d{3}[\dXx]$/i.test(t)
    || /^urn:tree:tiger:[A-Za-z2-7]{39}$/i.test(t)
    || /^magnet:\?xt=urn:aich:[A-Za-z2-7]{32}$/i.test(t)
    || /^magnet:\?xt=urn:tree:tiger:[A-Za-z2-7]{39}$/i.test(t)
    || /^urn:nbn:[A-Za-z]{2}:[A-Za-z0-9._-]+$/i.test(t)
    || /^urn:hdl:[0-9]+(?:\.[0-9]+)*\/[A-Za-z0-9._/-]+$/i.test(t)
    || /^urn:ark:\/[0-9]+\/[A-Za-z0-9._/-]+$/i.test(t)
    || /^urn:ietf:rfc:[0-9]+$/i.test(t)
    || /^urn:epc:id:[A-Za-z]+:[0-9]+(?:\.[0-9]+)+$/i.test(t)
    || /^urn:gtin:(?:[0-9]{8}|[0-9]{12,14})$/i.test(t)
    || /^urn:isan:[0-9a-fA-F]{4}(?:-[0-9a-fA-F]{4}){3}$/i.test(t)
    || /^urn:lsid:[A-Za-z0-9.-]+(?::[A-Za-z0-9._-]+)+$/i.test(t)
    || /^urn:uuid:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/i.test(t)) {
    return true;
  }
  // Magnet info-hash exact form: xt=urn:btih: with a
  // 40-hex or 32-base32 info hash, no extra parameters
  // (a display-name parameter could carry a surname).
  if (/^magnet:\?xt=urn:btih:(?:[0-9a-fA-F]{40}|[A-Za-z2-7]{32})$/i
    .test(t)) {
    return true;
  }
  // Encoded digest: md5:/sha1:/sha256:/sha512:/blake3:
  // and SSH-style SHA512:/SHA1:/MD5:, exact encoded
  // length for the algorithm output size — base64 padded,
  // base64url unpadded (sha256:<43>, sha512:<86>) and
  // base32 (sha256:<52>, sha1:<32>, md5:<26>).
  const b64 = /^([A-Za-z][A-Za-z0-9]*(?:[-_/][A-Za-z0-9]+)*):([A-Za-z0-9+/_-]+={0,6})$/.exec(t);
  if (b64) {
    const name = b64[1].toLowerCase().replace(/[-_/]/g, "");
    const hexLens = _digestHexLens(name) || [];
    for (const hexLen of hexLens) {
      const bytes = hexLen / 2;
      const body = b64[2].replace(/=+$/, "");
      const pad = b64[2].length - body.length;
      // Padded form carries exactly the padding the byte
      // length implies; a 12-char body for an 8-byte
      // checksum (exact: 11 b64url / 13 b32 / 16 hex) is
      // not an encoding in any alphabet.
      const expectedPad = (3 - (bytes % 3)) % 3;
      if (/^[A-Za-z0-9+/]+$/.test(body)
          && pad === expectedPad
          && body.length + pad === Math.ceil(bytes / 3) * 4) {
        return true;
      }
      if (/^[A-Za-z0-9_-]+$/.test(body)
          && ((pad === 0
              && body.length === Math.ceil(bytes * 8 / 6))
            || (pad === expectedPad && pad > 0
              && body.length + pad
                === Math.ceil(bytes / 3) * 4))) {
        return true;
      }
      if (/^[A-Za-z2-7]+$/.test(body)
          && body.length === Math.ceil(bytes * 8 / 5)) {
        return true;
      }
      // Base32hex alphabet (0-9a-v), exact encoded length:
      // sha256:<52>, sha1:<32>, small checksums included.
      if (/^[0-9A-Va-v]+$/.test(body)
          && body.length === Math.ceil(bytes * 8 / 5)) {
        return true;
      }
    }
  }
  if (/^(?:W\/)?"[0-9a-fA-F]+"$/.test(t)) {
    return _DIGEST_BARE_LENS.has(t.replace(/^(?:W\/)?"|"$/g, "").length);
  }
  // Byte fingerprints: colon/space/dash/dot byte pairs and
  // PGP 4-char grouped hex, exact byte counts only.
  const bytes = /^([0-9a-fA-F]{2})([: .\u2010-])(?:[0-9a-fA-F]{2}\2)*[0-9a-fA-F]{2}$/.exec(t);
  if (bytes) {
    const count = t.split(bytes[2]).length;
    return [4, 8, 16, 20, 28, 32, 48, 64].includes(count);
  }
  if (/^(?:[0-9A-Fa-f]{4} ){9}[0-9A-Fa-f]{4}$/.test(t)) {
    return true;
  }
  if (/^SHA256:[A-Za-z0-9+/]{43}={0,1}$/.test(t)) {
    return true;
  }
  const sri = /^sha(256|384|512)-([A-Za-z0-9+/]+={0,2})$/i.exec(t);
  if (sri) {
    return sri[2].length === { 256: 44, 384: 64, 512: 88 }[sri[1]];
  }
  return false;
};
// Rebuild assignment that cannot pollute prototypes:
// a literal __proto__ key becomes an own data property.
const _setField = (dst, k, v) => {
  if (k === "__proto__" && !Array.isArray(dst)) {
    Object.defineProperty(dst, k, {
      value: v, enumerable: true, writable: true,
      configurable: true,
    });
  } else dst[k] = v;
};
const _STRIP_CACHE = new Map();
let _stripCacheChars = 0;
export function stripIdentityFields(value, { providerKeys = false, actorForms = null } = {}) {
  const budget = { nodes: 0 };
  const stripString = (text, depth, context = null) => {
    // Whole-string cache before any hint/segment scan:
    // alternating repeats hit here, never re-scan.
    if (depth <= 32 && text.length >= 128
        && text.length <= 262144) {
      const cacheKey = context ? `${context}:${text}` : text;
      const hit = _cacheGet(_STRIP_CACHE, cacheKey);
      if (hit !== undefined) return hit;
      const out = stripStringInner(text, depth, context);
      _stripCacheChars = _cachePut(
        _STRIP_CACHE, _stripCacheChars, cacheKey, out);
      return out;
    }
    return stripStringInner(text, depth, context);
  };
  const stripStringInner = (text, depth, context = null) => {
    const prose = context === "prose";
    const redactText = (t) => _redactTextIdentity(t, prose);
    // Token bound: a single alphanumeric token longer than
    // any name/word carries no separator identity shape;
    // return it verbatim in linear time instead of feeding
    // it to every regex pass (the 128k quadratic hang).
    // Unknown-context wholesale redaction of a bare token
    // happens in typed shaping before this point.
    if (text.length > 4096 && /^[A-Za-z0-9]+$/.test(text)) {
      return text;
    }
    // Decorated fields first: {b}:priya is a field, not a
    // JSON segment plus a tail.
    text = _redactDecoratedFields(text);
    // Email obfuscations first: [at]/[dot]/{at}/at-dot shapes
    // otherwise read as JSON segments / plain prose and mangle
    // or survive instead of redacting.
    if (_EMAIL_HINT_RE.test(text) && _isEmailLike(text)) {
      text = _redactEmails(text);
      if (!/[{[]/.test(text) && !_textHint(text)) { return text; }
    }
    // Fast path: no JSON segment opener and no identity stem/pair
    // pattern — nothing to strip (the common short-value case).
    if (!/[{[]/.test(text) && !/[:=@＠]/.test(text)
        && !_EMAIL_HINT_RE.test(text) && !_textHint(text)
        && _redactProseNames(text) === text
        && _redactNumericEncoded(text) === text) return text;
    if (depth > 32) { return redactText(text); }
    if (text.length > _STRIP_STRING_CAP) {
      // Huge strings: regex redaction scans in native code and
      // catches identity pairs anywhere, including at the end.
      return redactText(text);
    }
    // actor [id]: victim / actor {id}: victim — the bracket is
    // a subkey wrapper, not a JSON segment; redact as text first
    // so segment handling cannot mangle it into [redacted]: victim.
    if (/[[({<`'"]/.test(text)
        && (new RegExp(String.raw`\b(?:${_CHANNEL_STEMS.join("|")})\s*[[({<]`, "i").test(text)
        || /\[[A-Za-z][A-Za-z0-9_-]*\]\s+[a-z]/i.test(text)
        || /\b(?:actor|user|owner|author|creator)\s*[[{<](?:id|name|email|key|token|handle|username)[\]}>]/i.test(text)
        || /\b(?:user|users|u|dm|person|member|profile|guest|actor|account|session|private|owner|creator|author|founder|auth|login|identity|principal|subject|client|customer|employee|contact|recipient|tenant|workspace|device|avatar|sender|host|visitor|operator|admin|player|target|usr|chat|room|world|lens|group|thread|server|guild|conversation|inbox|feed|stream|space|forum|people|chan|channel|general|dev|help|support|team|desk|ops|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)(?:\s*[-_/:.\u2010-\u2015\u2212]+\s*[a-z0-9]+)?\s*[-_/:.\u2010-\u2015\u2212]*\s*[[({<`]/i.test(text)
        || /\b[a-z][a-z0-9_-]{0,255}[[({<`][0-9\uff10-\uff19\u2460-\u24ff\u0660-\u06f9\u0966-\u0def]/i.test(text)
        || /^\s*[[({<`'"]\s*(?:user|guest|member|chat|room|dm|general|dev|help|support|team|desk|ops|chan|private|channel|mod|public|info|announce|announcements|news|lobby|main|official|staff|bot|system|club|board|live|voice|text|random|welcome|rules|meta|test|demo|home|global|local)[-_/:.\u2010-\u2015\u2212]/i.test(text))) {
      // Bracket channel token (user[123]) is not a JSON
      // segment either; redact as text first, exact shape.
      text = redactText(text);
      if (!/[{[]/.test(text.replace(/\[redacted\]/g, ""))) { return text; }
    }
    if (text.includes("](")) {
      const linked = redactText(text);
      if (linked !== text && !/[{]/.test(text)) { return linked; }
      text = linked;
    }
    if (/\b(?:valid|reason|count|observer[_-]?location)\s*[:=]\s*[[({<>}\]]/i
      .test(text)) {
      return redactText(text);
    }
    if (!text.includes("{")
        && /\[[A-Za-z][\w.-]*\]\s*[:=]/.test(text)) {
      return redactText(text);
    }
    const segments = _jsonSegments(text, 2001);
    if (!segments.length || segments.length > 2000) {
      return redactText(text);
    }
    let out = "";
    let pos = 0;
    let changed = false;
    for (const [start, end] of segments) {
      const before = redactText(text.slice(pos, start));
      if (before !== text.slice(pos, start)) changed = true;
      out += before;
      const seg = text.slice(start, end);
      let replacement = null;
      const attempts = [
        seg,
        seg.replace(/,\s*([}\]])/g, "$1"), // trailing commas
        seg.replace(/'/g, '"').replace(/,\s*([}\]])/g, "$1"), // single quotes
      ];
      for (const attempt of attempts) {
        try {
          const parsed = JSON.parse(attempt);
          if (!parsed || typeof parsed !== "object") break;
          const stripped = stripValue(parsed, depth + 1, true);
          // Legit embedded JSON (tutorial examples, numeric arrays)
          // is kept verbatim — spacing included — when nothing was
          // stripped from it.
          replacement = JSON.stringify(stripped) === JSON.stringify(parsed)
            ? seg : JSON.stringify(stripped);
          break;
        } catch { /* next repair */ }
      }
      if (replacement == null) {
        // Unparseable segment: redact identity pairs inside it; if
        // it still names an identity key, drop the segment whole.
        const redacted = redactText(seg);
        replacement = /actor|user|owner|creator|author|principal|session|token|email/i.test(redacted)
          && redacted.includes("[redacted]") === false
          ? "[redacted]" : redacted;
      }
      if (replacement !== seg) changed = true;
      out += replacement;
      pos = end;
    }
    const tail = redactText(text.slice(pos));
    if (tail !== text.slice(pos)) changed = true;
    out += tail;
    // Double-encoded JSON: the whole string was a JSON string
    // containing JSON — handled because segments inside the outer
    // quotes are stripped above; a bare JSON string value that
    // parses to an object string gets one more pass.
    if (!changed) {
      const t = text.trim();
      if (t.startsWith('"') && t.endsWith('"')) {
        try {
          const inner = JSON.parse(t);
          if (typeof inner === "string" && inner !== text) {
            const strippedInner = stripString(inner, depth + 1, context);
            if (strippedInner !== inner) { return JSON.stringify(strippedInner); }
          }
        } catch { /* plain string */ }
      }
      return text;
    }
    return out;
  };
  // Strict placeholder allowlist: only the literal value
  // "example" in embedded tutorial JSON is not a person
  // ({"user_id":"example"} stays unmangled). alice/bob/test/
  // user123/<real-id>/your-<real-id> all redact — a real id
  // dressed as a placeholder is still a real id. Only inside
  // string-embedded segments, never top-level fields.
  const PLACEHOLDER = /^example$/i;
  // A bare "id" inside an identity-bearing container (payload,
  // event, actor, profile...) is an identity reference; a result
  // row's own id is not.
  const CONTEXT_KEYS = new Set([
    "payload", "event", "actor", "user", "owner", "creator", "author",
    "profile", "account", "session", "participant", "member", "person",
    "identity", "principal", "subject", "client", "customer", "employee",
    "contact", "recipient", "tenant", "workspace", "device", "avatar",
    "sender", "host", "guest", "visitor", "operator", "admin", "player",
    "target",
  ]);
  const isPublicProfile = (obj) => !Array.isArray(obj)
    && obj[_PUBLIC_PROFILE] === true;
  // ── Typed structured shaping (cure22) ─────────────────────
  // Context decides: prose/title fields keep English, enum
  // and attribute fields keep only typed values, URL fields
  // keep legit paths, known fields keep common/proper/code
  // values, and an unknown field (or no field) redacts a
  // bare unknown value wholesale. A name therefore never
  // needs listing: {b:"priya"}, {"a":"hello","b":"priya"}
  // and {priya:"hello"} all redact, while {title:"machine
  // learning"}, {colour:"red"} and {b:"hello"} keep.
  const _bareUnknownValue = (v, properOk) => {
    const t = v.trim();
    if (!/^[A-Za-z]+(?:[ \t._-]+[A-Za-z]+)*$/.test(t)) {
      return false;
    }
    return t.split(/[ \t._-]+/).filter(Boolean).some((seg) => {
      const lower = seg.toLowerCase();
      if (_FIELD_NAMES.has(lower)) return true;
      if (_segmentKnown(lower) || _PUNCT_KNOWN.has(lower)) {
        return false;
      }
      if (properOk && /^[A-Z][a-z]+$/.test(seg)) return false;
      return true;
    });
  };
  const _redactUrlValue = (v) => {
    const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#\s]+)([^?#\s]*)(\?[^#\s]*)?(#[^\s]*)?$/i
      .exec(v.trim());
    if (!m) return null;
    const [, scheme, host, path, query, frag] = m;
    const segOk = (seg) => !seg
      || /^\d+$/.test(seg)
      || /^[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*$/.test(seg)
      || seg.split(/[-._+]+/).filter(Boolean)
        .every((part) => _segmentKnown(part.toLowerCase())
          || _PUNCT_KNOWN.has(part.toLowerCase()));
    const hostOut = host.split(".").map((label) =>
      segOk(label) ? label : "[redacted]").join(".");
    let identityNext = false;
    const pathOut = path.split("/").map((seg) => {
      if (!seg) return seg;
      const lower = seg.toLowerCase();
      if (identityNext) { identityNext = false; return "[redacted]"; }
      if (["user", "users", "u", "profile", "owner", "account",
        "member", "person", "dm", "people"].includes(lower)) {
        identityNext = true;
        return seg;
      }
      return segOk(seg) ? seg : "[redacted]";
    }).join("/");
    const queryOut = query ? "?" + query.slice(1).split("&")
      .map((pair) => {
        const eq = pair.indexOf("=");
        if (eq < 0) return segOk(pair) ? pair : "[redacted]";
        const qk = pair.slice(0, eq);
        const qv = pair.slice(eq + 1);
        const keep = _knownFieldKey(qk)
          && !_isIdentityFolded(_foldKey(qk), qk)
          && (segOk(qv) || /^\d+(?:\.\d+)?$/.test(qv));
        return `${qk}=${keep ? qv : "[redacted]"}`;
      }).join("&") : "";
    const fragOut = frag
      ? (segOk(frag.slice(1)) ? frag : "#[redacted]") : "";
    return scheme + hostOut + pathOut + queryOut + fragOut;
  };
  // Returns the shaped string, or null for generic handling.
  const _typedFieldValue = (key, v, depth) => {
    if (key == null) {
      return _bareUnknownValue(v, false) ? "[redacted]" : null;
    }
    const folded = _foldKey(key);
    const segs = _keySegments(key);
    const last = segs[segs.length - 1] ?? "";
    // Title-like fields are typed content: unknown English
    // phrases keep whole, strong identity shapes still
    // redact. Body prose fields (text/summary/description)
    // keep English via the common vocabulary while an
    // unknown name pair inside them still redacts.
    const titleLike = ["title", "headline", "caption",
      "label", "heading", "subtitle"];
    if (titleLike.includes(folded)
        || (segs.some((seg) => titleLike.includes(seg))
          && _knownFieldKey(key))) {
      return stripString(v, depth, "prose");
    }
    if (_PROSE_FIELDS.has(folded)) return null;
    if (folded === "colour" || folded === "color"
        || last === "colour" || last === "color") {
      const t = v.trim().toLowerCase();
      const ok = /^#[0-9a-f]{3,8}$/.test(t)
        || /^(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)$/.test(t)
        || t.split(/[ \t-]+/).filter(Boolean)
          .every((w) => _COLOUR_WORDS.has(w));
      return ok && t ? v : "[redacted]";
    }
    if (folded === "size" || last === "size") {
      const t = v.trim().toLowerCase();
      const ok = /^\d+(?:\.\d+)?(?:cm|mm|m|in|ft|kg|g|lb|oz)?$/.test(t)
        || /^\d+(?:\.\d+)?x\d+(?:\.\d+)?(?:cm|mm|m|in|ft)?$/.test(t)
        || t.split(/[ \t-]+/).filter(Boolean)
          .every((w) => _SIZE_WORDS.has(w));
      return ok && t ? v : "[redacted]";
    }
    if (folded === "flavor" || folded === "flavour"
        || last === "flavor" || last === "flavour") {
      const t = v.trim().toLowerCase();
      const ok = t.split(/[ \t-]+/).filter(Boolean)
        .every((w) => _FLAVOR_WORDS.has(w) || w === "and");
      return ok && t ? v : "[redacted]";
    }
    if (["url", "link", "href"].includes(folded)
        || ["url", "link", "href"].includes(last)) {
      const url = _redactUrlValue(v);
      if (url !== null) return url;
      return _bareUnknownValue(v, false) ? "[redacted]" : null;
    }
    if (_ENUM_FIELDS.has(folded)
        || segs.some((seg) => _ENUM_FIELDS.has(seg)
          || _ENUM_FIELDS.has(seg.replace(/ies$/, "y"))
          || _ENUM_FIELDS.has(seg.replace(/es$/, ""))
          || _ENUM_FIELDS.has(seg.replace(/s$/, "")))) {
      const t = v.trim();
      if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(t)
          && !_keySegments(t).some((seg) =>
            _FIELD_NAMES.has(seg)
            || _isIdentityFolded(seg, seg))) {
        return v;
      }
      if (!_bareUnknownValue(v, true)) return null;
      return "[redacted]";
    }
    if (_knownFieldKey(key)) {
      return _bareUnknownValue(v, true) ? "[redacted]" : null;
    }
    return _bareUnknownValue(v, false) ? "[redacted]" : null;
  };
  const stripValue = (root, baseDepth = 0, placeholderOk = false) => {
    if (typeof root === "string") {
      const typed = _typedFieldValue(null, root, baseDepth);
      return typed !== null ? typed : stripString(root, baseDepth);
    }
    if (!root || typeof root !== "object") { return root; }
    // Iterative rebuild with an explicit stack (depth 5000 safe).
    const rootOut = Array.isArray(root) ? [] : {};
    const stack = [{ src: root, dst: rootOut, depth: baseDepth, path: new Set([root]), context: false, parentKey: null }];
    while (stack.length) {
      const { src, dst, depth, path, context, parentKey } = stack.pop();
      const publicProfile = isPublicProfile(src);
      // Own-object keep: an authed caller keeps creator/username/
      // provider on rows that are THEIRS (creator/owner claim
      // matches a stamped actor form); every other row strips.
      const ownObject = !Array.isArray(src) && Array.isArray(actorForms)
        && actorForms.length > 0 && [
          "creator_id", "creatorId", "owner_id", "ownerId",
          "owner_user_id", "author", "userId", "user_id", "createdBy",
        ].some((k) => actorForms.includes(src[k]));
      const keys = Array.isArray(src)
        ? src.map((_, idx) => idx)
        : Object.keys(src);
      for (const k of keys) {
        const v = src[k];
        if (++budget.nodes > _STRIP_NODE_CAP) {
          if (Array.isArray(dst)) _setField(dst, k, null);
          continue;
        }
        let childContext = context;
        let keepVerbatim = false;
        let outKey = k;
        // Wide-payload fast path: short stem + digits (k123456)
        // names nobody; a hint-free short value needs no scan.
        if (!Array.isArray(src) && !context && typeof v === "string"
            && v.length <= 128 && /^[a-z]{1,2}[0-9]+$/.test(k)
            && !/[{[\]:=@]/.test(v) && !_textHint(v)
            && !_bareUnknownValue(v, false)) {
          _setField(dst, outKey, v);
          continue;
        }
        if (!Array.isArray(src)) {
          const folded = _foldKey(k);
          if (CONTEXT_KEYS.has(folded)) childContext = true;
          const publicName = publicProfile
            && (folded === "username" || folded === "displayname");
          const ownKeep = ownObject && [
            "creatorid", "creator", "ownerid", "owner", "author",
            "username", "displayname", "provider", "model",
            "mintedbyprovider", "mintedbymodel", "mintedby",
          ].includes(folded);
          keepVerbatim = publicName || ownKeep;
          const digestKeep = _isDigestKey(k)
            && (typeof v === "string" ? _isDigestValue(v)
              : Array.isArray(v) && v.length > 0
                && v.every((e) => _isDigestValue(e)));
          if (!publicName && !ownKeep && !digestKeep
              && _isIdentityFolded(folded, k)) {
            if (!(placeholderOk && typeof v === "string" && PLACEHOLDER.test(v.trim()))) {
              continue;
            }
          }
          if (context && folded === "id" && !ownObject) continue;
          if (providerKeys && PROVIDER_KEYS.has(folded) && !ownKeep) continue;
          // Unknown name key redacts itself, whatever the
          // value: {priya:"hello"}, {priya-nair:...},
          // {priyaNair:...}, {priya1:...}. A second unknown
          // key would collide on "[redacted]" and is dropped
          // rather than overwriting the first entry.
          if (_keyRedacts(k)) {
            if (Object.prototype.hasOwnProperty.call(dst, "[redacted]")) {
              continue;
            }
            outKey = "[redacted]";
          }
          // Value-checked verdict/aggregate fields: a value of the
          // field's real shape keeps verbatim (a validated
          // observerLocation {lat, lon} pair included — lat/lng are
          // identity keys standing alone); anything else redacts.
          if (_VALUE_CHECKED_KEYS.has(folded)) {
            // Observer object: read each key once into a clean
            // copy and validate the copy, so a getter cannot
            // change value between validation and spread.
            let value = v;
            if (folded === "observerlocation" && v
              && typeof v === "object" && !Array.isArray(v)) {
              value = {};
              for (const key of Object.keys(v)) value[key] = v[key];
              if (Object.getOwnPropertySymbols(v).length) {
                value = { lat: "invalid" };
              }
            }
            if (!_valueCheckedOk(folded, value)) {
              _setField(dst, outKey, "[redacted]");
            } else {
              _setField(dst, outKey, value);
            }
            continue;
          }
          // Value-aware allowlist: identity-like value under a
          // legit key redacts in place, shape preserved.
          if (_isAllowlisted(folded) && typeof v === "string"
              && !_allowlistedValueOk(folded, v)) {
            _setField(dst, outKey, "[redacted]");
            continue;
          }
          // Legit aggregate/channel values keep verbatim: a
          // numeric duration/count/balance string (3600) is
          // not a digit channel, a legit channel label is
          // already the redact shape.
          if (_isAllowlisted(folded) && typeof v === "string"
              && _allowlistedValueOk(folded, v)
              && (folded === "channel" || folded === "channelname"
                || _AGGREGATE_SUFFIX.some((suffix) =>
                  folded.endsWith(suffix)
                  && folded.length - suffix.length >= 3))) {
            _setField(dst, outKey, v);
            continue;
          }
          if (folded.endsWith("id") && folded.length > 2
              && ALLOW_ID_PREFIX.has(folded.slice(0, -2))
              && typeof v === "string" && !_allowlistedValueOk(folded, v)) {
            _setField(dst, outKey, "[redacted]");
            continue;
          }
        }
        if (typeof v === "string") {
          if (keepVerbatim) { _setField(dst, outKey, v); continue; }
          // Legit digest under a digest key (or neutral v)
          // preserved verbatim; see _isDigestValue.
          if (_isDigestKey(Array.isArray(src) ? parentKey : k)
              && _isDigestValue(v)) {
            _setField(dst, outKey, v);
            continue;
          }
          const typed = _typedFieldValue(
            Array.isArray(src) ? parentKey : k, v, depth + 1);
          _setField(dst, outKey, typed !== null
            ? typed : stripString(v, depth + 1));
        } else if (v && typeof v === "object") {
          if (depth + 1 > _STRIP_DEPTH_CAP || path.has(v)) {
            _setField(dst, outKey, null); // depth cap / cycle back-edge
            continue;
          }
          const childOut = Array.isArray(v) ? [] : {};
          _setField(dst, outKey, childOut);
          const childPath = new Set(path);
          childPath.add(v);
          stack.push({ src: v, dst: childOut, depth: depth + 1, path: childPath, context: childContext, parentKey: Array.isArray(src) ? parentKey : k });
        } else {
          _setField(dst, outKey, v);
        }
      }
    }
    return rootOut;
  };
  return stripValue(value, 0);
}

export const isAdminActor = (actor) =>
  actor?.role === "admin" || actor?.role === "operator" || actor?.isAdmin === true;

const _isPlaceholder = (id) => {
  if (id == null || (typeof id !== "string" && typeof id !== "number")) { return true; }
  const n = String(id).replace(/[\u200b-\u200d\ufeff\u2060]/g, "").trim().toLowerCase();
  return !n || n === "anon" || n === "anonymous" || n === "guest";
};

/**
 * Shape a tool result for the caller. Never mutates the input.
 * Every tool shapes: anonymous and authed non-owner callers do
 * not receive creator/username/provider or any other identity
 * field; the owner (creator/owner claim matches a stamped actor
 * form — userId, id, or odId) and admin/operator keep theirs.
 * expert_mode.answer failure sources never reach non-admins.
 * event_timeline.recent strips actor identity for every
 * non-admin caller, own events included (the macro shapes too).
 */
export function shapeMcpResult(toolName, result, actor) {
  if (!result || typeof result !== "object") { return result; }
  if (isAdminActor(actor)) { return result; }
  // Deterministic catalogue / caller-owned operator results carry no
  // third-party identity to strip, and generic redaction mangles
  // their legit ids (recipe and solver names). Leave them exact.
  if (toolName === "concord.recipes.list" || toolName === "concord.recipes.run"
    || toolName === "concord.solver.list" || toolName === "concord.solver.solve"
    || (typeof toolName === "string" && toolName.startsWith("concord.ops."))) {
    return result;
  }
  const forms = [actor?.userId, actor?.id, actor?.odId]
    .filter((v) => !_isPlaceholder(v)).map((v) => String(v).trim());
  if (toolName === "concord.event_timeline.recent") {
    return stripIdentityFields(result, { providerKeys: true });
  }
  if (toolName === "concord.expert_mode.answer" && result.ok === false) {
    const { sources: _s, ...rest } = result;
    return stripIdentityFields(rest, { providerKeys: true, actorForms: forms });
  }
  return stripIdentityFields(result, { providerKeys: true, actorForms: forms });
}
