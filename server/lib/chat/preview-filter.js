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
// and preview the token. The cap can also cross BEFORE the context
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
// env-style prefix (OPENAI_API_KEY=…) still redacts. Bearer is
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
// backslashes + quote: \" at level 1, \\\" at level 2, \\\\\\\" at
// level 3, and so on without bound), closed or running to
// end-of-text. The opening run is captured (group `group`) and every
// other run length is spelled with that backreference — embedded
// quote 2n+1 = \g\g\, escaped backslash 2n+2 = \g\g\\, other escape
// n+1 = \g\ — so any level works with one alternative, no enumerated
// cap. Content units consume an embedded quote, an escaped backslash
// (so an escaped backslash right before the closing delimiter, 5
// backslashes + quote at level 1, still closes instead of reading as
// an embedded quote), other escapes, and ordinary characters — never
// the closing delimiter itself.
function escapedQuoted(q, open, group) {
  const ref = `\\${group}`;
  const delim = `(${BS}+)${q}`;
  const embedded = `${ref}${ref}${BS}${q}`;
  const escapedBs = `${ref}${ref}${BS}${BS}`;
  const otherEsc = `${ref}${BS}(?!${q})`;
  const singleBs = `${BS}(?!${q})`;
  const content = `(?:${embedded}|${escapedBs}|${otherEsc}|${singleBs}|[^\\\\${q}])*`;
  return open
    ? `${delim}${content}${BS}*`
    : `${delim}${content}(?:${ref}${q}|$)`;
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
      "(`{2,})(?:(?!\\" + run + ")[\\s\\S])*$",
      "`(?:\\\\.|[^`\\\\])*\\\\?",
    );
  } else {
    parts.push(
      String.raw`"(?:\\.|[^"\\])*(?:"|$)`,
      String.raw`'(?:\\.|[^'\\])*(?:'|$)`,
      "(`{2,})(?:(?!\\" + run + ")[\\s\\S])*?(?:\\" + run + "|$)",
      "`(?:\\\\.|[^`\\\\])*(?:`|$)",
    );
  }
  return parts.join("|");
}
const QUOTED = (offset) => quoted(offset, false);
const QUOTED_OPEN = (offset) => quoted(offset, true);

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
const KNOWN_COMPLETE =
  `(?:${KNOWN_SUFFIX.map(ci).join("|")})(?:e[sS]|[sS])?`;
// Proper prefixes of a known suffix (plural forms included), for a
// suffix still arriving at the end of the buffer (passwordha…,
// tokenval…): the tail is held until it resolves into a known
// suffix or an ordinary word (passwordhint…, secretary…).
const KNOWN_PARTIAL = [...new Set(KNOWN_SUFFIX.flatMap((w) =>
  [w, `${w}s`, `${w}es`].flatMap((form) =>
    [...form].slice(0, -1).map((_, i) => form.slice(0, i + 1)))))]
  .sort((a, b) => b.length - a.length).map(ci).join("|");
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
const SUFFIX =
  String.raw`(?:[_.-][A-Za-z0-9]{1,64}|[A-Z][a-z]{0,63}|[0-9]{1,64}|` +
  `${KNOWN_COMPLETE}){0,16}`;
// Same suffix as an unterminated tail: a trailing segment/camel word
// or known suffix may still be arriving (api_key_val…, passwordHa…,
// passwordha…, api_key-, api_key.). The camel word keeps the strip
// shape [A-Z][a-z]{0,63}: a partial camel word is exactly that so
// far, digits/acronym letters after it parse as their own suffix
// repetitions, and a broader [A-Z][A-Za-z0-9]{0,63} word would
// backtrack over every partition of a capital run (apiKeyBBBB…,
// apiKeyValueValue…) that strip can never complete anyway.
const SUFFIX_OPEN =
  String.raw`(?:[_.-][A-Za-z0-9]{0,64}|[A-Z][a-z]{0,63}|[0-9]{1,64}|` +
  `${KNOWN_COMPLETE}){0,16}(?:${KNOWN_PARTIAL})?`;
