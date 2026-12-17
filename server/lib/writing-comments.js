// server/lib/writing-comments.js
//
// ONE critique store for the Writing lenses (creative-writing scenes and
// poetry poems). A comment is anchored to a passage (start/end offsets plus
// the quoted text) and carries its author and time.
//
//   { id, targetKind: 'poem'|'scene', targetId, ownerId, authorId,
//     authorName, anchor: {start,end,quote}|null, body, createdAt }
//
// Rules enforced here, once, for both lenses:
//  - the acting user always comes from ctx (session), never from input;
//  - only the target's owner, or a signed-in reader of a poem that is
//    currently shared to the workshop, may read or add;
//  - only the comment's author or the target's owner may delete;
//  - when the text changes, the quote is searched for again; if it is gone
//    the comment reports anchorState "changed" and keeps its old quote — it
//    is never attached to different text.
//
// Legacy rows (creative-writing scene-comment-* in STATE.writingLens.comments
// and poetry workshop critiques in share.critiques) are folded into this
// store on first access. The fold is idempotent and removes the legacy copy,
// so a deleted comment cannot come back.

export const MAX_BODY = 2000;
export const MAX_QUOTE = 600;

const ANON = new Set(["anon", "anonymous", "guest"]);

export function realActor(ctx) {
  const id = ctx?.actor?.userId || ctx?.userId || null;
  if (id == null) return null;
  const s = String(id);
  return ANON.has(s.toLowerCase()) ? null : s;
}

// Strip control characters (keep \n and \t), normalise, cap.
export function cleanText(v, max) {
  return String(v == null ? "" : v)
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, "")
    .trim()
    .slice(0, max);
}
const cleanName = (v) => cleanText(v, 60).replace(/\s+/g, " ");

