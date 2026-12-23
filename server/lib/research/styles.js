// server/lib/research/styles.js
//
// Citation styles: how a source is written in a reference list, and how it is
// cited in the text. One engine behind every citation Concord makes, and behind
// the Word and Google Docs tools.
//
// Written here rather than taken from a CSL library: the JavaScript one is
// CPAL/AGPL, which doesn't suit a commercial site.

import { arxivDoi, arxivIdOf, isArxivPreprint, toBibtex, toRis } from "./citation-files.js";

const rfClean = (v, max = 400) => String(v == null ? "" : v).replace(/[\uE000-\uE003]/g, "").trim().slice(0, max);

// Long enough for a large collaboration; 400 used to cut the author list.
export const AUTHORS_MAX = 20_000;
// Every author as { family, given, suffix, literal }. An imported file says
// which part is the family name (authorList); a typed string is parsed.
export function refAuthors(ref) {
  if (!Array.isArray(ref.authorList) || !ref.authorList.length) return parseAuthors(ref.authors);
  return ref.authorList.map((a) => (a.literal || !a.given
    ? { family: a.family, given: [], suffix: null, literal: true, raw: a.family }
    : { family: a.family, given: a.given.split(/\s+/).filter(Boolean), suffix: a.suffix || null, literal: false, raw: null }));
}
export const plainAuthors = (ref) => refAuthors(ref).map((a) => ({
  family: a.literal ? a.raw : a.family, given: a.given.join(" "), suffix: a.suffix, literal: a.literal,
}));
// Bibliography order: family name, then year, then title.
export function byFamilyName(a, b) {
  const name = (r) => refAuthors(r).map((x) => [x.literal ? x.raw : x.family, ...x.given].join(" ")).join(" ");
  const [na, nb] = [name(a), name(b)];
  if (!na !== !nb) return na ? -1 : 1;
  return na.localeCompare(nb, "en", { sensitivity: "base" })
    || (a.year || 0) - (b.year || 0) || String(a.title).localeCompare(String(b.title), "en");
}
const NAME_PARTICLES = new Set(["van", "von", "der", "den", "ten", "ter", "de", "del", "della", "di", "da", "du", "la", "le", "bin", "ibn", "al"]);
const NAME_SUFFIXES = { jr: "Jr.", sr: "Sr.", ii: "II", iii: "III", iv: "IV" };
const ORG_TOKENS = new Set(["university", "institute", "institution", "organization", "organisation", "association", "society", "committee", "commission", "council", "foundation", "consortium", "group", "team", "corporation", "company", "inc", "ltd", "llc", "gmbh", "laboratory", "laboratories", "centre", "center", "department", "ministry", "agency", "academy", "college", "school", "hospital", "press", "publishers", "publishing", "editors", "editorial", "board", "network", "initiative", "project", "consortium"]);
const isInitialsOnly = (seg) => seg.length > 0 && seg.split(/\s+/).every((t) => /^(\p{Lu}\.)+$/u.test(t) || /^\p{Lu}$/u.test(t));

