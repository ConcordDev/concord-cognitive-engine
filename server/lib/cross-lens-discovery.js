// server/lib/cross-lens-discovery.js
//
// Phase 6c — Cross-lens Discovery.
//
// Search the entire DTU corpus across all lenses with a single
// query. Title + meta-content + creator filters; respects DTU
// visibility (only public/published returned to non-owners). Bounded
// result count.
//
// Backed by SQLite LIKE on title + meta_json. For 1.5M-DTU substrates
// this is ~50ms; for the typical 50K-DTU instance it's <5ms. Future
// work: FTS5 index. We deliberately don't add it yet — the bottleneck
// is content authoring, not query latency.

import logger from "../logger.js";
import {
  privateDtuHiddenFrom, realRequesterId, dtuMarkerProjection,
  dtuScanBudget, dtuMarkerBytes, dtuScanSuspectLevel,
  DTU_VERIFY_WORK_BYTES, dtuVerifyWorkBudget,
  dtuStructuralWorkExpr, dtuEstimatedVerifyWork, dtuAllocationWork,
  ensureDtuStructuralFunction, dtuFairAllocationOrder,
} from "./dtu-read-access.js";

// Corpus window size (capped at budget+1), independent of the
// query: scanned/truncated must not oracle identity-only matches.
function _corpusWindow(db, budgetRows, whereSql = "", params = []) {
  try {
    const row = db.prepare(
      `SELECT COUNT(*) AS c FROM (SELECT 1 FROM dtus d ${whereSql} LIMIT ?)`,
    ).get(...params, budgetRows + 1);
    return row?.c ?? 0;
  } catch { return 0; }
}

// Column shapes vary by lineage: migrated type/data, runtime
// content_type/content, plus optional body_json/metadata_json/tags_json
// and marker columns. The plan is cached per db handle but the
// schema signature is re-read on every call: a migration that
// ADDs a marker column (tags_json, visibility, ...) after the
// first search must govern immediately, never leak through a
// stale plan that does not know the column exists. Queries are
// built from this plan and marker values are projected in SQL
// (never full blob transfer/parse per scanned row).
const _dtusColumnCache = new WeakMap();
function _dtusOptionalColumns(db) {
  let names = new Set();
  try { names = new Set(db.prepare(`PRAGMA table_info(dtus)`).all().map((r) => r.name)); }
  catch { /* leave empty — every optional column reads as absent */ }
  const signature = [...names].sort().join("\u0001");
  let cached = _dtusColumnCache.get(db);
  if (cached && cached.signature === signature) return cached;
  cached = {
    signature,
    cols: names,
    hasContent: names.has("content"), hasBodyJson: names.has("body_json"),
    kindCol: names.has("type") ? "type" : names.has("content_type") ? "content_type" : null,
    bodyCol: names.has("data") ? "data" : names.has("content") ? "content" : null,
    blobCols: ["data", "content", "body_json", "metadata_json"].filter((c) => names.has(c)),
    hasLensId: names.has("lens_id"),
    hasCreatedAt: names.has("created_at"),
    hasCreatorId: names.has("creator_id"),
    projection: dtuMarkerProjection(names, "d."),
    projectionBare: dtuMarkerProjection(names, ""),
  };
  _dtusColumnCache.set(db, cached);
  return cached;
}

const MAX_RESULTS = 100;
// Recall width for the semantic re-rank: keyword/metadata prefilter pulls this
// many candidates, then we re-order by embedding cosine similarity. Wider recall
// = better semantic results, bounded so the cosine pass stays sub-10ms.
const SEMANTIC_RECALL = 100;

// R8/CL3 gap fix (2026-07-24): per-result body-text cap for the `content`
// field below. Bounded like code-retrieval.js's `maxCharsPerFile` convention
// (default 6000, clamped [200, 50000]) and repair-brain.js's 1500-char BODY
// slice — this is a tighter budget than either because `content` here is
// consumed by reason.evaluate_answer's RAG-style faithfulness scoring, which
// typically pulls in several retrieved DTUs at once (ConKay attaches up to 8
// per skill call — see conkay-skills.ts), so per-item size has to stay modest
// to keep that call's total payload sane.
const CONTENT_MAX_CHARS = 1500;

