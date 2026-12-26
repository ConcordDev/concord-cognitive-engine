// server/lib/conkay/research/notebook.js
//
// Concord's notebook (wild sweep F4): the ideas Concord tested by itself,
// how each was tested, the result and the evidence — read from the claims
// the solver research cycle already writes (emergent/solver-research-
// cycle.js, migration 541). There is no second record: entries are those
// claims, projected through an allowlist so nothing private becomes
// public. Only claims written under the researcher's own id are notebook
// material; a person's own claims in the same table never appear. The
// model that proposed an idea, seeds, file paths and provider details in
// a claim's detail are never surfaced — the solver's name and version are
// the identity that matters, and they are already in the published DTU.
//
// A try that failed to run is never shown as refuted: supported and
// refuted are verdicts a solver's number earned; not_computed, failed and
// no_hypothesis are couldn't-be-tested, each with its own plain label.
// Refuted entries are shown exactly as proudly as supported ones.
//
// People may suggest a question (saved, length-checked, limited per
// person, may be turned down with a reason only they see) and may check a
// recorded test themselves: the same test with the same inputs, run again
// now, compared with the recorded verdict, which is never overwritten.
// Suggesting triggers no run — Concord tests an idea when its autonomy
// setting allows (lib/autonomy/daily-job.js, semantics unchanged), and
// how the next idea is picked is Claude's seam (pickNextIdea /
// avoidRepeat in the cycle). Money is off; nothing here publishes,
// contacts anyone, or promises a suggested question will be tested.

import crypto from "node:crypto";
import { RESEARCHER } from "../../../emergent/solver-research-cycle.js";
import { EXPERIMENTS, readHypothesis, sentence, readOutput, judge } from "./experiments.js";
import { runEngine } from "../engines/run-engine.js";
import { reachableEngines, engineIsWell } from "../select.js";
import { autonomyLevel } from "../../autonomy/daily-job.js";
import { up as migrate558 } from "../../../migrations/558_lab_notebook_questions.js";

export const NOTEBOOK_LIMITS = Object.freeze({
  questionMax: 280,
  questionMin: 10,
  questionsPerDay: 5,
  checksPerDay: 10,
  pageMax: 50,
  questionInputMax: 10_000,
});
const DAY_SECONDS = 86_400;
const CHECK_STALE_SECONDS = 900;
const ANON = new Set(["anon", "anonymous", "guest"]);

const no = (error, message, more = {}) => ({ ok: false, error, message, ...more });
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const signedIn = (userId) => {
  const id = userId == null ? "" : String(userId);
  return id && !ANON.has(id.toLowerCase()) ? id : null;
};

const QUESTION_COLUMNS = ["id", "user_id", "question", "normalized_hash", "status", "reason", "claim_id", "created_at", "decided_at"];
const CHECK_COLUMNS = ["id", "user_id", "claim_id", "status", "verdict", "measured", "reason", "created_at", "finished_at"];

const EXPECTED_INDEXES = {
  idx_notebook_questions_user: { table: "lab_notebook_questions", cols: "user_id,created_at", uniq: 0, partial: 0 },
  idx_notebook_questions_hash: { table: "lab_notebook_questions", cols: "user_id,normalized_hash", uniq: 1, partial: 1 },
  idx_notebook_checks_user: { table: "lab_notebook_checks", cols: "user_id,created_at", uniq: 0, partial: 0 },
  idx_notebook_checks_claim: { table: "lab_notebook_checks", cols: "claim_id,status,created_at", uniq: 0, partial: 0 },
};

/** Shape truth, fail closed: columns AND all four expected indexes. */
export function hasNotebookTables(db) {
  try {
    if (!db) return false;
    const cols = (t) => new Set(db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((r) => r.name));
    if (!QUESTION_COLUMNS.every((c) => cols("lab_notebook_questions").has(c))) return false;
    if (!CHECK_COLUMNS.every((c) => cols("lab_notebook_checks").has(c))) return false;
    return Object.entries(EXPECTED_INDEXES).every(([name, want]) => {
      const row = db.prepare(`SELECT "unique" AS uniq, partial FROM pragma_index_list('${want.table}') WHERE name = ?`).get(name);
      if (!row || row.uniq !== want.uniq || row.partial !== want.partial) return false;
      const indexCols = db.prepare(`SELECT name FROM pragma_index_info('${name}') ORDER BY seqno`).all().map((r) => r.name);
      return indexCols.join(",") === want.cols;
    });
  } catch { return false; }
}

/** Repair a partial 558 shape in place (unlanded in-stack, fix is free). */
export function ensureNotebookSchema(db) {
  if (!db || hasNotebookTables(db)) return;
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  migrate558(db);
}

const GROUP = { supported: "supported", refuted: "refuted" };
const LABEL = {
  supported: "Supported",
  refuted: "Refuted",
  not_computed: "Couldn't be tested — the solver gave no answer",
  failed: "Couldn't be tested — the try failed",
  no_hypothesis: "Couldn't be tested — no testable idea",
};
const KNOWN_STATUSES = new Set(Object.keys(LABEL));
const statusOf = (status) => (KNOWN_STATUSES.has(status) ? status : "unknown");
const labelOf = (status) => LABEL[status] || "Couldn't be tested — no verdict was recorded";