function splitSuffix(tokens) {
  const out = [...tokens];
  let suffix = null;
  while (out.length > 1) {
    const key = out[out.length - 1].toLowerCase().replace(/\.$/, "");
    if (NAME_SUFFIXES[key]) { suffix = NAME_SUFFIXES[key]; out.pop(); } else break;
  }
  return { tokens: out, suffix };
}
function makeInvertedAuthor(familyRaw, givenTokens) {
  const fam = splitSuffix(familyRaw.split(/\s+/).filter(Boolean));
  return { family: fam.tokens.join(" "), given: givenTokens, suffix: fam.suffix, literal: false, raw: null };
}
function parseNaturalAuthor(seg) {
  const tokens = seg.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) return { family: tokens[0] || seg, given: [], suffix: null, literal: true, raw: seg };
  // Organisations and all-caps names render as stored, never split.
  const plain = tokens.map((t) => t.toLowerCase().replace(/[^\p{L}]/gu, ""));
  if (plain.some((t) => ORG_TOKENS.has(t))) return { family: seg, given: [], suffix: null, literal: true, raw: seg };
  if (seg === seg.toUpperCase() && /\p{L}{2,}/u.test(seg)) return { family: seg, given: [], suffix: null, literal: true, raw: seg };
  const { tokens: rest, suffix } = splitSuffix(tokens);
  if (rest.length <= 1) return { family: rest[0] || seg, given: [], suffix, literal: true, raw: seg };
  // Family name = last token plus any preceding name particles
  // ("George van den Driessche" → family "van den Driessche"),
  // always leaving at least one given-name token.
  let famStart = rest.length - 1;
  while (famStart > 1 && NAME_PARTICLES.has(rest[famStart - 1].toLowerCase())) famStart -= 1;
  return { family: rest.slice(famStart).join(" "), given: rest.slice(0, famStart), suffix, literal: false, raw: null };
}
function parseAuthors(rawAuthors) {
  const raw = rfClean(rawAuthors, AUTHORS_MAX);
  if (!raw) return [];
  // Semicolons part people, so a comma between them is "Family, Given" or a
  // suffix: "Vaswani, Ashish; Shazeer, Noam" is two people, not four.
  if (raw.includes(";")) {
    return raw.split(";").map((p) => p.trim().replace(/^(?:and|&)\s+/i, "")).filter((p) => p && !/^et\s+al\.?$/i.test(p)).flatMap((p) => {
      const [family, given, more, extra] = p.split(",").map((x) => x.trim());
      const suffix = more && NAME_SUFFIXES[more.toLowerCase().replace(/\.$/, "")];
      if (!family || !given || extra || (more && !suffix)) return parseAuthors(p);
      if (NAME_SUFFIXES[given.toLowerCase().replace(/\.$/, "")]) return [parseNaturalAuthor(`${family} ${given}`)];
      const a = makeInvertedAuthor(family, given.split(/\s+/));
      return [suffix ? { ...a, suffix } : a];
    });
  }
  const segments = raw
    .replace(/\bet\s+al\.?\s*$/i, "")
    .split(/\s*,\s*|\s+&\s+/)
    .map((s) => s.replace(/^and\s+/i, "").trim())
    .filter((s) => s && !/^et\s+al\.?$/i.test(s));
  if (!segments.length) return [];
  // Inverted text, recognised only when the pattern is unambiguous:
  // an even run of segments alternating family / initials-only, or a
  // lone pair whose first segment is a single token ("Silver, David"
  // / "Silver, David J") — importers never produce either shape for
  // a multi-author natural-order list (their first segment always
  // carries a given name), so the recognition cannot misfire on
  // imported records.
  if (segments.length >= 2 && segments.length % 2 === 0) {
    let inverted = true;
    for (let i = 0; i < segments.length; i += 2) {
      if (isInitialsOnly(segments[i]) || !isInitialsOnly(segments[i + 1])) { inverted = false; break; }
    }
    if (inverted) {
      const out = [];
      for (let i = 0; i < segments.length; i += 2) out.push(makeInvertedAuthor(segments[i], segments[i + 1].split(/\s+/)));
      return out;
    }
  }
  if (segments.length === 2 && !segments[0].includes(" ")) {
    return [makeInvertedAuthor(segments[0], segments[1].split(/\s+/))];
  }
  return segments.map(parseNaturalAuthor);
}
function initialGroups(author) {
  return author.given
    .map((tok) => tok.split("-").map((part) => {
      const m = part.match(/\p{L}/u);
      return m ? m[0].toUpperCase() : "";
    }).filter(Boolean))
    .filter((g) => g.length);
}
// "C. J." — hyphenated given names keep the hyphen: "Jean-Luc" → "J.-L."
const initialsSpaced = (a) => initialGroups(a).map((g) => g.map((l) => `${l}.`).join("-")).join(" ");
const initialsCompact = (a) => initialGroups(a).flat().join("");
function authorApaForm(a) {
  if (a.literal) return a.raw;
  const ini = initialsSpaced(a);
  let out = ini ? `${a.family}, ${ini}` : a.family;
  if (a.suffix) out += `, ${a.suffix}`;
  return out;
}
function authorInvertedFull(a) {
  if (a.literal) return a.raw;
  const given = a.given.join(" ");
  let out = given ? `${a.family}, ${given}` : a.family;
  if (a.suffix) out += `, ${a.suffix}`;
  return out;
}
function authorNaturalForm(a) {
  if (a.literal) return a.raw;
  const given = a.given.join(" ");
  let out = given ? `${given} ${a.family}` : a.family;
  if (a.suffix) out += ` ${a.suffix}`;
  return out;
}
function authorVancouverForm(a) {
  if (a.literal) return a.raw;
  const ini = initialsCompact(a);
  let out = ini ? `${a.family} ${ini}` : a.family;
  if (a.suffix) out += ` ${a.suffix}`;
  return out;
}
function formatAuthorList(authors, def) {
  let forms;
  if (def.authorForm === "first-inverted-rest-natural") {
    forms = authors.map((a, i) => (i === 0 ? authorInvertedFull(a) : authorNaturalForm(a)));
  } else if (def.authorForm === "family-initials-compact") {
    forms = authors.map(authorVancouverForm);
  } else {
    forms = authors.map(authorApaForm);
  }
  if (def.etAl && authors.length >= def.etAl.minAuthors) {
    return `${forms.slice(0, def.etAl.listCount).join(def.separator)}, et al.`;
  }
  if (def.ellipsisAfter && authors.length > def.ellipsisAfter) {
    // APA 7 §9.8: 21+ authors → first 19, an ellipsis, the last one.
    return `${forms.slice(0, def.ellipsisAfter - 1).join(def.separator)}, … ${forms[forms.length - 1]}`;
  }
  if (forms.length === 1) return forms[0];
  if (def.lastSeparator) return forms.slice(0, -1).join(def.separator) + def.lastSeparator + forms[forms.length - 1];
  return forms.join(def.separator);
}
const HEADLINE_MINOR = new Set(["a", "an", "the", "and", "but", "or", "nor", "for", "so", "yet", "at", "by", "from", "in", "into", "of", "off", "on", "onto", "out", "over", "past", "to", "up", "upon", "with", "as", "via", "per"]);
function capFirstLetter(s, from = 0) {
  const rest = s.slice(from);
  const idx = rest.search(/\p{L}/u);
  if (idx < 0) return s;
  const i = from + idx;
  return s.slice(0, i) + rest[idx].toUpperCase() + s.slice(i + 1);
}
// APA sentence case: capitalise the first word and the first word of
// a subtitle. The rest of the title is left EXACTLY as stored —
// downcasing would corrupt proper nouns the record carries ("Go",
// "COVID-19"), so the transform only ever raises, never lowers.
function sentenceCaseTitle(t) {
  if (!t) return t;
  let out = capFirstLetter(t);
  const colon = out.indexOf(": ");
  if (colon >= 0) out = capFirstLetter(out, colon + 2);
  return out;
}
function headlineCaseTitle(t) {
  if (!t) return t;
  const parts = t.split(/(\s+)/);
  const wordIdx = [];
  parts.forEach((p, i) => { if (p.trim()) wordIdx.push(i); });
  let prevEndsColon = true; // first word always capitalised
  for (const i of wordIdx) {
    const w = parts[i];
    const isLast = i === wordIdx[wordIdx.length - 1];
    const minor = !prevEndsColon && !isLast && HEADLINE_MINOR.has(w.toLowerCase().replace(/[^\p{L}]/gu, ""));
    if (!minor) {
      parts[i] = w.split("-").map((part, j) =>
        (j > 0 && HEADLINE_MINOR.has(part.toLowerCase())) || /\p{Lu}/u.test(part.slice(1))
          ? part : capFirstLetter(part)).join("-");
    }
    prevEndsColon = /:$/.test(w);
  }
  return parts.join("");
}
// A sentence that already ends in a stop never gets a second one, and a stop is
// looked for past the end of any italics.
const stopped = (s) => /[.!?…][\uE001\uE003]?$/.test(s);
const withDot = (s) => (stopped(s) ? s : `${s}.`);
const quotedTitle = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
const I = (s) => (s ? `\uE000${s}\uE001` : ""); // italics, and B for bold: turned into text or HTML at the very end
const B = (s) => (s ? `\uE002${s}\uE003` : "");

