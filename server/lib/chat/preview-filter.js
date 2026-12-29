// server/lib/chat/preview-filter.js
// Live-typing preview safety: deltas streamed to the client while the
// brain writes must never carry tool-call markers or credential
// shapes. The final checked text replaces the preview wholesale, so
// this filter may hold back a tail that could still become a marker
// or a secret — including a keyword split at ANY offset across deltas
// ("api_k" + "ey=…", "Bear" + "er …", "s" + "k-…") and a secret value
// whose terminator has not arrived yet, however long it runs. A quoted
// value (api_key="… …", bearer '… …', password=`… …`) is held until
// its closing quote: spaces inside the quotes do not end the secret.
// The keyword itself may be quoted, JSON/dict style ({"api_key": "…"},
// {'password': '…'}, {`secret`: `…`}, {``api_key``: …}) or escaped,
// JSON-in-JSON style ({\"api_key\": \"…\"}, deeper
// {\\\"api_key\\\": \\\"…\\\"}, escaped single quotes too, at any
// nesting level — the delimiter backslash run is unbounded) — the
// optional quote (or backtick run of any length, padded with any
// whitespace run: spaces, tabs, newlines, or \" / \\\' …) around the
// keyword is part of BOTH the strip and the hold pattern, so a split
// between key, separator and value — including between a backslash
// and its quote — cannot leak the value. Separators are :, =, =>,
// :=, ==, ===, ::, : =, -> and, for a CLI flag (--api-key …,
// --api.key …), plain space; whitespace between the flag and the
// key (-- api_key …, --\t`api_key` …, -- \"api_key\" …) has parity
// with the glued flag, in strip, hold and over-cap alike. Over cap,
// the key + separator + scheme prefix is stripped before the
// unquoted value is swallowed, so the space separating a CLI /
// Bearer / colon value from its key cannot end the swallow early
// and preview the token. A quoted Bearer value whose content is
// whitespace-separated from its opening token (Bearer " alpha …)
// swallows as a quoted value at any length, every token form;
// other keyword + space forms strip reads as prose (api_key "…",
// api_key Basic "…", "bearer" "…", Bearer Bearer "…") release as
// prose over the cap instead of swallowing — but an inner secret
// context inside that prose (Bearer Bearer " alpha --token …,
// triple Bearer around a password=…) is resolved by strip's
// sequential consumption, not by the outer prose reading: the
// release guard asks strip itself whether the innermost context
// is active, and a head quote still open around it swallows on
// to its terminator after the inner value. The same sequential
// reading governs an inner assignment / CLI / Bearer context
// inside a quoted outer (Bearer ",token="beta … "--token
// "alpha …), glued after non-key quoted junk (x='beta …
// '--token "alpha …), or glued after an inner value inside an
// unquoted outer token: strip's earlier patterns redact the
// inner values first, leaving an outer quote unclosed, so the
// span scan nests an active inner quoted value (however glued
// its key, by strip pattern rank — assignment inside CLI,
// assignment / CLI inside Bearer, same-rank contexts consumed
// not nested) and consumes a terminator inside an earlier
// context's unquoted or different-quote value without nesting;
// a governing context the syntactic patterns cannot see is
// found by asking strip itself with a sentinel. Quoted content
// starting with a separator (Bearer " =x …, --api_key " =x …)
// is likewise the quoted span strip's later patterns reparse,
// not an assignment separator — and when the assignment
// reparse's value token crosses the closing quote
// (--api_key `:{`abc …), that quote reparses unclosed over
// what follows. Separator-start content after an ambiguous
// CLI quote token (-apikey":"": NEEDLE…) is the same reparse
// one pattern earlier: the assignment consumes its inner
// value, then the token reparses unclosed over the rest, so
// the tail holds whole at any chunking and over the cap the
// inner value swallows before the span terminator resolves
// the remainder (retention reconstructs it if none lands) —
// including a scheme + quoted pair in that remainder
// (-apikey":"": Bearer "…" NEEDLE…), which the span grammar
// nests — one designated pair only, exactly as strip's
// pair-span grammar reads it: a second scheme / CLI pair
// opening closes the span and resolves as ordinary text,
// while inner assignment pairs (an earlier strip pattern)
// repeat inside it without consuming that allowance. When
// that closing token is the second pair's opening, the
// token glued to it hides under strip's later CLI reparse
// (--"api_key " :Bearer "…" --password "SECOND…" NEEDLE…":
// SECOND hides, NEEDLE shows), exactly as after a plain
// designated pair; the separator-start inner swallow must
// not drop that glued-token arm. A
// Bearer glued to a keyword by a separator run
// (api_key--Bearer …, a long hyphen / segment run split by
// the flag-tail hold included) is likewise a Bearer context
// in hold, extension and over-cap swallow, as strip reads it.
// Over the cap the head strip preserves (key + separator,
// flag + key + space) emits before the redaction, so a
// keyword word in separator-glued junk whose head strip
// shows (x='beta OUTERSECRETVALUE ':--token "alpha …") is
// not discarded with its value. An escaped-quote
// value containing a plain same-char pair (\" "…" SECRET) is one
// span in both strip and stream: the plain pair is content and
// only a closing-class escaped run ends the value. The cap can
// also cross BEFORE the context
// completes — flag + padding with the key not yet arrived, a partial
// separator fragment (-\s*> still arriving), an escaped-quote
// backslash run or a backtick run of any length, padding inside a
// quoted value before its content: any held tail that is still only
// a prefix of a secret context compacts to a short equivalent
// prefix (whitespace / backtick / separator runs collapsed, a
// backslash run shortened to an equivalent delimiter level) rather
// than being swallow-destroyed, so what follows still resolves as
// the value. That includes a complete key whose closing
// escaped-quote backslash run crosses the cap before the quote
// lands (--\"api_key\\\\… awaiting "), and a long compound CLI key
// up to the KEY_CORE maximum (~1900 chars of prefix/suffix
// segments around the keyword): the flag + partial key is held
// whole, however long, so the space separator keeps its context.
// A backtick value's opening run length is kept as a
// count, so a shorter inner run stays content however long the
// opening run ran. Padding streams (whitespace, backtick runs)
// compact/count away past 64 chars and text with no keyword core
// skips the strip suite, so they cost linear time, not a regex
// suite per delta on a regrowing buffer.
// A keyword
// word in the MIDDLE of a quoted value (api_key="alpha password
// bravo") is part of the value, not a fresh key: the hold extends
// over the whole quoted value context, so the closing quote landing
// cannot split the value at that word. The keyword list is bounded
// (below); a
// keyword counts inside a longer compound key as a segment or camel
// word (AWS_SECRET_ACCESS_KEY, api_key_value, API_KEY_2, dbPassword,
// jwtSecret, myApiKey), as a dotted segment (api.key, private.key,
// config.api.key, api_key.value), fully glued at the end of a word
// (PGPASSWORD, DBPASSWORD, mypassword, jwtsecret), or followed by a
// known glued suffix (passwordhash, tokenvalue, secretcode — list
// below). A glued run that is neither keyword-at-end nor a known
// suffix is not a key, so prose lookalikes (secretary, tokens,
// passwords, tokenize, passwordless) preview whole, while an
// env-style prefix (ACME_API_KEY=…) still redacts. Bearer is
// case-insensitive in both patterns — HTTP auth schemes are, and
// "bearer <token>" leaks exactly like "Bearer …" — and its token
// charset is the full
// b64token set, + / and = included.
//
// Patterns are case-SENSITIVE with each keyword letter spelled
// [aA]-style: camel boundaries (dbPassword vs secretary) are only
// visible if [A-Z] really means uppercase.

// Case-insensitive spelling of a word, for use in a case-sensitive
// pattern: "api" -> "[aA][pP][iI]".
const ci = (word) => [...word]
  .map((c) => (/[a-z]/i.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c))
  .join("");
const BS = String.raw`\\`; // regex source matching one backslash

// An escaped-quote value at nesting level n (delimiter is n
// backslashes + quote: \" at level 1, \\" at level 2, and so on
// without bound), closed or running to end-of-text. The opening
// run is captured (group `group`) and every other run length is
// classified against that backreference exactly as the over-cap
// stream swallow classifies it, so strip and stream can never
// disagree on where the value ends: a backslash run before the
// quote is content when it is shorter than n (a plain or
// lower-level pair inside the span: (?!ref) fails iff at least n
// backslashes follow) or an embedded quote, (2n+2)k + 2n+1
// backslashes; any other run of at least n closes (an escaped
// backslash right before the close, 5 backslashes + quote at
// level 1, still closes). The plain quote char itself is content
// too (plainContent): an escaped delimiter opens the value span
// and a plain same-char pair inside it does not end the value —
// reading the escaped token as a bare unquoted token instead
// showed the pair and everything after it, while the stream
// swallow hid them. Content units are whole backslash runs plus
// their following character, never piecemeal, so a closing run
// cannot be eaten as escaped backslashes + plain quote.
function escapedQuoted(q, open, group, closedOnly = false, guard = "",
  runPattern = `${BS}+`, plainContent = true) {
  const ref = `\\${group}`;
  const delim = `(${runPattern})${q}`;
  const embeddedRun = `(?:${ref}${ref}${BS}${BS})*${ref}${ref}${BS}${q}`;
  const shorterRun = `(?!${ref})${BS}+${q}`;
  const bsRunChar = `${BS}+[^\\\\${q}]`;
  const plain = plainContent ? `|${q === "`" ? "`+" : q}` : "";
  const unit =
    `${embeddedRun}|${shorterRun}|${bsRunChar}${plain}|[^\\\\${q}]`;
  const content = `(?:${unit})*`;
  const closing = `(?=${ref})(?!${embeddedRun})${BS}+${q}`;
  const g = typeof guard === "function" ? guard(ref, unit) : guard;
  if (open) return `${delim}${g}${content}${BS}*`;
  return closedOnly
    ? `${delim}${g}${content}${closing}`
    : `${delim}${content}(?:${closing}|$)`;
}

// A quoted secret value, closed or running to end-of-text (final
// flush of an unclosed quote must still redact the whole tail).
// Backtick values come in runs of any length (`, ``, ```, ```` …,
// padded with any whitespace inside the run); a run of 2+ closes only
// on a run at least as long, so shorter runs inside are content.
// This introduces four capturing groups (the three escaped-delimiter
// runs, then the backtick run); `offset` is how many capturing
// groups precede it in the embedding pattern.
function quoted(offset, open) {
  const run = offset + 4;
  const parts = [
    escapedQuoted('"', open, offset + 1),
    escapedQuoted("'", open, offset + 2),
    escapedQuoted("`", open, offset + 3),
  ];
  if (open) {
    // Unterminated tail: opening quote with no closing quote yet (a
    // trailing backslash may still escape the next character; a
    // backtick span may end in a partial closing run). A span that
    // HAS closed, with prose after it, must not match — the content
    // alternatives cannot cross the closing quote/run.
    parts.push(
      String.raw`"(?:\\.|[^"\\])*\\?`,
      String.raw`'(?:\\.|[^'\\])*\\?`,
      // Backtick content in run units, not per char: a shorter run
      // is one content unit, a run at least the opening length
      // stops the content. Per-char (?!run) lookaheads made strip
      // quadratic in a long closing run.
      "(`{2,})[^`]*(?:(?!\\" + run + ")(?<![`])`+(?![`])[^`]*)*$",
      "`(?:\\\\.|[^`\\\\])*\\\\?",
    );
  } else {
    parts.push(
      String.raw`"(?:\\.|[^"\\])*(?:"|$)`,
      String.raw`'(?:\\.|[^'\\])*(?:'|$)`,
      "(`{2,})[^`]*(?:(?!\\" + run + ")(?<![`])`+(?![`])[^`]*)*(?:\\" + run + "|$)",
      "`(?:\\\\.|[^`\\\\])*(?:`|$)",
    );
  }
  return parts.join("|");
}
const QUOTED = (offset) => quoted(offset, false);
const QUOTED_OPEN = (offset) => quoted(offset, true);
// A closed quoted span: the span reading of an ambiguous quote
// token after an opening-quote-only (or bare adjacent) CLI key
// (see SECRET_PATTERNS). The guard on the ordinary span only
// blocks the forms where the closing token could really be an
// inner quoted value's opening token — content starting with the
// same-char token, or a scheme word directly before a same-char
// token (--"api_key " Bearer "alpha SECRET" visible is the
// closing-key reading). Content starting with a different-char
// quote or a backslash, and a scheme + different-char quote, are
// unambiguously span content when a closing token follows the
// secret (--"api_key ```` Bearer "x" SECRET ````). The pair-span
// alternatives cover the same-char forms when a closing token
// exists after the inner pair (--"api_key " Bearer "x" SECRET ",
// --"api_key ```` ````x```` SECRET ````): that closing token is
// what distinguishes them from the scheme-protect form, which
// has none and keeps the closing reading. A backtick token run
// is maximal ((?![`])) so a long unclosed run cannot partition
// into a false empty span, and its guard admits a shorter inner
// run as content while the pair alternative owns an equal run.
const SPAN_SCHEME =
  ["bearer", "basic", "digest", "token"].map(ci).join("|");
const plainUnit = (q) => String.raw`\\.|[^${q}\\]`;
const plainGuard = (q) =>
  `(?=\\s*[^\\s${q}])(?!(?:${plainUnit(q)})*\\b(?:${SPAN_SCHEME})\\s+${q})`;
function plainPairSpan(q) {
  const unit = plainUnit(q);
  const pair = `${q}(?:${unit})*${q}`;
  return `${q}` +
    `(?:\\s*${pair}|(?:${unit})*?\\b(?:${SPAN_SCHEME})\\s+${pair})` +
    `(?:${unit})*${q}`;
}
function escUnit(q, ref) {
  const plain = q === "`" ? "`+" : q;
  // A shorter-run token (1..n-1 backslashes + quote, (?!ref)
  // fails iff at least n backslashes follow) is embedded
  // content of the level-n span, exactly as escapedQuoted
  // classifies it: --"api_key\\"\"PAIR…\" SECRET \\" hides the
  // pair and the secret in strip, so the pair-span content and
  // the ambiguous hold must consume the lower-level pair whole
  // instead of releasing it (and the secret behind it) as prose
  // before the outer closing token lands.
  return `${ref}${ref}${BS}${q}|${ref}${ref}${BS}${BS}|` +
    `(?!${ref})${BS}+${q}|` +
    `${ref}${BS}(?!${q})|${BS}(?!${q})|${plain}|[^\\\\${q}]`;
}
function escPairSpan(q, group) {
  const ref = `\\${group}`;
  const unit = escUnit(q, ref);
  const pair = `${ref}${q}(?:${unit})*${ref}${q}`;
  return `(${BS}+)${q}` +
    `(?:\\s*${pair}|(?:${unit})*?\\b(?:${SPAN_SCHEME})\\s+${pair})` +
    `(?:${unit})*${ref}${q}`;
}
// Content-start guard blocks only a same-level token (the pair
// alternatives own that form); a shorter-run token cannot close
// the span and is definite content, like a plain pair.
const escGuard = (q) => (ref, unit) =>
  `(?=\\s*(?!${ref}${q})\\S)` +
  `(?!(?:${unit})*\\b(?:${SPAN_SCHEME})\\s+${ref}${q})`;
function btPairSpan(group) {
  const ref = `\\${group}`;
  // Content as alternating non-backtick segment / shorter run:
  // a star of [^`]+ units would partition a long segment
  // exponentially when the pair/scheme tail fails.
  const content = `[^\\x60]*(?:(?!${ref})(?<![\\x60])\\x60+(?![\\x60])[^\\x60]*)*`;
  const pair = `${ref}\\x60*(?![\\x60])${content}${ref}\\x60*(?![\\x60])`;
  const schemePrefix =
    `(?:[^\\x60]*(?!${ref})(?<![\\x60])\\x60+(?![\\x60]))*[^\\x60]*?\\b(?:${SPAN_SCHEME})\\s+`;
  return "(`+)(?![`])" +
    `(?:\\s*${pair}|${schemePrefix}${pair})${content}${ref}`;
}
function btOrdinarySpan(group) {
  const ref = `\\${group}`;
  // Guard: content does not start with a run at least the token
  // length, and no scheme word sits directly before such a run —
  // those runs are designated inner pairs (btPairSpan), not the
  // span closing. A scheme + different-char quote is content.
  const schemeRun =
    `(?:[^\\x60]*(?!${ref})(?<![\\x60])\\x60+(?![\\x60]))*` +
    `[^\\x60]*?\\b(?:${SPAN_SCHEME})\\s+${ref}`;
  return "(`+)(?![`])" +
    `(?=\\s*(?:[^\\s\\x60]|(?!${ref})\\x60))(?!(?:${schemeRun}))` +
    `[^\\x60]*(?:(?!${ref})(?<![\\x60])\\x60+(?![\\x60])[^\\x60]*)*${ref}`;
}
function closedSpan(offset) {
  let g = offset;
  const parts = [];
  for (const q of ['"', "'", "`"]) parts.push(escPairSpan(q, ++g));
  for (const q of ['"', "'"]) parts.push(plainPairSpan(q));
  parts.push(btPairSpan(++g));
  for (const q of ['"', "'", "`"]) {
    parts.push(escapedQuoted(q, false, ++g, true, escGuard(q),
      `${BS}+`, true));
  }
  for (const q of ['"', "'"]) {
    parts.push(`${q}${plainGuard(q)}` +
      `(?:${plainUnit(q)})*${q}`);
  }
  parts.push(btOrdinarySpan(++g));
  return parts.join("|");
}
// Unclosed span readings, for a quote token whose char cannot
// close the opening key quote (--"api_key ````alpha SECRET,
// --``api_key " alpha SECRET, --"api_key \` alpha SECRET): the
// token definitely opens the value, so the span redacts to
// end-of-text even with no closing token, whatever the content
// starts with. A matched char stays ambiguous and the closing
// reading governs strip. Token type is the quote char alone: a
// same-char token (plain or escaped, any level) may be the
// closing key quote, so only a different-char token definitely
// opens the value. The closed-span patterns run first, so a
// closed different-char span still preserves its visible rest.
const DIFF_SPAN_OPEN = [
  [String.raw`\\*["']`, "(?:`+|\\\\+`)"],
  ["`+|\\\\+`", String.raw`\\*["']`],
  [String.raw`\\*"`, "(?:\\\\*'|`+|\\\\+`)"],
  [String.raw`\\*'`, '(?:\\\\*"|`+|\\\\+`)'],
];

// Bounded secret-keyword list: snake/hyphen/dotted/camel spellings
// of the compound names ([_.-]? + case-insensitive letters covers
// refresh_token, refresh-token, refresh.token, refreshToken), plus
// bare token/authorization/passwd and friends. Bearer counts as a
// dict key too ({"bearer": "…"}). Deliberately not exhaustive — a
// name outside this list with no credential shape of its own is not
// redacted.
const KEYWORD = [
  "refresh token", "client secret", "private key", "secret key",
  "access token", "access key", "auth token", "session token",
  "id token", "api key", "api secret", "encryption key",
  "signing key", "webhook secret", "authorization", "passphrase",
  "password", "passwd", "secret", "token", "bearer", "pwd",
].map((spec) => spec.split(" ").map(ci).join("[_.-]?"))
  .concat([`${ci("credential")}[sS]?`])
  .join("|");