/**
 * Best-effort extraction of a DTU's real, readable body text for retrieval-
 * grounding purposes (the RAG context `reason.evaluate_answer`'s
 * `normalizeContext` scores an answer against). DTU-creation call sites across
 * this codebase disagree on which column carries prose — `content`
 * (economy/dtu-pipeline.js's marketplace path), `data` (most game-systems
 * domains; sometimes plain prose, sometimes JSON with a nested human-readable
 * field), `body_json` (the oldest, mostly-JSON path). Try each in the order a
 * human is most likely to have put real prose; never fabricate content when
 * none of them has any — an empty/omitted `content` field is the honest
 * result for a DTU that's genuinely just structured metadata.
 *
 * REAL GAP this closes (R8/CL3): `searchDtus`'s result shape used to carry
 * only `{ id, kind, title, creator_id, snippet, meta_summary }` — no body
 * field at all — so ConKay's "search" skill (the one alternate-retrieval path
 * to the id/title/tier-only `dtuRefs` shape, per
 * server/tests/e2e/conkay-verified-answer-loop.test.js's header) fed
 * `reason.evaluate_answer` nothing but titles to score faithfulness against.
 *
 * @param {{ content?: string|null, data?: string|null, body_json?: string|null }} row
 * @returns {string|null}
 */
export function extractDtuBodyText(row) {
  const candidates = [row?.content, row?.data, row?.body_json];
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      // Structured payload — pull a human-readable field if one exists;
      // otherwise this column is just machine metadata for this DTU, so
      // silently move on to the next candidate rather than dumping raw JSON
      // into a faithfulness-scoring context.
      let parsed;
      try { parsed = JSON.parse(trimmed); } catch { parsed = undefined; }
      if (parsed === undefined) {
        // Started with a brace/bracket but isn't actually valid JSON — treat
        // as literal prose (matches the E2E test's plain-text `data` shape).
        return trimmed.slice(0, CONTENT_MAX_CHARS);
      }
      const text = parsed?.human?.summary || parsed?.summary || parsed?.text || parsed?.body || null;
      if (typeof text === "string" && text.trim()) return text.trim().slice(0, CONTENT_MAX_CHARS);
      continue;
    }
    return trimmed.slice(0, CONTENT_MAX_CHARS);
  }
  return null;
}