const NAMES = {
  apa: { authorForm: "family-initials", separator: ", ", lastSeparator: ", & ", ellipsisAfter: 20 },
  mla: { authorForm: "first-inverted-rest-natural", separator: ", ", lastSeparator: ", and ", etAl: { minAuthors: 3, listCount: 1 } },
  chicago: { authorForm: "first-inverted-rest-natural", separator: ", ", lastSeparator: ", and ", etAl: { minAuthors: 11, listCount: 7 } },
  vancouver: { authorForm: "family-initials-compact", separator: ", ", lastSeparator: null, etAl: { minAuthors: 7, listCount: 6 } },
};
const authorInitialsFirst = (a) => (a.literal ? a.raw : [initialsSpaced(a), a.family, a.suffix].filter(Boolean).join(" "));
const authorCapitals = (a) => (a.literal ? a.raw.toUpperCase() : [a.family.toUpperCase(), a.given.join(" ")].filter(Boolean).join(", "));
const FORM = {
  "Family, F.": authorApaForm, "Family F": authorVancouverForm, "F. Family": authorInitialsFirst,
  "Family, First": authorInvertedFull, "First Family": authorNaturalForm, "FAMILY, First": authorCapitals,
};
/** @param {{form: string, first?: string, sep?: string, two?: string, last?: string, from?: number, show?: number, etAl?: string}} o `from`: this many authors or more are cut to `show`. */
function people(authors, o) {
  const sep = o.sep ?? ", "; const f = authors.map((a, i) => FORM[i === 0 && o.first ? o.first : o.form](a));
  if (!f.length) return "Unknown";
  if (o.from && f.length >= o.from) return f.slice(0, o.show).join(sep) + (o.etAl ?? ", et al.");
  if (f.length === 1) return f[0];
  return f.slice(0, -1).join(sep) + (f.length === 2 ? o.two ?? o.last ?? sep : o.last ?? sep) + f[f.length - 1];
}

