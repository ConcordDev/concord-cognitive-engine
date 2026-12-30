// Tool budgets, brief descriptions, and the routing bench.
//
// A tool list is prompt budget. Every tool carries a brief description
// (one short line) beside its full one, and a caller with a small
// model can ask for a list that fits a tool-count and character
// budget instead of the whole catalog.
//
// The routing bench measures whether the descriptions themselves
// discriminate: a fixed set of plain-words requests, each with the
// tool that should answer it, scored by a deterministic lexical
// router over the published descriptions. It calls no model, so it
// runs anywhere and its number is a property of the descriptions —
// when it drops, the fix belongs in a description, and the bench
// names the requests that missed.

export const BRIEF_MAX_CHARS = 96;

/** One short line derived from a full description: first sentence, capped. */
export function briefDescription(description, maxChars = BRIEF_MAX_CHARS) {
  const text = String(description || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const sentence = text.split(/(?<=[.!?])\s+/)[0] || text;
  if (sentence.length <= maxChars) return sentence;
  const cut = sentence.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** A copy of a tool definition with its brief description attached. */
export function withBrief(tool) {
  if (!tool || typeof tool !== "object") return tool;
  return { ...tool, brief: tool.brief || briefDescription(tool.description) };
}

/**
 * Select tools within a count and character budget, in the order
 * given (callers rank first). Character cost is the description the
 * caller will actually carry: brief when brief mode is on.
 * @returns {{ tools: object[], total: number, chars: number, truncated: boolean }}
 */
export function selectToolsWithinBudget(tools, { maxTools = Infinity, maxChars = Infinity, brief = false } = {}) {
  const list = Array.isArray(tools) ? tools : [];
  const picked = [];
  let chars = 0;
  for (const tool of list) {
    if (picked.length >= maxTools) break;
    const shaped = brief ? { ...withBrief(tool), description: withBrief(tool).brief } : withBrief(tool);
    const cost = String(shaped.name || shaped.id || "").length + String(shaped.description || "").length;
    if (chars + cost > maxChars) continue; // the cap binds the first tool too
    picked.push(shaped);
    chars += cost;
  }
  return { tools: picked, total: list.length, chars, truncated: picked.length < list.length };
}

// ── Routing bench ─────────────────────────────────────────────────────

const STOP = new Set([
  "the", "a", "an", "and", "or", "of", "to", "for", "in", "on", "with", "my", "me", "i",
  "is", "are", "what", "how", "can", "you", "please", "this", "that", "it", "from", "by",
]);

export function routingTokens(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

function toolText(tool, brief) {
  const name = String(tool.name || tool.id || "").replace(/[_:.-]+/g, " ");
  const desc = brief ? (tool.brief || briefDescription(tool.description)) : (tool.description || "");
  return `${name} ${desc}`;
}

/**
 * Rank tools for one request by description overlap. Name matches
 * weigh double: a request that names the thing a tool is called
 * should land on it.
 * @returns {Array<{ name: string, score: number }>} best first
 */
export function routeRequest(request, tools, { brief = false } = {}) {
  const wanted = new Set(routingTokens(request));
  const scored = [];
  for (const tool of tools || []) {
    const name = String(tool.name || tool.id || "");
    if (!name) continue;
    const nameTokens = new Set(routingTokens(name.replace(/[_:.-]+/g, " ")));
    const textTokens = new Set(routingTokens(toolText(tool, brief)));
    let score = 0;
    for (const t of wanted) {
      if (nameTokens.has(t)) score += 2;
      else if (textTokens.has(t)) score += 1;
    }
    scored.push({ name, score });
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored;
}

/**
 * Run the bench: each case is { request, tool } and counts as a hit
 * only when the expected tool ranks first alone. A tie at the top is
 * a miss — the descriptions did not discriminate — reported with
 * tied: true when the expected tool shares the top score.
 * @returns {{ total: number, hits: number, accuracy: number,
 *             misses: Array<{request:string, expected:string, got:string|null, tied:boolean}> }}
 */
export function runRoutingBench(cases, tools, { brief = false } = {}) {
  const misses = [];
  let hits = 0;
  for (const c of cases || []) {
    const ranked = routeRequest(c.request, tools, { brief });
    const top = ranked[0] || null;
    const expected = ranked.find((r) => r.name === c.tool) || null;
    const tied = !!top && !!expected && expected.score === top.score && top.score > 0
      && ranked.filter((r) => r.score === top.score).length > 1;
    const hit = !!top && top.name === c.tool && top.score > 0 && !tied;
    if (hit) hits += 1;
    else misses.push({ request: c.request, expected: c.tool, got: top?.name || null, tied });
  }
  const total = (cases || []).length;
  return { total, hits, accuracy: total ? hits / total : 0, misses };
}