const mkId = () => `wc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

function root() {
  const STATE = globalThis._concordSTATE;
  if (!STATE) return null;
  if (!STATE.writingLens) STATE.writingLens = {};
  const w = STATE.writingLens;
  if (!(w.wcomments instanceof Map)) w.wcomments = new Map(); // "kind:targetId" -> comment[]
  return STATE;
}

function save() {
  if (typeof globalThis._concordSaveStateDebounced === "function") {
    try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
  }
}

const keyOf = (kind, id) => `${kind}:${id}`;

function poemsOf(STATE) {
  const m = STATE.poetryLens?.poems;
  return m instanceof Map ? m : new Map();
}
function sharesOf(STATE) {
  const m = STATE.poetryLens?.workshop;
  return m instanceof Map ? m : new Map();
}
function scenesOf(STATE) {
  const m = STATE.writingLens?.scenes;
  return m instanceof Map ? m : new Map();
}

function findPoem(STATE, id) {
  for (const [uid, arr] of poemsOf(STATE)) {
    const p = (arr || []).find((x) => x.id === id);
    if (p) return { ownerId: uid, text: String(p.body || ""), item: p };
  }
  return null;
}
function findScene(STATE, id) {
  for (const [uid, arr] of scenesOf(STATE)) {
    const sc = (arr || []).find((x) => x.id === id);
    if (sc) return { ownerId: uid, text: String(sc.content || ""), item: sc };
  }
  return null;
}
function isPoemShared(STATE, poemId, ownerId) {
  for (const v of sharesOf(STATE).values()) {
    if (v.poemId === poemId && v.ownerId === ownerId) return true;
  }
  return false;
}

/** Locate a target and the actor's role on it. role: 'owner' | 'reader' | null. */
export function resolveTarget(STATE, kind, id, actor) {
  if (kind !== "poem" && kind !== "scene") return null;
  const found = kind === "poem" ? findPoem(STATE, id) : findScene(STATE, id);
  if (!found) return null;
  let role = null;
  if (actor && actor === found.ownerId) role = "owner";
  else if (actor && kind === "poem" && isPoemShared(STATE, id, found.ownerId)) role = "reader";
  return { kind, id, ownerId: found.ownerId, text: found.text, role };
}

function lineRange(text, lineIndex) {
  const lines = text.split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) return null;
  let start = 0;
  for (let i = 0; i < lineIndex; i++) start += lines[i].length + 1;
  return { start, end: start + lines[lineIndex].length, quote: lines[lineIndex] };
}

/** Find the quote again after an edit. */
export function resolveAnchor(anchor, text) {
  if (!anchor || !anchor.quote) return { anchor: anchor || null, state: "none" };
  const { start, end, quote } = anchor;
  if (Number.isInteger(start) && Number.isInteger(end) && text.slice(start, end) === quote) {
    return { anchor: { start, end, quote }, state: "ok" };
  }
  let best = -1;
  let from = 0;
  const near = Number.isInteger(start) && start >= 0 ? start : 0;
  for (;;) {
    const i = text.indexOf(quote, from);
    if (i < 0) break;
    if (best < 0 || Math.abs(i - near) < Math.abs(best - near)) best = i;
    from = i + 1;
  }
  if (best >= 0) return { anchor: { start: best, end: best + quote.length, quote }, state: "moved" };
  return { anchor: { start: start ?? -1, end: end ?? -1, quote }, state: "changed" };
}

function present(c, text, actor) {
  const r = resolveAnchor(c.anchor, text);
  return { ...c, anchor: r.anchor, anchorState: r.state,
    canDelete: !!actor && (actor === c.authorId || actor === c.ownerId) };
}

function bucket(STATE, kind, id) {
  const m = STATE.writingLens.wcomments;
  const k = keyOf(kind, id);
  if (!m.has(k)) m.set(k, []);
  return m.get(k);
}
function hasId(STATE, kind, targetId, id) {
  return (STATE.writingLens.wcomments.get(keyOf(kind, targetId)) || []).some((c) => c.id === id);
}

/** Fold legacy stores into the unified one. Idempotent. */
export function migrateLegacy() {
  const STATE = root(); if (!STATE) return 0;
  let moved = 0;
  // creative-writing scene comments: userId -> [{id, sceneId, body, anchor(string), createdAt}]
  const legacy = STATE.writingLens.comments;
  if (legacy instanceof Map) {
    for (const [uid, arr] of legacy) {
      if (!Array.isArray(arr) || !arr.length) continue;
      const keep = [];
      for (const c of arr) {
        const sc = findScene(STATE, c.sceneId);
        if (!sc) { keep.push(c); continue; } // scene gone: leave untouched
        if (!hasId(STATE, "scene", c.sceneId, c.id)) {
          const q = cleanText(c.anchor, MAX_QUOTE);
          const idx = q ? sc.text.indexOf(q) : -1;
          bucket(STATE, "scene", c.sceneId).push({
            id: c.id, targetKind: "scene", targetId: c.sceneId, ownerId: sc.ownerId,
            authorId: uid, authorName: "Writer",
            anchor: q ? { start: idx, end: idx < 0 ? -1 : idx + q.length, quote: q } : null,
            body: cleanText(c.body, MAX_BODY), createdAt: c.createdAt || new Date().toISOString(),
            projectId: c.projectId || null, resolved: !!c.resolved,
          });
          moved++;
        }
      }
      legacy.set(uid, keep);
    }
  }
  // poetry workshop critiques: share.critiques [{id,lineIndex,comment,kind,criticId,criticName,createdAt}]
  for (const share of sharesOf(STATE).values()) {
    if (!Array.isArray(share.critiques) || !share.critiques.length) continue;
    const poem = findPoem(STATE, share.poemId);
    const text = poem ? poem.text : String(share.body || "");
    for (const c of share.critiques) {
      if (hasId(STATE, "poem", share.poemId, c.id)) continue;
      const li = Number.isInteger(c.lineIndex) ? c.lineIndex : -1;
      const lr = li >= 0 ? lineRange(String(share.body || text), li) : null;
      bucket(STATE, "poem", share.poemId).push({
        id: c.id, targetKind: "poem", targetId: share.poemId, ownerId: share.ownerId,
        authorId: c.criticId || "unknown", authorName: cleanName(c.criticName) || "Anonymous",
        anchor: lr && lr.quote ? lr : null,
        body: cleanText(c.comment, MAX_BODY), createdAt: c.createdAt || new Date().toISOString(),
        kind: c.kind || "suggestion", lineIndex: li,
      });
      moved++;
    }
    share.critiques = [];
  }
  if (moved) save();
  return moved;
}

function fail(error, status) { return { ok: false, error, reason: error, ...(status ? { status } : {}) }; }

function authorNameOf(ctx, input) {
  return cleanName(ctx?.actor?.displayName || ctx?.actor?.name || ctx?.actor?.username
    || input) || "Anonymous";
}

function buildAnchor(raw, text) {
  if (raw == null || raw === "") return { anchor: null };
  if (typeof raw === "string") raw = { quote: raw };
  if (typeof raw !== "object") return { anchor: null };
  let start = Number.isFinite(Number(raw.start)) ? Math.round(Number(raw.start)) : null;
  let end = Number.isFinite(Number(raw.end)) ? Math.round(Number(raw.end)) : null;
  let quote = cleanText(raw.quote, MAX_QUOTE);
  if (start != null && end != null && start >= 0 && end > start && end <= text.length && !quote) {
    quote = text.slice(start, end).slice(0, MAX_QUOTE);
  }
  if (!quote) return { error: "anchor_needs_selected_text" };
  if (start == null || end == null || start < 0 || end <= start || text.slice(start, end) !== quote) {
    const i = text.indexOf(quote);
    start = i; end = i < 0 ? -1 : i + quote.length;
  }
  return { anchor: { start, end, quote } };
}

/** Add a comment. `input` = { targetKind, targetId, body, anchor, authorName, kind, lineIndex }. */
export function addComment(ctx, input = {}) {
  const STATE = root(); if (!STATE) return fail("STATE unavailable");
  const actor = realActor(ctx);
  if (!actor) return fail("auth_required", 401);
  migrateLegacy();
  const t = resolveTarget(STATE, input.targetKind, String(input.targetId || ""), actor);
  if (!t || !t.role) return fail("target not found"); // strangers cannot tell it exists
  const body = cleanText(input.body, MAX_BODY);
  if (!body) return fail("comment body required");
  const a = buildAnchor(input.anchor, t.text);
  if (a.error) return fail(a.error);
  const c = {
    id: mkId(), targetKind: t.kind, targetId: t.id, ownerId: t.ownerId,
    authorId: actor, authorName: authorNameOf(ctx, input.authorName),
    anchor: a.anchor, body, createdAt: new Date().toISOString(),
  };
  if (input.kind) c.kind = ["praise", "suggestion", "question"].includes(input.kind) ? input.kind : "suggestion";
  if (Number.isInteger(input.lineIndex)) c.lineIndex = input.lineIndex;
  if (input.extra && typeof input.extra === "object") Object.assign(c, input.extra);
  bucket(STATE, t.kind, t.id).push(c);
  save();
  return { ok: true, result: { comment: present(c, t.text, actor) } };
}

export function listComments(ctx, kind, id) {
  const STATE = root(); if (!STATE) return fail("STATE unavailable");
  const actor = realActor(ctx);
  if (!actor) return fail("auth_required", 401);
  migrateLegacy();
  const t = resolveTarget(STATE, kind, String(id || ""), actor);
  if (!t || !t.role) return fail("target not found");
  const comments = [...(STATE.writingLens.wcomments.get(keyOf(kind, t.id)) || [])]
    .sort((x, y) => x.createdAt.localeCompare(y.createdAt))
    .map((c) => present(c, t.text, actor));
  return { ok: true, result: { comments, count: comments.length, role: t.role } };
}

/** Delete by id. kind/targetId optional (looked up across the store). */
export function deleteComment(ctx, id, kind, targetId) {
  const STATE = root(); if (!STATE) return fail("STATE unavailable");
  const actor = realActor(ctx);
  if (!actor) return fail("auth_required", 401);
  migrateLegacy();
  for (const [k, arr] of STATE.writingLens.wcomments) {
    if (kind && targetId && k !== keyOf(kind, targetId)) continue;
    const i = arr.findIndex((c) => c.id === id);
    if (i < 0) continue;
    const c = arr[i];
    // Same answer for "not yours" and "does not exist" — no probing.
    if (c.authorId !== actor && c.ownerId !== actor) return fail("comment not found");
    arr.splice(i, 1);
    save();
    return { ok: true, result: { deleted: id } };
  }
  return fail("comment not found");
}

/** Count comments on a target without an auth check (internal summaries). */
export function countFor(kind, id) {
  const STATE = root(); if (!STATE) return 0;
  migrateLegacy();
  return (STATE.writingLens.wcomments.get(keyOf(kind, id)) || []).length;
}

/** Raw comments for a poem, for the legacy workshop-detail shape. */
export function poemCritiquesLegacy(poemId, shareBody, ctx) {
  const actor = realActor(ctx);
  const STATE = root(); if (!STATE) return [];
  migrateLegacy();
  const arr = STATE.writingLens.wcomments.get(keyOf("poem", poemId)) || [];
  const text = findPoem(STATE, poemId)?.text ?? String(shareBody || "");
  return arr.map((c) => {
    let li = Number.isInteger(c.lineIndex) ? c.lineIndex : -1;
    const r = present(c, text, actor);
    if (r.anchor && r.anchorState !== "changed" && r.anchor.start >= 0) {
      li = text.slice(0, r.anchor.start).split("\n").length - 1;
    }
    return {
      id: c.id, lineIndex: li, comment: c.body, kind: c.kind || "suggestion",
      criticId: c.authorId, criticName: c.authorName, createdAt: c.createdAt,
      anchor: r.anchor, anchorState: r.anchorState, canDelete: r.canDelete,
    };
  }).sort((a, b) => (a.lineIndex - b.lineIndex) || a.createdAt.localeCompare(b.createdAt));
}

export { lineRange };