// Known glued suffixes: words that, glued straight onto a keyword
// with no boundary, still name the secret material itself
// (passwordhash, tokenvalue, secretcode, apikeyvalue). Bounded like
// the keyword list; metadata words (name, type, label, hint) and
// English continuations (ary, ize, less, s) are deliberately absent,
// so secretary / tokenize / passwordless / passwords never match.
// A known suffix may repeat (passwordhashvalue) and pluralise
// (tokenvalues, passwordhashes).
const KNOWN_SUFFIX = [
  "plaintext", "passphrase", "credential", "signature", "fingerprint",
  "checksum", "password", "material", "encrypted", "encoded",
  "digest", "string", "secret", "token", "value", "hash", "hashed",
  "salt", "code", "data", "text", "field", "input", "entry", "bytes",
  "byte", "auth", "plain", "raw", "seed", "file", "path", "url",
  "uri", "pem", "der", "hex", "base64", "b64", "key", "passwd",
  "pwd", "id",
].sort((a, b) => b.length - a.length);
const KNOWN_WORD = KNOWN_SUFFIX.map(ci).join("|");
// A known suffix unit, canonicalised so the suffix grammar has one
// parse, not a partition search: the longest word at the position
// wins (plain never splits plaintext, byte never splits bytes, hash
// never splits hashed), and a plural s/es is taken only when what
// follows can start the next unit — valuesecret is value+secret,
// valuesvalue is values+value. The lowercase form starts lowercase
// (value, vAlUe); Capitalized forms are camel units and ALL-CAPS
// forms are acronym units below, so no unit type duplicates another.
function knownComplete(upper) {
  const words = KNOWN_SUFFIX.map((w) => {
    const longer = KNOWN_SUFFIX
      .filter((l) => l.length > w.length && l.startsWith(w))
      .map((l) => l.slice(w.length));
    const guard = longer.length
      ? `(?!(?:${longer.map((s) => (upper ? s.toUpperCase() : ci(s))).join("|")}))`
      : "";
    const word = upper ? w.toUpperCase() : w[0] + ci(w.slice(1));
    return `${word}${guard}`;
  }).join("|");
  const plural = upper ? "(?:ES|S)" : "(?:e[sS]|[sS])";
  return `(?:${words})(?:${plural}(?:(?![a-z])|(?=(?:${KNOWN_WORD}))))?`;
}
const KNOWN_COMPLETE = knownComplete(false);
// ALL-CAPS known suffix (VALUE, HASH, BASE64): one unit, not a run
// of single-letter camel units, so VALUE repeated to the suffix
// bound still parses. It must not swallow the start of a camel word
// (VALUEabc is camel letters + Eabc, HASHsomething likewise): a
// lowercase continuation is allowed only when it starts a known
// suffix (VALUEvalue).
const KNOWN_ACRONYM =
  `${knownComplete(true)}(?![a-z](?!(?:${KNOWN_WORD})))`;
const KNOWN_UPPER_WORD =
  KNOWN_SUFFIX.map((w) => w.toUpperCase()).join("|");
// Proper prefixes of a known suffix (plural forms included), for a
// suffix still arriving at the end of the buffer (passwordha…,
// tokenval…): the tail is held until it resolves into a known
// suffix or an ordinary word (passwordhint…, secretary…).
const KNOWN_PARTIAL = [...new Set(KNOWN_SUFFIX.flatMap((w) =>
  [w, `${w}s`, `${w}es`].flatMap((form) =>
    [...form].slice(0, -1).map((_, i) => form.slice(0, i + 1)))))]
  .sort((a, b) => b.length - a.length)
  .map((p) => p[0] + ci(p.slice(1))).join("|");
// Compound-key context around the keyword. Prefix: segment words
// (aws_, db-, config.) and camel words ending at an uppercase
// boundary (db|Password, my|ApiKey, DB|Password), then an optional
// fully-glued run so the keyword can sit at the end of a glued word
// (PG|PASSWORD, my|password, jwt|secret, oauth2|token). Suffix:
// segment words (_ACCESS_KEY, _value, .value, _2), camel words
// (Hash, Value, HASH), digit runs (Key2) and known glued suffixes
// (password|hash, token|value).
const PREFIX = String.raw`(?:[A-Za-z0-9]{1,64}[_.-]|[a-z0-9]{1,64}(?=[A-Z])|[A-Z][a-z]{1,63}(?=[A-Z])|[A-Z]{1,64}(?=[A-Z][a-z])){0,12}`;
const GLUED_PREFIX = String.raw`(?:[A-Za-z0-9]{1,64})?`;
// Suffix units are maximal and type-disjoint, so a compound key has
// one suffix parse: a segment consumes its whole alnum run (or
// exactly 64 chars of a longer run, the rest parsing as further
// units), a digit run chunks at 64, a camel word consumes its whole
// lowercase run (or exactly 63 of a longer one). Without this, a
// digit segment (_999…64_999…64) partitions between segment and
// digit units exponentially when the following context is a space
// separator the assignment pattern cannot use. A run longer than
// the unit cap whose remainder only parses from an earlier boundary
// (_aaa…60value, a camel word whose lowercase run crosses 63 into
// a known suffix) keeps that boundary: content length is greedy, so
// the last boundary at or before the cap is the canonical one.
function segmentLongBoundary() {
  return String.raw`[_.-](?=[A-Za-z0-9]{65,})[A-Za-z0-9]{1,63}` +
    String.raw`(?=(?:[A-Z][a-z]{2,}|${KNOWN_WORD}|${KNOWN_UPPER_WORD}))`;
}
function camelLongBoundary() {
  return String.raw`[A-Z](?=[a-z]{64,})[a-z]{53,62}(?=(?:${KNOWN_WORD}))`;
}
const SEGMENT = `(?:${segmentLongBoundary()}|` +
  String.raw`[_.-](?:[A-Za-z0-9]{64}(?=[A-Za-z0-9])|[A-Za-z0-9]{1,64}(?![A-Za-z0-9])))`;
const SEGMENT_OPEN = `(?:${segmentLongBoundary()}|` +
  String.raw`[_.-](?:[A-Za-z0-9]{64}(?=[A-Za-z0-9])|[A-Za-z0-9]{0,64}(?![A-Za-z0-9])))`;
const DIGIT_UNIT =
  String.raw`(?:[0-9]{64}(?=[0-9])|[0-9]{1,64}(?![0-9]))`;
const CAMEL_UNIT = `(?:${camelLongBoundary()}|` +
  String.raw`[A-Z](?:[a-z]{63}(?=[a-z])|[a-z]{0,63}(?![a-z])))`;
const SUFFIX =
  `(?:${SEGMENT}|${KNOWN_ACRONYM}|${CAMEL_UNIT}|${DIGIT_UNIT}|` +
  `${KNOWN_COMPLETE}){0,16}`;
// Same suffix as an unterminated tail: a trailing segment/camel word
// or known suffix may still be arriving (api_key_val…, passwordHa…,
// passwordha…, api_key-, api_key.).
const SUFFIX_OPEN =
  `(?:${SEGMENT_OPEN}|${KNOWN_ACRONYM}|${CAMEL_UNIT}|${DIGIT_UNIT}|` +
  `${KNOWN_COMPLETE}){0,16}(?:${KNOWN_PARTIAL})?`;
// Optional quote around the keyword, either side independently — a
// mismatched or missing closing key quote must still redact. The
// quote may be a backtick run of any length, padded with any
// whitespace run — spaces, tabs, newlines (```` api_key ````,
// ````\n\n api_key \n\n````) — an escaped quote at any nesting level
// (\"…\", \\\"…\\\", \'…\', unbounded run), or a plain quote,
// likewise padded.
// A quote token with maximal runs: a backtick run or escaped-quote
// backslash run is only a token at its start and whole. Without
// this, every position inside a long run re-partitions the run
// against the key grammar and strip goes quadratic in run length.
const QUOTE_TOKEN_SRC =
  "(?:(?<![`])`+(?![`])|(?<!\\\\)\\\\+[\"'`]|[\"'])";
const KEY_QUOTE = `(?:\\s*(?:${QUOTE_TOKEN_SRC})\\s*)?`;
// Assignment separators, longest first so === / :: / -> / : = are
// never read as a bare = / : with the rest leaking as the value.
const SEP = String.raw`\s*(?:(?:=\s*){2,}=?|=>|=\s*>|:=|:\s*=|(?::\s*){2,}:?|->|-\s*>|=\s*:|[:=])\s*`;
// Optional auth scheme between separator and value, so
// "Authorization: Basic <cred>" redacts the credential, not just
// the scheme word.
const SCHEME = `(?:(?:${["bearer", "basic", "digest", "token"].map(ci).join("|")})\\s+)?`;
// CLI flag, with any whitespace run between flag and key: --api_key,
// -- api_key, --\t`api_key`, -- \"api_key\" are the same flag.
const FLAG = String.raw`-{1,2}\s*`;
// Whole compound key, flag and key quoting included for preservation.
const KEY_CORE = `${PREFIX}${GLUED_PREFIX}(?:${KEYWORD})${SUFFIX}`;
const KEY_CORE_RE = new RegExp(`^(?:${KEY_CORE})$`);
const KEY_CORE_OPEN = `${PREFIX}${GLUED_PREFIX}(?:${KEYWORD})${SUFFIX_OPEN}`;
const KEY = `(?:${FLAG})?${KEY_QUOTE}${KEY_CORE}${KEY_QUOTE}`;
const KEY_OPEN = `(?:${FLAG})?${KEY_QUOTE}${KEY_CORE_OPEN}${KEY_QUOTE}`;
// CLI space form key: a closing key quote separated from the key by
// whitespace is only a closing quote when an opening quote is
// present (--``api_key `` …, --"api_key " …); without one, that
// quote opens the VALUE (--api_key " alpha bravo"), and reading it
// as a closing key quote would redact only the first value word
// and preview the rest. With an opening quote but no closing quote
// before the value (--"api_key ````alpha `` SECRET ````), the quote
// token after the key is ambiguous between closing key quote and
// value opening: a closed span proves the value reading and wins
// (the span patterns in SECRET_PATTERNS run first), otherwise the
// closing reading below keeps the visible rest.
const KEY_QUOTE_TOKEN = `(${QUOTE_TOKEN_SRC})`;
const KEY_QUOTE_REQ = `\\s*(?:${QUOTE_TOKEN_SRC})\\s*`;
const KEY_QUOTE_ADJ = `(?:${QUOTE_TOKEN_SRC})?`;
const KEY_CLI = `(?:${KEY_QUOTE_REQ}${KEY_CORE}${KEY_QUOTE}|${KEY_CORE}${KEY_QUOTE_ADJ})`;
const KEY_CLI_OPEN =
  `(?:${KEY_QUOTE_REQ}${KEY_CORE_OPEN}${KEY_QUOTE}|${KEY_CORE_OPEN}${KEY_QUOTE_ADJ})`;
const BEFORE = String.raw`(?<![A-Za-z0-9-])`;