// Optional quote around the keyword, either side independently — a
// mismatched or missing closing key quote must still redact. The
// quote may be a backtick run of any length, padded with any
// whitespace run — spaces, tabs, newlines (```` api_key ````,
// ````\n\n api_key \n\n````) — an escaped quote at any nesting level
// (\"…\", \\\"…\\\", \'…\', unbounded run), or a plain quote,
// likewise padded.
const KEY_QUOTE = String.raw`(?:\s*(?:` + "`+" + String.raw`|\\+["'` + "`" + String.raw`]|["'])\s*)?`;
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
const KEY_CORE_OPEN = `${PREFIX}${GLUED_PREFIX}(?:${KEYWORD})${SUFFIX_OPEN}`;
const KEY = `(?:${FLAG})?${KEY_QUOTE}${KEY_CORE}${KEY_QUOTE}`;
const KEY_OPEN = `(?:${FLAG})?${KEY_QUOTE}${KEY_CORE_OPEN}${KEY_QUOTE}`;
// CLI space form key: a closing key quote separated from the key by
// whitespace is only a closing quote when an opening quote is
// present (--``api_key `` …, --"api_key " …); without one, that
// quote opens the VALUE (--api_key " alpha bravo"), and reading it
// as a closing key quote would redact only the first value word
// and preview the rest. An adjacent closing quote (--api_key" …)
// is unambiguous either way.
const KEY_QUOTE_REQ = String.raw`\s*(?:` + "`+" + String.raw`|\\+["'` + "`" + String.raw`]|["'])\s*`;
const KEY_QUOTE_ADJ = String.raw`(?:` + "`+" + String.raw`|\\+["'` + "`" + String.raw`]|["'])?`;
const KEY_CLI = `(?:${KEY_QUOTE_REQ}${KEY_CORE}${KEY_QUOTE}|${KEY_CORE}${KEY_QUOTE_ADJ})`;
const KEY_CLI_OPEN =
  `(?:${KEY_QUOTE_REQ}${KEY_CORE_OPEN}${KEY_QUOTE}|${KEY_CORE_OPEN}${KEY_QUOTE_ADJ})`;
const BEFORE = String.raw`(?<![A-Za-z0-9-])`;