/** "D. E." as "D.E." */
const tight = (s) => s.replace(/(\p{Lu}\.) (?=\p{Lu}\.)/gu, "$1");

/** Whole works: "journal" on these holds the publisher, school or site. */
const WHOLE = new Set(["book", "thesis", "report", "webpage", "dataset"]);

// Each style takes the prepared facts and returns the entry. `r.jnl` is the
// journal in italics, `r.link` the DOI as an address.
const STYLES = {
  apa: { name: "APA (7th)", text: "author-date", list: (r) => {
    const who = r.who(NAMES.apa); const title = r.preprintId ? `${I(r.sentence)} (arXiv:${r.preprintId})` : r.whole ? I(r.sentence) : r.sentence;
    let out = `${who} (${r.year}). ${withDot(title)}`;
    if (r.whole) { if (r.journal) out += ` ${withDot(r.journal)}`; }
    else if (r.journal) {
      let seg = r.volume ? `${I(`${r.journal}, ${r.volume}`)}${r.issue ? `(${r.issue})` : ""}` : r.preprintId ? r.journal : r.jnl;
      if (r.rawPages) seg += `, ${r.rawPages}`;
      out += ` ${withDot(seg)}`;
    }
    return r.link ? `${out} ${r.link}` : r.site(out);
  } },
  mla: { name: "MLA (9th)", text: "author", list: (r) => {
    let out = withDot(r.who(NAMES.mla));
    if (r.whole) { out += ` ${withDot(I(r.headline))}`; if (r.journal) out += ` ${r.journal},`; }
    else {
      out += ` "${quotedTitle(r.headline)}"`;
      if (r.journal) { out += ` ${I(r.journal)},`; if (r.volume) out += ` vol. ${r.volume},`; if (r.issue) out += ` no. ${r.issue},`; }
    }
    out += ` ${r.year}`; if (r.rawPages) out += `, ${r.pageLabel}`; if (r.link) out += `, ${r.link}`; else if (r.webOnly) out += `, ${r.url}`;
    return `${out}.`;
  } },
  chicago: { name: "Chicago (notes)", text: "note", list: (r) => {
    let out = withDot(r.who(NAMES.chicago));
    if (r.whole) out += ` ${withDot(I(r.headline))} ${r.journal ? `${r.journal}, ` : ""}${r.year}.`;
    else {
      out += ` "${quotedTitle(r.headline)}"`;
      if (r.journal) { out += ` ${r.jnl}`; if (r.volume) out += ` ${r.volume}`; if (r.issue) out += `, no. ${r.issue}`; }
      out += ` (${r.year})`; if (r.rawPages) out += `: ${r.rawPages}`; out += ".";
    }
    return r.link ? `${out} ${r.link}.` : r.site(out, ".");
  } },
  "chicago-author-date": { name: "Chicago (author-date)", text: "author-date", list: (r) => named(r, { form: "First Family", first: "Family, First", last: ", and ", from: 11, show: 7 }, (v) => `${v.volume}${v.issue ? ` (${v.issue})` : ""}${v.pages ? `: ${v.pages}` : ""}`, (d) => `https://doi.org/${d}.`) },
  vancouver: { name: "Vancouver", text: "number", list: (r) => {
    let out = `${withDot(r.who(NAMES.vancouver))} ${withDot(r.title)}`;
    if (r.whole) out += ` ${r.journal ? `${r.journal}; ` : ""}${r.year}`;
    else { if (r.journal) out += ` ${withDot(r.journal)}`; out += ` ${r.year}`; if (r.volume) { out += `;${r.volume}`; if (r.issue) out += `(${r.issue})`; if (r.rawPages) out += `:${r.rawPages}`; } }
    out += "."; return r.doi ? `${out} doi:${r.doi}.` : r.site(out, ".");
  } },
  harvard: { name: "Harvard (Cite Them Right)", text: "author-date", list: (r) => {
    let out = `${people(r.authors, { form: "Family, F.", last: " and ", from: 4, show: 1, etAl: ` ${"\uE000et al.\uE001"}` })} (${r.year}) `;
    if (r.whole) out += `${withDot(I(r.sentence))}${r.journal ? ` ${withDot(r.journal)}` : ""}`;
    else out += `‘${r.sentence}’${withDot(`${r.journal ? `, ${r.jnl}` : ""}${r.volume ? `, ${r.volume}${r.issue ? `(${r.issue})` : ""}` : ""}${r.pages ? `, ${r.pageDash}` : ""}`)}`;
    const at = r.link || r.url; return at ? `${out} Available at: ${at}.` : out;
  } },
  ieee: { name: "IEEE", text: "number", list: (r) => {
    const who = people(r.authors, { form: "F. Family", two: " and ", last: ", and ", from: 7, show: 1, etAl: " \uE000et al.\uE001" });
    const bits = r.whole ? [`${who}, ${withDot(I(r.title))}${r.journal ? ` ${r.journal}` : ""}`, r.year]
      : [`${who}, “${r.sentence},”${r.journal ? ` ${r.jnl}` : ""}`, r.volume && `vol. ${r.volume}`, r.issue && `no. ${r.issue}`, r.pages && r.pageDash, r.year];
    if (r.doi) bits.push(`doi: ${r.doi}`);
    const line = `${bits.filter(Boolean).join(", ")}.`; return r.doi || !r.webOnly ? line : `${line} [Online]. Available: ${r.url}`;
  } },
  ama: { name: "AMA (11th)", text: "super", list: (r) => {
    const who = withDot(people(r.authors, { form: "Family F", from: 7, show: 3 }));
    const out = r.whole ? `${who} ${withDot(I(r.headline))} ${r.journal ? `${r.journal}; ` : ""}${r.year}.`
      : `${who} ${withDot(r.sentence)} ${r.journal ? `${withDot(r.jnl)} ` : ""}${r.year}${r.volume ? `;${r.volume}${r.issue ? `(${r.issue})` : ""}${r.rawPages ? `:${r.rawPages.replace(/–/g, "-")}` : ""}` : ""}.`;
    return r.doi ? `${out} doi:${r.doi}` : r.site(out);
  } },
  nature: { name: "Nature", text: "super", list: (r) => {
    const who = withDot(people(r.authors, { form: "Family, F.", last: " & ", from: 6, show: 1, etAl: " \uE000et al.\uE001" }));
    if (r.whole) return `${who} ${I(r.title)} (${r.journal ? `${r.journal}, ` : ""}${r.year}).`;
    if (r.preprintId) return `${who} ${withDot(r.title)} Preprint at ${r.link} (${r.year}).`;
    return `${who} ${withDot(r.title)} ${r.journal ? `${r.jnl} ` : ""}${r.volume ? `${B(r.volume)}, ${r.pages ? `${r.pages} ` : ""}` : ""}(${r.year}).${r.volume || !r.link ? "" : ` ${r.link}`}`;
  } },
  science: { name: "Science", text: "italic-number", list: (r) => {
    const who = people(r.authors, { form: "F. Family", from: 6, show: 1, etAl: ", \uE000et al.\uE001" });
    if (r.whole) return `${who}, ${I(r.title)} (${r.journal ? `${r.journal}, ` : ""}${r.year}).`;
    return `${who}, ${withDot(r.title)} ${r.journal ? `${r.jnl} ` : ""}${r.volume ? `${B(r.volume)}, ${r.pages ? `${r.pages} ` : ""}` : ""}(${r.year}).${r.volume || !r.link ? "" : ` ${r.link}`}`;
  } },
  cell: { name: "Cell", text: "super", list: (r) => {
    const who = tight(people(r.authors, { form: "Family, F.", last: ", and ", from: 11, show: 10 }));
    const out = `${who} (${r.year}). ${r.whole ? withDot(`${r.title}${r.journal ? ` (${r.journal})` : ""}`) : `${withDot(r.title)}${r.journal ? ` ${withDot(`${r.journal}${r.volume ? ` ${I(r.volume)}${r.pages ? `, ${r.pages}` : ""}` : ""}`)}` : ""}`}`;
    return r.link ? `${out} ${r.link}.` : r.site(out, ".");
  } },
  acs: { name: "ACS (chemistry)", text: "super", list: (r) => {
    const who = people(r.authors, { form: "Family, F.", sep: "; ", from: 11, show: 10, etAl: "; et al." });
    const out = r.whole ? `${withDot(who)} ${I(r.headline)}; ${r.journal ? `${r.journal}, ` : ""}${r.year}.`
      : `${withDot(who)} ${withDot(r.headline)} ${r.journal ? `${r.jnl} ` : ""}${B(r.year)}${r.volume ? `, ${I(r.volume)}${r.issue ? ` (${r.issue})` : ""}${r.pages ? `, ${r.pages}` : ""}` : ""}.`;
    return r.link ? `${out} ${r.link}.` : r.site(out, ".");
  } },
  aps: { name: "APS (physics)", text: "bracket", list: (r) => {
    const who = people(r.authors, { form: "F. Family", two: " and ", last: ", and ", from: 11, show: 1, etAl: " \uE000et al.\uE001" });
    if (r.whole) return `${who}, ${I(r.headline)} (${r.journal ? `${r.journal}, ` : ""}${r.year}).`;
    return `${who}, ${r.title}${r.journal ? `, ${r.journal}` : ""}${r.volume ? ` ${B(r.volume)}${r.pages ? `, ${r.firstPage}` : ""}` : ""} (${r.year}).${r.volume || !r.link ? "" : ` ${r.link}`}`;
  } },
  acm: { name: "ACM", text: "bracket", list: (r) => {
    let out = `${withDot(people(r.authors, { form: "First Family", two: " and ", last: ", and " }))} ${r.year}. ${r.whole ? `${withDot(I(r.title))}${r.journal ? ` ${withDot(r.journal)}` : ""}` : withDot(r.title)}`;
    if (!r.whole && r.journal) out += ` ${withDot(`${r.jnl}${r.volume ? ` ${r.volume}${r.issue ? `, ${r.issue}` : ""}` : ""}${r.volume ? ` (${r.year})` : ""}${r.pages ? `, ${r.pages}` : ""}`)}`;
    return r.link ? `${out} ${r.link}` : r.site(out);
  } },
  asa: { name: "ASA (sociology)", text: "author-date", list: (r) => named(r, { form: "First Family", first: "Family, First", last: ", and " }, (v) => `${v.volume}${v.issue ? `(${v.issue})` : ""}${v.pages ? `:${v.pages}` : ""}`, (d) => `doi:${d}.`) },
  apsa: { name: "APSA (politics)", text: "author-date", list: (r) => named(r, { form: "First Family", first: "Family, First", last: ", and " }, (v) => `${v.volume}${v.issue ? `(${v.issue})` : ""}${v.pages ? `: ${v.pages}` : ""}`, (d) => `https://doi.org/${d}.`) },
  elsevier: { name: "Elsevier (Harvard)", text: "author-date", list: (r) => {
    const out = `${tight(people(r.authors, { form: "Family, F." }))}, ${r.year}. ${withDot(r.title)}${r.journal ? ` ${withDot(`${r.journal}${r.volume && !r.whole ? ` ${r.volume}${r.pages ? `, ${r.pages}` : ""}` : ""}`)}` : ""}`;
    return r.link ? `${out} ${r.link}` : r.site(out);
  } },
  springer: { name: "Springer (author-date)", text: "author-date", list: (r) => {
    const out = `${people(r.authors, { form: "Family F" })} (${r.year}) ${withDot(r.title)}${r.journal ? ` ${r.journal}${r.volume && !r.whole ? ` ${r.volume}${r.pages ? `:${r.pages}` : ""}` : ""}` : ""}`;
    return r.link ? `${withDot(out)} ${r.link}` : r.site(withDot(out));
  } },
  mhra: { name: "MHRA", text: "note", list: (r) => {
    const who = people(r.authors, { form: "First Family", first: "Family, First", two: ", and ", last: ", and ", from: 4, show: 1, etAl: ", and others" });
    const out = r.whole ? `${who}, ${I(r.headline)} (${r.journal ? `${r.journal}, ` : ""}${r.year})`
      : `${who}, ‘${r.headline}’${r.journal ? `, ${r.jnl}` : ""}${r.volume ? `, ${r.volume}${r.issue ? `.${r.issue}` : ""}` : ""} (${r.year})${r.pages ? `, ${r.pageDash}` : ""}`;
    return r.doi ? `${out}, doi:${r.doi}` : r.webOnly ? `${out} <${r.url}>` : out;
  } },
  oscola: { name: "OSCOLA (law)", text: "note", list: (r) => {
    const who = people(r.authors, { form: "Family F", last: " and ", from: 4, show: 1, etAl: " and others" });
    if (r.whole) return `${who}, ${I(r.headline)} (${r.journal ? `${r.journal} ` : ""}${r.year})${r.webOnly ? ` <${r.url}>` : ""}`;
    return `${who}, ‘${r.headline}’ (${r.year})${r.volume ? ` ${r.volume}${r.issue ? `(${r.issue})` : ""}` : ""}${r.journal ? ` ${r.journal}` : ""}${r.pages ? ` ${r.firstPage}` : ""}${r.volume || !r.link ? "" : ` <${r.link}>`}`;
  } },
  abnt: { name: "ABNT (Brazil)", text: "author-date", list: (r) => {
    const who = withDot(people(r.authors, { form: "FAMILY, First", sep: "; ", from: 4, show: 1, etAl: " \uE000et al.\uE001" }));
    const out = r.whole ? `${who} ${withDot(B(r.title))} ${r.journal ? `${r.journal}, ` : ""}${r.year}.`
      : `${who} ${withDot(r.title)} ${[r.journal && B(r.journal), r.volume && `v. ${r.volume}`, r.issue && `n. ${r.issue}`, r.pages && `p. ${r.pages.replace(/–/g, "-")}`, r.year].filter(Boolean).join(", ")}.`;
    return r.doi ? `${out} DOI: ${r.doi}.` : r.webOnly ? `${out} Disponível em: ${r.url}.` : out;
  } },
};
// The American social-science shape: Author. Year. "Title." Journal vol(issue): pages.
function named(r, who, where, doi) {
  const out = `${withDot(people(r.authors, who))} ${withDot(r.year)} ${r.whole ? `${withDot(I(r.headline))}${r.journal ? ` ${withDot(r.journal)}` : ""}`
    : `“${quotedTitle(r.headline)}”${r.journal ? ` ${withDot(`${r.jnl}${r.volume ? ` ${where(r)}` : ""}`)}` : ""}`}`;
  return r.doi ? `${out} ${doi(r.doi)}` : r.site(out, ".");
}