/** Plain words for a recorded reason code; raw detail never reaches a reader. */
function reasonWords(reason) {
  const r = String(reason || "");
  if (!r) return null;
  if (r === "engine_unavailable") return "No solver that could run this test was available.";
  if (r.startsWith("engine_not_converged")) return "The solver did not settle on an answer for these inputs.";
  if (r.startsWith("engine_failed")) return "The solver run failed before it gave an answer.";
  if (r === "already_tested") return "This exact test had already been tried, so it was not run again.";
  if (r === "not_testable") return "The idea proposed was not one a solver could prove wrong.";
  if (r === "empty_answer") return "No idea was proposed this time.";
  if (r === "output_not_comparable") return "The solver's answer could not be compared with the prediction.";
  if (r.startsWith("dtu_refused")) return "The result was recorded here, but the published note was refused, so there is no note to open.";
  return "The recorded reason is not shown here.";
}

/**
 * A solver version is numeric/version-shaped only (3.1.2, v2.0,
 * 17.4.0-rc1). A provider/model token in a corrupt row is not a version
 * and never surfaces (provider-name rule).
 */
const VERSION_SUFFIX = String.raw`(?:(?:alpha|beta|rc|dev|preview|build)\d*|\d+)`;
const versionOf = (v) => (typeof v === "string"
  && new RegExp(`^v?\\d+(?:\\.\\d+){0,3}(?:[-+]${VERSION_SUFFIX}(?:[.-]${VERSION_SUFFIX})*)*$`, "i").test(v)
  && v.length <= 40 ? v : null);

/**
 * One claim row as a notebook entry: an allowlist projection. The idea is
 * rewritten from the validated hypothesis when there is one, so the words
 * cannot say more than was tested; engine identity comes from the
 * experiment, never from free-form detail.
 */
function entryOf(row) {
  const detail = parse(row.detail_json, {}) || {};
  const read = detail.hypothesis ? readHypothesis(detail.hypothesis) : { ok: false };
  const h = read.ok ? read.hypothesis : null;
  const exp = h ? EXPERIMENTS[h.experiment] : null;
  const status = statusOf(String(row.status || ""));
  const group = GROUP[status] || "couldnt";
  const inputsOf = (values) => (exp && values
    ? Object.entries(exp.inputs).map(([key, spec]) => ({ key, label: spec.label, value: values[key], unit: spec.unit || null }))
    : null);
  // No validated hypothesis, no free-form subject: a corrupt subject can
  // carry paths, domains or model words, so the fallback is generic.
  const idea = h ? sentence(h)
    : status === "no_hypothesis" ? "No testable idea was proposed this time."
    : "A recorded try whose test details are not readable.";
  const dtuId = (status === "supported" || status === "refuted")
    && typeof detail.dtuId === "string" && /^dtu_[A-Za-z0-9_-]{1,80}$/.test(detail.dtuId) ? detail.dtuId : null;
  return {
    id: row.id,
    idea,
    status,
    group,
    label: labelOf(status),
    reason: reasonWords(detail.reason),
    experiment: h ? h.experiment : null,
    setup: exp ? exp.setup : null,
    inputs: inputsOf(h?.inputs),
    comparedTo: inputsOf(h?.comparedTo),
    prediction: h ? {
      output: h.prediction.output,
      label: exp.outputs[h.prediction.output].label,
      unit: h.comparedTo ? null : exp.outputs[h.prediction.output].unit || null,
      is: h.prediction.is,
      value: h.prediction.value,
      high: h.prediction.high ?? null,
      ratio: !!h.comparedTo,
    } : null,
    measured: finite(detail.measured) ? detail.measured : null,
    value: finite(row.value) ? row.value : null,
    unit: exp ? exp.outputs[h.prediction.output].unit || null : null,
    engine: exp ? { name: exp.engine, op: exp.op, version: versionOf(detail.engine?.version) } : null,
    evidenceSha: typeof row.evidence_sha === "string" && /^[0-9a-f]{64}$/.test(row.evidence_sha) ? row.evidence_sha : null,
    dtuId,
    createdAt: row.created_at,
    canCheck: !!h,
    checkRefusal: h ? null : "No test was recorded for this entry, so there is nothing to re-run.",
  };
}

const FILTERS = {
  all: null,
  supported: ["supported"],
  refuted: ["refuted"],
  couldnt: null, // everything that is not a verdict
};

function countsOf(db) {
  const rows = db.prepare("SELECT status, COUNT(*) AS n FROM conkay_research_claims WHERE user_id = ? GROUP BY status").all(RESEARCHER);
  const byStatus = {};
  let total = 0, supported = 0, refuted = 0;
  for (const r of rows) {
    const key = statusOf(String(r.status || ""));
    byStatus[key] = (byStatus[key] || 0) + r.n;
    total += r.n;
    if (r.status === "supported") supported += r.n;
    if (r.status === "refuted") refuted += r.n;
  }
  return { total, supported, refuted, couldnt: total - supported - refuted, byStatus };
}

const intensityNote = (level) => (level === "off"
  ? "Concord is not testing new ideas by itself right now — its autonomy setting is off. This notebook is the record of tries already made."
  : level === "idle"
    ? "Concord tests an idea when somebody asks, or when its autonomy setting allows. Suggesting a question saves it for the picker; it does not start a run."
    : "Concord tests an idea of its own when its autonomy setting allows. Suggesting a question saves it for the picker; it does not start a run.");

