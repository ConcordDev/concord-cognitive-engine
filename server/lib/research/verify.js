// server/lib/research/verify.js
//
// Decides whether a saved reference is the paper a source says it is. This is
// what stands behind the ink tick, so it only says yes when an outside source
// returned a record that fits; everything else stays pencilled with a reason.

const words = (v) => String(v || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/ß/g, "ss").replace(/ø/g, "o").replace(/ł/g, "l").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);

/** Share of words two titles have in common, 0 to 1. */
export function titleLikeness(a, b) {
  const A = words(a); const B = words(b);
  if (!A.length || !B.length) return 0;
  if (A.join("") === B.join("")) return 1;
  const left = new Set(A); const right = new Set(B);
  const shared = [...left].filter((w) => right.has(w)).length;
  const short = left.size <= right.size ? A : B;
  const long = short === A ? B : A;
  // A record often drops the subtitle: "X" is "X: a survey", when X is long enough to mean something.
  if (short.length >= 4 && long.slice(0, short.length).join(" ") === short.join(" ")) return 0.95;
  return shared / (left.size + right.size - shared);
}

const familyWords = (people) => new Set((people || []).flatMap((p) => words(typeof p === "string" ? p : p?.family)));

/** True, false, or null when either side has no authors to compare. */
export function sharesAuthor(refPeople, work) {
  const mine = (refPeople || []).filter((p) => p?.family);
  const theirs = familyWords(work.authorList?.length ? work.authorList : work.authors);
  if (!mine.length || !theirs.size) return null;
  return mine.some((p) => { const w = words(p.family); return w.length > 0 && w.every((x) => theirs.has(x)); });
}

const yearFits = (a, b) => (!a || !b ? null : Math.abs(Number(a) - Number(b)) <= 1); // online one year, in print the next

/** A record fetched by the reference's own DOI or arXiv number. */
export function judgeById(ref, work) {
  return titleLikeness(ref.title, work.title) >= 0.7 ? "verified" : "mismatch";
}

/** Records found by searching for the title: the title has to fit and something else has to agree. */
export function judgeBySearch(ref, people, works) {
  return works.find((w) => {
    if (titleLikeness(ref.title, w.title) < 0.9) return false;
    const author = sharesAuthor(people, w); const year = yearFits(ref.year, w.year);
    return author !== false && year !== false && (author || year);
  }) || null;
}

const SOURCE = { crossref: "Crossref", openalex: "OpenAlex", arxiv: "arXiv" };

export function checkRecord(state, work, extra = {}) {
  const link = work ? (work.doi ? `https://doi.org/${work.doi}` : work.url) : null;
  return {
    state, at: new Date().toISOString(),
    ...(work ? { by: SOURCE[work.source] || work.source, title: work.title } : {}),
    ...(/^https:\/\//.test(link || "") ? { url: link } : {}), ...extra,
  };
}

/** What a check was about; if this changes, the check no longer holds. */
export const checkedFacts = (ref) => JSON.stringify([ref.title, ref.doi || "", ref.arxivId || "", ref.year || "", ref.authors || ""]);