export function searchDtus(db, query, opts = {}) {
  if (!db) return { ok: false, reason: "no_db" };
  const q = String(query || "").trim();
  if (q.length < 2) return { ok: false, reason: "query_too_short" };
  if (q.length > 200) return { ok: false, reason: "query_too_long" };
  try { opts.onStage?.("searching"); } catch { /* decoration only */ }

  const limit = Math.min(MAX_RESULTS, Math.max(1, Number(opts.limit) || 30));
  const requesterId = realRequesterId(opts.requesterId);
  const safeQ = q.replace(/[%_\\]/g, "\\$&");
  const likePattern = `%${safeQ}%`;
  const plan = _dtusOptionalColumns(db);
  const where = [];
  const params = [];

  // Fixed corpus window: the first budget rows under the
  // caller-named kind/lens filters are scanned whether or not
  // they match, with match as a computed column. scanned /
  // truncated / timing therefore never oracle whether the query
  // (an identity string, say) matches hidden rows. Recall is
  // bounded to the first 64KB of each home.
  const textCols = ["title", ...plan.blobCols];
  const matchExpr = `(${textCols.map((c) => `substr(d.${c}, 1, 65536) LIKE ? ESCAPE '\\'`).join(" OR ")}) AS _match`;
  const matchParams = textCols.map(() => likePattern);

  if (opts.kind) {
    where.push(plan.kindCol ? `d.${plan.kindCol} = ?` : `1 = 0`);
    if (plan.kindCol) params.push(opts.kind);
  }
  if (opts.lens && process.env.CONCORD_DTU_ROUTING !== "0" && plan.hasLensId) {
    where.push(`d.lens_id = ?`);
    params.push(String(opts.lens));
  }
  // Creator filter is a post-filter on visible rows, never a SQL
  // filter: creator=victim and creator=nonexistent scan the same
  // fixed window in the same time with the same truncated shape.
  // No blob and no marker columns: nothing can prove a row public.
  if (!plan.blobCols.length && !plan.projection.markerCols.length && !requesterId) {
    where.push(`1 = 0`);
  }

  const kindExpr = plan.kindCol ? `substr(d.${plan.kindCol}, 1, 256) AS kind` : "NULL AS kind";
  const creatorExpr = plan.hasCreatorId ? "substr(d.creator_id, 1, 256) AS creator_id" : "NULL AS creator_id";
  const createdExpr = plan.hasCreatedAt ? "substr(d.created_at, 1, 64) AS created_at" : "NULL AS created_at";
  // No SQL ORDER BY: an unindexed sorter evaluates LIKE + marker
  // extraction for every matching row before the first row can be
  // deadline-checked. Scan lazily, collect scan-visible rows,
  // rank in JS, raw-verify in rank order.
  // One bounded query: scan budget + ONE probe row, so truncated is
  // honest — exactly-budget-exhausted with nothing after, and
  // found-within-budget, are NOT truncated. Keyset order (created_at,
  // id) is deterministic under ties; no OFFSET rescan.
  const budget = dtuScanBudget({ anon: !requesterId, rows: 10000 });
  // Scan deadline sized so the fixed window normally completes:
  // a deadline break mid-window would make truncated depend on
  // match density (identity oracle).
  const visibleRows = [];
  let truncated = false;
  // scanned/truncated are corpus-window based, never match-count
  // based: an identity-only query reads the same shape as a
  // nonexistent one. Kind/lens filters are caller-named; the query
  // and creator filter never enter the count.
  const corpusWhere = [];
  const corpusParams = [];
  if (opts.kind && plan.kindCol) { corpusWhere.push(`d.${plan.kindCol} = ?`); corpusParams.push(opts.kind); }
  if (opts.lens && process.env.CONCORD_DTU_ROUTING !== "0" && plan.hasLensId) {
    corpusWhere.push(`d.lens_id = ?`); corpusParams.push(String(opts.lens));
  }
  const corpus = _corpusWindow(db, budget.rows,
    corpusWhere.length ? `WHERE ${corpusWhere.join(" AND ")}` : "", corpusParams);
  const scanned = Math.min(corpus, budget.rows);
  if (corpus > budget.rows) truncated = true;
  try {
    const markerSelect = plan.projection.selectExprs.length
      ? ", " + plan.projection.selectExprs.join(", ") : "";
    // Whole-row structural work (quotes/commas/braces/brackets
    // across the whole of every home, summed): deterministic
    // window heaviness that charges pad-first many-keys blobs
    // and array elements wherever they sit, independent of
    // whether the query matches — truncated cannot oracle
    // identity-only matches in a heavy window.
    const densityExpr = dtuStructuralWorkExpr(plan.cols, "d.",
      ensureDtuStructuralFunction(db));
    const stmt = db.prepare(`
      SELECT d.id, ${kindExpr}, substr(d.title, 1, 512) AS title, ${creatorExpr}, ${createdExpr}, ${matchExpr}, (${densityExpr}) AS _structural${markerSelect}
      FROM dtus d
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      LIMIT ?
    `);
    let markerBytes = 0;
    let windowBytes = 0;
    let estimatedWork = 0;
    let i = 0;
    const scanVisible = [];
    const suspects = [];
    for (const r of stmt.iterate(...matchParams, ...params, budget.rows + 1)) {
      if (i >= budget.rows) { truncated = true; break; }
      if (windowBytes > DTU_VERIFY_WORK_BYTES) { truncated = true; break; }
      // Deterministic scan caps only (rows/bytes/markers):
      // truncated derives from estimated window work below,
      // never wall-clock, and the scan never breaks before
      // a legit row later in the fixed window.
      i++;
      windowBytes += r._blob_bytes || 0;
      estimatedWork += dtuEstimatedVerifyWork(r._structural, r._blob_bytes);
      markerBytes += dtuMarkerBytes(r);
      if (markerBytes > budget.maxMarkerBytes) { truncated = true; break; }
      if (!r._match) continue;
      const cand = plan.projection.candidate(r);
      const display = {
        id: r.id, kind: r.kind, title: r.title,
        creator_id: r.creator_id, created_at: r.created_at,
        _alloc: dtuAllocationWork(r._structural, r._blob_bytes),
      };
      if (!privateDtuHiddenFrom(cand, requesterId)) { scanVisible.push(display); continue; }
      const level = dtuScanSuspectLevel(cand, requesterId);
      if (level > 0) suspects.push({ row: display, level });
    }
    const rank = (a, b) =>
      String(b.created_at || "").localeCompare(String(a.created_at || ""))
      || String(b.id).localeCompare(String(a.id));
    scanVisible.sort(rank);
    suspects.sort((a, b) => b.level - a.level || rank(a.row, b.row));
    // Raw-verify in rank order, continuing past raw-hidden rows
    // within the budget so a legit public row is not crowded out;
    // deadline checked per row (one heavy blob cannot overshoot
    // by a whole chunk). Then suspect-verify scan-hidden rows the
    // projection may have misread, level order first.
    const verifyQueue = [
      ...scanVisible.map((row) => ({ row, suspect: false })),
      ...suspects.map(({ row }) => ({ row, suspect: true })),
    ];
    // Verify continues past raw-hidden crowding rows until the
    // limit fills or the queue exhausts. No fixed verify cap.
    // Deterministic truncated basis: corpus/window heaviness
    // against the shared work budget, same for identity and
    // nonexistent queries, cache-warm or cold, any row order.
    if (windowBytes > DTU_VERIFY_WORK_BYTES) truncated = true;
    // Deterministic token budget, enforced for
    // anon and owner search: a distinct many-keys corpus (40 rows x
    // 20k keys) verifies only what fits the budget,
    // the rest fail closed and truncated says so honestly —
    // never seconds of unbounded parse work. The density
    // estimate above makes the truncated shape match for a
    // nonexistent query over the same heavy window.
    const workBudget = dtuVerifyWorkBudget();
    workBudget.tokens = requesterId ? 1500000 : 600000;
    const tokenBudget = workBudget.tokens;
    // Heavy window: deterministic allocation. Rows allocate in
    // fair order against the token budget at their
    // structural estimate, charged whether the candidate is
    // cached or fresh and wherever the row sits in rank or
    // insertion order — the served count is identical cold,
    // cache-warm, and permuted, and a legit light row always
    // fits. Light windows keep rank-order verification.
    let allocation = Infinity;
    let allocationSkipped = false;
    // Allocation bounds heavy windows for anon and owner
    // alike (owner token budget is larger).
    if (estimatedWork > tokenBudget / 8) {
      // Allocated set verifies under a token allowance scaled
      // to the allocation, not the wall clock: a legit oversize
      // row's actual token charge must not starve the next
      // allocated row nondeterministically.
      workBudget.tokens = tokenBudget * 4;
      // Allocation is a deterministic token budget for
      // anon and owner alike (owner allocation is 4x the
      // larger owner budget, so own rows are not starved): no
      // wall deadline ever cuts verification, so served
      // count/truncated are identical cold, cache-warm and
      // under load. Fair order guarantees a legit oversize
      // row (newest/oldest/middle) allocates early.
      allocation = requesterId ? tokenBudget * 4 : tokenBudget;
      const fair = dtuFairAllocationOrder(verifyQueue,
        (entry) => entry.row._alloc);
      verifyQueue.length = 0;
      verifyQueue.push(...fair);
    }
    for (let q = 0; q < verifyQueue.length; q += 16) {
      if (visibleRows.length >= limit) break;
      const chunk = [];
      for (const entry of verifyQueue.slice(q, q + 16)) {
        const charge = entry.row._alloc || 0;
        if (charge > allocation) { allocationSkipped = true; continue; }
        allocation -= charge;
        chunk.push(entry);
      }
      if (!chunk.length) continue;
      const verifiedMap = plan.projection.verifyMany(
        db, chunk.map((x) => x.row.id),
        { workBudget,
          // Verification is token-budget bounded and never
          // wall-cut, anon or owner, light or heavy window:
          // served set and truncated are deterministic.
          deadlineMs: Infinity });
      for (const { row: r } of chunk) {
        if (opts.creatorId && r.creator_id !== opts.creatorId) continue;
        const verified = verifiedMap.get(r.id);
        if (!verified || privateDtuHiddenFrom(verified, requesterId)) continue;
        visibleRows.push(r);
        if (visibleRows.length >= limit) break;
      }
    }
    // Deterministic truncated: whole-window estimated work past
    // the verify token budget truncates identically for identity
    // and nonexistent queries, cold or cache-warm, owner or anon
    // (owner budget is larger, never a scaled-down estimate).
    // No wall deadline is enforced in verification; truncated
    // never flips by timing or match density.
    if (estimatedWork > tokenBudget || allocationSkipped) truncated = true;
    visibleRows.sort(rank);
    visibleRows.splice(limit);
  } catch (err) {
    try { logger.warn?.("cross-lens-discovery", "search_failed", { error: err?.message }); }
    catch { /* ignore */ }
    return { ok: false, reason: "search_failed" };
  }

  // Visible rows only: bounded blob fetch for snippet/content/meta.
  const blobById = new Map();
  if (visibleRows.length && plan.blobCols.length) {
    try {
      const cols = plan.blobCols.map((c) =>
        `SUBSTR(${c}, 1, 262144) AS ${c}, LENGTH(${c}) AS _len_${c}`).join(", ");
      const fetched = db.prepare(
        `SELECT id, substr(title, 1, 8192) AS _title, ${cols} FROM dtus WHERE id IN (${visibleRows.map(() => "?").join(",")})`,
      ).all(...visibleRows.map((r) => r.id));
      for (const f of fetched) blobById.set(f.id, f);
    } catch { /* snippet/content degrade to title-only */ }
  }
  const results = visibleRows.map((r) => {
    const blobs = blobById.get(r.id) || {};
    const primary = plan.blobCols.map((c) => blobs[c]).find((v) => typeof v === "string" && v) || "";
    const meta = safeParse(primary);
    const haystack = `${r.title || ""} ${primary}`;
    const idx = haystack.toLowerCase().indexOf(q.toLowerCase());
    let snippet = "";
    if (idx >= 0) {
      const start = Math.max(0, idx - 30);
      const end = Math.min(haystack.length, idx + q.length + 50);
      snippet = (start > 0 ? "…" : "") + haystack.slice(start, end) + (end < haystack.length ? "…" : "");
    }
    const complete = (c) => (typeof blobs[c] === "string" && (blobs[`_len_${c}`] ?? 0) <= 262144 ? blobs[c] : null);
    return {
      id: r.id,
      kind: r.kind,
      title: blobs._title ?? r.title,
      creator_id: requesterId ? r.creator_id : null,
      snippet,
      created_at: r.created_at,
      meta_summary: meta ? summarizeMeta(meta) : null,
      content: extractDtuBodyText({
        content: complete("content"), data: complete("data"), body_json: complete("body_json"),
      }),
    };
  });

  // In-memory store merge: dtu.create commits to the write-through
  // store, not the SQL table. The SAME predicate decides — no extra
  // global-scope gate, so predicate-visible forms (no markers,
  // visibility open/global, synced-global, ZWSP spellings) and owner
  // forms (creatorId / owner_user_id / canonical + divergent author)
  // resolve identically to the SQL leg.
  const stateDtus = opts.stateDtus;
  if (stateDtus && typeof stateDtus.values === "function") {
    const seen = new Set(results.map((r) => r.id));
    const qLower = q.toLowerCase();
    const matches = [];
    let memScanned = 0;
    let memEvaluated = 0;
    for (const dtu of stateDtus.values()) {
      if (++memScanned > 20000) { truncated = true; break; }
      if (matches.length >= Math.max(limit * 10, 1000)) { truncated = true; break; }
      if (!dtu?.id || seen.has(dtu.id)) continue;
      // Cheap bounded field match first; the visibility predicate
      // (walker over the whole object) runs only on matches, so a
      // 200k hidden-entry store cannot burn the budget per entry.
      const fields = [
        typeof dtu.title === "string" ? dtu.title.slice(0, 512) : null,
        typeof dtu.human?.summary === "string" ? dtu.human.summary.slice(0, 4096) : null,
        typeof dtu.summary === "string" ? dtu.summary.slice(0, 4096) : null,
        typeof dtu.body === "string" ? dtu.body.slice(0, 4096) : null,
        typeof dtu.content === "string" ? dtu.content.slice(0, 4096) : null,
      ];
      const hit = fields.find((t) => t && t.toLowerCase().includes(qLower));
      if (!hit) continue;
      if (opts.creatorId) {
        const ownerId = dtu.owner_user_id || dtu.owner_id || dtu.author || dtu.ownerId
          || dtu.authorId || dtu.createdBy || dtu.creator_id || dtu.creatorId || dtu.userId || null;
        if (ownerId !== opts.creatorId) continue;
      }
      // Deterministic predicate-evaluation cap: a 200k hidden
      // store truncates honestly instead of burning seconds.
      if (++memEvaluated > 1000) { truncated = true; break; }
      if (privateDtuHiddenFrom(dtu, requesterId)) continue;
      seen.add(dtu.id);
      matches.push({ dtu, hit });
    }
    matches.sort((a, b) =>
      String(b.dtu.createdAt || b.dtu.created_at || "")
        .localeCompare(String(a.dtu.createdAt || a.dtu.created_at || "")));
    for (const { dtu, hit } of matches.slice(0, limit)) {
      const ownerId = dtu.owner_user_id || dtu.owner_id || dtu.author || dtu.ownerId
        || dtu.authorId || dtu.createdBy || dtu.creator_id || dtu.creatorId || dtu.userId || null;
      results.push({
        id: dtu.id,
        kind: dtu.type || dtu.kind || null,
        title: typeof dtu.title === "string" ? dtu.title.slice(0, 512)
          : (typeof dtu.human?.summary === "string" ? dtu.human.summary.slice(0, 512) : ""),
        creator_id: requesterId ? ownerId : null,
        snippet: hit.slice(0, 160),
        created_at: dtu.createdAt || dtu.created_at || null,
        meta_summary: null,
        content: extractDtuBodyText({
          content: typeof dtu.content === "string" ? dtu.content.slice(0, 8192) : null,
          data: JSON.stringify({
            human: { summary: typeof dtu.human?.summary === "string" ? dtu.human.summary.slice(0, 4096) : null },
            summary: typeof dtu.summary === "string" ? dtu.summary.slice(0, 4096) : null,
          }),
        }),
      });
    }
    results.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    results.splice(limit);
  }

  return { ok: true, results, count: results.length, query: q, truncated, scanned };
}