const SECRET_PATTERNS = [
  [/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted]"],
  // key <separator> value
  [new RegExp(`${BEFORE}(${KEY}${SEP})${SCHEME}(?:${QUOTED(1)}|\\S+)`, "g"),
    (m, head) => `${head}[redacted]`],
  // Opening-quote-only CLI key + a closed quoted value span: the
  // quote token after the key opens the value, however it is spaced
  // (--"api_key ````alpha `` SECRET ````, --``api_key " alpha
  // SECRET", adjacent --"api_key````alpha …). Without a closed span
  // the ordinary CLI pattern below reads that token as the closing
  // key quote and the next word as the plain value.
  [new RegExp(
    `${BEFORE}(${FLAG}${KEY_QUOTE_REQ}${KEY_CORE}\\s*)` +
    `(?:${closedSpan(1)})`, "g"),
    (m, head) => `${head}[redacted]`],
  // Bare CLI key + an adjacent closed quoted span (--api_key````
  // alpha `` SECRET ````): same ambiguity, same span reading.
  [new RegExp(
    `${BEFORE}(${FLAG}${KEY_CORE})(?:${closedSpan(1)})`, "g"),
    (m, head) => `${head}[redacted]`],
  // Opening-quote-only CLI key + a different-char unclosed span:
  // the quote token cannot close the key quote, so it opens the
  // value and the span redacts to end-of-text (see DIFF_SPAN_OPEN).
  ...DIFF_SPAN_OPEN.map(([opening, token]) => [
    new RegExp(
      `${BEFORE}(${FLAG}\\s*(?:${opening})\\s*${KEY_CORE}\\s*)` +
      `(?:${token})[\\s\\S]*$`, "g"),
    (m, head) => `${head}[redacted]`,
  ]),
  // CLI flag + space: --api-key / --api.key / --passwordhash value
  // (space alone is not a separator without the flag — prose keeps
  // previewing whole)
  [new RegExp(`${BEFORE}(${FLAG}${KEY_CLI}\\s+)${SCHEME}(?:${QUOTED(1)}|\\S+)`, "g"),
    (m, head) => `${head}[redacted]`],
  [new RegExp(String.raw`(?<![A-Za-z0-9])${ci("bearer")}\s+(?:${QUOTED(0)}|[A-Za-z0-9._~+/=-]{6,})`, "g"),
    "Bearer [redacted]"],
  [/\bghp_[A-Za-z0-9]{16,}\b/g, "[redacted]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{8,}\b/g, "[redacted]"],
];

// Every strip pattern needs a complete keyword, and every keyword
// contains one of these cores contiguously (api_key/api.key/apiKey
// all contain "api", authorization contains "auth", id_token
// contains "token"), or a token shape (sk-/ghp_/xox*-). Text with
// none of them — whitespace/backtick padding streams above all —
// is returned untouched instead of feeding the full pattern suite.
const STRIP_CORE =
  /refresh|client|private|secret|access|auth|session|api|encryption|signing|webhook|passphrase|password|passwd|credential|token|bearer|pwd|sk-|ghp_|xox[baprs]-/i;
export function stripPreviewSecrets(text) {
  let out = String(text ?? "");
  if (!STRIP_CORE.test(out)) return out;
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}
// Strip oracle for prose-release guard probes: a long repeated
// Bearer run collapses to its parity equivalent (sequential
// consumption pairs tokens, so only parity decides whether a
// following quote/context is fresh), keeping the probe cheap
// on a Bearer stream. Probe text only — never emitted text.
function stripOracle(text, cache) {
  if (cache?.oracle.has(text)) return cache.oracle.get(text);
  const collapsed = text.replace(
    /(?<![A-Za-z0-9])(?:bearer[ \t]+){4,}/gi,
    (run) => "Bearer ".repeat((run.match(/bearer/gi).length % 2) ? 3 : 2));
  const out = stripPreviewSecrets(collapsed);
  if (cache) {
    if (cache.oracle.size > 4096) cache.oracle.clear();
    cache.oracle.set(text, out);
  }
  return out;
}
// Sequential reparse governing context in `text`: strip's
// earlier patterns consume a quote inside it, leaving a CLI /
// Bearer quote unclosed over what follows (--api_key `:{`abc …,
// Bearer ",token="beta … "--token …), so emitting the text
// alone would lose that context and preview the remainder.
// Ask strip itself: if a sentinel appended at the end is hidden
// by the whole text, the earliest candidate context start
// whose suffix also hides it governs. A sentinel the whole
// text shows (Bearer Bearer …: the first consumes the second)
// governs nothing, however a later candidate reads alone.
function sequentialGoverningStart(text, cache) {
  if (cache?.seq.has(text)) return cache.seq.get(text);
  const result = sequentialGoverningStartInner(text, cache);
  if (cache) {
    if (cache.seq.size > 4096) cache.seq.clear();
    cache.seq.set(text, result);
  }
  return result;
}
function sequentialGoverningStartInner(text, cache) {
  if (!/["'`\\]/.test(text)) return null;
  let sentinel = "SECRETVALUE";
  while (text.includes(sentinel)) sentinel += "Z";
  if (stripOracle(`${text}${sentinel} visible`, cache)
      .includes(sentinel)) {
    return null;
  }
  const starts = new Set();
  const wordRe = /[A-Za-z][A-Za-z0-9_.-]*/g;
  let wm;
  while ((wm = wordRe.exec(text)) !== null) {
    if (!STRIP_CORE.test(wm[0])) continue;
    let compound = wm.index;
    while (compound > 0 &&
        /[A-Za-z0-9_.-]/.test(text[compound - 1])) compound--;
    let segment = wm.index;
    while (segment > 0 && /[A-Za-z0-9]/.test(text[segment - 1])) segment--;
    for (const base of [compound, segment, wm.index]) {
      starts.add(base);
      let at = base;
      while (at > 0 && /[-"'`\\]/.test(text[at - 1])) at--;
      starts.add(at);
      // Flag start inside the quote walk-back (--"token" …,
      // '--"token" …): the maximal walk-back is not itself a
      // context start, the flag is.
      let flagAt = -1;
      for (let i = base - 1; i >= at; i--) {
        if (text[i] === "-") { flagAt = i; break; }
      }
      if (flagAt >= at && /^[-"'`\\]*$/.test(text.slice(flagAt, base))) {
        starts.add(flagAt);
      }
    }
    const flag = /-{1,2}\s*$/.exec(text.slice(0, wm.index));
    if (flag) starts.add(wm.index - flag[0].length);
  }
  for (const at of [...starts].sort((a, b) => a - b)) {
    if (!stripOracle(`${text.slice(at)}${sentinel} visible`, cache)
        .includes(sentinel)) {
      return at;
    }
  }
  return null;
}

const MARKER = "[TOOL_CALL:";
// Words a held tail could still grow into. Alpha keywords match
// case-insensitively (their strip pattern does); token prefixes are
// case-sensitive shapes, listed with their distinguishing letters.
// Every surface spelling of KEYWORD (camelCase lowercases onto the
// joined form: refreshToken -> refreshtoken), so a keyword split at
// any offset is held from its first character.
const KEYWORDS = [
  "refresh_token", "refresh-token", "refresh.token", "refreshtoken",
  "client_secret", "client-secret", "client.secret", "clientsecret",
  "private_key", "private-key", "private.key", "privatekey",
  "secret_key", "secret-key", "secret.key", "secretkey",
  "access_token", "access-token", "access.token", "accesstoken",
  "access_key", "access-key", "access.key", "accesskey",
  "auth_token", "auth-token", "auth.token", "authtoken",
  "session_token", "session-token", "session.token", "sessiontoken",
  "id_token", "id-token", "id.token", "idtoken",
  "api_key", "api-key", "api.key", "apikey",
  "api_secret", "api-secret", "api.secret", "apisecret",
  "encryption_key", "encryption-key", "encryption.key", "encryptionkey",
  "signing_key", "signing-key", "signing.key", "signingkey",
  "webhook_secret", "webhook-secret", "webhook.secret", "webhooksecret",
  "authorization", "passphrase", "password", "passwd",
  "credentials", "credential", "secret", "token", "bearer", "pwd",
  "sk-", "ghp_", "xoxb-", "xoxa-", "xoxp-", "xoxr-", "xoxs-",
];
// Unterminated secret shapes reaching the end of the buffer: the
// value may still grow, so nothing from the match start may emit yet.
// A quoted value holds through its spaces until the closing quote
// (and, once closed at the very end of the buffer, the strip pattern
// resolves it on emit). The quoted-key form holds from the opening
// key quote, and also when the closing key quote / separator has not
// arrived yet — including a trailing backslash whose escaped quote,
// a half-arrived separator (api_key-, api_key:, api_key ==), or a
// compound-key suffix still arriving (api_key_val…, passwordHa…,
// passwordha…, api_key.). Dotted keyword spellings are in KEYWORDS
// above, so api.ke… / private.ke… hold from the first part. Key +
// space + a partial word also holds (the CLI-flag shape, and a
// separator may still follow the space); prose mentioning a keyword
// resolves and emits whole once the next word lands.
// Ambiguous quote token after a CLI key, span content still
// arriving (--"api_key``alpha SECRET…, --api_key`` alpha ` …,
// adjacent or spaced): the token may open a quoted value span
// whose closing token has not landed, so the content must not
// emit as plain value plus prose before it resolves. Heads are
// an opening-quote-only key (token spaced or adjacent) or a bare
// key with an adjacent token; a bare key + spaced token is the
// definite CLI quoted value and the general pattern owns it.
// A different-char token definitely opens the value (strip
// redacts it to end-of-text unclosed), so its whole tail holds
// until the cap swallow or end() resolves it. A matched-char or
// bare token holds through the designated-pair content grammar
// (content-start / scheme inner pair, partial or closed, plus
// suffix) and releases once a closing token + visible rest are
// in buffer, when strip resolves the whole span at once.
const openingQuoteSrc = (q) => q === "`"
  ? "(?:(?<![`])`+(?![`])|(?<!\\\\)\\\\+`)"
  : `(?:(?<!\\\\)\\\\+${q}|${q})`;
function ambigHold(openingChars, bare, token, content) {
  const opening = openingChars.map(openingQuoteSrc).join("|");
  const head = bare
    ? `(?:${BEFORE}${FLAG}\\s*(?:${opening})\\s*${KEY_CORE_OPEN}\\s*` +
      `|${BEFORE}${FLAG}${KEY_CORE_OPEN})`
    : `${BEFORE}${FLAG}\\s*(?:${opening})\\s*${KEY_CORE_OPEN}\\s*`;
  return new RegExp(head + token + content);
}
// Hold content also covers a non-designated terminator in the
// content followed by a glued token still arriving
// (--"api_key " alpha "PAIR…): the span closes at that
// terminator and the glued token is the CLI-reparse token
// (see spanPostToken), so the whole context must stay held
// until the cap swallow resolves it, however long the token.
// Separator-start content (-apikey":"": NEEDLE…, --"apikey"
// : "x": NEEDLE…) is the assignment reparse: strip's
// assignment pattern reads the token as the key's closing
// quote, the separator and inner value are consumed first,
// and the span pattern then reads the token as a value
// opening left unclosed over everything up to a later
// terminator — however much visible-looking text sits
// between the inner value and that terminator, a terminator
// arriving later hides it all. The whole tail therefore
// holds (cap swallow / end() resolve it), exactly like a
// different-char definite span.
const SEP_START = String.raw`\s*(?:[:=]|-\s*>)[\s\S]*`;
// Inner pair segments in span content: an assignment / CLI /
// scheme head + quoted pair, repeated. Assignment pairs are
// an earlier strip pattern, so they nest inside the span
// however often they repeat, before or after the one
// designated pair; without them in the hold grammar a
// designated span full of small assignment pairs released
// at a pair boundary and previewed the span content behind
// them. CLI / scheme pairs are held the same way (the cap
// swallow's one-pair grammar decides which of them actually
// nest). Heads start at a content boundary (start, space,
// punctuation) so a long junk word cannot partition the
// grammar; a head glued straight after a pair is the next
// segment. The head word is deliberately loose — over-holding
// a junk head resolves at the cap / end() exactly as strip
// reads it, under-holding leaks.
const INNER_PAIR_HEAD =
  `(?:-{1,2}\\s*["'\`\\\\]*[A-Za-z][\\w.-]{0,127}["'\`]?\\s+` +
  `(?:(?:${SPAN_SCHEME})\\s+)?` +
  `|["'\`\\\\]*[A-Za-z][\\w.-]{0,127}["'\`]?\\s*` +
  `(?:=>|->|:=|==|::|[:=])\\s*(?:(?:${SPAN_SCHEME})\\s+)?` +
  `|(?:${SPAN_SCHEME})\\s+)`;
function innerPairSegments(unit, pair) {
  const segment =
    `(?:^|(?:${unit})*?[\\s,;({\\[:=])${INNER_PAIR_HEAD}${pair}`;
  return `(?:${segment}(?:${segment}|${INNER_PAIR_HEAD}${pair})*)?`;
}
function plainHoldContent(q) {
  const unit = plainUnit(q);
  // Exact pair, closed or running to end-of-buffer: the
  // segment / unit tail after it owns what follows. A pair
  // that may skip its closing quote (or carry trailing
  // content) partitions repeated inner pairs exponentially
  // when the hold then fails on a visible rest.
  const pair = `${q}(?:${unit})*(?:${q}|$)`;
  return `(?:${SEP_START}|(?:\\s*${pair})?` +
    `${innerPairSegments(unit, pair)}(?:${unit})*` +
    `|(?:${unit})*${q}\\S*)(?:${q}\\s*)?\\\\*$`;
}
function escHoldContent(q) {
  const unit = escUnit(q, "\\1");
  const pair = `\\1${q}(?:${unit})*(?:\\1${q}|$)`;
  return `(?:${SEP_START}|(?:\\s*${pair})?` +
    `${innerPairSegments(unit, pair)}(?:${unit})*` +
    `|(?:${unit})*\\1${q}\\S*)(?:\\1${q}\\s*)?\\\\*$`;
}
function btHoldContent() {
  const content = "[^\\x60]*(?:(?!\\1)(?<![\\x60])\\x60+(?![\\x60])[^\\x60]*)*";
  const unit = "(?:[^\\x60]|(?!\\1)(?<![\\x60])\\x60+(?![\\x60]))";
  const pair = `\\1\\x60*(?![\\x60])${content}(?:\\1\\x60*(?![\\x60])|$)`;
  return `(?:${SEP_START}|(?:\\s*${pair})?` +
    `${innerPairSegments(unit, pair)}${content}` +
    `|${content}\\x60+\\S*)(?:\\x60+\\s*)?$`;
}
const DIFF_HOLD_CONTENT = "[\\s\\S]*$";
const AMBIG_HOLDS = [
  ...['"', "'"].flatMap((q) => {
    const other = q === '"' ? "'" : '"';
    return [
      ambigHold([q], true, q, plainHoldContent(q)),
      ambigHold([other, "`"], false, q, DIFF_HOLD_CONTENT),
      ambigHold([q], true, `(\\\\+)${q}`, escHoldContent(q)),
      ambigHold([other, "`"], false, `(\\\\+)${q}`, DIFF_HOLD_CONTENT),
    ];
  }),
  ambigHold(["`"], true, "(`+)(?![`])", btHoldContent()),
  ambigHold(["`"], true, "(\\\\+)`", escHoldContent("`")),
  ambigHold(['"', "'"], false, "`+(?![`])", DIFF_HOLD_CONTENT),
  ambigHold(['"', "'"], false, "(\\\\+)`", DIFF_HOLD_CONTENT),
];
// Anchored forms for testing a context starting at an exact
// offset (prose-release inner-context search): the leading
// BEFORE lookbehind is dropped, candidate offsets are word /
// flag / quote boundaries in the original text.
const AMBIG_HOLDS_ANCHORED = AMBIG_HOLDS.map((re) =>
  new RegExp(`^${re.source.replaceAll("(?<![A-Za-z0-9-])", "")}`));
const UNTERMINATED = [
  new RegExp(
    `${BEFORE}(?:${KEY_OPEN}(?:${SEP}${SCHEME}(?:${QUOTED_OPEN(0)}|\\S*)` +
    String.raw`|\s+(?:${SCHEME}(?:` + QUOTED_OPEN(4) + String.raw`|\S*))?` +
    String.raw`|\s*(?:={1,2}|[:=-])?\s*\\*))$`),
  ...AMBIG_HOLDS,
  new RegExp(String.raw`(?<![A-Za-z0-9])${ci("bearer")}(?:\s+(?:${QUOTED_OPEN(0)}|\S*)|\s*)$`),
  /\bsk-[A-Za-z0-9_-]*$/,
  /\bghp_[A-Za-z0-9]*$/,
  /\bxox[baprs]-[A-Za-z0-9-]*$/,
  // A CLI flag whose key has not finished arriving (--api-ke…,
  // --api.ke…, --aws-secret-access-ke…, --passwordha…): the flag
  // itself must be held, or the space separator loses its context
  // when the key completes. That includes the whitespace after the
  // flag (-- …, --\t…), a lone backslash run awaiting its escaped
  // quote (--\…, -- \"api-ke…), and a quoted key still arriving
  // (-- ``api-ke…, -- " api-ke…): emitting the flag early splits it
  // from the key exactly like emitting the key would. The partial
  // key bound covers the longest completable KEY_CORE (12 prefix
  // segments + glued run + keyword + 16 suffix segments ≈ 1900
  // chars): a compound key past a shorter bound would emit its
  // flag early and preview the value as bare key + space prose.
  /-{1,2}\s*(?:`+\s*|\\+["'`]\s*|["']\s*|\\+)?[A-Za-z0-9_.-]{0,2048}$/,
  // Trailing backslashes may yet complete an escaped key quote
  // ({\\ + \"api_key…): hold the run, however long, so the level is
  // preserved.
  /\\+$/,
];
const HOLD_CAP = 2048; // past this, redact + swallow the token
const COMPACT_AT = 256; // fragment tails compact well before the cap
const SCHEME_WORDS = ["bearer", "basic", "digest", "token"];

// Shorten a backslash run that may still become an escaped-quote
// delimiter at level n (n backslashes + quote). Runs up to 512 are
// kept exact. Past that, level m classifies every valid future run
// exactly like level n — embedded quote 2n+1, escaped backslash
// 2n+2, close n, each plus multiples of 2n+2 — when m+1 divides
// n+1 with an odd quotient; take the largest such m up to 512. If
// none exists (n+1 a large power of two, say), fall back to parity
// (m = n mod 2), which never reads an embedded quote as the close
// but may swallow past a close whose run it misreads as embedded.
function compactBsRun(n) {
  if (n <= 512) return "\\".repeat(n);
  for (let m = 512; m >= 0; m--) {
    if ((n + 1) % (m + 1) === 0 && ((n + 1) / (m + 1)) % 2 === 1) {
      return "\\".repeat(m);
    }
  }
  return n % 2 ? "\\" : "";
}
// Collapse a held fragment tail to a short equivalent: whitespace
// runs (flag/key-quote/separator/scheme/value-quote padding) to one
// space, backslash runs to an equivalent delimiter level, backtick
// key-quote runs to `` (a key quote's length is irrelevant — the
// strip pattern accepts any run either side; a backtick VALUE run
// is never normalized this way, its length is kept as a count),
// and repeated separator characters to two (== / :: keep their
// longer-separator potential, === / ::: add nothing). A backslash
// run already terminated by its quote is a complete delimiter and
// shortens to an exact equivalent level; a run at the end of the
// tail may still grow, and only parity survives further additions
// (an exact level re-derived from a truncated run would drift with
// chunking and misread the closing delimiter).
function normalizeFragmentText(text) {
  return text
    .replace(/\s+/g, " ")
    .replace(/\\+/g, (run, offset, whole) => {
      const next = whole[offset + run.length];
      if (next && "\"'`".includes(next)) return compactBsRun(run.length);
      return run.length % 2 ? "\\" : "";
    })
    .replace(/`+/g, (run, offset, whole) =>
      whole[offset - 1] === "\\" ? run.slice(0, 2)
        : run.length > 2 ? "``" : run)
    .replace(/=(?: =)+/g, "==")
    .replace(/:(?: :)+/g, "::")
    .replace(/={3,}/g, "==")
    .replace(/:{3,}/g, "::");
}
// The part of a held tail after key + separator/space + scheme,
// when the value has not started yet: nothing, a partial scheme
// word, an escaped-quote backslash run awaiting its quote, or a
// partial separator (-\s*> , =\s*> , :\s*= … still arriving, with
// any internal whitespace) optionally followed by a partial scheme
// word, a backslash run, or a quote opening. Anything else is a
// value token already started, and the swallow owns it.
function isFragmentRest(rest) {
  if (rest === "" || /^\\+$/.test(rest)) return true;
  if (/^[A-Za-z]{1,6}$/.test(rest)) {
    return SCHEME_WORDS.some((s) => s.startsWith(rest.toLowerCase()));
  }
  const m = /^[-=:>]\s*(?:([A-Za-z]{1,6})|\\+|\\+["'`]\s*|["'`]+\s*)?$/.exec(rest);
  if (!m) return false;
  return !m[1] || SCHEME_WORDS.some((s) => s.startsWith(m[1].toLowerCase()));
}
// Held tails with no complete key + separator yet that can still
// become a secret context: a CLI flag whose key has not finished
// arriving (padding / quote / backslash / backtick run before or
// around a partial key, up to the longest completable KEY_CORE),
// a lone backslash run awaiting its escaped quote, a complete key
// (quoted or not) whose separator has not arrived, or a complete
// key plus the backslash run of its closing escaped quote, the
// quote itself not yet landed (--\"api_key\\\\… , --api_key\\\\…
// awaiting " / ' / `): that run crossing the cap is still only a
// prefix of the context, so compaction parity applies to it —
// swallowing it as an unquoted token would end at the space after
// the closing quote and preview the value whole.
const FLAG_TAIL = /^-{1,2}\s*(?:`+\s*|\\+["'`]\s*|["']\s*|\\+)?[A-Za-z0-9_.-]{0,2048}$/;
const KEY_ALONE = new RegExp(`^(?:${KEY_OPEN})$`);
const KEY_BS_TAIL = new RegExp(`^(?:${KEY_OPEN})\\\\+$`);
// Complete key + separator/space + scheme + opening value quote at
// the start of a held tail. Groups: 1 key, 2 separator/space, 3
// opening value quote if any. The CLI space form is tried with the
// CLI key grammar (see KEY_CLI) before the general space form, so a
// padded quoted CLI value parses as a quoted value, not as a
// closing key quote plus a one-word value.
const PREFIX_QUOTE = String.raw`(\\+["'` + "`" + String.raw`]|` + "`+(?![`])" + String.raw`|["'])?`;
const SCHEME_CAPTURE =
  `((?:${["bearer", "basic", "digest", "token"].map(ci).join("|")})\\s+)?`;
// The separator has landed, so the key is complete as written:
// the closed-key grammar governs, not the open fragment grammar
// (tokens= / tokenh= are not keys once the = is in, however the
// tail is chunked). Open grammar is for fragment tails only
// (KEY_ALONE / KEY_FRAGMENT_RE, separator not yet arrived).
const PREFIX_SEP_RE = new RegExp(`^(${KEY})(${SEP})${SCHEME}${PREFIX_QUOTE}`);
const PREFIX_CLI_RE = new RegExp(`^(${FLAG}${KEY_CLI_OPEN})(\\s+)${SCHEME}${PREFIX_QUOTE}`);
const PREFIX_CLI_CLOSED_RE =
  new RegExp(`^(${FLAG}${KEY_CLI})(\\s+)${SCHEME}${PREFIX_QUOTE}`);
// Bare key + space form key grammar, like the CLI form: a quote
// token separated from a bare key by whitespace opens the VALUE
// (Bearer " alpha …), never a closing key quote — the general
// KEY_OPEN trailing quote consumed it as one, leaving the swallow
// unquoted to end at the first content word and preview the rest
// of the quoted secret. An opening-quote key may still carry its
// closing quote, or none yet ("bearer "alpha …).
const KEY_SPACE_OPEN =
  `(?:${KEY_QUOTE_REQ}${KEY_CORE_OPEN}${KEY_QUOTE}` +
  `|${KEY_QUOTE_REQ}${KEY_CORE_OPEN}` +
  `|${KEY_CORE_OPEN}${KEY_QUOTE_ADJ})`;
// Groups: 1 key, 2 space, 3 scheme, 4 opening value quote.
const PREFIX_SPACE_RE = new RegExp(
  `^(${KEY_SPACE_OPEN})(\\s+)${SCHEME_CAPTURE}${PREFIX_QUOTE}`);
// Which bare space forms strip actually redacts: a bearer-form key
// (bearer itself, a compound ending in a bearer segment —
// my_bearer, config.bearer — optionally behind an opening quote
// with no closing quote before the value) with the value directly
// after the space, or any key followed by a Bearer scheme (the
// standalone Bearer pattern redacts that value). A non-Bearer
// scheme (api_key Basic "…"), a quoted bearer key ("bearer" "…"),
// double Bearer (Bearer Bearer "…" — strip redacts the second
// Bearer as the token and shows the quote) and every other
// keyword + space form are prose to strip; over the cap drain
// releases them as prose instead of swallowing. The adjustment
// form is an opening-quote bearer key whose spaced quote token
// the key grammar read as its closing quote ("bearer " alpha …):
// strip's Bearer pattern reads that token as the value opening.
// Segment separators may run (api_key--Bearer, x---bearer),
// and the run may lead when the segment before it has already
// emitted (a long hyphen / segment run split by the flag-tail
// hold: api_key------…------Bearer, x--x--…--Bearer): strip's
// Bearer pattern only excludes an alnum before the scheme
// word, so a separator-glued Bearer is a Bearer context whose
// head must hold / swallow with its token, however the run
// was chunked.
const BEARER_CORE =
  `(?:[_.-]+)?(?:[A-Za-z0-9]+[_.-]+)*${ci("bearer")}`;
// Hyphen-glued Bearer head at the start of a held tail
// (api_key--Bearer …): the space-form key grammar cannot parse
// the glue, so drain tries this with the space match's group
// shape (1 key, 2 space, 3 scheme, 4 opening value quote).
const PREFIX_GLUED_BEARER_RE = new RegExp(
  `^(${BEARER_CORE})(\\s+)${SCHEME_CAPTURE}${PREFIX_QUOTE}`);
const SPACE_BEARER_KEY_RE = new RegExp(
  `^\\s*(?:${QUOTE_TOKEN_SRC}\\s*)?${BEARER_CORE}\\s*$`);
const SPACE_BEARER_ADJ_RE = new RegExp(
  `^\\s*(${QUOTE_TOKEN_SRC})\\s*(${BEARER_CORE})\\s+(${QUOTE_TOKEN_SRC})\\s*$`);
function analyzeSpacePrefix(prefix, held) {
  const key = prefix[1];
  const adj = SPACE_BEARER_ADJ_RE.exec(key);
  if (adj) {
    const token = adj[3];
    const at = key.lastIndexOf(token);
    // Head strip preserves before the redaction ("my_Bearer ",
    // "\"Bearer "): the Bearer pattern keeps everything before
    // the bearer segment and normalises the segment itself.
    const bearerAt = key.toLowerCase().lastIndexOf("bearer");
    return {
      valid: true, quote: token, rest: held.slice(at + token.length),
      head: `${key.slice(0, bearerAt)}Bearer `,
    };
  }
  const scheme = prefix[3] ? prefix[3].trim().toLowerCase() : null;
  const bearerForm = SPACE_BEARER_KEY_RE.test(key);
  const valid = scheme ? scheme === "bearer" && !bearerForm : bearerForm;
  // Preserved head, as strip reads it: a Bearer scheme keeps the
  // key + space before it (api_key Bearer [redacted]); a
  // bearer-form key keeps its compound prefix (my-Bearer
  // [redacted], config.Bearer [redacted]).
  const head = !valid ? null : scheme
    ? `${key}${prefix[2]}Bearer `
    : `${key.slice(0, key.toLowerCase().lastIndexOf("bearer"))}Bearer `;
  return {
    valid,
    quote: prefix[4] ?? null,
    rest: held.slice(prefix[0].length),
    head,
  };
}
// Inner assignment / CLI / Bearer quoted value inside an
// unquoted CLI / Bearer outer token (--api_key
// password='alpha …', Bearer x,--token "alpha …", Bearer
// x,Bearer "alpha …"): strip's assignment pattern runs before
// the CLI / Bearer patterns, so the inner quoted value hides
// whole however many spaces it contains, while an unquoted
// outer swallow would end at the first space inside it and
// preview the rest. When the outer token's first word carries
// such a context whose value quote has landed, the swallow
// switches to that quote's terminator (a token glued to its
// closing quote is the outer token's remainder and swallows
// too, re-arming the watch for a further glued context). The
// earliest assignment candidate governs: an earlier unquoted
// assignment value token consumes any later candidate inside
// it, exactly as strip's leftmost match does. A candidate
// context still arriving at the end of the rest (key / separator
// / scheme / quote fragment) compacts to that suffix instead of
// swallow-destroying it, so the quote landing in a later delta
// still resolves as the inner value opening. The switched-to
// quoted value itself nests only the contexts whose strip
// pattern runs before its own (assignment inside CLI, assignment
// / CLI inside Bearer, none inside assignment): a same-rank
// inner context is consumed by the outer match, not nested.
// Bearer context: bearer segment directly followed by space
// (my_bearer "alpha …"); a quote between segment and space
// ("bearer" "alpha …") is not a Bearer context to strip.
const BEARER_CONTEXT_RE = new RegExp(
  `^(?:${BEARER_CORE})\\s+${PREFIX_QUOTE}`);
const INNER_CORE_RE =
  /refresh|client|private|secret|access|auth|session|api|encryption|signing|webhook|passphrase|password|passwd|credential|token|bearer|pwd/gi;
const KEY_FRAGMENT_RE = new RegExp(
  `^(?:${KEY_OPEN})\\s*(?:[-=:>]\\s*)?$`);
const PARTIAL_KEYWORD_PREFIXES = new Set(KEYWORDS.flatMap((kw) =>
  [...kw].slice(0, -1).map((_, i) => kw.slice(0, i + 1))));
function innerQuotedAssignment(rest, outerKind = "bearer") {
  // Only contexts whose strip pattern runs before the outer
  // token's pattern switch: assignment inside a CLI token,
  // assignment / CLI / Bearer inside a Bearer token (the CLI
  // token's \S+ value absorbs a glued --flag / Bearer word, so
  // its quoted value shows; a Bearer token's charset does not).
  const allowed = outerKind === "cli" ? ["assign"]
    : outerKind === "assign" ? [] : ["assign", "cli", "bearer"];
  const tokenEnd = rest.search(/\s/);
  const token = tokenEnd < 0 ? rest : rest.slice(0, tokenEnd);
  if (tokenEnd < 0 && !/[=:'"`\\]/.test(rest)) {
    // No separator or quote yet: only a complete/partial key at
    // the token tail can still become an inner context. This
    // fast path keeps a long ordinary token's swallow linear
    // instead of re-scanning every keyword candidate per delta:
    // examine the last 128 chars, widening only for a long
    // complete compound key whose tail carries a keyword core.
    const tail =
      /[A-Za-z0-9_.-]+$/.exec(rest.slice(-128))?.[0] ?? "";
    if (!tail) return null;
    const wholeSegment = tail.length < 128 ||
      !/[A-Za-z0-9_.-]/.test(rest[rest.length - tail.length - 1] ?? "");
    const tailLower = tail.toLowerCase();
    INNER_CORE_RE.lastIndex = 0;
    const hasCore = INNER_CORE_RE.test(tail);
    if (hasCore && wholeSegment &&
        KEYWORDS.some((kw) => tailLower.includes(kw)) &&
        KEY_ALONE.test(tail)) {
      return { fragmentAt: rest.length - tail.length };
    }
    if (hasCore && !wholeSegment) {
      const rawSegment =
        /[A-Za-z0-9_.-]+$/.exec(rest.slice(-2048))?.[0] ?? "";
      if (KEYWORDS.some((kw) => rawSegment.toLowerCase().includes(kw)) &&
          KEY_ALONE.test(rawSegment)) {
        return { fragmentAt: rest.length - rawSegment.length };
      }
    }
    if (hasCore) {
      // A complete key segment behind junk glue (…token,
      // xxx….token, …tokenValue) whose separator has not landed:
      // the whole tail is not a key, but its last segment is,
      // and discarding it would lose the assignment context
      // before the separator/quote arrives. A hyphen segment
      // start is not such a segment: strip's lookbehind rejects
      // a key right after a hyphen, and retaining only the
      // segment would discard the long run before it
      // (x65-password) that makes the compound form fail too.
      INNER_CORE_RE.lastIndex = 0;
      let cm;
      while ((cm = INNER_CORE_RE.exec(tail)) !== null) {
        let seg = cm.index;
        while (seg > 0 && /[A-Za-z0-9]/.test(tail[seg - 1])) seg--;
        if (seg > 0 && /[_.]/.test(tail[seg - 1]) &&
            KEY_ALONE.test(tail.slice(seg))) {
          return { fragmentAt: rest.length - tail.length + seg };
        }
      }
    }
    let partial = false;
    for (let k = 1; k <= Math.min(24, tail.length) && !partial; k++) {
      if (!PARTIAL_KEYWORD_PREFIXES.has(tailLower.slice(-k))) continue;
      const before = tail[tail.length - k - 1];
      partial = before === undefined || /[_.-]/.test(before) ||
        /[A-Z]/.test(tail[tail.length - k]) ||
        (wholeSegment && tail.length - k <= 64);
    }
    return partial
      ? { fragmentAt: rest.length - tail.length, partial: true }
      : null;
  }
  const starts = new Map(); // at -> has a whole keyword core
  let m;
  INNER_CORE_RE.lastIndex = 0;
  while ((m = INNER_CORE_RE.exec(token)) !== null) {
    let at = m.index;
    while (at > 0 && /[A-Za-z0-9_.-]/.test(token[at - 1])) at--;
    starts.set(at, true);
    let p = at;
    while (p > 0 && /[-"'`\\]/.test(token[p - 1])) p--;
    if (p < at) starts.set(p, true);
    // Junk segment glue before the key (…token=, …dbPassword=,
    // …-token=): the walk above absorbs dots/underscores into
    // the candidate start, whose suffix then fails the key
    // grammar, while strip matches the key at its segment start
    // (its BEFORE lookbehind only excludes alnum / hyphen). Add
    // that segment start, with any flag/quote prefix, when strip
    // could match there — a glued alnum run past the prefix
    // bound (xxx…password=) stays prose, as strip reads it.
    let seg = m.index;
    while (seg > 0 && /[A-Za-z0-9]/.test(token[seg - 1])) seg--;
    let q = seg;
    while (q > 0 && /[-"'`\\]/.test(token[q - 1])) q--;
    if (q === 0 || !/[A-Za-z0-9-]/.test(token[q - 1])) {
      starts.set(q, true);
    }
    if (seg === 0 || !/[A-Za-z0-9-]/.test(token[seg - 1])) {
      starts.set(seg, true);
    }
    // Flag start inside the quote walk-back ('--"token" …):
    // the maximal walk-back is not a context start, the flag is.
    let flagAt = -1;
    for (let i = seg - 1; i >= q; i--) {
      if (token[i] === "-") { flagAt = i; break; }
    }
    if (flagAt >= q && /^[-"'`\\]*$/.test(token.slice(flagAt, seg)) &&
        (flagAt === 0 || !/[A-Za-z0-9-]/.test(token[flagAt - 1]))) {
      starts.set(flagAt, true);
    }
  }
  if (tokenEnd < 0) {
    // A keyword still arriving at the end of the token
    // (…,passwo awaiting rd='…): its segment start is a
    // fragment candidate even though no keyword core is whole.
    let at = token.length;
    while (at > 0 && /[A-Za-z0-9_.-]/.test(token[at - 1])) at--;
    if (at < token.length && !starts.has(at)) starts.set(at, false);
  }
  // A partial-keyword tail is the weakest candidate: the
  // trailing segment of a quoted value still arriving
  // (…token='b) also looks like a keyword prefix, and returning
  // it from an earlier junk candidate would compact away the
  // real assignment before its segment candidate is tried.
  // Defer it until every candidate has had its sep/fragment say.
  let partialFragment = null;
  for (const [at, hasCore] of [...starts].sort((a, b) => a[0] - b[0])) {
    const suffix = rest.slice(at);
    const head = suffix.slice(0, 2200);
    const contexts = [];
    if (allowed.includes("assign") && hasCore && /[=:]|->/.test(head)) {
      const sep = PREFIX_SEP_RE.exec(suffix);
      if (sep) contexts.push({ kind: "assign", match: sep, quote: sep[3] });
    }
    if (allowed.includes("cli") && hasCore &&
        suffix.startsWith("-") && /\s/.test(head)) {
      const cli = PREFIX_CLI_CLOSED_RE.exec(suffix);
      if (cli) contexts.push({ kind: "cli", match: cli, quote: cli[3] });
    }
    if (allowed.includes("bearer") && hasCore && /\s/.test(head)) {
      const bearer = BEARER_CONTEXT_RE.exec(suffix);
      if (bearer) {
        contexts.push({ kind: "bearer", match: bearer, quote: bearer[1] });
      }
    }
    for (const ctx of contexts) {
      if (ctx.quote) {
        return {
          quote: ctx.quote, kind: ctx.kind,
          contentStart: at + ctx.match[0].length, at,
        };
      }
      const rem = suffix.slice(ctx.match[0].length);
      if (rem === "" || isFragmentRest(rem)) return { fragmentAt: at };
      if (ctx.kind === "assign") {
        // Earliest candidate governs with an unquoted value: any
        // later candidate in this token is consumed by it, exactly
        // as strip's leftmost match does. Marked, so the watch
        // drops instead of resurrecting that later candidate when
        // the governing context is chunked away.
        return { governed: true };
      }
      // An unquoted CLI / Bearer value is the next token: the
      // unquoted swallow ends at the space before it and the
      // remainder resolves as ordinary text, so a later candidate
      // in this token (…--token,password="alpha …") may still
      // switch. Fall through to the fragment / partial checks.
    }
    if (hasCore && suffix.length <= 2200 &&
        /^[A-Za-z0-9_.\s"'`\\-]*$/.test(suffix) &&
        (KEY_FRAGMENT_RE.test(suffix) || KEY_BS_TAIL.test(suffix))) {
      return { fragmentAt: at };
    }
    if (tokenEnd < 0 && !/\s/.test(suffix)) {
      const rawSegment =
        /[A-Za-z0-9_.-]+$/.exec(suffix.slice(-128))?.[0] ?? "";
      const segment = rawSegment.toLowerCase();
      let partial = false;
      for (let k = 1; k <= Math.min(24, segment.length); k++) {
        if (!PARTIAL_KEYWORD_PREFIXES.has(segment.slice(-k))) continue;
        // The partial keyword must be able to complete into a
        // key: whole segment, after a separator/camel boundary,
        // or behind a glued prefix within the key bound.
        const before = rawSegment[rawSegment.length - k - 1];
        if (before === undefined || /[_.-]/.test(before) ||
            /[A-Z]/.test(rawSegment[rawSegment.length - k]) ||
            segment.length - k <= 64) { partial = true; break; }
      }
      if (partial && !partialFragment) {
        partialFragment = {
          fragmentAt: Math.max(at,
            rest.length - Math.min(segment.length, 2048)),
          partial: true,
        };
      }
    }
  }
  return partialFragment;
}
// Where does a quoted value (opening token `quote`, content
// from `start`) close? The first closing token ends it,
// exactly as strip's quoted grammar classifies it: plain /
// single-backtick values are escape-aware, a backtick run
// closes on a run at least as long, an escaped-quote
// delimiter closes on a closing-class backslash run (see
// escapedQuoted). -1 while still open.
function quotedValueEndAt(quote, content, start = 0) {
  const esc = /^(\\+)(["'`])$/.exec(quote);
  if (esc) {
    const n = esc[1].length;
    const q = esc[2];
    let i = start;
    while (i < content.length) {
      if (content[i] !== "\\") { i++; continue; }
      let j = i;
      while (j < content.length && content[j] === "\\") j++;
      if (content[j] !== q) { i = j + 1; continue; }
      const r = j - i;
      if (r < n ||
          (r > n && r % (2 * n + 2) === (2 * n + 1) % (2 * n + 2))) {
        i = j + 1; continue; // content / embedded quote
      }
      return i;
    }
    return -1;
  }
  if (/^`+$/.test(quote) && quote.length > 1) {
    let i = start;
    while (i < content.length) {
      if (content[i] !== "`") { i++; continue; }
      let j = i;
      while (j < content.length && content[j] === "`") j++;
      if (j - i >= quote.length) return i;
      i = j;
    }
    return -1;
  }
  const q = quote[quote.length - 1];
  for (let i = start; i < content.length; i++) {
    if (content[i] === "\\") { i++; continue; }
    if (content[i] === q) return i;
  }
  return -1;
}
// Does terminator candidate token `candidate` close a quoted
// value opened by `quote`? Same char and closing class: a plain
// quote closes on the plain char, an escaped delimiter on a
// closing-class run, a backtick run on a run at least as long.
// Anything else (different char, shorter / embedded run) is
// content inside that value.
function quoteClosesAt(quote, candidate) {
  if (!candidate) return false;
  const quoteBt = /^`+$/.test(quote);
  const candBt = /^`+$/.test(candidate);
  if (quoteBt || candBt) {
    return quoteBt && candBt && candidate.length >= quote.length ||
      quote === "`" && candBt;
  }
  const q = quote[quote.length - 1];
  if (candidate[candidate.length - 1] !== q) return false;
  const n = quote.length - 1;
  const r = candidate.length - 1;
  if (n === 0) return r === 0;
  return r >= n &&
    !(r > n && r % (2 * n + 2) === (2 * n + 1) % (2 * n + 2));
}
// Does `text` contain a terminator token for outer quote
// `quote`? Plain / single-backtick quotes are escape-aware, a
// backtick run terminates on a run at least as long, an escaped
// delimiter on a closing-class run.
function hasOuterTerminator(quote, text) {
  const esc = /^(\\+)(["'`])$/.exec(quote);
  if (esc) {
    const n = esc[1].length;
    const q = esc[2];
    let i = 0;
    while (i < text.length) {
      if (text[i] !== "\\") { i++; continue; }
      let j = i;
      while (j < text.length && text[j] === "\\") j++;
      if (text[j] === q &&
          quoteClosesAt(quote, text.slice(i, j + 1))) return true;
      i = j + 1;
    }
    return false;
  }
  if (/^`+$/.test(quote) && quote.length > 1) {
    let i = 0;
    while (i < text.length) {
      if (text[i] !== "`") { i++; continue; }
      let j = i;
      while (j < text.length && text[j] === "`") j++;
      if (j - i >= quote.length) return true;
      i = j;
    }
    return false;
  }
  const q = quote[quote.length - 1];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") { i++; continue; }
    if (text[i] === q) return true;
  }
  return false;
}
// Sequential inner context at a span terminator candidate: the
// content tail before the candidate, read as strip's earlier
// patterns read it. "pair:<kind>": the candidate opens an active inner
// assignment / CLI / Bearer quoted value (key + separator /
// flag + space + scheme / Bearer + space ending at the
// candidate, however glued the key is after junk), so it nests
// inside the outer span. "consumed": an earlier such context
// governs the candidate — it sits inside that context's
// unquoted value token or its still-open different-quote value
// — so strip's redaction of that value removes the candidate
// without nesting, and the next terminator closes the outer
// span. Only kinds whose strip pattern runs before the outer
// span's pattern are active (`kinds`: assignment inside CLI,
// assignment / CLI inside Bearer): a same-rank inner context is
// consumed by the outer match itself. The earliest governing
// context wins, exactly as strip's leftmost match does; a
// context whose value already ended before the candidate does
// not govern it, and a candidate that closes the governing
// quoted value is an ordinary terminator (the outer span, or
// the nested pair, closes there), not a consumed one.
// Closed-key grammar throughout: the separator / space has
// landed (tokens=, x65-password= are not contexts).
const SEP_GATE_RE = /[=:]|->/g;
const WS_GATE_RE = /\s/g;
function innerContextAtCandidate(tail, candidateQuote,
    kinds = "assign-cli", cache = null) {
  const starts = new Set();
  let m;
  // Dead-start watermark (see below): cores before it belong
  // to starts already examined and settled, so enumeration
  // begins there; walk-back still reads the full tail, so a
  // compound start before the watermark is recovered exact
  // and skipped, never truncated into a new start.
  INNER_CORE_RE.lastIndex = cache?.state
    ? Math.max(0, cache.state.deadBefore - cache.base) : 0;
  while ((m = INNER_CORE_RE.exec(tail)) !== null) {
    const floor = Math.max(0, m.index - 2048);
    let at = m.index;
    while (at > floor && /[A-Za-z0-9_.-]/.test(tail[at - 1])) at--;
    starts.add(at);
    let p = at;
    while (p > 0 && at - p < 64 && /[-"'`\\]/.test(tail[p - 1])) p--;
    if (p < at) starts.add(p);
    let seg = m.index;
    while (seg > floor && /[A-Za-z0-9]/.test(tail[seg - 1])) seg--;
    let q = seg;
    while (q > 0 && seg - q < 64 && /[-"'`\\]/.test(tail[q - 1])) q--;
    if (q === 0 || !/[A-Za-z0-9-]/.test(tail[q - 1])) starts.add(q);
    if (seg === 0 || !/[A-Za-z0-9-]/.test(tail[seg - 1])) starts.add(seg);
    let flagAt = -1;
    for (let i = seg - 1; i >= q; i--) {
      if (tail[i] === "-") { flagAt = i; break; }
    }
    if (flagAt >= q && /^[-"'`\\]*$/.test(tail.slice(flagAt, seg)) &&
        (flagAt === 0 || !/[A-Za-z0-9-]/.test(tail[flagAt - 1]))) {
      starts.add(flagAt);
    }
  }
  // Repeated inner pairs (password="abc" x500 inside a span)
  // must not rescan every earlier pair at every candidate:
  // a start whose context heads are complete (quote landed,
  // or a value token that cannot still become a scheme +
  // quote) and at which no other context kind can still
  // appear is cached by absolute
  // content offset, with each value's end offset, and later
  // candidates skip it in O(1) once its value has ended.
  // Head gates are regex searches from the start (separator
  // / whitespace inside the window), and heads parse on a
  // short slice first; a head that could still extend past
  // the slice reparses larger, keeping exact semantics for
  // long keys and padding.
  const base = cache ? cache.base : 0;
  const candidateAbs = base + tail.length;
  // Advance the watermark past starts this candidate has
  // examined and settled: every start before the governing
  // start (or every start, on a complete scan) whose head
  // window has fully landed (start + 2200 <= candidateAbs,
  // the gate bound above) is dead or context-free forever —
  // a later separator / space for it would sit beyond the
  // gate and never parse, and a parsed context that did not
  // govern here has ended or can never govern. The governing
  // start itself is never passed, so a long still-open inner
  // value keeps governing later candidates. Without this,
  // repeated assignment pairs rescanned the whole retained
  // tail at every pair boundary.
  const govern = (absAt, result) => {
    if (cache?.state) {
      cache.state.deadBefore = Math.max(cache.state.deadBefore,
        Math.min(absAt, candidateAbs - 2200));
    }
    return result;
  };
  const gateIn = (re, from, to) => {
    re.lastIndex = from;
    const m = re.exec(tail);
    return !!m && m.index < to;
  };
  const parseHead = (re, at, quoteGroup) => {
    for (const size of [128, 1024]) {
      if (at + size >= tail.length) break;
      const slice = tail.slice(at, at + size);
      const m = re.exec(slice);
      if (!m || m[0].length >= size) continue;
      if (m[quoteGroup]) return m;
      const rest = slice.slice(m[0].length);
      if (rest && !/^[\s"'`\\]/.test(rest) &&
          !/^[A-Za-z]{1,6}$/.test(rest)) return m;
    }
    return re.exec(tail.slice(at));
  };
  const headComplete = (ctx, restAt) => {
    if (ctx.quote) return true;
    if (restAt >= tail.length) return false;
    if (/[\s"'`\\]/.test(tail[restAt])) return false;
    let end = restAt;
    while (end < tail.length && !/\s/.test(tail[end])) end++;
    return end < tail.length ||
      !/^[A-Za-z]{1,6}$/.test(tail.slice(restAt, end));
  };
  for (const at of [...starts].sort((a, b) => a - b)) {
    const absAt = base + at;
    if (cache?.state && absAt < cache.state.deadBefore) continue;
    let contexts = cache?.map.get(absAt);
    const cached = contexts !== undefined;
    if (!cached) {
      const headEnd = Math.min(tail.length, at + 2200);
      contexts = [];
      if (kinds.includes("assign") && gateIn(SEP_GATE_RE, at, headEnd)) {
        const sep = parseHead(PREFIX_SEP_RE, at, 3);
        if (sep) {
          contexts.push({ kind: "assign",
            headEnd: base + at + sep[0].length,
            quote: sep[3] ?? null, valueEnd: null });
        }
      }
      if (kinds.includes("cli") && tail[at] === "-" &&
          gateIn(WS_GATE_RE, at, headEnd)) {
        const cli = parseHead(PREFIX_CLI_CLOSED_RE, at, 3);
        if (cli) {
          contexts.push({ kind: "cli",
            headEnd: base + at + cli[0].length,
            quote: cli[3] ?? null, valueEnd: null });
        }
      }
      if (kinds.includes("bearer") && gateIn(WS_GATE_RE, at, headEnd)) {
        const bearer = parseHead(BEARER_CONTEXT_RE, at, 1);
        if (bearer) {
          contexts.push({ kind: "bearer",
            headEnd: base + at + bearer[0].length,
            quote: bearer[1] ?? null, valueEnd: null });
        }
      }
    }
    for (const ctx of contexts) {
      // Head / value-end offsets are absolute content offsets,
      // so a cached context stays exact as the tail window
      // slides past it.
      const restAt = ctx.headEnd - base;
      if (ctx.valueEnd !== null && ctx.valueEnd < candidateAbs) {
        continue;
      }
      if (ctx.quote) {
        const end = quotedValueEndAt(ctx.quote, tail, restAt);
        if (end < 0) {
          return govern(absAt, quoteClosesAt(ctx.quote, candidateQuote)
            ? null : "consumed");
        }
        ctx.valueEnd = base + end;
      } else if (restAt >= tail.length) {
        return govern(absAt, `pair:${ctx.kind}`);
      } else {
        WS_GATE_RE.lastIndex = restAt;
        const ws = WS_GATE_RE.exec(tail);
        if (!ws) {
          if (ctx.kind !== "bearer") {
            // An unquoted assignment / CLI value token (\S+)
            // absorbs a glued candidate quote; a Bearer
            // token's charset excludes quotes, so a candidate
            // after it is ordinary.
            return govern(absAt, "consumed");
          }
        } else {
          ctx.valueEnd = base + ws.index;
        }
      }
    }
    if (cached) continue; // already settled; no re-cache decision
    // Cacheable once every parsed head is complete and no
    // unparsed kind can still appear at this start: a CLI
    // head must start with -, an assignment / Bearer head is
    // broken forever by a parsed quoted CLI / assignment
    // head at the same start (its separator / value quote
    // sits where that head would need its own), and a
    // complete head window settles every kind.
    const windowComplete = candidateAbs - absAt >= 2200;
    const hasKind = (kind) => contexts.some((ctx) => ctx.kind === kind);
    const cacheable = contexts.every(
        (ctx) => headComplete(ctx, ctx.headEnd - base)) &&
      (windowComplete ||
        ((!kinds.includes("assign") || hasKind("assign") ||
          contexts.some((ctx) => ctx.quote)) &&
         (!kinds.includes("cli") || hasKind("cli") ||
          tail[at] !== "-") &&
         (!kinds.includes("bearer") || hasKind("bearer") ||
          contexts.length > 0)));
    if (cache && !cached && cacheable) {
      if (cache.map.size > 4096) {
        const pruneBefore = cache.state?.deadBefore ?? base;
        for (const key of cache.map.keys()) {
          if (key < pruneBefore) cache.map.delete(key);
        }
        if (cache.map.size > 8192) cache.map.clear();
      }
      cache.map.set(absAt, contexts);
    }
  }
  if (cache?.state) {
    cache.state.deadBefore = Math.max(cache.state.deadBefore,
      candidateAbs - 2200);
  }
  return null;
}
// Opening-quote-only CLI key + space + scheme + quote token, with no
// closing key quote consumed: the quote token is ambiguous between
// closing key quote and value opening (see SECRET_PATTERNS span
// patterns). Groups: 1 key, 2 space, 3 scheme, 4 quote token. A
// scheme before the quote proves the value reading; without one,
// drain swallows ambiguously (below) once the tail crosses the cap.
const PREFIX_CLI_AMBIG_RE = new RegExp(
  `^(${FLAG}(?:\\s*${KEY_QUOTE_TOKEN}\\s*)?${KEY_CORE_OPEN})(\\s*)` +
  `${SCHEME_CAPTURE}${PREFIX_QUOTE}`);
// Assignment context immediately before a held tail: key + separator
// (+ scheme, + opening value quote), CLI flag + space, or Bearer +
// space. A secret value can itself look like a key
// (api_key=supersecretvalue9, Bearer passwordhash, api_key="api.key
// …"): the hold patterns above would hold that value as a new key
// and emit the assignment prefix alone, splitting the value from
// the context that makes it a secret. When the text before the held
// tail ends in an assignment context, the hold extends back to the
// start of that context, so prefix and value resolve together.
//
// The same split happens with a keyword word in the MIDDLE of a
// quoted value (api_key="alpha password bravo"): while the value is
// open the whole assignment is held, but once the closing quote
// lands the inner word parses as a fresh key + space + value tail,
// and the text before it ends inside the quoted value — not at the
// opening quote. So the context also matches an assignment whose
// quoted value is still open at the end of the prefix, content and
// all (the open-quote content patterns cannot cross the closing
// delimiter, so a value that already closed before the held tail
// does not extend). Bearer / scheme / CLI-space quoted values
// likewise (--api-key "alpha password …", Bearer "alpha …").
//
// And with a CLI space separator after a backtick-run or escaped
// quoted key (--``api_key`` passwordhash, --\"api_key\"
// passwordhash), the closing key delimiter + space + value itself
// parses as a quoted key, so the held tail starts INSIDE the
// closing delimiter and the prefix ends with a partial delimiter
// (one backtick of the run, or the backslash run awaiting its
// quote). That partial-delimiter CLI context extends too. When the
// value is itself quoted (--``api_key`` `passwordhash bravo`), the
// held tail instead starts at the separator space, so the prefix
// ends at the complete quoted key — or at the scheme word after it
// (--``api_key`` Bearer `passwordhash bravo`) — with no trailing
// space yet: the CLI context therefore allows the separator space
// and the scheme's trailing space to still be in the held tail.
//
// A governing value that already closed, or an unquoted value
// token still running, at the end of the prefix extends too:
// the held tail may be a further inner context glued after that
// value (Bearer ",token="beta … "--token "alpha …: strip's
// assignment + CLI redactions leave the outer Bearer quote
// unclosed, so splitting at --token releases what it hides), or
// a keyword candidate inside the unquoted token itself
// (authorization: ]OUTERSECRETVALUE--api_key …,
// --password [OUTERSECRETVALUE Bearer …: the governing token
// consumes the candidate, and emitting the prefix alone would
// strip it as a completed value and preview the remainder).
const OPEN_QUOTE = KEY_QUOTE;
const SCHEME_OPEN =
  `(?:(?:${["bearer", "basic", "digest", "token"].map(ci).join("|")})\\s*)?`;
const VALUE_HEAD =
  `(?:${KEY}${SEP}${SCHEME}` +
  `|${FLAG}${KEY_QUOTE}${KEY_CORE}${KEY_QUOTE}\\s+${SCHEME}` +
  `|(?:${BEARER_CORE})\\s+)`;
const VALUE_CONTEXT = new RegExp(
  `${BEFORE}(?:${KEY}${SEP}${SCHEME_OPEN}${OPEN_QUOTE}` +
  `|${FLAG}${KEY_QUOTE}${KEY_CORE}${KEY_QUOTE}\\s*${SCHEME_OPEN}${OPEN_QUOTE}` +
  `|(?:${BEARER_CORE})\\s+${OPEN_QUOTE}` +
  `|${VALUE_HEAD}(?:${QUOTED_OPEN(0)})` +
  `|${VALUE_HEAD}(?:(?:${QUOTED(4)})\\s*|\\S+)` +
  `|${FLAG}${KEY_QUOTE}${KEY_CORE}(?:\\s*\x60|\\s*\\\\+))$`);
const VALUE_CONTEXT_ANCHORED = new RegExp(
  `^${VALUE_CONTEXT.source.replaceAll("(?<![A-Za-z0-9-])", "")}`);

// The extension chain below walks back one governing context
// at a time, and every drain re-walks the same chain over the
// same prefixes as the buffer grows (a repeated
// Bearer ",token="…" "--token "…" unit chain made that
// quadratic in units, each step a VALUE_CONTEXT search over
// the whole prefix). The per-filter cache memoises each
// prefix's extension step and governing-context oracle; it
// lives and dies with the filter instance, is bounded, and
// only ever returns the exact match the regexes would find.
function extensionMatch(prefix, cache) {
  if (cache?.step.has(prefix)) return cache.step.get(prefix);
  // Fast path: the governing context ending at the prefix end
  // usually starts near it (the latest unit of a repeated
  // chain), while VALUE_CONTEXT searching from the start
  // re-tries every earlier unit on every drain. Test candidate
  // context starts in the last window, latest first, anchored
  // to the prefix end; extending to a later context first is
  // safe because the chain then continues from its start and
  // reaches the same governing start. No candidate match
  // (long quoted value, long compound key) falls back to the
  // full search below, cached per prefix either way.
  if (prefix.length >= 512) {
    const windowStart = Math.max(0, prefix.length - 512);
    const window = prefix.slice(windowStart);
    const starts = new Set();
    const wordRe = /[A-Za-z][A-Za-z0-9_.-]*/g;
    let wm;
    while ((wm = wordRe.exec(window)) !== null) {
      if (!STRIP_CORE.test(wm[0])) continue;
      let compound = wm.index;
      while (compound > 0 &&
          /[A-Za-z0-9_.-]/.test(window[compound - 1])) compound--;
      let segment = wm.index;
      while (segment > 0 && /[A-Za-z0-9]/.test(window[segment - 1])) {
        segment--;
      }
      for (const base of [compound, segment, wm.index]) {
        starts.add(windowStart + base);
        let at = base;
        while (at > 0 && /[-"'`\\]/.test(window[at - 1])) at--;
        starts.add(windowStart + at);
        let flagAt = -1;
        for (let i = base - 1; i >= at; i--) {
          if (window[i] === "-") { flagAt = i; break; }
        }
        if (flagAt >= at &&
            /^[-"'`\\]*$/.test(window.slice(flagAt, base))) {
          starts.add(windowStart + flagAt);
        }
      }
      const flag = /-{1,2}\s*$/.exec(window.slice(0, wm.index));
      if (flag) starts.add(windowStart + wm.index - flag[0].length);
    }
    const candidates = [...starts]
      .filter((at) => at < prefix.length &&
        !(at > 0 && /[A-Za-z0-9-]/.test(prefix[at - 1])))
      .sort((a, b) => b - a);
    let result = null;
    let tests = 0;
    for (const at of candidates) {
      if (++tests > 80) break;
      const suffix = prefix.slice(at);
      let anchored = cache?.anchored.get(suffix);
      if (anchored === undefined) {
        anchored = VALUE_CONTEXT_ANCHORED.test(suffix);
        if (cache) {
          if (cache.anchored.size > 8192) cache.anchored.clear();
          cache.anchored.set(suffix, anchored);
        }
      }
      if (anchored) {
        result = { index: at, 0: suffix };
        break;
      }
    }
    if (!result && tests <= 80) {
      for (const at of candidates) {
        if (++tests > 160) break;
        const suffix = prefix.slice(at);
        if (AMBIG_HOLDS_ANCHORED.some((re) => re.test(suffix))) {
          result = { index: at, 0: suffix };
          break;
        }
      }
    }
    if (result) {
      if (cache) {
        if (cache.step.size > 4096) cache.step.clear();
        cache.step.set(prefix, result);
      }
      return result;
    }
  }
  let m = VALUE_CONTEXT.exec(prefix);
  if (!m) {
    for (const re of AMBIG_HOLDS) {
      m = re.exec(prefix);
      if (m) break;
    }
  }
  const result = m ? { index: m.index, 0: m[0] } : null;
  if (cache) {
    if (cache.step.size > 4096) cache.step.clear();
    cache.step.set(prefix, result);
  }
  return result;
}
/** Earliest index in buf that must be held back, or buf.length. */
function holdFrom(buf, cache) {
  // Padding alone (whitespace / quotes / backticks) can start no
  // marker, keyword, flag or token shape: every hold pattern needs
  // a letter, digit, dash, backslash or bracket. Skip the suite.
  if (!/[A-Za-z0-9\-\\[]/.test(buf)) return buf.length;
  // Whole buffer is a flag + partial key: held from index 0 by the
  // flag-tail pattern alone. Skip the key suite, whose suffix
  // partitions backtrack on a long compound key still arriving
  // (apiKeyValueValue… camel/known-suffix ambiguity).
  if (FLAG_TAIL.test(buf)) return 0;
  // Repeated-Bearer run at the buffer start: held whole
  // (parity of the run decides consumption of what follows),
  // skipping the hold suite's per-token attempts on every delta.
  if (/^(?:bearer[ \t]+){2,}/i.test(buf)) return 0;
  // Trailing word: it may still grow into a compound key
  // (my + Bearer, db + Password, config. + api_key, aws_ +
  // secret), and emitting its prefix would invent a standalone
  // keyword context strip never saw (my|Bearer) or split a
  // segment keyword from its segment (a…a_bear|er). Hold the
  // word (its last 1024 chars past that bound: a longer glued
  // prefix cannot complete into a key, and the held tail still
  // keeps a following keyword glued to it). A buffer with no
  // keyword core, bracket or backslash can contain no other
  // hold shape, so the suite is skipped for ordinary prose.
  let trailStart = buf.length;
  while (trailStart > 0 && /[A-Za-z0-9_.-]/.test(buf[trailStart - 1])) {
    trailStart--;
  }
  const trailHold = trailStart < buf.length
    ? Math.max(trailStart, buf.length - 1024) : buf.length;
  if (trailStart < buf.length && !STRIP_CORE.test(buf) &&
      !/[[\\]/.test(buf)) {
    // Keep any flag / quote prefix glued to the word (-"a…,
    // --`` a…, -\ta…, "a…): it may still complete into a
    // quoted flag key.
    const prefix = /(?:-{1,2}\s*(?:`+\s*|["']\s*)?|["'`]+\s*)$/
      .exec(buf.slice(0, trailHold));
    return trailHold - (prefix ? prefix[0].length : 0);
  }
  let hold = trailHold;
  for (const re of UNTERMINATED) {
    const m = re.exec(buf);
    if (m) hold = Math.min(hold, m.index);
  }
  // Suffix that is a proper prefix of a keyword / the marker.
  // When the suffix is glued to a compound word (myBea…,
  // config.api_ke…), hold from the word start: holding only the
  // suffix splits my|Bearer and invents a standalone Bearer
  // context strip never saw. A word past the longest completable
  // compound-key prefix (~860 chars) cannot complete into a key,
  // so its suffix is not held at all.
  const lower = buf.toLowerCase();
  let wordStart = -1;
  for (const kw of [...KEYWORDS, MARKER.toLowerCase()]) {
    const max = Math.min(kw.length - 1, buf.length);
    for (let k = max; k > 0; k--) {
      if (lower.endsWith(kw.slice(0, k))) {
        let at = buf.length - k;
        if (at > 0 && /[A-Za-z0-9_.-]/.test(buf[at - 1])) {
          if (wordStart < 0) {
            wordStart = buf.length;
            while (wordStart > 0 &&
                /[A-Za-z0-9_.-]/.test(buf[wordStart - 1])) wordStart--;
          }
          if (buf.length - wordStart > 1024) {
            // Long compound word: the keyword segment after the
            // last separator still starts a context strip sees
            // (a…a_bearer "…", a…a_api_key=… — the segment
            // keyword is standalone to the Bearer / assignment
            // patterns), so hold from the segment start instead
            // of dropping the hold and splitting the segment.
            let seg = buf.length;
            while (seg > wordStart && !/[_.-]/.test(buf[seg - 1])) seg--;
            if (seg === wordStart || buf.length - seg > 1024) break;
            at = seg;
          } else {
            at = wordStart;
          }
        }
        hold = Math.min(hold, at);
        break;
      }
    }
  }
  // Extend the hold over an assignment context the held tail is the
  // value of (see VALUE_CONTEXT). Repeat for nested contexts
  // (Authorization: Bearer "…", --token Bearer …). An ambiguous
  // span context extends too: a keyword word inside the span
  // (--"api_key " Bearer "x" SECRETVALUE " visible) parses as a
  // fresh key tail, and emitting the prefix alone would strip it
  // as the closing-key reading and preview the secret as prose
  // once the closing token lands.
  while (hold > 0 && hold < buf.length) {
    const prefix = buf.slice(0, hold);
    let m = extensionMatch(prefix, cache);
    if (!m || m.index >= hold) {
      const at = sequentialGoverningStart(prefix, cache);
      if (at !== null) m = { index: at, 0: prefix.slice(at) };
    }
    if (!m || m.index >= hold) break;
    hold = m.index;
    // Repeated Bearer tokens: sequential consumption pairs them
    // (first consumes second as its token, third is fresh), so
    // the whole run's parity matters — jump to the run start in
    // one step instead of extending one token per regex pass
    // over the prefix (quadratic on a Bearer stream).
    if (/^bearer\b/i.test(m[0])) {
      const run = /(?<![A-Za-z0-9])(?:bearer\s+)+$/i
        .exec(buf.slice(0, hold));
      if (run) hold -= run[0].length;
    }
  }
  if (hold === buf.length) {
    // No held tail yet, but the buffer ends inside a sequential
    // governing context (--api_key `:{`abc␣): emitting it alone
    // would strip the value token and lose the unclosed quote
    // over whatever arrives next.
    const at = sequentialGoverningStart(buf, cache);
    if (at !== null) hold = at;
  }
  return hold;
}

/**
 * Stateful delta filter. push(delta) emits safe text via onToken;
 * a possible marker prefix / open marker span / possible secret tail
 * is held until it resolves. end() flushes what is safe.
 */
export function createPreviewFilter(onToken) {
  const holdCache = {
    step: new Map(), seq: new Map(), oracle: new Map(),
    anchored: new Map(),
  };
  let buf = "";
  let inMarker = false;
  let markerDepth = 0;
  let swallowing = false; // inside an over-cap secret token
  let swallowTerm = null; // terminator ending an over-cap quoted value
  // Over-cap backtick value: opening run length as a count (the run
  // may still be growing when the cap crosses), plus a partial
  // closing run's length — counts, so neither run is kept as text.
  let swallowBt = null; // { count, opening, pending }
  // Ambiguous quote token after an opening-quote-only key, swallowed
  // past the cap before its reading resolves: content is swallowed
  // as a quoted span (count/terminator above), but the first part is
  // retained (bounded) so that if no closing token ever lands, the
  // closing-key-quote reading can still emit its visible rest at
  // end() instead of losing it. A closing token discards the
  // retention. A different-char token is definite (no retention:
  // unclosed it swallows to end-of-text, as strip reads it).
  // `awaiting` is the phase before span content starts (the token
  // run may still be growing, or only whitespace has arrived).
  let ambiguous = null; // { retained, head }
  let awaiting = null; // { ws }
  // Designated inner pair inside an ambiguous/different-char span
  // swallow: a terminator at content start or right after a scheme
  // word opens the inner pair, the next terminator closes it, and
  // only a later terminator closes the span (--"api_key " Bearer
  // "x" SECRET ", --"api_key ```` ````x```` SECRET ````). Definite
  // quoted values (separator / closed key / Bearer) keep the
  // ordinary first-terminator grammar.
  let spanPairAware = false;
  // Opening-quote CLI span (--"api_key ` alpha `PAIR…): strip's
  // span pattern closes at the pair-opening token, gluing its
  // [redacted] to the pair content, and the later CLI pattern
  // then redacts that glued token whole — pair content hides
  // while the secret after the pair shows. The stream emulates
  // that sequential reparse: when such a span closes, a token
  // glued to the closing token is swallowed too. A bare-adjacent
  // span (--api_key` alpha `PAIR…) has no CLI reparse (no space
  // after the key), so its pair content shows, as strip reads it.
  let spanPostToken = false;
  // Outer token kind governing the glued remainder's inner
  // watch (see innerQuotedAssignment allowed kinds).
  let spanPostTokenKind = "cli";
  let postTokenPending = false;
  // Head quoted context still open around an inner context
  // (Bearer Bearer Bearer " alpha --token … / password="…):
  // strip's earlier patterns redact the inner value first, then
  // the head quoted context reparses over what follows and
  // hides it until its terminator. When the inner swallow
  // closes, swallow on to that terminator (pendingPostInner is
  // the terminator token; innerSwallow marks the swallow whose
  // close triggers it).
  let pendingPostInner = null;
  let innerSwallow = false;
  // Ambiguous separator-start span over the cap (-apikey":"":
  // NEEDLE…): the assignment reparse's inner value swallows
  // first, then the span token reparses unclosed over the
  // remainder. Retention must survive the inner close until
  // the span terminator resolves it — no terminator ever
  // arriving means the closing-key reading shows the
  // remainder, reconstructed from the retained content
  // (inner closing token included).
  let ambiguousPostInner = false;
  let ambiguousInPostInner = false;
  let postInnerRetainedToken = null;
  // Unquoted CLI / Bearer token swallow: the token may yet carry
  // an inner assignment quoted value further along
  // (--api_key aaaa…,password='alpha …'), whose quote opening
  // switches the swallow to the inner terminator (see
  // innerQuotedAssignment). The glued remainder after an inner
  // value (or an ambiguous span) closes is such a token too, so
  // postTokenPending re-arms this watch for it recursively.
  let swallowInnerWatch = false;
  let swallowInnerWatchKind = "bearer";
  // Inner fragment retained from a CLI outer token: if it
  // resolves as a CLI / Bearer head instead of an assignment,
  // that head was absorbed by the outer token and its quoted
  // value shows, so drain drops the head before resolving the
  // remainder as ordinary text.
  let pendingFragmentOuterKind = null;
  let spanDesignatedStart = false;
  // Scheme + quoted pair nesting inside this span (strip's
  // pair-span grammar): designated spans nest it anywhere, and
  // so does the separator-start span after its inner value
  // swallows (-apikey":"": Bearer "…" NEEDLEONE" …), even
  // though its content already started. Definite quoted values
  // do not: a scheme pair inside them is ordinary content.
  let spanSchemePair = false;
  // Strip's pair-span grammar nests ONE designated pair
  // (content-start pair, or scheme word + pair, a --token /
  // --bearer head included as that scheme pair): after it,
  // the next terminator closes the span, however scheme-like
  // the word before it is. Inner assignment pairs are an
  // earlier strip pattern and repeat without consuming this
  // allowance; a non-scheme CLI pair inside a pair span is
  // not a designated pair at all and closes the span at its
  // opening token (its content then resolves as ordinary
  // text, glued-token reparse included).
  let spanPairUsed = false;
  // The pending post-inner span is that separator-start span,
  // so enterPostInner arms scheme-pair nesting for it.
  let postInnerSchemePair = false;
  // The separator-start span also carries the glued-token
  // CLI reparse arm (spanPostToken) for ITS closing token,
  // not the inner value's: the inner swallow runs with the
  // arm off, enterPostInner restores it when the outer head
  // had the spaced opening-quote form strip reparses.
  let postInnerPostToken = false;
  // Inner context kinds that nest inside this span, by strip
  // pattern rank (see innerContextAtCandidate).
  let spanInnerKinds = "assign-cli";
  let spanPairDepth = 0;
  let spanContentStarted = false;
  // Content tail retained for the sequential inner-context read
  // at a terminator candidate (see innerContextAtCandidate): a
  // governing inner context can start far before the candidate
  // (long compound key, long different-quote value), so the
  // last 8192 chars are kept, as a segment list compacted only
  // past twice that, never copied per delta.
  let spanTailParts = [];
  let spanTailLength = 0;
  // Absolute span-content offset of noted content, and the
  // inner-context cache keyed by it (see
  // innerContextAtCandidate).
  let spanContentLength = 0;
  let spanContextState = { map: new Map(), deadBefore: 0 };
  // Parity of the backslash run at the end of the content noted
  // so far: a definite single-backtick value reads \` as embedded
  // content (its strip grammar is escape-aware), so btScan must
  // know whether a candidate run is escaped, even when the
  // backslashes arrived in an earlier delta.
  let spanBsParity = 0;
  // Separator-start quoted content whose assignment-reparse
  // value token had not ended when the swallow started: if no
  // whitespace ends that token before the closing quote, the
  // token crosses it and the quote reparses unclosed (see the
  // alt parse in drain). `spanAltPostSkip` is the content
  // offset where that token starts.
  let spanAltPostQuote = null;
  let spanAltPostSkip = 0;
  let spanAltPostKind = "cli";
  const resetSpanPair = (aware, designatedStart = aware,
      innerKinds = "assign-cli", schemePair = designatedStart) => {
    spanPairAware = aware;
    spanDesignatedStart = designatedStart;
    spanSchemePair = schemePair;
    spanPairUsed = false;
    spanInnerKinds = innerKinds === true ? "assign-cli"
      : innerKinds === false ? "" : innerKinds;
    spanPairDepth = 0;
    spanContentStarted = false;
    spanTailParts = [];
    spanTailLength = 0;
    spanContentLength = 0;
    spanContextState = { map: new Map(), deadBefore: 0 };
    spanBsParity = 0;
    spanAltPostQuote = null;
    spanAltPostSkip = 0;
  };
  // Nesting kinds inside a quoted value of the given context
  // kind: only strip patterns earlier than its own nest.
  const spanKindsFor = (kind) =>
    kind === "assign" || kind === "sep" ? ""
      : kind === "cli" ? "assign" : "assign-cli";
  const noteSpanContent = (text) => {
    if (!text) return;
    if (spanAltPostQuote) {
      const afterSkip = text.slice(spanAltPostSkip);
      spanAltPostSkip = Math.max(0, spanAltPostSkip - text.length);
      if (/\s/.test(afterSkip)) spanAltPostQuote = null;
    }
    if (/\S/.test(text)) spanContentStarted = true;
    spanContentLength += text.length;
    spanTailParts.push(text);
    spanTailLength += text.length;
    if (spanTailLength > 9216 || spanTailParts.length > 512) {
      const joined = spanTailParts.join("").slice(-8192);
      spanTailParts = [joined];
      spanTailLength = joined.length;
    }
    const trailing = /\\+$/.exec(text);
    spanBsParity = trailing
      ? (trailing[0].length === text.length
        ? spanBsParity ^ (trailing[0].length % 2)
        : trailing[0].length % 2)
      : 0;
  };
  const bsParityBefore = (before) => {
    const trailing = /\\+$/.exec(before);
    if (!trailing) return before ? 0 : spanBsParity;
    return trailing[0].length === before.length
      ? spanBsParity ^ (trailing[0].length % 2)
      : trailing[0].length % 2;
  };
  // How does a terminator after `before` (content since the
  // last scan segment) read sequentially? "pair": a designated
  // inner pair or an active inner assignment / CLI quoted value
  // opens here and nests. "consumed": an earlier inner context
  // governs the candidate (see innerContextAtCandidate), so it
  // is removed by that context's redaction without nesting.
  // Null: an ordinary terminator. A designated pair token is
  // exactly the outer level: a higher-level token is
  // closing-class in strip's span grammar and closes the span
  // (its glued pair content then shows, or swallows as the
  // CLI-reparse token after a spaced head), it does not nest.
  // An inner-context pair nests at any level, because strip's
  // earlier patterns redact that pair first.
  const spanPairOpening = (before, exact = true, candidateQuote) => {
    if (!spanPairAware) return null;
    const rawTailLong =
      (spanTailParts.join("") + before).slice(-8192);
    const rawTail = rawTailLong.slice(-96);
    const pairSpan = spanDesignatedStart || spanSchemePair;
    if (spanInnerKinds) {
      const tailText = rawTailLong.replace(/\\+$/, "");
      const ctx = innerContextAtCandidate(tailText, candidateQuote,
        spanInnerKinds, {
          base: spanContentLength + before.length - tailText.length,
          map: spanContextState.map,
          state: spanContextState,
        });
      if (ctx === "consumed") return ctx;
      if (ctx) {
        const kind = ctx.slice("pair:".length);
        // Assignment pairs repeat (earlier strip pattern) and
        // never consume the designated-pair allowance. CLI /
        // Bearer pairs nest freely inside a definite quoted
        // value, but inside a pair span only as the one
        // designated scheme pair: a --token / --bearer head
        // ending at the candidate, exact token, allowance
        // unused. Any other CLI head falls through — a scheme
        // word after it (--password Bearer "…") is still the
        // designated pair, and without one the candidate
        // closes the span.
        if (kind === "assign" || !pairSpan) return "pair";
        if (exact && spanPairDepth === 0 && !spanPairUsed &&
            /(?:^|[^\w-])-{1,2}\s*["'`\\]*(?:token|bearer|basic|digest)["'`]?\s+$/i
              .test(rawTail)) {
          spanPairUsed = true;
          return "pair";
        }
      }
    }
    if (exact && spanPairDepth === 0 && !spanPairUsed) {
      if (spanDesignatedStart && !spanContentStarted &&
          !/\S/.test(before)) {
        spanPairUsed = true;
        return "pair";
      }
      // Scheme word directly before the token, at a word
      // boundary exactly as strip's pair-span \b reads it
      // (…: Bearer "…", …:Bearer "…" alike).
      if (pairSpan &&
          /(?:^|[^\w])(?:bearer|basic|digest|token)\s+$/i
            .test(rawTail)) {
        spanPairUsed = true;
        return "pair";
      }
    }
    if (!spanInnerKinds) return null;
    const tail = rawTail.replace(/\\+$/, "");
    // Inner definite context starter (password=, --api_key ,
    // api_key=Bearer , --"api_key ): strip's earlier patterns
    // redact that inner quoted pair first, so its opening
    // terminator is content of the outer span, not its close
    // (Bearer " password="bravo …" " visible hides the secret).
    const m = new RegExp(
      "(?:^|[\\s\"'`{(\\[])(?:-{1,2}\\s*[\"'`\\\\]*" +
      "([A-Za-z][\\w.-]*)[\"'`]?\\s+" +
      "(?:(?:bearer|basic|digest|token)\\s+)?" +
      "|[\"'`\\\\]*([A-Za-z][\\w.-]*)[\"'`]?" +
      "\\s*(?:=>|->|:=|==|::|[:=])\\s*" +
      "(?:(?:bearer|basic|digest|token)\\s+)?)$", "i").exec(tail);
    if (!m) return null;
    // The CLI branch nests only where CLI contexts are active,
    // the assignment branch only where assignment contexts are.
    if (m[1] !== undefined && !spanInnerKinds.includes("cli")) return null;
    if (m[2] !== undefined && !spanInnerKinds.includes("assign")) {
      return null;
    }
    if (!KEY_CORE_RE.test(m[1] ?? m[2])) return null;
    if (m[1] !== undefined && pairSpan) {
      // CLI starter inside a pair span: designated scheme
      // pair only, as above (a scheme word after the key was
      // already handled by the scheme branch).
      if (!exact || spanPairDepth !== 0 || spanPairUsed ||
          !/^(?:token|bearer|basic|digest)$/i.test(m[1])) return null;
      spanPairUsed = true;
    }
    return "pair";
  };
  // Terminator candidate inside a pair-aware span: an inner
  // pair opening (designated / inner-context starter) nests, a
  // governed candidate is consumed by the earlier inner context
  // without changing depth (it is content of that context's
  // value, not a pair boundary), any other terminator while
  // nested closes that pair, and a terminator at depth 0 closes
  // the span. Depth, not a toggle: a pair can contain an inner
  // assignment pair (" password="bravo …" " …).
  const spanPairCandidate = (before, exact = true, candidateQuote) => {
    const opening = spanPairOpening(before, exact, candidateQuote);
    if (opening === "pair") { spanPairDepth++; return true; }
    if (opening === "consumed") return true;
    if (spanPairDepth > 0) { spanPairDepth--; return true; }
    return false;
  };
  // Parity of a fragment backslash run that compaction truncated:
  // further backslashes are counted by parity only until the run
  // ends, so the delimiter level that finally lands is the parity
  // level (0 or 1) regardless of chunking — a truncated run left in
  // the buffer would regrow to a chunk-dependent length whose level
  // misreads embedded quotes in the value that follows.
  let pendingBsParity = null;
  // A padding run (whitespace on a held tail, or a flag's backtick
  // key-quote run) already collapsed past 64 chars: further slices
  // of the same padding are counted away without re-running the
  // hold suite on a regrowing buffer each delta. Cleared by any
  // slice that is not that padding.
  let paddingCollapsed = null; // "ws" | "bt"
  const emit = (t) => { if (t) { try { onToken(stripPreviewSecrets(t)); } catch { /* preview only */ } } };
  const retainAmbiguous = (text) => {
    if (!ambiguous || !text) return;
    if (ambiguous.retained.length < 8192) {
      ambiguous.retained = (ambiguous.retained + text).slice(0, 8192);
    }
  };
  // A swallow closing discards the retention — unless it is
  // the inner assignment value of an ambiguous separator-start
  // span, whose span terminator has yet to resolve it.
  const clearAmbiguousOnClose = () => {
    if (ambiguousPostInner) return;
    ambiguous = null;
    ambiguousInPostInner = false;
  };
  // End of stream inside an ambiguous swallow with no closing
  // token: the closing-key-quote reading governs, exactly as strip
  // reads the whole text. Reconstruct that reading over the
  // retained content and return what follows the redacted value
  // (the visible rest); the caller drains it as ordinary text.
  // The reconstruction head must carry the ORIGINAL outer token —
  // its char, backslash level / backtick run and spacing — not a
  // plain quote: substituting a plain closing quote flips the
  // parity of an even-level designated pair token in the retained
  // content (\\"PAIR…\\" after a \\" outer token), so strip
  // reparsed the pair opening as a plain span terminator and the
  // pair content previewed whole while strip hid it. When the
  // reconstructed text redacts nothing (content glued to the
  // token with no space separator: --api_key\"alpha …), strip
  // shows the retained content whole, so it is returned as-is.
  function ambiguousSuffix() {
    const retained = ambiguous.retained;
    let head = ambiguous.head ?? '--"api_key"';
    // A backtick token still growing when the cap crossed is kept
    // as a count; the head run must match its final length (capped
    // past the retention bound, where no retained run can reach).
    if (swallowBt?.count && head.endsWith("`")) {
      head = head.replace(/`+$/,
        "`".repeat(Math.min(swallowBt.count, 16384)));
    }
    ambiguous = null;
    ambiguousPostInner = false;
    ambiguousInPostInner = false;
    postInnerSchemePair = false;
    postInnerPostToken = false;
    postInnerRetainedToken = null;
    awaiting = null;
    swallowBt = null;
    swallowTerm = null;
    swallowing = false;
    spanPostToken = false;
    pendingPostInner = null;
    innerSwallow = false;
    resetSpanPair(true, false);
    const stripped = stripPreviewSecrets(head + retained);
    const at = stripped.indexOf("[redacted]");
    return at >= 0 ? stripped.slice(at + "[redacted]".length) : retained;
  }
  // Awaiting-content phase of a span swallow: the token run may
  // still be growing and only whitespace may have arrived. True
  // when drain should continue into the swallow scan, false while
  // content has not started. Content starting with a quote token
  // is span content (a designated inner pair), not proof of the
  // closing-key reading — a closing token after the secret is
  // what distinguishes the readings, and the pair-aware scan
  // below tracks it.
  function awaitingScan(final) {
    if (swallowBt?.opening) {
      if (!buf) {
        if (final) {
          buf = ambiguous ? ambiguousSuffix() : "";
          if (!ambiguous) { swallowing = false; awaiting = null; }
          return true;
        }
        return false;
      }
      const run = /^`+/.exec(buf);
      if (run) {
        swallowBt.count += run[0].length;
        buf = buf.slice(run[0].length);
        if (!buf) {
          if (final) {
            buf = ambiguous ? ambiguousSuffix() : "";
            if (!ambiguous) { swallowing = false; awaiting = null; }
            return true;
          }
          return false;
        }
      }
      swallowBt.opening = false;
    }
    const m = /^(\s*)(\S[\s\S]*)?$/.exec(buf);
    if (!m[2]) {
      awaiting.ws = awaiting.ws || buf.length > 0;
      buf = "";
      if (final) {
        buf = ambiguous ? ambiguousSuffix() : "";
        if (!ambiguous) { swallowing = false; awaiting = null; }
        return true;
      }
      return false;
    }
    const ws = awaiting.ws || m[1].length > 0;
    awaiting = null;
    buf = (ws ? " " : "") + m[2];
    return true;
  }
  // Scan buf for the end of an over-cap quoted value. Returns the
  // index just past the closing terminator, -1 if the whole buffer
  // is still inside the value, or -2 if a trailing fragment (partial
  // terminator / backslash run) must be kept for the next delta, in
  // which case buf is trimmed to that fragment.
  function swallowScan() {
    const term = swallowTerm;
    const escaped = /^\\+(["'`])$/.exec(term);
    if (escaped) {
      // Escaped-quote delimiter: n backslashes + quote. A run of R
      // backslashes before the quote closes when R ≡ n (mod 2n+2)
      // (escaped backslashes before the close included: R=5, n=1),
      // is an embedded quote when R ≡ 2n+1 (mod 2n+2), and any other
      // run of at least n is treated as the close; a shorter run is
      // a plain quote inside the content.
      const n = term.length - 1;
      const q = escaped[1];
      let i = 0;
      while (i < buf.length) {
        if (buf[i] !== "\\") { i++; continue; }
        let j = i;
        while (j < buf.length && buf[j] === "\\") j++;
        if (j >= buf.length) {
          // Trailing run awaiting its quote: keep only an equivalent
          // length — same class mod 2n+2, and at least n when the run
          // already reached n, so the close/embedded classification
          // survives further additions — bounding the buffer on an
          // endless backslash stream.
          const r = j - i;
          const period = 2 * n + 2;
          let keep = ((r - 1) % period) + 1;
          if (r >= n && keep < n) keep += period;
          buf = "\\".repeat(r < n ? r : keep);
          return -2;
        }
        if (buf[j] !== q) { i = j + 1; continue; }
        const r = j - i;
        if (r < n || (r > n && r % (2 * n + 2) === (2 * n + 1) % (2 * n + 2))) {
          i = j + 1; continue; // content / embedded quote
        }
        return j + 1;
      }
      return -1;
    }
    // Plain quote: backslash escapes the next character (\\ is an
    // escaped backslash, \" embedded), so the first unescaped
    // terminator closes.
    let i = 0;
    while (i < buf.length) {
      if (buf[i] === "\\") {
        if (i + 1 >= buf.length) { buf = buf.slice(i); return -2; }
        i += 2; continue;
      }
      if (buf[i] === term) return i + 1;
      i++;
    }
    return -1;
  }
  // Pair-aware scan inside an ambiguous/different-char span with
  // a plain or escaped terminator (see spanPairAware). Consumes
  // buf segments as it goes, retaining them for the ambiguous
  // reconstruction. Returns true when the span closed and buf
  // holds what follows it, false while still inside (buf trimmed
  // to a trailing fragment that must be kept for the next delta).
  function spanTermScan() {
    const term = swallowTerm;
    const escaped = /^\\+(["'`])$/.exec(term);
    for (;;) {
      if (escaped) {
        const n = term.length - 1;
        const q = escaped[1];
        let i = 0;
        let candidate = -1;
        while (i < buf.length) {
          if (buf[i] !== "\\") { i++; continue; }
          let j = i;
          while (j < buf.length && buf[j] === "\\") j++;
          if (j >= buf.length) {
            const before = buf.slice(0, i);
            retainAmbiguous(before);
            noteSpanContent(before);
            const r = j - i;
            const period = 2 * n + 2;
            let keep = ((r - 1) % period) + 1;
            if (r >= n && keep < n) keep += period;
            buf = "\\".repeat(r < n ? r : keep);
            return false;
          }
          if (buf[j] !== q) { i = j + 1; continue; }
          const r = j - i;
          if (r < n ||
              (r > n && r % (2 * n + 2) === (2 * n + 1) % (2 * n + 2))) {
            i = j + 1; continue; // content / embedded quote
          }
          candidate = j;
          break;
        }
        if (candidate < 0) {
          retainAmbiguous(buf);
          noteSpanContent(buf);
          buf = "";
          return false;
        }
        // Content ahead of the delimiter run (the run starts
        // where the backslashes before the quote begin):
        let runStart = candidate;
        while (runStart > 0 && buf[runStart - 1] === "\\") runStart--;
        const contentBefore = buf.slice(0, runStart);
        if (spanPairCandidate(contentBefore, candidate - runStart === n,
            buf.slice(runStart, candidate + 1))) {
          const segment = buf.slice(0, candidate + 1);
          retainAmbiguous(segment);
          noteSpanContent(segment);
          buf = buf.slice(candidate + 1);
          continue;
        }
        retainAmbiguous(contentBefore);
        noteSpanContent(contentBefore);
        buf = buf.slice(candidate + 1);
        return true;
      }
      let i = 0;
      let candidate = -1;
      while (i < buf.length) {
        if (buf[i] === "\\") {
          if (i + 1 >= buf.length) {
            const before = buf.slice(0, i);
            retainAmbiguous(before);
            noteSpanContent(before);
            buf = buf.slice(i);
            return false;
          }
          i += 2; continue;
        }
        if (buf[i] === term) { candidate = i; break; }
        i++;
      }
      if (candidate < 0) {
        retainAmbiguous(buf);
        noteSpanContent(buf);
        buf = "";
        return false;
      }
      const before = buf.slice(0, candidate);
      if (spanPairCandidate(before, true, term)) {
        const segment = buf.slice(0, candidate + 1);
        retainAmbiguous(segment);
        noteSpanContent(segment);
        buf = buf.slice(candidate + 1);
        continue;
      }
      retainAmbiguous(before);
      noteSpanContent(before);
      buf = buf.slice(candidate + 1);
      return true;
    }
  }
  // Scan buf inside an over-cap backtick value. The opening run may
  // still be growing (count extends until a non-backtick lands);
  // content closes on a run at least as long as the opening run, a
  // shorter run is content. Returns true when the value closed and
  // buf holds what follows it, false while still inside.
  function btScan() {
    const st = swallowBt;
    if (!buf) return false;
    if (st.opening) {
      const m = /^`+/.exec(buf);
      if (m) {
        st.count += m[0].length;
        buf = buf.slice(m[0].length);
        if (!buf) return false;
      }
      st.opening = false;
    }
    if (st.pending) {
      const m = /^`+/.exec(buf);
      if (m) {
        retainAmbiguous(m[0]);
        st.pending += m[0].length;
        buf = buf.slice(m[0].length);
        if (!buf) return false;
      }
      // The pending run has ended: decide it now. A shorter run
      // was content; a run at least the opening length is a pair
      // opening/closing (pair-aware spans) or the span closing.
      const run = st.pending;
      st.pending = 0;
      const pendingEscaped = st.pendingEscaped;
      st.pendingEscaped = false;
      if (run < st.count) {
        noteSpanContent("`".repeat(run));
      } else if (spanPairCandidate("", true, "`".repeat(run))) {
        noteSpanContent("`".repeat(run));
      } else if (!spanDesignatedStart && st.count === 1 && pendingEscaped) {
        // Definite single-backtick value: \` is embedded content;
        // a longer escaped run closes on its second backtick.
        if (run === 1) {
          noteSpanContent("`");
        } else {
          buf = "`".repeat(run - 2) + buf;
          swallowBt = null;
          return true;
        }
      } else {
        buf = "`".repeat(run - st.count) + buf;
        swallowBt = null;
        return true;
      }
    }
    for (;;) {
      let i = 0;
      let candidate = -1;
      let runEnd = -1;
      while (i < buf.length) {
        if (buf[i] !== "`") { i++; continue; }
        let j = i;
        while (j < buf.length && buf[j] === "`") j++;
        if (j >= buf.length) {
          // Run may still grow: hold it as pending, however long
          // it already is, so a pair/closing decision waits for
          // the run to end.
          retainAmbiguous(buf);
          st.pendingEscaped = bsParityBefore(buf.slice(0, i)) === 1;
          noteSpanContent(buf.slice(0, i));
          st.pending = j - i;
          buf = "";
          return false;
        }
        if (j - i >= st.count) { candidate = i; runEnd = j; break; }
        i = j;
      }
      if (candidate < 0) {
        retainAmbiguous(buf);
        noteSpanContent(buf);
        buf = "";
        return false;
      }
      const before = buf.slice(0, candidate);
      if (spanPairCandidate(before, true,
          "`".repeat(runEnd - candidate))) {
        const segment = buf.slice(0, runEnd);
        retainAmbiguous(segment);
        noteSpanContent(segment);
        buf = buf.slice(runEnd);
        if (!buf) return false;
        continue;
      }
      const runLength = runEnd - candidate;
      if (!spanDesignatedStart && st.count === 1 && bsParityBefore(before) === 1) {
        // Definite single-backtick value: \` is embedded content,
        // a longer escaped run closes on its second backtick.
        if (runLength === 1) {
          const segment = buf.slice(0, runEnd);
          retainAmbiguous(segment);
          noteSpanContent(segment);
          buf = buf.slice(runEnd);
          if (!buf) return false;
          continue;
        }
        retainAmbiguous(before);
        noteSpanContent(before);
        buf = "`".repeat(runLength - 2) + buf.slice(runEnd);
        swallowBt = null;
        return true;
      }
      retainAmbiguous(before);
      noteSpanContent(before);
      buf = "`".repeat(runLength - st.count) + buf.slice(runEnd);
      swallowBt = null;
      return true;
    }
  }
  // Span just closed with a separator-start reparse check still
  // pending: the assignment value token crossed the closing
  // quote, so the glued token swallows and then the quote
  // reparses unclosed over what follows.
  function decideSpanAltPost() {
    if (!spanAltPostQuote) return;
    pendingPostInner = spanAltPostQuote;
    innerSwallow = true;
    spanPostToken = true;
    spanPostTokenKind = spanAltPostKind;
    spanAltPostQuote = null;
  }
  // Inner swallow closed: if a head quoted context is still
  // open around it, swallow on to its terminator.
  function enterPostInner() {
    if (!pendingPostInner || !innerSwallow) return false;
    const term = pendingPostInner;
    pendingPostInner = null;
    innerSwallow = false;
    if (ambiguousPostInner) {
      if (postInnerRetainedToken) {
        retainAmbiguous(postInnerRetainedToken);
        postInnerRetainedToken = null;
      }
      ambiguousPostInner = false;
      ambiguousInPostInner = true;
    }
    resetSpanPair(true, false, "assign-cli", postInnerSchemePair);
    postInnerSchemePair = false;
    if (postInnerPostToken) {
      spanPostToken = true;
      spanPostTokenKind = "cli";
      postInnerPostToken = false;
    }
    if (/^`+$/.test(term)) {
      swallowBt = { count: term.length, opening: false, pending: 0 };
    } else {
      swallowTerm = term;
    }
    swallowing = true;
    return true;
  }
  function drain(final) {
    for (;;) {
      if (pendingFragmentOuterKind && !swallowing && !postTokenPending) {
        // Retained inner fragment from a CLI outer token (see
        // pendingFragmentOuterKind): a CLI / Bearer head here
        // was absorbed by that token, so drop the head and
        // resolve the remainder as ordinary text; an assignment
        // separator resolves it as the inner assignment instead.
        const cliHead =
          /^([^A-Za-z0-9-]*)(-{1,2}\s*(?:["'`\\]*[A-Za-z][A-Za-z0-9_.-]*["'`]?))(\s+)([\s\S]*)$/
            .exec(buf);
        const bearerHead = cliHead ? null :
          /^([^A-Za-z0-9-]*)([A-Za-z][A-Za-z0-9_.-]*)(\s+)([\s\S]*)$/
            .exec(buf);
        const head = cliHead ??
          (bearerHead && /(?:^|[_.-])bearer$/i.test(bearerHead[2])
            ? bearerHead : null);
        if (head && head[4]) {
          pendingFragmentOuterKind = null;
          if (!/^(?:=|:|->)/.test(head[4])) {
            buf = head[1] + head[3] + head[4];
          }
          continue;
        }
        if (head && final) {
          pendingFragmentOuterKind = null;
          buf = head[1] + head[3];
          continue;
        }
        if (!head && /\s/.test(buf)) pendingFragmentOuterKind = null;
      }
      if (postTokenPending) {
        // Span closed at a delta boundary: a token glued to the
        // closing token (next delta starts non-whitespace) is
        // the CLI-reparse token and swallows; whitespace means
        // the visible rest is ordinary prose.
        if (!buf) {
          if (final) postTokenPending = false;
          return;
        }
        postTokenPending = false;
        if (!/\s/.test(buf[0])) {
          // The glued remainder swallows as an unquoted token,
          // so it re-arms the inner watch: a further inner
          // assignment quoted value glued after the first inner
          // value's closing quote (…,token='beta …') switches
          // the swallow to its terminator instead of ending at
          // the first space inside it, and that value's own
          // glued remainder re-arms again (third, fourth, …).
          // Plain glued / unquoted remainders find no inner
          // quote and swallow to whitespace exactly as before.
          swallowInnerWatch = true;
          swallowInnerWatchKind = spanPostTokenKind;
          swallowing = true;
          continue;
        }
        if (enterPostInner()) continue;
      }
      if (swallowing) {
        if (awaiting) {
          if (!awaitingScan(final)) return;
          continue;
        }
        if (swallowBt) {
          if (!btScan()) {
            if (final && ambiguous) { buf = ambiguousSuffix(); continue; }
            return;
          }
          clearAmbiguousOnClose();
          swallowing = false;
          decideSpanAltPost();
          postTokenPending = spanPostToken;
          spanPostToken = false;
          resetSpanPair(false);
          if (!postTokenPending) enterPostInner();
          continue;
        }
        if (swallowTerm) {
          if (spanPairAware) {
            if (!spanTermScan()) {
              if (final && ambiguous) { buf = ambiguousSuffix(); continue; }
              return;
            }
            clearAmbiguousOnClose();
            swallowTerm = null;
            swallowing = false;
            decideSpanAltPost();
            postTokenPending = spanPostToken;
            spanPostToken = false;
            resetSpanPair(false);
            if (!postTokenPending) enterPostInner();
            continue;
          }
          // Over-cap quoted value: spaces inside do not end it —
          // swallow through the closing terminator.
          const before = buf;
          const end = swallowScan();
          if (end === -2) {
            retainAmbiguous(before.slice(0, before.length - buf.length));
            if (final && ambiguous) { buf = ambiguousSuffix(); continue; }
            return;
          }
          if (end === -1) {
            retainAmbiguous(before);
            buf = "";
            if (final && ambiguous) { buf = ambiguousSuffix(); continue; }
            return;
          }
          clearAmbiguousOnClose();
          buf = buf.slice(end);
          swallowTerm = null;
          swallowing = false;
          // A token glued to an inner assignment value's closing
          // quote is the outer token's remainder (see
          // innerQuotedAssignment): swallow it too.
          postTokenPending = spanPostToken;
          spanPostToken = false;
          if (!postTokenPending) enterPostInner();
          continue;
        }
        if (swallowInnerWatch) {
          const inner = innerQuotedAssignment(buf, swallowInnerWatchKind);
          if (inner?.quote) {
            buf = buf.slice(inner.contentStart);
            swallowInnerWatch = false;
            spanPostToken = true;
            spanPostTokenKind = swallowInnerWatchKind;
            resetSpanPair(true, false, spanKindsFor(inner.kind));
            if (/^`+$/.test(inner.quote)) {
              swallowBt = {
                count: inner.quote.length,
                opening: buf === "",
                pending: 0,
              };
            } else {
              const esc = /^(\\+)(["'`])$/.exec(inner.quote);
              swallowTerm = esc
                ? compactBsRun(esc[1].length) + esc[2] : inner.quote;
            }
            continue;
          }
          if (inner?.fragmentAt !== undefined) {
            if (final) {
              buf = "";
              swallowing = false;
              swallowInnerWatch = false;
              return;
            }
            buf = normalizeFragmentText(buf.slice(inner.fragmentAt));
            return;
          }
          if (inner?.governed) {
            // Earliest unquoted assignment governs this token:
            // no later candidate inside it can switch the
            // swallow, however the token is chunked. Drop the
            // watch and swallow unquoted to whitespace.
            swallowInnerWatch = false;
          } else if (!/\s/.test(buf)) {
            // Retain only a trailing fragment a context could
            // still start from in the next delta: a quote/flag
            // run, plus the whole segment chain before it. A long
            // alnum run is kept as 65 neutral chars plus its last
            // 24, which preserves the glued-prefix / segment
            // length class and any keyword/partial-keyword suffix
            // — discarding a >64-char run outright (or keeping
            // only its tail, or only the last segment of
            // x65-password) would shorten it into a valid key
            // strip never matched, hiding a tail strip shows. A
            // chain past the compound-key bound keeps a poison
            // segment prefix, so truncation cannot invent a
            // compound start strip's lookbehind would reject.
            const tail = /[A-Za-z0-9_.-]+[-"'`\\]*$/.exec(buf) ??
              /[-"'`\\]+$/.exec(buf);
            let retained = tail ? tail[0].replace(
              /[A-Za-z0-9]+/g, (run) => run.length <= 65 ? run
                : "x".repeat(65) + run.slice(-24)) : "";
            if (retained.length > 2048) {
              retained = `${"x".repeat(65)}-${retained.slice(-2048)}`;
            }
            buf = normalizeFragmentText(retained);
            if (final) {
              buf = "";
              swallowing = false;
              swallowInnerWatch = false;
            }
            return;
          }
          swallowInnerWatch = false;
        }
        const m = /\s/.exec(buf);
        if (!m) {
          if (ambiguousPostInner) retainAmbiguous(buf);
          buf = "";
          return;
        }
        if (ambiguousPostInner) retainAmbiguous(buf.slice(0, m.index));
        buf = buf.slice(m.index);
        swallowing = false;
        enterPostInner();
        continue;
      }
      if (inMarker) {
        // Consume until the marker's closing bracket (brace-aware).
        let i = 0;
        for (; i < buf.length; i++) {
          const c = buf[i];
          if (c === "{") markerDepth++;
          else if (c === "}") markerDepth = Math.max(0, markerDepth - 1);
          else if (c === "]" && markerDepth === 0) { i++; inMarker = false; break; }
        }
        buf = buf.slice(i);
        if (inMarker) { if (final) buf = ""; return; }
        continue;
      }
      const idx = buf.indexOf(MARKER);
      if (idx >= 0) {
        emit(buf.slice(0, idx));
        buf = buf.slice(idx + MARKER.length);
        inMarker = true; markerDepth = 0;
        continue;
      }
      if (final) { emit(buf); buf = ""; return; }
      const hold = holdFrom(buf, holdCache);
      if (buf.length - hold > COMPACT_AT) {
        const held = buf.slice(hold);
        // Fragment shapes with no separator/value yet (flag +
        // partial key, lone backslash run, complete key alone, or
        // complete key + closing escaped-quote backslash run) are
        // checked first: no prefix parse can apply to them, and a
        // long compound key / backslash run then skips the prefix
        // regexes on every drain while it arrives.
        // A backtick run after whitespace may be a value opening
        // quote (--api_key ````alpha `` bravo````, Bearer ````…),
        // whose length compaction must not collapse — a shorter
        // inner run is content. Those tails keep the prefix parse
        // below, never the plain shortcut. With an opening key
        // quote already present and no closing quote yet, a later
        // backtick run (whitespace-separated or adjacent) is
        // ambiguous between closing key quote and value opening
        // (--"api_key ````alpha `` SECRET ````): collapsing it
        // destroys the run length and the value then closes on its
        // inner run, leaking the secret. A long such run is held
        // uncompacted to the cap, then swallowed ambiguously by
        // count (see `ambiguous`); a short run (<= 2) compaction
        // cannot shorten, so the plain shortcut stays safe for it.
        const btAfterWs = /\S\s+`/.test(held);
        const openingQuote =
          /^\s*(?:-{1,2}\s*)?(?:`+|\\+["'`]|["'])/.test(held) ||
          /^\s*\{\s*(?:`+|\\+["'`]|["'])/.test(held);
        // Maximal tail run only: an unanchored (\s*)(`+) search
        // re-partitions every earlier run in the held tail on
        // every drain.
        const btTailMatch = /(?<![`])(`+)(\s*)$/.exec(held);
        const btTail = btTailMatch && [
          btTailMatch[0],
          btTailMatch.index > 0 && /\s/.test(held[btTailMatch.index - 1])
            ? " " : "",
          btTailMatch[1],
          btTailMatch[2],
        ];
        const ambiguousBtTail = btTail && btTail[2].length > 2 &&
          KEY_ALONE.test(held) && (openingQuote || btTail[1] === "")
          ? btTail : null;
        if (ambiguousBtTail) {
          if (held.length > HOLD_CAP) {
            emit(buf.slice(0, hold));
            emit("[redacted]");
            buf = "";
            swallowBt = {
              count: ambiguousBtTail[2].length,
              opening: ambiguousBtTail[3] === "",
              pending: 0,
            };
            // A different-char opening quote makes the backtick
            // token definite: no retention, unclosed it swallows
            // to end-of-text exactly as strip reads it. A matched
            // backtick opening (or bare adjacent token) stays
            // ambiguous with retention.
            const openingMatch =
              /^\s*-{1,2}\s*(`+|\\+["'`]|["'])/.exec(held);
            const openingChar = openingMatch?.[1].at(-1);
            ambiguous = openingChar && openingChar !== "`"
              ? null
              : {
                  retained: "",
                  head: openingChar
                    ? `--${openingChar}api_key${ambiguousBtTail[1]}` +
                      ambiguousBtTail[2]
                    : `--api_key${ambiguousBtTail[2]}`,
                };
            awaiting = { ws: ambiguousBtTail[3].length > 0 };
            spanPostToken = !!openingChar && ambiguousBtTail[1] === " ";
            spanPostTokenKind = "cli";
            innerSwallow = !!pendingPostInner;
            resetSpanPair(true);
            swallowing = true;
            continue;
          }
          emit(buf.slice(0, hold));
          buf = held;
          return;
        }
        const plainFragment = FLAG_TAIL.test(held) || /^\\+$/.test(held) ||
          ((!btAfterWs || openingQuote) &&
            (KEY_ALONE.test(held) || KEY_BS_TAIL.test(held)));
        let prefix = null;
        let prefixKind = null;
        let ambiguousPrefix = false;
        let ambigOpening = false;
        let ambigHead = null;
        let spaceHead = null;
        let altPostTerm = null;
        let ambigSep = null;
        let altPostToken = false;
        let altPostCheck = null;
        let altPostSkip = 0;
        let rest = held;
        let quote = null;
        let spaceValid = true;
        let btValue = false;
        let fragment = plainFragment;
        if (!plainFragment) {
          // Candidate parses of the held tail. Strip is sequential
          // patterns, so a separator parse that consumes a spaced
          // quote token as the key's closing quote and reads the
          // quoted content's leading separator (=x, :x, =>x, ->x,
          // = x …) as the assignment separator is reparsed by a
          // later pattern (Bearer / CLI space / span) that reads
          // that quote as the value opening and hides the whole
          // quoted span (Bearer " =x …, --api_key " =x …,
          // my_bearer " =x …, "bearer " =x …, bt/escaped tokens
          // alike). When a valid quoted CLI / ambiguous-span /
          // space parse exists and the separator parse's value is
          // unquoted (its separator sits inside that quoted
          // content), the quoted parse governs the swallow. A
          // separator parse with its own quoted value
          // (--"api_key" = "…", Bearer = "…") is definite and
          // keeps governing, as does a space form strip reads as
          // prose (api_key " =x … shows the secret).
          const sep = PREFIX_SEP_RE.exec(held);
          // Ambiguous quote token after an opening-quote-only CLI
          // key (or bare adjacent token), whatever the content
          // starts with — a quote/backslash start is span
          // content (designated inner pair), not proof of the
          // closing-key reading.
          const amb = PREFIX_CLI_AMBIG_RE.exec(held);
          const ambig = amb && amb[5] && !amb[4] &&
            (amb[2] || amb[3] === "") ? amb : null;
          const cli = PREFIX_CLI_RE.exec(held);
          const space = PREFIX_SPACE_RE.exec(held) ??
            PREFIX_GLUED_BEARER_RE.exec(held);
          const spaceInfo = space ? analyzeSpacePrefix(space, held) : null;
          if (spaceInfo?.valid) spaceHead = spaceInfo.head;
          const alt = ambig
            ? { kind: "ambig", match: ambig, quote: ambig[5],
                rest: held.slice(ambig[0].length), valid: true }
            : cli && (cli[3] ?? null)
              ? { kind: "cli", match: cli, quote: cli[3],
                  rest: held.slice(cli[0].length), valid: true }
              : space && spaceInfo.valid && spaceInfo.quote
                ? { kind: "space", match: space, quote: spaceInfo.quote,
                    rest: spaceInfo.rest, valid: true }
                : null;
          if (alt && (!sep || !(sep[3] ?? null) ||
              alt.kind === "ambig")) {
            prefix = alt.match;
            prefixKind = alt.kind;
            quote = alt.quote;
            rest = alt.rest;
            if (sep && alt.kind !== "ambig") {
              // Separator-start quoted content whose assignment
              // reparse value token reaches or crosses the
              // closing quote (--api_key `:{`abc …, Bearer
              // ":{abc"def …): strip's assignment pattern
              // consumes the closing quote inside that token,
              // leaving the CLI / Bearer quote unclosed over
              // what follows. Swallow the glued token after the
              // span closes, then on to the quote terminator.
              // A value token ending before the closing quote
              // (--api_key `:{ abc` …, Bearer " =x "abc) leaves
              // the quote closed and the rest visible.
              const sepRest = held.slice(sep[0].length);
              const sepToken = sepRest.split(/\s/, 1)[0];
              if (sepToken && hasOuterTerminator(alt.quote, sepToken)) {
                altPostTerm = alt.quote;
                altPostToken = true;
              } else if (sepToken && !/\s/.test(sepRest)) {
                // Token still running: whether it crosses the
                // closing quote depends on whitespace landing
                // before that quote, decided at span close.
                altPostCheck = alt.quote;
                altPostSkip = sep[0].length -
                  (held.length - alt.rest.length);
              }
            }
            if (alt.kind === "ambig") {
              // A quote token whose char cannot close the opening
              // key quote definitely opens the value; a matched
              // char (or a bare adjacent token) stays ambiguous.
              const tokenType = (t) => t[t.length - 1];
              // CLI reparse needs the space between key and span
              // token to survive as the space before [redacted];
              // a token adjacent to the key (closing quote)
              // glues the replacement to the key and the pair
              // content shows, as strip reads it.
              ambigOpening = !!ambig[2] && ambig[3].length > 0;
              ambiguousPrefix = !ambig[2] ||
                tokenType(ambig[2]) === tokenType(quote);
              // Reconstruction head preserving the outer token
              // exactly (see ambiguousSuffix): opening char,
              // token spacing and the token itself.
              ambigHead = ambig[2]
                ? `--${tokenType(ambig[2])}api_key` +
                  `${ambig[3] ? " " : ""}${quote}`
                : `--api_key${quote}`;
              if (sep) {
                // Separator-start content: the assignment
                // reparse consumes separator + inner value
                // first, then this token reparses unclosed
                // over the remainder (-apikey":"": NEEDLE…).
                // Over the cap the inner value swallows first
                // and the span terminator resolves the rest,
                // retention surviving until it does.
                ambigSep = {
                  quote: sep[3] ?? null,
                  rest: held.slice(sep[0].length),
                  retained: alt.rest.slice(0,
                    sep[0].length - (held.length - alt.rest.length)),
                };
              }
            }
          } else if (sep) {
            // Separator parse with its own quoted value governs,
            // but a valid quoted space/CLI parse of the spaced
            // quote reparses after it (Bearer " = "alpha …"
            // visible: the Bearer quote is then unclosed and
            // hides the visible rest) — swallow on to its
            // terminator after the separator value closes.
            if (alt && alt.kind !== "ambig") altPostTerm = alt.quote;
            prefix = sep;
            prefixKind = "sep";
            rest = held.slice(sep[0].length);
            quote = sep[3] ?? null;
          } else if (cli) {
            prefix = cli;
            prefixKind = "cli";
            rest = held.slice(cli[0].length);
            quote = cli[3] ?? null;
          } else if (space) {
            prefix = space;
            prefixKind = "space";
            spaceValid = spaceInfo.valid;
            quote = spaceInfo.quote;
            rest = spaceInfo.rest;
          }
          btValue = quote !== null && /^`+$/.test(quote);
          // A backtick run after a bare quoted key + space (no flag,
          // no separator) is prose to strip, so it compacts like a
          // closing key quote instead of swallowing what follows as
          // backtick content. Every other backtick value run keeps
          // its length: a separator proves the value reading, and
          // the CLI forms are ambiguous or definite values.
          const btClosingKey = prefixKind === "space" && btValue &&
            /^\s*-{0,2}\s*`/.test(prefix[1]) &&
            (prefix[1].match(/`+/g) ?? []).length === 1;
          fragment = ambiguousPrefix
            ? /^\s*$/.test(rest)
            : (!btValue || btClosingKey) && !!prefix &&
              (quote ? /^\s*$/.test(rest) : isFragmentRest(rest));
          // A definite backtick value run longer than compaction's
          // `` floor must not compact either (closing key quote +
          // long backtick value): hold it to the cap, then swallow
          // by count.
          if (fragment && btValue && quote.length > 2 && !btClosingKey &&
              !ambiguousPrefix) {
            fragment = false;
          }
        }
        // The tail is still only a PREFIX of a secret context — the
        // key / separator / scheme / value quote has not finished
        // arriving (flag + padding before the key, a partial spaced
        // separator, a backslash or backtick run of any length —
        // including a complete key's closing escaped-quote run,
        // quote not yet landed — padding inside a quoted value
        // before its content). Swallowing now would destroy that
        // context and preview the real value behind it, so compact
        // the tail to a short equivalent and let the normal hold /
        // strip / over-cap logic resolve what arrives next.
        // Compaction runs well before the cap, which also bounds
        // the hold regexes' input on padding streams. A fragment
        // that cannot shrink (a long compound key, an exact
        // backslash level) is simply held — never
        // swallow-destroyed — however long it runs.
        if (fragment && ambiguousPrefix) {
          // Ambiguous quote token, content not started: compaction
          // would collapse a backtick run's length, so hold the
          // tail uncompacted to the cap, then swallow ambiguously
          // awaiting content.
          if (held.length > HOLD_CAP) {
            emit(buf.slice(0, hold));
            emit("[redacted]");
            buf = "";
            if (btValue) {
              swallowBt = {
                count: quote.length,
                opening: rest === "",
                pending: 0,
              };
            } else {
              const esc = /^(\\+)(["'`])$/.exec(quote);
              swallowTerm = esc ? compactBsRun(esc[1].length) + esc[2] : quote;
            }
            ambiguous = { retained: "", head: ambigHead };
            awaiting = { ws: rest.length > 0 };
            spanPostToken = ambigOpening;
            spanPostTokenKind = "cli";
            innerSwallow = !!pendingPostInner;
            resetSpanPair(true);
            swallowing = true;
            continue;
          }
          emit(buf.slice(0, hold));
          buf = held;
          return;
        }
        if (fragment) {
          const normalized = normalizeFragmentText(held);
          if (normalized.length < held.length) {
            emit(buf.slice(0, hold));
            const trailing = /\\+$/.exec(held);
            if (trailing && trailing[0].length > 1) {
              // The tail ends in a backslash run compaction cut to
              // parity: hold the parity aside (see pendingBsParity).
              pendingBsParity = trailing[0].length % 2;
              buf = normalized.replace(/\\+$/, "");
            } else {
              buf = normalized;
            }
            continue;
          }
          if (buf.length - hold > HOLD_CAP) {
            emit(buf.slice(0, hold));
            buf = held;
            return;
          }
        } else if (buf.length - hold > HOLD_CAP) {
          if (prefixKind === "space" && !spaceValid) {
            // Keyword + space prose strip shows whole (see
            // analyzeSpacePrefix): release it as prose instead of
            // swallowing. Emit through the last whitespace (strip
            // resolves any complete secret context inside) and
            // keep the trailing token held, so a secret shape
            // split at the release boundary still resolves whole.
            emit(buf.slice(0, hold));
            let cut = /\s[^\s]*$/.exec(held).index;
            // The emitted part must not end inside a definite
            // secret context whose value is the remainder
            // (… --token <A…>, … password="alpha <A…>): cut
            // before that context instead and keep it held whole.
            const emitted = held.slice(0, cut + 1);
            // Latest syntactic secret context ending the emitted
            // part (… --token, … password="bravo, … Bearer
            // "bravo, … --"api_key " alpha): the innermost one,
            // not the leftmost — an outer quoted context ending
            // here (Bearer Bearer " alpha --token) is not the
            // context whose value is the remainder, and cutting
            // before it would swallow the visible rest strip
            // shows. Candidate starts are keyword words with
            // every flag / quote prefix start (… '--token "alpha,
            // … 'Bearer "alpha, … '--"token" "alpha: the maximal
            // walk-back over the glued quote is not itself a
            // context start, the flag / word start is), latest
            // word first, earliest start of that word first.
            let ctx = null;
            let ctxAmbig = false;
            const candidateWords = [];
            const wordRe = /[A-Za-z][A-Za-z0-9_.-]*/g;
            let wm;
            while ((wm = wordRe.exec(emitted)) !== null) {
              if (!STRIP_CORE.test(wm[0])) continue;
              const starts = new Set();
              let at = wm.index;
              while (at > 0 && /[-"'`\\]/.test(emitted[at - 1])) at--;
              starts.add(at);
              const flagSpace = /--\s+$/.exec(emitted.slice(0, at));
              if (flagSpace) starts.add(at - flagSpace[0].length);
              const flag = /-{1,2}\s*$/.exec(emitted.slice(0, wm.index));
              if (flag) starts.add(wm.index - flag[0].length);
              let flagAt = -1;
              for (let i = wm.index - 1; i >= at; i--) {
                if (emitted[i] === "-") { flagAt = i; break; }
              }
              if (flagAt >= at &&
                  /^[-"'`\\]*$/.test(emitted.slice(flagAt, wm.index))) {
                starts.add(flagAt);
              }
              starts.add(wm.index);
              const usable = [...starts].filter((s) => s > 0)
                .sort((a, b) => a - b);
              if (usable.length) candidateWords.push(usable);
            }
            const candidates = candidateWords.reverse().flat();
            for (let ci = 0; ci < candidates.length && !ctx; ci++) {
              const at = candidates[ci];
              const suffix = emitted.slice(at);
              // An ambiguous span suffix also matches the
              // closing-key VALUE_CONTEXT reading; the span
              // reading governs the oracle completions (strip's
              // span pattern runs before the CLI pattern).
              const ambigMatch =
                AMBIG_HOLDS_ANCHORED.some((re) => re.test(suffix));
              if (ambigMatch || VALUE_CONTEXT_ANCHORED.test(suffix)) {
                ctx = { index: at };
                ctxAmbig = ambigMatch;
              }
            }
            if (ctx) {
              // Is that context actually active under strip's
              // sequential consumption, or was it itself consumed
              // as an earlier context's value/token (Bearer
              // Bearer "…: the second Bearer is the first's
              // token, so the quote is prose; Bearer Bearer
              // Bearer "…: the third is fresh and its quoted
              // value hides)? A context merely ending the head
              // proves nothing — the first Bearer consumes the
              // second, leaving the inner context fresh. Ask
              // strip itself: complete the emitted part with a
              // sentinel value (plus a closing token for an
              // ambiguous span, whose span reading needs one)
              // and cut before the context only when strip hides
              // the sentinel. The sentinel must not occur in the
              // emitted part itself (OUTERSECRETVALUE contains
              // SECRETVALUE), or an active context reads inactive
              // and the release cuts inside its value.
              let sentinel = "SECRETVALUE";
              while (emitted.includes(sentinel)) sentinel += "Z";
              const completions = ctxAmbig
                ? [`${sentinel} " visible`, `${sentinel} ' visible`,
                   `${sentinel} \` visible`,
                   `${sentinel} \\" visible`, `${sentinel} \\' visible`,
                   `${sentinel} \\\` visible`, `${sentinel} visible`]
                : [`${sentinel} visible`];
              const activeTail = completions.find((tail) =>
                !stripOracle(emitted + tail, holdCache).includes(sentinel));
              const active = !!activeTail;
              if (active && ctx.index > 0) {
                // Cut immediately before the context, glued junk
                // included in the emitted part (… '--token "alpha:
                // the quote is prose, the CLI context starts at
                // the flag), not at the last whitespace before it.
                cut = ctx.index - 1;
                // Head quoted context still open around the
                // inner one (Bearer Bearer Bearer " alpha
                // --token … / password="…): after the inner
                // value, strip reparses the head quote over
                // what follows. Detect it by oracle — head +
                // a redacted inner value + visible sentinel —
                // and find its terminator among the head's
                // quote tokens (the one whose closing releases
                // the sentinel).
                const head = held.slice(0, ctx.index);
                // Retained inner head after strip redacts the
                // inner value (password=, --token , --"api_key ):
                // its quote tokens can close the head quote, so
                // the oracle must include them, not a bare
                // [redacted].
                const innerStripped = stripPreviewSecrets(
                  emitted.slice(ctx.index) + activeTail);
                const redAt = innerStripped.indexOf("[redacted]");
                const retained = redAt >= 0
                  ? innerStripped.slice(0, redAt + "[redacted]".length)
                  : "[redacted]";
                // Oracle tokens likewise must not occur in the
                // head itself (VISIBLETAIL contains VISIBLE).
                let visibleTok = "VISIBLE";
                while ((head + retained).includes(visibleTok)) {
                  visibleTok += "Z";
                }
                let bravoTok = "bravo";
                while ((head + retained + visibleTok)
                    .includes(bravoTok)) {
                  bravoTok += "Z";
                }
                if (!stripOracle(
                    `${head}${retained} ${visibleTok}`, holdCache)
                    .includes(visibleTok)) {
                  const tokens = head.match(/\\+["'`]|`+|["']/g) ?? [];
                  for (const tok of [...new Set(tokens)].reverse()) {
                    const probe = stripOracle(
                      `${head}${retained} ${bravoTok} ${tok} ` +
                      visibleTok, holdCache);
                    if (probe.includes(visibleTok) &&
                        !probe.includes(bravoTok)) {
                      pendingPostInner = tok;
                      break;
                    }
                  }
                  pendingPostInner ??= '"';
                }
              }
            }
            emit(held.slice(0, cut + 1));
            buf = held.slice(cut + 1);
            continue;
          }
          // A secret token running past the cap: emit what precedes
          // it, one redaction, then swallow until its terminator
          // (whitespace, or the closing quote/backtick run for a
          // quoted value). The key + separator + scheme prefix is
          // stripped first, quoted or not: an unquoted
          // space-separated value (--api-key …, Bearer …,
          // password: …, Authorization: Bearer …) must be swallowed
          // from the value itself, or the swallow ends at the
          // separator space and the token previews whole. Bearer
          // alone is a keyword, so the space form covers it. An
          // escaped-quote terminator's backslash level is shortened
          // to an equivalent level; a backtick value's opening run
          // length is kept as a count.
          // An inner assignment quoted value inside an unquoted
          // CLI / Bearer token switches the swallow to the inner
          // quote (see innerQuotedAssignment); a fragment inner
          // context compacts to its suffix and resolves in a
          // later delta instead of being swallow-destroyed.
          // With an outer quote already parsed, it may be the
          // inner assignment's opening key quote
          // (--api_key "password"='alpha …'): analyse quote +
          // rest, but only a context starting at that quote
          // switches — any other quoted value is definite. And
          // only when an outer terminator precedes the inner
          // value quote (the key's closing quote): an assignment
          // wholly inside the quoted outer (Bearer "password =
          // "beta …", Bearer "password="alpha …") is resolved
          // by the span scan sequentially, outer quote still
          // open after it — switching to the inner terminator
          // would release the remainder strip hides.
          const innerInput = quote ? quote + rest : rest;
          let inner = prefixKind === "cli" || prefixKind === "space"
            ? innerQuotedAssignment(innerInput,
                prefixKind === "space" ? "bearer" : "cli") : null;
          if (quote && inner &&
              (inner.at ?? inner.fragmentAt) !== 0) inner = null;
          if (quote && inner?.quote) {
            const valueQuoteAt =
              inner.contentStart - inner.quote.length - quote.length;
            if (!hasOuterTerminator(quote, rest.slice(0, valueQuoteAt))) {
              inner = null;
            }
          }
          // Ambiguous separator-start span: swallow the
          // assignment reparse's inner value first, then the
          // span token over the remainder (see ambigSep).
          let ambigSepMode = null;
          if (ambigSep) {
            const ambigToken = quote;
            if (ambigSep.quote) {
              quote = ambigSep.quote;
              rest = ambigSep.rest;
              ambigSepMode = "inner";
            } else {
              const tokenEnd = ambigSep.rest.search(/\s/);
              if (tokenEnd >= 0) {
                ambigSep.retained += ambigSep.rest.slice(0, tokenEnd);
                quote = ambigToken;
                rest = ambigSep.rest.slice(tokenEnd);
                ambigSepMode = "post";
              } else {
                quote = null;
                rest = ambigSep.rest;
                ambigSepMode = "token";
              }
            }
            btValue = quote !== null && /^`+$/.test(quote);
          }
          emit(buf.slice(0, hold));
          // The head strip preserves (key + separator, flag +
          // key + space, my-Bearer / api_key Bearer) is emitted
          // before the redaction so the over-cap preview
          // matches strip there. Discarding it over-hid a
          // keyword word in separator-glued junk whose head
          // strip shows (x='beta OUTERSECRETVALUE ':--token
          // "alpha <long> ": the assignment head is the junk
          // word + quote + separator, its value is --token).
          if (prefixKind === "space" && spaceHead) emit(spaceHead);
          else if (prefixKind === "sep" || prefixKind === "cli") {
            emit(prefix[1] + prefix[2]);
          } else if (prefixKind === "ambig") {
            emit(prefix[1] + prefix[3]);
          }
          emit("[redacted]");
          if (inner?.fragmentAt !== undefined && !inner.partial) {
            buf = normalizeFragmentText(innerInput.slice(inner.fragmentAt));
            if (prefixKind === "cli") pendingFragmentOuterKind = "cli";
            continue;
          }
          if (inner?.quote) {
            quote = inner.quote;
            btValue = /^`+$/.test(quote);
            rest = innerInput.slice(inner.contentStart);
          }
          buf = rest;
          ambiguous = ambiguousPrefix
            ? { retained: ambigSep ? ambigSep.retained : "",
                head: ambigHead } : null;
          awaiting = null;
          if (altPostTerm) pendingPostInner = altPostTerm;
          innerSwallow = !!pendingPostInner;
          spanPostToken = inner?.quote || altPostToken
            ? true : prefixKind === "ambig" && ambigOpening;
          spanPostTokenKind = prefixKind === "space" ? "bearer" : "cli";
          resetSpanPair(inner?.quote ? true : !!quote,
            prefixKind === "ambig" && !inner?.quote,
            spanKindsFor(inner?.quote ? inner.kind : prefixKind));
          if (ambigSepMode === "inner" || ambigSepMode === "token") {
            pendingPostInner = prefix[5];
            innerSwallow = true;
            spanPostToken = false;
            postInnerPostToken = ambigOpening;
            ambiguousPostInner = !!ambiguous;
            // The span reparsing after the inner value nests a
            // scheme + quoted pair in the remainder, ambiguous
            // or different-char definite alike (see
            // spanSchemePair).
            postInnerSchemePair = true;
            postInnerRetainedToken =
              ambigSepMode === "inner" ? ambigSep.quote : null;
            resetSpanPair(false, false, "");
          } else if (ambigSepMode === "post") {
            pendingPostInner = null;
            innerSwallow = false;
            postInnerPostToken = false;
            ambiguousInPostInner = !!ambiguous;
            resetSpanPair(true, false, "assign-cli", true);
          }
          if (altPostCheck && !inner?.quote) {
            spanAltPostQuote = altPostCheck;
            spanAltPostSkip = Math.max(0, altPostSkip);
            spanAltPostKind = spanPostTokenKind;
          }
          if (btValue) {
            swallowBt = { count: quote.length, opening: rest === "", pending: 0 };
          } else if (quote) {
            const esc = /^(\\+)(["'`])$/.exec(quote);
            swallowTerm = esc ? compactBsRun(esc[1].length) + esc[2] : quote;
          }
          swallowInnerWatch = !quote &&
            (prefixKind === "cli" || prefixKind === "space");
          swallowInnerWatchKind =
            prefixKind === "space" ? "bearer" : "cli";
          swallowing = true;
          continue;
        }
      }
      emit(buf.slice(0, hold));
      buf = buf.slice(hold);
      return;
    }
  }
  return {
    push(delta) {
      // Process in bounded slices: a single huge delta must not feed
      // unbounded padding to the hold/strip regexes (adjacent \s*
      // partitions backtrack catastrophically on multi-padding
      // forms). Slicing is semantically invisible — the filter is
      // split-at-any-offset safe by design.
      const text = String(delta ?? "");
      for (let i = 0; i < text.length; i += 512) {
        let d = text.slice(i, i + 512);
        if (paddingCollapsed === "ws" && /^\s+$/.test(d)) continue;
        if (paddingCollapsed === "bt" && /^`+$/.test(d)) continue;
        paddingCollapsed = null;
        if (!swallowing && !inMarker && pendingBsParity === null && buf) {
          // More of a padding run the held tail already ends in:
          // past 64 chars its exact length is already compaction
          // territory (whitespace runs collapse to one space, a
          // flag's backtick key-quote run to ``), so collapse now
          // and count the rest away instead of letting the buffer
          // regrow to the compaction threshold every cycle.
          if (/^\s+$/.test(d) && /\s$/.test(buf) &&
              /\s+$/.exec(buf)[0].length + d.length > 64) {
            buf = buf.replace(/\s+$/, " ");
            paddingCollapsed = "ws";
            continue;
          }
          const btRun = /^`+$/.test(d) && /^-{1,2}\s*(`+)$/.exec(buf);
          if (btRun && btRun[1].length + d.length > 64) {
            buf = `${buf.slice(0, buf.length - btRun[1].length)}\`\``;
            paddingCollapsed = "bt";
            continue;
          }
        }
        if (pendingBsParity !== null) {
          const m = /^\\+/.exec(d);
          if (m) {
            pendingBsParity ^= m[0].length % 2;
            d = d.slice(m[0].length);
            if (!d) continue;
          }
          // The run ends here. If a quote lands, it was an
          // escaped-quote delimiter and parity is its level. If
          // anything else lands, the run was token content
          // separating the key/flag/separator from what follows
          // (--api_key\\\\… " …, api_key=\\\\… "alpha …"): keep at
          // least one backslash, or removing an even run would
          // create a space/quote adjacency strip never saw and
          // swallow prose behind it.
          const keep = "\"'`".includes(d[0])
            ? pendingBsParity : 1 + pendingBsParity;
          buf += "\\".repeat(keep) + d;
          pendingBsParity = null;
        } else {
          buf += d;
        }
        drain(false);
      }
    },
    end() {
      if (pendingBsParity !== null) {
        buf += "\\".repeat(1 + pendingBsParity);
        pendingBsParity = null;
      }
      drain(true);
    },
  };
}
