/**
 * What people kept on the old Grounding, Reasoning, Debate and Philosophy
 * screens that isn't an argument map: channels, reference pages, debate threads,
 * live debates, reasoning chains and saved fact checks. (Argument maps come over
 * in claims.js.) Each comes over once; the originals are never touched.
 */
import { fromDebate } from "./claims.js";
import { writeNote } from "./papers.js";

const list = (v) => (Array.isArray(v) ? v : []);
const words = (v) => (v == null ? "" : typeof v === "string" ? v : String(v.statement || v.text || v.title || "")).trim();
const day = (at) => String(at || "").slice(0, 10);

/** @returns {number} how many things came over this time */
export function bringInRooms(s, me, h) {
  const STATE = globalThis._concordSTATE; if (!me || me === "anon" || !STATE) return 0;
  const phil = (k) => list(STATE.philosophyLens?.[k]?.get?.(me)); const lens = STATE.lensDomainIndex?.get?.("debate");
  const channels = phil("channels"); const pages = phil("references"); const threads = phil("debates"); const checks = list(STATE.groundingLens?.checks?.get?.(me));
  const chains = [...(STATE.reasoning?.chains?.values?.() || [])].filter((c) => c.ownerId === me);
  // A live debate that also made a map already came over with that map.
  const floors = [...(lens || [])].map((id) => STATE.lensArtifacts?.get?.(id)).filter((a) => a?.ownerId === me && a.type === "debate" && !a.data?.mapDebateId);
  if (!(s.papersBroughtIn instanceof Map)) s.papersBroughtIn = new Map();
  const done = { ...(s.papersBroughtIn.get(me) || {}) }; const fresh = (x) => x?.id && !(x.id in done);
  const saved = checks.filter(fresh);
  if (![...channels, ...pages, ...threads, ...chains, ...floors, ...saved].some(fresh)) return 0;
  let came = 0; const mark = (id, to) => { done[id] = to; came += 1; };
  const claim = (from, d) => { if (!s.claims.has(me)) s.claims.set(me, []); const c = fromDebate(d); c.from = from; s.claims.get(me).push(c); return c.id; };

  for (const c of channels.filter(fresh)) {
    const blocks = phil("blocks").filter((b) => list(b.channelIds).includes(c.id));
    const body = blocks.map((b) => [b.kind === "quote" ? `> ${words(b.content).replace(/\n/g, "\n> ")}` : words(b.content), b.imageUrl, b.embed?.url, b.source ? `From ${b.source}` : ""].filter(Boolean).join("\n")).join("\n\n");
    mark(c.id, writeNote(s, me, c.title, [c.description, body].filter(Boolean).join("\n\n"), c.createdAt, ["channel"]).id);
  }
  if (!s.references.has(me)) s.references.set(me, []);
  for (const p of pages.filter(fresh)) {
    const refs = s.references.get(me); let ref = refs.find((r) => p.url && r.url === p.url);
    if (!ref) { ref = { id: `ref_${p.id}`, title: p.title || p.topic, type: "webpage", authors: null, journal: "Wikipedia", year: null, doi: null, url: p.url || null, abstract: p.extract || null, tags: p.kind ? [p.kind] : [], status: "to_read", relatedIds: [], createdAt: p.savedAt || new Date().toISOString() }; refs.push(ref); }
    mark(p.id, ref.id);
  }
  for (const t of threads.filter(fresh)) {
    const posts = list(t.posts); const clear = posts.filter((p) => p.stance === "clarify"); const ids = new Set(posts.map((p) => p.id));
    const root = claim(`philosophy:${t.id}`, { id: t.id, thesis: t.claim || t.title, createdAt: t.createdAt, claims: posts.filter((p) => p.stance !== "clarify").map((p) => ({ id: p.id, text: p.body, stance: p.stance === "support" ? "pro" : "con", parentId: ids.has(p.replyTo) ? p.replyTo : null })) });
    // Clarifying remarks argue neither way, so they go to a note and not onto a side.
    if (clear.length) writeNote(s, me, `Remarks on ${t.title}`, clear.map((p) => p.body).join("\n\n"), t.createdAt, ["debate"]);
    mark(t.id, root);
  }
  for (const a of floors.filter(fresh)) {
    const d = a.data || {}; const side = (k, stance) => list(d[k]).filter((x) => words(x)).map((x, i) => ({ id: `${k}${i}`, text: words(x), stance }));
    mark(a.id, claim(`floor:${a.id}`, { id: a.id, thesis: d.topic || a.title, createdAt: a.createdAt || d.createdAt, claims: [...side("proArguments", "pro"), ...side("conArguments", "con")] }));
  }
  for (const c of chains.filter(fresh)) {
    const steps = list(c.steps).map((id) => STATE.reasoning.steps?.get?.(id)).filter((x) => x?.conclusion);
    mark(c.id, claim(`chain:${c.id}`, { id: c.id, thesis: words(c.conclusion) || c.question, createdAt: c.createdAt, updatedAt: c.updatedAt, claims: steps.flatMap((x) => [{ id: x.id, text: x.conclusion, stance: "pro" }, ...[x.justification, ...list(x.premises).map(words)].filter(Boolean).map((t, i) => ({ id: `${x.id}:${i}`, parentId: x.id, text: t, stance: "pro" }))]) }));
  }
  if (saved.length) {
    // An old verdict was a score, not a source that checked out, so it is kept as a record and never as a tick.
    const note = writeNote(s, me, "Fact checks from Grounding", saved.map((c) => [`## ${c.claim}`, `${String(c.verdict || "unverified").replace(/[_-]+/g, " ")}, ${day(c.checkedAt)}`, ...list(c.sources)].join("\n")).join("\n\n"), saved.at(-1).checkedAt, ["fact-check"]);
    for (const c of saved) mark(c.id, note.id);
  }
  s.papersBroughtIn.set(me, done); h.save(); return came;
}
