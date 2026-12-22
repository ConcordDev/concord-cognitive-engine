// server/lib/research/citation-files.js
//
// Reference files in and out: BibTeX, RIS and CSL-JSON, the three formats
// Zotero, Overleaf, EndNote and Word plug-ins all read. Pure functions: no
// state, no network. research.js owns the library; this file only turns
// library references into text and text back into works.
//
// An author is { family, given, suffix?, literal? }. `literal` is a name that
// must not be split (an organisation, or a single name such as Plato).

export const CITATION_FILE_FORMATS = {
  bibtex: { extension: "bib", mime: "application/x-bibtex", label: "BibTeX" },
  ris: { extension: "ris", mime: "application/x-research-info-systems", label: "RIS" },
  csljson: { extension: "json", mime: "application/vnd.citationstyles.csl+json", label: "CSL JSON" },
};

export const MAX_IMPORT_CHARS = 5_000_000;
export const MAX_IMPORT_ENTRIES = 2000;

const str = (v) => String(v == null ? "" : v).trim();
const oneLine = (v) => str(v).replace(/\s+/g, " ");
const yearOf = (v) => {
  const m = str(v).match(/\b(\d{4})\b/);
  return m ? Number(m[1]) : null;
};

// ── arXiv ─────────────────────────────────────────────────────────────

const ARXIV_ID = "(?:\\d{4}\\.\\d{4,5}|[a-z-]+(?:\\.[A-Z]{2})?/\\d{7})";

/** The arXiv id a reference carries, without a version suffix, or null. */
export function arxivIdOf(ref) {
  const from = (v, re) => str(v).match(re)?.[1] || null;
  return from(ref?.arxivId, new RegExp(`^(?:arxiv:)?(${ARXIV_ID})(?:v\\d+)?$`, "i"))
    || from(ref?.doi, new RegExp(`10\\.48550/arxiv\\.(${ARXIV_ID})(?:v\\d+)?$`, "i"))
    || from(ref?.url, new RegExp(`^https?://(?:www\\.|export\\.)?arxiv\\.org/(?:abs|pdf)/(${ARXIV_ID})(?:v\\d+)?(?:\\.pdf)?/?$`, "i"));
}

/** A paper that exists only on arXiv, as far as the record says. */
export function isArxivPreprint(ref) {
  if (!arxivIdOf(ref)) return false;
  const venue = str(ref.journal);
  return !venue || /^arxiv\b/i.test(venue);
}

/** arXiv registers this DOI for every paper it holds. */
export const arxivDoi = (id) => `10.48550/arXiv.${id}`;

// ── Keys ──────────────────────────────────────────────────────────────

const LETTER_FOLD = { "ł": "l", "ø": "o", "đ": "d", "ð": "d", "þ": "th", "ß": "ss", "æ": "ae", "œ": "oe", "ı": "i" };
function asciiFold(v) {
  return str(v).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[łøđðþßæœı]/g, (c) => LETTER_FOLD[c]).replace(/[^a-z]/g, "");
}

/** "vaswani2017". Falls back to "ref" for names with no Latin letters. */
export function citationKeyFor(ref, authors) {
  const first = authors[0];
  const name = first ? asciiFold(first.literal ? first.family.split(/\s+/).pop() : first.family) : "";
  return `${name || "ref"}${ref.year || ""}`;
}

/** One key per reference: a repeat gets a, b, … (vaswani2017, vaswani2017a). */
export function uniqueKeys(keys) {
  const used = new Set();
  return keys.map((k) => {
    let out = k;
    for (let n = 0; used.has(out); n += 1) {
      let s = "";
      for (let i = n; i >= 0; i = Math.floor(i / 26) - 1) s = String.fromCharCode(97 + (i % 26)) + s;
      out = `${k}${s}`;
    }
    used.add(out);
    return out;
  });
}

// ── BibTeX out ────────────────────────────────────────────────────────

