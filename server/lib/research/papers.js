/**
 * Everything the old Papers screen kept, brought into the one library, and what
 * the library gained from it: groups, duplicates, and papers whose standing
 * changed since you added them.
 *
 * Each old item comes over once. The originals are never touched, so nothing is
 * lost if this ever has to be redone.
 */
import crypto from "node:crypto";
import { storeArtifact } from "../artifact-store.js";
import { cachedFetchJson } from "../external-fetch.js";
import { recordStorageDelta, STORAGE_REASONS } from "../storage-quota.js";
import { fromHypothesis } from "./claims.js";
import { forgetPaperText } from "./ask.js";

const now = () => new Date().toISOString();
const newId = (p) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
const text = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
const list = (v) => (Array.isArray(v) ? v : []);
const squash = (v) => String(v || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const OLD_PDF = "old-paper:";
const year = (v) => { const n = v == null || v === "" ? NaN : Number(v); return Number.isInteger(n) && n > 0 && n < 10000 ? n : null; };
export const doiOf = (r) => String(r.doi || "").trim().toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, "") || (r.arxivId ? `10.48550/arxiv.${String(r.arxivId).replace(/v\d+$/, "").toLowerCase()}` : "");

/** Papers saved on the old screen: its own table first, then what is in memory. */
function oldKept(ctx, me, kind) {
  try {
    const row = ctx?.db?.prepare("SELECT data_json FROM paper_library WHERE user_id = ? AND kind = ?").get(me, kind);
    if (row) return list(JSON.parse(row.data_json));
  } catch { /* no table here: fall through to memory */ }
  return list(globalThis._concordSTATE?.paperLens?.[kind]?.get?.(me));
}
/** What someone wrote on the old Manuscript screen. */
function oldWriting(me) {
  const STATE = globalThis._concordSTATE; const ids = STATE?.lensDomainIndex?.get?.("paper");
  if (!ids || !STATE.lensArtifacts) return [];
  return [...ids].map((id) => STATE.lensArtifacts.get(id)).filter((a) => a && a.ownerId === me && ["project", "hypothesis", "evidence", "experiment", "citation"].includes(a.type));
}

/** A cheap look at whether anything old was written since last time; the full read can carry whole PDFs. */
const looked = new WeakMap(); // research state -> person -> what was there
function nothingNew(ctx, s, me) {
  const STATE = globalThis._concordSTATE; let saved = "";
  try { saved = (ctx?.db?.prepare("SELECT kind, updated_at FROM paper_library WHERE user_id = ? ORDER BY kind").all(me) || []).map((r) => r.kind + r.updated_at).join(); } catch { /* no table here */ }
  const stamp = `${saved}|${["papers", "collections", "summaries"].map((k) => STATE?.paperLens?.[k]?.get?.(me)?.length || 0)}|${STATE?.lensDomainIndex?.get?.("paper")?.size || 0}`;
  if (!looked.has(s)) looked.set(s, new Map());
  if (looked.get(s).get(me) === stamp) return true;
  looked.get(s).set(me, stamp); return false;
}

/** File a note under a name nobody else in this notebook has. */
export function writeNote(s, me, title, body, at, tags = []) {
  if (!s.notes.has(me)) s.notes.set(me, new Map());
  const notes = s.notes.get(me); const taken = new Set([...notes.values()].map((n) => n.title));
  const base = text(title, 190) || "Untitled"; let name = base; for (let i = 2; taken.has(name); i += 1) name = `${base} ${i}`;
  const n = { id: newId("note"), title: name, body: String(body).slice(0, 100_000), tags, createdAt: at || now(), updatedAt: at || now() }; notes.set(n.id, n); return n;
}