const SECRET_PATTERNS = [
  [/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted]"],
  // key <separator> value
  [new RegExp(`${BEFORE}(${KEY}${SEP})${SCHEME}(?:${QUOTED(1)}|\\S+)`, "g"),
    (m, head) => `${head}[redacted]`],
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
const UNTERMINATED = [
  new RegExp(
    `${BEFORE}(?:${KEY_OPEN}(?:${SEP}${SCHEME}(?:${QUOTED_OPEN(0)}|\\S*)` +
    String.raw`|\s+(?:${SCHEME}(?:` + QUOTED_OPEN(4) + String.raw`|\S*))?` +
    String.raw`|\s*(?:={1,2}|[:=-])?\s*\\*))$`),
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
const PREFIX_QUOTE = String.raw`(\\+["'` + "`" + String.raw`]|` + "`+" + String.raw`|["'])?`;
const PREFIX_SEP_RE = new RegExp(`^(${KEY_OPEN})(${SEP})${SCHEME}${PREFIX_QUOTE}`);
const PREFIX_CLI_RE = new RegExp(`^(${FLAG}${KEY_CLI_OPEN})(\\s+)${SCHEME}${PREFIX_QUOTE}`);
const PREFIX_SPACE_RE = new RegExp(`^(${KEY_OPEN})(\\s+)${SCHEME}${PREFIX_QUOTE}`);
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
const OPEN_QUOTE = String.raw`(?:\s*(?:` + "`+" + String.raw`|\\+["'` + "`" + String.raw`]|["'])\s*)?`;
const SCHEME_OPEN =
  `(?:(?:${["bearer", "basic", "digest", "token"].map(ci).join("|")})\\s*)?`;
const VALUE_CONTEXT = new RegExp(
  `${BEFORE}(?:${KEY}${SEP}${SCHEME_OPEN}${OPEN_QUOTE}` +
  `|${FLAG}${KEY_QUOTE}${KEY_CORE}${KEY_QUOTE}\\s*${SCHEME_OPEN}${OPEN_QUOTE}` +
  String.raw`|(?<![A-Za-z0-9])${ci("bearer")}\s+${OPEN_QUOTE}` +
  `|(?:${KEY}${SEP}${SCHEME}` +
  `|${FLAG}${KEY_QUOTE}${KEY_CORE}${KEY_QUOTE}\\s+${SCHEME}` +
  String.raw`|(?<![A-Za-z0-9])${ci("bearer")}\s+)(?:` + QUOTED_OPEN(0) +
  `)|${FLAG}${KEY_QUOTE}${KEY_CORE}(?:\\s*\x60|\\s*\\\\+))$`);

/** Earliest index in buf that must be held back, or buf.length. */
function holdFrom(buf) {
  // Padding alone (whitespace / quotes / backticks) can start no
  // marker, keyword, flag or token shape: every hold pattern needs
  // a letter, digit, dash, backslash or bracket. Skip the suite.
  if (!/[A-Za-z0-9\-\\[]/.test(buf)) return buf.length;
  // Whole buffer is a flag + partial key: held from index 0 by the
  // flag-tail pattern alone. Skip the key suite, whose suffix
  // partitions backtrack on a long compound key still arriving
  // (apiKeyValueValue… camel/known-suffix ambiguity).
  if (FLAG_TAIL.test(buf)) return 0;
  let hold = buf.length;
  for (const re of UNTERMINATED) {
    const m = re.exec(buf);
    if (m) hold = Math.min(hold, m.index);
  }
  // Suffix that is a proper prefix of a keyword / the marker.
  const lower = buf.toLowerCase();
  for (const kw of [...KEYWORDS, MARKER.toLowerCase()]) {
    const max = Math.min(kw.length - 1, buf.length);
    for (let k = max; k > 0; k--) {
      if (lower.endsWith(kw.slice(0, k))) {
        hold = Math.min(hold, buf.length - k);
        break;
      }
    }
  }
  // Extend the hold over an assignment context the held tail is the
  // value of (see VALUE_CONTEXT). Repeat for nested contexts
  // (Authorization: Bearer "…", --token Bearer …).
  while (hold > 0 && hold < buf.length) {
    const m = VALUE_CONTEXT.exec(buf.slice(0, hold));
    if (!m || m.index >= hold) break;
    hold = m.index;
  }
  return hold;
}

/**
 * Stateful delta filter. push(delta) emits safe text via onToken;
 * a possible marker prefix / open marker span / possible secret tail
 * is held until it resolves. end() flushes what is safe.
 */
export function createPreviewFilter(onToken) {
  let buf = "";
  let inMarker = false;
  let markerDepth = 0;
  let swallowing = false; // inside an over-cap secret token
  let swallowTerm = null; // terminator ending an over-cap quoted value
  // Over-cap backtick value: opening run length as a count (the run
  // may still be growing when the cap crosses), plus a partial
  // closing run's length — counts, so neither run is kept as text.
  let swallowBt = null; // { count, opening, pending }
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
        st.pending += m[0].length;
        buf = buf.slice(m[0].length);
        if (st.pending >= st.count) {
          buf = "`".repeat(st.pending - st.count) + buf;
          swallowBt = null;
          return true;
        }
        if (!buf) return false;
      }
      st.pending = 0; // the run ended short: it was content
    }
    let i = 0;
    while (i < buf.length) {
      if (buf[i] !== "`") { i++; continue; }
      let j = i;
      while (j < buf.length && buf[j] === "`") j++;
      const run = j - i;
      if (run >= st.count) {
        buf = "`".repeat(run - st.count) + buf.slice(j);
        swallowBt = null;
        return true;
      }
      if (j >= buf.length) { st.pending = run; buf = ""; return false; }
      i = j;
    }
    buf = "";
    return false;
  }
  function drain(final) {
    for (;;) {
      if (swallowing) {
        if (swallowBt) {
          if (!btScan()) return;
          swallowing = false;
          continue;
        }
        if (swallowTerm) {
          // Over-cap quoted value: spaces inside do not end it —
          // swallow through the closing terminator.
          const end = swallowScan();
          if (end === -2) return;
          if (end === -1) { buf = ""; return; }
          buf = buf.slice(end);
          swallowTerm = null;
          swallowing = false;
          continue;
        }
        const m = /\s/.exec(buf);
        if (!m) { buf = ""; return; }
        buf = buf.slice(m.index);
        swallowing = false;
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
      const hold = holdFrom(buf);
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
        // below (btValue / btClosingKey), never the plain shortcut.
        // With an opening key quote already present, a later
        // whitespace + backtick run is the closing key quote
        // (`api_key````…: …, -- ``api_key````… …), and collapsing
        // it is the fragment compaction itself.
        const btAfterWs = /\S\s+`/.test(held);
        const openingQuote =
          /^\s*(?:-{1,2}\s*)?(?:`+|\\+["'`]|["'])/.test(held) ||
          /^\s*\{\s*(?:`+|\\+["'`]|["'])/.test(held);
        const plainFragment = FLAG_TAIL.test(held) || /^\\+$/.test(held) ||
          ((!btAfterWs || openingQuote) &&
            (KEY_ALONE.test(held) || KEY_BS_TAIL.test(held)));
        let prefix = null;
        let rest = held;
        let quote = null;
        let btValue = false;
        let fragment = plainFragment;
        if (!plainFragment) {
          prefix = PREFIX_SEP_RE.exec(held) || PREFIX_CLI_RE.exec(held) ||
            PREFIX_SPACE_RE.exec(held);
          rest = prefix ? held.slice(prefix[0].length) : held;
          quote = prefix ? (prefix[3] ?? null) : null;
          btValue = quote !== null && /^`+$/.test(quote);
          // A backtick run after key + space is ambiguous: closing
          // key quote (--``api_key `` SECRET) or opening value
          // quote (--api_key ``alpha``). It is the closing quote
          // when the key opened with a backtick run and has no
          // closing run yet (exactly one backtick run in the key
          // prefix); then it compacts like any key quote instead
          // of swallowing the value behind it as backtick content.
          const btClosingKey = btValue && /^\s*-{0,2}\s*`/.test(prefix[1]) &&
            (prefix[1].match(/`+/g) ?? []).length === 1;
          fragment = (!btValue || btClosingKey) && !!prefix &&
            (quote ? /^\s*$/.test(rest) : isFragmentRest(rest));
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
          emit(buf.slice(0, hold));
          emit("[redacted]");
          buf = rest;
          if (btValue) {
            swallowBt = { count: quote.length, opening: rest === "", pending: 0 };
          } else if (quote) {
            const esc = /^(\\+)(["'`])$/.exec(quote);
            swallowTerm = esc ? compactBsRun(esc[1].length) + esc[2] : quote;
          }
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
