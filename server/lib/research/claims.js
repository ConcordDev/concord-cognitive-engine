/**
 * Claims: what someone wants to show, the reasons for and against it, and the
 * passages that back each one. Concord never says a claim is true. It says
 * which passages a person attached, from which sources, and whether those
 * sources are real.
 */
import crypto from "node:crypto";

export const LIMITS = { claims: 300, nodes: 300, backing: 30, text: 600, quote: 2000, deep: 12, people: 30 };
const now = () => new Date().toISOString();
const newId = (p) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
const clean = (v, max) => String(v == null ? "" : v).replace(/\p{Cc}/gu, (c) => (c === "\n" || c === "\t" ? c : "")).trim().slice(0, max);
const squash = (v) => String(v || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Common argument shapes: each opens with the reasons it needs and the questions a critic will ask. */
export const TEMPLATES = [
  { id: "cause", name: "One thing causes another", parts: [["for", "They happen together"], ["for", "How one brings about the other"], ["against", "Something else could explain both"]], questions: ["Could it run the other way round?", "Is there a third thing behind both?"] },
  { id: "analogy", name: "This case is like that one", parts: [["for", "The case you know"], ["for", "What the two share that matters"], ["against", "Where they differ"]], questions: ["Are they alike in what matters here?", "Does a difference break the comparison?"] },
  { id: "expert", name: "An expert says so", parts: [["for", "Who says it, and what they said"], ["for", "Why they know this field"], ["against", "Experts who disagree"]], questions: ["Is this inside their field?", "Do others in the field agree?"] },
  { id: "action", name: "We should do this", parts: [["for", "The good it would do"], ["for", "Why it would work"], ["against", "What it would cost"], ["against", "What else we could do instead"]], questions: ["How likely are the good results?", "Who would bear the cost?"] },
  { id: "deduce", name: "It follows from two facts", parts: [["for", "A rule that always holds"], ["for", "Why this case falls under it"]], questions: ["Does the rule really always hold?", "Is this truly such a case?"] },
  { id: "eliminate", name: "Every other explanation fails", parts: [["for", "All the possible explanations"], ["for", "Why each of the others fails"], ["against", "An explanation left out"]], questions: ["Is the list complete?", "Was each one fairly ruled out?"] },
];

/** What the passages on one claim add up to. `check` is the source's own state right now. */
export function standingOf(backing) {
  const yes = backing.filter((b) => b.side === "supports"); const no = backing.filter((b) => b.side === "disputes");
  const real = (list) => list.some((b) => b.check === "verified" && !b.retracted);
  if (yes.length && no.length) return "disputed";
  if (no.length) return "against";
  if (!yes.length) return "bare";
  return real(yes) ? "backed" : "unchecked";
}

const COMMON = new Set("a an and are as at be been but by can could did do does for from had has have how if in into is it its may might more most no not of on or our should so some such than that the their them then there these they this to was we were what when which while who why will with would you your also about between during each both all any only over same very using used use study paper results show shows showed".split(" "));
/** Word stems good enough to match "reduces" with "reduced"; never shown to anyone. */
const stem = (w) => w.replace(/(?:ization|isation)$/, "ize").replace(/(?:ations?|ings?|edly|ed|es|s|ly)$/, "").replace(/e$/, "") || w;
export const wordsOf = (v) => [...new Set(squash(v).split(" ").filter((w) => w.length > 2 && !COMMON.has(w)).map(stem))];

const SHORT_FORM = /(?:\b(?:al|e\.g|i\.e|vs|cf|fig|figs|eq|ref|no|dr|prof|mr|ms|mrs|st|approx|ca)|\b\p{Lu})\.$/iu;
export function sentencesOf(v) {
  const out = [];
  for (const part of String(v || "").replace(/\s+/g, " ").trim().split(/(?<=[.!?]["”)]?) (?=[\p{Lu}\d"“(])/u)) {
    if (out.length && SHORT_FORM.test(out[out.length - 1])) out[out.length - 1] += ` ${part}`; else out.push(part);
  }
  return out.filter((s) => s.length > 20);
}

/**
 * Passages in someone's own library that share rare words with a claim. This
 * is a finding aid. It says nothing about which way a passage points.
 */
export function findPassages(claim, refs, highlights, most = 12) {
  const want = wordsOf(claim); const pool = [];
  const byId = new Map(refs.map((r) => [r.id, r]));
  for (const h of highlights) if (h.quote && byId.has(h.referenceId)) pool.push({ referenceId: h.referenceId, quote: h.quote, page: h.anchor?.page ?? h.page ?? null, from: "highlight", highlightId: h.id });
  for (const r of refs) for (const s of sentencesOf(r.abstract)) pool.push({ referenceId: r.id, quote: s, page: null, from: "abstract", highlightId: null });
  const bags = pool.map((p) => new Set(wordsOf(p.quote)));
  const rare = new Map(want.map((w) => [w, Math.log(1 + pool.length / (1 + bags.filter((b) => b.has(w)).length))]));
  const total = [...rare.values()].reduce((a, b) => a + b, 0) || 1;
  const least = want.length <= 2 ? 1 : 2; // one shared word is a coincidence
  return pool.map((p, i) => { const shared = want.filter((w) => bags[i].has(w)); return { ...p, shared: shared.length, score: shared.reduce((a, w) => a + rare.get(w), 0) / total + (p.from === "highlight" ? 0.05 : 0) }; })
    .filter((p) => p.shared >= least).sort((a, b) => b.score - a.score).slice(0, most)
    .map(({ score: _s, shared: _n, ...p }) => ({ ...p, title: byId.get(p.referenceId).title }));
}

/** Suggest the separate claims inside one sentence. The person edits them before anything is saved. */
export function splitClaim(text) {
  const parts = []; let rest = clean(text, LIMITS.text).replace(/[.\s]+$/, "");
  const why = rest.match(/^(.{12,}?),?\s+because\s+(.{8,})$/i);
  let reason = null;
  if (why) { rest = why[1]; reason = why[2]; }
  const long = (s) => s.split(/\s+/).length >= 3;
  for (const sentence of rest.split(/(?<=[.!?])\s+|;\s+/)) {
    let left = sentence.trim(); let m;
    while ((m = left.match(/^(.*?)(,\s+(?:and|but|while|whereas|although)\s+|\s+(?:but|while|whereas|although)\s+|\s+and\s+)(.*)$/i)) && !(/\b(?:between|both|either)\b/i.test(m[1]))) {
      if (!long(m[1]) || !long(m[3])) break;
      parts.push(m[1]); left = m[3];
    }
    parts.push(left);
  }
  const tidy = (s) => { const t = s.replace(/^[\s,]+|[\s,.]+$/g, ""); return t && t[0].toUpperCase() + t.slice(1); };
  return { claims: parts.map(tidy).filter(Boolean), reason: reason ? tidy(reason) : null };
}

const node = (text, parentId, side, extra = {}) => ({ id: newId("cl"), parentId, side, text, backing: [], at: now(), ...extra });
const argument = (nodes, extra = {}) => ({ id: newId("arg"), nodes, people: [], token: null, questions: [], createdAt: now(), updatedAt: now(), ...extra });

/** Someone's maps from the old Reasoning and Debate screens, in the new shape. The originals stay where they are. */
export function fromReasoning(map) {
  const out = [];
  const visit = (n, parentId, side, nodes, depth) => {
    const mine = node(clean(n.text, LIMITS.text) || "Untitled", parentId, side);
    mine.backing = (n.evidence || []).slice(0, LIMITS.backing).map((e) => ({ id: newId("bk"), referenceId: null, by: null, side: "supports", quote: "", page: null, from: "old", title: clean(e.title, 240), authors: clean(e.source, 240) || null, year: null, url: /^https?:\/\//i.test(e.url || "") ? clean(e.url, 600) : null, at: now() }));
    nodes.push(mine);
    for (const c of n.children || []) if (nodes.length < LIMITS.nodes) visit(c, depth >= LIMITS.deep ? parentId || mine.id : mine.id, c.stance === "con" ? "against" : "for", nodes, depth + 1);
    return nodes;
  };
  for (const root of map.nodes || []) out.push(argument(visit(root, null, "claim", [], 1), { from: `reasoning:${map.id}`, createdAt: map.createdAt || now(), updatedAt: map.updatedAt || now() }));
  return out;
}
export function fromDebate(d) {
  const root = node(clean(d.thesis, LIMITS.text) || "Untitled", null, "claim"); const ids = new Map(); const nodes = [root];
  const claims = (d.claims || []).slice(0, LIMITS.nodes - 1);
  for (const c of claims) ids.set(c.id, newId("cl"));
  for (const c of claims) {
    const n = node(clean(c.text, LIMITS.text) || "Untitled", ids.get(c.parentId) || root.id, c.stance === "con" ? "against" : "for"); n.id = ids.get(c.id);
    n.backing = (c.sources || []).slice(0, LIMITS.backing).map((s) => ({ id: newId("bk"), referenceId: null, by: null, side: "supports", quote: clean(s.note, LIMITS.quote), page: null, from: "old", title: clean(s.title, 240), authors: null, year: null, url: /^https?:\/\//i.test(s.url || "") ? clean(s.url, 600) : null, at: now() }));
    nodes.push(n);
  }
  return argument(nodes, { from: `debate:${d.id}`, createdAt: d.createdAt || now(), updatedAt: d.updatedAt || now() });
}

/** A hypothesis from the old Manuscript screen: its statement, with the evidence linked to it as reasons. */
export function fromHypothesis(a, evidence) {
  const d = a.data || {}; const root = node(clean(d.statement || a.title, LIMITS.text) || "Untitled", null, "claim"); const nodes = [root];
  if (clean(d.rationale, LIMITS.text)) nodes.push(node(clean(d.rationale, LIMITS.text), root.id, "for"));
  for (const e of evidence.slice(0, 100)) {
    const n = node(clean(e.data?.summary || e.title, LIMITS.text) || "Untitled", root.id, "for");
    if (e.data?.source) n.backing.push({ id: newId("bk"), referenceId: null, by: null, side: "supports", quote: "", page: null, from: "old", title: clean(e.data.source, 240), authors: null, year: null, url: /^https?:\/\//i.test(e.data.source) ? clean(e.data.source, 600) : null, at: now() });
    nodes.push(n);
  }
  return argument(nodes, { from: `paper:${a.id}`, createdAt: a.createdAt || now(), updatedAt: a.updatedAt || a.createdAt || now() });
}

/** The claim and its reasons as an outline, with a numbered list of the sources it leans on. */
export function toOutline(view, cite) {
  const sources = []; const seen = new Map();
  const num = (b) => { const key = b.source?.id || `${b.title}|${b.url || ""}`; if (!seen.has(key)) { seen.set(key, sources.length + 1); sources.push(b.source ? cite(b.source) : [b.authors, b.title, b.url].filter(Boolean).join(". ")); } return seen.get(key); };
  const kids = (id) => view.nodes.filter((n) => n.parentId === id);
  const line = (v) => String(v).replace(/\s+/g, " ").trim();
  const words = { backed: "", unchecked: " (its source is not checked yet)", disputed: " (sources on both sides)", against: " (only evidence against)", bare: " (no source yet)" };
  const out = [];
  const visit = (n, depth) => {
    const pad = "  ".repeat(Math.max(0, depth));
    out.push(depth < 0 ? `# ${line(n.text)}` : `${pad}- ${n.side === "against" ? "Against" : "For"}: ${line(n.text)}${words[n.standing]}`);
    for (const b of n.backing) out.push(`${"  ".repeat(depth + 1)}- ${b.side === "disputes" ? "Disputed by" : "Backed by"} [${num(b)}]${b.quote ? `: “${line(b.quote)}”` : ""}${b.page ? ` (p. ${b.page})` : ""}`);
    for (const k of kids(n.id)) visit(k, depth + 1);
  };
  visit(view.nodes[0], -1);
  if (sources.length) out.push("", "## Sources", "", ...sources.map((s, i) => `${i + 1}. ${line(s)}`));
  return `${out.join("\n")}\n`;
}

/**
 * The actions. `h` is what research.js already has: its state, save, who is
 * asking, their sources and highlights, and one way to write a citation.
 */
export function registerClaimActions(register, h) {
  const store = () => { const s = h.state(); if (!s) return null; for (const k of ["claims", "claimsBroughtIn"]) if (!(s[k] instanceof Map)) s[k] = new Map(); return s; };
  const mine = (s, me) => { if (!s.claims.has(me)) s.claims.set(me, []); return s.claims.get(me); };
  const refOf = (s, owner, id) => (owner && id ? (s.references.get(owner) || []).find((r) => r.id === id) : null) || null;
  const nameOf = (ctx, id) => { try { return ctx?.db?.prepare("SELECT username FROM users WHERE id = ?").get(id)?.username || "Someone"; } catch { return "Someone"; } };

  /** An argument this person may see, and whether they may change it. */
  const find = (s, me, id) => {
    for (const [owner, list] of s.claims) {
      const a = list.find((x) => x.id === id); if (!a) continue;
      if (owner === me) return { a, owner, can: "edit" };
      const p = a.people.find((x) => x.userId === me); return p ? { a, owner, can: p.can } : null;
    }
    return null;
  };
  const viewBacking = (s, b) => {
    const ref = refOf(s, b.by, b.referenceId);
    return { id: b.id, side: b.side, quote: b.quote, page: b.page, from: b.from, by: b.by, gone: !!b.referenceId && !ref, title: ref?.title || b.title, authors: ref?.authors || b.authors || null, year: ref?.year ?? b.year ?? null, url: ref?.url || b.url || null, referenceId: b.referenceId, check: ref?.check?.state || null, retracted: !!ref?.retracted };
  };
  const view = (ctx, s, me, { a, owner, can }) => ({
    id: a.id, mine: owner === me, can, owner: owner === me ? null : nameOf(ctx, owner), questions: a.questions || [], updatedAt: a.updatedAt,
    token: owner === me ? a.token : null, people: owner === me ? a.people.map((p) => ({ userId: p.userId, name: nameOf(ctx, p.userId), can: p.can })) : [],
    nodes: a.nodes.map((n) => { const backing = n.backing.map((b) => viewBacking(s, b)); return { id: n.id, parentId: n.parentId, side: n.side, text: n.text, prompt: n.prompt || null, backing: backing.map(({ by, ...b }) => ({ ...b, inMyLibrary: by === me && !b.gone && !!b.referenceId })), standing: standingOf(backing) }; }),
  });

  const act = (name, fn, { write = true } = {}) => register("research", name, async (ctx, _a, params = {}) => {
    try {
      const s = store(); if (!s) return { ok: false, error: "STATE unavailable" };
      const me = h.actor(ctx); if (write && (!me || me === "anon")) return { ok: false, error: "Sign in to keep claims.", reason: "sign_in" };
      const r = fn(s, me, params || {}, ctx);
      return typeof r === "string" ? { ok: false, error: r } : { ok: true, result: r };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });
  /** For changes to one argument: find it, check the right to edit, change it, save, and return it whole. */
  const change = (name, fn) => act(name, (s, me, p, ctx) => {
    const got = find(s, me, p.claimId); if (!got) return "That claim isn’t here any more.";
    if (got.can !== "edit") return "You can read this claim but not change it.";
    const wrong = fn(got.a, p, s, me, ctx, got); if (typeof wrong === "string") return wrong;
    got.a.updatedAt = now(); h.save();
    return { claim: view(ctx, s, me, got) };
  });
  const nodeIn = (a, id) => a.nodes.find((n) => n.id === id);
  const depthOf = (a, n) => { let d = 1; for (let x = n; x?.parentId && d < 50; d += 1) x = nodeIn(a, x.parentId); return d; };

  act("claims-list", (s, me, _p, ctx) => {
    h.bringIn?.(ctx);
    if (me && me !== "anon") {
      // Maps made on the old Reasoning and Debate screens come along once each.
      const done = new Set(s.claimsBroughtIn.get(me) || []); const before = done.size; const list = mine(s, me);
      const STATE = globalThis._concordSTATE;
      for (const m of STATE?.reasoningLens?.maps?.get?.(me)?.values?.() || []) if (!done.has(`reasoning:${m.id}`)) { done.add(`reasoning:${m.id}`); list.push(...fromReasoning(m)); }
      for (const d of STATE?.debateLens?.debates?.get?.(me) || []) if (!done.has(`debate:${d.id}`)) { done.add(`debate:${d.id}`); list.push(fromDebate(d)); }
      if (done.size !== before) { s.claimsBroughtIn.set(me, [...done]); h.save(); }
    }
    const seen = [];
    for (const [owner, list] of s.claims) for (const a of list) if (owner === me || a.people.some((p) => p.userId === me)) seen.push(view(ctx, s, me, { a, owner, can: owner === me ? "edit" : a.people.find((p) => p.userId === me).can }));
    seen.sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
    return { claims: seen.map((v) => { const reasons = v.nodes.slice(1); return { id: v.id, text: v.nodes[0].text, standing: v.nodes[0].standing, reasons: reasons.length, backed: reasons.filter((n) => n.standing === "backed").length, passages: v.nodes[0].backing.length, mine: v.mine, owner: v.owner, shared: v.people.length > 0 || !!v.token, updatedAt: v.updatedAt }; }) };
  }, { write: false });

  // A fixed list, so reading it leaves nothing behind.
  register("research", "claim-templates", () => ({ ok: true, result: { templates: TEMPLATES.map(({ id, name, parts }) => ({ id, name, parts: parts.map(([side, prompt]) => ({ side, prompt })) })) } }));

  act("claim-start", (s, me, p, ctx) => {
    const text = clean(p.text, LIMITS.text); if (text.length < 4) return "Write the claim first.";
    const list = mine(s, me); if (list.length >= LIMITS.claims) return `You can keep ${LIMITS.claims} claims. Delete one first.`;
    const shape = TEMPLATES.find((t) => t.id === p.template); if (p.template && !shape) return "That starting shape doesn’t exist.";
    const root = node(text, null, "claim");
    const a = argument([root, ...(shape?.parts || []).map(([side, prompt]) => node("", root.id, side, { prompt }))], { questions: shape?.questions || [] });
    list.push(a); h.save();
    return { claim: view(ctx, s, me, { a, owner: me, can: "edit" }) };
  });

  act("claim-get", (s, me, p, ctx) => { const got = find(s, me, p.claimId); return got ? { claim: view(ctx, s, me, got) } : "That claim isn’t here any more."; }, { write: false });

  change("claim-add", (a, p) => {
    const parent = nodeIn(a, p.parentId); if (!parent) return "The claim you were answering was removed.";
    const text = clean(p.text, LIMITS.text); if (text.length < 4) return "Write the reason first.";
    if (a.nodes.length >= LIMITS.nodes) return `A claim can hold ${LIMITS.nodes} reasons.`;
    if (depthOf(a, parent) >= LIMITS.deep) return "That’s as deep as an argument can go here. Start a new claim for this one.";
    a.nodes.push(node(text, parent.id, p.side === "against" ? "against" : "for"));
  });
  change("claim-edit", (a, p) => {
    const n = nodeIn(a, p.nodeId); if (!n) return "That was removed.";
    if (p.side === "for" || p.side === "against") { if (n.parentId) n.side = p.side; }
    if (p.text !== undefined) { const text = clean(p.text, LIMITS.text); if (text.length < 4) return "Write a few words."; n.text = text; }
  });
  change("claim-remove", (a, p) => {
    const n = nodeIn(a, p.nodeId); if (!n) return "That was removed already.";
    if (!n.parentId) return "Delete the whole claim instead.";
    const gone = new Set([n.id]); for (let grew = true; grew;) { grew = false; for (const x of a.nodes) if (gone.has(x.parentId) && !gone.has(x.id)) { gone.add(x.id); grew = true; } }
    a.nodes = a.nodes.filter((x) => !gone.has(x.id));
  });
  act("claim-delete", (s, me, p) => {
    const list = mine(s, me); const i = list.findIndex((a) => a.id === p.claimId); if (i < 0) return "Only the person who made a claim can delete it.";
    list.splice(i, 1); h.save(); return { deleted: p.claimId };
  });

  act("claim-find", (s, me, p) => {
    const got = find(s, me, p.claimId); const n = got && nodeIn(got.a, p.nodeId); if (!n) return "That claim isn’t here any more.";
    const text = n.text || n.prompt || ""; const refs = s.references.get(me) || []; const marks = s.annotations.get(me) || [];
    const used = new Set(n.backing.map((b) => squash(b.quote)));
    return { passages: findPassages(text, refs, marks).filter((x) => !used.has(squash(x.quote))), looked: { sources: refs.length, noAbstract: refs.filter((r) => !r.abstract).length, highlights: marks.filter((m) => m.quote).length } };
  }, { write: false });

  change("claim-back", (a, p, s, me) => {
    const n = nodeIn(a, p.nodeId); if (!n) return "That was removed.";
    const ref = refOf(s, me, p.referenceId); if (!ref) return "That source isn’t in your library.";
    const quote = clean(p.quote, LIMITS.quote); if (!quote) return "Pick or paste the passage that bears on this.";
    if (n.backing.length >= LIMITS.backing) return `A claim can hold ${LIMITS.backing} passages.`;
    if (n.backing.some((b) => b.by === me && b.referenceId === ref.id && squash(b.quote) === squash(quote))) return "That passage is already here.";
    const mark = (s.annotations.get(me) || []).find((h2) => h2.referenceId === ref.id && h2.quote && squash(h2.quote) === squash(quote));
    const from = mark ? "highlight" : squash(ref.abstract).includes(squash(quote)) ? "abstract" : "typed";
    const page = Number(mark?.anchor?.page ?? mark?.page ?? p.page);
    n.backing.push({ id: newId("bk"), referenceId: ref.id, by: me, side: p.side === "disputes" ? "disputes" : "supports", quote, page: Number.isInteger(page) && page > 0 && page < 100000 ? page : null, from, title: ref.title, authors: ref.authors || null, year: ref.year ?? null, url: ref.url || null, at: now() });
  });
  change("claim-unback", (a, p) => {
    const n = nodeIn(a, p.nodeId); const i = n ? n.backing.findIndex((b) => b.id === p.backingId) : -1; if (i < 0) return "That passage was removed already.";
    n.backing.splice(i, 1);
  });

  act("claim-split", (_s, _me, p) => { const text = clean(p.text, LIMITS.text); return text.length < 4 ? "Write the claim first." : splitClaim(text); }, { write: false });

  change("claim-share", (a, p, _s, me, ctx, got) => {
    if (got.owner !== me) return "Only the person who made a claim can share it.";
    if (p.link !== undefined) { a.token = p.link ? a.token || crypto.randomBytes(18).toString("base64url") : null; return undefined; }
    if (p.remove) { a.people = a.people.filter((x) => x.userId !== p.remove); return undefined; }
    const name = clean(p.name, 80).replace(/^@/, ""); if (!name) return "Type their username.";
    let who = null; try { who = ctx?.db?.prepare("SELECT id FROM users WHERE lower(username) = lower(?) AND COALESCE(is_active, 1) = 1").get(name); } catch { return "People can’t be looked up right now."; }
    if (!who) return `Nobody here is called ${name}.`;
    if (who.id === me) return "That’s you.";
    const can = p.can === "edit" ? "edit" : "read"; const has = a.people.find((x) => x.userId === who.id);
    if (has) has.can = can; else if (a.people.length >= LIMITS.people) return `A claim can be shared with ${LIMITS.people} people.`; else a.people.push({ userId: who.id, can });
    return undefined;
  });
  act("claim-shared", (s, me, p, ctx) => {
    const token = clean(p.token, 80); const no = "This link was turned off, or was never right."; if (token.length < 10) return no;
    for (const [owner, list] of s.claims) { const a = list.find((x) => x.token === token); if (a) return { claim: { ...view(ctx, s, null, { a, owner, can: "read" }), owner: nameOf(ctx, owner), saved: owner === me } }; }
    const old = globalThis._concordSTATE?.debateLens; const at = old?.shared?.get?.(token); const d = at && (old.debates?.get?.(at.ownerId) || []).find((x) => x.id === at.debateId && x.shareToken === token);
    return d ? { claim: { ...view(ctx, s, null, { a: fromDebate(d), owner: at.ownerId, can: "read" }), owner: nameOf(ctx, at.ownerId), saved: false } } : no;
  }, { write: false });

  act("claim-export", (s, me, p, ctx) => {
    const got = find(s, me, p.claimId); if (!got) return "That claim isn’t here any more.";
    const v = view(ctx, s, me, got); const by = new Map(got.a.nodes.flatMap((n) => n.backing).map((b) => [b.id, b]));
    for (const n of v.nodes) { if (!n.text) n.text = `${n.prompt} (not written yet)`; for (const b of n.backing) b.source = refOf(s, by.get(b.id).by, b.referenceId); }
    const slug = squash(v.nodes[0].text).replace(/ /g, "-").slice(0, 60).replace(/-+$/, "") || "claim";
    return { filename: `${slug}.md`, content: toOutline(v, (ref) => h.cite(ref, p.style)) };
  }, { write: false });
}