const LATEX_OUT = { "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
const latexEscape = (v) => oneLine(v)
  .replace(/[\\~^]|[&%$#_{}]/g, (c) => LATEX_OUT[c] || `\\${c}`);

// BibTeX styles lowercase titles. In a sentence-case title, a capital after the
// first word is a real name ("Go"), so it is braced. In a Title Case title only
// words with an inner capital are ("BERT", "ImageNet").
function bibtexTitle(title) {
  const words = oneLine(title).split(" ");
  const rest = words.slice(1).filter((w) => /\p{L}/u.test(w));
  const capital = (w) => /^[^\p{L}]*\p{Lu}/u.test(w);
  const titleCase = rest.length > 0 && rest.filter(capital).length > rest.length / 2;
  return words.map((w, i) => {
    const inner = /\p{L}.*\p{Lu}/u.test(w);
    const name = !titleCase && i > 0 && capital(w) && !/[:.?!]$/.test(words[i - 1]);
    return inner || name ? `{${latexEscape(w)}}` : latexEscape(w);
  }).join(" ");
}

function bibtexName(a) {
  if (a.literal || !str(a.given)) return `{${latexEscape(a.family)}}`;
  // A name containing " and " would be read as two authors.
  const part = (v) => (/\sand\s/i.test(v) ? `{${latexEscape(v)}}` : latexEscape(v));
  return [part(a.family), a.suffix ? latexEscape(a.suffix) : null, part(a.given)].filter(Boolean).join(", ");
}

const BIBTEX_TYPE = {
  article: "article", book: "book", chapter: "incollection", conference: "inproceedings",
  thesis: "phdthesis", report: "techreport", webpage: "misc", preprint: "misc", dataset: "misc",
};
const VENUE_FIELD = {
  article: "journal", incollection: "booktitle", inproceedings: "booktitle",
  phdthesis: "school", techreport: "institution", book: "publisher", misc: "howpublished",
};

export function toBibtex(ref, authors, key = citationKeyFor(ref, authors)) {
  const eprint = arxivIdOf(ref);
  const preprint = isArxivPreprint(ref);
  const kind = preprint ? "misc" : (BIBTEX_TYPE[ref.type] || "article");
  const venue = preprint ? "" : str(ref.journal);
  const doi = str(ref.doi) || (preprint ? arxivDoi(eprint) : "");
  const url = preprint ? `https://arxiv.org/abs/${eprint}` : str(ref.url);
  const fields = [
    ["title", bibtexTitle(ref.title)],
    ["author", authors.map(bibtexName).join(" and ")],
    ["year", ref.year ? String(ref.year) : ""],
    [VENUE_FIELD[kind], venue ? latexEscape(venue) : ""],
    ["volume", latexEscape(ref.volume)],
    ["number", latexEscape(ref.issue)],
    ["pages", latexEscape(ref.pages).replace(/\s*[-–—]+\s*/g, "--")],
    ["doi", doi],
    ["eprint", eprint || ""],
    ["archivePrefix", eprint ? "arXiv" : ""],
    ["primaryClass", eprint ? str(ref.primaryClass) : ""],
    ["url", url.replace(/[{}\s]/g, encodeURIComponent)],
  ].filter(([, v]) => v);
  return `@${kind}{${key},\n${fields.map(([k, v]) => `  ${k}={${v}}`).join(",\n")}\n}`;
}

// ── RIS out ───────────────────────────────────────────────────────────

const RIS_TYPE = {
  article: "JOUR", book: "BOOK", chapter: "CHAP", conference: "CONF", thesis: "THES",
  report: "RPRT", webpage: "ELEC", preprint: "UNPB", dataset: "DATA",
};
const risName = (a) => (a.literal || !str(a.given)
  ? oneLine(a.family) + (a.literal && /,/.test(a.family) ? "," : "")
  : [oneLine(a.family), oneLine(a.given), a.suffix].filter(Boolean).join(", "));

export function toRis(ref, authors) {
  const eprint = arxivIdOf(ref);
  const preprint = isArxivPreprint(ref);
  const type = preprint ? "UNPB" : (RIS_TYPE[ref.type] || "JOUR");
  const [sp, ep] = str(ref.pages).split(/\s*[-–—]+\s*/);
  const lines = [["TY", type]];
  for (const a of authors) lines.push(["AU", risName(a)]);
  lines.push(
    ["PY", ref.year], ["TI", ref.title],
    [type === "BOOK" || preprint ? "PB" : "T2", preprint ? "arXiv" : ref.journal],
    ["VL", ref.volume], ["IS", ref.issue], ["SP", sp], ["EP", ep],
    ["DO", str(ref.doi) || (preprint ? arxivDoi(eprint) : "")],
    ["UR", preprint ? `https://arxiv.org/abs/${eprint}` : ref.url],
    ["AN", eprint ? `arXiv:${eprint}` : ""],
    ["AB", ref.abstract],
  );
  for (const t of ref.tags || []) lines.push(["KW", t]);
  return `${lines.filter(([, v]) => oneLine(v)).map(([k, v]) => `${k}  - ${oneLine(v)}`).join("\r\n")}\r\nER  - \r\n`;
}

// ── CSL-JSON out ──────────────────────────────────────────────────────

const CSL_TYPE = {
  article: "article-journal", book: "book", chapter: "chapter", conference: "paper-conference",
  thesis: "thesis", report: "report", webpage: "webpage", preprint: "article", dataset: "dataset",
};

export function toCsl(ref, authors, key = citationKeyFor(ref, authors)) {
  const eprint = arxivIdOf(ref);
  const preprint = isArxivPreprint(ref);
  const type = preprint ? "article" : (CSL_TYPE[ref.type] || "article-journal");
  const out = {
    id: key, type, title: oneLine(ref.title),
    author: authors.map((a) => (a.literal || !str(a.given)
      ? { literal: oneLine(a.family) }
      : { family: a.family, given: a.given, ...(a.suffix ? { suffix: a.suffix } : {}) })),
    issued: ref.year ? { "date-parts": [[ref.year]] } : undefined,
    [preprint || type === "book" || type === "thesis" || type === "report" ? "publisher" : "container-title"]:
      preprint ? "arXiv" : str(ref.journal) || undefined,
    volume: str(ref.volume) || undefined, issue: str(ref.issue) || undefined, page: str(ref.pages) || undefined,
    DOI: str(ref.doi) || (preprint ? arxivDoi(eprint) : undefined),
    URL: preprint ? `https://arxiv.org/abs/${eprint}` : str(ref.url) || undefined,
    number: eprint ? `arXiv:${eprint}` : undefined,
    abstract: str(ref.abstract) || undefined,
    keyword: (ref.tags || []).join(", ") || undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

// ── LaTeX to text ─────────────────────────────────────────────────────

const ACCENT = { "`": "\u0300", "'": "\u0301", "^": "\u0302", "~": "\u0303", "=": "\u0304", u: "\u0306", ".": "\u0307", '"': "\u0308", r: "\u030a", H: "\u030b", v: "\u030c", d: "\u0323", c: "\u0327", k: "\u0328", b: "\u0331" };
const SYMBOL = {
  ss: "ß", o: "ø", O: "Ø", l: "ł", L: "Ł", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", aa: "å", AA: "Å", i: "i", j: "j",
  dh: "ð", DH: "Ð", th: "þ", TH: "Þ", dj: "đ", DJ: "Đ",
  textbackslash: "\\", textasciitilde: "~", textasciicircum: "^", textendash: "–", textemdash: "—",
  textquoteright: "’", textquoteleft: "‘", textquotedblleft: "“", textquotedblright: "”", ldots: "…", dots: "…",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", kappa: "κ", lambda: "λ",
  mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ",
  omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", times: "×", pm: "±",
  to: "→", rightarrow: "→", infty: "∞", sim: "~", approx: "≈", leq: "≤", geq: "≥", ell: "ℓ", cdot: "·",
};

/** Plain text of a BibTeX field value. Unknown commands keep their argument. */
export function latexToText(raw) {
  const s = str(raw);
  let out = "";
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "{" || c === "}" || c === "$") { i += 1; continue; }
    if (c === "~") { out += " "; i += 1; continue; }
    if (c !== "\\") {
      if (s.startsWith("---", i)) { out += "—"; i += 3; } else if (s.startsWith("--", i)) { out += "–"; i += 2; } else { out += c; i += 1; }
      continue;
    }
    const n = s[i + 1] || "";
    if (/[&%$#_{} ]/.test(n)) { out += n; i += 2; continue; }
    const word = /[a-zA-Z]/.test(n) ? s.slice(i + 1).match(/^[a-zA-Z]+/)[0] : n;
    i += 1 + word.length;
    if (Object.hasOwn(ACCENT, word)) {
      while (s[i] === " " || s[i] === "{") i += 1;
      let base = s[i] || "";
      if (base === "\\" && /^\\[ij](?![a-zA-Z])/.test(s.slice(i))) { base = s[i + 1]; i += 1; } // \'{\i}
      if (/\p{L}/u.test(base)) { out += (base + ACCENT[word]).normalize("NFC"); i += 1; }
      continue;
    }
    if (Object.hasOwn(SYMBOL, word)) out += SYMBOL[word];
    if (s[i] === " ") i += 1; // the space only ended the command
  }
  return oneLine(out);
}

// ── BibTeX in ─────────────────────────────────────────────────────────

const TYPE_FROM_BIBTEX = {
  article: "article", book: "book", inbook: "chapter", incollection: "chapter", inproceedings: "conference",
  conference: "conference", proceedings: "book", phdthesis: "thesis", mastersthesis: "thesis", thesis: "thesis",
  techreport: "report", report: "report", online: "webpage", electronic: "webpage", www: "webpage",
  dataset: "dataset", unpublished: "preprint",
};

// Split at a separator only outside braces.
function splitTop(s, re) {
  const parts = [];
  let depth = 0; let start = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === "\\") { i += 1; continue; }
    if (s[i] === "{") depth += 1;
    else if (s[i] === "}") depth -= 1;
    else if (depth === 0) {
      re.lastIndex = i;
      const m = re.exec(s);
      if (m) { parts.push(s.slice(start, i)); i += m[0].length - 1; start = i + 1; }
    }
  }
  parts.push(s.slice(start));
  return parts;
}

const PARTICLE = /^(?:van|von|der|den|ten|ter|de|del|della|di|da|du|la|le|bin|ibn|al)$/i;

function bibtexAuthor(raw) {
  const s = str(raw);
  if (!s || /^others$/i.test(s)) return null;
  // {World Health Organization}: braced whole means one name.
  if (s[0] === "{" && splitTop(s, /[\s,]/y).length === 1) return { family: latexToText(s), given: "", literal: true };
  const parts = splitTop(s, /,/y).map(latexToText);
  if (parts.length >= 3) return { family: parts[0], suffix: parts[1] || undefined, given: parts.slice(2).join(" ") };
  if (parts.length === 2) return parts[1] ? { family: parts[0], given: parts[1] } : { family: parts[0], given: "", literal: true };
  const words = splitTop(s, /\s+/y).map(latexToText).filter(Boolean);
  if (words.length < 2) return { family: words[0] || "", given: "", literal: true };
  let at = words.length - 1;
  while (at > 1 && PARTICLE.test(words[at - 1])) at -= 1;
  return { family: words.slice(at).join(" "), given: words.slice(0, at).join(" ") };
}

export function parseBibtex(text) {
  const s = String(text);
  const strings = new Map("jan feb mar apr may jun jul aug sep oct nov dec".split(" ").map((m) => [m, m]));
  const works = []; const skipped = [];
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i += 1; };
  const ident = () => { const st = i; while (i < s.length && !/[\s{}(),=#"]/.test(s[i])) i += 1; return s.slice(st, i); };
  const braced = () => { // at "{": returns the inside, or null when never closed
    let depth = 0; const st = i + 1;
    for (; i < s.length; i += 1) {
      if (s[i] === "\\") { i += 1; continue; }
      if (s[i] === "{") depth += 1;
      else if (s[i] === "}" && (depth -= 1) === 0) { i += 1; return s.slice(st, i - 1); }
    }
    return null;
  };
  const quoted = () => {
    let depth = 0; const st = (i += 1);
    for (; i < s.length; i += 1) {
      if (s[i] === "\\") { i += 1; continue; }
      if (s[i] === "{") depth += 1; else if (s[i] === "}") depth -= 1;
      else if (s[i] === '"' && depth === 0) { i += 1; return s.slice(st, i - 1); }
    }
    return null;
  };
  const value = () => {
    let out = "";
    for (;;) {
      ws();
      let v;
      if (s[i] === "{") v = braced();
      else if (s[i] === '"') v = quoted();
      else { const w = ident(); if (!w) return null; v = strings.get(w.toLowerCase()) ?? w; }
      if (v == null) return null;
      out += v;
      ws();
      if (s[i] !== "#") return out;
      i += 1;
    }
  };
  while (i < s.length && works.length + skipped.length < MAX_IMPORT_ENTRIES + 1) {
    const at = s.indexOf("@", i);
    if (at < 0) break;
    i = at + 1; ws();
    const kind = ident().toLowerCase(); ws();
    if (!kind || !/[{(]/.test(s[i] || "")) continue;
    if (kind === "comment" || kind === "preamble") { if (s[i] === "{") braced(); continue; }
    i += 1;
    const f = new Map();
    let key = ""; let broken = false;
    if (kind !== "string") { ws(); key = ident(); ws(); if (s[i] === ",") i += 1; }
    for (;;) {
      ws();
      if (i >= s.length) { broken = true; break; }
      if (s[i] === "}" || s[i] === ")") { i += 1; break; }
      if (s[i] === ",") { i += 1; continue; }
      const name = ident().toLowerCase(); ws();
      if (!name || s[i] !== "=") { broken = true; break; }
      i += 1;
      const v = value();
      if (v == null) { broken = true; break; }
      if (!f.has(name)) f.set(name, v);
    }
    if (kind === "string") { for (const [k, v] of f) strings.set(k, v); continue; }
    if (broken) { skipped.push({ key: key || null, reason: "This entry isn't closed or has a broken field." }); continue; }
    const g = (...names) => { for (const n of names) { const v = latexToText(f.get(n) || ""); if (v) return v; } return ""; };
    const title = g("title");
    if (!title) { skipped.push({ key: key || null, reason: "No title." }); continue; }
    const raw = (n) => str(f.get(n)).replace(/[{}]/g, "").replace(/\\([_%&#$~])/g, "$1");
    const eprint = /arxiv/i.test(g("archiveprefix", "eprinttype")) || /^\d{4}\.\d{4,5}(v\d+)?$/.test(raw("eprint")) ? raw("eprint") : "";
    const work = {
      title,
      authorList: splitTop(str(f.get("author") || f.get("editor")).replace(/\s+/g, " "), /\s+and\s+/iy).map(bibtexAuthor).filter((a) => a?.family),
      year: yearOf(g("year") || g("date")),
      venue: g("journal", "journaltitle", "booktitle", "school", "institution", "publisher"),
      volume: g("volume"), issue: g("number", "issue"), pages: g("pages").replace(/\s*[–—]\s*/g, "-"),
      doi: raw("doi").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, ""), url: raw("url"), arxivId: eprint,
      primaryClass: raw("primaryclass"), abstract: g("abstract"),
      tags: g("keywords").split(/[,;]/).map(str).filter(Boolean),
      type: TYPE_FROM_BIBTEX[kind] || "webpage",
    };
    if (isArxivPreprint({ ...work, journal: work.venue })) { work.type = "preprint"; work.venue = "arXiv"; }
    works.push(work);
  }
  return { works, skipped };
}

// ── RIS in ────────────────────────────────────────────────────────────

const TYPE_FROM_RIS = {
  JOUR: "article", MGZN: "article", NEWS: "article", EJOUR: "article", BOOK: "book", EBOOK: "book", CHAP: "chapter", ECHAP: "chapter",
  CONF: "conference", CPAPER: "conference", THES: "thesis", RPRT: "report", ELEC: "webpage", BLOG: "webpage",
  UNPB: "preprint", DATA: "dataset",
};

function risAuthor(v) {
  const p = oneLine(v).split(/\s*,\s*/);
  if (p.length >= 2 && p[1]) return { family: p[0], given: p[1], ...(p[2] ? { suffix: p[2] } : {}) };
  return p[0] ? { family: p[0], given: "", literal: true } : null;
}

export function parseRis(text) {
  const works = []; const skipped = [];
  let f = null; let last = null;
  const finish = () => {
    if (!f) return;
    const g = (...tags) => { for (const t of tags) { const v = oneLine(f.get(t)?.[0]); if (v) return v; } return ""; };
    const all = (...tags) => tags.flatMap((t) => f.get(t) || []);
    const title = g("TI", "T1", "CT");
    if (!title) skipped.push({ key: g("ID") || null, reason: "No title." });
    else {
      const sp = g("SP"); const ep = g("EP");
      const work = {
        title, authorList: all("AU", "A1").map(risAuthor).filter(Boolean),
        year: yearOf(g("PY", "Y1", "DA")), venue: g("T2", "JF", "JO", "JA", "BT", "PB"),
        volume: g("VL"), issue: g("IS"), pages: sp && ep && sp !== ep && !sp.includes("-") ? `${sp}-${ep}` : sp,
        doi: g("DO").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, ""), url: g("UR", "L1"),
        arxivId: /^arxiv:/i.test(g("AN")) ? g("AN").replace(/^arxiv:\s*/i, "") : "",
        abstract: g("AB", "N2"), tags: all("KW").map(oneLine).filter(Boolean),
        type: TYPE_FROM_RIS[g("TY")] || "article",
      };
      if (isArxivPreprint({ ...work, journal: work.venue })) work.type = "preprint";
      works.push(work);
    }
    f = null; last = null;
  };
  for (const line of String(text).split(/\r\n|\r|\n/)) {
    const m = line.match(/^\uFEFF?([A-Z][A-Z0-9]) {1,2}- ?(.*)$/);
    if (m) {
      if (m[1] === "ER") { finish(); continue; }
      if (m[1] === "TY") finish();
      if (!f) f = new Map();
      if (!f.has(m[1])) f.set(m[1], []);
      f.get(m[1]).push(m[2]); last = m[1];
      if (works.length + skipped.length > MAX_IMPORT_ENTRIES) break;
    } else if (f && last && line.trim()) {
      const v = f.get(last); v[v.length - 1] += ` ${line.trim()}`; // a wrapped line
    }
  }
  finish();
  return { works, skipped };
}

// ── CSL-JSON in ───────────────────────────────────────────────────────

const TYPE_FROM_CSL = {
  "article-journal": "article", "article-magazine": "article", "article-newspaper": "article", article: "preprint",
  book: "book", chapter: "chapter", "paper-conference": "conference", thesis: "thesis", report: "report",
  webpage: "webpage", "post-weblog": "webpage", dataset: "dataset",
};

export function parseCsl(text) {
  let data;
  try { data = JSON.parse(String(text)); } catch { return { works: [], skipped: [{ key: null, reason: "This isn't valid JSON." }] }; }
  const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : data?.title ? [data] : [];
  const works = []; const skipped = [];
  for (const it of items.slice(0, MAX_IMPORT_ENTRIES + 1)) {
    const text1 = (v) => oneLine(typeof v === "string" || typeof v === "number" ? v : "");
    const title = text1(it?.title);
    if (!title) { skipped.push({ key: text1(it?.id) || null, reason: "No title." }); continue; }
    const work = {
      title,
      authorList: (Array.isArray(it.author) ? it.author : []).map((a) => {
        if (text1(a?.literal)) return { family: text1(a.literal), given: "", literal: true };
        const family = [text1(a?.["non-dropping-particle"] || a?.["dropping-particle"]), text1(a?.family)].filter(Boolean).join(" ");
        if (!family) return null;
        return text1(a.given) ? { family, given: text1(a.given), ...(text1(a.suffix) ? { suffix: text1(a.suffix) } : {}) } : { family, given: "", literal: true };
      }).filter(Boolean),
      year: yearOf(it.issued?.["date-parts"]?.[0]?.[0] ?? it.issued?.raw ?? it.issued?.literal),
      venue: text1(it["container-title"]) || text1(it.publisher),
      volume: text1(it.volume), issue: text1(it.issue), pages: text1(it.page),
      doi: text1(it.DOI).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, ""), url: text1(it.URL),
      arxivId: /^arxiv:/i.test(text1(it.number)) ? text1(it.number).replace(/^arxiv:\s*/i, "") : "",
      abstract: text1(it.abstract), tags: text1(it.keyword).split(/[,;]/).map(str).filter(Boolean),
      type: TYPE_FROM_CSL[it.type] || "article",
    };
    works.push(work);
  }
  return { works, skipped };
}

// ── Entry point ───────────────────────────────────────────────────────

export function detectCitationFormat(text) {
  const head = String(text).slice(0, 20_000).replace(/^\uFEFF/, "").trimStart();
  if (/^[[{]/.test(head)) return "csljson";
  if (/^TY {1,2}- /m.test(head)) return "ris";
  if (/@\s*[a-z]+\s*[{(]/i.test(head)) return "bibtex";
  return null;
}

/** Read a reference file. `format` is optional; the text usually says. */
export function parseCitationFile(text, format) {
  if (String(text).length > MAX_IMPORT_CHARS) return { ok: false, error: "This file is too big. The limit is 5 MB." };
  const fmt = Object.hasOwn(CITATION_FILE_FORMATS, String(format)) ? String(format) : detectCitationFormat(text);
  if (!fmt) return { ok: false, error: "This doesn't look like a BibTeX, RIS or CSL JSON file." };
  const { works, skipped } = (fmt === "bibtex" ? parseBibtex : fmt === "ris" ? parseRis : parseCsl)(text);
  if (works.length > MAX_IMPORT_ENTRIES) return { ok: false, error: `This file has more than ${MAX_IMPORT_ENTRIES} references. Split it and import the parts.` };
  return { ok: true, format: fmt, works, skipped };
}