/** The notebook, newest first. Counts always reconcile: total = the three filters. */
export function listNotebook(db, { filter = "all", limit = 20, offset = 0 } = {}) {
  if (!db) return no("no_database", "No database is available for the notebook.");
  if (!Object.hasOwn(FILTERS, filter)) return no("bad_filter", "Filter by supported, refuted, or couldn't be tested.");
  ensureNotebookSchema(db);
  const pageSize = Math.min(NOTEBOOK_LIMITS.pageMax, Math.max(1, Math.floor(Number(limit)) || 20));
  const skip = Math.max(0, Math.floor(Number(offset)) || 0);
  const where = filter === "all" ? "" : filter === "couldnt"
    ? " AND status NOT IN ('supported', 'refuted')" : " AND status = ?";
  const args = filter === "supported" || filter === "refuted" ? [RESEARCHER, filter] : [RESEARCHER];
  const total = db.prepare(`SELECT COUNT(*) AS n FROM conkay_research_claims WHERE user_id = ?${where}`).get(...args).n;
  const rows = db.prepare(`SELECT * FROM conkay_research_claims WHERE user_id = ?${where}
    ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`).all(...args, pageSize, skip);
  const level = autonomyLevel();
  return {
    ok: true,
    entries: rows.map(entryOf),
    counts: countsOf(db),
    filter, total, limit: pageSize, offset: skip,
    hasMore: skip + rows.length < total,
    intensity: level,
    note: intensityNote(level),
    limits: { ...NOTEBOOK_LIMITS },
  };
}

/** One entry. Another person's claim reads as not found, never as private. */
export function getNotebookEntry(db, { id } = {}) {
  if (!db) return no("no_database", "No database is available for the notebook.");
  const row = db.prepare("SELECT * FROM conkay_research_claims WHERE id = ? AND user_id = ?")
    .get(String(id || ""), RESEARCHER);
  if (!row) return no("not_found", "That notebook entry is not here.");
  return { ok: true, entry: entryOf(row) };
}

