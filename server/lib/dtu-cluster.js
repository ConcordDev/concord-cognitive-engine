// server/lib/dtu-cluster.js
//
// Topic grouping for MEGA/HYPER consolidation. No database, no server state: the
// dtu.cluster macro and the heartbeat worker on another machine run the same code.

// Partition key for DTU consolidation — the HARD boundary that prevents improper mixing.
// PRIVATE DTUs (personal/local) partition per-(creator, world) so one user's private notes
// never co-cluster with ANOTHER user's, nor with the shared pool. SHARED DTUs (global/
// public) partition per-(scope, world) so a tunya-world synthesis never merges with a hub
// one, and global never merges with public. Lens is intentionally NOT in the key — cross-
// lens synthesis inside one scope/world is the desirable novelty path.
export function dtuScopeKey(d) {
  const scope = String(d?.scope || d?.meta?.scope || d?.visibility || "global").toLowerCase();
  const world = String(d?.world_id || d?.worldId || d?.meta?.world_id || d?.meta?.worldId || "_none");
  const isPrivate = scope === "personal" || scope === "private" || scope === "local";
  if (isPrivate) {
    const creator = String(d?.creator_id || d?.creatorId || d?.createdBy || d?.userId || d?.meta?.creatorId || "anon");
    return `private|${creator}|${world}`;
  }
  return `${scope}|${world}`;
}

// INC-150 fairness: the consolidation cycle bounds dtu.cluster by maxItems and a
// wall-clock budget. To stop the same (newest) slice winning every cycle and older
// DTUs starving, bounded calls walk the tier oldest-first and resume where the
// previous cycle stopped (a rotating cursor keyed per fromTier, wrapping at the end).
function _dtuClusterTs(d) {
  const v = d?.createdAt ?? d?.updatedAt;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string") { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; }
  return 0;
}
function _dtuClusterKeyCmp(aTs, aId, bTs, bId) {
  if (aTs !== bTs) return aTs - bTs;
  const x = String(aId ?? ""), y = String(bId ?? "");
  return x < y ? -1 : (x > y ? 1 : 0);
}

const tokens = (s) => String(s).replace(/\s+/g, " ").trim().toLowerCase().split(/[^a-z0-9]+/g).filter(Boolean).slice(0, 256);

/**
 * @param {object[]} dtus every candidate; only `input.fromTier` ones are used
 * @param {object} input threshold, fromTier, maxItems, budgetMs, deadline, rotate
 * @param {{ cursor: Map<string, {ts: number, id: string}> }} where the caller keeps its place between bounded passes
 */