/**
 * Semantic archive search — keyword recall + embedding re-rank, honest
 * fallback. truncated/scanned from the recall leg propagate on every
 * path so a budget-exhausted recall never looks complete.
 */
export async function semanticSearchDtus(db, query, opts = {}) {
  const limit = Math.min(MAX_RESULTS, Math.max(1, Number(opts.limit) || 30));
  const base = searchDtus(db, query, { ...opts, limit: Math.max(limit, SEMANTIC_RECALL) });
  if (!base.ok) return { ...base, semantic: false };
  const honesty = { truncated: base.truncated === true, scanned: base.scanned ?? 0 };
  if (base.results.length <= 1) {
    return { ok: true, results: base.results.slice(0, limit), count: Math.min(base.results.length, limit), query: base.query, semantic: false, ...honesty };
  }
  try { opts.onStage?.("reranking"); } catch { /* decoration only */ }
  try {
    const { semanticSearch } = await import("../embeddings.js");
    const candidates = base.results.map((r) => ({ id: r.id, title: r.title, _row: r }));
    const ranked = await semanticSearch(String(query).trim(), candidates, { topK: limit });
    if (Array.isArray(ranked) && ranked.length > 0) {
      const results = ranked.map((c) => ({
        ...c._row,
        similarity: Math.round((c.rawSimilarity ?? 0) * 1000) / 1000,
      }));
      return { ok: true, results, count: results.length, query: base.query, semantic: true, ...honesty };
    }
  } catch (err) {
    try { logger.warn?.("cross-lens-discovery", "semantic_rerank_failed", { error: err?.message }); }
    catch { /* ignore */ }
  }
  return { ok: true, results: base.results.slice(0, limit), count: Math.min(base.results.length, limit), query: base.query, semantic: false, ...honesty };
}