/** Same words, same question: case, spacing, punctuation and accents folded. */
export function normalizeQuestion(question) {
  return String(question || "")
    .replace(/ß/g, "ss").replace(/ẞ/g, "ss")
    .replace(/æ/g, "ae").replace(/Æ/g, "ae")
    .replace(/œ/g, "oe").replace(/Œ/g, "oe")
    .toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
const codePoints = (text) => [...text].length;

const questionView = (row) => ({
  id: row.id, question: row.question, status: row.status,
  reason: row.reason || null, claimId: row.claim_id || null,
  createdAt: row.created_at, decidedAt: row.decided_at ?? null,
});

/**
 * Links are declined structurally, not by enumerating TLDs or schemes:
 * any scheme:// or scheme:token link, a dotted host (any final label,
 * underscore labels included), a spaced/defanged dotted host, an
 * email-shaped token, a host:port / IPv4 (plain, octal, hex-dotted or
 * short numeric forms) / bare-or-bracket IPv6 / hex-or-decimal IPv4
 * address, or a path (absolute Unix incl. single segment, Windows
 * drive either slash or drive-relative, UNC/root backslash, ~ or ~user
 * home, ../ or ./ relative, env-var starts). Defanged ([.] / (.) /
 * [dot] / word "dot"/"at"), unicode dots and middle/bullet dots between
 * host labels are normalized before detection, as are fullwidth forms
 * (NFKC), invisible format/mark characters (Cf, variation selectors
 * and U+034F, stripped in the link normalizer only), percent-encoded
 * bytes (bounded repeat decode, so encoded
 * traversal and encoded host dots surface), semicolon dot segments
 * ("..;/") and collapsed dot runs ("....//"). Decimal and version
 * numbers are not hosts — their dotted labels are numeric — so "1.6
 * versus 0.8", "version 3.1.2", fractions, and/or words, dates, times,
 * ratios, colon-space prose and title abbreviations ("Dr. Smith") stay
 * pending.
 */
/**
 * Env-var / substitution path starts: %HOME%\secret, $HOME/secret,
 * ${HOME}/secret, $(echo HOME)/secret, process substitution
 * <(echo HOME)/secret and >(cat)/secret, special/positional
 * parameters ($9/secret, $$/secret, $?/secret), parameter-expansion
 * operators (${!HOME}/, ${#HOME}/, ${HOME^^}/, ${HOME/foo/bar}/) and
 * ANSI-C / locale quoting ($'HOME'/secret, $"HOME"/secret). Glued
 * prefixes count ("x$HOME/secret") — a separator before the token is
 * not required — and a glued suffix may sit between the token and
 * the slash ("$HOME-suffix/secret", "${HOME}suffix/secret",
 * "$(echo HOME)-suffix/secret", "%HOME%suffix\secret"). The suffix
 * is structural, not a separator list: any non-space, non-slash run
 * glued to the token, with the slash following the run directly
 * ("$HOME!suffix/secret", "${HOME}?suffix/secret",
 * "$(echo HOME)|suffix/secret"), so "$heat-load/runtime" declines
 * like "$HOME/runtime" already did. A space breaks the run, so
 * "$HOME! change" stays prose.
 * Substitutions are parsed with balanced parens (quotes and escapes
 * honoured), so nested "$(echo $(HOME))/" and arithmetic
 * "$((HOME))/" meet the same grammar, with no body length bound
 * below the question cap; an unbalanced quote inside ("$(echo
 * don't)/secret") falls back to a quote-blind scan so the apostrophe
 * cannot hide the closing paren. The slash must follow the token
 * (plus any glued suffix) directly, so "$(heat + load) / runtime",
 * "$(heat) change" and "$HOME-suffix change" stay prose, and a
 * digit parameter before exactly one per-unit segment is a price
 * ("$5/unit", "$10-20/unit", "$5/hour", "$5/unit-change"), not a
 * path — a further segment ("$5/unit/secret") declines.
 */
// Glued run between a token and a directly following slash: any
// non-space, non-slash run, where a quoted segment may carry a space
// inside it ("$HOME\"a b\"/secret"). A literal space outside quotes
// breaks the run, so prose stays prose.
//
// Walked position by position, never as one regular expression: a quote
// can be read as a plain character or as the start of a quoted segment,
// and a pattern that allows both backtracks exponentially, so a short
// crafted question could stall the server. Each position is visited once.
function gluedSlashes(text, start) {
  const slashes = [];
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const at = queue.pop();
    const c = text[at];
    if (c === undefined) continue;
    if (c === "/" || c === "\\") { slashes.push(at); continue; }
    const go = (next) => { if (!seen.has(next)) { seen.add(next); queue.push(next); } };
    if (!/\s/.test(c)) go(at + 1);
    if (c === '"' || c === "'") {
      let end = at + 1;
      while (end < text.length && text[end] !== c) end += text[end] === "\\" ? 2 : 1;
      if (end < text.length) go(end + 1);
    }
  }
  return slashes;
}
/** Every place `head` matches, overlapping included, as end positions. */
function headEnds(text, head) {
  const re = new RegExp(head.source, "gi");
  const ends = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    ends.push(m.index + m[0].length);
    re.lastIndex = m.index + 1;
  }
  return ends;
}
// Braced (any expansion operator inside), percent, ANSI-C/locale quoted,
// special-parameter and named tokens. "$-/secret" is the flags parameter;
// "$-5/unit" is a negative price, judged with the digit prices below.
const ENV_HEADS = [
  /%[a-z_][a-z0-9_]*%/, /\$\{[^}]*\}/, /\$'(?:\\.|[^'\\])*'/, /\$"(?:\\.|[^"\\])*"/,
  /\$[@*#?$!_]/, /\$-(?!\d)/, /\$[a-z_][a-z0-9_]*/,
];
function envPathLike(text) {
  const reachesSlash = (at) => gluedSlashes(text, at).length > 0;
  if (ENV_HEADS.some((head) => headEnds(text, head).some(reachesSlash))) return true;
  // Positional parameters ($9/secret) decline, but "$5/unit" and
  // "$10-20/unit" are prices: exactly one per-unit segment after the
  // slash keeps a digit parameter prose. The glued run after the
  // per-unit segment is structural too — any non-space, non-slash
  // run followed directly by a further slash is depth
  // ("$5/unit!foo/secret" declines), while a space breaks it
  // ("$5/unit! change", "$5/unit, heat/load" stay prose).
  const perUnit = new Set([
    "unit", "units", "hour", "hours", "day", "days", "week", "weeks",
    "month", "months", "year", "years", "minute", "minutes", "second",
    "seconds", "night", "nights", "person", "people", "guest", "guests",
    "student", "students", "member", "members", "item", "items", "each",
    "kg", "g", "lb", "lbs", "ton", "tons", "tonne", "tonnes", "kwh",
    "mwh", "liter", "liters", "litre", "litres", "gallon", "gallons",
    "mile", "miles", "km", "m", "ft", "acre", "acres", "hectare",
    "hectares", "seat", "seats", "ticket", "tickets", "copy", "copies",
    "page", "pages", "word", "words", "device", "devices", "machine",
    "machines", "run", "runs", "test", "tests", "sample", "samples",
    "batch", "batches", "part", "parts", "piece", "pieces", "box",
    "boxes", "bag", "bags", "bottle", "bottles", "can", "cans", "dose",
    "doses", "meal", "meals", "ride", "rides", "trip", "trips", "visit",
    "visits", "session", "sessions", "class", "classes", "course",
    "courses", "book", "books", "watt", "watts", "kw", "mw",
  ]);
  for (const at of headEnds(text, /\$-?\d/)) {
    for (const slash of gluedSlashes(text, at)) {
      const word = /^[a-z]+/i.exec(text.slice(slash + 1))?.[0];
      if (!word) continue;
      if (!perUnit.has(word.toLowerCase()) || reachesSlash(slash + 1 + word.length)) return true;
    }
  }
  // Command and process substitution: $(…), <(…), >(…), balanced
  // parens, optional glued suffix before the slash.
  const closeOf = (open, honourQuotes) => {
    let depth = 0;
    let quote = null;
    for (let j = open + 1; j < text.length; j += 1) {
      const c = text[j];
      if (quote) {
        if (c === "\\") j += 1;
        else if (c === quote) quote = null;
        continue;
      }
      if (honourQuotes && (c === '"' || c === "'")) { quote = c; continue; }
      if (c === "\\") { j += 1; continue; }
      if (c === "(") depth += 1;
      else if (c === ")") {
        depth -= 1;
        if (depth === 0) return j;
      }
    }
    return -1;
  };
  for (const token of ["$(", "<(", ">("]) {
    for (let i = text.indexOf(token); i !== -1; i = text.indexOf(token, i + 2)) {
      // Quote-aware first ("$(echo \")\")/secret"); if an unbalanced
      // quote hides the close ("$(echo don't)/secret"), quote-blind.
      let close = closeOf(i, true);
      if (close === -1) close = closeOf(i, false);
      if (close !== -1 && reachesSlash(close + 1)) return true;
    }
  }
  return false;
}
function linkLike(rawText) {
  // Two decode passes: plain, and one where percent-decoded
  // whitespace bytes become a non-space placeholder, so decoding
  // cannot invent a prose break inside a glued run the raw text
  // never had ("$HOME%20suffix/secret", double-encoded "%2520",
  // encoded NBSP "%c2%a0"). The plain pass keeps every decline
  // that relies on the decoded space itself (spaced hosts); a
  // literal space still breaks the run in both passes, and an
  // encoded space with no slash after the run ("$5/unit%20
  // change", "50%20 of load") stays prose.
  return linkGrammar(rawText, false) || linkGrammar(rawText, true);
}
function linkGrammar(rawText, placeholder) {
  // Percent-decode ASCII bytes a bounded number of times so encoded
  // traversal ("..%2f", "%2e%2e/") and encoded host dots
  // ("secret%2etechnology") meet the same grammar as their plain
  // forms. A lone "%" ("50% of") is not a hex pair and stays.
  // Invisible format characters (zero-width space/joiner, soft
  // hyphen, word joiner — Unicode Cf) and invisible marks
  // (variation selectors U+FE00–FE0F / U+E0100–E01EF, combining
  // grapheme joiner U+034F) break host/path grammar on plain paste
  // shapes ("secret\u200b.technology", "secret\ufe0f.technology"),
  // so the link normalizer strips them. Visible combining marks
  // (accents) stay. Question text and counting untouched.
  let decoded = String(rawText).normalize("NFKC")
    .replace(/[\p{Cf}\u034f\ufe00-\ufe0f\u{E0100}-\u{E01EF}]/gu, "");
  for (let i = 0; i < 3; i += 1) {
    const next = decoded.replace(/%([0-9a-f]{2})/gi, (m, hex) => {
      const byte = parseInt(hex, 16);
      // Whitespace bytes (tab..CR, space, NBSP) placeholder in pass two.
      if (placeholder && [0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0].includes(byte)) return "\uE000";
      return String.fromCharCode(byte);
    });
    if (next === decoded) break;
    decoded = next;
  }
  const text = decoded
    // Overlong UTF-8 slash/backslash bytes and unicode slashes meet
    // the same path grammar; a fraction slash becomes "1/2", pending.
    .replace(/\u00c0\u00af/g, "/").replace(/\u00c0\u009c/g, "\\")
    .replace(/[\u2044\u2215\u29f8]/g, "/")
    // Semicolon dot segments and collapsed dot runs are traversal.
    .replace(/\.\.;/g, "../")
    .replace(/\.{3,}\/+/g, "../")
    .replace(/[\u3002\uff0e\u2024\uff61]/g, ".")
    .replace(/\[\s*(?:\.|dot)\s*\]|\(\s*(?:\.|dot)\s*\)|\{\s*(?:\.|dot)\s*\}/gi, ".")
    // Middle/bullet dot between host labels only — "3 N·m" is a unit.
    .replace(/([a-z0-9_-]+)[\u00b7\u2022]([a-z]{2,})/gi, "$1.$2")
    // Defanged word forms: "secret dot technology", then
    // "secret at host.technology" (from "secret at host dot technology").
    .replace(/\b([a-z0-9_-]+)\s+dot\s+([a-z]{2,})\b/gi, "$1.$2")
    .replace(/\b([a-z0-9._%+-]+)\s+at\s+([a-z0-9_-]+\.[a-z]{2,})\b/gi, "$1@$2");
  if (/\b[a-z][a-z0-9+.-]*:\/\//i.test(text)) return true;
  // Scheme-colon token with no space after the colon (javascript:…,
  // data:…, tel:+…, magnet:?…, https:secret). Time ("12:30"), ratio
  // ("3:2") and colon-space prose ("Note: heating") stay pending:
  // the scheme is letter-led with at least two characters and the
  // value does not start with a digit or whitespace.
  if (/\b[a-z][a-z0-9+.-]+:[^\s\d]/i.test(text)) return true;
  if (/www\.|mailto:|\S+@\S+/i.test(text)) return true;
  if (/(?:^|[\s("'])[a-z]:[\\/]/i.test(text) || /\\\\[^\s\\]+\\/.test(text)) return true;
  // Drive-relative (C:secret\file), root backslash (\secret\file).
  if (/(?:^|[\s("'])[a-z]:[\w.-]+[\\/]/i.test(text)) return true;
  if (/(?:^|[\s("'])\\[^\s\\]+\\/.test(text)) return true;
  // Home/relative paths, incl. ~user/file and the dir-stack forms
  // ~+/file, ~+1/file, ~-1/file. The segment glued to the tilde is
  // the same structural run as the env suffix — any non-space,
  // non-slash run with the slash directly after it
  // ("~+a!b/secret", "~+#suffix/secret") — and a space breaks it
  // ("~+a!b change" stays prose). "x~y/z" is prose: the tilde must
  // open the token.
  if (/(?:^|[\s("'])\.{1,2}[\\/]\S/.test(text)) return true;
  if (headEnds(text, /(?:^|[\s("'])~/).some((at) =>
    gluedSlashes(text, at).some((slash) => /\S/.test(text[slash + 1] || "")))) return true;
  // Env-var / command-substitution path starts (see envPathLike):
  // glued, nested, arithmetic and long forms included.
  if (envPathLike(text)) return true;
  // Absolute Unix path, single segment included (/secret, /etc/passwd).
  if (/(?:^|\s)\/[A-Za-z][A-Za-z0-9._-]{1,}(?:\/[A-Za-z0-9._-]+)*\b/.test(text)) return true;
  if (/\b(?:localhost|[a-z][a-z0-9-]*):\d{1,5}\b/i.test(text)) return true;
  // Dotted quad with a port is an address outright; the bare quad
  // is judged in the numeric loop below, where a unit or "version"
  // beside it ("10.0.0.5 degrees", "version 1.2.3.4") keeps it prose.
  if (/\b\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}\b/.test(text)) return true;
  // Bare IPv6: a "::" compression ("::1", "fe80::1") or four-plus
  // colon-separated hex groups with a letter or six-plus groups
  // ("2001:db8:…:7348"). Time ("12:30") and ratio ("3:2") carry one
  // colon and stay pending.
  if (/(?:^|[\s("'])(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?(?=$|[\s)"'.,?])/i.test(text)) return true;
  for (const token of text.match(/\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){3,}\b/gi) || []) {
    const groups = token.split(":");
    if (groups.length >= 6 || /[a-f]/i.test(token)) return true;
  }
  // Numeric IPv4 in its other written forms: octal ("0177.0.0.1"),
  // hex-dotted ("0x7f.0.0.1") and short ("127.1", "192.168.1").
  // Four numeric labels each within a byte in their radix are an
  // address, as is the plain dotted-quad shape. A unit or "version"
  // beside any numeric token keeps it a measurement or a version:
  // "10.0.0.5 degrees", "version 1.2.3.4" and "version 127.1" pend.
  // Three-label short forms need an address-shaped signal — a
  // reserved first octet, a first label of 100+, a later label past
  // a byte, or a radix marker — and a dotted calendar date in any
  // order ("2026.12.25", "31.12.2026", "12.25.2026") is a date.
  // Two labels are a decimal number ("100.200 hotter", "192.168
  // change") unless the loopback first octet or a radix marker
  // makes it an address ("127.1", "0x7f.1").
  const radixValue = (label) => {
    if (/^0x[0-9a-f]+$/i.test(label)) return parseInt(label, 16);
    if (/^0[0-7]+$/.test(label)) return parseInt(label, 8);
    if (/^\d+$/.test(label)) return Number(label);
    return null;
  };
  const reservedFirst = new Set([10, 100, 127, 169, 172, 192]);
  const unitAfter = /^\s*(?:degrees?|°|%|percent|kg|kw|mw|w|m|km|mm|cm|s|ms|hz|pa|kpa|mpa|v|a|j|kj|kwh|mwh|rpm|versus|vs\.?|than)\b/i;
  for (const m of text.matchAll(/(?<![\w.])(0x[0-9a-f]+|\d+)(?:\.(0x[0-9a-f]+|\d+)){1,3}(?![\w.])/gi)) {
    const labels = m[0].split(".");
    const values = labels.map(radixValue);
    if (values.some((v) => v === null)) continue;
    const marked = labels.some((label) => /^0x/i.test(label) || /^0\d/.test(label));
    const after = text.slice(m.index + m[0].length);
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    // "version 1.2.3.4", "the version: 1.2.3.4", "version = 1.2.3.4".
    if (/\bversion\s*[:=]?\s*$/i.test(before) || unitAfter.test(after)) continue;
    if (labels.length === 4) {
      if (values.every((v) => v <= 255)) return true;
      if (labels.every((label) => /^\d{1,3}$/.test(label))) return true;
      continue;
    }
    if (labels.length === 3) {
      // A dotted calendar date in any order is a date, not an address.
      const [a, b, c] = values;
      const year = (v) => v >= 1900 && v <= 2099;
      if ((year(a) && b >= 1 && b <= 12 && c >= 1 && c <= 31)
        || (year(c) && ((a >= 1 && a <= 31 && b >= 1 && b <= 12)
          || (a >= 1 && a <= 12 && b >= 1 && b <= 31)))) continue;
      if (marked || reservedFirst.has(values[0]) || values[0] >= 100
        || values.slice(1).some((v) => v > 255)) return true;
      continue;
    }
    if (marked || values[0] === 127) return true;
  }
  // Bracket IPv6 ([::1], [2001:db8::1]), hex IPv4 (0x7f000001) and
  // decimal IPv4 (2130706433, value within the IPv4 range).
  if (/\[(?:[0-9a-f]{0,4}:){2,}[0-9a-f:]*\]/i.test(text)) return true;
  if (/\b0x[0-9a-f]{8}\b/i.test(text)) return true;
  for (const token of text.match(/\b\d{10}\b/g) || []) {
    if (Number(token) <= 4294967295) return true;
  }
  if (/\blocalhost(?:[/:?#]|\b)/i.test(text)) return true;
  // Spaced dotted host, but not an abbreviation chain (e.g. / U.S.):
  // the label before the spaced dot must not itself follow "x.".
  // Title abbreviations before a capitalized word ("Dr. Smith",
  // "St. Louis") are prose, not a spaced host.
  const titles = new Set([
    "dr", "mr", "mrs", "ms", "prof", "st", "approx", "etc", "fig",
    "no", "vs", "dept", "est", "jr", "sr", "hon", "rev",
  ]);
  for (const m of text.matchAll(/(?<![a-z]\.)\b([a-z0-9][a-z0-9-]*)\s+\.\s*([a-z]{2,})\b/gi)) {
    if (!titles.has(m[1].toLowerCase())) return true;
  }
  for (const m of text.matchAll(/(?<![a-z]\.)\b([a-z0-9][a-z0-9-]*)\s*\.\s+([a-z]{2,})\b/g)) {
    if (!titles.has(m[1].toLowerCase())) return true;
  }
  for (const token of text.match(/\b[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9][a-z0-9_-]*)+(?:[/:?#]\S*)?/gi) || []) {
    const host = token.split(/[/:?#]/)[0];
    const labels = host.split(".");
    // First label must carry a letter: "3.5kW/2.5kW" is a ratio of
    // quantities, not a host with a path.
    if (!/[a-z]/i.test(labels[0])) continue;
    if (/^[a-z]{2,}$/i.test(labels.at(-1)) && labels.some((label) => /[a-z]/i.test(label))) return true;
    if (/[/:?#]/.test(token) && labels.some((label) => /[a-z]/i.test(label))) return true;
  }
  return false;
}
function declineReason(text) {
  if (codePoints(text) > NOTEBOOK_LIMITS.questionMax) {
    return `Too long — a suggested question is at most ${NOTEBOOK_LIMITS.questionMax} characters, so it can become one testable idea.`;
  }
  if (linkLike(text)) return "Links are not accepted here — say the question in your own words.";
  if (codePoints(text) < NOTEBOOK_LIMITS.questionMin) return "Too short to test — say a little more about what should be checked.";
  return null;
}

/**
 * Suggest a question. Saved pending for the picker, or declined with a
 * reason only the suggester sees. The same normalized words from the same
 * person return the existing question, even at the rate cap; another
 * person's identical words are their own row and are never revealed.
 * Suggesting never triggers a run, whatever the autonomy setting.
 */
export function suggestQuestion(db, { userId, question, now = Date.now() } = {}) {
  const me = signedIn(userId);
  if (!me) return no("auth_required", "Sign in to suggest a question.");
  if (!db) return no("no_database", "No database is available for the notebook.");
  ensureNotebookSchema(db);
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  const raw = String(question || "").replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
  if (!raw) return no("question_needed", "Write the question first.");
  if (codePoints(raw) > NOTEBOOK_LIMITS.questionInputMax) {
    return no("question_too_long",
      `That is far longer than a suggested question can be (at most ${NOTEBOOK_LIMITS.questionMax} characters). Nothing was saved.`);
  }
  const hash = crypto.createHash("sha256").update(normalizeQuestion(raw)).digest("hex");
  const reason = declineReason(raw);
  const at = Math.floor(now / 1000);
  const write = db.transaction(() => {
    const existing = db.prepare("SELECT * FROM lab_notebook_questions WHERE user_id = ? AND normalized_hash = ?").get(me, hash);
    if (existing) return { row: existing, already: true };
    const recent = db.prepare("SELECT COUNT(*) AS n FROM lab_notebook_questions WHERE user_id = ? AND created_at > ?")
      .get(me, at - DAY_SECONDS).n;
    if (recent >= NOTEBOOK_LIMITS.questionsPerDay) return { rateLimited: true, recent };
    const id = `nbq_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    db.prepare(`INSERT INTO lab_notebook_questions
      (id, user_id, question, normalized_hash, status, reason, claim_id, created_at, decided_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
      .run(id, me, raw, hash, reason ? "declined" : "pending", reason, at, reason ? at : null);
    return { row: db.prepare("SELECT * FROM lab_notebook_questions WHERE id = ?").get(id), already: false };
  });
  let out;
  try { out = write.immediate(); } catch (err) {
    if (String(err?.code || "").includes("SQLITE_BUSY")) {
      return no("busy_try_again", "Your question is being saved right now. Wait a moment and press again.");
    }
    throw err;
  }
  if (out.rateLimited) {
    return no("rate_limited",
      `You have suggested ${NOTEBOOK_LIMITS.questionsPerDay} questions in the last day, which is the limit. Nothing was saved; try again tomorrow.`,
      { limit: NOTEBOOK_LIMITS.questionsPerDay });
  }
  return {
    ok: true,
    question: questionView(out.row),
    alreadySuggested: out.already,
    note: out.row.status === "pending"
      ? "Saved for the picker. Concord tests an idea when its autonomy setting allows — this does not promise your question will be the one tested, or when."
      : "Turned down for the reason shown. Only you can see it.",
  };
}

/** Your own suggested questions, newest first. Nobody else's, ever. */
export function listMyQuestions(db, { userId, limit = 20, offset = 0 } = {}) {
  const me = signedIn(userId);
  if (!me) return no("auth_required", "Sign in to see your suggested questions.");
  if (!db) return no("no_database", "No database is available for the notebook.");
  ensureNotebookSchema(db);
  const pageSize = Math.min(NOTEBOOK_LIMITS.pageMax, Math.max(1, Math.floor(Number(limit)) || 20));
  const skip = Math.max(0, Math.floor(Number(offset)) || 0);
  const total = db.prepare("SELECT COUNT(*) AS n FROM lab_notebook_questions WHERE user_id = ?").get(me).n;
  const rows = db.prepare(`SELECT * FROM lab_notebook_questions WHERE user_id = ?
    ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`).all(me, pageSize, skip);
  return { ok: true, questions: rows.map(questionView), total, limit: pageSize, offset: skip, hasMore: skip + rows.length < total };
}

/**
 * Check this myself: the same test with the same inputs, run again now.
 * The recorded verdict is compared, never overwritten; no claim or DTU is
 * written. An unavailable solver is couldn't-test-now, never refuted.
 * Every attempt is recorded (lab_notebook_checks) and rate-limited; a
 * running check on the same entry answers busy instead of double-running.
 */
export async function checkMyself(db, { userId, claimId, run = runEngine, reachable, well, now = Date.now() } = {}) {
  const me = signedIn(userId);
  if (!me) return no("auth_required", "Sign in to check a test yourself.");
  if (!db) return no("no_database", "No database is available for the notebook.");
  ensureNotebookSchema(db);
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  const row = db.prepare("SELECT * FROM conkay_research_claims WHERE id = ? AND user_id = ?")
    .get(String(claimId || ""), RESEARCHER);
  if (!row) return no("not_found", "That notebook entry is not here.");
  const detail = parse(row.detail_json, {}) || {};
  const read = detail.hypothesis ? readHypothesis(detail.hypothesis) : { ok: false };
  if (!read.ok) return no("no_test_recorded", "No test was recorded for this entry, so there is nothing to re-run.");
  const h = read.hypothesis, exp = EXPERIMENTS[h.experiment];
  const at = Math.floor(now / 1000);
  const checkId = `nbc_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const claim = db.transaction(() => {
    db.prepare(`UPDATE lab_notebook_checks SET status = 'couldnt_test_now', reason = 'The earlier check did not finish.', finished_at = ?
      WHERE claim_id = ? AND status = 'running' AND created_at <= ?`).run(at, row.id, at - CHECK_STALE_SECONDS);
    const recent = db.prepare("SELECT COUNT(*) AS n FROM lab_notebook_checks WHERE user_id = ? AND created_at > ?")
      .get(me, at - DAY_SECONDS).n;
    if (recent >= NOTEBOOK_LIMITS.checksPerDay) return { rateLimited: true };
    const running = db.prepare("SELECT id FROM lab_notebook_checks WHERE claim_id = ? AND status = 'running'").get(row.id);
    if (running) return { busy: true };
    db.prepare(`INSERT INTO lab_notebook_checks (id, user_id, claim_id, status, created_at) VALUES (?, ?, ?, 'running', ?)`)
      .run(checkId, me, row.id, at);
    return { claimed: true };
  });
  let gate;
  try { gate = claim.immediate(); } catch (err) {
    if (String(err?.code || "").includes("SQLITE_BUSY")) {
      return no("busy_try_again", "This test is being checked right now. Wait a moment and press again.");
    }
    throw err;
  }
  if (gate.rateLimited) {
    return no("rate_limited",
      `You have checked ${NOTEBOOK_LIMITS.checksPerDay} tests in the last day, which is the limit. Nothing was run; try again tomorrow.`,
      { limit: NOTEBOOK_LIMITS.checksPerDay });
  }
  if (gate.busy) return no("busy_try_again", "This test is being checked right now, so it was not run twice. Wait a moment and press again.");

  const recorded = {
    status: statusOf(String(row.status || "")), label: labelOf(statusOf(String(row.status || ""))),
    measured: finite(detail.measured) ? detail.measured : null,
    value: finite(row.value) ? row.value : null,
  };
  const finish = (check) => {
    try {
      db.prepare(`UPDATE lab_notebook_checks SET status = ?, verdict = ?, measured = ?, reason = ?, finished_at = ?
        WHERE id = ? AND user_id = ?`)
        .run(check.status, check.verdict, check.measured, check.reason, Math.floor(Date.now() / 1000), checkId, me);
    } catch { /* the answer below is the record the person sees; the row expires as stale */ }
    return { ok: true, entry: entryOf(row), check: { id: checkId, ...check, recorded } };
  };
  const couldnt = (reason) => finish({
    status: "couldnt_test_now", verdict: null, measured: null, value: null, baselineValue: null,
    sameVerdict: null, engine: { name: exp.engine, op: exp.op, version: null }, reason,
  });
  // A person is waiting on this press, so it is bounded far tighter than
  // the daily cycle's ten minutes: availability and the engine's own
  // reference case first (the cycle's own gates), then ninety seconds a
  // run. Injected test runs skip the gates unless they inject them too.
  if (run === runEngine || reachable || well) {
    const reach = reachable || ((ids) => reachableEngines(ids));
    const healthy = well || ((id) => engineIsWell(id, {
      run: (i, op, inputs) => runEngine(i, op, inputs, { timeoutMs: 60_000 }),
    }));
    let available = [];
    try { available = await reach([exp.engine]); } catch { available = []; }
    if (!available.includes(exp.engine)) {
      return couldnt(`The ${exp.engine} solver isn't available here right now, so this couldn't be tested. The recorded result stands.`);
    }
    let health;
    try { health = await healthy(exp.engine); } catch { health = { ok: false }; }
    if (!health?.ok) {
      return couldnt(`The ${exp.engine} solver isn't passing its own reference case right now, so this couldn't be tested. The recorded result stands.`);
    }
  }
  try {
    const results = [];
    for (const values of [h.inputs, h.comparedTo].filter(Boolean)) {
      const r = await run(exp.engine, exp.op, exp.request(values), { timeoutMs: 90_000, fresh: true });
      if (!r || r.status !== "PASS") {
        const why = String(r?.reason || "");
        return couldnt(why.startsWith("engine_unavailable")
          ? "That solver is not available right now, so the test could not be run again. The recorded result stands."
          : why.startsWith("engine_not_converged")
            ? "The solver did not settle on an answer this time. The recorded result stands."
            : "The solver gave no answer this time, so nothing was decided. The recorded result stands.");
      }
      results.push(r);
    }
    const [result, baseline = null] = results;
    const value = readOutput(h, result.outputs);
    const found = judge(h, value, baseline && readOutput(h, baseline.outputs));
    if (!found) return couldnt("The solver's answer could not be compared with the prediction this time. The recorded result stands.");
    return finish({
      status: "checked",
      verdict: found.verdict,
      measured: found.measured,
      value,
      baselineValue: baseline ? readOutput(h, baseline.outputs) : null,
      sameVerdict: found.verdict === recorded.status,
      engine: { name: exp.engine, op: exp.op, version: versionOf(result.provenance?.version) },
      reason: null,
    });
  } catch {
    return couldnt("The test could not be run again right now. The recorded result stands.");
  }
}
