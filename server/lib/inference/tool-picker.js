// server/lib/inference/tool-picker.js
// Selects the most relevant tools from the full lens toolset for a given intent.
// Uses embedding cosine similarity when embeddings are available; falls back to
// deterministic keyword ranking when embeddings are disabled.

const EMBEDDINGS_ENABLED = process.env.EMBEDDINGS_ENABLED !== "false" && process.env.ENABLE_EMBEDDINGS !== "false";

const descriptions = new Map();

// Cache only public tool descriptions. Cold starts warm the index gradually;
// an unavailable model must not hold up lexical routing.
export async function semanticCandidates(goal, tools, embedder) {
  if (!goal || !tools.length || (!embedder && !EMBEDDINGS_ENABLED)) return [];
  let timer;
  const rank = async () => {
    const api = embedder ? null : await import("../../embeddings.js");
    if (api && !api.isEmbeddingAvailable()) return [];
    const encode = embedder || api.embed;
    const query = await encode(goal, "query", { timeoutMs: 300 });
    if (!query?.length) return [];
    const model = api?.getEmbeddingModel();
    const scored = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < tools.length && timer) {
        const tool = tools[cursor++];
        const text = `${tool.name}: ${tool.description}`;
        const key = `${model}:${text}`;
        let vector = api && descriptions.get(key);
        if (!vector) {
          vector = await encode(text, "passage", { timeoutMs: 300 });
          if (api && vector?.length) {
            if (descriptions.size >= 128) descriptions.delete(descriptions.keys().next().value);
            descriptions.set(key, vector);
          }
        }
        if (vector?.length) scored.push({ name: tool.name, score: cosineSimilarity(query, vector) });
      }
    };
    await Promise.all([worker(), worker()]);
    return scored.filter((t) => t.score > 0).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, 2).map((t) => t.name);
  };
  try {
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve([]), 500); });
    return await Promise.race([rank(), timeout]);
  } catch { return []; } finally { clearTimeout(timer); timer = null; }
}

/**
 * Cosine similarity between two float arrays.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number}
 */
function cosineSimilarity(a, b) {
  if (a.length !== b.length) return 0;
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Attempt to compute an embedding for a string.
 * Uses the existing embeddings infrastructure if available; returns null on failure.
 * @param {string} text
 * @returns {Promise<number[]|null>}
 */
async function tryEmbed(text) {
  if (!EMBEDDINGS_ENABLED) return null;
  try {
    const { embed } = await import("../../embeddings.js");
    return await embed(text);
  } catch {
    return null;
  }
}

/**
 * Get all tools registered in a given scope (array of lens/domain names).
 * Tools are expected to have: { name, description, inputSchema, embedding? }
 * Falls back to empty array if lens registry not available.
 * @param {string[]} scope
 * @returns {Promise<object[]>}
 */
async function getToolsInScope(scope) {
  try {
    // GB-1500 CKPT-06: the old import of getLensTools never existed, so this
    // always returned []. The typed cockpit specs are the real tool set.
    const { cockpitAgentToolIds, getToolSpec } = await import("../cockpit/tool-spec.js");
    const wanted = new Set(scope || []);
    return cockpitAgentToolIds()
      .map((id) => getToolSpec(id))
      .filter(Boolean)
      .filter((t) => wanted.size === 0 || wanted.has("agent") || wanted.has(t.id))
      .map((t) => ({ name: t.id, description: t.description, inputSchema: t.inputSchema }));
  } catch {
    return [];
  }
}

/**
 * Select the most relevant tools for an intent within a scope.
 *
 * @param {string} intent - The user's intent text
 * @param {string[]} [scope] - Lens/domain names to pull tools from
 * @param {number} [budget=10] - Maximum number of tools to return
 * @returns {Promise<object[]>}
 */
export async function pickTools(intent, scope, budget = 10) {
  const allTools = await getToolsInScope(scope);

  if (allTools.length > budget * 3) {
    try {
      const { compileToolUniverse } = await import("../runtime/tool-universe-compiler.js");
      const compiled = compileToolUniverse(intent, {
        budget,
        handTools: allTools,
        includeReflected: false,
      });
      if (compiled.tools?.length) {
        const byName = new Map(allTools.map((t) => [t.name, t]));
        return compiled.tools
          .map((t) => byName.get(t.name) || t)
          .slice(0, budget);
      }
    } catch { /* fall through to legacy picker */ }
  }

  if (allTools.length === 0 || allTools.length <= budget) {
    return allTools;
  }

  // Try embedding-based rerank
  const intentEmbedding = await tryEmbed(intent);

  if (intentEmbedding) {
    const scored = await Promise.all(
      allTools.map(async (tool) => {
        const toolEmbedding = tool.embedding || (await tryEmbed(tool.description || tool.name));
        const score = toolEmbedding ? cosineSimilarity(intentEmbedding, toolEmbedding) : 0;
        return { tool, score };
      })
    );
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, budget)
      .map(s => s.tool);
  }

  // Fallback: keyword overlap scoring
  const intentWords = new Set(intent.toLowerCase().split(/\W+/).filter(w => w.length > 3));
  const scored = allTools.map(tool => {
    const desc = (tool.description || tool.name || "").toLowerCase();
    let hits = 0;
    for (const word of intentWords) {
      if (desc.includes(word)) hits++;
    }
    return { tool, score: hits };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, budget)
    .map(s => s.tool);
}