const FILE_STYLES = ["bibtex", "ris"];
export const CITATION_STYLE_NAMES = [...Object.keys(STYLES), ...FILE_STYLES];
/** What a picker shows. `inText`: how the style cites inside the writing. */
export const STYLE_LIST = [
  ...Object.entries(STYLES).map(([id, s]) => ({ id, name: s.name, inText: s.text })),
  { id: "bibtex", name: "BibTeX", inText: null }, { id: "ris", name: "RIS", inText: null },
];

const pageRange = (p) => p.replace(/\s*[-–—]+\s*/g, "–");
function facts(ref, yearLetter = "") {
  const title = rfClean(ref.title, 400);
  // A paper only on arXiv is cited by its arXiv number, with the DOI arXiv
  // registers for it, so a reader can always find it.
  const preprintId = isArxivPreprint(ref) ? arxivIdOf(ref) : null;
  const doi = rfClean(ref.doi, 120) || (preprintId ? arxivDoi(preprintId) : "");
  const journal = rfClean(ref.journal, 200) || (preprintId ? "arXiv" : "");
  const rawPages = rfClean(ref.pages, 60);
  const url = /^https?:\/\//i.test(ref.url || "") ? rfClean(ref.url, 500) : "";
  const authors = refAuthors(ref);
  const webOnly = !doi && !!url && (ref.type === "webpage" || ref.type === "dataset");
  return {
    title, sentence: sentenceCaseTitle(title), headline: headlineCaseTitle(title), journal, jnl: I(journal), authors,
    year: `${ref.year || "n.d."}${ref.year ? yearLetter : yearLetter && `-${yearLetter}`}`,
    volume: rfClean(ref.volume, 40), issue: rfClean(ref.issue, 40), rawPages, pages: pageRange(rawPages), firstPage: rawPages.split(/\s*[-–—]/)[0],
    pageDash: `${/[-–—]/.test(rawPages) ? "pp" : "p"}. ${pageRange(rawPages)}`,
    pageLabel: `${/[-–—]/.test(rawPages) ? "pp" : "p"}. ${rawPages}`,
    doi, link: doi ? `https://doi.org/${doi}` : "", url, webOnly, preprintId, whole: WHOLE.has(ref.type),
    who: (def) => (authors.length ? formatAuthorList(authors, def) : "Unknown"),
    site: (out, end = "") => (webOnly ? `${out} ${url}${end}` : out),
  };
}
const plain = (s) => s.replace(/[\uE000-\uE003]/g, "");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const html = (s) => esc(s).replace(/\uE000/g, "<i>").replace(/\uE001/g, "</i>").replace(/\uE002/g, "<b>").replace(/\uE003/g, "</b>");
/** The entry as runs of text, for a word processor. */
const runs = (s) => s.split(/(\uE000[^\uE001]*\uE001|\uE002[^\uE003]*\uE003)/).filter(Boolean).map((t) => ({ text: plain(t), ...(t[0] === "\uE000" ? { italic: true } : t[0] === "\uE002" ? { bold: true } : {}) }));