/** @returns {number} how many things came over this time */
export function bringInPapers(ctx, s, me, h) {
  if (!me || me === "anon" || nothingNew(ctx, s, me)) return 0;
  for (const k of ["papersBroughtIn", "claims"]) if (!(s[k] instanceof Map)) s[k] = new Map();
  const papers = oldKept(ctx, me, "papers"); const writing = oldWriting(me); const summaries = oldKept(ctx, me, "summaries"); const shelves = oldKept(ctx, me, "collections");
  const done = new Map(Object.entries(s.papersBroughtIn.get(me) || {})); // old id -> new id
  const fresh = (x) => x?.id && !done.has(x.id);
  if (![...papers, ...writing, ...summaries, ...shelves].some(fresh)) return 0;
  const mine = (k) => { if (!s[k].has(me)) s[k].set(me, k === "notes" ? new Map() : []); return s[k].get(me); };
  const refs = mine("references"); let came = 0; const arrived = new Set([...papers, ...shelves].filter(fresh).map((x) => x.id));

  const file = (p) => {
    const facts = { title: text(p.title, 400) || "Untitled", doi: text(p.doi, 120) || null, year: year(p.year) };
    const authors = Array.isArray(p.authors) ? p.authors.map((a) => text(a, 120)).filter(Boolean).join(", ") : text(p.authors, 4000);
    const arxivId = (text(p.refId, 120).match(/^arxiv:(.+)$/i) || text(p.url, 600).match(/arxiv\.org\/(?:abs|pdf)\/([\w./-]+?)(?:\.pdf)?$/i) || [])[1];
    const facts2 = { authors: authors || null, journal: text(p.venue || p.journal, 200) || null, volume: text(p.volume, 40) || null, pages: text(p.pages, 60) || null, url: text(p.url, 500) || null, abstract: text(p.abstract, 4000) || null, ...(arxivId ? { arxivId } : {}) };
    let ref = h.findDuplicate(refs, facts);
    if (ref) { for (const [k, v] of Object.entries({ ...facts, ...facts2 })) if (v && !ref[k]) ref[k] = v; } // fill gaps, never overwrite
    else { ref = { id: newId("ref"), type: "article", tags: [], status: ["to_read", "reading", "read"].includes(p.status) ? p.status : "to_read", relatedIds: [], createdAt: p.addedAt || p.createdAt || now(), ...facts, ...facts2 }; refs.push(ref); }
    ref.tags = [...new Set([...(ref.tags || []), ...list(p.tags).map((t) => text(t, 40).toLowerCase()).filter(Boolean)])].slice(0, 30);
    return ref;
  };
  const write = (title, body, at, tags) => writeNote(s, me, title, body, at, tags);

  for (const p of papers.filter(fresh)) {
    const ref = file(p); done.set(p.id, ref.id); came += 1;
    for (const a of list(p.annotations)) mine("annotations").push({ id: newId("ann"), referenceId: ref.id, page: Number(a.page) || null, quote: text(a.quote, 2000) || null, text: text(a.comment, 2000) || null, color: ["yellow", "green", "blue", "pink"].includes(a.color) ? a.color : "yellow", createdAt: a.createdAt || now() });
    if (p.pdf?.dataUrl) { mine("pdfs").push({ id: newId("pdf"), referenceId: ref.id, url: `${OLD_PDF}${p.id}`, filename: text(p.pdf.fileName, 240) || "paper.pdf", pages: null, createdAt: p.pdf.attachedAt || now() }); ref.hasPdf = true; }
    const own = text(String(p.notes || "").replace(/\n*## Highlights[\s\S]*$/, ""), 8000); // its highlights came over as highlights
    const versions = list(p.versions).filter((v) => v.content);
    if (own || versions.length || p.rating) {
      const n = write(`Notes on ${ref.title}`, [`About [[${ref.title}]]`, p.rating ? `Rated ${p.rating} out of 5` : "", own || versions.at(-1)?.content || ""].filter(Boolean).join("\n\n"), p.addedAt);
      if (versions.length) { if (!s.snapshots.has(me)) s.snapshots.set(me, new Map()); s.snapshots.get(me).set(n.id, versions.slice(-50).reverse().map((v) => ({ id: newId("snap"), noteId: n.id, title: n.title, body: v.content, tags: [], label: v.label || null, createdAt: v.createdAt || now() }))); }
    }
  }
  for (const c of shelves) {
    const ids = papers.filter((p) => list(p.collectionIds).includes(c.id) && (arrived.has(p.id) || arrived.has(c.id))).map((p) => done.get(p.id)).filter(Boolean);
    let shelf = mine("collections").find((x) => x.id === done.get(c.id));
    if (!shelf && fresh(c)) { shelf = mine("collections").find((x) => squash(x.name) === squash(c.name)); if (!shelf) { shelf = { id: newId("col"), name: text(c.name, 120) || "Papers", referenceIds: [], createdAt: c.createdAt || now() }; mine("collections").push(shelf); } done.set(c.id, shelf.id); came += 1; }
    if (shelf) shelf.referenceIds = [...new Set([...shelf.referenceIds, ...ids.filter((id) => refs.some((r) => r.id === id))])];
  }
  for (const x of summaries.filter(fresh)) {
    const names = { problem: "Problem", approach: "Approach", results: "Results", limitations: "Limits", whyItMatters: "Why it matters" };
    const body = [...Object.entries(names).filter(([k]) => x.summary?.[k]).map(([k, name]) => `## ${name}\n\n${x.summary[k]}`), list(x.summary?.keyTerms).length ? `Key terms: ${x.summary.keyTerms.map((t) => (typeof t === "string" ? t : t.term || "")).filter(Boolean).join(", ")}` : ""].filter(Boolean).join("\n\n");
    if (body) { done.set(x.id, write(`Summary of ${x.sourceTitle || "a paper"}`, body, x.savedAt).id); came += 1; } else done.set(x.id, "");
  }
  const evidence = new Map(writing.filter((a) => a.type === "evidence").map((a) => [a.id, a]));
  const claims = (() => { if (!s.claims.has(me)) s.claims.set(me, []); return s.claims.get(me); })();
  for (const a of writing.filter(fresh)) {
    const d = a.data || {}; const title = text(a.title, 190);
    if (a.type === "citation") done.set(a.id, file({ ...d, title: a.title, createdAt: a.createdAt }).id);
    else if (a.type === "hypothesis") { const c = fromHypothesis(a, list(d.linkedEvidence).map((id) => evidence.get(id)).filter(Boolean)); claims.push(c); done.set(a.id, c.id); }
    else if (a.type === "project") done.set(a.id, write(title, [text(d.content, 90_000), ...list(d.sections).filter((x) => x.body).map((x) => `## ${x.heading}\n\n${x.body}`)].filter(Boolean).join("\n\n"), a.createdAt, ["manuscript"]).id);
    else {
      const parts = a.type === "evidence" ? [["Source", d.source], ["Kind", d.type], ["Strength", d.strength], ["", d.summary]] : [["Status", d.status], ["Method", d.methodology], ["Results", d.results], ["Conclusions", d.conclusions]];
      done.set(a.id, write(title, parts.filter(([, v]) => v).map(([k, v]) => (k ? `${k}: ${v}` : v)).join("\n\n"), a.createdAt, [a.type]).id);
    }
    came += 1;
  }
  s.papersBroughtIn.set(me, Object.fromEntries(done)); h.save();
  return came;
}

/** A PDF kept inside an old paper becomes a stored file the first time it is opened. */
export async function storeOldPdf(ctx, me, att, h) {
  if (!att.url.startsWith(OLD_PDF)) return true;
  const paper = oldKept(ctx, me, "papers").find((p) => p.id === att.url.slice(OLD_PDF.length));
  const data = /^data:application\/pdf[^,]*;base64,(.+)$/s.exec(paper?.pdf?.dataUrl || ""); if (!data) return false;
  const bytes = Buffer.from(data[1], "base64"); if (!bytes.length || bytes.subarray(0, 1024).indexOf("%PDF-") < 0) return false;
  const id = newId("artifact"); const kept = await storeArtifact(id, bytes, "application/pdf", att.filename); const at = now();
  if (!att.url.startsWith(OLD_PDF)) return true; // another request stored it while this one was writing
  globalThis._concordSTATE.dtus.set(id, { id, tier: "regular", scope: "local", visibility: "private", domain: "research", title: att.filename, ownerId: me, createdBy: me, authorId: me, human: { summary: att.filename, bullets: [] }, core: { definitions: [], claims: [], examples: [] }, machine: { kind: "document", verifier: { format: "application/pdf", sizeBytes: kept.sizeBytes, hash: kept.hash } }, artifact: kept, lineage: { parents: [], children: [] }, authority: { score: 0.5 }, meta: { createdBy: me, ownerId: me, lens: "research", type: "document", tags: ["research"], createdAt: at }, createdAt: at });
  try { recordStorageDelta(ctx.db, me, kept.sizeBytes || bytes.length, STORAGE_REASONS.UPLOAD, id); } catch { /* the count can catch up later; the file is safe */ }
  att.url = `/api/artifact/${id}/stream`; h.save(); return true;
}

/** Sources that look like the same work: one DOI, or one title within a year of each other. */
export function findTwins(refs) {
  const groups = []; const used = new Set();
  const same = (a, b) => { const [x, y] = [doiOf(a), doiOf(b)]; if (x && y) return x === y; return !!squash(a.title) && squash(a.title) === squash(b.title) && (!a.year || !b.year || Math.abs(a.year - b.year) <= 1); };
  for (const a of refs) { if (used.has(a.id)) continue; const g = refs.filter((b) => !used.has(b.id) && (b === a || same(a, b))); if (g.length > 1) { g.forEach((x) => used.add(x.id)); groups.push(g); } }
  return groups;
}

export function registerPaperActions(register, h) {
  const act = (name, fn) => register("research", name, async (ctx, _a, params = {}) => {
    try {
      const s = h.state(); if (!s) return { ok: false, error: "STATE unavailable" };
      const me = h.actor(ctx); if (!me || me === "anon") return { ok: false, error: "Sign in first.", reason: "sign_in" };
      const r = await fn(s, me, params || {}, ctx);
      return typeof r === "string" ? { ok: false, error: r } : { ok: true, result: r };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });
  const refsOf = (s, me) => { if (!s.references.has(me)) s.references.set(me, []); return s.references.get(me); };

  // ── The same paper twice ────────────────────────────────────────────
  act("reference-twins", (s, me) => ({ groups: findTwins(refsOf(s, me)).map((g) => g.map((r) => ({ id: r.id, title: r.title, authors: r.authors, year: r.year, doi: r.doi, journal: r.journal, highlights: (s.annotations.get(me) || []).filter((a) => a.referenceId === r.id).length, hasPdf: (s.pdfs.get(me) || []).some((p) => p.referenceId === r.id), checked: r.check?.state === "verified" }))) }));

  act("reference-merge", (s, me, p, ctx) => {
    const refs = refsOf(s, me); const keep = refs.find((r) => r.id === p.keep); if (!keep) return "The source to keep isn’t in your library.";
    const gone = refs.filter((r) => r !== keep && list(p.ids).includes(r.id)); if (!gone.length) return "Pick at least two sources to combine.";
    const ids = new Set(gone.map((r) => r.id)); const to = (id) => (ids.has(id) ? keep.id : id); const uniq = (a) => [...new Set(a)];
    const facts = h.facts(keep);
    for (const r of gone) {
      for (const k of ["authors", "authorList", "year", "journal", "volume", "issue", "pages", "doi", "arxivId", "url", "abstract", "citationCount", "retracted"]) if (keep[k] == null || keep[k] === "") { if (r[k] != null && r[k] !== "") keep[k] = r[k]; }
      keep.tags = uniq([...(keep.tags || []), ...(r.tags || [])]).slice(0, 30); keep.relatedIds = uniq([...(keep.relatedIds || []), ...(r.relatedIds || [])]);
      if (r.status === "read" || (r.status === "reading" && keep.status === "to_read")) keep.status = r.status;
    }
    if (h.facts(keep) !== facts) delete keep.check; // the tick was for the old details
    for (const k of ["annotations", "pdfs"]) for (const x of s[k].get(me) || []) x.referenceId = to(x.referenceId);
    keep.hasPdf = (s.pdfs.get(me) || []).some((x) => x.referenceId === keep.id);
    for (const c of s.collections.get(me) || []) c.referenceIds = uniq(c.referenceIds.map(to));
    s.references.set(me, refs.filter((r) => !ids.has(r.id)));
    for (const r of s.references.get(me)) r.relatedIds = uniq((r.relatedIds || []).map(to)).filter((id) => id !== r.id);
    for (const claims of s.claims?.values?.() || []) for (const a of claims) for (const n of a.nodes) for (const b of n.backing) if (b.by === me) b.referenceId = to(b.referenceId);
    for (const n of s.notes.get(me)?.values?.() || []) for (const r of gone) if (r.title !== keep.title && n.body.includes(`[[${r.title}]]`)) n.body = n.body.split(`[[${r.title}]]`).join(`[[${keep.title}]]`);
    const moved = s.papersBroughtIn?.get?.(me); if (moved) for (const k of Object.keys(moved)) moved[k] = to(moved[k]);
    h.save(); for (const id of ids) forgetPaperText(ctx?.db, me, id); // the text is read again under the source that stayed
    return { reference: keep, removed: [...ids] };
  });

  // ── What changed since it was added ─────────────────────────────────
  act("library-changes", async (s, me) => {
    const refs = refsOf(s, me).filter((r) => /^10\.\d{4,9}\/[^|,\s]+$/.test(doiOf(r))); const by = new Map(); for (const r of refs) by.set(doiOf(r), [...(by.get(doiOf(r)) || []), r]);
    const dois = [...by.keys()]; const retracted = []; const cited = []; let found = 0; let missed = 0;
    for (let i = 0; i < dois.length && i < 1000; i += 50) {
      const some = dois.slice(i, i + 50);
      try {
        const data = await cachedFetchJson(`https://api.openalex.org/works?filter=doi:${some.map(encodeURIComponent).join("|")}&per-page=50&select=doi,is_retracted,cited_by_count&mailto=${encodeURIComponent(process.env.OPENALEX_MAILTO || "hello@concord-os.org")}`, { ttlMs: 600_000 });
        for (const w of data?.results || []) {for (const r of by.get(doiOf({ doi: w.doi })) || []) {
          found += 1; const before = r.citationCount;
          if (w.is_retracted) { r.retracted = true; retracted.push({ id: r.id, title: r.title }); } else delete r.retracted;
          if (Number.isFinite(w.cited_by_count)) { if (Number.isFinite(before) && w.cited_by_count > before) cited.push({ id: r.id, title: r.title, from: before, to: w.cited_by_count }); r.citationCount = w.cited_by_count; }
        }}
      } catch { missed += some.length; }
    }
    if (missed && !found) return "OpenAlex isn’t answering right now. Try again in a minute.";
    s.changesAt ||= new Map(); s.changesAt.set(me, now()); h.save();
    return { retracted, cited: cited.sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, 50), looked: found, missed, noDoi: refsOf(s, me).length - refs.length };
  });

  // ── Groups: the same ones the old Papers screen made ────────────────
  const groups = () => { const S = globalThis._concordSTATE; S.paperLens ||= {}; if (!(S.paperLens.groups instanceof Map)) S.paperLens.groups = new Map(); return S.paperLens.groups; };
  const nameOf = (ctx, id) => { try { return ctx.db.prepare("SELECT username FROM users WHERE id = ?").get(id)?.username || "Someone"; } catch { return "Someone"; } };
  const inside = (id, me) => { const g = groups().get(id); return g?.members.includes(me) ? g : null; };
  const GONE = "That group isn’t here, or you’re not in it."; const MOST = { members: 100, papers: 2000, groups: 100 };
  const see = (g, s, me, ctx) => ({ id: g.id, name: g.name, mine: g.ownerId === me, code: g.ownerId === me ? g.shareCode : null, people: g.members.map((id) => ({ userId: id, name: nameOf(ctx, id), owner: id === g.ownerId, me: id === me })),
    papers: g.papers.map((p) => ({ id: p.id, title: p.title, authors: Array.isArray(p.authors) ? p.authors.join(", ") : p.authors || null, year: p.year || null, doi: p.doi || null, url: p.url || null, by: nameOf(ctx, p.addedBy), addedAt: p.addedAt, canRemove: p.addedBy === me || g.ownerId === me, libraryId: h.findDuplicate(refsOf(s, me), p)?.id || null })) });
  const code = () => crypto.randomBytes(8).toString("base64url").replace(/[^A-Za-z0-9]/g, "x").toUpperCase();

  act("groups-list", (_s, me) => ({ groups: [...groups().values()].filter((g) => g.members.includes(me)).map((g) => ({ id: g.id, name: g.name, mine: g.ownerId === me, people: g.members.length, papers: g.papers.length })) }));
  act("group-get", (s, me, p, ctx) => { const g = inside(p.groupId, me); return g ? { group: see(g, s, me, ctx) } : GONE; });
  act("group-create", (s, me, p, ctx) => {
    const name = text(p.name, 120); if (!name) return "Give the group a name.";
    if ([...groups().values()].filter((g) => g.ownerId === me).length >= MOST.groups) return `You can make ${MOST.groups} groups.`;
    const g = { id: newId("grp"), name, description: "", ownerId: me, shareCode: code(), members: [me], papers: [], createdAt: now() }; groups().set(g.id, g); h.save(); return { group: see(g, s, me, ctx) };
  });
  act("group-join", (s, me, p, ctx) => {
    const c = text(p.code, 24).toUpperCase(); const g = c.length >= 6 ? [...groups().values()].find((x) => x.shareCode === c) : null; if (!g) return "No group has that code.";
    if (!g.members.includes(me)) { if (g.members.length >= MOST.members) return "That group is full."; g.members.push(me); h.save(); } return { group: see(g, s, me, ctx) };
  });
  act("group-add", (s, me, p, ctx) => {
    const g = inside(p.groupId, me); if (!g) return GONE; let added = 0;
    for (const id of list(p.ids).slice(0, 500)) {
      const r = refsOf(s, me).find((x) => x.id === id); if (!r || findTwins([r, ...g.papers]).some((t) => t.includes(r))) continue;
      if (g.papers.length >= MOST.papers) return `A group can hold ${MOST.papers} papers.`;
      g.papers.push({ id: newId("gp"), title: r.title, authors: r.authors, year: r.year, venue: r.journal, abstract: r.abstract, url: r.url || null, doi: r.doi || null, ...(r.arxivId ? { arxivId: r.arxivId } : {}), addedBy: me, addedAt: now() }); added += 1;
    }
    if (added) h.save(); return { added, group: see(g, s, me, ctx) };
  });
  act("group-take", (s, me, p, ctx) => {
    const g = inside(p.groupId, me); const it = g?.papers.find((x) => x.id === p.paperId); if (!it) return g ? "Someone removed that paper." : GONE;
    let ref = h.findDuplicate(refsOf(s, me), it);
    if (!ref) { ref = { id: newId("ref"), title: it.title, authors: Array.isArray(it.authors) ? it.authors.join(", ") : it.authors || null, year: year(it.year), type: "article", journal: it.venue || null, volume: null, issue: null, pages: null, doi: it.doi || null, url: it.url || null, abstract: it.abstract || null, ...(it.arxivId ? { arxivId: it.arxivId } : {}), tags: [], status: "to_read", relatedIds: [], createdAt: now() }; refsOf(s, me).push(ref); h.save(); }
    return { reference: ref, group: see(g, s, me, ctx) };
  });
  act("group-drop", (s, me, p, ctx) => {
    const g = inside(p.groupId, me); if (!g) return GONE; const it = g.papers.find((x) => x.id === p.paperId); if (!it) return "Someone removed that paper already.";
    if (it.addedBy !== me && g.ownerId !== me) return "Only the person who added it, or the group’s owner, can remove it.";
    g.papers = g.papers.filter((x) => x !== it); h.save(); return { group: see(g, s, me, ctx) };
  });
  act("group-leave", (s, me, p, ctx) => {
    const g = inside(p.groupId, me); if (!g) return GONE; const who = p.userId || me;
    if (g.ownerId !== me && who !== me) return "Only the group’s owner can do that.";
    if (who === g.ownerId) { groups().delete(g.id); h.save(); return { deleted: g.id }; }
    g.members = g.members.filter((x) => x !== who); g.shareCode = code(); h.save(); // the old code would let them straight back in
    return who === me ? { left: g.id } : { group: see(g, s, me, ctx) };
  });

  // ── A note as a file ────────────────────────────────────────────────
  act("note-export", (s, me, p) => {
    const n = s.notes.get(me)?.get(String(p.noteId)); if (!n) return "That note was deleted.";
    const refs = new Map(refsOf(s, me).map((r) => [r.title, r])); const used = [];
    const cite = (r) => { if (!used.includes(r)) used.push(r); return r; };
    const slug = squash(n.title).replace(/ /g, "-").slice(0, 60) || "note";
    if (p.format === "tex") {
      const TEX = { "\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", $: "\\$", "&": "\\&", "#": "\\#", _: "\\_", "%": "\\%", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
      const esc = (v) => v.replace(/[\\{}$&#_%~^]/g, (c) => TEX[c]);
      const line = (v) => v.split(/(\[\[[^\]]{1,400}\]\])/).map((part) => { const m = /^\[\[(.+)\]\]$/.exec(part); if (m) { const r = refs.get(m[1].trim()); return r ? `\\cite{${h.key(cite(r))}}` : esc(m[1]); } return esc(part).replace(/\*\*(.+?)\*\*/g, "\\textbf{$1}").replace(/(^|\W)\*(\S.*?)\*(?=\W|$)/g, "$1\\emph{$2}"); }).join("");
      const out = []; let open = null; const close = () => { if (open) { out.push(`\\end{${open}}`); open = null; } };
      for (const raw of n.body.split("\n")) {
        const head = /^(#{1,3})\s+(.*)$/.exec(raw); const item = /^\s*[-*]\s+(?:\[[ x]\]\s*)?(.*)$/.exec(raw); const quote = /^>\s?(.*)$/.exec(raw);
        if (head) { close(); out.push(`\\${["section", "subsection", "subsubsection"][head[1].length - 1]}{${line(head[2])}}`); }
        else if (item || quote) { const env = item ? "itemize" : "quote"; if (open !== env) { close(); out.push(`\\begin{${env}}`); open = env; } out.push(item ? `\\item ${line(item[1])}` : line(quote[1])); }
        else { if (raw.trim() || open !== "quote") close(); out.push(line(raw)); }
      }
      close();
      const bib = used.map((r) => h.cite(r, "bibtex")).join("\n\n");
      const head = [bib ? `\\begin{filecontents}[overwrite]{${slug}.bib}\n${bib}\n\\end{filecontents}\n` : "", "\\documentclass{article}\n\\usepackage[utf8]{inputenc}\n", `\\title{${esc(n.title)}}\n\\begin{document}\n\\maketitle\n`].filter(Boolean).join("\n");
      return { filename: `${slug}.tex`, mime: "application/x-tex", content: `${head}\n${out.join("\n")}\n${bib ? `\n\\bibliographystyle{plain}\n\\bibliography{${slug}}\n` : ""}\\end{document}\n` };
    }
    const body = n.body.replace(/\[\[([^\]]{1,400})\]\]/g, (_m, t) => { const r = refs.get(t.trim()); return r ? `${t.trim()} [${(cite(r), used.indexOf(r) + 1)}]` : t; });
    return { filename: `${slug}.md`, mime: "text/markdown", content: `# ${n.title}\n\n${body.trim()}\n${used.length ? `\n## Sources\n\n${used.map((r, i) => `${i + 1}. ${h.cite(r, p.style).replace(/\s+/g, " ")}`).join("\n")}\n` : ""}` };
  });
}