function safeParse(json) {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}

function summarizeMeta(meta) {
  // Surface the few fields the discovery UI most often wants.
  return {
    skill_kind:  meta.skill_kind || null,
    element:     meta.element || null,
    revision_num: meta.revision_num || 0,
    author_kind: meta.author_kind || null,
  };
}


/**
 * Aggregate surfaces (facets/trending) run the SAME projected
 * candidate + predicate as search — no SQL approximation, no full
 * blob parse. One bounded query (budget + one probe row): truncated
 * only when rows/groups exist beyond the budget (or the anon
 * wall-clock/byte budget stops processing) before the surface is
 * complete. Exactly-budget with nothing after is not truncated.
 */
const AGGREGATE_SCAN_BUDGET = 20000;

export function getKindFacets(db, requesterId = null) {
  if (!db) return [];
  const plan = _dtusOptionalColumns(db);
  if (!plan.kindCol) return [];
  const viewer = realRequesterId(requesterId);
  const budget = dtuScanBudget({ anon: !viewer, rows: AGGREGATE_SCAN_BUDGET });
  try {
    const markerSelect = plan.projectionBare.selectExprs.length
      ? ", " + plan.projectionBare.selectExprs.join(", ") : "";
    // No ORDER BY: counts need no ranking, and an unindexed sorter
    // would materialise every row before the first deadline check.
    const stmt = db.prepare(`
      SELECT id, substr(${plan.kindCol}, 1, 256) AS kind${markerSelect}
      FROM dtus
      LIMIT ?
    `);
    const scanVisible = [];
    const suspects = [];
    let truncated = false;
    let markerBytes = 0;
    let windowBytes = 0;
    let i = 0;
    for (const r of stmt.iterate(budget.rows + 1)) {
      if (i >= budget.rows) { truncated = true; break; }
      if (windowBytes > DTU_VERIFY_WORK_BYTES) { truncated = true; break; }
      // Deterministic scan caps only (rows/bytes/markers):
      // truncated never flips on wall-clock timing.
      i++;
      windowBytes += r._blob_bytes || 0;
      markerBytes += dtuMarkerBytes(r);
      if (markerBytes > budget.maxMarkerBytes) { truncated = true; break; }
      const cand = plan.projectionBare.candidate(r);
      if (!privateDtuHiddenFrom(cand, viewer)) { scanVisible.push(r); continue; }
      const level = dtuScanSuspectLevel(cand, viewer);
      if (level > 0) suspects.push({ row: r, level });
    }
    suspects.sort((a, b) => b.level - a.level);
    // Raw-verify in chunks of 8 with a deadline check per chunk —
    // one chunk of heavy blobs cannot overshoot by seconds — then
    // suspect-verify scan-hidden rows the projection may have
    // misread, within the same budget.
    const counts = new Map();
    const verifyList = [...scanVisible.reverse(),
      ...suspects.map((x) => x.row)];
    if (windowBytes > DTU_VERIFY_WORK_BYTES) truncated = true;
    const workBudget = dtuVerifyWorkBudget();
    let facetDeadlineHit = false;
    for (let sIdx = 0; sIdx < verifyList.length; sIdx += 128) {
      const chunk = verifyList.slice(sIdx, sIdx + 128);
      const verified = plan.projectionBare.verifyMany(
        db, chunk.map((r) => r.id), { workBudget });
      for (const r of chunk) {
        const cand = verified.get(r.id);
        if (cand?._deadlineExceeded) facetDeadlineHit = true;
        if (!cand || privateDtuHiddenFrom(cand, viewer)) continue;
        counts.set(r.kind, (counts.get(r.kind) || 0) + 1);
      }
    }
    const sorted = [...counts.entries()].map(([kind, n]) => ({ kind, n }))
      .sort((a, b) => b.n - a.n || String(a.kind).localeCompare(String(b.kind)));
    const out = sorted.slice(0, 50);
    // Honest truncation: scan budget exhausted OR kinds sliced.
    if (truncated || facetDeadlineHit || sorted.length > 50) out.truncated = true;
    return out;
  } catch { return []; }
}