function entry(ref, style, yearLetter) { return (STYLES[style] || STYLES.apa).list(facts(ref, yearLetter)); }
export function formatCitation(ref, style) {
  if (style === "bibtex") return toBibtex(ref, plainAuthors(ref));
  if (style === "ris") return toRis(ref, plainAuthors(ref)).trimEnd();
  return plain(entry(ref, style));
}
/** The same entry with its italics, for pasting into a document. Null for file formats. */
export const formatCitationHtml = (ref, style) => (FILE_STYLES.includes(style) ? null : html(entry(ref, style)));

// ── In the text ───────────────────────────────────────────────────────
// How each author-date style joins two names, when it says "et al.", and what
// sits between the name and the year.
const IN_TEXT = {
  apa: { and: " & ", from: 3, sep: ", " }, mla: { and: " and ", from: 3, sep: " " }, harvard: { and: " and ", from: 4, sep: ", " },
  "chicago-author-date": { and: " and ", from: 4, sep: " " }, asa: { and: " and ", from: 4, sep: " " }, apsa: { and: " and ", from: 4, sep: " " },
  elsevier: { and: " and ", from: 3, sep: ", " }, springer: { and: " and ", from: 3, sep: " " }, abnt: { and: "; ", from: 4, sep: ", " },
};
const shortName = (ref) => { const w = headlineCaseTitle(rfClean(ref.title, 400)).split(/[:.]\s/)[0].split(/\s+/); return w.slice(0, 4).join(" "); };
function whoInText(ref, o) {
  const names = refAuthors(ref).map((a) => (a.literal ? a.raw : a.family));
  if (!names.length) return `“${shortName(ref)}”`;
  if (names.length >= o.from) return `${names[0]} et al.`;
  return names.length < 3 ? names.join(o.and) : `${names.slice(0, -1).join(", ")}${o.and === " & " ? ", & " : o.and === "; " ? "; " : ", and "}${names[names.length - 1]}`;
}
/** 1, 2, 3, 5 → "1–3, 5" */
function numberRuns(list, sep) {
  const n = [...new Set(list)].sort((a, b) => a - b); const out = [];
  for (let i = 0; i < n.length;) { let j = i; while (n[j + 1] === n[j] + 1) j += 1; out.push(j - i > 1 ? `${n[i]}–${n[j]}` : n.slice(i, j + 1).join(sep)); i = j + 1; }
  return out.join(sep);
}