export async function clusterDtus(dtus, input = {}, { cursor = new Map() } = {}) {
  // group DTUs by similarity (simple jaccard on title+tags) — BUT only ever WITHIN a
  // scope+world+visibility partition, never across. This is the hard boundary that stops
  // a private/personal DTU clustering with a global one (→ would leak as a published MEGA)
  // or a world-A skill merging with world-B. Cross-LENS is intentionally allowed inside a
  // partition (that's where cross-domain novelty comes from). See dtuScopeKey.
  // fromTier lets the HYPER pass cluster MEGAs (fromTier:'mega') instead of only regulars —
  // without it, "cluster MEGAs into HYPERs" silently re-clustered regulars and HYPERs never formed.
  const _fromTier = input.fromTier || "regular";
  let items = dtus.filter(d => (d.tier || "regular") === _fromTier);
  const threshold = Number(input.threshold ?? 0.38);

  // Optional wall-clock budget/deadline. Exceeding it stops early and returns
  // partial clusters with truncated:true. Used by the consolidation heartbeat.
  const budgetMs = Number(input.budgetMs);
  const explicitDeadline = Number(input.deadline);
  const deadline = Number.isFinite(explicitDeadline) ? explicitDeadline
    : (Number.isFinite(budgetMs) && budgetMs > 0 ? Date.now() + budgetMs : Infinity);

  // INC-150: when called from the consolidation cycle, bound the input set so a
  // huge pool cannot produce an unbounded O(n²) pass, and rotate fairly across
  // cycles (oldest-first, resume at the cursor). Explicit macro/API callers that
  // pass neither maxItems nor a budget keep the previous "consider everything" order.
  const maxItems = Number(input.maxItems);
  const _bounded = (Number.isFinite(maxItems) && maxItems > 0) || deadline !== Infinity;
  const _rotate = _bounded && input.rotate !== false;
  let _ordered = null; // sorted tier list when rotating
  if (_rotate && items.length) {
    _ordered = items
      .map((d) => ({ d, ts: _dtuClusterTs(d) }))
      .sort((a, b) => _dtuClusterKeyCmp(a.ts, a.d.id, b.ts, b.d.id));
    const cur = cursor.get(_fromTier);
    let start = 0;
    if (cur) {
      start = _ordered.findIndex((e) => _dtuClusterKeyCmp(e.ts, e.d.id, cur.ts, cur.id) >= 0);
      if (start < 0) start = 0; // ran off the end → wrap to the oldest
    }
    const cap = (Number.isFinite(maxItems) && maxItems > 0) ? Math.min(maxItems, _ordered.length) : _ordered.length;
    const win = [];
    for (let k = 0; k < cap; k++) win.push(_ordered[(start + k) % _ordered.length]);
    items = win.map((e) => e.d);
    _ordered = { win, start, all: _ordered };
  } else if (Number.isFinite(maxItems) && maxItems > 0 && items.length > maxItems) {
    items = items.slice(0, maxItems);
  }

  const clusters = [];
  const used = new Set();

  // Partition first — DTUs in different scope/world/visibility buckets can never co-cluster.
  const partitions = new Map();
  for (const d of items) {
    const key = dtuScopeKey(d);
    if (!partitions.has(key)) partitions.set(key, []);
    partitions.get(key).push(d);
  }

  // INC-150: make the pass cooperative. Tokenize and compare in chunks, yield to the
  // event loop on a time slice, and stop if the deadline is exceeded. The clustering
  // algorithm itself is unchanged; small inputs produce the same clusters as before.
  const YIELD_SLICE_MS = 25;
  const TOKENIZE_CHUNK = 500;
  const COMPARE_CHUNK = 500;
  let truncated = false;
  let lastYield = performance.now();

  async function _clusterYield(force = false) {
    const nowPerf = performance.now();
    if (force || (nowPerf - lastYield) > YIELD_SLICE_MS) {
      await new Promise((r) => { setImmediate(r); });
      lastYield = performance.now();
    }
    if (Date.now() > deadline) {
      truncated = true;
      return false;
    }
    return true;
  }

  const visited = new Set(); // seeds whose full compare row finished (fairness cursor)
  const seeds = new Set();
  for (const [, partItems] of partitions) {
    if (truncated) break;
    const toks = [];
    for (let k = 0; k < partItems.length; k += TOKENIZE_CHUNK) {
      for (let idx = k; idx < Math.min(k + TOKENIZE_CHUNK, partItems.length); idx++) {
        toks[idx] = new Set(tokens(partItems[idx].title + " " + (partItems[idx].tags || []).join(" ")));
      }
      if (!(await _clusterYield())) break;
    }
    if (truncated) break;

    for (let i = 0; i < partItems.length; i++) {
      if (truncated) break;
      const a = partItems[i];
      if (used.has(a.id)) continue;
      const A = toks[i];
      const cluster = [a];
      seeds.add(a.id);
      used.add(a.id);
      let comparisons = 0;
      for (let j = i + 1; j < partItems.length; j++) {
        if (truncated) break;
        const b = partItems[j];
        if (used.has(b.id)) continue;
        const B = toks[j];
        let inter = 0;
        for (const t of A) if (B.has(t)) inter++;
        const union = A.size + B.size - inter;
        const sim = (A.size === 0 && B.size === 0) ? 1 : (union ? inter / union : 0);
        if (sim >= threshold) {
          cluster.push(b);
          used.add(b.id);
        }
        if (++comparisons % COMPARE_CHUNK === 0) {
          if (!(await _clusterYield())) break;
        }
      }
      clusters.push(cluster);
      if (!truncated) visited.add(a.id);
      if (!(await _clusterYield())) break;
    }
  }

  if (_ordered && _ordered.all.length) {
    // Resume at the first window entry that never got a full pass (truncated), or
    // just past the window (complete). Anything clustered as a member counts as done.
    const { win, start, all } = _ordered;
    let next = win.length;
    if (truncated) {
      // done = finished seeds, or members absorbed into another seed's cluster
      next = win.findIndex((e) => !visited.has(e.d.id) && !(used.has(e.d.id) && !seeds.has(e.d.id)));
      if (next < 0) next = win.length;
      if (next === 0 && win.length) next = 1; // always make progress
    }
    const e = all[(start + next) % all.length];
    if (next >= all.length) cursor.delete(_fromTier);
    else cursor.set(_fromTier, { ts: e.ts, id: e.d.id });
  }

  clusters.sort((c1, c2) => c2.length - c1.length);
  return {
    ok: true,
    threshold,
    truncated,
    clusters: clusters.map(c => ({
      size: c.length,
      ids: c.map(x => x.id),
      titles: c.map(x => x.title).slice(0, 12),
      scope: dtuScopeKey(c[0]),
      tagHints: Array.from(new Set(c.flatMap(x => x.tags || []))).slice(0, 20)
    }))
  };
}