/**
 * "Trending" — DTUs with high recent citation activity, filtered by
 * the unified predicate for the requester (anonymous by default).
 * creator_id is served only to authenticated requesters.
 */
export function getTrending(db, opts = {}) {
  if (!db) return [];
  const lookbackS = Math.max(60, Math.min(86400 * 7, Number(opts.lookbackS) || 86400));
  const cutoff = Math.floor(Date.now() / 1000) - lookbackS;
  const limit = Math.min(50, Math.max(1, Number(opts.limit) || 10));
  const viewer = realRequesterId(opts.requesterId);
  const plan = _dtusOptionalColumns(db);
  const kindExpr = plan.kindCol ? `substr(${plan.kindCol}, 1, 256) AS kind` : "NULL AS kind";
  const creatorExpr = plan.hasCreatorId ? "substr(creator_id, 1, 256) AS creator_id" : "NULL AS creator_id";
  const budget = dtuScanBudget({ anon: !viewer, rows: AGGREGATE_SCAN_BUDGET });
  try {
    // Visibility scan first (lazy iteration, deadline/byte checks
    // during the scan), citation counts only for scan-visible
    // rows, raw verification in citation order. A GROUP BY over
    // the lineage join would evaluate marker extraction per join
    // row inside the sorter, where no deadline can interrupt it.
    const markerSelect = plan.projectionBare.selectExprs.length
      ? ", " + plan.projectionBare.selectExprs.join(", ") : "";
    const stmt = db.prepare(`
      SELECT id, substr(title, 1, 512) AS title, ${kindExpr}, ${creatorExpr}${markerSelect}
      FROM dtus
      ORDER BY id DESC
      LIMIT ?
    `);
    const scanVisible = [];
    let truncated = false;
    let markerBytes = 0;
    let windowBytes = 0;
    let i = 0;
    for (const r of stmt.iterate(budget.rows + 1)) {
      if (i >= budget.rows) { truncated = true; break; }
      if (windowBytes > DTU_VERIFY_WORK_BYTES) { truncated = true; break; }
      // Deterministic scan caps only (rows/bytes/markers):
      // truncated never flips on wall-clock timing.
      i++;
      windowBytes += r._blob_bytes || 0;
      markerBytes += dtuMarkerBytes(r);
      if (markerBytes > budget.maxMarkerBytes) { truncated = true; break; }
      const cand = plan.projectionBare.candidate(r);
      if (!privateDtuHiddenFrom(cand, viewer)) { scanVisible.push(r); continue; }
      // Suspects join the citation ranking; raw verification in
      // rank order decides, so a misread legit row can trend.
      if (dtuScanSuspectLevel(cand, viewer) > 0) scanVisible.push(r);
    }
    const citations = new Map();
    for (let sIdx = 0; sIdx < scanVisible.length; sIdx += 400) {
      const chunk = scanVisible.slice(sIdx, sIdx + 400);
      const rows = db.prepare(`
        SELECT parent_id AS id, COUNT(*) AS citations
        FROM royalty_lineage
        WHERE created_at > datetime(?, 'unixepoch')
          AND parent_id IN (${chunk.map(() => "?").join(",")})
        GROUP BY parent_id
      `).all(cutoff, ...chunk.map((r) => r.id));
      for (const row of rows) citations.set(row.id, row.citations);
    }
    const ranked = scanVisible
      .map((r) => ({ r, citations: citations.get(r.id) || 0 }))
      .filter((x) => x.citations > 0)
      .sort((a, b) => b.citations - a.citations
        || String(b.r.id).localeCompare(String(a.r.id)));
    const out = [];
    if (windowBytes > DTU_VERIFY_WORK_BYTES) truncated = true;
    const workBudget = dtuVerifyWorkBudget();
    for (const { r, citations: n } of ranked) {
      if (out.length >= limit) break;
      const verified = plan.projectionBare.verify(db, r.id, { workBudget });
      if (verified?._deadlineExceeded && out.length < limit) truncated = true;
      if (!verified || privateDtuHiddenFrom(verified, viewer)) continue;
      const keep = { id: r.id, citations: n, title: r.title, kind: r.kind };
      if (viewer) keep.creator_id = r.creator_id;
      out.push(keep);
    }
    if (truncated) out.truncated = true;
    return out;
  } catch { return []; }
}

export const _internal = { MAX_RESULTS, summarizeMeta };
