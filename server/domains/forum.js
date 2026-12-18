// server/domains/forum.js
import { lookupUserIdentity } from "../lib/user-identity.js";
import { findUserByUsername } from "../lib/social-loop.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

export default function registerForumActions(registerLensAction) {
  // ── Field-alignment + fail-closed helpers for the analytical surface ──
  // THE DEAD-SURFACE CONTRACT (board pattern): these four calculators read
  // forum-WIDE arrays/metrics (posts / reports / threads / activity counts).
  // The /lenses/forum page persists each post as a lens artifact whose .data
  // is a SINGLE post — it has no `posts`/`reports`/`threads` arrays — so the
  // inline "Community Analytics" buttons (handleForumAction) used to render
  // only the empty "Add thread posts…" message in production while shape-only
  // tests passed. FIX: the page now DERIVES the arrays/metrics from live forum
  // state and passes them as the run-action `params` (3rd handler arg), and
  // each handler reads `params.X ?? artifact.data?.X`. The ForumActionPanel
  // single-wrap `{artifact:{data:{posts}}}` path (dispatch-peeled to the plain
  // object) lands the same fields on `artifact.data`.
  const fmArr = (...vals) => { for (const v of vals) { if (Array.isArray(v)) return v; } return []; };
  // Fail-closed integer coercion: Infinity / NaN / "Infinity" / 1e999 / "" all
  // collapse to the fallback; never returns a non-finite number.
  const fmInt = (v, d = 0) => {
    const n = typeof v === "number" ? v : parseFloat(v);
    return Number.isFinite(n) ? Math.trunc(n) : d;
  };
  const fmTime = (v) => { const t = new Date(v || 0).getTime(); return Number.isFinite(t) ? t : 0; };

  registerLensAction("forum", "threadAnalysis", (ctx, artifact, params = {}) => {
    const posts = fmArr(params.posts, artifact?.data?.posts);
    if (posts.length === 0) return { ok: true, result: { message: "Add thread posts to analyze discussion." } };
    const authors = {};
    for (const p of posts) { const a = (p && p.author) || "anonymous"; authors[a] = (authors[a] || 0) + 1; }
    const totalLen = posts.reduce((s, p) => s + String((p && p.content) || "").length, 0);
    const avgLength = posts.length > 0 ? Math.round(totalLen / posts.length) : 0;
    const topContributors = Object.entries(authors).sort((a, b) => b[1] - a[1]).slice(0, 5);
    return { ok: true, result: { totalPosts: posts.length, uniqueAuthors: Object.keys(authors).length, avgPostLength: avgLength, topContributors: topContributors.map(([name, count]) => ({ name, posts: count })), health: posts.length > 5 && Object.keys(authors).length > 2 ? "active-discussion" : posts.length > 0 ? "needs-engagement" : "empty" } };
  });
  registerLensAction("forum", "moderationQueue", (ctx, artifact, params = {}) => {
    const reports = fmArr(params.reports, artifact?.data?.reports);
    const pending = reports.filter(r => r && (r.status === "pending" || !r.status));
    const byReason = {};
    for (const r of pending) { const reason = r.reason || "other"; byReason[reason] = (byReason[reason] || 0) + 1; }
    return { ok: true, result: { totalReports: reports.length, pending: pending.length, resolved: reports.filter(r => r && r.status === "resolved").length, byReason, oldestPending: pending.slice().sort((a, b) => fmTime(a.date) - fmTime(b.date))[0]?.date || null, urgency: pending.length > 10 ? "high" : pending.length > 3 ? "medium" : "low" } };
  });
  registerLensAction("forum", "communityHealth", (ctx, artifact, params = {}) => {
    const data = artifact?.data || {};
    // Fail-closed: clamp every input to a finite non-negative integer.
    const activeUsers = Math.max(0, fmInt(params.activeUsers ?? data.activeUsers, 0));
    const totalUsers = Math.max(1, fmInt(params.totalUsers ?? data.totalUsers, 1));
    const postsThisWeek = Math.max(0, fmInt(params.postsThisWeek ?? data.postsThisWeek, 0));
    const postsLastWeek = Math.max(1, fmInt(params.postsLastWeek ?? data.postsLastWeek, 1));
    const growthRaw = ((postsThisWeek - postsLastWeek) / postsLastWeek) * 100;
    const growth = Number.isFinite(growthRaw) ? Math.round(growthRaw) : 0;
    const activityRate = Math.round((activeUsers / totalUsers) * 100);
    return { ok: true, result: { activeUsers, totalUsers, activityRate: Number.isFinite(activityRate) ? activityRate : 0, postsThisWeek, growthRate: growth, health: activityRate > 30 ? "thriving" : activityRate > 10 ? "healthy" : activityRate > 3 ? "declining" : "dormant", recommendations: activityRate < 10 ? ["Post conversation starters", "Highlight top contributors", "Send weekly digest"] : ["Maintain engagement momentum"] } };
  });
  registerLensAction("forum", "topicClustering", (ctx, artifact, params = {}) => {
    const threads = fmArr(params.threads, artifact?.data?.threads);
    if (threads.length === 0) return { ok: true, result: { message: "Add threads to cluster by topic." } };
    const tagCounts = {};
    for (const t of threads) { for (const tag of ((t && t.tags) || [])) { tagCounts[tag] = (tagCounts[tag] || 0) + 1; } }
    const clusters = Object.entries(tagCounts).sort((a, b) => b[1] - a[1]).map(([tag, count]) => ({ topic: tag, threads: count, share: Math.round((count / threads.length) * 100) }));
    return { ok: true, result: { totalThreads: threads.length, clusters: clusters.slice(0, 10), topTopic: clusters[0]?.topic || "general", uncategorized: threads.filter(t => !t || !t.tags || t.tags.length === 0).length } };
  });

  // ─── Discourse + Reddit 2026 parity — community forum ───────────────
  // One shared board. Topics, posts, categories, communities, and the
  // flag queue live under the "_shared" key. Older per-user buckets are
  // folded in (authorId kept) and left in place — the fold is idempotent
  // and does not delete the source arrays. Subscriptions, notifications,
  // and saves stay per user.

  const FM_SHARED = "_shared";
  const FM_MOD_ROLES = new Set(["moderator", "admin", "owner", "founder", "sovereign"]);

  function getFmState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.forumLens) STATE.forumLens = {};
    const s = STATE.forumLens;
    for (const k of [
      "categories", "topics", "posts", "flags",
      "subforums", "subscriptions", "notifications", "saves",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    if (!Array.isArray(s.foldedIds)) s.foldedIds = [];
    migrateForumShared(s);
    return s;
  }
  function saveFmState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const fmId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const fmNow = () => new Date().toISOString();
  const fmListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const fmNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const fmClean = (v, max = 400) => String(v == null ? "" : v).trim().slice(0, max);
  const fmScore = (voters) => Object.values(voters || {}).reduce((a, v) => a + v, 0);
  // Signed-in actors only. The "anon" sentinel is the missing-user fallback.
  const fmUser = (ctx) => {
    const id = ctx?.actor?.userId || ctx?.userId || "";
    if (!id || id === "anon") return null;
    return String(id);
  };
  const fmIsMod = (ctx) => {
    const role = String(ctx?.actor?.role || ctx?.role || "").toLowerCase();
    if (FM_MOD_ROLES.has(role)) return true;
    const roles = ctx?.actor?.roles;
    return Array.isArray(roles) && roles.some((r) => FM_MOD_ROLES.has(String(r).toLowerCase()));
  };
  const fmNeedUser = (ctx) => {
    if (!fmUser(ctx)) return { ok: false, error: "sign in required" };
    return null;
  };
  const fmNeedMod = (ctx) => {
    const gate = fmNeedUser(ctx);
    if (gate) return gate;
    if (!fmIsMod(ctx)) return { ok: false, error: "moderator role required" };
    return null;
  };
  // FIX-forum-002: the stored author label must be a stable name or
  // handle, never the viewer-relative word "Me". Prefer the caller's
  // supplied name, then the account's display name/username from the
  // identity store, then any name the actor carries; "Member" only
  // when no stable name exists anywhere.
  const fmAuthorName = (ctx, params) => {
    const supplied = fmClean(params?.author, 60);
    if (supplied && supplied !== "Me") return supplied;
    const uid = fmUser(ctx);
    const db = ctx?.db || globalThis._concordSTATE?.db || null;
    const identity = lookupUserIdentity(db, uid);
    const fromStore = fmClean(identity.displayName || identity.username, 60);
    if (fromStore) return fromStore;
    const fromActor = fmClean(ctx?.actor?.displayName || ctx?.actor?.username || ctx?.actor?.name, 60);
    if (fromActor) return fromActor;
    return "Member";
  };
  const fmShared = (map) => fmListB(map, FM_SHARED);
  const fmTags = (item) => (Array.isArray(item?.tags) ? item.tags : []);
  const fmIsAuthor = (item, ctx) => !!item && item.authorId === fmUser(ctx);
  const fmAuthorOrMod = (item, ctx) => fmIsMod(ctx) || fmIsAuthor(item, ctx);

  function fmVisibility(params) {
    return params?.visibility === "private" || params?.private === true ? "private" : "public";
  }
  function fmMemberIds(params, authorId) {
    const extra = Array.isArray(params?.members)
      ? params.members.map((m) => fmClean(m, 80)).filter((m) => m && m !== "anon")
      : [];
    return [...new Set([authorId, ...extra].filter(Boolean))];
  }
  function fmCanSeeContainer(item, ctx) {
    if (!item || item.visibility !== "private") return true;
    const uid = fmUser(ctx);
    if (!uid) return false;
    if (item.authorId === uid) return true;
    if (Array.isArray(item.invitedIds) && item.invitedIds.includes(uid)) return true;
    return Array.isArray(item.memberIds) && item.memberIds.includes(uid);
  }
  // Community access (dossier step 7): Public = anyone sees and joins;
  // Invite-only = anyone sees it, joining needs an invite; Private = only
  // members and invitees can even see it.
  function fmAccess(params) {
    const a = String(params?.access || "").toLowerCase();
    if (a === "private") return { visibility: "private", joinPolicy: "invite" };
    if (a === "invite" || a === "invite-only") return { visibility: "public", joinPolicy: "invite" };
    if (params?.visibility === "private" || params?.private === true) return { visibility: "private", joinPolicy: "invite" };
    return { visibility: "public", joinPolicy: "open" };
  }
  const fmIsCommunityMod = (sf, ctx) => {
    const uid = fmUser(ctx);
    return !!uid && (sf.authorId === uid || (Array.isArray(sf.moderatorIds) && sf.moderatorIds.includes(uid)));
  };
  const fmCanManage = (sf, ctx) => fmIsMod(ctx) || fmIsCommunityMod(sf, ctx);
  const fmNameOf = (uid) => {
    const db = globalThis._concordSTATE?.db || null;
    const id = lookupUserIdentity(db, uid);
    const prof = globalThis._concordSTATE?._social?.profiles?.get?.(uid);
    return fmClean(id.displayName || id.username || prof?.displayName || prof?.username, 60) || "Member";
  };
  function fmTopicInPrivateContainer(s, topic) {
    if (!topic) return false;
    if (topic.categoryId) {
      const cat = fmShared(s.categories).find((c) => c.id === topic.categoryId);
      if (cat?.visibility === "private") return true;
    }
    if (topic.subforumId) {
      const sf = fmShared(s.subforums).find((f) => f.id === topic.subforumId);
      if (sf?.visibility === "private") return true;
    }
    return false;
  }
  function fmTopicVisible(s, topic, ctx) {
    if (!topic) return false;
    if (topic.categoryId) {
      const cat = fmShared(s.categories).find((c) => c.id === topic.categoryId);
      if (cat && !fmCanSeeContainer(cat, ctx)) return false;
    }
    if (topic.subforumId) {
      const sf = fmShared(s.subforums).find((f) => f.id === topic.subforumId);
      if (sf && !fmCanSeeContainer(sf, ctx)) return false;
    }
    return true;
  }
  function fmVisibleTopics(s, ctx) {
    return fmShared(s.topics).filter((t) => fmTopicVisible(s, t, ctx));
  }
  function fmFindTopic(s, ctx, id) {
    if (!id) return null;
    const topic = fmShared(s.topics).find((t) => t.id === id);
    if (!topic || !fmTopicVisible(s, topic, ctx)) return null;
    return topic;
  }
  function fmFindPost(s, ctx, id) {
    if (!id) return null;
    const post = fmShared(s.posts).find((p) => p.id === id);
    if (!post) return null;
    const topic = fmShared(s.topics).find((t) => t.id === post.topicId);
    if (topic && !fmTopicVisible(s, topic, ctx)) return null;
    return post;
  }
  // Shared-export provider: the board's records live in "_shared"
  // buckets, which the generic state exporter cannot read as a
  // caller's bucket — without this provider the shared Export as JSON
  // reported nothing over a populated board. Rows stay caller-scoped:
  // only records the caller authored, and only where the caller can
  // see the containing topic/category/community.
  function fmExportRows(ctx) {
    const s = getFmState();
    const userId = fmUser(ctx);
    if (!s || !userId) return [];
    const rows = [];
    for (const c of fmShared(s.categories)) {
      if (c.authorId !== userId || !fmCanSeeContainer(c, ctx)) continue;
      rows.push({
        id: c.id, type: "forum-category", title: c.name || "Category",
        createdAt: c.createdAt ?? null, updatedAt: c.createdAt ?? null,
        data: {
          id: c.id, name: c.name, description: c.description ?? null,
          color: c.color ?? null, visibility: c.visibility || "public",
          createdAt: c.createdAt ?? null,
        },
      });
    }
    for (const f of fmShared(s.subforums)) {
      if (f.authorId !== userId || !fmCanSeeContainer(f, ctx)) continue;
      rows.push({
        id: f.id, type: "forum-community", title: f.name || "Community",
        createdAt: f.createdAt ?? null, updatedAt: f.createdAt ?? null,
        data: {
          id: f.id, slug: f.slug, name: f.name,
          description: f.description ?? null, icon: f.icon ?? null,
          rules: Array.isArray(f.rules) ? f.rules : [],
          visibility: f.visibility || "public",
          createdAt: f.createdAt ?? null,
        },
      });
    }
    const visibleTopics = fmVisibleTopics(s, ctx);
    const visibleTopicById = new Map(visibleTopics.map((t) => [t.id, t]));
    for (const t of visibleTopics) {
      if (t.authorId !== userId) continue;
      rows.push({
        id: t.id, type: "forum-topic", title: t.title || "Topic",
        createdAt: t.createdAt ?? null, updatedAt: t.updatedAt ?? t.createdAt ?? null,
        data: {
          id: t.id, title: t.title, body: t.body, format: t.format || "plain",
          images: Array.isArray(t.images) ? t.images : [],
          tags: Array.isArray(t.tags) ? t.tags : [],
          categoryId: t.categoryId ?? null, subforumId: t.subforumId ?? null,
          score: t.score ?? 0, pinned: Boolean(t.pinned), locked: Boolean(t.locked),
          createdAt: t.createdAt ?? null, updatedAt: t.updatedAt ?? null,
        },
      });
    }
    for (const p of fmShared(s.posts)) {
      if (p.authorId !== userId) continue;
      const topic = visibleTopicById.get(p.topicId);
      if (!topic) continue;
      rows.push({
        id: p.id, type: "forum-reply", title: topic.title || "Reply",
        createdAt: p.createdAt ?? null, updatedAt: p.editedAt ?? p.createdAt ?? null,
        data: {
          id: p.id, topicId: p.topicId, parentId: p.parentId ?? null,
          body: p.body, format: p.format || "plain",
          images: Array.isArray(p.images) ? p.images : [],
          score: p.score ?? 0,
          createdAt: p.createdAt ?? null, editedAt: p.editedAt ?? null,
        },
      });
    }
    return rows;
  }
  registerLensExportProvider("forum", fmExportRows);

  function fmCopyItem(item, authorId, membership) {
    const copy = { ...item, authorId: item.authorId || authorId };
    if (item.voters && typeof item.voters === "object" && !Array.isArray(item.voters)) {
      copy.voters = { ...item.voters };
    }
    if (Array.isArray(item.tags)) copy.tags = item.tags.slice();
    if (Array.isArray(item.images)) copy.images = item.images.slice();
    if (Array.isArray(item.awards)) copy.awards = item.awards.slice();
    if (Array.isArray(item.rules)) copy.rules = item.rules.slice();
    if (Array.isArray(item.moderators)) copy.moderators = item.moderators.slice();
    if (membership) {
      copy.visibility = item.visibility === "private" ? "private" : "public";
      const members = new Set(Array.isArray(item.memberIds) ? item.memberIds.filter(Boolean) : []);
      if (copy.authorId) members.add(copy.authorId);
      copy.memberIds = [...members];
    }
    return copy;
  }
  // Fold per-user buckets into "_shared". Source arrays are not removed.
  // foldedIds remembers every id already considered so a later delete from
  // the shared list is not resurrected on the next read, and a second pass
  // does not duplicate.
  function migrateForumShared(s) {
    const folded = new Set(s.foldedIds);
    const remember = (mark) => {
      if (folded.has(mark)) return;
      folded.add(mark);
      s.foldedIds.push(mark);
    };
    const fold = (map, bucket, membership) => {
      const shared = fmShared(map);
      const seen = new Set(shared.map((x) => x && x.id).filter(Boolean));
      for (const [key, arr] of map.entries()) {
        if (key === FM_SHARED || !Array.isArray(arr)) continue;
        for (const item of arr) {
          if (!item || typeof item !== "object" || !item.id) continue;
          const mark = `${bucket}:${item.id}`;
          if (seen.has(item.id) || folded.has(mark)) {
            remember(mark);
            continue;
          }
          shared.push(fmCopyItem(item, key, membership));
          seen.add(item.id);
          remember(mark);
        }
      }
    };
    fold(s.categories, "categories", true);
    fold(s.topics, "topics", false);
    fold(s.posts, "posts", false);
    fold(s.flags, "flags", false);
    fold(s.subforums, "subforums", true);
  }
  function fmNotifySubscribers(s, topic, post) {
    for (const [uid, subs] of s.subscriptions.entries()) {
      if (uid === FM_SHARED || !Array.isArray(subs)) continue;
      if (!subs.some((x) => x.topicId === topic.id)) continue;
      fmListB(s.notifications, uid).push({
        id: fmId("ntf"), kind: "reply",
        topicId: topic.id, topicTitle: topic.title,
        postId: post.id, message: `New reply in "${topic.title}"`,
        read: false, createdAt: fmNow(),
      });
    }
  }

  // ── Categories ──────────────────────────────────────────────────────
  registerLensAction("forum", "category-create", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const authorId = fmUser(ctx);
    const name = fmClean(params.name, 80);
    if (!name) return { ok: false, error: "category name required" };
    const category = {
      id: fmId("cat"), name,
      description: fmClean(params.description, 400) || null,
      color: fmClean(params.color, 16) || "sky",
      authorId,
      visibility: fmVisibility(params),
      memberIds: fmMemberIds(params, authorId),
      createdAt: fmNow(),
    };
    fmShared(s.categories).push(category);
    saveFmState();
    return { ok: true, result: { category } };
  });

  registerLensAction("forum", "category-list", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const topics = fmVisibleTopics(s, ctx);
    const categories = fmShared(s.categories).filter((c) => fmCanSeeContainer(c, ctx)).map((c) => ({
      ...c,
      topicCount: topics.filter((t) => t.categoryId === c.id).length,
    }));
    return { ok: true, result: { categories, count: categories.length } };
  });

  registerLensAction("forum", "category-delete", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const arr = fmShared(s.categories);
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0 || !fmCanSeeContainer(arr[i], ctx)) return { ok: false, error: "category not found" };
    if (!fmAuthorOrMod(arr[i], ctx)) return { ok: false, error: "only the author can delete" };
    arr.splice(i, 1);
    // orphan topics keep existing but lose the category link
    for (const t of fmShared(s.topics)) {
      if (t.categoryId === params.id) t.categoryId = null;
    }
    saveFmState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Topics ──────────────────────────────────────────────────────────
  registerLensAction("forum", "topic-create", (ctx, _a, params = {}) => {
  try {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const authorId = fmUser(ctx);
    const title = fmClean(params.title, 200);
    if (!title) return { ok: false, error: "topic title required" };
    // D7/F8: a topic needs a body — an empty body was the asymmetry the
    // first pass caught (title refused, body silent). The floor is named.
    if (!fmClean(params.body, 8000)) return { ok: false, error: "topic body required — a topic needs something to discuss" };
    let categoryId = params.categoryId ? String(params.categoryId) : null;
    if (categoryId) {
      const cat = fmShared(s.categories).find((c) => c.id === categoryId);
      if (!cat || !fmCanSeeContainer(cat, ctx)) return { ok: false, error: "category not found" };
    }
    let subforumId = params.subforumId ? String(params.subforumId) : null;
    if (subforumId) {
      const sf = fmShared(s.subforums).find((f) => f.id === subforumId);
      if (!sf || !fmCanSeeContainer(sf, ctx)) return { ok: false, error: "subforum not found" };
    }
    const images = Array.isArray(params.images)
      ? params.images.map((u) => fmClean(u, 2000)).filter(Boolean).slice(0, 8) : [];
    const topic = {
      id: fmId("top"), categoryId, subforumId,
      title,
      body: fmClean(params.body, 8000) || "",
      format: params.format === "markdown" ? "markdown" : "plain",
      images,
      tags: Array.isArray(params.tags)
        ? [...new Set(params.tags.map((t) => fmClean(t, 30).toLowerCase()).filter(Boolean))].slice(0, 8) : [],
      author: fmAuthorName(ctx, params),
      authorId,
      pinned: false, locked: false,
      voters: {}, score: 0, awards: [],
      createdAt: fmNow(), updatedAt: fmNow(),
    };
    fmShared(s.topics).push(topic);
    saveFmState();
    return { ok: true, result: { topic } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Edit own topic — the title is frozen (the Reddit shape); the body
  // and tags move. Each edit appends the prior version to `revisions`
  // and stamps editedAt (the Discourse audit shape at its minimum).
  registerLensAction("forum", "topic-edit", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const topic = fmFindTopic(s, ctx, params.id);
    if (!topic) return { ok: false, error: "topic not found" };
    if (!fmIsAuthor(topic, ctx)) return { ok: false, error: "only the author can edit" };
    const body = fmClean(params.body, 8000);
    if (!body) return { ok: false, error: "topic body required" };
    if (!Array.isArray(topic.revisions)) topic.revisions = [];
    topic.revisions.push({ body: topic.body, format: topic.format || "plain", editedAt: fmNow() });
    topic.body = body;
    if (params.format === "markdown" || params.format === "plain") topic.format = params.format;
    if (Array.isArray(params.tags)) {
      topic.tags = [...new Set(params.tags.map((t) => fmClean(t, 30).toLowerCase()).filter(Boolean))].slice(0, 8);
    }
    topic.editedAt = fmNow();
    topic.updatedAt = fmNow();
    saveFmState();
    return { ok: true, result: { topic } };
  });

  registerLensAction("forum", "topic-list", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const posts = fmShared(s.posts);
    let topics = fmVisibleTopics(s, ctx).map((t) => ({
      ...t,
      replyCount: posts.filter((p) => p.topicId === t.id).length,
    }));
    if (params.categoryId) topics = topics.filter((t) => t.categoryId === String(params.categoryId));
    if (params.subforumId) topics = topics.filter((t) => t.subforumId === String(params.subforumId));
    if (params.tag) topics = topics.filter((t) => fmTags(t).includes(String(params.tag).toLowerCase()));
    const sort = ["latest", "top", "new"].includes(String(params.sort)) ? String(params.sort) : "latest";
    topics.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (sort === "top") return b.score - a.score;
      if (sort === "new") return b.createdAt.localeCompare(a.createdAt);
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    return { ok: true, result: { topics, count: topics.length, sort } };
  });

  registerLensAction("forum", "topic-get", (ctx, _a, params = {}) => {
  try {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const topic = fmFindTopic(s, ctx, params.id);
    if (!topic) return { ok: false, error: "topic not found" };
    const posts = fmShared(s.posts)
      .filter((p) => p.topicId === topic.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    // Build a nested comment tree from parentId links.
    const byParent = new Map();
    for (const p of posts) {
      const key = p.parentId || "_root";
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key).push(p);
    }
    const buildTree = (parentKey, depth) => {
      if (depth > 12) return [];
      return (byParent.get(parentKey) || []).map((p) => ({
        ...p,
        depth,
        replies: buildTree(p.id, depth + 1),
      }));
    };
    const tree = buildTree("_root", 0);
    const subscribed = (s.subscriptions.get(userId) || []).some((x) => x.topicId === topic.id);
    return { ok: true, result: { topic, posts, tree, replyCount: posts.length, subscribed } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("forum", "topic-delete", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const arr = fmShared(s.topics);
    const i = arr.findIndex((t) => t.id === params.id);
    if (i < 0 || !fmTopicVisible(s, arr[i], ctx)) return { ok: false, error: "topic not found" };
    if (!fmIsAuthor(arr[i], ctx)) return { ok: false, error: "only the author can delete" };
    const id = arr[i].id;
    arr.splice(i, 1);
    const posts = fmShared(s.posts);
    for (let p = posts.length - 1; p >= 0; p--) {
      if (posts[p].topicId === id) posts.splice(p, 1);
    }
    saveFmState();
    return { ok: true, result: { deleted: id } };
  });

  registerLensAction("forum", "topic-pin", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedMod(ctx); if (gate) return gate;
    const topic = fmFindTopic(s, ctx, params.id);
    if (!topic) return { ok: false, error: "topic not found" };
    topic.pinned = params.pinned !== false;
    saveFmState();
    return { ok: true, result: { id: topic.id, pinned: topic.pinned } };
  });

  registerLensAction("forum", "topic-lock", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedMod(ctx); if (gate) return gate;
    const topic = fmFindTopic(s, ctx, params.id);
    if (!topic) return { ok: false, error: "topic not found" };
    topic.locked = params.locked !== false;
    saveFmState();
    return { ok: true, result: { id: topic.id, locked: topic.locked } };
  });

  // ── Posts / replies ─────────────────────────────────────────────────
  registerLensAction("forum", "post-reply", (ctx, _a, params = {}) => {
  try {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const authorId = fmUser(ctx);
    const topic = fmFindTopic(s, ctx, params.topicId);
    if (!topic) return { ok: false, error: "topic not found" };
    if (topic.locked) return { ok: false, error: "topic is locked" };
    const body = fmClean(params.body, 8000);
    if (!body) return { ok: false, error: "reply body required" };
    let parentId = params.parentId ? String(params.parentId) : null;
    const existing = fmShared(s.posts);
    if (parentId) {
      const parent = existing.find((p) => p.id === parentId);
      if (!parent || parent.topicId !== topic.id) parentId = null;
    }
    const images = Array.isArray(params.images)
      ? params.images.map((u) => fmClean(u, 2000)).filter(Boolean).slice(0, 8) : [];
    const post = {
      id: fmId("pst"), topicId: topic.id, parentId, body,
      format: params.format === "markdown" ? "markdown" : "plain",
      images,
      author: fmAuthorName(ctx, params),
      authorId,
      voters: {}, score: 0, awards: [],
      createdAt: fmNow(),
    };
    existing.push(post);
    topic.updatedAt = fmNow();
    fmNotifySubscribers(s, topic, post);
    saveFmState();
    return { ok: true, result: { post } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Edit own reply — body only, prior versions kept in `revisions`,
  // editedAt stamped (same audit shape as topic-edit).
  registerLensAction("forum", "post-edit", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const post = fmFindPost(s, ctx, params.id);
    if (!post) return { ok: false, error: "post not found" };
    if (!fmIsAuthor(post, ctx)) return { ok: false, error: "only the author can edit" };
    const body = fmClean(params.body, 8000);
    if (!body) return { ok: false, error: "reply body required" };
    if (!Array.isArray(post.revisions)) post.revisions = [];
    post.revisions.push({ body: post.body, format: post.format || "plain", editedAt: fmNow() });
    post.body = body;
    if (params.format === "markdown" || params.format === "plain") post.format = params.format;
    post.editedAt = fmNow();
    saveFmState();
    return { ok: true, result: { post } };
  });

  registerLensAction("forum", "post-delete", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const arr = fmShared(s.posts);
    const i = arr.findIndex((p) => p.id === params.id);
    if (i < 0) return { ok: false, error: "post not found" };
    const topic = fmShared(s.topics).find((t) => t.id === arr[i].topicId);
    if (topic && !fmTopicVisible(s, topic, ctx)) return { ok: false, error: "post not found" };
    if (!fmIsAuthor(arr[i], ctx)) return { ok: false, error: "only the author can delete" };
    arr.splice(i, 1);
    saveFmState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Voting — one ballot per user, stored on the shared item ────────
  registerLensAction("forum", "vote", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const targetType = params.targetType === "post" ? "post" : "topic";
    const item = targetType === "post"
      ? fmFindPost(s, ctx, params.targetId)
      : fmFindTopic(s, ctx, params.targetId);
    if (!item) return { ok: false, error: `${targetType} not found` };
    // D5/F5: standing cannot be self-minted — a ballot on your own item
    // is refused, so karma only ever counts other readers' votes.
    if (item.authorId && item.authorId === userId) {
      return { ok: false, error: "you cannot vote on your own post — karma comes from other readers" };
    }
    const dir = Math.sign(fmNum(params.direction));
    if (!item.voters || typeof item.voters !== "object" || Array.isArray(item.voters)) item.voters = {};
    if (dir === 0) delete item.voters[userId];
    else item.voters[userId] = dir;
    item.score = fmScore(item.voters);
    saveFmState();
    return { ok: true, result: { targetType, targetId: item.id, score: item.score } };
  });

  // ── Tags ────────────────────────────────────────────────────────────
  registerLensAction("forum", "tag-list", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const counts = {};
    for (const t of fmVisibleTopics(s, ctx)) {
      for (const tag of fmTags(t)) counts[tag] = (counts[tag] || 0) + 1;
    }
    const tags = Object.entries(counts)
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count);
    return { ok: true, result: { tags, count: tags.length } };
  });

  // ── Moderation ──────────────────────────────────────────────────────
  registerLensAction("forum", "flag-create", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const targetType = params.targetType === "post" ? "post" : "topic";
    const flag = {
      id: fmId("flg"), targetType,
      targetId: fmClean(params.targetId, 60),
      reason: ["spam", "off_topic", "inappropriate", "harassment", "other"].includes(String(params.reason))
        ? String(params.reason) : "other",
      note: fmClean(params.note, 300) || null,
      status: "pending", action: null,
      authorId: fmUser(ctx),
      createdAt: fmNow(),
    };
    if (!flag.targetId) return { ok: false, error: "targetId required" };
    fmShared(s.flags).push(flag);
    saveFmState();
    return { ok: true, result: { flag } };
  });

  registerLensAction("forum", "flag-queue", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedMod(ctx); if (gate) return gate;
    const all = fmShared(s.flags);
    const pending = all.filter((f) => f.status === "pending").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const byReason = {};
    for (const f of pending) byReason[f.reason] = (byReason[f.reason] || 0) + 1;
    return {
      ok: true,
      result: { pending, pendingCount: pending.length, resolvedCount: all.filter((f) => f.status === "resolved").length, byReason },
    };
  });

  registerLensAction("forum", "flag-resolve", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedMod(ctx); if (gate) return gate;
    const flag = fmShared(s.flags).find((f) => f.id === params.id);
    if (!flag) return { ok: false, error: "flag not found" };
    flag.status = "resolved";
    flag.action = ["dismissed", "content_removed", "warned"].includes(String(params.action))
      ? String(params.action) : "dismissed";
    saveFmState();
    return { ok: true, result: { id: flag.id, status: flag.status, action: flag.action } };
  });

  // ── Reputation / trust tier — the caller's own contributions ────────
  registerLensAction("forum", "user-reputation", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const topics = fmShared(s.topics).filter((t) => t.authorId === userId);
    const posts = fmShared(s.posts).filter((p) => p.authorId === userId);
    const contributions = topics.length + posts.length;
    const karma = topics.reduce((a, t) => a + (t.score || 0), 0)
      + posts.reduce((a, p) => a + (p.score || 0), 0);
    let tier = "new";
    if (contributions >= 150 && karma >= 150) tier = "leader";
    else if (contributions >= 50 && karma >= 50) tier = "regular";
    else if (contributions >= 20 && karma >= 10) tier = "member";
    else if (contributions >= 5) tier = "basic";
    return {
      ok: true,
      result: { tier, contributions, topics: topics.length, replies: posts.length, karma },
    };
  });

  // ── Search ──────────────────────────────────────────────────────────
  registerLensAction("forum", "forum-search", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const q = fmClean(params.query, 120).toLowerCase();
    if (!q) return { ok: false, error: "search query required" };
    const visible = fmVisibleTopics(s, ctx);
    const visibleIds = new Set(visible.map((t) => t.id));
    const topics = visible.filter(
      (t) => t.title.toLowerCase().includes(q) || t.body.toLowerCase().includes(q)
        || fmTags(t).some((tag) => tag.includes(q)));
    const topicIds = new Set(topics.map((t) => t.id));
    const posts = fmShared(s.posts).filter((p) => visibleIds.has(p.topicId) && p.body.toLowerCase().includes(q));
    for (const p of posts) topicIds.add(p.topicId);
    return {
      ok: true,
      result: {
        topics: topics.slice(0, 40),
        matchingReplies: posts.length,
        topicHits: topicIds.size,
        query: q,
      },
    };
  });

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("forum", "forum-dashboard", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const topics = fmVisibleTopics(s, ctx);
    const visibleIds = new Set(topics.map((t) => t.id));
    const week = new Date(Date.now() - 7 * 86400000).toISOString();
    return {
      ok: true,
      result: {
        categories: fmShared(s.categories).filter((c) => fmCanSeeContainer(c, ctx)).length,
        topics: topics.length,
        replies: fmShared(s.posts).filter((p) => visibleIds.has(p.topicId)).length,
        topicsThisWeek: topics.filter((t) => t.createdAt >= week).length,
        pendingFlags: fmIsMod(ctx) ? fmShared(s.flags).filter((f) => f.status === "pending").length : 0,
        subforums: fmShared(s.subforums).filter((f) => fmCanSeeContainer(f, ctx)).length,
        subscriptions: (s.subscriptions.get(userId) || []).length,
        unreadNotifications: (s.notifications.get(userId) || []).filter((n) => !n.read).length,
        savedPosts: (s.saves.get(userId) || []).length,
      },
    };
  });

  // ── Subforums / user-created communities ────────────────────────────
  // Per-community rules + mod teams (item: User-created communities).
  registerLensAction("forum", "subforum-create", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const authorId = fmUser(ctx);
    const name = fmClean(params.name, 60);
    if (!name) return { ok: false, error: "subforum name required" };
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)
      || `sf-${Date.now().toString(36)}`;
    const existing = fmShared(s.subforums);
    if (existing.some((f) => f.slug === slug)) return { ok: false, error: "subforum already exists" };
    const subforum = {
      id: fmId("sf"), slug, name,
      description: fmClean(params.description, 600) || null,
      icon: fmClean(params.icon, 8) || "💬",
      rules: Array.isArray(params.rules)
        ? params.rules.map((r) => fmClean(r, 200)).filter(Boolean).slice(0, 12) : [],
      moderators: [fmAuthorName(ctx, params)],
      moderatorIds: [authorId],
      authorId,
      ...fmAccess(params),
      invitedIds: [],
      memberIds: fmMemberIds(params, authorId),
      createdAt: fmNow(),
    };
    existing.push(subforum);
    saveFmState();
    return { ok: true, result: { subforum } };
  });

  registerLensAction("forum", "subforum-list", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const topics = fmVisibleTopics(s, ctx);
    const subforums = fmShared(s.subforums).filter((f) => fmCanSeeContainer(f, ctx)).map((f) => ({
      ...f,
      topicCount: topics.filter((t) => t.subforumId === f.id).length,
      memberCount: Array.isArray(f.memberIds) ? f.memberIds.length : (1 + (f.moderators ? Math.max(0, f.moderators.length - 1) : 0)),
      access: f.visibility === "private" ? "private" : f.joinPolicy === "invite" ? "invite" : "public",
      authorName: fmNameOf(f.authorId),
      isMember: Array.isArray(f.memberIds) && f.memberIds.includes(fmUser(ctx)),
      isInvited: Array.isArray(f.invitedIds) && f.invitedIds.includes(fmUser(ctx)),
      canManage: fmCanManage(f, ctx),
      invitedIds: undefined,
      memberIds: undefined,
    }));
    return { ok: true, result: { subforums, count: subforums.length } };
  });

  registerLensAction("forum", "subforum-update-rules", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const sf = fmShared(s.subforums).find((f) => f.id === params.id);
    if (!sf || !fmCanSeeContainer(sf, ctx)) return { ok: false, error: "subforum not found" };
    if (!fmCanManage(sf, ctx)) return { ok: false, error: "only the owner or a moderator can edit" };
    if (Array.isArray(params.rules)) {
      sf.rules = params.rules.map((r) => fmClean(r, 200)).filter(Boolean).slice(0, 12);
    }
    if (params.description !== undefined) sf.description = fmClean(params.description, 600) || null;
    saveFmState();
    return { ok: true, result: { id: sf.id, rules: sf.rules, description: sf.description } };
  });

  registerLensAction("forum", "subforum-add-mod", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const sf = fmShared(s.subforums).find((f) => f.id === params.id);
    if (!sf || !fmCanSeeContainer(sf, ctx)) return { ok: false, error: "subforum not found" };
    if (!(fmIsMod(ctx) || sf.authorId === fmUser(ctx))) return { ok: false, error: "only the owner can add moderators" };
    const mod = fmClean(params.moderator, 60);
    if (!mod) return { ok: false, error: "moderator name required" };
    const found = findUserByUsername(globalThis._concordSTATE, mod, globalThis._concordSTATE?.db);
    if (!found.ok) return { ok: false, error: "No one with that name" };
    if (!Array.isArray(sf.moderators)) sf.moderators = [];
    if (!Array.isArray(sf.moderatorIds)) sf.moderatorIds = [sf.authorId];
    // A moderator is a member who can edit rules and invite; they cannot delete the community.
    if (!sf.moderatorIds.includes(found.user.id)) {
      sf.moderatorIds.push(found.user.id);
      sf.moderators.push(found.user.username);
    }
    if (!Array.isArray(sf.memberIds)) sf.memberIds = [];
    if (!sf.memberIds.includes(found.user.id)) sf.memberIds.push(found.user.id);
    saveFmState();
    return { ok: true, result: { id: sf.id, moderators: sf.moderators } };
  });

  registerLensAction("forum", "subforum-join", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const uid = fmUser(ctx);
    const sf = fmShared(s.subforums).find((f) => f.id === params.id);
    if (!sf || !fmCanSeeContainer(sf, ctx)) return { ok: false, error: "subforum not found" };
    if (!Array.isArray(sf.memberIds)) sf.memberIds = [sf.authorId];
    if (sf.memberIds.includes(uid)) return { ok: true, result: { id: sf.id, joined: true } };
    const invited = Array.isArray(sf.invitedIds) && sf.invitedIds.includes(uid);
    if (sf.joinPolicy === "invite" && !invited) {
      return { ok: false, error: "This community is invite-only. Ask a moderator for an invite." };
    }
    sf.memberIds.push(uid);
    if (invited) sf.invitedIds = sf.invitedIds.filter((x) => x !== uid);
    saveFmState();
    return { ok: true, result: { id: sf.id, joined: true } };
  });

  registerLensAction("forum", "subforum-leave", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const uid = fmUser(ctx);
    const sf = fmShared(s.subforums).find((f) => f.id === params.id);
    if (!sf || !fmCanSeeContainer(sf, ctx)) return { ok: false, error: "subforum not found" };
    if (sf.authorId === uid) return { ok: false, error: "The owner cannot leave. Delete the community instead." };
    sf.memberIds = (sf.memberIds || []).filter((x) => x !== uid);
    sf.moderatorIds = (sf.moderatorIds || []).filter((x) => x !== uid);
    saveFmState();
    return { ok: true, result: { id: sf.id, joined: false } };
  });

  registerLensAction("forum", "subforum-invite", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const sf = fmShared(s.subforums).find((f) => f.id === params.id);
    if (!sf || !fmCanSeeContainer(sf, ctx)) return { ok: false, error: "subforum not found" };
    if (!fmCanManage(sf, ctx)) return { ok: false, error: "only the owner or a moderator can invite" };
    const found = findUserByUsername(globalThis._concordSTATE, fmClean(params.username, 60), globalThis._concordSTATE?.db);
    if (!found.ok) return { ok: false, error: "No one with that name" };
    if (!Array.isArray(sf.invitedIds)) sf.invitedIds = [];
    if (!(sf.memberIds || []).includes(found.user.id) && !sf.invitedIds.includes(found.user.id)) {
      sf.invitedIds.push(found.user.id);
    }
    saveFmState();
    return { ok: true, result: { id: sf.id, invited: found.user.username } };
  });

  registerLensAction("forum", "subforum-members", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const sf = fmShared(s.subforums).find((f) => f.id === params.id);
    if (!sf || !fmCanSeeContainer(sf, ctx)) return { ok: false, error: "subforum not found" };
    const members = (sf.memberIds || []).map((id) => ({
      userId: id,
      name: fmNameOf(id),
      role: id === sf.authorId ? "owner" : (sf.moderatorIds || []).includes(id) ? "moderator" : "member",
    }));
    const invited = fmCanManage(sf, ctx) ? (sf.invitedIds || []).map((id) => ({ userId: id, name: fmNameOf(id) })) : [];
    return { ok: true, result: { members, invited, count: members.length } };
  });

  registerLensAction("forum", "subforum-delete", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const arr = fmShared(s.subforums);
    const i = arr.findIndex((f) => f.id === params.id);
    if (i < 0 || !fmCanSeeContainer(arr[i], ctx)) return { ok: false, error: "subforum not found" };
    if (!fmAuthorOrMod(arr[i], ctx)) return { ok: false, error: "only the owner can delete" };
    arr.splice(i, 1);
    for (const t of fmShared(s.topics)) {
      if (t.subforumId === params.id) t.subforumId = null;
    }
    saveFmState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Thread subscriptions + notifications (per reader) ───────────────
  registerLensAction("forum", "thread-subscribe", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const topic = fmFindTopic(s, ctx, params.topicId);
    if (!topic) return { ok: false, error: "topic not found" };
    const subs = fmListB(s.subscriptions, userId);
    const idx = subs.findIndex((x) => x.topicId === topic.id);
    let subscribed;
    if (idx >= 0) { subs.splice(idx, 1); subscribed = false; }
    else { subs.push({ topicId: topic.id, topicTitle: topic.title, createdAt: fmNow() }); subscribed = true; }
    saveFmState();
    return { ok: true, result: { topicId: topic.id, subscribed } };
  });

  registerLensAction("forum", "subscription-list", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const topics = fmVisibleTopics(s, ctx);
    const subs = (s.subscriptions.get(userId) || [])
      .map((x) => {
        const t = topics.find((tp) => tp.id === x.topicId);
        return { ...x, exists: !!t, locked: t ? t.locked : false };
      })
      .filter((x) => x.exists);
    return { ok: true, result: { subscriptions: subs, count: subs.length } };
  });

  registerLensAction("forum", "notification-list", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const all = (s.notifications.get(userId) || [])
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      ok: true,
      result: {
        notifications: all.slice(0, 60),
        count: all.length,
        unread: all.filter((n) => !n.read).length,
      },
    };
  });

  registerLensAction("forum", "notification-read", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const all = s.notifications.get(userId) || [];
    if (params.id) {
      const n = all.find((x) => x.id === params.id);
      if (!n) return { ok: false, error: "notification not found" };
      n.read = true;
    } else {
      for (const n of all) n.read = true;
    }
    saveFmState();
    return { ok: true, result: { unread: all.filter((n) => !n.read).length } };
  });

  // ── Awards / badges ─────────────────────────────────────────────────
  const FM_AWARDS = {
    helpful: { name: "Helpful", icon: "🙌", weight: 5 },
    insightful: { name: "Insightful", icon: "💡", weight: 8 },
    gold: { name: "Gold", icon: "🏆", weight: 15 },
    welcoming: { name: "Welcoming", icon: "🤝", weight: 4 },
    breakthrough: { name: "Breakthrough", icon: "🚀", weight: 12 },
  };
  registerLensAction("forum", "award-catalog", (_ctx, _a, _params = {}) => ({
    ok: true,
    result: {
      awards: Object.entries(FM_AWARDS).map(([id, a]) => ({ id, ...a })),
    },
  }));

  registerLensAction("forum", "award-give", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const kind = String(params.kind || "");
    if (!FM_AWARDS[kind]) return { ok: false, error: "unknown award kind" };
    const targetType = params.targetType === "post" ? "post" : "topic";
    const item = targetType === "post"
      ? fmFindPost(s, ctx, params.targetId)
      : fmFindTopic(s, ctx, params.targetId);
    if (!item) return { ok: false, error: `${targetType} not found` };
    if (!Array.isArray(item.awards)) item.awards = [];
    const def = FM_AWARDS[kind];
    item.awards.push({
      id: fmId("awd"), kind, icon: def.icon, name: def.name,
      by: fmAuthorName(ctx, params), createdAt: fmNow(),
    });
    saveFmState();
    return { ok: true, result: { targetType, targetId: item.id, awards: item.awards } };
  });

  // ── Saved posts + post history + profile pages ──────────────────────
  registerLensAction("forum", "save-toggle", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const targetType = params.targetType === "post" ? "post" : "topic";
    const item = targetType === "post"
      ? fmFindPost(s, ctx, params.targetId)
      : fmFindTopic(s, ctx, params.targetId);
    if (!item) return { ok: false, error: `${targetType} not found` };
    const saves = fmListB(s.saves, userId);
    const idx = saves.findIndex((x) => x.targetId === item.id && x.targetType === targetType);
    let saved;
    if (idx >= 0) { saves.splice(idx, 1); saved = false; }
    else { saves.push({ targetType, targetId: item.id, createdAt: fmNow() }); saved = true; }
    saveFmState();
    return { ok: true, result: { targetType, targetId: item.id, saved } };
  });

  registerLensAction("forum", "saved-list", (ctx, _a, _params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const topics = fmVisibleTopics(s, ctx);
    const posts = fmShared(s.posts).filter((p) => topics.some((t) => t.id === p.topicId));
    const items = (s.saves.get(userId) || []).map((sv) => {
      if (sv.targetType === "topic") {
        const t = topics.find((x) => x.id === sv.targetId);
        return t ? { ...sv, title: t.title, score: t.score, snippet: t.body.slice(0, 160) } : null;
      }
      const p = posts.find((x) => x.id === sv.targetId);
      if (!p) return null;
      const t = topics.find((x) => x.id === p.topicId);
      return { ...sv, title: t ? t.title : "reply", score: p.score, snippet: p.body.slice(0, 160) };
    }).filter(Boolean);
    return { ok: true, result: { saved: items, count: items.length } };
  });

  registerLensAction("forum", "post-history", (ctx, _a, params = {}) => {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const author = params.author ? fmClean(params.author, 60) : null;
    const mine = (item) => author
      ? (item.author === author || item.authorId === author)
      : item.authorId === userId;
    const topics = fmVisibleTopics(s, ctx)
      .filter(mine)
      .map((t) => ({ type: "topic", id: t.id, title: t.title, score: t.score, at: t.createdAt }));
    const allTopics = fmShared(s.topics);
    const posts = fmShared(s.posts)
      .filter((p) => {
        if (!mine(p)) return false;
        const topic = allTopics.find((x) => x.id === p.topicId);
        return !!topic && fmTopicVisible(s, topic, ctx);
      })
      .map((p) => {
        const t = allTopics.find((x) => x.id === p.topicId);
        return {
          type: "reply", id: p.id, topicId: p.topicId,
          title: t ? t.title : "reply", snippet: p.body.slice(0, 120),
          score: p.score, at: p.createdAt,
        };
      });
    const history = [...topics, ...posts].sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { history, count: history.length } };
  });

  registerLensAction("forum", "user-profile", (ctx, _a, params = {}) => {
  try {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const author = params.author ? fmClean(params.author, 60) : null;
    const mine = (item) => author
      ? (item.author === author || item.authorId === author)
      : item.authorId === userId;
    const allTopics = fmVisibleTopics(s, ctx);
    const allPosts = fmShared(s.posts).filter((p) => allTopics.some((t) => t.id === p.topicId));
    const topics = allTopics.filter(mine);
    const posts = allPosts.filter(mine);
    const karma = topics.reduce((a, t) => a + (t.score || 0), 0)
      + posts.reduce((a, p) => a + (p.score || 0), 0);
    const awardsEarned = [
      ...topics.flatMap((t) => t.awards || []),
      ...posts.flatMap((p) => p.awards || []),
    ];
    const awardCounts = {};
    for (const a of awardsEarned) awardCounts[a.kind] = (awardCounts[a.kind] || 0) + 1;
    const dates = [...topics, ...posts].map((x) => x.createdAt).sort();
    return {
      ok: true,
      result: {
        author: fmAuthorName(ctx, params),
        topics: topics.length,
        replies: posts.length,
        karma,
        awardsEarned: awardsEarned.length,
        awardBreakdown: awardCounts,
        joinedAt: dates[0] || null,
        lastActiveAt: dates[dates.length - 1] || null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Trending / personalized hot ranking across categories ───────────
  // Reddit-style hot score: log-weighted votes + age decay, blended
  // with a personalization boost from the viewer's tag affinity.
  registerLensAction("forum", "trending", (ctx, _a, params = {}) => {
  try {
    const s = getFmState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const gate = fmNeedUser(ctx); if (gate) return gate;
    const userId = fmUser(ctx);
    const topics = fmVisibleTopics(s, ctx);
    if (topics.length === 0) {
      return { ok: true, result: { trending: [], count: 0, affinityTags: [] } };
    }
    const topicIds = new Set(topics.map((t) => t.id));
    const posts = fmShared(s.posts).filter((p) => topicIds.has(p.topicId));
    const now = Date.now();
    // Tag affinity: tags on topics the viewer authored or replied in.
    const myTopicIds = new Set(posts.filter((p) => p.authorId === userId).map((p) => p.topicId));
    const affinity = {};
    for (const t of topics) {
      const mine = t.authorId === userId || myTopicIds.has(t.id);
      if (!mine) continue;
      for (const tag of t.tags || []) affinity[tag] = (affinity[tag] || 0) + 1;
    }
    const affinityTags = Object.entries(affinity)
      .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tag, n]) => ({ tag, weight: n }));
    const personalize = params.personalize !== false;
    const ranked = topics.map((t) => {
      // Fail-closed: a corrupt createdAt → getTime() NaN → Math.max(0.01,NaN)
      // is NaN (Math.max propagates NaN), which would poison hotScore. Guard
      // the timestamp to a finite value first so age is always finite.
      const created = new Date(t.createdAt).getTime();
      const ageRaw = (now - (Number.isFinite(created) ? created : now)) / 3600000;
      const ageHours = Math.max(0.01, Number.isFinite(ageRaw) ? ageRaw : 0.01);
      const replyCount = posts.filter((p) => p.topicId === t.id).length;
      const order = Math.log10(Math.max(1, Math.abs(t.score) + replyCount * 2 + 1));
      const sign = t.score >= 0 ? 1 : -1;
      // Reddit hot: order minus age penalty (12h half-cycle equivalent).
      let hot = sign * order - ageHours / 12;
      const affBoost = personalize
        ? (t.tags || []).reduce((a, tag) => a + (affinity[tag] || 0), 0) * 0.15 : 0;
      hot += affBoost;
      return {
        id: t.id, title: t.title, categoryId: t.categoryId,
        subforumId: t.subforumId || null, tags: t.tags || [],
        score: t.score, replyCount,
        hotScore: Math.round(hot * 1000) / 1000,
        personalBoost: Math.round(affBoost * 1000) / 1000,
        createdAt: t.createdAt,
      };
    }).sort((a, b) => b.hotScore - a.hotScore);
    const limit = Math.min(50, Math.max(1, fmNum(params.limit, 20)));
    const hotWindow = ranked.slice(0, limit);
    const shown = new Set(hotWindow.map((row) => row.id));
    // Private topics the viewer can already see (author or memberIds) stay
    // on their board when hotter public threads fill the hot window.
    // Non-members never reach this list: fmVisibleTopics dropped them.
    const membership = ranked.filter((row) => {
      if (shown.has(row.id)) return false;
      const topic = topics.find((t) => t.id === row.id);
      return fmTopicInPrivateContainer(s, topic);
    });
    return {
      ok: true,
      result: {
        trending: hotWindow.concat(membership),
        count: ranked.length,
        affinityTags,
        personalized: personalize,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
}
