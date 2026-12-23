// server/lib/research/ask.js
//
// Ask your library: a question answered from the papers someone has, with the
// exact words behind every sentence.
//
// The model only ever sees passages from that person's own papers, and it must
// quote them. Each quote is looked up in the passage it claims to come from; a
// sentence with no quote that is really there is left out, and we say so.
import crypto from "node:crypto";
import { TASK_PROMPTS } from "../prompt-registry.js";
import { actionsFor, askModel, jsonIn } from "./act.js";
import { findPassages, wordsOf } from "./claims.js";

const LIMIT = { pages: 3000, page: 30_000, chars: 6_000_000, passage: 1100, papers: 12, perPaper: 4, question: 500 };
export const owner = (userId) => `u${crypto.createHash("sha256").update(String(userId)).digest("hex").slice(0, 32)}`;

/** PDF text as sentences: words split across lines are joined, line breaks go. */
const tidy = (t) => String(t || "").slice(0, LIMIT.page).replace(/\p{Cc}/gu, (c) => (c === "\n" ? c : " ")).replace(/(\p{Ll})[-\u00ad] *\n *(?=\p{Ll})/gu, "$1").replace(/\s+/g, " ").trim();
/** A page in pieces small enough to show, cut between sentences where it can be. */
export function piecesOf(page) {
  const out = []; let rest = tidy(page);
  while (rest.length > LIMIT.passage) {
    const head = rest.slice(0, LIMIT.passage); const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "));
    const at = stop > LIMIT.passage / 3 ? stop + 1 : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : LIMIT.passage;
    out.push(rest.slice(0, at).trim()); rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

const letters = (s) => {
  let out = ""; const at = [];
  for (let i = 0; i < s.length;) {
    const c = String.fromCodePoint(s.codePointAt(i));
    for (const x of c.normalize("NFKD").toLowerCase()) if (/[\p{L}\p{N}]/u.test(x)) { out += x; for (let k = 0; k < x.length; k += 1) at.push(i); }
    i += c.length;
  }
  return { out, at };
};
/** The passage's own words for a quote, or null if it isn't there. Case, spacing and punctuation may differ; words may not. */
export function quoteIn(passage, quote) {
  const p = letters(passage); const q = letters(String(quote || "")).out; if (q.length < 12) return null;
  const i = p.out.indexOf(q); if (i < 0) return null;
  let end = p.at[i + q.length - 1] + 1; while (end < passage.length && /[)\].,%"”’]/.test(passage[end])) end += 1;
  return passage.slice(p.at[i], end);
}

/** Keep the sentences whose quotes are really in the passages they name. */
export function backed(answer, passages) {
  const rows = Array.isArray(answer?.sentences) ? answer.sentences.slice(0, 20) : []; const kept = []; let dropped = 0;
  for (const r of rows) {
    const text = String(r?.text || "").replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, "").replace(/\s+/g, " ").trim().slice(0, 700); if (!text) continue;
    const quotes = []; const said = new Set();
    for (const q of (Array.isArray(r.quotes) ? r.quotes : []).slice(0, 6)) {
      const p = passages[Number(q?.passage) - 1]; const words = p && quoteIn(p.text, q.quote);
      if (words && !said.has(p.n + words)) { said.add(p.n + words); quotes.push({ passage: p.n, quote: words }); }
    }
    if (quotes.length) kept.push({ text, quotes }); else dropped += 1;
  }
  return { sentences: kept, dropped };
}

export function forgetPaperText(db, userId, referenceId = null) {
  if (!db) return;
  try { forget(db, userId, referenceId); } catch (e) { if (!/no such table/.test(String(e?.message))) throw e; } // nothing was ever read here
}
function forget(db, userId, referenceId) {
  const o = owner(userId);
  if (referenceId) {
    db.prepare("DELETE FROM research_paper_text WHERE rowid IN (SELECT rowid FROM research_paper_text WHERE research_paper_text MATCH ? AND reference_id = ?)").run(`owner:${o}`, referenceId);
    db.prepare("DELETE FROM research_paper_read WHERE user_id = ? AND reference_id = ?").run(userId, referenceId);
  } else {
    db.prepare("DELETE FROM research_paper_text WHERE rowid IN (SELECT rowid FROM research_paper_text WHERE research_paper_text MATCH ?)").run(`owner:${o}`);
    db.prepare("DELETE FROM research_paper_read WHERE user_id = ?").run(userId);
  }
}

/** Passages that share words with the question: pages first, then highlights and abstracts. */
export function passagesFor(db, me, question, refs, highlights) {
  const byId = new Map(refs.map((r) => [r.id, r])); const words = wordsOf(question).slice(0, 24); const found = []; const per = new Map();
  if (!words.length || !refs.length) return [];
  const rows = db ? db.prepare(`SELECT reference_id AS id, page, body FROM research_paper_text WHERE research_paper_text MATCH ? AND reference_id IN (SELECT value FROM json_each(?))
    ORDER BY bm25(research_paper_text, 0, 0, 0, 1) LIMIT 60`).all(`owner:${owner(me)} AND body:(${words.map((w) => `"${w}"*`).join(" OR ")})`, JSON.stringify([...byId.keys()])) : [];
  const add = (id, page, text, from) => {
    if ((per.get(id) || 0) >= (refs.length === 1 ? LIMIT.papers : LIMIT.perPaper) || found.length >= LIMIT.papers || found.some((f) => f.referenceId === id && (f.text.includes(text) || quoteIn(f.text, text)))) return;
    per.set(id, (per.get(id) || 0) + 1); found.push({ n: found.length + 1, referenceId: id, title: byId.get(id).title, page, text, from });
  };
  for (const r of rows.slice(0, 60)) { if (found.length >= LIMIT.papers - 4) break; add(r.id, r.page, r.body, "page"); }
  for (const p of findPassages(question, refs, highlights, 12)) { add(p.referenceId, p.page, p.quote, p.from); }
  for (const r of rows) { add(r.id, r.page, r.body, "page"); }
  return found;
}

export function registerAskActions(register, h) {
  const act = actionsFor(register, h);
  const refsOf = (s, me) => s.references.get(me) || [];

  act("paper-text-status", (s, me, _p, ctx) => {
    const read = new Map(ctx.db.prepare("SELECT reference_id, pages, chars FROM research_paper_read WHERE user_id = ? AND done = 1").all(me).map((r) => [r.reference_id, r]));
    return { papers: refsOf(s, me).map((r) => ({ id: r.id, title: r.title, pages: read.get(r.id)?.pages ?? null, hasText: (read.get(r.id)?.chars || 0) > 0 })) };
  });

  // The browser reads the PDF (it already can) and sends the words, some pages at a time.
  act("paper-text-save", (s, me, p, ctx) => {
    const ref = refsOf(s, me).find((r) => r.id === p.referenceId); if (!ref) return "That source isn’t in your library.";
    const from = Number(p.from); const pages = Array.isArray(p.pages) ? p.pages : null;
    if (!pages || !Number.isInteger(from) || from < 1 || from + pages.length > LIMIT.pages + 1) return "Those pages can’t be saved.";
    const o = owner(me); const { db } = ctx;
    const had = from === 1 ? null : db.prepare("SELECT pages, chars, done FROM research_paper_read WHERE user_id = ? AND reference_id = ?").get(me, ref.id);
    if (from !== 1 && (!had || had.done || had.pages !== from - 1)) return "Start this paper again from its first page.";
    const texts = pages.map((t) => piecesOf(t)); const chars = (had?.chars || 0) + texts.flat().reduce((n, t) => n + t.length, 0);
    if (chars > LIMIT.chars) return "This paper has more text than Concord can keep.";
    db.transaction(() => {
      if (from === 1) forgetPaperText(db, me, ref.id);
      const put = db.prepare("INSERT INTO research_paper_text (owner, reference_id, page, body) VALUES (?, ?, ?, ?)");
      texts.forEach((list, i) => { for (const t of list) put.run(o, ref.id, from + i, t); });
      db.prepare("INSERT INTO research_paper_read (user_id, reference_id, pages, chars, done, read_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, reference_id) DO UPDATE SET pages = excluded.pages, chars = excluded.chars, done = excluded.done, read_at = excluded.read_at")
        .run(me, ref.id, from + pages.length - 1, chars, p.done ? 1 : 0, new Date().toISOString());
    })();
    return { pages: from + pages.length - 1, chars };
  });

  act("library-ask", async (s, me, p, ctx) => {
    const question = String(p.question || "").replace(/\s+/g, " ").trim().slice(0, LIMIT.question);
    if (question.length < 3) return "Type a question first.";
    const all = refsOf(s, me); const refs = Array.isArray(p.ids) ? all.filter((r) => p.ids.includes(r.id)) : all;
    if (!refs.length) return "There are no sources to ask yet. Add a paper first.";
    let passages = passagesFor(ctx.db, me, question, refs, s.annotations.get(me) || []);
    // "What did this paper find?" shares no words with the paper, so one paper is read from its start.
    if (refs.length === 1 && passages.length < 4 && ctx.db) {
      const rows = ctx.db.prepare("SELECT page, body FROM research_paper_text WHERE research_paper_text MATCH ? AND reference_id = ? ORDER BY rowid").all(`owner:${owner(me)}`, refs[0].id);
      const more = [...rows.slice(0, 5), ...rows.filter((r) => /\b(?:conclu|we (?:find|found|show)|results? (?:show|suggest|indicate)|limitation)/i.test(r.body)).slice(-5)];
      for (const r of more) if (!passages.some((x) => x.text === r.body)) passages.push({ referenceId: refs[0].id, title: refs[0].title, page: r.page, text: r.body, from: "page" });
      if (!rows.length && refs[0].abstract && !passages.some((x) => x.text === refs[0].abstract)) passages.push({ referenceId: refs[0].id, title: refs[0].title, page: null, text: refs[0].abstract, from: "abstract" });
      passages = passages.slice(0, LIMIT.papers).map((x, i) => ({ ...x, n: i + 1 }));
    }
    const base = { question, sources: refs.length, passages };
    if (!passages.length) return { ...base, sentences: [], dropped: 0, answered: false, why: "nothing" };
    const said = await askModel(ctx.llm, {
      system: TASK_PROMPTS.askLibrary(), maxTokens: 1400,
      prompt: `Question: ${question}\n\n${passages.map((x) => `<passage number="${x.n}" paper="${x.title.replace(/["<>]/g, "")}">\n${x.text.replace(/<\/?passage/gi, "")}\n</passage>`).join("\n\n")}`,
    });
    if (!said) return { ...base, sentences: [], dropped: 0, answered: false, why: "no_model" };
    const { sentences, dropped } = backed(jsonIn(said), passages);
    return { ...base, sentences, dropped, answered: sentences.length > 0, why: sentences.length ? null : "unbacked" };
  });
}