/**
 * Every citation in a document, in the order they appear, and the list at the end.
 * @param {Array<{ids: string[], page?: string}>} marks
 * @param {(id: string) => object|null} find the caller's own sources only
 */
export function citeDocument(marks, style, find) {
  const def = Object.hasOwn(STYLES, style) ? STYLES[style] : null; if (!def || def.text === "note") return null;
  const used = []; const missing = new Set();
  const rows = marks.map((m) => ({ page: rfClean(m.page, 40), refs: [...new Set(m.ids)].map((id) => { const r = find(id); if (!r) missing.add(id); else if (!used.includes(r)) used.push(r); return r; }).filter(Boolean) }));
  const byNumber = !IN_TEXT[style];
  const listed = byNumber ? used : [...used].sort(byFamilyName);
  const o = IN_TEXT[style]; const letters = new Map(); const crowded = new Set();
  if (!byNumber) {
    // Two works that would read the same get 2020a and 2020b; MLA has no year, so it adds the title.
    const same = new Map();
    for (const r of listed) { const k = `${whoInText(r, o)}|${style === "mla" ? "" : r.year || ""}`; same.set(k, [...(same.get(k) || []), r]); }
    for (const g of same.values()) if (g.length > 1) [...g].sort((a, b) => String(a.title).localeCompare(String(b.title), "en")).forEach((r, i) => { if (style === "mla") crowded.add(r); else letters.set(r, i < 26 ? String.fromCharCode(97 + i) : `z${i}`); });
  }
  const citations = rows.map(({ refs, page: at }) => {
    const page = refs.length === 1 ? at : ""; // a page belongs to one source
    if (!refs.length) return { text: "[source not in your library]", superscript: false, missing: true };
    if (byNumber) {
      const sup = def.text === "super"; const n = numberRuns(refs.map((r) => used.indexOf(r) + 1), sup ? "," : ", ");
      const p = page ? `${sup ? "" : ", "}${sup ? `(p${page})` : `p. ${page}`}` : "";
      return { text: sup ? n + p : def.text === "bracket" || style === "ieee" ? `[${n}${p}]` : `(${n}${p})`, superscript: sup };
    }
    const range = /[-–—,]/.test(page);
    const one = (r) => {
      const who = whoInText(r, o);
      if (style === "mla") return `${who}${crowded.has(r) && refAuthors(r).length ? `, “${shortName(r)}”` : ""}`;
      return `${who}${o.sep}${r.year || "n.d."}${letters.get(r) ? (r.year ? letters.get(r) : `-${letters.get(r)}`) : ""}`;
    };
    const p = !page ? "" : style === "mla" ? ` ${page}` : ["chicago-author-date"].includes(style) ? `, ${page}` : ["asa", "apsa"].includes(style) ? `:${page}` : `, ${range && style !== "abnt" ? "pp" : "p"}. ${page}`;
    return { text: `(${[...refs].sort(byFamilyName).map(one).join("; ")}${p})`, superscript: false };
  });
  const bibliography = listed.map((r, i) => {
    const line = entry(r, style, letters.get(r) || ""); const lead = !byNumber ? "" : def.text === "bracket" || style === "ieee" ? `[${i + 1}] ` : `${i + 1}. `;
    return { id: r.id, text: lead + plain(line), runs: lead ? [{ text: lead }, ...runs(line)] : runs(line) };
  });
  return { citations, bibliography, heading: style === "mla" ? "Works Cited" : style === "abnt" ? "Referências" : "References", missing: [...missing] };
}
