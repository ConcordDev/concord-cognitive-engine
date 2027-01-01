import { sourceOf } from "../lib/handoff/source.js";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { checkNumber } from "../lib/bounds.js";

// GB-1539 (FIX-docs-007): a docs database NUMBER cell is user data
// with the bounds policy's NUMBER class (finite, 0 to 1,000,000). A
// present-but-invalid value (non-numeric, negative, over the cap)
// refuses with the column named — the old writer silently coerced it
// to 0, which for a quantity/amount column reads as data loss. An
// absent or emptied cell still defaults to 0 as before.
function docsNumberCellError(col, v) {
  if (v == null || v === "") return null;
  return checkNumber(col.name || col.id || "value", v);
}
import crypto from "node:crypto";
import { newShareToken, isStrongShareToken } from "../lib/share-token.js";
// server/domains/docs.js
// Domain actions for documentation management: readability scoring,
// cross-reference analysis, and semantic version diffing.

import { saveAfterWrites } from "../lib/lens-save-on-write.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
export default function registerDocsActions(registerLensAction) {
  registerLensAction = saveAfterWrites(guardAnonWrites(registerLensAction)); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * readabilityScore
   * Compute readability metrics: Flesch-Kincaid, Gunning Fog, Coleman-Liau,
   * SMOG, plus a custom technical readability index.
   * artifact.data.text = string (the document text)
   */
  const readabilityScoreHandler = (ctx, artifact, _params) => {
  try {
    const text = artifact.data?.text || "";
    if (text.length === 0) {
      return { ok: true, result: { message: "No text provided." } };
    }

    // Tokenization helpers
    function countSyllables(word) {
      word = word.toLowerCase().replace(/[^a-z]/g, "");
      if (word.length <= 2) return 1;
      // Remove trailing silent e
      word = word.replace(/e$/, "");
      const vowelGroups = word.match(/[aeiouy]+/g);
      const count = vowelGroups ? vowelGroups.length : 1;
      return Math.max(1, count);
    }

    // Split into sentences
    const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const sentenceCount = Math.max(1, sentences.length);

    // Split into words
    const words = text.split(/\s+/).filter(w => w.replace(/[^a-z0-9]/gi, "").length > 0);
    const wordCount = Math.max(1, words.length);

    // Character count (letters only)
    const charCount = text.replace(/[^a-z0-9]/gi, "").length;

    // Syllable counts
    const syllableCounts = words.map(w => countSyllables(w));
    const totalSyllables = syllableCounts.reduce((s, c) => s + c, 0);
    const polysyllabicWords = syllableCounts.filter(c => c >= 3).length;

    // Complex words (3+ syllables, not proper nouns or compound hyphenated)
    const complexWords = words.filter((w, i) => {
      const syl = syllableCounts[i];
      if (syl < 3) return false;
      // Exclude common suffixes that inflate syllable count
      const lower = w.toLowerCase();
      if (lower.endsWith("ing") || lower.endsWith("ed") || lower.endsWith("es")) {
        return syl >= 4;
      }
      return true;
    }).length;

    // Average calculations
    const avgWordsPerSentence = wordCount / sentenceCount;
    const avgSyllablesPerWord = totalSyllables / wordCount;
    const avgCharsPerWord = charCount / wordCount;

    // 1. Flesch-Kincaid Reading Ease
    const fleschReadingEase = 206.835 - 1.015 * avgWordsPerSentence - 84.6 * avgSyllablesPerWord;

    // 2. Flesch-Kincaid Grade Level
    const fleschKincaidGrade = 0.39 * avgWordsPerSentence + 11.8 * avgSyllablesPerWord - 15.59;

    // 3. Gunning Fog Index
    const gunningFog = 0.4 * (avgWordsPerSentence + 100 * (complexWords / wordCount));

    // 4. Coleman-Liau Index
    const L = (charCount / wordCount) * 100; // avg letters per 100 words
    const S = (sentenceCount / wordCount) * 100; // avg sentences per 100 words
    const colemanLiau = 0.0588 * L - 0.296 * S - 15.8;

    // 5. SMOG Index
    const smog = sentenceCount >= 3
      ? 1.0430 * Math.sqrt(polysyllabicWords * (30 / sentenceCount)) + 3.1291
      : 0;

    // 6. Automated Readability Index
    const ari = 4.71 * avgCharsPerWord + 0.5 * avgWordsPerSentence - 21.43;

    // 7. Custom Technical Readability Index
    // Penalizes: jargon density, abbreviation density, long sentences, passive voice
    const abbreviations = (text.match(/\b[A-Z]{2,}\b/g) || []).length;
    const abbreviationDensity = abbreviations / wordCount;
    const longSentences = sentences.filter(s => s.split(/\s+/).length > 30).length;
    const longSentenceRatio = longSentences / sentenceCount;
    // Passive voice detection (simple heuristic)
    const passiveMatches = text.match(/\b(is|are|was|were|been|being|be)\s+\w+ed\b/gi) || [];
    const passiveRatio = passiveMatches.length / sentenceCount;
    // Code-like tokens
    const codeTokens = (text.match(/[{}[\]<>()=;|&]/g) || []).length;
    const codeDensity = codeTokens / Math.max(1, charCount);

    const technicalIndex = Math.max(0, Math.min(100,
      70
      - abbreviationDensity * 200
      - longSentenceRatio * 30
      - passiveRatio * 15
      + (fleschReadingEase > 50 ? 10 : 0)
      - codeDensity * 500
      - (avgSyllablesPerWord > 2 ? (avgSyllablesPerWord - 2) * 20 : 0)
    ));

    const r = (v) => Math.round(v * 100) / 100;

    // Overall grade level (average of grade-level metrics)
    const gradeLevels = [fleschKincaidGrade, gunningFog, colemanLiau, ari].filter(v => v > 0);
    const avgGradeLevel = gradeLevels.length > 0
      ? gradeLevels.reduce((s, v) => s + v, 0) / gradeLevels.length
      : 0;

    // Reading time estimate (average adult reads ~250 wpm)
    const readingTimeMinutes = wordCount / 250;

    return {
      ok: true,
      result: {
        metrics: {
          fleschReadingEase: r(fleschReadingEase),
          fleschKincaidGrade: r(fleschKincaidGrade),
          gunningFog: r(gunningFog),
          colemanLiau: r(colemanLiau),
          smog: r(smog),
          automatedReadabilityIndex: r(ari),
          technicalReadabilityIndex: r(technicalIndex),
        },
        summary: {
          averageGradeLevel: r(avgGradeLevel),
          difficulty: avgGradeLevel > 16 ? "post-graduate" : avgGradeLevel > 12 ? "college" : avgGradeLevel > 8 ? "high-school" : avgGradeLevel > 5 ? "middle-school" : "elementary",
          fleschCategory: fleschReadingEase >= 90 ? "very easy" : fleschReadingEase >= 70 ? "easy" : fleschReadingEase >= 50 ? "fairly easy" : fleschReadingEase >= 30 ? "difficult" : "very difficult",
          readingTimeMinutes: r(readingTimeMinutes),
        },
        statistics: {
          wordCount,
          sentenceCount,
          characterCount: charCount,
          syllableCount: totalSyllables,
          avgWordsPerSentence: r(avgWordsPerSentence),
          avgSyllablesPerWord: r(avgSyllablesPerWord),
          avgCharsPerWord: r(avgCharsPerWord),
          complexWordCount: complexWords,
          complexWordPercentage: r((complexWords / wordCount) * 100),
          polysyllabicWordCount: polysyllabicWords,
        },
        technicalIndicators: {
          abbreviationCount: abbreviations,
          abbreviationDensity: r(abbreviationDensity * 100),
          longSentenceCount: longSentences,
          longSentencePercentage: r(longSentenceRatio * 100),
          passiveVoiceInstances: passiveMatches.length,
          passiveVoicePercentage: r(passiveRatio * 100),
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
};
  registerLensAction("docs", "readabilityScore", readabilityScoreHandler);

  /**
   * crossReference
   * Analyze cross-references in documentation. Build reference graph,
   * detect broken links, circular references, and orphan pages.
   * artifact.data.pages = [{ id, title, content?, links: [targetId], backlinks?: [sourceId] }]
   */
  const crossReferenceHandler = (ctx, artifact, _params) => {
  try {
    const pages = artifact.data?.pages || [];
    if (pages.length === 0) {
      return { ok: true, result: { message: "No pages provided." } };
    }

    const pageIds = new Set(pages.map(p => p.id));
    const adjacency = {}; // id -> [targetIds]
    const inbound = {};   // id -> [sourceIds]

    for (const page of pages) {
      adjacency[page.id] = page.links || [];
      if (!inbound[page.id]) inbound[page.id] = [];
      for (const target of (page.links || [])) {
        if (!inbound[target]) inbound[target] = [];
        inbound[target].push(page.id);
      }
    }

    // Broken links: targets that don't exist
    const brokenLinks = [];
    for (const page of pages) {
      for (const target of (page.links || [])) {
        if (!pageIds.has(target)) {
          brokenLinks.push({ source: page.id, target, sourceTitle: page.title });
        }
      }
    }

    // Orphan pages: no inbound links (except from broken refs)
    const orphanPages = pages.filter(p => {
      const inboundLinks = (inbound[p.id] || []).filter(src => pageIds.has(src));
      return inboundLinks.length === 0;
    }).map(p => ({ id: p.id, title: p.title }));

    // Dead-end pages: no outbound links
    const deadEndPages = pages.filter(p => (p.links || []).length === 0)
      .map(p => ({ id: p.id, title: p.title }));

    // Circular references: detect cycles via DFS
    const cycles = [];
    const globalVisited = new Set();

    function findCycles(startId) {
      const stack = [{ node: startId, path: [startId] }];
      const localVisited = new Set();

      while (stack.length > 0) {
        const { node, path } = stack.pop();
        localVisited.add(node);

        for (const neighbor of (adjacency[node] || [])) {
          if (!pageIds.has(neighbor)) continue;
          if (neighbor === startId && path.length > 1) {
            // Found a cycle
            const cyclePath = [...path, neighbor];
            const cycleKey = [...cyclePath].sort().join(",");
            if (!globalVisited.has(cycleKey)) {
              globalVisited.add(cycleKey);
              cycles.push({ path: cyclePath, length: path.length });
            }
          } else if (!localVisited.has(neighbor) && path.length < 20) {
            stack.push({ node: neighbor, path: [...path, neighbor] });
          }
        }
      }
    }

    for (const page of pages) {
      findCycles(page.id);
    }

    // Compute page importance via simplified PageRank (10 iterations)
    const n = pages.length;
    const dampingFactor = 0.85;
    let pageRank = {};
    for (const page of pages) {
      pageRank[page.id] = 1 / n;
    }

    for (let iter = 0; iter < 10; iter++) {
      const newRank = {};
      for (const page of pages) {
        let inboundScore = 0;
        const sources = (inbound[page.id] || []).filter(s => pageIds.has(s));
        for (const src of sources) {
          const outDegree = (adjacency[src] || []).filter(t => pageIds.has(t)).length;
          if (outDegree > 0) {
            inboundScore += pageRank[src] / outDegree;
          }
        }
        newRank[page.id] = (1 - dampingFactor) / n + dampingFactor * inboundScore;
      }
      pageRank = newRank;
    }

    // Page connectivity stats
    const pageStats = pages.map(p => {
      const outLinks = (p.links || []).filter(t => pageIds.has(t)).length;
      const inLinks = (inbound[p.id] || []).filter(s => pageIds.has(s)).length;
      return {
        id: p.id,
        title: p.title,
        outboundLinks: outLinks,
        inboundLinks: inLinks,
        totalConnections: outLinks + inLinks,
        pageRank: Math.round(pageRank[p.id] * 10000) / 10000,
        isOrphan: inLinks === 0,
        isDeadEnd: outLinks === 0,
      };
    }).sort((a, b) => b.pageRank - a.pageRank);

    // Graph density
    const maxEdges = n * (n - 1);
    const actualEdges = pages.reduce((s, p) => s + (p.links || []).filter(t => pageIds.has(t)).length, 0);
    const density = maxEdges > 0 ? Math.round((actualEdges / maxEdges) * 10000) / 10000 : 0;

    return {
      ok: true,
      result: {
        totalPages: pages.length,
        totalLinks: actualEdges,
        graphDensity: density,
        brokenLinks: { count: brokenLinks.length, items: brokenLinks.slice(0, 30) },
        circularReferences: { count: cycles.length, items: cycles.slice(0, 20) },
        orphanPages: { count: orphanPages.length, items: orphanPages },
        deadEndPages: { count: deadEndPages.length, items: deadEndPages },
        pageRankings: pageStats.slice(0, 20),
        healthScore: Math.max(0, Math.round(100
          - brokenLinks.length * 5
          - orphanPages.length * 3
          - cycles.length * 8
          - (density < 0.05 ? 15 : 0)
        )),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
};
  registerLensAction("docs", "crossReference", crossReferenceHandler);

  /**
   * versionDiff
   * Semantic diff between document versions: paragraph-level diff with
   * move detection, compute change significance score.
   * artifact.data.oldVersion = { text, title?, version? }
   * artifact.data.newVersion = { text, title?, version? }
   */
  const versionDiffHandler = (ctx, artifact, _params) => {
  try {
    const oldDoc = artifact.data?.oldVersion || {};
    const newDoc = artifact.data?.newVersion || {};
    const oldText = oldDoc.text || "";
    const newText = newDoc.text || "";

    if (!oldText && !newText) {
      return { ok: true, result: { message: "No document versions provided." } };
    }

    // Split into paragraphs
    function splitParagraphs(text) {
      return text.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length > 0);
    }

    const oldParas = splitParagraphs(oldText);
    const newParas = splitParagraphs(newText);

    // Compute paragraph fingerprints for move detection
    function fingerprint(para) {
      const words = para.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(w => w.length > 2);
      return words.sort().join(" ");
    }

    // Compute similarity between two paragraphs (word-level Jaccard)
    function paragraphSimilarity(a, b) {
      const wordsA = new Set(a.toLowerCase().split(/\s+/));
      const wordsB = new Set(b.toLowerCase().split(/\s+/));
      let intersection = 0;
      for (const w of wordsA) if (wordsB.has(w)) intersection++;
      const union = new Set([...wordsA, ...wordsB]).size;
      return union > 0 ? intersection / union : 0;
    }

    // LCS-based diff on paragraphs
    const m = oldParas.length;
    const n = newParas.length;

    // Build similarity matrix
    const simMatrix = [];
    for (let i = 0; i < m; i++) {
      simMatrix[i] = [];
      for (let j = 0; j < n; j++) {
        simMatrix[i][j] = paragraphSimilarity(oldParas[i], newParas[j]);
      }
    }

    // LCS to find matched paragraphs (similarity > 0.5 counts as match)
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (simMatrix[i - 1][j - 1] > 0.5) {
          dp[i][j] = dp[i - 1][j - 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
    }

    // Backtrack to find alignment
    const changes = [];
    const matchedOld = new Set();
    const matchedNew = new Set();
    let i = m, j = n;
    const alignments = [];

    while (i > 0 && j > 0) {
      if (simMatrix[i - 1][j - 1] > 0.5 && dp[i][j] === dp[i - 1][j - 1] + 1) {
        alignments.unshift({ oldIdx: i - 1, newIdx: j - 1, similarity: simMatrix[i - 1][j - 1] });
        matchedOld.add(i - 1);
        matchedNew.add(j - 1);
        i--; j--;
      } else if (dp[i - 1][j] > dp[i][j - 1]) {
        i--;
      } else {
        j--;
      }
    }

    // Identify modifications (matched but not identical)
    for (const align of alignments) {
      const sim = Math.round(align.similarity * 1000) / 1000;
      if (sim < 1.0) {
        changes.push({
          type: "modified",
          oldIndex: align.oldIdx,
          newIndex: align.newIdx,
          similarity: sim,
          oldPreview: oldParas[align.oldIdx].slice(0, 120),
          newPreview: newParas[align.newIdx].slice(0, 120),
        });
      } else {
        changes.push({
          type: "unchanged",
          oldIndex: align.oldIdx,
          newIndex: align.newIdx,
        });
      }
    }

    // Detect moves: unmatched paragraphs with high similarity to another unmatched paragraph
    const unmatchedOld = [];
    const unmatchedNew = [];
    for (let k = 0; k < m; k++) if (!matchedOld.has(k)) unmatchedOld.push(k);
    for (let k = 0; k < n; k++) if (!matchedNew.has(k)) unmatchedNew.push(k);

    const moves = [];
    const movedOld = new Set();
    const movedNew = new Set();

    for (const oi of unmatchedOld) {
      let bestMatch = -1;
      let bestSim = 0.6; // threshold for move detection
      for (const ni of unmatchedNew) {
        if (movedNew.has(ni)) continue;
        const sim = paragraphSimilarity(oldParas[oi], newParas[ni]);
        if (sim > bestSim) {
          bestSim = sim;
          bestMatch = ni;
        }
      }
      if (bestMatch >= 0) {
        moves.push({
          type: "moved",
          oldIndex: oi,
          newIndex: bestMatch,
          similarity: Math.round(bestSim * 1000) / 1000,
          preview: oldParas[oi].slice(0, 120),
        });
        movedOld.add(oi);
        movedNew.add(bestMatch);
      }
    }

    // Remaining unmatched = deletions and additions
    const deletions = unmatchedOld
      .filter(k => !movedOld.has(k))
      .map(k => ({ type: "deleted", oldIndex: k, preview: oldParas[k].slice(0, 120) }));

    const additions = unmatchedNew
      .filter(k => !movedNew.has(k))
      .map(k => ({ type: "added", newIndex: k, preview: newParas[k].slice(0, 120) }));

    // Compute change significance score
    const totalParas = Math.max(m, n, 1);
    const modifiedCount = changes.filter(c => c.type === "modified").length;
    const unchangedCount = changes.filter(c => c.type === "unchanged").length;

    // Weight: deletions and additions are more significant than modifications
    const significanceScore = Math.min(100, Math.round(
      (deletions.length * 3 + additions.length * 3 + modifiedCount * 2 + moves.length * 1) / totalParas * 25
    ));

    // Word-level stats
    const oldWords = oldText.split(/\s+/).length;
    const newWords = newText.split(/\s+/).length;
    const wordDelta = newWords - oldWords;

    return {
      ok: true,
      result: {
        versions: {
          old: { title: oldDoc.title, version: oldDoc.version, paragraphs: m, wordCount: oldWords },
          new: { title: newDoc.title, version: newDoc.version, paragraphs: n, wordCount: newWords },
        },
        wordDelta,
        changeSignificance: significanceScore,
        significanceLabel: significanceScore >= 70 ? "major revision" : significanceScore >= 40 ? "moderate changes" : significanceScore >= 15 ? "minor edits" : "minimal changes",
        summary: {
          unchanged: unchangedCount,
          modified: modifiedCount,
          added: additions.length,
          deleted: deletions.length,
          moved: moves.length,
        },
        changes: [
          ...changes.filter(c => c.type !== "unchanged"),
          ...moves,
          ...deletions,
          ...additions,
        ],
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
};
  registerLensAction("docs", "versionDiff", versionDiffHandler);

  /**
   * docs-analyze — the Analysis tools bound to the workspace's real
   * documents (S-DOCS-1 / F3). The artifact-form handlers above compute
   * over artifact.data, but the workspace's documents are domain-state
   * pages (page-* macros) and nothing mints a 'document' artifact from
   * a page, so the panel's tools stayed dead over real documents. This
   * action synthesizes each handler's input from the page store and
   * delegates to the SAME handlers — one computation, two bindings.
   */
  registerLensAction("docs", "docs-analyze", (ctx, _a, params = {}) => {
    try {
      const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const pages = dcPages(s, dcActor(ctx));
      const page = pages.find((p) => p.id === params.pageId);
      if (!page) return { ok: false, error: "page not found" };
      const pageText = (pg) => (pg.blocks || []).map((b) => b.text || "").filter(Boolean).join("\n\n");
      const tool = params.tool;
      if (tool === "readabilityScore") {
        const r = readabilityScoreHandler(ctx, { data: { text: pageText(page) } }, {});
        if (r.ok) r.result = { ...r.result, page: { id: page.id, title: page.title } };
        return r;
      }
      if (tool === "crossReference") {
        const input = pages.map((p) => ({
          id: p.id, title: p.title,
          links: [...new Set((p.blocks || []).flatMap((b) => dcMentionTargets(b.text || "", pages)))].filter((id) => id !== p.id),
        }));
        const r = crossReferenceHandler(ctx, { data: { pages: input } }, {});
        if (r.ok) r.result = { ...r.result, page: { id: page.id, title: page.title } };
        return r;
      }
      if (tool === "versionDiff") {
        const snaps = dcSnapshotList(s, page.id);
        const fromSnap = params.fromSnapshotId ? snaps.find((x) => x.id === params.fromSnapshotId) : snaps[0];
        if (!fromSnap) {
          return { ok: true, result: { message: "No snapshots yet \u2014 save a version of this page first, then diff it against the current page.", page: { id: page.id, title: page.title } } };
        }
        const toSnap = params.toSnapshotId ? snaps.find((x) => x.id === params.toSnapshotId) : null;
        const oldVersion = { text: pageText(fromSnap), title: fromSnap.title, version: fromSnap.label };
        const newVersion = toSnap ? { text: pageText(toSnap), title: toSnap.title, version: toSnap.label } : { text: pageText(page), title: page.title, version: "current" };
        const r = versionDiffHandler(ctx, { data: { oldVersion, newVersion } }, {});
        if (r.ok) r.result = { ...r.result, page: { id: page.id, title: page.title }, from: oldVersion.version, to: newVersion.version };
        return r;
      }
      return { ok: false, error: "unknown tool" };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // ─── Notion-shape page/block document substrate (per-user, STATE) ────

  function getDocsState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.docsLens) STATE.docsLens = {};
    if (!(STATE.docsLens.pages instanceof Map)) STATE.docsLens.pages = new Map(); // userId -> Array<page>
    return STATE.docsLens;
  }
  function saveDocs() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const dcId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const dcNow = () => new Date().toISOString();
  const dcActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const dcClean = (v, max = 4000) => String(v == null ? "" : v).trim().slice(0, max);
  const dcPages = (s, userId) => { if (!s.pages.has(userId)) s.pages.set(userId, []); return s.pages.get(userId); };

  // ── Shared guards (AUDIT-1 pass 2): legacy macros and herb-* paths
  // operate on the same records, so restore/accept/delete rules live
  // once here and both surfaces call them. dcSnapshots/dcComments/
  // dcShares/dcPresence/herbDoc are function declarations below
  // (hoisted within this scope, resolved at call time).
  const dcSameWording = (title, blocks, otherTitle, otherBlocks) =>
    title === otherTitle && JSON.stringify(blocks) === JSON.stringify(otherBlocks);
  function dcApplyRestore(s, pages, page, snap) {
    // Title uniqueness first: restoring onto a taken title would break
    // [[Title]] resolution. Refuse before mutating anything.
    if (snap.title && pages.some((p) => p.id !== page.id
        && p.title.toLowerCase() === String(snap.title).toLowerCase())) {
      return { error: `A page titled “${snap.title}” already exists — restore refused, nothing was changed. Rename that page first.` };
    }
    const list = dcSnapshotList(s, page.id);
    // Already carrying the slip's exact wording: restoring again is a
    // no-op, not another identical Before-restore slip.
    if (dcSameWording(page.title, page.blocks, snap.title, snap.blocks)) {
      return { deduped: true, list };
    }
    // Keep the replaced wording unless the latest slip already holds it.
    const latest = list[0];
    if (!(latest && dcSameWording(page.title, page.blocks, latest.title, latest.blocks))) {
      list.unshift({
        id: dcId("snap"), pageId: page.id, label: "Before restore",
        title: page.title, icon: page.icon,
        blocks: JSON.parse(JSON.stringify(page.blocks)),
        wordCount: dcPageWordCount(page), blockCount: page.blocks.length,
        createdAt: dcNow(),
      });
      if (list.length > 50) list.length = 50;
    }
    page.title = snap.title;
    page.icon = snap.icon;
    page.blocks = JSON.parse(JSON.stringify(snap.blocks));
    page.updatedAt = dcNow();
    return { deduped: false, list };
  }
  function dcAcceptSuggestion(page, comment) {
    if (comment.kind !== "suggestion") return { error: "not a suggestion" };
    if (comment.acceptedAt) return { deduped: true };
    if (comment.resolved) return { error: "Suggestion already resolved without accepting — reopen it before accepting." };
    if (!String(comment.suggestedText || "").trim()) {
      return { error: "Suggestion has no replacement text — accepting it would blank the block, so nothing was changed." };
    }
    const block = page.blocks.find((b) => b.id === comment.blockId);
    if (!block) return { error: "target block no longer exists" };
    block.text = comment.suggestedText;
    comment.resolved = true;
    comment.acceptedAt = dcNow();
    page.updatedAt = dcNow();
    return { block };
  }
  function dcDeletePageRecords(s, userId, toDelete) {
    // No orphans: slips/comments/share/presence/filing die with the
    // page; filed captures return to the inbox instead of pointing
    // at a deleted page forever.
    const doc = herbDoc(s, userId);
    let capturesReturned = 0;
    for (const c of doc.captures) {
      if (c.filedPageId && toDelete.has(c.filedPageId)) {
        c.status = "inbox"; c.filedPageId = null; c.blockId = null; capturesReturned++;
      }
    }
    for (const id of toDelete) {
      delete doc.pageSpace[id];
      dcSnapshots(s).delete(id);
      dcComments(s).delete(id);
      dcShares(s).delete(id);
      dcPresence(s).delete(id);
    }
    return capturesReturned;
  }
  function dcDescendantIds(pages, rootId) {
    const toDelete = new Set([rootId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of pages) {
        if (p.parentId && toDelete.has(p.parentId) && !toDelete.has(p.id)) { toDelete.add(p.id); grew = true; }
      }
    }
    return toDelete;
  }

  const BLOCK_TYPES = [
    "paragraph", "heading1", "heading2", "heading3",
    "bulleted_list", "numbered_list", "todo", "code", "quote", "callout", "divider",
    // Rich block types (Notion parity)
    "toggle", "table", "embed",
  ];
  // Block types whose `data` field carries structured payload beyond `text`.
  const CODE_LANGUAGES = [
    "plain", "javascript", "typescript", "python", "rust", "go",
    "json", "sql", "bash", "html", "css", "markdown", "yaml",
  ];
  const CALLOUT_TONES = ["info", "warning", "success", "danger", "note"];

  // Normalise a block's structured `data` payload per type. Returns a
  // plain object; only the keys relevant to the block type are kept.
  function dcBlockData(type, raw = {}) {
    const data = {};
    if (type === "code") {
      data.language = CODE_LANGUAGES.includes(raw.language) ? raw.language : "plain";
    } else if (type === "callout") {
      data.tone = CALLOUT_TONES.includes(raw.tone) ? raw.tone : "info";
      data.emoji = dcClean(raw.emoji, 8) || "💡";
    } else if (type === "toggle") {
      data.open = raw.open === true;
    } else if (type === "embed") {
      data.url = dcClean(raw.url, 600);
      data.kind = ["link", "video", "image"].includes(raw.kind) ? raw.kind : "link";
    } else if (type === "table") {
      // rows: Array<Array<string>>; first row treated as header.
      const rows = Array.isArray(raw.rows) ? raw.rows : [["", ""], ["", ""]];
      data.rows = rows.slice(0, 50).map((r) =>
        (Array.isArray(r) ? r : []).slice(0, 12).map((c) => dcClean(c, 400)));
    }
    return data;
  }

  registerLensAction("docs", "page-create", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const pages = dcPages(s, userId);
    const parentId = params.parentId && pages.some((p) => p.id === params.parentId) ? params.parentId : null;
    // Title integrity (F13): an explicit title must not collide with
    // another of the actor's pages \u2014 [[title]] links resolve by title,
    // so duplicates make the lens's own linking ambiguous. The
    // "Untitled" placeholder default stays exempt (the create flow
    // depends on it).
    const wantedTitle = dcClean(params.title, 200);
    if (wantedTitle && pages.some((p) => p.title.toLowerCase() === wantedTitle.toLowerCase())) {
      return { ok: false, error: `A page titled \u201c${wantedTitle}\u201d already exists.` };
    }
    const page = {
      id: dcId("pg"),
      title: wantedTitle || "Untitled",
      icon: dcClean(params.icon, 8) || "📄",
      parentId,
      blocks: [],
      createdAt: dcNow(),
      updatedAt: dcNow(),
      ...sourceOf(params.source),
    };
    pages.push(page);
    saveDocs();
    return { ok: true, result: { page } };
  });

  registerLensAction("docs", "page-list", (ctx, _a, _params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pages = dcPages(s, dcActor(ctx)).map((p) => ({
      id: p.id, title: p.title, icon: p.icon, parentId: p.parentId,
      blockCount: p.blocks.length, updatedAt: p.updatedAt,
    }));
    return { ok: true, result: { pages, count: pages.length } };
  });

  registerLensAction("docs", "page-detail", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.id);
    if (!page) return { ok: false, error: "page not found" };
    return { ok: true, result: { page } };
  });

  registerLensAction("docs", "page-update", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.id);
    if (!page) return { ok: false, error: "page not found" };
    if (params.title != null) {
      const wanted = dcClean(params.title, 200);
      if (wanted && wanted.toLowerCase() !== page.title.toLowerCase()
          && dcPages(s, dcActor(ctx)).some((p) => p.id !== page.id && p.title.toLowerCase() === wanted.toLowerCase())) {
        return { ok: false, error: `A page titled \u201c${wanted}\u201d already exists.` };
      }
      page.title = wanted || page.title;
    }
    if (params.icon != null) page.icon = dcClean(params.icon, 8) || page.icon;
    page.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { page } };
  });

  registerLensAction("docs", "page-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const pages = dcPages(s, userId);
    if (!pages.some((p) => p.id === params.id)) return { ok: false, error: "page not found" };
    const toDelete = dcDescendantIds(pages, params.id);
    s.pages.set(userId, pages.filter((p) => !toDelete.has(p.id)));
    const capturesReturned = dcDeletePageRecords(s, userId, toDelete);
    saveDocs();
    return { ok: true, result: { deleted: [...toDelete], capturesReturned } };
  });

  registerLensAction("docs", "page-move", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pages = dcPages(s, dcActor(ctx));
    const page = pages.find((p) => p.id === params.id);
    if (!page) return { ok: false, error: "page not found" };
    const parentId = params.parentId || null;
    if (parentId === page.id) return { ok: false, error: "a page cannot be its own parent" };
    if (parentId && !pages.some((p) => p.id === parentId)) return { ok: false, error: "parent page not found" };
    let cursor = parentId;
    while (cursor) {
      if (cursor === page.id) return { ok: false, error: "That parent is inside this page — move refused, tree unchanged." };
      cursor = pages.find((p) => p.id === cursor)?.parentId || null;
    }
    page.parentId = parentId;
    page.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { page } };
  });

  registerLensAction("docs", "block-add", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const type = BLOCK_TYPES.includes(params.type) ? params.type : "paragraph";
    const block = {
      id: dcId("bl"),
      type,
      text: type === "divider" ? "" : dcClean(params.text, 8000),
      checked: type === "todo" ? params.checked === true : false,
      data: dcBlockData(type, params.data || {}),
      createdAt: dcNow(),
    };
    const afterIdx = params.afterId ? page.blocks.findIndex((b) => b.id === params.afterId) : -1;
    if (afterIdx >= 0) page.blocks.splice(afterIdx + 1, 0, block);
    else page.blocks.push(block);
    page.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { block, blockCount: page.blocks.length } };
  });

  registerLensAction("docs", "block-update", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const block = page.blocks.find((b) => b.id === params.blockId);
    if (!block) return { ok: false, error: "block not found" };
    if (params.text != null) block.text = dcClean(params.text, 8000);
    if (params.type != null && BLOCK_TYPES.includes(params.type)) {
      block.type = params.type;
      block.data = dcBlockData(block.type, params.data || block.data || {});
    }
    if (params.checked != null) block.checked = params.checked === true;
    if (params.data != null) block.data = dcBlockData(block.type, params.data);
    page.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { block } };
  });

  registerLensAction("docs", "block-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const i = page.blocks.findIndex((b) => b.id === params.blockId);
    if (i < 0) return { ok: false, error: "block not found" };
    page.blocks.splice(i, 1);
    page.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { deleted: params.blockId, blockCount: page.blocks.length } };
  });

  registerLensAction("docs", "block-reorder", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const i = page.blocks.findIndex((b) => b.id === params.blockId);
    if (i < 0) return { ok: false, error: "block not found" };
    const j = Math.max(0, Math.min(page.blocks.length - 1, i + (params.direction === "down" ? 1 : -1)));
    if (i !== j) {
      const [m] = page.blocks.splice(i, 1);
      page.blocks.splice(j, 0, m);
      page.updatedAt = dcNow();
      saveDocs();
    }
    return { ok: true, result: { order: page.blocks.map((b) => b.id) } };
  });

  registerLensAction("docs", "docs-search", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const q = dcClean(params.query, 100).toLowerCase();
    if (!q) return { ok: false, error: "query required" };
    const results = [];
    for (const p of dcPages(s, dcActor(ctx))) {
      const titleHit = p.title.toLowerCase().includes(q);
      const blockHit = p.blocks.find((b) => b.text.toLowerCase().includes(q));
      if (titleHit || blockHit) {
        results.push({
          id: p.id, kind: "page", title: p.title, icon: p.icon,
          snippet: blockHit ? blockHit.text.slice(0, 160) : "",
          matchedIn: titleHit ? "title" : "content",
        });
      }
    }
    // FIX-docs-004 (coverage leg): workspace search covered pages only,
    // so a database whose name/columns/cells matched never appeared even
    // though the expected shape is "matching pages AND databases".
    for (const d of dcDatabases(s, dcActor(ctx))) {
      const nameHit = String(d.name || "").toLowerCase().includes(q);
      const colHit = (d.columns || []).find((c) => String(c.name || "").toLowerCase().includes(q));
      let cellHit = null;
      if (!nameHit && !colHit) {
        for (const row of d.rows || []) {
          const v = Object.values(row.cells || {}).find((x) => typeof x === "string" && x.toLowerCase().includes(q));
          if (v) { cellHit = v; break; }
        }
      }
      if (nameHit || colHit || cellHit) {
        results.push({
          id: d.id, kind: "database", title: d.name, icon: "🗄",
          snippet: cellHit ? cellHit.slice(0, 160) : (colHit ? `Column: ${colHit.name}` : ""),
          matchedIn: nameHit ? "title" : (colHit ? "column" : "content"),
        });
      }
    }
    return { ok: true, result: { results, count: results.length } };
  });

  registerLensAction("docs", "docs-dashboard", (ctx, _a, _params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pages = dcPages(s, dcActor(ctx));
    const totalBlocks = pages.reduce((n, p) => n + p.blocks.length, 0);
    const todos = pages.flatMap((p) => p.blocks.filter((b) => b.type === "todo"));
    const words = pages.reduce((n, p) => n + p.blocks.reduce((w, b) => w + b.text.split(/\s+/).filter(Boolean).length, 0), 0);
    return {
      ok: true,
      result: {
        pages: pages.length,
        topLevelPages: pages.filter((p) => !p.parentId).length,
        totalBlocks,
        words,
        openTodos: todos.filter((t) => !t.checked).length,
        doneTodos: todos.filter((t) => t.checked).length,
      },
    };
  });

  // ─── Page version history + restore ──────────────────────────────────
  // Snapshots are stored per page in a Map: pageId -> Array<snapshot>.
  function dcSnapshots(s) {
    if (!(s.snapshots instanceof Map)) s.snapshots = new Map();
    return s.snapshots;
  }
  function dcSnapshotList(s, pageId) {
    const m = dcSnapshots(s);
    if (!m.has(pageId)) m.set(pageId, []);
    return m.get(pageId);
  }
  function dcPageWordCount(page) {
    return page.blocks.reduce(
      (w, b) => w + String(b.text || "").split(/\s+/).filter(Boolean).length, 0);
  }

  registerLensAction("docs", "version-snapshot", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const list = dcSnapshotList(s, page.id);
    const latestSnap = list[0];
    if (latestSnap && dcSameWording(page.title, page.blocks, latestSnap.title, latestSnap.blocks)) {
      return { ok: true, result: { snapshotId: latestSnap.id, count: list.length, deduped: true } };
    }
    const snapshot = {
      id: dcId("snap"),
      pageId: page.id,
      label: dcClean(params.label, 120) || `Snapshot ${list.length + 1}`,
      title: page.title,
      icon: page.icon,
      blocks: JSON.parse(JSON.stringify(page.blocks)),
      wordCount: dcPageWordCount(page),
      blockCount: page.blocks.length,
      createdAt: dcNow(),
    };
    list.unshift(snapshot);
    // Cap at 50 snapshots per page.
    if (list.length > 50) list.length = 50;
    saveDocs();
    return { ok: true, result: { snapshotId: snapshot.id, count: list.length } };
  });

  registerLensAction("docs", "version-list", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const list = dcSnapshotList(s, page.id).map((sn) => ({
      id: sn.id, label: sn.label, title: sn.title, icon: sn.icon,
      wordCount: sn.wordCount, blockCount: sn.blockCount, createdAt: sn.createdAt,
    }));
    return { ok: true, result: { snapshots: list, count: list.length } };
  });

  registerLensAction("docs", "version-restore", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const snap = dcSnapshotList(s, page.id).find((sn) => sn.id === params.snapshotId);
    if (!snap) return { ok: false, error: "snapshot not found" };
    // Shared restore guard: title collision refused, repeated restore
    // deduped, replaced wording kept as a Before restore slip.
    const applied = dcApplyRestore(s, dcPages(s, dcActor(ctx)), page, snap);
    if (applied.error) return { ok: false, error: applied.error };
    saveDocs();
    return { ok: true, result: { page, deduped: applied.deduped } };
  });

  // ─── Inline comments + suggestions on a block ────────────────────────
  function dcComments(s) {
    if (!(s.comments instanceof Map)) s.comments = new Map();
    return s.comments;
  }
  function dcCommentList(s, pageId) {
    const m = dcComments(s);
    if (!m.has(pageId)) m.set(pageId, []);
    return m.get(pageId);
  }

  registerLensAction("docs", "comment-add", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const page = dcPages(s, userId).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const text = dcClean(params.text, 2000);
    if (!text) return { ok: false, error: "comment text required" };
    const kind = params.kind === "suggestion" ? "suggestion" : "comment";
    if (kind === "suggestion" && (typeof params.suggestedText !== "string" || !params.suggestedText.trim())) {
      return { ok: false, error: "A suggestion needs replacement text — an empty suggestion would blank the block." };
    }
    let blockId = null;
    if (params.blockId) {
      const blocks = Array.isArray(page.blocks) ? page.blocks : [];
      if (!blocks.some((b) => b.id === params.blockId)) return { ok: false, error: "block not found" };
      blockId = params.blockId;
    }
    const comment = {
      id: dcId("cm"),
      pageId: page.id,
      blockId,
      author: userId,
      kind,
      text,
      // For suggestions: the proposed replacement text for the block.
      suggestedText: kind === "suggestion" ? dcClean(params.suggestedText, 8000) : "",
      resolved: false,
      createdAt: dcNow(),
    };
    dcCommentList(s, page.id).push(comment);
    saveDocs();
    return { ok: true, result: { comment } };
  });

  registerLensAction("docs", "comment-list", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    let list = dcCommentList(s, page.id);
    if (params.blockId) list = list.filter((c) => c.blockId === params.blockId);
    if (params.openOnly === true) list = list.filter((c) => !c.resolved);
    return {
      ok: true,
      result: {
        comments: list,
        count: list.length,
        openCount: dcCommentList(s, page.id).filter((c) => !c.resolved).length,
      },
    };
  });

  registerLensAction("docs", "comment-resolve", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const comment = dcCommentList(s, page.id).find((c) => c.id === params.commentId);
    if (!comment) return { ok: false, error: "comment not found" };
    const wantResolved = params.resolved !== false;
    if (comment.resolved === wantResolved && (wantResolved || !comment.acceptedAt)) {
      return { ok: true, unchanged: true, result: { comment } };
    }
    comment.resolved = wantResolved;
    // Reopening an accepted suggestion makes it open and acceptable
    // again — acceptedAt must not leave it open-but-deduped forever.
    if (!wantResolved) delete comment.acceptedAt;
    saveDocs();
    return { ok: true, result: { comment } };
  });

  registerLensAction("docs", "comment-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const list = dcCommentList(s, page.id);
    const i = list.findIndex((c) => c.id === params.commentId);
    if (i < 0) return { ok: false, error: "comment not found" };
    list.splice(i, 1);
    saveDocs();
    return { ok: true, result: { deleted: params.commentId } };
  });

  registerLensAction("docs", "suggestion-accept", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const comment = dcCommentList(s, page.id).find((c) => c.id === params.commentId);
    if (!comment) return { ok: false, error: "comment not found" };
    const applied = dcAcceptSuggestion(page, comment);
    if (applied.error) return { ok: false, error: applied.error };
    saveDocs();
    if (applied.deduped) return { ok: true, result: { comment, deduped: true } };
    return { ok: true, result: { block: applied.block, comment } };
  });

  // ─── Real-time multi-cursor collaborative editing (presence) ─────────
  // Presence is ephemeral; stored on the per-user docs state keyed by page.
  function dcPresence(s) {
    if (!(s.presence instanceof Map)) s.presence = new Map();
    return s.presence;
  }
  const PRESENCE_TTL_MS = 30000;
  const PRESENCE_COLORS = ["#22d3ee", "#a78bfa", "#34d399", "#fbbf24", "#f87171", "#60a5fa"];

  registerLensAction("docs", "presence-ping", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    if (!params.pageId) return { ok: false, error: "pageId required" };
    const m = dcPresence(s);
    if (!m.has(params.pageId)) m.set(params.pageId, []);
    const list = m.get(params.pageId);
    const sessionId = dcClean(params.sessionId, 60) || userId;
    let entry = list.find((e) => e.sessionId === sessionId);
    if (!entry) {
      entry = {
        sessionId,
        userId,
        name: dcClean(params.name, 60) || userId,
        color: PRESENCE_COLORS[list.length % PRESENCE_COLORS.length],
      };
      list.push(entry);
    }
    entry.blockId = params.blockId ? dcClean(params.blockId, 60) : null;
    entry.cursorOffset = Number.isFinite(params.cursorOffset)
      ? Math.max(0, Math.floor(params.cursorOffset)) : 0;
    entry.lastSeen = Date.now();
    return { ok: true, result: { sessionId, color: entry.color } };
  });

  registerLensAction("docs", "presence-list", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!params.pageId) return { ok: false, error: "pageId required" };
    const m = dcPresence(s);
    const now = Date.now();
    const fresh = (m.get(params.pageId) || []).filter((e) => now - e.lastSeen < PRESENCE_TTL_MS);
    m.set(params.pageId, fresh);
    const selfSession = dcClean(params.sessionId, 60);
    return {
      ok: true,
      result: {
        cursors: fresh
          .filter((e) => e.sessionId !== selfSession)
          .map((e) => ({
            sessionId: e.sessionId, name: e.name, color: e.color,
            blockId: e.blockId, cursorOffset: e.cursorOffset,
          })),
        activeCount: fresh.length,
      },
    };
  });

  registerLensAction("docs", "presence-leave", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!params.pageId) return { ok: false, error: "pageId required" };
    const m = dcPresence(s);
    const list = m.get(params.pageId) || [];
    m.set(params.pageId, list.filter((e) => e.sessionId !== params.sessionId));
    return { ok: true, result: { left: params.sessionId || null } };
  });

  // ─── Database / table views (Notion-style structured pages) ──────────
  function dcDatabases(s, userId) {
    if (!(s.databases instanceof Map)) s.databases = new Map();
    if (!s.databases.has(userId)) s.databases.set(userId, []);
    return s.databases.get(userId);
  }
  const DB_COLUMN_TYPES = ["text", "number", "select", "checkbox", "date"];

  registerLensAction("docs", "db-create", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = dcDatabases(s, dcActor(ctx));
    const cols = Array.isArray(params.columns) && params.columns.length
      ? params.columns
      : [{ name: "Name", type: "text" }, { name: "Status", type: "select" }];
    const db = {
      id: dcId("db"),
      name: dcClean(params.name, 160) || "Untitled database",
      columns: cols.slice(0, 20).map((c) => ({
        id: dcId("col"),
        name: dcClean(c.name, 80) || "Column",
        type: DB_COLUMN_TYPES.includes(c.type) ? c.type : "text",
        options: Array.isArray(c.options)
          ? c.options.slice(0, 30).map((o) => dcClean(o, 60)).filter(Boolean) : [],
      })),
      rows: [],
      createdAt: dcNow(),
      updatedAt: dcNow(),
    };
    list.push(db);
    saveDocs();
    return { ok: true, result: { database: db } };
  });

  registerLensAction("docs", "db-list", (ctx, _a, _params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = dcDatabases(s, dcActor(ctx)).map((d) => ({
      id: d.id, name: d.name, columnCount: d.columns.length,
      rowCount: d.rows.length, updatedAt: d.updatedAt,
    }));
    return { ok: true, result: { databases: list, count: list.length } };
  });

  registerLensAction("docs", "db-detail", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    return { ok: true, result: { database: db } };
  });

  registerLensAction("docs", "db-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const list = dcDatabases(s, userId);
    const i = list.findIndex((d) => d.id === params.id);
    if (i < 0) return { ok: false, error: "database not found" };
    list.splice(i, 1);
    saveDocs();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("docs", "db-column-add", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    if (db.columns.length >= 20) return { ok: false, error: "column limit reached" };
    const col = {
      id: dcId("col"),
      name: dcClean(params.name, 80) || "Column",
      type: DB_COLUMN_TYPES.includes(params.type) ? params.type : "text",
      options: Array.isArray(params.options)
        ? params.options.slice(0, 30).map((o) => dcClean(o, 60)).filter(Boolean) : [],
    };
    db.columns.push(col);
    db.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { column: col } };
  });

  registerLensAction("docs", "db-row-add", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    if (db.rows.length >= 1000) return { ok: false, error: "row limit reached" };
    const cells = {};
    const incoming = params.cells && typeof params.cells === "object" ? params.cells : {};
    for (const col of db.columns) {
      if (col.type === "number") {
        const badCell = docsNumberCellError(col, incoming[col.id]);
        if (badCell) return badCell;
      }
    }
    for (const col of db.columns) {
      const v = incoming[col.id];
      if (col.type === "number") cells[col.id] = Number.isFinite(Number(v)) ? Number(v) : 0;
      else if (col.type === "checkbox") cells[col.id] = v === true;
      else cells[col.id] = dcClean(v, 1000);
    }
    const row = { id: dcId("row"), cells, createdAt: dcNow() };
    db.rows.push(row);
    db.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { row } };
  });

  registerLensAction("docs", "db-row-update", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    const row = db.rows.find((r) => r.id === params.rowId);
    if (!row) return { ok: false, error: "row not found" };
    const incoming = params.cells && typeof params.cells === "object" ? params.cells : {};
    for (const col of db.columns) {
      if (!(col.id in incoming) || col.type !== "number") continue;
      const badCell = docsNumberCellError(col, incoming[col.id]);
      if (badCell) return badCell;
    }
    for (const col of db.columns) {
      if (!(col.id in incoming)) continue;
      const v = incoming[col.id];
      if (col.type === "number") row.cells[col.id] = Number.isFinite(Number(v)) ? Number(v) : 0;
      else if (col.type === "checkbox") row.cells[col.id] = v === true;
      else row.cells[col.id] = dcClean(v, 1000);
    }
    db.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { row } };
  });

  registerLensAction("docs", "db-row-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    const i = db.rows.findIndex((r) => r.id === params.rowId);
    if (i < 0) return { ok: false, error: "row not found" };
    db.rows.splice(i, 1);
    db.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { deleted: params.rowId } };
  });

  // ─── Templates gallery ───────────────────────────────────────────────
  // Built-in templates: deterministic block structures, no demo data —
  // these are scaffolds with empty/placeholder content the user fills in.
  const PAGE_TEMPLATES = [
    {
      id: "blank", name: "Blank page", icon: "📄",
      description: "An empty page.", blocks: [],
    },
    {
      id: "meeting-notes", name: "Meeting notes", icon: "📝",
      description: "Agenda, attendees, action items.",
      blocks: [
        { type: "heading2", text: "Attendees" },
        { type: "bulleted_list", text: "" },
        { type: "heading2", text: "Agenda" },
        { type: "numbered_list", text: "" },
        { type: "heading2", text: "Decisions" },
        { type: "callout", text: "", data: { tone: "info", emoji: "✅" } },
        { type: "heading2", text: "Action items" },
        { type: "todo", text: "" },
      ],
    },
    {
      id: "project-plan", name: "Project plan", icon: "🎯",
      description: "Goal, milestones, risks.",
      blocks: [
        { type: "heading1", text: "Project plan" },
        { type: "heading2", text: "Goal" },
        { type: "paragraph", text: "" },
        { type: "heading2", text: "Milestones" },
        { type: "table", text: "", data: { rows: [["Milestone", "Owner", "Due"], ["", "", ""]] } },
        { type: "heading2", text: "Risks" },
        { type: "callout", text: "", data: { tone: "warning", emoji: "⚠️" } },
      ],
    },
    {
      id: "engineering-spec", name: "Engineering spec", icon: "⚙️",
      description: "Context, design, alternatives.",
      blocks: [
        { type: "heading1", text: "Spec" },
        { type: "heading2", text: "Context" },
        { type: "paragraph", text: "" },
        { type: "heading2", text: "Proposed design" },
        { type: "paragraph", text: "" },
        { type: "code", text: "", data: { language: "javascript" } },
        { type: "heading2", text: "Alternatives considered" },
        { type: "toggle", text: "Alternative A", data: { open: false } },
        { type: "heading2", text: "Open questions" },
        { type: "todo", text: "" },
      ],
    },
    {
      id: "knowledge-base", name: "Knowledge base article", icon: "📚",
      description: "Summary, steps, references.",
      blocks: [
        { type: "heading1", text: "Article title" },
        { type: "quote", text: "" },
        { type: "heading2", text: "Steps" },
        { type: "numbered_list", text: "" },
        { type: "heading2", text: "References" },
        { type: "embed", text: "", data: { kind: "link", url: "" } },
      ],
    },
  ];

  registerLensAction("docs", "template-list", (_ctx, _a, _params = {}) => {
    return {
      ok: true,
      result: {
        templates: PAGE_TEMPLATES.map((t) => ({
          id: t.id, name: t.name, icon: t.icon,
          description: t.description, blockCount: t.blocks.length,
        })),
        count: PAGE_TEMPLATES.length,
      },
    };
  });

  registerLensAction("docs", "template-apply", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const tpl = PAGE_TEMPLATES.find((t) => t.id === params.templateId);
    if (!tpl) return { ok: false, error: "template not found" };
    const userId = dcActor(ctx);
    const pages = dcPages(s, userId);
    const parentId = params.parentId && pages.some((p) => p.id === params.parentId)
      ? params.parentId : null;
    const page = {
      id: dcId("pg"),
      title: dcClean(params.title, 200) || tpl.name,
      icon: tpl.icon,
      parentId,
      blocks: tpl.blocks.map((b) => ({
        id: dcId("bl"),
        type: BLOCK_TYPES.includes(b.type) ? b.type : "paragraph",
        text: b.type === "divider" ? "" : dcClean(b.text, 8000),
        checked: false,
        data: dcBlockData(b.type, b.data || {}),
        createdAt: dcNow(),
      })),
      createdAt: dcNow(),
      updatedAt: dcNow(),
    };
    pages.push(page);
    saveDocs();
    return { ok: true, result: { page } };
  });

  // ─── Backlinks / mentions graph ──────────────────────────────────────
  // A page "mentions" another when a block's text contains [[Title]] or
  // [[pageId]]. backlinks resolves those mentions into a graph.
  function dcMentionTargets(text, pages) {
    const out = [];
    const re = /\[\[([^\]]{1,200})\]\]/g;
    let mm;
    while ((mm = re.exec(text)) !== null) {
      const token = mm[1].trim();
      if (!token) continue;
      const byId = pages.find((p) => p.id === token);
      const byTitle = pages.find(
        (p) => p.title.toLowerCase() === token.toLowerCase());
      if (byId) out.push(byId.id);
      else if (byTitle) out.push(byTitle.id);
    }
    return out;
  }

  registerLensAction("docs", "backlinks", (ctx, _a, params = {}) => {
  try {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pages = dcPages(s, dcActor(ctx));
    const target = pages.find((p) => p.id === params.pageId);
    if (!target) return { ok: false, error: "page not found" };
    const incoming = [];
    for (const p of pages) {
      if (p.id === target.id) continue;
      const mentionedBlocks = [];
      for (const b of p.blocks) {
        const targets = dcMentionTargets(b.text || "", pages);
        if (targets.includes(target.id)) {
          mentionedBlocks.push({ blockId: b.id, snippet: b.text.slice(0, 160) });
        }
      }
      if (mentionedBlocks.length) {
        incoming.push({
          id: p.id, title: p.title, icon: p.icon, mentions: mentionedBlocks,
        });
      }
    }
    const outgoing = [];
    const seen = new Set();
    for (const b of target.blocks) {
      for (const tid of dcMentionTargets(b.text || "", pages)) {
        if (seen.has(tid) || tid === target.id) continue;
        seen.add(tid);
        const tp = pages.find((p) => p.id === tid);
        if (tp) outgoing.push({ id: tp.id, title: tp.title, icon: tp.icon });
      }
    }
    return {
      ok: true,
      result: {
        page: { id: target.id, title: target.title, icon: target.icon },
        backlinks: incoming,
        outgoingLinks: outgoing,
        backlinkCount: incoming.length,
        outgoingCount: outgoing.length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("docs", "mentions-graph", (ctx, _a, _params = {}) => {
  try {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pages = dcPages(s, dcActor(ctx));
    const nodes = pages.map((p) => ({ id: p.id, title: p.title, icon: p.icon }));
    const edges = [];
    for (const p of pages) {
      const seen = new Set();
      for (const b of p.blocks) {
        for (const tid of dcMentionTargets(b.text || "", pages)) {
          if (tid === p.id || seen.has(tid)) continue;
          seen.add(tid);
          edges.push({ from: p.id, to: tid });
        }
      }
    }
    const inDegree = {};
    for (const e of edges) inDegree[e.to] = (inDegree[e.to] || 0) + 1;
    const mostLinked = nodes
      .map((nd) => ({ ...nd, backlinks: inDegree[nd.id] || 0 }))
      .sort((a, b) => b.backlinks - a.backlinks)
      .slice(0, 10);
    return {
      ok: true,
      result: { nodes, edges, edgeCount: edges.length, mostLinked },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── Share / permission controls per page ────────────────────────────
  function dcShares(s) {
    if (!(s.shares instanceof Map)) s.shares = new Map();
    return s.shares;
  }

  registerLensAction("docs", "share-set", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    if (params.visibility != null && !["private", "link", "public"].includes(params.visibility)) {
      return { ok: false, error: "Visibility must be private, link or public." };
    }
    if (params.role != null && !["view", "edit"].includes(params.role)) {
      return { ok: false, error: "Share role must be view or edit." };
    }
    const m = dcShares(s);
    const visibility = params.visibility || "private";
    const role = params.role || "view";
    let share = m.get(page.id);
    if (!share || visibility === "private") {
      share = {
        pageId: page.id,
        visibility,
        role,
        token: visibility === "private" ? null : (m.get(page.id)?.token || newShareToken("shr")),
        invites: m.get(page.id)?.invites || [],
        updatedAt: dcNow(),
      };
    } else {
      share.visibility = visibility;
      share.role = role;
      if (!share.token) share.token = newShareToken("shr");
      share.updatedAt = dcNow();
    }
    m.set(page.id, share);
    saveDocs();
    return {
      ok: true,
      result: {
        share,
        shareUrl: share.visibility === "private" ? null : `/shared/docs/${share.token}`,
      },
    };
  });

  registerLensAction("docs", "share-get", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const share = dcShares(s).get(page.id) || {
      pageId: page.id, visibility: "private", role: "view",
      token: null, invites: [], updatedAt: null,
    };
    // Reissue a legacy short token (refused publicly) as a strong one.
    if (share.token && !isStrongShareToken(share.token, "shr")) {
      share.token = newShareToken("shr");
      share.updatedAt = new Date().toISOString();
      saveDocs();
    }
    return {
      ok: true,
      result: {
        share,
        shareUrl: share.visibility === "private" || !share.token
          ? null : `/shared/docs/${share.token}`,
      },
    };
  });

  // Anonymous read of one shared page by its unguessable token. Read-only
  // even when the owner chose role "edit": there is no public write path, so
  // the link never grants editing and the response says so.
  registerLensAction("docs", "share-public", (_ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const token = String(params.token || "");
    if (token.length < 8) return { ok: false, error: "share not found" };
    let share = null;
    for (const sh of dcShares(s).values()) {
      if (sh.token === token && sh.visibility !== "private") { share = sh; break; }
    }
    if (!share) return { ok: false, error: "share not found" };
    for (const pages of s.pages.values()) {
      const page = (pages || []).find((p) => p.id === share.pageId);
      if (!page) continue;
      return {
        ok: true,
        result: {
          kind: "docs",
          title: page.title,
          icon: page.icon,
          updatedAt: page.updatedAt,
          readOnly: true,
          blocks: (page.blocks || []).map((b) => ({
            type: b.type, text: b.text, checked: b.checked === true,
            rows: Array.isArray(b.data?.rows) ? b.data.rows : undefined,
          })),
        },
      };
    }
    return { ok: false, error: "share not found" };
  });

  registerLensAction("docs", "share-invite", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const invitee = dcClean(params.invitee, 120);
    if (!invitee) return { ok: false, error: "invitee required" };
    if (params.role != null && !["view", "edit"].includes(params.role)) {
      return { ok: false, error: "Invite role must be view or edit." };
    }
    const m = dcShares(s);
    let share = m.get(page.id);
    if (!share) {
      share = {
        pageId: page.id, visibility: "private", role: "view",
        token: null, invites: [], updatedAt: dcNow(),
      };
      m.set(page.id, share);
    }
    const role = params.role || "view";
    const existing = share.invites.find((iv) => iv.invitee === invitee);
    if (existing) existing.role = role;
    else share.invites.push({ id: dcId("inv"), invitee, role, invitedAt: dcNow(), accessGranted: false });
    share.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { invites: share.invites,
      note: "Collaborator list only: invitees are not notified and gain no access. Share the public link for others to read this page." } };
  });

  registerLensAction("docs", "share-revoke", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const share = dcShares(s).get(page.id);
    if (!share) return { ok: false, error: "no share settings" };
    const before = share.invites.length;
    share.invites = share.invites.filter((iv) => iv.id !== params.inviteId);
    if (share.invites.length === before) return { ok: false, error: "invite not found" };
    share.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { invites: share.invites } };
  });
  // ─── Docs Herbarium (approved look, maintainer 2026-12-22) ───────────────
  // Spaces · Pages · Databases · Captures · Shared over the existing
  // page/block/database/version/comment/share substrate. Signature:
  // a version slip pastes only on a server-confirmed snapshot; a loan
  // tag appears only from real share state. Explicit save only — no
  // autosave claim. Share links are read-only even when role says
  // edit; invites are a list that grants and notifies nothing.
  function herbDoc(s, userId) {
    if (!(s.herbarium instanceof Map)) s.herbarium = new Map();
    if (!s.herbarium.has(userId)) {
      s.herbarium.set(userId, { spaces: [], pageSpace: {}, captures: [], calendarLinks: {} });
    }
    const doc = s.herbarium.get(userId);
    if (!Array.isArray(doc.spaces)) doc.spaces = [];
    if (!doc.pageSpace || typeof doc.pageSpace !== "object") doc.pageSpace = {};
    if (!Array.isArray(doc.captures)) doc.captures = [];
    if (!doc.calendarLinks || typeof doc.calendarLinks !== "object") doc.calendarLinks = {};
    return doc;
  }
  const herbDateOk = (d) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ""))) return false;
    const dt = new Date(`${d}T12:00:00Z`);
    return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === d;
  };
  const herbUrlOk = (u) => /^https?:\/\/[^\s]+$/i.test(String(u || ""));
  function herbShareRaw(s, pageId) {
    return dcShares(s).get(pageId) || { pageId, visibility: "private", role: "view", token: null, invites: [] };
  }
  function herbShareView(s, pageId) {
    const share = herbShareRaw(s, pageId);
    const invites = Array.isArray(share.invites) ? share.invites : [];
    const shared = share.visibility !== "private" && !!share.token;
    return {
      visibility: share.visibility || "private",
      role: share.role || "view",
      shareUrl: shared ? `/shared/docs/${share.token}` : null,
      loanTag: shared ? "Loaned by link — view only" : null,
      invites: invites.map((iv) => ({ id: iv.id, invitee: iv.invitee, role: iv.role, invitedAt: iv.invitedAt, accessGranted: false })),
      inviteView: invites.filter((iv) => iv.role === "view").length,
      inviteEdit: invites.filter((iv) => iv.role === "edit").length,
      note: shared
        ? "Anyone with the link can read this page. The link is read-only; an edit role recorded here does not grant editing. Invites are a list only — invitees are not notified and gain no access."
        : "Private. No loan tag, no link. Invites are a list only — invitees are not notified and gain no access.",
    };
  }
  function herbVersions(s, pageId) {
    const list = dcSnapshotList(s, pageId);
    return list.map((sn, i) => ({
      id: sn.id, version: `v${list.length - i}`, label: sn.label, title: sn.title,
      wordCount: sn.wordCount, blockCount: sn.blockCount, createdAt: sn.createdAt,
    }));
  }
  function herbPageView(s, doc, page) {
    const todos = page.blocks.filter((b) => b.type === "todo");
    const comments = dcCommentList(s, page.id);
    const share = herbShareView(s, page.id);
    return {
      id: page.id, title: page.title, icon: page.icon, parentId: page.parentId || null,
      spaceId: doc.pageSpace[page.id] || null,
      blockCount: page.blocks.length, wordCount: dcPageWordCount(page),
      todoDone: todos.filter((t) => t.checked).length, todoTotal: todos.length,
      openComments: comments.filter((c) => !c.resolved).length,
      versionCount: dcSnapshotList(s, page.id).length,
      visibility: share.visibility, loanTag: share.loanTag,
      inviteView: share.inviteView, inviteEdit: share.inviteEdit,
      createdAt: page.createdAt, updatedAt: page.updatedAt,
    };
  }
  function herbBoard(ctx) {
    const s = getDocsState(); if (!s) return null;
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const pages = dcPages(s, userId);
    const databases = dcDatabases(s, userId);
    const pageViews = pages.map((p) => herbPageView(s, doc, p));
    const spaces = doc.spaces.map((sp) => ({
      ...sp, pageCount: pageViews.filter((p) => p.spaceId === sp.id).length,
    }));
    const captures = doc.captures.map((c) => ({ ...c }));
    return {
      spaces,
      pages: pageViews,
      databases: databases.map((d) => ({
        id: d.id, name: d.name, columns: d.columns, rows: d.rows,
        rowCount: d.rows.length, createdAt: d.createdAt, updatedAt: d.updatedAt,
      })),
      captures,
      templates: PAGE_TEMPLATES.map((t) => ({
        id: t.id, name: t.name, icon: t.icon, description: t.description, blockCount: t.blocks.length,
      })),
      aggregate: {
        spaces: spaces.length,
        pages: pageViews.length,
        unassignedPages: pageViews.filter((p) => !p.spaceId).length,
        databases: databases.length,
        databaseRows: databases.reduce((n, d) => n + d.rows.length, 0),
        capturesInbox: captures.filter((c) => c.status === "inbox").length,
        capturesFiled: captures.filter((c) => c.status === "filed").length,
        openTodos: pageViews.reduce((n, p) => n + (p.todoTotal - p.todoDone), 0),
        doneTodos: pageViews.reduce((n, p) => n + p.todoDone, 0),
        openComments: pageViews.reduce((n, p) => n + p.openComments, 0),
        sharedPages: pageViews.filter((p) => p.visibility !== "private").length,
        basis: "Pages/spaces/databases/captures count your records; database rows sum rows across databases; captures split inbox vs filed into a page; todos/comments sum page blocks and open comment records; shared pages count pages whose visibility is not private. Invite counts are list entries, not people with access.",
      },
      note: "A version slip pastes only when you save a version and the server confirms the snapshot. A loan tag appears only from real share state. Edits save on their own a few seconds after you stop typing.",
    };
  }
  function herbDetail(ctx, pageId) {
    const s = getDocsState(); if (!s) return null;
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const pages = dcPages(s, userId);
    const page = pages.find((p) => p.id === pageId);
    if (!page) return { error: "page not found" };
    const comments = dcCommentList(s, page.id).map((c) => ({ ...c }));
    const incoming = [];
    for (const p of pages) {
      if (p.id === page.id) continue;
      const mentions = p.blocks.filter((b) => dcMentionTargets(b.text || "", pages).includes(page.id));
      if (mentions.length) incoming.push({ id: p.id, title: p.title, mentions: mentions.map((b) => ({ blockId: b.id, snippet: String(b.text || "").slice(0, 160) })) });
    }
    const outgoing = [];
    const seen = new Set();
    for (const b of page.blocks) {
      for (const tid of dcMentionTargets(b.text || "", pages)) {
        if (tid === page.id || seen.has(tid)) continue;
        seen.add(tid);
        const tp = pages.find((p) => p.id === tid);
        if (tp) outgoing.push({ id: tp.id, title: tp.title });
      }
    }
    return {
      page: { ...page, spaceId: doc.pageSpace[page.id] || null },
      versions: herbVersions(s, page.id),
      comments,
      openComments: comments.filter((c) => !c.resolved).length,
      backlinks: incoming,
      outgoingLinks: outgoing,
      share: herbShareView(s, page.id),
      note: "Current page is not a version until you save a version slip. Restore keeps a Before restore slip.",
    };
  }

  registerLensAction("docs", "herb-board", (ctx, _a, _params = {}) => {
    const board = herbBoard(ctx);
    if (!board) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: board };
  });
  registerLensAction("docs", "herb-page", (ctx, _a, params = {}) => {
    const detail = herbDetail(ctx, params.id);
    if (!detail) return { ok: false, error: "STATE unavailable" };
    if (detail.error) return { ok: false, error: detail.error };
    return { ok: true, result: detail };
  });
  registerLensAction("docs", "herb-space-create", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = herbDoc(s, dcActor(ctx));
    const name = dcClean(params.name, 120);
    if (!name) return { ok: false, error: "Space name required." };
    if (doc.spaces.some((sp) => sp.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: `A space named “${name}” already exists.` };
    }
    const space = { id: dcId("space"), name, description: dcClean(params.description, 400), createdAt: dcNow() };
    doc.spaces.push(space);
    saveDocs();
    return { ok: true, result: { space, note: "Space created — a cabinet drawer for your pages. No pages were moved into it automatically." } };
  });
  registerLensAction("docs", "herb-page-create", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const pages = dcPages(s, userId);
    const title = dcClean(params.title, 200);
    if (!title) return { ok: false, error: "Page title required — the Herbarium is form-first, no silent Untitled pages." };
    if (pages.some((p) => p.title.toLowerCase() === title.toLowerCase())) {
      return { ok: false, error: `A page titled “${title}” already exists.` };
    }
    const spaceId = params.spaceId || null;
    if (spaceId && !doc.spaces.some((sp) => sp.id === spaceId)) return { ok: false, error: "Space not found." };
    const parentId = params.parentId || null;
    if (parentId && !pages.some((p) => p.id === parentId)) return { ok: false, error: "Parent page not found." };
    let blocks = [];
    let icon = dcClean(params.icon, 8) || "📄";
    if (params.templateId) {
      const tpl = PAGE_TEMPLATES.find((t) => t.id === params.templateId);
      if (!tpl) return { ok: false, error: "Template not found." };
      icon = tpl.icon;
      blocks = tpl.blocks.map((b) => ({
        id: dcId("bl"), type: b.type, text: dcClean(b.text, 8000), checked: false,
        data: dcBlockData(b.type, b.data || {}), createdAt: dcNow(),
      }));
    }
    const page = { id: dcId("pg"), title, icon, parentId, blocks, createdAt: dcNow(), updatedAt: dcNow() };
    pages.push(page);
    if (spaceId) doc.pageSpace[page.id] = spaceId;
    saveDocs();
    return { ok: true, result: { page: { ...page, spaceId }, note: "Page created and stored on the server. No version slip yet — save a version when this wording should be kept." } };
  });
  registerLensAction("docs", "herb-page-save", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const pages = dcPages(s, userId);
    const page = pages.find((p) => p.id === params.id);
    if (!page) return { ok: false, error: "page not found" };
    if (params.title != null && typeof params.title !== "string") {
      return { ok: false, error: "Page title must be text — nothing was saved." };
    }
    if (typeof params.title === "string" && params.title.trim().length > 200) {
      return { ok: false, error: "Page title limit is 200 characters — shorten it; nothing was saved or truncated." };
    }
    if (params.icon != null && typeof params.icon !== "string") {
      return { ok: false, error: "Page icon must be text — nothing was saved." };
    }
    const title = dcClean(params.title, 200) || page.title;
    if (title.toLowerCase() !== page.title.toLowerCase()
        && pages.some((p) => p.id !== page.id && p.title.toLowerCase() === title.toLowerCase())) {
      return { ok: false, error: `A page titled “${title}” already exists.` };
    }
    if (!Array.isArray(params.blocks)) return { ok: false, error: "Blocks must be a list." };
    if (params.blocks.length > 500) return { ok: false, error: "Block limit is 500 per page save." };
    const seenIds = new Set();
    const blocks = [];
    for (const raw of params.blocks) {
      const type = raw?.type;
      if (!BLOCK_TYPES.includes(type)) return { ok: false, error: `Unknown block type: ${dcClean(type, 40) || "(blank)"} — nothing was saved.` };
      if (raw.text != null && typeof raw.text !== "string") {
        return { ok: false, error: "Block text must be text — nothing was saved." };
      }
      if (typeof raw.text === "string" && raw.text.trim().length > 8000) {
        return { ok: false, error: "Block text limit is 8,000 characters — shorten that block; nothing was saved or truncated." };
      }
      const data = dcBlockData(type, raw.data || {});
      if (type === "embed" && data.url && !herbUrlOk(data.url)) {
        return { ok: false, error: "Embed URL must start with http:// or https:// — nothing was saved." };
      }
      let id = dcClean(raw.id, 80);
      if (!id || seenIds.has(id)) id = dcId("bl");
      seenIds.add(id);
      blocks.push({
        id, type,
        text: type === "divider" ? "" : dcClean(raw.text, 8000),
        checked: type === "todo" ? raw.checked === true : false,
        data, createdAt: raw.createdAt || dcNow(),
      });
    }
    page.title = title;
    if (params.icon != null) page.icon = dcClean(params.icon, 8) || page.icon;
    page.blocks = blocks;
    page.updatedAt = dcNow();
    saveDocs();
    const todos = blocks.filter((b) => b.type === "todo");
    return {
      ok: true,
      result: {
        page, savedAt: page.updatedAt, blockCount: blocks.length,
        wordCount: dcPageWordCount(page),
        todoDone: todos.filter((t) => t.checked).length, todoTotal: todos.length,
        note: `Saved on the server (${page.updatedAt.slice(0, 10)}). No autosave is claimed — unsaved edits in the editor are not stored. A version slip pastes only when you save a version.`,
      },
    };
  });
  registerLensAction("docs", "herb-page-move", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const pages = dcPages(s, userId);
    const page = pages.find((p) => p.id === params.id);
    if (!page) return { ok: false, error: "page not found" };
    // Validate space + parent fully before mutating either (atomic).
    if (params.spaceId && !doc.spaces.some((sp) => sp.id === params.spaceId)) return { ok: false, error: "Space not found." };
    let nextParentId;
    if (params.parentId !== undefined) {
      nextParentId = params.parentId || null;
      if (nextParentId === page.id) return { ok: false, error: "A page cannot be its own parent." };
      if (nextParentId && !pages.some((p) => p.id === nextParentId)) return { ok: false, error: "Parent page not found." };
      let cursor = nextParentId;
      while (cursor) {
        if (cursor === page.id) return { ok: false, error: "That parent is inside this page — move refused, tree unchanged." };
        cursor = pages.find((p) => p.id === cursor)?.parentId || null;
      }
    }
    if (params.spaceId !== undefined) {
      if (params.spaceId) doc.pageSpace[page.id] = params.spaceId;
      else delete doc.pageSpace[page.id];
    }
    if (params.parentId !== undefined) page.parentId = nextParentId;
    page.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { page: { ...page, spaceId: doc.pageSpace[page.id] || null }, note: "Page filed where you put it. Nothing else moved." } };
  });
  registerLensAction("docs", "herb-page-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const pages = dcPages(s, userId);
    const page = pages.find((p) => p.id === params.id);
    if (!page) return { ok: false, error: "page not found" };
    if (dcClean(params.confirmTitle, 200) !== page.title) {
      return { ok: false, error: `Type the exact page title “${page.title}” to delete it and its sub-pages. Nothing was deleted.` };
    }
    const toDelete = dcDescendantIds(pages, page.id);
    s.pages.set(userId, pages.filter((p) => !toDelete.has(p.id)));
    const capturesReturned = dcDeletePageRecords(s, userId, toDelete);
    saveDocs();
    return { ok: true, result: { deleted: [...toDelete], capturesReturned, note: `Deleted ${toDelete.size} page${toDelete.size === 1 ? "" : "s"} including sub-pages. ${capturesReturned} filed capture${capturesReturned === 1 ? "" : "s"} returned to the inbox.` } };
  });
  registerLensAction("docs", "herb-version-save", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const list = dcSnapshotList(s, page.id);
    const latest = list[0];
    if (latest && latest.title === page.title
        && JSON.stringify(latest.blocks) === JSON.stringify(page.blocks)) {
      const slip = herbVersions(s, page.id).find((v) => v.id === latest.id);
      return { ok: true, result: { slip, versions: herbVersions(s, page.id), deduped: true, note: `Version slip ${slip.version} already holds this exact wording — not pasted twice.` } };
    }
    const snapshot = {
      id: dcId("snap"), pageId: page.id,
      label: dcClean(params.label, 120) || `Snapshot ${list.length + 1}`,
      title: page.title, icon: page.icon,
      blocks: JSON.parse(JSON.stringify(page.blocks)),
      wordCount: dcPageWordCount(page), blockCount: page.blocks.length,
      createdAt: dcNow(),
    };
    list.unshift(snapshot);
    if (list.length > 50) list.length = 50;
    saveDocs();
    const slip = herbVersions(s, page.id).find((v) => v.id === snapshot.id);
    return { ok: true, result: { slip, versions: herbVersions(s, page.id), note: `Version slip pasted: ${slip.version} “${slip.label}” stored on the server.` } };
  });
  registerLensAction("docs", "herb-version-restore", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const list = dcSnapshotList(s, page.id);
    const snap = list.find((sn) => sn.id === params.snapshotId);
    if (!snap) return { ok: false, error: "snapshot not found" };
    const applied = dcApplyRestore(s, dcPages(s, dcActor(ctx)), page, snap);
    if (applied.error) return { ok: false, error: applied.error };
    saveDocs();
    if (applied.deduped) {
      return { ok: true, result: { page, versions: herbVersions(s, page.id), deduped: true, note: `This page already carries the exact wording of “${snap.label}” — restore not pasted twice.` } };
    }
    return { ok: true, result: { page, versions: herbVersions(s, page.id), note: `Restored “${snap.label}”. The wording you replaced is kept as a Before restore slip.` } };
  });
  registerLensAction("docs", "herb-comment-add", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const page = dcPages(s, userId).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const text = dcClean(params.text, 2000);
    if (!text) return { ok: false, error: "Comment text required." };
    const kind = params.kind === "suggestion" ? "suggestion" : "comment";
    let blockId = null;
    if (params.blockId) {
      if (!page.blocks.some((b) => b.id === params.blockId)) return { ok: false, error: "Block not found on this page." };
      blockId = params.blockId;
    }
    if (kind === "suggestion" && !blockId) return { ok: false, error: "A suggestion needs the block it would replace." };
    if (kind === "suggestion" && (typeof params.suggestedText !== "string" || !params.suggestedText.trim())) {
      return { ok: false, error: "A suggestion needs replacement text — an empty suggestion would blank the block." };
    }
    const comment = {
      id: dcId("cm"), pageId: page.id, blockId, author: userId, kind, text,
      suggestedText: kind === "suggestion" ? dcClean(params.suggestedText, 8000) : "",
      resolved: false, createdAt: dcNow(),
    };
    dcCommentList(s, page.id).push(comment);
    saveDocs();
    return { ok: true, result: { comment, note: kind === "suggestion" ? "Suggestion recorded — the page wording is unchanged until you accept it." : "Comment recorded on this page. Nobody was notified from here." } };
  });
  registerLensAction("docs", "herb-comment-resolve", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const comment = dcCommentList(s, page.id).find((c) => c.id === params.commentId);
    if (!comment) return { ok: false, error: "comment not found" };
    comment.resolved = params.resolved !== false;
    if (!comment.resolved) delete comment.acceptedAt;
    saveDocs();
    return { ok: true, result: { comment, note: comment.resolved ? "Comment resolved and kept in the record." : "Comment reopened — it counts as open again and can be accepted again." } };
  });
  registerLensAction("docs", "herb-suggestion-accept", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const comment = dcCommentList(s, page.id).find((c) => c.id === params.commentId);
    if (!comment) return { ok: false, error: "comment not found" };
    if (comment.kind !== "suggestion") return { ok: false, error: "Not a suggestion." };
    const applied = dcAcceptSuggestion(page, comment);
    if (applied.error) return { ok: false, error: applied.error };
    saveDocs();
    if (applied.deduped) {
      return { ok: true, result: { comment, deduped: true, note: "Suggestion already accepted — later edits are kept, not overwritten." } };
    }
    return { ok: true, result: { block: applied.block, comment, note: "Suggestion accepted — that block now carries the suggested wording. Save a version slip to keep the prior wording." } };
  });

  const HERB_DB_TYPES = ["text", "number", "select", "checkbox", "date"];
  function herbValidateColumns(rawCols) {
    if (!Array.isArray(rawCols) || rawCols.length === 0) return { error: "At least one column is required." };
    if (rawCols.length > 20) return { error: "Column limit is 20." };
    const seen = new Set();
    const columns = [];
    for (const c of rawCols) {
      const name = dcClean(c?.name, 80);
      if (!name) return { error: "Every column needs a name." };
      if (seen.has(name.toLowerCase())) return { error: `Duplicate column name “${name}”.` };
      seen.add(name.toLowerCase());
      if (!HERB_DB_TYPES.includes(c?.type)) return { error: `Column “${name}” type must be text, number, select, checkbox or date.` };
      columns.push({
        id: dcId("col"), name, type: c.type,
        options: Array.isArray(c.options) ? c.options.slice(0, 30).map((o) => dcClean(o, 60)).filter(Boolean) : [],
      });
    }
    return { columns };
  }
  function herbValidateCells(db, incoming, partial) {
    const cells = {};
    for (const col of db.columns) {
      if (partial && !(col.id in incoming)) continue;
      const v = incoming[col.id];
      if (col.type === "number") {
        if (v == null || v === "") { cells[col.id] = null; continue; }
        const bad = docsNumberCellError(col, v);
        if (bad) return { error: bad.error || `“${col.name}” must be a number from 0 to 1,000,000.` };
        cells[col.id] = Number(v);
      } else if (col.type === "checkbox") {
        cells[col.id] = v === true;
      } else if (col.type === "select") {
        const val = dcClean(v, 60);
        if (val && !(col.options || []).includes(val)) {
          return { error: `“${val}” is not an option for ${col.name} (${(col.options || []).join(", ") || "no options set"}). Row not saved.` };
        }
        cells[col.id] = val;
      } else if (col.type === "date") {
        const val = dcClean(v, 20);
        if (val && !herbDateOk(val)) return { error: `“${col.name}” must be a real date (YYYY-MM-DD). Row not saved.` };
        cells[col.id] = val;
      } else {
        cells[col.id] = dcClean(v, 1000);
      }
    }
    return { cells };
  }
  registerLensAction("docs", "herb-db-create", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = dcDatabases(s, dcActor(ctx));
    const name = dcClean(params.name, 160);
    if (!name) return { ok: false, error: "Database name required." };
    if (list.some((d) => d.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: `A database named “${name}” already exists.` };
    const checked = herbValidateColumns(params.columns);
    if (checked.error) return { ok: false, error: checked.error };
    const db = { id: dcId("db"), name, columns: checked.columns, rows: [], createdAt: dcNow(), updatedAt: dcNow() };
    list.push(db);
    saveDocs();
    return { ok: true, result: { database: db, note: "Database created with your columns. No rows were invented." } };
  });
  registerLensAction("docs", "herb-db-column-add", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    const checked = herbValidateColumns([...db.columns.map((c) => ({ name: c.name, type: c.type, options: c.options })), params.column || params]);
    if (checked.error) return { ok: false, error: checked.error };
    const col = checked.columns[checked.columns.length - 1];
    db.columns.push(col);
    for (const row of db.rows) row.cells[col.id] = col.type === "number" ? null : col.type === "checkbox" ? false : "";
    db.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { column: col, note: `Column “${col.name}” added. Existing rows start blank in it — nothing was filled in for you.` } };
  });
  registerLensAction("docs", "herb-db-row-add", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    if (db.rows.length >= 1000) return { ok: false, error: "Row limit reached." };
    const checked = herbValidateCells(db, params.cells || {}, false);
    if (checked.error) return { ok: false, error: checked.error };
    const row = { id: dcId("row"), cells: checked.cells, createdAt: dcNow() };
    db.rows.push(row);
    db.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { row, note: "Row recorded as entered. Blank number cells stay blank, never zero-filled." } };
  });
  registerLensAction("docs", "herb-db-row-update", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    const row = db.rows.find((r) => r.id === params.rowId);
    if (!row) return { ok: false, error: "row not found" };
    const checked = herbValidateCells(db, params.cells || {}, true);
    if (checked.error) return { ok: false, error: checked.error };
    Object.assign(row.cells, checked.cells);
    db.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { row, note: "Row updated as entered." } };
  });
  registerLensAction("docs", "herb-db-row-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const db = dcDatabases(s, dcActor(ctx)).find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    const i = db.rows.findIndex((r) => r.id === params.rowId);
    if (i < 0) return { ok: false, error: "row not found" };
    db.rows.splice(i, 1);
    db.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { deleted: params.rowId, note: "Row deleted from the database." } };
  });
  registerLensAction("docs", "herb-db-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const list = dcDatabases(s, userId);
    const db = list.find((d) => d.id === params.id);
    if (!db) return { ok: false, error: "database not found" };
    if (dcClean(params.confirmName, 160) !== db.name) {
      return { ok: false, error: `Type the exact database name “${db.name}” to delete it and its ${db.rows.length} rows. Nothing was deleted.` };
    }
    s.databases.set(userId, list.filter((d) => d.id !== db.id));
    saveDocs();
    return { ok: true, result: { deleted: db.id, note: `Database “${db.name}” and its rows deleted.` } };
  });

  registerLensAction("docs", "herb-capture-add", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = herbDoc(s, dcActor(ctx));
    const kind = ["note", "photo", "voice", "webclip", "scan"].includes(params.kind) ? params.kind : null;
    if (!kind) return { ok: false, error: "Capture kind must be note, photo, voice, webclip or scan." };
    const title = dcClean(params.title, 200);
    if (!title) return { ok: false, error: "Capture title required." };
    const body = dcClean(params.body, 4000);
    const url = dcClean(params.url, 600);
    if (url && !herbUrlOk(url)) return { ok: false, error: "Capture source URL must start with http:// or https://." };
    if (kind === "webclip" && !url) return { ok: false, error: "A web clip needs its source URL — provenance travels with the capture." };
    if (kind === "note" && !body) return { ok: false, error: "A note capture needs its text." };
    const capture = {
      id: dcId("cap"), kind, title, body, url: url || null,
      status: "inbox", filedPageId: null, blockId: null, createdAt: dcNow(),
    };
    doc.captures.unshift(capture);
    saveDocs();
    const fileNote = ["photo", "voice", "scan"].includes(kind)
      ? " This is a capture record with its source note/link — the file itself is not uploaded or stored in Docs."
      : "";
    return { ok: true, result: { capture, note: `Capture in the inbox.${fileNote} File it into a page when you know where it belongs.` } };
  });
  registerLensAction("docs", "herb-capture-file", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const capture = doc.captures.find((c) => c.id === params.id);
    if (!capture) return { ok: false, error: "capture not found" };
    if (capture.status === "filed") return { ok: false, error: "Capture is already filed into a page — not filed twice." };
    const page = dcPages(s, userId).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const provenance = `Capture: ${capture.title}${capture.body ? ` — ${capture.body}` : ""}${capture.url ? ` — source ${capture.url}` : ""} (${capture.kind}, captured ${capture.createdAt.slice(0, 10)})`;
    const block = capture.url
      ? { id: dcId("bl"), type: "embed", text: provenance, checked: false, data: { kind: "link", url: capture.url }, createdAt: dcNow() }
      : { id: dcId("bl"), type: "quote", text: provenance, checked: false, data: {}, createdAt: dcNow() };
    page.blocks.push(block);
    page.updatedAt = dcNow();
    capture.status = "filed";
    capture.filedPageId = page.id;
    capture.blockId = block.id;
    saveDocs();
    return { ok: true, result: { capture, block, note: `Capture filed into “${page.title}” as a block with its provenance. The inbox count drops by one.` } };
  });
  registerLensAction("docs", "herb-capture-delete", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = herbDoc(s, dcActor(ctx));
    const i = doc.captures.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "capture not found" };
    const [removed] = doc.captures.splice(i, 1);
    saveDocs();
    return { ok: true, result: { deleted: removed.id, note: removed.status === "filed" ? "Capture record deleted. The block already filed into the page stays — delete that block on the page if you want it gone." : "Capture deleted from the inbox." } };
  });

  registerLensAction("docs", "herb-share-set", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const visibility = ["private", "link", "public"].includes(params.visibility) ? params.visibility : null;
    if (!visibility) return { ok: false, error: "Visibility must be private, link or public." };
    if (params.role != null && !["view", "edit"].includes(params.role)) return { ok: false, error: "Share role must be view or edit." };
    const role = params.role || "view";
    const m = dcShares(s);
    const prior = m.get(page.id);
    const share = {
      pageId: page.id, visibility, role,
      token: visibility === "private" ? null
        : (prior?.token && isStrongShareToken(prior.token, "shr") ? prior.token : newShareToken("shr")),
      invites: prior?.invites || [],
      updatedAt: dcNow(),
    };
    m.set(page.id, share);
    saveDocs();
    const view = herbShareView(s, page.id);
    return {
      ok: true,
      result: {
        share: view, shareUrl: view.shareUrl, loanTag: view.loanTag,
        note: visibility === "private"
          ? "Page is private again — the loan tag is removed and the old link no longer reads it."
          : `Loan tag on: anyone with the link can read “${page.title}”. The link is read-only — ${role === "edit" ? "the edit role is recorded intent and does not grant editing" : "view only"}.`,
      },
    };
  });
  registerLensAction("docs", "herb-share-invite", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const invitee = dcClean(params.invitee, 120);
    if (!invitee) return { ok: false, error: "Invitee name or team required." };
    if (params.role != null && !["view", "edit"].includes(params.role)) return { ok: false, error: "Invite role must be view or edit." };
    const role = params.role || "view";
    const m = dcShares(s);
    let share = m.get(page.id);
    if (!share) {
      share = { pageId: page.id, visibility: "private", role: "view", token: null, invites: [], updatedAt: dcNow() };
      m.set(page.id, share);
    }
    const existing = (share.invites || []).find((iv) => iv.invitee.toLowerCase() === invitee.toLowerCase());
    if (existing) { existing.role = role; existing.accessGranted = false; }
    else share.invites.push({ id: dcId("inv"), invitee, role, invitedAt: dcNow(), accessGranted: false });
    share.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { share: herbShareView(s, page.id), note: `“${invitee}” is on the collaborator list as ${role}. They are not notified and gain no access from this list — share the read-only link if they should read the page.` } };
  });
  registerLensAction("docs", "herb-share-revoke", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const page = dcPages(s, dcActor(ctx)).find((p) => p.id === params.pageId);
    if (!page) return { ok: false, error: "page not found" };
    const share = dcShares(s).get(page.id);
    if (!share) return { ok: false, error: "no share settings" };
    const before = (share.invites || []).length;
    share.invites = (share.invites || []).filter((iv) => iv.id !== params.inviteId);
    if (share.invites.length === before) return { ok: false, error: "invite not found" };
    share.updatedAt = dcNow();
    saveDocs();
    return { ok: true, result: { share: herbShareView(s, page.id), note: "Removed from the collaborator list. They never had access from the list, so nothing else changes." } };
  });

  registerLensAction("docs", "herb-search", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const q = dcClean(params.query, 100).toLowerCase();
    if (!q) return { ok: false, error: "Search query required." };
    const results = [];
    for (const sp of doc.spaces) {
      if (sp.name.toLowerCase().includes(q) || String(sp.description || "").toLowerCase().includes(q)) {
        results.push({ id: sp.id, kind: "space", title: sp.name, snippet: sp.description || "", matchedIn: "name" });
      }
    }
    for (const p of dcPages(s, userId)) {
      const titleHit = p.title.toLowerCase().includes(q);
      const blockHit = p.blocks.find((b) => String(b.text || "").toLowerCase().includes(q));
      if (titleHit || blockHit) {
        results.push({ id: p.id, kind: "page", title: p.title, snippet: blockHit ? String(blockHit.text).slice(0, 160) : "", matchedIn: titleHit ? "title" : "content" });
      }
    }
    for (const d of dcDatabases(s, userId)) {
      const nameHit = d.name.toLowerCase().includes(q);
      const colHit = d.columns.find((c) => c.name.toLowerCase().includes(q));
      let cellHit = null;
      if (!nameHit && !colHit) {
        for (const row of d.rows) {
          const v = Object.values(row.cells || {}).find((x) => typeof x === "string" && x.toLowerCase().includes(q));
          if (v) { cellHit = v; break; }
        }
      }
      if (nameHit || colHit || cellHit) {
        results.push({ id: d.id, kind: "database", title: d.name, snippet: cellHit ? cellHit.slice(0, 160) : colHit ? `Column: ${colHit.name}` : "", matchedIn: nameHit ? "title" : colHit ? "column" : "content" });
      }
    }
    for (const c of doc.captures) {
      if (`${c.title} ${c.body || ""}`.toLowerCase().includes(q)) {
        results.push({ id: c.id, kind: "capture", title: c.title, snippet: String(c.body || "").slice(0, 160), matchedIn: c.title.toLowerCase().includes(q) ? "title" : "content" });
      }
    }
    return { ok: true, result: { results, count: results.length, note: `Showing ${results.length} match${results.length === 1 ? "" : "es"} across your spaces, pages, databases and captures.` } };
  });
  registerLensAction("docs", "herb-export", (ctx, _a, _params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const board = herbBoard(ctx);
    const payload = {
      provenance: `Docs Herbarium export ${new Date().toISOString()} — operator records from Concord: your spaces, pages, databases and captures. Share links and invitee names are excluded; share state is summarized as visibility/role/invite counts only.`,
      spaces: board.spaces,
      pages: dcPages(s, userId).map((p) => ({
        ...p, spaceId: doc.pageSpace[p.id] || null,
        versions: dcSnapshotList(s, p.id).map((sn, i, list) => ({
          id: sn.id, version: `v${list.length - i}`, label: sn.label, title: sn.title,
          blocks: sn.blocks, wordCount: sn.wordCount, blockCount: sn.blockCount, createdAt: sn.createdAt,
        })),
        comments: dcCommentList(s, p.id),
        shareSummary: (() => { const v = herbShareView(s, p.id); return { visibility: v.visibility, role: v.role, inviteView: v.inviteView, inviteEdit: v.inviteEdit }; })(),
      })),
      databases: board.databases,
      captures: board.captures,
      aggregate: board.aggregate,
    };
    return { ok: true, result: { filename: "docs-herbarium.json", content: JSON.stringify(payload, null, 2), provenance: payload.provenance, note: "Export downloaded with provenance. Share links and invitee names are excluded." } };
  });
  registerLensAction("docs", "herb-import", (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const pages = dcPages(s, userId);
    const rows = Array.isArray(params.rows) ? params.rows : null;
    if (!rows) return { ok: false, error: "Import rows must be a list of pages." };
    let imported = 0; let deduped = 0; const rejected = [];
    rows.forEach((row, idx) => {
      if (idx >= 200) { rejected.push({ row: idx + 1, reason: "Import limit is 200 pages per import." }); return; }
      if (!row || typeof row !== "object" || (row.title != null && typeof row.title !== "string")
          || (row.body != null && typeof row.body !== "string")
          || (row.spaceName != null && typeof row.spaceName !== "string")) {
        rejected.push({ row: idx + 1, reason: "Title, body and space name must be text." }); return;
      }
      if (typeof row.title === "string" && row.title.trim().length > 200) {
        rejected.push({ row: idx + 1, reason: "Page title limit is 200 characters — row not truncated or imported." }); return;
      }
      const title = dcClean(row.title, 200);
      if (!title) { rejected.push({ row: idx + 1, reason: "Page title required." }); return; }
      if (typeof row.body === "string" && row.body.trim().length > 20000) {
        rejected.push({ row: idx + 1, reason: "Page body limit is 20,000 characters — row not truncated or imported." }); return;
      }
      const body = dcClean(row?.body, 20000);
      const paras = body ? body.split(/\n{2,}/).map((para) => para.trim()).filter(Boolean) : [];
      if (paras.length > 200) {
        rejected.push({ row: idx + 1, reason: `Body has ${paras.length} paragraphs — import limit is 200 paragraphs per page; row not truncated or imported.` }); return;
      }
      if (paras.some((para) => para.length > 8000)) {
        rejected.push({ row: idx + 1, reason: "A paragraph exceeds 8,000 characters — row not truncated or imported." }); return;
      }
      const spaceName = dcClean(row?.spaceName, 120);
      if (typeof row.spaceName === "string" && row.spaceName.trim().length > 120) {
        rejected.push({ row: idx + 1, reason: "Space name limit is 120 characters — row not imported." }); return;
      }
      const space = spaceName ? doc.spaces.find((sp) => sp.name.toLowerCase() === spaceName.toLowerCase()) : null;
      if (spaceName && !space) {
        rejected.push({ row: idx + 1, reason: `Space “${spaceName}” does not exist — row not filed unassigned or imported. Create the space first.` }); return;
      }
      if (pages.some((p) => p.title.toLowerCase() === title.toLowerCase())) { deduped++; return; }
      const blocks = paras.map((text) => ({ id: dcId("bl"), type: "paragraph", text, checked: false, data: {}, createdAt: dcNow() }));
      const page = { id: dcId("pg"), title, icon: "📄", parentId: null, blocks, createdAt: dcNow(), updatedAt: dcNow() };
      pages.push(page);
      if (space) doc.pageSpace[page.id] = space.id;
      imported++;
    });
    saveDocs();
    return { ok: true, result: { imported, deduped, rejected, note: "Imported pages carry no version slip until you save a version. Duplicates skipped, rejections named." } };
  });
  registerLensAction("docs", "herb-calendar", async (ctx, _a, params = {}) => {
    const s = getDocsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = herbDoc(s, dcActor(ctx));
    const date = dcClean(params.date, 20);
    const title = dcClean(params.title, 160) || "Docs page review";
    if (!herbDateOk(date)) return { ok: false, error: "Calendar date must be a real date." };
    const key = `${date}|${title.toLowerCase()}`;
    const marker = `docs-herbarium:${key}`;
    const existing = doc.calendarLinks[key];
    if (existing?.confirmed) {
      // Verify the event still exists; heal exactly one if conclusively
      // gone (stable marker + conclusive-total rule, as Language).
      const search = globalThis.__concordLensActions?.get?.("calendar.events-search");
      if (search) {
        let alive = false; let conclusive = true;
        for (const query of [title, existing.marker || "Pages stay in Docs"]) {
          try {
            const sr = await search(ctx, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (sr?.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => e.id === existing.eventId)) alive = true;
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch (_e) { conclusive = false; }
        }
        if (!alive && conclusive) delete doc.calendarLinks[key];
      }
      if (doc.calendarLinks[key]?.confirmed) {
        return { ok: true, result: { calendarConfirmed: true, deduped: true, eventId: existing.eventId, note: "Already in Calendar for that date and title — not added twice." } };
      }
    }
    const create = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!create) return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar dispatch is not available here — this is a record only, no calendar entry or reminder was created." } };
    try {
      const r = await create(ctx, { id: null, data: {}, meta: {} }, {
        title, start: `${date}T09:00:00`, end: `${date}T09:30:00`,
        description: `Docs Herbarium page review. Pages stay in Docs. [${marker}]`,
      });
      const eventId = r?.result?.event?.id || r?.result?.id || null;
      if (r?.ok === false || !eventId) return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar did not confirm — no reminder is claimed." } };
      doc.calendarLinks[key] = { confirmed: true, eventId, marker, at: dcNow() };
      saveDocs();
      return { ok: true, result: { calendarConfirmed: true, deduped: false, eventId, note: "Page review block in Calendar. In-app only — no push reminder is claimed." } };
    } catch (_e) {
      return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar did not confirm — no reminder is claimed." } };
    }
  });

  // Full-collector export: own buckets exactly once, share token and
  // invitee names masked, raw docsLens state leg excluded.
  registerLensExportProvider("docs", (ctx) => {
    const s = getDocsState();
    if (!s) return [];
    const userId = dcActor(ctx);
    const doc = herbDoc(s, userId);
    const rows = [];
    for (const sp of doc.spaces) rows.push({ id: sp.id, type: "space", title: sp.name, content: sp.description || "", data: { ...sp } });
    for (const p of dcPages(s, userId)) {
      rows.push({ id: p.id, type: "page", title: p.title, content: p.blocks.map((b) => b.text || "").filter(Boolean).join("\n"), data: { ...p, spaceId: doc.pageSpace[p.id] || null } });
      for (const sn of dcSnapshotList(s, p.id)) {
        rows.push({ id: sn.id, type: "version", title: sn.label, content: (sn.blocks || []).map((b) => b.text || "").filter(Boolean).join("\n"), data: { pageId: p.id, label: sn.label, title: sn.title, blocks: sn.blocks, createdAt: sn.createdAt } });
      }
      for (const c of dcCommentList(s, p.id)) {
        rows.push({ id: c.id, type: "comment", title: c.kind, content: c.text, data: { pageId: p.id, kind: c.kind, blockId: c.blockId, suggestedText: c.suggestedText, resolved: c.resolved, acceptedAt: c.acceptedAt || null, createdAt: c.createdAt } });
      }
      const v = herbShareView(s, p.id);
      if (v.visibility !== "private" || v.inviteView + v.inviteEdit > 0) {
        rows.push({ id: `share-${p.id}`, type: "share-summary", title: p.title, content: `${v.visibility} / ${v.role} / ${v.inviteView} view invites / ${v.inviteEdit} edit invites (list only, no access granted)`, data: { pageId: p.id, visibility: v.visibility, role: v.role, inviteView: v.inviteView, inviteEdit: v.inviteEdit } });
      }
    }
    for (const d of dcDatabases(s, userId)) rows.push({ id: d.id, type: "database", title: d.name, content: `${d.rows.length} rows`, data: { ...d } });
    for (const c of doc.captures) rows.push({ id: c.id, type: "capture", title: c.title, content: c.body || "", data: { ...c } });
    for (const [key, link] of Object.entries(doc.calendarLinks)) {
      if (link?.confirmed) rows.push({ id: `calendar-${key}`, type: "calendar-link", title: key, content: "Confirmed in Calendar", data: { key, eventId: link.eventId, at: link.at } });
    }
    return rows;
  }, { excludeStateLeg: true });

}
