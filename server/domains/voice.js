// server/domains/voice.js
// Domain actions for voice: transcript analysis, speaker diarization,
// sentiment scoring, and keyword spotting.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { cachedFetchJson } from "../lib/external-fetch.js";
import { getMediaDTU } from "../lib/media-dtu.js";

export default function registerVoiceActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("voice", "transcriptAnalyze", (ctx, artifact, _params) => {
  try {
    const text = artifact.data?.transcript || artifact.data?.text || "";
    if (typeof text !== "string") return { ok: false, error: "invalid_input", message: "transcript must be a string" };
    if (!text.trim()) return { ok: true, result: { message: "Provide a transcript text to analyze." } };
    // Fail-closed on a poisoned durationMinutes — a non-finite value
    // (NaN / Infinity / "1e999") must not slip through to the WPM divide.
    if (artifact.data?.durationMinutes != null && artifact.data?.durationMinutes !== "") {
      const dm = Number(artifact.data.durationMinutes);
      if (!Number.isFinite(dm) || dm < 0) return { ok: false, error: "invalid_input", message: "durationMinutes must be a finite non-negative number" };
    }
    const words = text.split(/\s+/).filter(w => w.length > 0);
    const wordCount = words.length;
    const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const sentenceCount = sentences.length;
    const durationMinutes = parseFloat(artifact.data?.durationMinutes) || null;
    const speakingRate = durationMinutes ? Math.round(wordCount / durationMinutes) : null;
    const fillerPatterns = { um: /\bum+\b/gi, uh: /\buh+\b/gi, like: /\blike\b/gi, "you know": /\byou know\b/gi, basically: /\bbasically\b/gi, actually: /\bactually\b/gi, "sort of": /\bsort of\b/gi, "kind of": /\bkind of\b/gi };
    const fillerCounts = {};
    let totalFillers = 0;
    for (const [filler, pattern] of Object.entries(fillerPatterns)) {
      const matches = text.match(pattern);
      const count = matches ? matches.length : 0;
      if (count > 0) fillerCounts[filler] = count;
      totalFillers += count;
    }
    const fillerRate = wordCount > 0 ? Math.round((totalFillers / wordCount) * 10000) / 100 : 0;
    const avgWordsPerSentence = sentenceCount > 0 ? Math.round((wordCount / sentenceCount) * 10) / 10 : 0;
    const longSentences = sentences.filter(s => s.trim().split(/\s+/).length > 25).length;
    const shortSentences = sentences.filter(s => { const wc = s.trim().split(/\s+/).length; return wc > 0 && wc <= 8; }).length;
    const avgWordLength = wordCount > 0 ? Math.round((words.reduce((s, w) => s + w.replace(/[^a-zA-Z]/g, "").length, 0) / wordCount) * 10) / 10 : 0;
    let complexityRating = "simple";
    if (avgWordsPerSentence > 20 && avgWordLength > 5) complexityRating = "complex";
    else if (avgWordsPerSentence > 14 || avgWordLength > 4.5) complexityRating = "moderate";
    const uniqueWords = new Set(words.map(w => w.toLowerCase().replace(/[^a-z']/g, "")).filter(w => w.length > 0));
    const vocabularyRichness = wordCount > 0 ? Math.round((uniqueWords.size / wordCount) * 100) : 0;
    return { ok: true, result: { wordCount, sentenceCount, avgWordsPerSentence, avgWordLength, speakingRate: speakingRate ? `${speakingRate} words/min` : "Provide durationMinutes to calculate", fillerWords: fillerCounts, totalFillers, fillerRate: `${fillerRate}%`, longSentences, shortSentences, complexityRating, uniqueWordCount: uniqueWords.size, vocabularyRichness: `${vocabularyRichness}%` } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("voice", "speakerDiarize", (ctx, artifact, _params) => {
  try {
    const segments = Array.isArray(artifact.data?.segments) ? artifact.data.segments : [];
    const transcript = artifact.data?.transcript || "";
    if (typeof transcript !== "string") return { ok: false, error: "invalid_input", message: "transcript must be a string" };
    if (segments.length === 0 && !transcript.trim()) return { ok: true, result: { message: "Provide segments (array of {speaker, text, startTime, endTime}) or a tagged transcript." } };
    const parsed = [...segments];
    if (parsed.length === 0 && transcript) {
      const tagPattern = /\[?(Speaker\s*\w+|SPEAKER[\s_]*\w+)\]?:\s*(.*?)(?=\[?(?:Speaker\s*\w+|SPEAKER[\s_]*\w+)\]?:|$)/gis;
      let match;
      while ((match = tagPattern.exec(transcript)) !== null) {
        parsed.push({ speaker: match[1].trim(), text: match[2].trim() });
      }
      if (parsed.length === 0) {
        parsed.push({ speaker: "Unknown", text: transcript.trim() });
      }
    }
    const speakerStats = {};
    let totalWords = 0;
    let totalDuration = 0;
    for (const seg of parsed) {
      const speaker = seg.speaker || "Unknown";
      const text = seg.text || "";
      const wc = text.split(/\s+/).filter(w => w.length > 0).length;
      const start = parseFloat(seg.startTime) || 0;
      const end = parseFloat(seg.endTime) || 0;
      const duration = end > start ? end - start : 0;
      if (!speakerStats[speaker]) {
        speakerStats[speaker] = { segmentCount: 0, wordCount: 0, talkTimeSeconds: 0, longestSegmentWords: 0, shortestSegmentWords: Infinity };
      }
      speakerStats[speaker].segmentCount += 1;
      speakerStats[speaker].wordCount += wc;
      speakerStats[speaker].talkTimeSeconds += duration;
      if (wc > speakerStats[speaker].longestSegmentWords) speakerStats[speaker].longestSegmentWords = wc;
      if (wc < speakerStats[speaker].shortestSegmentWords) speakerStats[speaker].shortestSegmentWords = wc;
      totalWords += wc;
      totalDuration += duration;
    }
    const speakers = Object.entries(speakerStats).map(([name, stats]) => {
      if (stats.shortestSegmentWords === Infinity) stats.shortestSegmentWords = 0;
      return {
        speaker: name,
        segmentCount: stats.segmentCount,
        wordCount: stats.wordCount,
        wordShare: totalWords > 0 ? Math.round((stats.wordCount / totalWords) * 10000) / 100 : 0,
        talkTimeSeconds: Math.round(stats.talkTimeSeconds * 10) / 10,
        talkTimeShare: totalDuration > 0 ? Math.round((stats.talkTimeSeconds / totalDuration) * 10000) / 100 : 0,
        avgWordsPerSegment: stats.segmentCount > 0 ? Math.round((stats.wordCount / stats.segmentCount) * 10) / 10 : 0,
        longestSegmentWords: stats.longestSegmentWords,
        shortestSegmentWords: stats.shortestSegmentWords,
      };
    }).sort((a, b) => b.wordCount - a.wordCount);
    const dominantSpeaker = speakers[0]?.speaker || "N/A";
    const turnCount = parsed.length;
    return { ok: true, result: { speakerCount: speakers.length, totalSegments: turnCount, totalWords, totalDurationSeconds: Math.round(totalDuration * 10) / 10, speakers, dominantSpeaker, balanceRatio: speakers.length >= 2 ? Math.round((speakers[speakers.length - 1].wordCount / speakers[0].wordCount) * 100) : 100 } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("voice", "sentimentScore", (ctx, artifact, _params) => {
  try {
    const segments = Array.isArray(artifact.data?.segments) ? artifact.data.segments : [];
    const transcript = artifact.data?.transcript || artifact.data?.text || "";
    if (typeof transcript !== "string") return { ok: false, error: "invalid_input", message: "transcript must be a string" };
    if (segments.length === 0 && !transcript.trim()) return { ok: true, result: { message: "Provide a transcript or segments to score sentiment." } };
    const positiveWords = new Set(["good", "great", "excellent", "amazing", "wonderful", "fantastic", "love", "happy", "glad", "pleased", "awesome", "perfect", "beautiful", "brilliant", "enjoy", "success", "best", "better", "exciting", "positive", "agree", "right", "thank", "thanks", "helpful", "kind", "nice", "impressive", "outstanding", "remarkable", "superb", "terrific", "delighted", "satisfied", "thrilled", "confident", "optimistic", "fortunate", "grateful", "proud", "win", "won"]);
    const negativeWords = new Set(["bad", "terrible", "awful", "horrible", "hate", "angry", "sad", "upset", "disappointed", "worst", "worse", "poor", "fail", "failure", "wrong", "problem", "issue", "difficult", "hard", "never", "unfortunately", "disagree", "concern", "worried", "annoyed", "frustrated", "confused", "ugly", "boring", "painful", "miserable", "dreadful", "unhappy", "regret", "sorry", "fear", "anxious", "stress", "doubt"]);
    const intensifiers = new Set(["very", "really", "extremely", "incredibly", "absolutely", "totally", "completely", "so", "quite"]);
    const negators = new Set(["not", "no", "never", "neither", "nobody", "nothing", "nowhere", "nor", "cannot", "can't", "don't", "doesn't", "didn't", "won't", "wouldn't", "shouldn't", "isn't", "aren't", "wasn't", "weren't"]);
    // F1/D1: the matcher reads the words as written — a token matches a
    // lexicon entry exactly OR through its common morphological variants
    // (brilliantly→brilliant, loved/hated→love/hate, running→run), so
    // inflected sentiment words are no longer invisible to the lexicon.
    const lexHas = (set, w) => {
      if (set.has(w)) return true;
      const cands = [];
      if (w.endsWith("ly")) cands.push(w.slice(0, -2));
      if (w.endsWith("ing")) { cands.push(w.slice(0, -3)); cands.push(w.slice(0, -3) + "e"); }
      if (w.endsWith("ed")) { cands.push(w.slice(0, -2)); cands.push(w.slice(0, -1)); cands.push(w.slice(0, -3)); }
      else if (w.endsWith("d")) cands.push(w.slice(0, -1));
      if (w.endsWith("s") && !w.endsWith("ss")) cands.push(w.slice(0, -1));
      return cands.some((c) => c.length > 2 && set.has(c));
    };
    const analyzeText = (text) => {
      const words = text.toLowerCase().replace(/[^a-z'\s]/g, " ").split(/\s+/).filter(w => w.length > 0);
      let posCount = 0, negCount = 0;
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        const prevWord = i > 0 ? words[i - 1] : "";
        const isNegated = negators.has(prevWord);
        const hasIntensifier = i > 0 && intensifiers.has(prevWord);
        const boost = hasIntensifier ? 1.5 : 1;
        if (lexHas(positiveWords, w)) {
          if (isNegated) negCount += boost;
          else posCount += boost;
        } else if (lexHas(negativeWords, w)) {
          if (isNegated) posCount += boost;
          else negCount += boost;
        }
      }
      const total = posCount + negCount;
      const score = total > 0 ? Math.round(((posCount - negCount) / total) * 100) / 100 : 0;
      return { posCount: Math.round(posCount * 10) / 10, negCount: Math.round(negCount * 10) / 10, score, label: score > 0.25 ? "positive" : score < -0.25 ? "negative" : "neutral" };
    };
    let segmentResults;
    if (segments.length > 0) {
      segmentResults = segments.map((seg, i) => {
        const analysis = analyzeText(seg.text || "");
        return { index: i, speaker: seg.speaker || "Unknown", text: (seg.text || "").substring(0, 120), ...analysis };
      });
    } else {
      const sentenceSplits = transcript.split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 0);
      segmentResults = sentenceSplits.map((s, i) => {
        const analysis = analyzeText(s);
        return { index: i, text: s.substring(0, 120), ...analysis };
      });
    }
    const overallPos = segmentResults.reduce((s, r) => s + r.posCount, 0);
    const overallNeg = segmentResults.reduce((s, r) => s + r.negCount, 0);
    const overallTotal = overallPos + overallNeg;
    const overallScore = overallTotal > 0 ? Math.round(((overallPos - overallNeg) / overallTotal) * 100) / 100 : 0;
    const positiveSegments = segmentResults.filter(r => r.label === "positive").length;
    const negativeSegments = segmentResults.filter(r => r.label === "negative").length;
    const neutralSegments = segmentResults.filter(r => r.label === "neutral").length;
    return { ok: true, result: { overallScore, overallLabel: overallScore > 0.25 ? "positive" : overallScore < -0.25 ? "negative" : "neutral", totalPositiveSignals: Math.round(overallPos * 10) / 10, totalNegativeSignals: Math.round(overallNeg * 10) / 10, segmentBreakdown: { positive: positiveSegments, negative: negativeSegments, neutral: neutralSegments, total: segmentResults.length }, segments: segmentResults, sentimentArc: segmentResults.length > 2 ? (segmentResults[segmentResults.length - 1].score > segmentResults[0].score ? "improving" : segmentResults[segmentResults.length - 1].score < segmentResults[0].score ? "declining" : "stable") : "insufficient-data" } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("voice", "keywordSpot", (ctx, artifact, _params) => {
  try {
    const text = artifact.data?.transcript || artifact.data?.text || "";
    if (typeof text !== "string") return { ok: false, error: "invalid_input", message: "transcript must be a string" };
    const keywords = Array.isArray(artifact.data?.keywords) ? artifact.data.keywords : [];
    if (!text.trim()) return { ok: true, result: { message: "Provide a transcript to search for keywords." } };
    if (keywords.length === 0) return { ok: true, result: { message: "Provide a keywords array to spot in the transcript." } };
    // Fail-closed on a poisoned contextRadius — a non-finite value must not
    // silently fall back to the default; reject it explicitly.
    let contextRadius = 40;
    if (artifact.data?.contextRadius != null && artifact.data?.contextRadius !== "") {
      const cr = Number(artifact.data.contextRadius);
      if (!Number.isFinite(cr) || cr < 0) return { ok: false, error: "invalid_input", message: "contextRadius must be a finite non-negative number" };
      contextRadius = Math.round(cr);
    }
    const results = keywords.map(kw => {
      const pattern = new RegExp(`\\b${String(kw).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
      const occurrences = [];
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const start = Math.max(0, match.index - contextRadius);
        const end = Math.min(text.length, match.index + match[0].length + contextRadius);
        const snippet = (start > 0 ? "..." : "") + text.slice(start, end).replace(/\n/g, " ") + (end < text.length ? "..." : "");
        occurrences.push({ position: match.index, snippet: snippet.trim() });
      }
      return { keyword: kw, count: occurrences.length, occurrences };
    }).sort((a, b) => b.count - a.count);
    const totalOccurrences = results.reduce((s, r) => s + r.count, 0);
    const wordCount = text.split(/\s+/).filter(w => w.length > 0).length;
    const density = wordCount > 0 ? Math.round((totalOccurrences / wordCount) * 10000) / 100 : 0;
    const notFound = results.filter(r => r.count === 0).map(r => r.keyword);
    const topKeywords = results.filter(r => r.count > 0).slice(0, 10);
    return { ok: true, result: { keywordsSearched: keywords.length, totalOccurrences, keywordDensity: `${density}%`, wordCount, topKeywords, notFound, distribution: results.filter(r => r.count > 0).map(r => ({ keyword: r.keyword, count: r.count, frequency: `${Math.round((r.count / wordCount) * 10000) / 100}%` })) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // ─── Otter.ai-shape recording / transcript substrate (per-user) ──────

  function getVoiceState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.voiceLens) STATE.voiceLens = {};
    if (!(STATE.voiceLens.recordings instanceof Map)) STATE.voiceLens.recordings = new Map(); // userId -> Array
    if (!(STATE.voiceLens.liveSessions instanceof Map)) STATE.voiceLens.liveSessions = new Map(); // userId -> Array
    if (!(STATE.voiceLens.meetings instanceof Map)) STATE.voiceLens.meetings = new Map(); // userId -> Array
    if (!(STATE.voiceLens.voicePrints instanceof Map)) STATE.voiceLens.voicePrints = new Map(); // userId -> Array
    if (!(STATE.voiceLens.shares instanceof Map)) STATE.voiceLens.shares = new Map(); // recordingId -> share record
    return STATE.voiceLens;
  }
  function saveVoice() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const vcId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const vcNow = () => new Date().toISOString();
  const vcActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const vcClean = (v, max = 4000) => String(v == null ? "" : v).trim().slice(0, max);
  const vcNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  // Standing strict validation (checkpoint10).
  const vcStrictStr = (v, max, field) => {
    if (v === undefined) return { value: undefined };
    if (typeof v !== "string") return { error: `${field} must be text — nothing was changed.` };
    const t = v.trim();
    if (t.length > max) return { error: `${field} is too long (max ${max} characters) — nothing was changed.` };
    return { value: t };
  };
  const vcStrictNum = (v, field) => {
    if (v === undefined) return { value: undefined };
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return { error: `${field} must be a number — nothing was changed.` };
    return { value: v };
  };
  const vcStrictBool = (v, field) => {
    if (v === undefined) return { value: undefined };
    if (typeof v !== "boolean") return { error: `${field} must be true or false — nothing was changed.` };
    return { value: v };
  };
  // Vectors are biometric-adjacent: stored for matching, NEVER
  // returned by any read/export surface (audit 7-10 P1).
  const vcSanitizeSummary = (summary) => {
    if (!summary || typeof summary !== "object" || Array.isArray(summary)) return null;
    const strList = (v, max, n) => Array.isArray(v)
      ? v.filter((x) => typeof x === "string").map((x) => x.slice(0, max)).slice(0, n) : [];
    const out = {
      keyPoints: strList(summary.keyPoints, 1000, 20),
      actionItems: Array.isArray(summary.actionItems)
        ? summary.actionItems.filter((a) => a && typeof a === "object")
          .map((a) => ({ text: typeof a.text === "string" ? a.text.slice(0, 1000) : (typeof a.task === "string" ? a.task.slice(0, 1000) : ""),
            ...(typeof a.speaker === "string" ? { speaker: a.speaker.slice(0, 80) } : {}),
            ...(typeof a.owner === "string" ? { owner: a.owner.slice(0, 80) } : {}) }))
          .filter((a) => a.text).slice(0, 20) : [],
      speakers: strList(summary.speakers, 80, 20),
    };
    if (typeof summary.tldr === "string") out.tldr = summary.tldr.slice(0, 2000);
    if (typeof summary.composer === "string") out.composer = summary.composer.slice(0, 40);
    out.decisions = strList(summary.decisions, 1000, 20);
    out.openQuestions = strList(summary.openQuestions, 1000, 20);
    out.topics = strList(summary.topics, 80, 20);
    if (typeof summary.composedAt === "string") out.composedAt = summary.composedAt;
    return out;
  };
  const vcPublicSegment = (g) => {
    const { vector, ...rest } = g || {};
    return { ...rest, hasVector: Array.isArray(vector) };
  };
  const vcPublicRecording = (rec) => rec ? {
    ...rec,
    segments: (rec.segments || []).map(vcPublicSegment),
    summary: vcSanitizeSummary(rec.summary),
  } : rec;
  const vcConsentOf = (params, defaultNote) => {
    if (params.consentConfirmed !== true) return null;
    const note = vcStrictStr(params.consentNote, 300, "Consent note");
    if (note.error) return { error: note.error };
    return { confirmed: true, at: vcNow(), note: note.value || defaultNote };
  };
  // Real-account resolution (Whiteboard precedent): id or username,
  // invented ids resolve to null and callers refuse.
  const vcResolveUser = (ctx, raw) => {
    if (typeof raw !== "string") return null;
    const v = raw.trim(); if (!v || v.length > 120) return null;
    const db = ctx?.db || globalThis._concordSTATE?.db || globalThis._concordDB || null;
    if (!db) return null;
    const queries = [
      ["SELECT id, username FROM users WHERE id = ? AND COALESCE(is_active, 1) = 1", "SELECT id, username FROM users WHERE lower(username) = lower(?) AND COALESCE(is_active, 1) = 1"],
      ["SELECT id, username FROM users WHERE id = ?", "SELECT id, username FROM users WHERE lower(username) = lower(?)"],
    ];
    for (const [byId, byName] of queries) {
      try {
        const row = db.prepare(byId).get(v) || db.prepare(byName).get(v);
        return row ? { id: String(row.id), username: row.username ? String(row.username) : null } : null;
      } catch (_e) { /* older users table: retry plain */ }
    }
    return null;
  };
  const vcFirstError = (...rs) => rs.find((r) => r.error)?.error || null;
  const vcList = (s, userId) => { if (!s.recordings.has(userId)) s.recordings.set(userId, []); return s.recordings.get(userId); };
  const ACTION_CUES = ["will ", "need to", "should ", "let's ", "i'll ", "we'll ", "action:", "todo", "follow up", "follow-up", "next step", "by tomorrow", "by friday", "make sure"];

  // Optional per-segment acoustic feature vector (produced client-side by the
  // same Web Audio extraction VoiceprintEnroll.tsx uses). Fully optional and
  // backward-compatible: absent/null is accepted silently, but a PRESENT
  // value that isn't a real finite-number array is honestly rejected rather
  // than silently dropped or coerced. Mirrors normVector's shape (>= 2 dims)
  // but rejects instead of filtering, since a caller that sent a vector
  // clearly intended it to be stored.
  const parseOptionalVector = (v, minDims = 2) => {
    if (v == null) return { ok: true, vector: null };
    if (!Array.isArray(v)) return { ok: false, error: "vector must be an array of numbers" };
    if (v.length < minDims) return { ok: false, error: `vector must have at least ${minDims} dimensions` };
    if (v.some((x) => typeof x !== "number" || !Number.isFinite(x))) return { ok: false, error: "vector must contain only finite numbers" };
    const nums = v.slice();
    return { ok: true, vector: nums };
  };

  function durFromSegments(segments) {
    if (segments.length === 0) return 0;
    const last = segments[segments.length - 1];
    return Math.round(last.startSec + 5);
  }

  registerLensAction("voice", "recording-create", (ctx, _a, params = {}) => {
  try {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    // Legacy path shares strip consent (audit 7-10 P1): no consent
    // confirmation, no recording record.
    const consent = vcConsentOf(params, "Everyone here knows we're recording");
    if (!consent) return { ok: false, error: "Recording consent must be confirmed first — everyone here knows we're recording." };
    if (consent.error) return { ok: false, error: consent.error };
    const fTitle = vcStrictStr(params.title, 200, "Recording title");
    const fFolder = vcStrictStr(params.folder, 80, "Folder");
    const fDur = vcStrictNum(params.durationSec, "Duration");
    const fTranscript = vcStrictStr(params.transcript, 40000, "Transcript");
    const fErr = vcFirstError(fTitle, fFolder, fDur, fTranscript);
    if (fErr) return { ok: false, error: fErr };
    const title = fTitle.value || "";
    if (!title) return { ok: false, error: "recording title required" };
    const segments = [];
    let allTimed = true;
    let unstated = false;
    if (params.segments !== undefined) {
      if (!Array.isArray(params.segments) || params.segments.length > 1000)
        {return { ok: false, error: "Segments must be a list of at most 1000 lines — nothing was saved." };}
      let prevStart = -1;
      for (const seg of params.segments) {
        if (!seg || typeof seg !== "object" || Array.isArray(seg))
          {return { ok: false, error: "Transcript lines must be records with speaker and text — nothing was saved." };}
        const gText = vcStrictStr(seg.text, 4000, "Transcript line");
        const gSpeaker = vcStrictStr(seg.speaker, 60, "Speaker name");
        const gStart = vcStrictNum(seg.startSec, "Segment start second");
        const gHigh = vcStrictBool(seg.highlighted, "Highlighted");
        const gErr = vcFirstError(gText, gSpeaker, gStart, gHigh);
        if (gErr) return { ok: false, error: gErr };
        const text = gText.value || "";
        if (!text) continue;
        const vRes = parseOptionalVector(seg.vector);
        if (!vRes.ok) return { ok: false, error: `segment vector invalid: ${vRes.error}` };
        // Timing is stated or absent — never invented 0/8/16…
        let startSec = null;
        if (gStart.value === undefined) allTimed = false;
        else {
          startSec = Math.round(gStart.value);
          if (startSec <= prevStart && segments.length > 0) allTimed = false;
          prevStart = startSec;
        }
        segments.push({
          id: vcId("sg"),
          speaker: gSpeaker.value || "Speaker 1",
          text, startSec,
          highlighted: gHigh.value === true,
          ...(vRes.vector ? { vector: vRes.vector } : {}),
        });
      }
    } else if (fTranscript.value) {
      const sentences = fTranscript.value.split(/(?<=[.!?])\s+/).filter(Boolean);
      allTimed = false;
      unstated = true;
      for (const sent of sentences) {
        if (sent.length > 4000) return { ok: false, error: "A transcript sentence is over 4000 characters — nothing was saved rather than truncating it." };
        segments.push({ id: vcId("sg"), speaker: "Speaker 1", text: sent, startSec: null, highlighted: false });
      }
    }
    const timed = segments.length > 0 && allTimed;
    if (!timed) segments.forEach((g) => { g.startSec = null; });
    const recording = {
      id: vcId("rec"),
      title,
      folder: fFolder.value || "All recordings",
      // Duration stated, or null — never last-start-plus-invented-tail.
      durationSec: fDur.value === undefined ? null : Math.round(fDur.value),
      segments,
      summary: null,
      consent,
      timing: timed
        ? { kind: "timed", source: "segment timecodes entered by you" }
        : unstated
          ? { kind: "unstated", source: "transcript entered without timecodes" }
          : { kind: "untimed", source: "segments entered without timecodes" },
      createdAt: vcNow(),
    };
    vcList(s, vcActor(ctx)).push(recording);
    saveVoice();
    return { ok: true, result: { recording: vcPublicRecording(recording) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("voice", "recording-list", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let recs = [...vcList(s, vcActor(ctx))];
    if (params.folder) recs = recs.filter((r) => r.folder === params.folder);
    recs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const recordings = recs.map((r) => ({
      id: r.id, title: r.title, folder: r.folder, durationSec: r.durationSec,
      segmentCount: r.segments.length, speakerCount: new Set(r.segments.map((g) => g.speaker)).size,
      highlightCount: r.segments.filter((g) => g.highlighted).length,
      hasSummary: !!r.summary, createdAt: r.createdAt,
    }));
    return { ok: true, result: { recordings, count: recordings.length } };
  });

  registerLensAction("voice", "recording-detail", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    return { ok: true, result: { recording: vcPublicRecording(rec) } };
  });

  registerLensAction("voice", "recording-rename", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    const rTitle = vcStrictStr(params.title, 200, "Recording title");
    const rFolder = vcStrictStr(params.folder, 80, "Folder");
    const rErr = vcFirstError(rTitle, rFolder);
    if (rErr) return { ok: false, error: rErr };
    if (!rTitle.value) return { ok: false, error: "title required" };
    rec.title = rTitle.value;
    if (rFolder.value) rec.folder = rFolder.value;
    saveVoice();
    return { ok: true, result: { recording: vcPublicRecording(rec) } };
  });

  registerLensAction("voice", "recording-delete", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = vcList(s, vcActor(ctx));
    const i = arr.findIndex((r) => r.id === params.id);
    if (i < 0) return { ok: false, error: "recording not found" };
    arr.splice(i, 1);
    // Deleting withdraws the share in the same act (audit 7-10 P1):
    // collaborators must not keep reading/commenting on a ghost.
    s.shares.delete(params.id);
    saveVoice();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("voice", "segment-edit", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.recordingId);
    if (!rec) return { ok: false, error: "recording not found" };
    const seg = rec.segments.find((g) => g.id === params.segmentId);
    if (!seg) return { ok: false, error: "segment not found" };
    const eText = vcStrictStr(params.text, 4000, "Transcript line");
    const eSpeaker = vcStrictStr(params.speaker, 60, "Speaker name");
    const eErr = vcFirstError(eText, eSpeaker);
    if (eErr) return { ok: false, error: eErr };
    if (eText.value) seg.text = eText.value;
    if (eSpeaker.value) seg.speaker = eSpeaker.value;
    rec.summary = null; // transcript changed — invalidate summary
    saveVoice();
    return { ok: true, result: { segment: vcPublicSegment(seg) } };
  });

  registerLensAction("voice", "highlight-toggle", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.recordingId);
    if (!rec) return { ok: false, error: "recording not found" };
    const seg = rec.segments.find((g) => g.id === params.segmentId);
    if (!seg) return { ok: false, error: "segment not found" };
    seg.highlighted = !seg.highlighted;
    saveVoice();
    return { ok: true, result: { segmentId: seg.id, highlighted: seg.highlighted } };
  });

  // recording-summary — deterministic transcript summary + action items.
  registerLensAction("voice", "recording-summary", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    if (rec.segments.length === 0) return { ok: false, error: "recording has no transcript" };
    // Highlights are explicit summary points — the user's own picks,
    // kept as marked. Otherwise (FIX-voice-010): the old fallback
    // repeated the five LONGEST segments verbatim as "key points" —
    // whole multi-sentence blocks copied from the transcript, which
    // is a quote list, not a summary. The deterministic fallback now
    // does sentence-level extractive scoring (Luhn-style): split the
    // transcript into sentences, score each by the transcript-wide
    // frequency of its content words, and take the most central
    // sentences (deduped, in transcript order). For the abstractive
    // summary, recording-summary-llm remains the opt-in path.
    const highlighted = rec.segments.filter((g) => g.highlighted);
    let keyPoints;
    if (highlighted.length > 0) {
      keyPoints = highlighted.map((g) => g.text.slice(0, 200));
    } else {
      const STOP = new Set(["the", "a", "an", "and", "or", "but", "of", "to", "in", "on", "for", "with", "is", "are", "was", "were", "be", "it", "its", "this", "that", "we", "you", "i", "they", "he", "she", "so", "as", "at", "by", "from", "have", "has", "had", "will", "would", "can", "could", "should", "our", "your", "their", "there", "here", "what", "when", "how", "all", "any", "if", "then", "than", "too", "very", "just"]);
      const sentences = [];
      for (const g of rec.segments) {
        for (const part of String(g.text).split(/(?<=[.!?])\s+/)) {
          const text = part.trim();
          if (text) sentences.push({ text, startSec: g.startSec });
        }
      }
      const freq = new Map();
      const wordsOf = (t) => t.toLowerCase().replace(/[^a-z0-9\s'-]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w));
      for (const s of sentences) for (const w of wordsOf(s.text)) freq.set(w, (freq.get(w) || 0) + 1);
      const seenNorm = new Set();
      const scored = [];
      sentences.forEach((s, idx) => {
        const norm = s.text.toLowerCase().replace(/\s+/g, " ");
        if (seenNorm.has(norm)) return;
        seenNorm.add(norm);
        const ws = wordsOf(s.text);
        if (ws.length === 0) return;
        const score = ws.reduce((n, w) => n + (freq.get(w) || 0), 0) / Math.sqrt(ws.length);
        scored.push({ ...s, idx, score });
      });
      keyPoints = scored
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .sort((a, b) => a.idx - b.idx)
        .map((s) => s.text.slice(0, 200));
    }
    const actionItems = [];
    for (const g of rec.segments) {
      const low = g.text.toLowerCase();
      if (ACTION_CUES.some((c) => low.includes(c))) {
        actionItems.push({ text: g.text.slice(0, 200), speaker: g.speaker });
      }
    }
    const summary = {
      keyPoints,
      actionItems: actionItems.slice(0, 12),
      speakers: [...new Set(rec.segments.map((g) => g.speaker))],
      composedAt: vcNow(),
    };
    rec.summary = summary;
    saveVoice();
    return { ok: true, result: { summary } };
  });

  registerLensAction("voice", "transcript-search", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const q = vcClean(params.query, 100).toLowerCase();
    if (!q) return { ok: false, error: "query required" };
    const hits = [];
    for (const rec of vcList(s, vcActor(ctx))) {
      for (const g of rec.segments) {
        if (g.text.toLowerCase().includes(q)) {
          hits.push({ recordingId: rec.id, recordingTitle: rec.title, segmentId: g.id, speaker: g.speaker, text: g.text.slice(0, 200), startSec: g.startSec });
        }
      }
    }
    return { ok: true, result: { hits, count: hits.length } };
  });

  registerLensAction("voice", "voice-dashboard", (ctx, _a, _params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const recs = vcList(s, vcActor(ctx));
    const totalSec = recs.reduce((n, r) => n + r.durationSec, 0);
    return {
      ok: true,
      result: {
        recordings: recs.length,
        totalMinutes: Math.round(totalSec / 60),
        totalSegments: recs.reduce((n, r) => n + r.segments.length, 0),
        highlights: recs.reduce((n, r) => n + r.segments.filter((g) => g.highlighted).length, 0),
        summarized: recs.filter((r) => r.summary).length,
        folders: [...new Set(recs.map((r) => r.folder))].length,
      },
    };
  });

  // ─── Live in-browser transcription substrate ─────────────────────────
  // The browser streams ASR words via SpeechRecognition; the backend
  // persists each interim/final word into a live session that can be
  // finalised into a regular recording.
  const liveList = (s, userId) => { if (!s.liveSessions.has(userId)) s.liveSessions.set(userId, []); return s.liveSessions.get(userId); };

  registerLensAction("voice", "live-start", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const consent = vcConsentOf(params, "Everyone here knows we're recording");
    if (!consent) return { ok: false, error: "Recording consent must be confirmed first — everyone here knows we're recording." };
    if (consent.error) return { ok: false, error: consent.error };
    const lTitle = vcStrictStr(params.title, 200, "Live session title");
    const lLang = vcStrictStr(params.language, 16, "Language");
    const lErr = vcFirstError(lTitle, lLang);
    if (lErr) return { ok: false, error: lErr };
    const title = lTitle.value || `Live session ${new Date().toLocaleString()}`;
    const session = {
      id: vcId("live"),
      title,
      consent,
      language: lLang.value || "en-US",
      status: "live",
      words: [],
      startedAt: vcNow(),
      finalizedAt: null,
      endedAt: null,
      recordingId: null,
    };
    liveList(s, vcActor(ctx)).unshift(session);
    saveVoice();
    return { ok: true, result: { session } };
  });

  registerLensAction("voice", "live-append", (ctx, _a, params = {}) => {
  try {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const session = liveList(s, vcActor(ctx)).find((g) => g.id === params.sessionId);
    if (!session) return { ok: false, error: "live session not found" };
    if (session.status !== "live") return { ok: false, error: `session is ${session.status} — not live` };
    const wText = vcStrictStr(params.text, 8000, "Live line");
    const wSpeaker = vcStrictStr(params.speaker, 60, "Speaker name");
    const wAt = vcStrictNum(params.atSec, "Elapsed seconds");
    const wFinal = vcStrictBool(params.isFinal, "Final line");
    const wErr = vcFirstError(wText, wSpeaker, wAt, wFinal);
    if (wErr) return { ok: false, error: wErr };
    const text = wText.value || "";
    if (!text) return { ok: false, error: "text required" };
    const vRes = parseOptionalVector(params.vector);
    if (!vRes.ok) return { ok: false, error: `vector invalid: ${vRes.error}` };
    const word = {
      id: vcId("lw"),
      text,
      isFinal: wFinal.value !== false,
      speaker: wSpeaker.value || "Speaker 1",
      atSec: wAt.value === undefined ? 0 : Math.round(wAt.value),
      addedAt: vcNow(),
      ...(vRes.vector ? { vector: vRes.vector } : {}),
    };
    // Interim chunks replace the trailing interim word; finals append.
    const last = session.words[session.words.length - 1];
    if (!word.isFinal && last && !last.isFinal) session.words[session.words.length - 1] = word;
    else session.words.push(word);
    saveVoice();
    const { vector: _wv, ...publicWord } = word;
    return { ok: true, result: { wordCount: session.words.length, accepted: publicWord } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("voice", "live-detail", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const session = liveList(s, vcActor(ctx)).find((g) => g.id === params.sessionId);
    if (!session) return { ok: false, error: "live session not found" };
    return { ok: true, result: { session: { ...session, words: session.words.map(({ vector, ...w }) => w) } } };
  });

  registerLensAction("voice", "live-list", (ctx, _a, _params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sessions = liveList(s, vcActor(ctx)).map((g) => ({
      id: g.id, title: g.title, language: g.language, status: g.status,
      wordCount: g.words.length, startedAt: g.startedAt, finalizedAt: g.finalizedAt, endedAt: g.endedAt || null, recordingId: g.recordingId,
    }));
    return { ok: true, result: { sessions, count: sessions.length } };
  });

  registerLensAction("voice", "live-finalize", (ctx, _a, params = {}) => {
  try {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const session = liveList(s, userId).find((g) => g.id === params.sessionId);
    if (!session) return { ok: false, error: "live session not found" };
    if (session.status === "finalized") return { ok: false, error: "session already finalized" };
    const finals = session.words.filter((w) => w.isFinal);
    if (finals.length === 0) return { ok: false, error: "no final words to finalize" };
    // Group consecutive finals by speaker into transcript segments. Each
    // word may carry an optional acoustic .vector (from a live audio tap);
    // when it does, fold it into the segment's vector via a running mean —
    // the exact same accumulation shape voiceprint-enroll uses for
    // re-enrollment refinement (existing.vector = weighted-average, sample
    // count tracked alongside). This is what makes recording-auto-label-
    // speakers reachable on a finalized live/meeting recording.
    const segments = [];
    let cur = null;
    let curVectorCount = 0;
    for (const w of finals) {
      if (!cur || cur.speaker !== w.speaker) {
        if (cur) segments.push(cur);
        cur = { id: vcId("sg"), speaker: w.speaker, text: w.text, startSec: w.atSec, highlighted: false };
        curVectorCount = 0;
        if (Array.isArray(w.vector)) { cur.vector = w.vector.slice(); curVectorCount = 1; }
      } else {
        cur.text = `${cur.text} ${w.text}`.trim();
        if (Array.isArray(w.vector)) {
          if (curVectorCount > 0 && Array.isArray(cur.vector)) {
            const n = curVectorCount + 1;
            cur.vector = cur.vector.map((x, i) => (x * curVectorCount + (w.vector[i] ?? x)) / n);
            curVectorCount = n;
          } else {
            cur.vector = w.vector.slice();
            curVectorCount = 1;
          }
        }
      }
    }
    if (cur) segments.push(cur);
    const recording = {
      id: vcId("rec"),
      title: session.title,
      folder: "Live sessions",
      timing: { kind: "live", source: "live session elapsed seconds" },
      // Last stated elapsed second; no invented tail duration.
      durationSec: segments.length ? Math.round(segments[segments.length - 1].startSec || 0) : null,
      summary: null,
      consent: session.consent || null,
      segments,
      createdAt: vcNow(),
    };
    vcList(s, userId).push(recording);
    session.status = "finalized";
    session.finalizedAt = vcNow();
    session.recordingId = recording.id;
    saveVoice();
    return { ok: true, result: { recording: vcPublicRecording(recording), sessionId: session.id } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // F6/D5: End is distinct from Save. live-finalize mints a recording and
  // refuses a session with no final words — so without an end path, an
  // empty or mic-less session could never leave status "live". live-end
  // closes the session in place: words preserved, no recording minted.
  registerLensAction("voice", "live-end", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const session = liveList(s, vcActor(ctx)).find((g) => g.id === params.sessionId);
    if (!session) return { ok: false, error: "live session not found" };
    if (session.status === "finalized") return { ok: false, error: "session already saved as a recording" };
    if (session.status === "ended") return { ok: false, error: "session already ended" };
    session.status = "ended";
    session.endedAt = vcNow();
    saveVoice();
    return { ok: true, result: { sessionId: session.id, status: session.status, wordCount: session.words.length } };
  });

  // ─── LLM-written meeting summary (opt-in) ────────────────────────────
  registerLensAction("voice", "recording-summary-llm", async (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    if (rec.segments.length === 0) return { ok: false, error: "recording has no transcript" };
    if (!ctx?.llm?.chat) return { ok: false, error: "llm unavailable — use recording-summary for the deterministic summary" };
    const transcript = rec.segments
      .map((g) => `${g.speaker}: ${g.text}`)
      .join("\n")
      .slice(0, 12000);
    const sys = `You summarize meeting transcripts. Output ONLY JSON, no prose, no fences:
{"tldr":"2-3 sentence overview","keyPoints":["..."],"decisions":["..."],"actionItems":[{"task":"...","owner":"speaker name or Unassigned"}],"openQuestions":["..."],"topics":["..."]}
Only use information present in the transcript. Do not invent owners or decisions.`;
    try {
      const llmRes = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          { role: "user", content: `Transcript:\n${transcript}\n\nSummarize.` },
        ],
        temperature: 0.2, maxTokens: 1600, slot: "subconscious",
      });
      const raw = String(llmRes?.text || llmRes?.content || "").trim();
      let parsed = null;
      try {
        const m = raw.match(/\{[\s\S]*\}/);
        if (m) parsed = JSON.parse(m[0]);
      } catch (_e) { parsed = null; }
      if (!parsed || !parsed.tldr) return { ok: false, error: "could not parse llm summary", raw: raw.slice(0, 200) };
      const summary = {
        composer: "llm",
        tldr: vcClean(parsed.tldr, 1000),
        keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints.map((p) => vcClean(p, 300)).filter(Boolean).slice(0, 20) : [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions.map((p) => vcClean(p, 300)).filter(Boolean).slice(0, 20) : [],
        actionItems: Array.isArray(parsed.actionItems)
          ? parsed.actionItems.map((a) => ({ task: vcClean(a?.task, 300), owner: vcClean(a?.owner, 80) || "Unassigned" })).filter((a) => a.task).slice(0, 20)
          : [],
        openQuestions: Array.isArray(parsed.openQuestions) ? parsed.openQuestions.map((p) => vcClean(p, 300)).filter(Boolean).slice(0, 20) : [],
        topics: Array.isArray(parsed.topics) ? parsed.topics.map((p) => vcClean(p, 80)).filter(Boolean).slice(0, 20) : [],
        speakers: [...new Set(rec.segments.map((g) => g.speaker))],
        composedAt: vcNow(),
      };
      rec.summary = summary;
      saveVoice();
      return { ok: true, result: { summary } };
    } catch (e) {
      return { ok: false, error: e?.message || "llm summary failed" };
    }
  });

  // ─── Automatic speaker identification (voice-print) ──────────────────
  // A voice-print is a lightweight acoustic fingerprint of a known
  // speaker. The browser computes a feature vector (pitch / energy /
  // spectral-centroid means via the Web Audio API) and registers it
  // here; later segments are matched by nearest-neighbour distance.
  const printList = (s, userId) => { if (!s.voicePrints.has(userId)) s.voicePrints.set(userId, []); return s.voicePrints.get(userId); };
  const normVector = (v) => {
    if (!Array.isArray(v) || v.length < 2 || v.length > 512) return null;
    if (v.some((x) => typeof x !== "number" || !Number.isFinite(x))) return null;
    return v.slice();
  };
  const vcPublicPrint = (p, consent) => ({
    id: p.id, name: p.name, sampleCount: p.sampleCount,
    dimensions: Array.isArray(p.vector) ? p.vector.length : 0,
    createdAt: p.createdAt, updatedAt: p.updatedAt,
    consent: consent || p.consent || null,
  });
  const vectorDistance = (a, b) => {
    const n = Math.min(a.length, b.length);
    let sum = 0;
    for (let i = 0; i < n; i++) { const d = a[i] - b[i]; sum += d * d; }
    return Math.sqrt(sum);
  };

  registerLensAction("voice", "voiceprint-enroll", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (params.consentConfirmed !== true) {
      return { ok: false, error: "Voiceprint enrollment needs the speaker's recorded agreement first." };
    }
    const vName = vcStrictStr(params.name, 80, "Speaker name");
    const vNote = vcStrictStr(params.consentNote, 300, "Consent note");
    const vErr = vcFirstError(vName, vNote);
    if (vErr) return { ok: false, error: vErr };
    const name = vName.value || "";
    if (!name) return { ok: false, error: "speaker name required" };
    const vector = normVector(params.vector);
    if (!vector) return { ok: false, error: "vector required (numeric array of >= 2 acoustic features)" };
    const userId = vcActor(ctx);
    const arr = printList(s, userId);
    const consent = { confirmed: true, at: vcNow(), note: vNote.value || "Speaker agreed to voiceprint enrollment" };
    const existing = arr.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      // Running mean — re-enrollment refines the print.
      const n = existing.sampleCount + 1;
      existing.vector = existing.vector.map((x, i) => (x * existing.sampleCount + (vector[i] ?? x)) / n);
      existing.sampleCount = n;
      existing.updatedAt = vcNow();
      existing.consent = consent;
      saveVoice();
      return { ok: true, result: { voicePrint: vcPublicPrint(existing, consent), refined: true } };
    }
    const print = { id: vcId("vp"), name, vector, sampleCount: 1, createdAt: vcNow(), updatedAt: vcNow(), consent };
    arr.push(print);
    saveVoice();
    return { ok: true, result: { voicePrint: vcPublicPrint(print, consent), refined: false } };
  });

  registerLensAction("voice", "voiceprint-list", (ctx, _a, _params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const prints = printList(s, vcActor(ctx)).map((p) => ({
      id: p.id, name: p.name, sampleCount: p.sampleCount, dimensions: p.vector.length, updatedAt: p.updatedAt,
    }));
    return { ok: true, result: { voicePrints: prints, count: prints.length } };
  });

  registerLensAction("voice", "voiceprint-delete", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = printList(s, vcActor(ctx));
    const i = arr.findIndex((p) => p.id === params.id);
    if (i < 0) return { ok: false, error: "voice print not found" };
    arr.splice(i, 1);
    saveVoice();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("voice", "voiceprint-identify", (ctx, _a, params = {}) => {
  try {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const vector = normVector(params.vector);
    if (!vector) return { ok: false, error: "vector required (numeric array of acoustic features)" };
    const prints = printList(s, vcActor(ctx));
    if (prints.length === 0) return { ok: true, result: { matched: false, reason: "no enrolled voice prints" } };
    const threshold = typeof params.threshold === "number" && Number.isFinite(params.threshold) && params.threshold > 0 ? params.threshold : 0.35;
    const ranked = prints
      .map((p) => ({ id: p.id, name: p.name, distance: Math.round(vectorDistance(p.vector, vector) * 1000) / 1000 }))
      .sort((a, b) => a.distance - b.distance);
    const best = ranked[0];
    const matched = best.distance <= threshold;
    return {
      ok: true,
      result: {
        matched,
        speaker: matched ? best.name : null,
        confidence: matched ? Math.round((1 - best.distance / threshold) * 100) / 100 : 0,
        bestDistance: best.distance,
        candidates: ranked.slice(0, 5),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Apply identified speakers across a recording's segments by matching
  // each segment's stored acoustic vector against enrolled voice prints.
  registerLensAction("voice", "recording-auto-label-speakers", (ctx, _a, params = {}) => {
  try {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const rec = vcList(s, userId).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    const prints = printList(s, userId);
    if (prints.length === 0) return { ok: false, error: "no enrolled voice prints — enroll speakers first" };
    const threshold = typeof params.threshold === "number" && Number.isFinite(params.threshold) && params.threshold > 0 ? params.threshold : 0.35;
    let relabeled = 0;
    const unmatched = [];
    // Per-segment detail (which segment matched which enrolled print, and at
    // what distance/confidence) so the UI can render a real result instead
    // of just a count — the segments themselves already carry the applied
    // label via seg.speaker/seg.speakerSource below.
    const matches = [];
    for (const seg of rec.segments) {
      const v = normVector(seg.vector);
      if (!v) {
        unmatched.push(seg.id);
        matches.push({ segmentId: seg.id, matched: false, reason: "no_vector", speaker: seg.speaker });
        continue;
      }
      const ranked = prints
        .map((p) => ({ name: p.name, distance: Math.round(vectorDistance(p.vector, v) * 1000) / 1000 }))
        .sort((a, b) => a.distance - b.distance);
      const best = ranked[0];
      if (best && best.distance <= threshold) {
        if (seg.speaker !== best.name) relabeled += 1;
        seg.speaker = best.name;
        seg.speakerSource = "voiceprint";
        matches.push({
          segmentId: seg.id,
          matched: true,
          speaker: best.name,
          distance: best.distance,
          confidence: Math.round((1 - best.distance / threshold) * 100) / 100,
        });
      } else {
        unmatched.push(seg.id);
        matches.push({ segmentId: seg.id, matched: false, reason: "no_print_within_threshold", bestDistance: best ? best.distance : null, speaker: seg.speaker });
      }
    }
    if (relabeled > 0) rec.summary = null;
    saveVoice();
    return { ok: true, result: { relabeled, unmatched: unmatched.length, totalSegments: rec.segments.length, matches } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── Calendar / meeting-bot integration ──────────────────────────────
  // Schedule meetings; a "bot" join records the meeting by attaching a
  // live transcription session that finalises into a recording.
  const meetList = (s, userId) => { if (!s.meetings.has(userId)) s.meetings.set(userId, []); return s.meetings.get(userId); };

  registerLensAction("voice", "meeting-schedule", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const mTitle = vcStrictStr(params.title, 200, "Meeting title");
    const mStart = vcStrictStr(params.startAt, 40, "Meeting start");
    if (params.durationMin !== undefined && !(typeof params.durationMin === "number" && Number.isFinite(params.durationMin) && params.durationMin > 0)) {
      return { ok: false, error: "invalid_input", message: "Duration must be a number of minutes greater than 0." };
    }
    const mDur = vcStrictNum(params.durationMin, "Duration minutes");
    const mUrl = vcStrictStr(params.meetingUrl, 500, "Meeting link");
    const mAuto = vcStrictBool(params.autoRecord, "Auto-record");
    const mErr = vcFirstError(mTitle, mStart, mDur, mUrl, mAuto);
    if (mErr) return { ok: false, error: mErr };
    if (params.attendees !== undefined && (!Array.isArray(params.attendees) || params.attendees.length > 50
      || params.attendees.some((a) => typeof a !== "string" || a.trim().length > 120)))
      {return { ok: false, error: "Attendees must be a list of at most 50 names — nothing was scheduled." };}
    const title = mTitle.value || "";
    if (!title) return { ok: false, error: "meeting title required" };
    const startAt = mStart.value || "";
    if (!startAt || Number.isNaN(Date.parse(startAt))) return { ok: false, error: "valid startAt (ISO datetime) required" };
    // Auto-record is opt-in with consent, never the default.
    if (mAuto.value === true && params.consentConfirmed !== true)
      {return { ok: false, error: "Auto-record needs recorded consent first — everyone here knows we're recording." };}
    const meeting = {
      id: vcId("mtg"),
      title,
      startAt: new Date(startAt).toISOString(),
      durationMin: mDur.value === undefined ? 30 : Math.round(mDur.value),
      meetingUrl: mUrl.value || "",
      attendees: (params.attendees || []).map((a) => a.trim()).filter(Boolean),
      autoRecord: mAuto.value === true,
      botStatus: "scheduled", // scheduled -> joined -> recorded
      liveSessionId: null,
      recordingId: null,
      createdAt: vcNow(),
    };
    meetList(s, vcActor(ctx)).unshift(meeting);
    saveVoice();
    return { ok: true, result: { meeting } };
  });

  registerLensAction("voice", "meeting-list", (ctx, _a, params = {}) => {
  try {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let meetings = [...meetList(s, vcActor(ctx))];
    if (params.upcoming) {
      const now = Date.now();
      meetings = meetings.filter((m) => Date.parse(m.startAt) >= now);
    }
    meetings.sort((a, b) => a.startAt.localeCompare(b.startAt));
    return { ok: true, result: { meetings, count: meetings.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("voice", "meeting-cancel", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = meetList(s, vcActor(ctx));
    const i = arr.findIndex((m) => m.id === params.id);
    if (i < 0) return { ok: false, error: "meeting not found" };
    arr.splice(i, 1);
    saveVoice();
    return { ok: true, result: { deleted: params.id } };
  });

  // The meeting bot "joins": it opens a live transcription session the
  // browser then streams ASR words into via voice.live-append.
  registerLensAction("voice", "meeting-bot-join", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const meeting = meetList(s, userId).find((m) => m.id === params.id);
    if (!meeting) return { ok: false, error: "meeting not found" };
    if (meeting.botStatus === "joined") return { ok: false, error: "bot already joined this meeting" };
    if (meeting.botStatus === "recorded") return { ok: false, error: "meeting already recorded" };
    const consent = vcConsentOf(params, "Everyone here knows we're recording");
    if (!consent) return { ok: false, error: "Recording consent must be confirmed first — everyone here knows we're recording." };
    if (consent.error) return { ok: false, error: consent.error };
    const jLang = vcStrictStr(params.language, 16, "Language");
    if (jLang.error) return { ok: false, error: jLang.error };
    const session = {
      id: vcId("live"),
      title: `${meeting.title} (meeting)`,
      consent,
      language: jLang.value || "en-US",
      status: "live",
      words: [],
      startedAt: vcNow(),
      finalizedAt: null,
      recordingId: null,
      meetingId: meeting.id,
    };
    liveList(s, userId).unshift(session);
    meeting.botStatus = "joined";
    meeting.liveSessionId = session.id;
    saveVoice();
    return { ok: true, result: { meeting, session } };
  });

  // The bot "leaves": finalise the attached live session into a recording.
  registerLensAction("voice", "meeting-bot-finalize", (ctx, _a, params = {}) => {
  try {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const meeting = meetList(s, userId).find((m) => m.id === params.id);
    if (!meeting) return { ok: false, error: "meeting not found" };
    if (meeting.botStatus !== "joined" || !meeting.liveSessionId) return { ok: false, error: "bot has not joined this meeting" };
    const session = liveList(s, userId).find((g) => g.id === meeting.liveSessionId);
    if (!session) return { ok: false, error: "live session for this meeting is missing" };
    const finals = session.words.filter((w) => w.isFinal);
    if (finals.length === 0) return { ok: false, error: "no transcript captured for this meeting" };
    const segments = [];
    let cur = null;
    for (const w of finals) {
      if (!cur || cur.speaker !== w.speaker) {
        if (cur) segments.push(cur);
        cur = { id: vcId("sg"), speaker: w.speaker, text: w.text, startSec: w.atSec, highlighted: false };
      } else {
        cur.text = `${cur.text} ${w.text}`.trim();
      }
    }
    if (cur) segments.push(cur);
    const recording = {
      id: vcId("rec"),
      title: meeting.title,
      folder: "Meetings",
      timing: { kind: "live", source: "meeting live session elapsed seconds" },
      durationSec: segments.length ? Math.round(segments[segments.length - 1].startSec || 0) : null,
      consent: session.consent || null,
      summary: null,
      segments,
      createdAt: vcNow(),
    };
    vcList(s, userId).push(recording);
    session.status = "finalized";
    session.finalizedAt = vcNow();
    session.recordingId = recording.id;
    meeting.botStatus = "recorded";
    meeting.recordingId = recording.id;
    saveVoice();
    return { ok: true, result: { meeting, recording: vcPublicRecording(recording) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── Share a recording + comment on segments ─────────────────────────
  registerLensAction("voice", "recording-share", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const rec = vcList(s, userId).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    let share = s.shares.get(rec.id);
    const baseCollaborators = share ? share.collaborators : [];
    if (params.collaborators !== undefined) {
      if (!Array.isArray(params.collaborators) || params.collaborators.length > 50)
        {return { ok: false, error: "Collaborators must be a list of at most 50 account ids or usernames — nothing was shared rather than silently dropping people." };}
      // Resolve every name to a real account BEFORE adding anyone;
      // ghosts/objects refuse the whole share (audit 7-10).
      const resolved = [];
      for (const c of params.collaborators) {
        if (typeof c !== "string" || !c.trim() || c.trim().length > 120)
          {return { ok: false, error: "Collaborators must be account ids or usernames as text — nothing was shared." };}
        const user = vcResolveUser(ctx, c);
        if (!user) return { ok: false, error: `No Concord account found for "${c.trim().slice(0, 60)}" — nothing was shared. Check the account id or username.` };
        if (user.id !== userId && !resolved.includes(user.id)) resolved.push(user.id);
      }
      const merged = [...baseCollaborators];
      for (const id of resolved) if (!merged.includes(id)) merged.push(id);
      if (merged.length > 50)
        {return { ok: false, error: "A strip can be shared with at most 50 accounts — nothing was shared rather than silently dropping people." };}
      if (!share) {
        share = { id: vcId("share"), recordingId: rec.id, ownerId: userId, collaborators: [], comments: [], createdAt: vcNow() };
        s.shares.set(rec.id, share);
      }
      share.collaborators = merged;
    } else if (!share) {
      share = { id: vcId("share"), recordingId: rec.id, ownerId: userId, collaborators: [], comments: [], createdAt: vcNow() };
      s.shares.set(rec.id, share);
    }
    saveVoice();
    return { ok: true, result: { share } };
  });

  registerLensAction("voice", "recording-unshare", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const rec = vcList(s, userId).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    const share = s.shares.get(rec.id);
    if (!share) return { ok: false, error: "recording is not shared" };
    if (params.collaborator !== undefined) {
      if (typeof params.collaborator !== "string" || !params.collaborator.trim())
        {return { ok: false, error: "Collaborator must be an account id as text — nothing was changed." };}
      const cid = params.collaborator.trim();
      share.collaborators = share.collaborators.filter((c) => c !== cid);
      saveVoice();
      return { ok: true, result: { share } };
    }
    s.shares.delete(rec.id);
    saveVoice();
    return { ok: true, result: { unshared: rec.id } };
  });

  registerLensAction("voice", "share-detail", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const recId = vcClean(params.recordingId, 80);
    // IDOR guard — matches segment-comment-add/-delete's established gate: the
    // caller must own the recording OR be a listed collaborator on its share.
    // Without this, any authenticated caller who knew (or enumerated) another
    // user's recordingId could read the full share record — collaborator list
    // + every segment comment on that recording — via a raw macro call, even
    // though the frontend only ever calls this after opening a recording it
    // already owns (recording-detail is itself owner-scoped).
    const ownsIt = vcList(s, userId).some((r) => r.id === recId);
    const share = s.shares.get(recId);
    // A share whose recording is gone is a ghost — prune + refuse.
    if (share && !(s.recordings.get(share.ownerId) || []).some((r) => r.id === recId)) {
      s.shares.delete(recId); saveVoice();
      return { ok: false, error: "recording not found or not shared with you" };
    }
    if (!ownsIt && !(share && share.collaborators.includes(userId))) {
      return { ok: false, error: "recording not found or not shared with you" };
    }
    if (!share) return { ok: true, result: { shared: false, share: null } };
    return { ok: true, result: { shared: true, share } };
  });

  registerLensAction("voice", "segment-comment-add", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const recId = vcClean(params.recordingId, 80);
    // The recording must belong to the caller, or the caller must be a collaborator.
    const ownsIt = vcList(s, userId).some((r) => r.id === recId);
    let share = s.shares.get(recId);
    const ownerRec = share
      ? (s.recordings.get(share.ownerId) || []).find((r) => r.id === recId)
      : vcList(s, userId).find((r) => r.id === recId);
    if (!ownerRec) {
      if (share) { s.shares.delete(recId); saveVoice(); }
      return { ok: false, error: "recording not found or not shared with you" };
    }
    if (!ownsIt && !(share && share.collaborators.includes(userId))) {
      return { ok: false, error: "recording not found or not shared with you" };
    }
    if (!share) {
      share = { id: vcId("share"), recordingId: recId, ownerId: userId, collaborators: [], comments: [], createdAt: vcNow() };
      s.shares.set(recId, share);
    }
    const fSeg = vcStrictStr(params.segmentId, 80, "Segment id");
    const fBody = vcStrictStr(params.body, 2000, "Comment");
    const fErr = vcFirstError(fSeg, fBody);
    if (fErr) return { ok: false, error: fErr };
    const segmentId = fSeg.value || "";
    if (!segmentId) return { ok: false, error: "segmentId required" };
    if (!ownerRec.segments.some((g) => g.id === segmentId))
      {return { ok: false, error: "That segment is not on this recording — nothing was posted." };}
    const body = fBody.value || "";
    if (!body) return { ok: false, error: "comment body required" };
    const comment = {
      id: vcId("cmt"),
      segmentId,
      authorId: userId,
      body,
      createdAt: vcNow(),
    };
    share.comments.push(comment);
    saveVoice();
    return { ok: true, result: { comment, commentCount: share.comments.length } };
  });

  registerLensAction("voice", "segment-comments-list", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const recId = vcClean(params.recordingId, 80);
    // Same IDOR guard as share-detail above — owner or collaborator only.
    const ownsIt = vcList(s, userId).some((r) => r.id === recId);
    const share = s.shares.get(recId);
    if (share && !(s.recordings.get(share.ownerId) || []).some((r) => r.id === recId)) {
      s.shares.delete(recId); saveVoice();
      return { ok: false, error: "recording not found or not shared with you" };
    }
    if (!ownsIt && !(share && share.collaborators.includes(userId))) {
      return { ok: false, error: "recording not found or not shared with you" };
    }
    if (!share) return { ok: true, result: { comments: [], count: 0 } };
    let comments = share.comments;
    if (params.segmentId) {
      const sid = vcClean(params.segmentId, 80);
      comments = comments.filter((c) => c.segmentId === sid);
    }
    return { ok: true, result: { comments, count: comments.length } };
  });

  registerLensAction("voice", "segment-comment-delete", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const recId = vcClean(params.recordingId, 80);
    const share = s.shares.get(recId);
    if (!share) return { ok: false, error: "recording is not shared" };
    const idx = share.comments.findIndex((c) => c.id === params.commentId);
    if (idx < 0) return { ok: false, error: "comment not found" };
    if (share.comments[idx].authorId !== userId && share.ownerId !== userId) {
      return { ok: false, error: "only the comment author or recording owner can delete this comment" };
    }
    share.comments.splice(idx, 1);
    saveVoice();
    return { ok: true, result: { deleted: params.commentId } };
  });

  // ─── Multi-language transcription + translation ──────────────────────
  // Translates a recording's transcript via the free, keyless MyMemory
  // translation API. Returns translated segments without mutating the
  // original; pass persist:true to store the translation on the record.
  const LANG_CODE_RE = /^[a-z]{2}(-[a-zA-Z]{2,8})?$/;

  registerLensAction("voice", "transcript-translate", async (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    if (rec.segments.length === 0) return { ok: false, error: "recording has no transcript" };
    const target = vcClean(params.targetLang, 16);
    if (!target || !LANG_CODE_RE.test(target)) {
      return { ok: false, error: "valid targetLang required (e.g. 'es', 'fr', 'ja')" };
    }
    const source = vcClean(params.sourceLang, 16) || "en";
    if (!LANG_CODE_RE.test(source)) return { ok: false, error: "invalid sourceLang" };
    const srcShort = source.split("-")[0];
    const tgtShort = target.split("-")[0];
    if (srcShort === tgtShort) return { ok: false, error: "source and target language are the same" };
    const limit = Math.min(rec.segments.length, 60); // MyMemory free-tier guard
    const translated = [];
    try {
      for (let i = 0; i < limit; i++) {
        const seg = rec.segments[i];
        const q = (seg.text || "").slice(0, 480);
        if (!q) { translated.push({ id: seg.id, speaker: seg.speaker, startSec: seg.startSec, text: "", translated: "" }); continue; }
        const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=${encodeURIComponent(srcShort)}|${encodeURIComponent(tgtShort)}`;
        const data = await cachedFetchJson(url, { ttlMs: 24 * 60 * 60 * 1000, timeoutMs: 8000 });
        const out = data?.responseData?.translatedText;
        if (!out || data?.responseStatus >= 400) {
          return { ok: false, error: `translation failed: ${data?.responseDetails || "upstream error"}` };
        }
        translated.push({ id: seg.id, speaker: seg.speaker, startSec: seg.startSec, text: q, translated: String(out) });
      }
    } catch (e) {
      return { ok: false, error: `translation service error: ${e?.message || "unreachable"}` };
    }
    const translation = {
      sourceLang: srcShort,
      targetLang: tgtShort,
      segments: translated,
      partial: rec.segments.length > limit,
      translatedAt: vcNow(),
    };
    if (params.persist) {
      if (!Array.isArray(rec.translations)) rec.translations = [];
      rec.translations = rec.translations.filter((t) => t.targetLang !== tgtShort);
      rec.translations.push(translation);
      saveVoice();
    }
    return { ok: true, result: { translation } };
  });

  registerLensAction("voice", "transcript-translations-list", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    const translations = Array.isArray(rec.translations) ? rec.translations : [];
    return {
      ok: true,
      result: {
        translations: translations.map((t) => ({
          sourceLang: t.sourceLang, targetLang: t.targetLang,
          segmentCount: t.segments.length, partial: t.partial, translatedAt: t.translatedAt,
        })),
        count: translations.length,
      },
    };
  });
  // ─── Spectrograph strip substrate (approved look 2026-12-22) ──────
  // Honesty rules: a strip is drawn only from stored audio peaks or
  // stated timecodes; untimed/legacy transcripts get no strip and no
  // invented timecodes (board returns startSec null). Creating a
  // strip requires a recorded consent confirmation. Voiceprint
  // enrollment through the strip requires recorded agreement; the
  // board/export never return vectors. Sharing notifies nobody.
  const stripReceipts = (s) => {
    if (!(s.stripReceipts instanceof Map)) s.stripReceipts = new Map();
    return s.stripReceipts;
  };
  const validWaveform = (w) => Array.isArray(w) && w.length >= 8 && w.length <= 480
    && w.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1);
  // Attach only media the caller actually uploaded (audit 7-10):
  // arbitrary/other-owned media ids refuse. Peaks are decoded in the
  // browser; the server verifies ownership, it does not re-decode —
  // notes say exactly that.
  const cleanAudio = (audio, userId) => {
    if (!audio) return { ok: true, audio: null };
    if (typeof audio !== "object" || Array.isArray(audio))
      {return { ok: false, error: "Stored audio must be the upload record — nothing was attached." };}
    const fMedia = vcStrictStr(audio.mediaId, 120, "Media id");
    const fMime = vcStrictStr(audio.mimeType, 80, "Audio type");
    const fName = vcStrictStr(audio.filename, 200, "Audio filename");
    const fErr = vcFirstError(fMedia, fMime, fName);
    if (fErr) return { ok: false, error: fErr };
    const mediaId = fMedia.value || "";
    if (!mediaId) return { ok: false, error: "stored audio needs a media id from the upload" };
    if (!validWaveform(audio.waveform)) {
      return { ok: false, error: "waveform must be 8-480 peak values between 0 and 1, decoded from the actual audio" };
    }
    if (typeof audio.durationSec !== "number" || !Number.isFinite(audio.durationSec) || audio.durationSec <= 0)
      {return { ok: false, error: "stored audio needs its real duration in seconds as a number" };}
    const durationSec = Math.round(audio.durationSec);
    const STATE = globalThis._concordSTATE;
    let media = null;
    try { media = STATE ? getMediaDTU(STATE, mediaId) : null; } catch (_e) { media = null; }
    if (!media?.ok || !media.mediaDTU)
      {return { ok: false, error: "That media id is not a stored upload here — attach audio you uploaded in this room. Nothing was attached." };}
    const owner = media.mediaDTU.ownerId || media.mediaDTU.author || media.mediaDTU.authorId;
    if (!owner || String(owner) !== String(userId))
      {return { ok: false, error: "That stored audio belongs to another account — only your own uploads can be attached. Nothing was attached." };}
    return { ok: true, audio: {
      mediaId,
      waveform: audio.waveform.map((n) => Math.round(n * 1000) / 1000),
      durationSec,
      mimeType: fMime.value || null,
      filename: fName.value || null,
      peaksBasis: "peaks decoded in your browser from the attached file; media ownership verified server-side, peaks not re-decoded server-side",
    } };
  };
  const timingOf = (rec) => {
    if (rec.timing && ["timed", "untimed", "live"].includes(rec.timing.kind)) return rec.timing;
    return { kind: "unstated", source: "created before timing provenance was recorded" };
  };
  const talkTimeOf = (rec) => {
    const timing = timingOf(rec);
    if (timing.kind !== "timed" && timing.kind !== "live") return null;
    const segs = [...rec.segments].sort((a, b) => a.startSec - b.startSec);
    const bySpeaker = new Map();
    let total = 0;
    segs.forEach((g, i) => {
      const end = i + 1 < segs.length ? segs[i + 1].startSec : Math.max(rec.durationSec || 0, g.startSec);
      const seconds = Math.max(0, Math.min(end, rec.durationSec || end) - g.startSec);
      bySpeaker.set(g.speaker, (bySpeaker.get(g.speaker) || 0) + seconds);
      total += seconds;
    });
    if (!(total > 0)) return null;
    const rows = [...bySpeaker.entries()].map(([speaker, seconds]) => ({
      speaker, seconds: Math.round(seconds),
      share: Math.round((seconds / total) * 1000) / 10,
    })).sort((a, b) => b.seconds - a.seconds);
    // Shares reconcile to 100 on the stated basis (segment spans).
    const drift = Math.round((100 - rows.reduce((n, r) => n + r.share, 0)) * 10) / 10;
    if (rows.length && drift !== 0) rows[0].share = Math.round((rows[0].share + drift) * 10) / 10;
    return rows;
  };
  const wordShareOf = (rec) => {
    const bySpeaker = new Map();
    let total = 0;
    for (const g of rec.segments) {
      const words = String(g.text || "").split(/\s+/).filter(Boolean).length;
      bySpeaker.set(g.speaker, (bySpeaker.get(g.speaker) || 0) + words);
      total += words;
    }
    if (!(total > 0)) return [];
    return [...bySpeaker.entries()].map(([speaker, words]) => ({
      speaker, words, share: Math.round((words / total) * 1000) / 10,
    })).sort((a, b) => b.words - a.words);
  };
  const stripView = (s, rec) => {
    const timing = timingOf(rec);
    const timed = timing.kind === "timed" || timing.kind === "live";
    const share = s.shares.get(rec.id) || null;
    return {
      id: rec.id, title: rec.title, folder: rec.folder,
      durationSec: timed || rec.audio ? rec.durationSec : null,
      createdAt: rec.createdAt,
      timing,
      consent: rec.consent || null,
      hasAudio: !!rec.audio,
      audio: rec.audio || null,
      stripNote: rec.audio
        ? "Strip drawn from peaks decoded in your browser from the attached file (media ownership verified; peaks not re-decoded server-side). Speaker bands from stated timecodes."
        : timed
          ? "No stored audio — bands drawn from stated timecodes only, no spectrogram burn."
          : timing.kind === "untimed"
            ? "Untimed transcript — no strip, no timecodes invented."
            : "Timing provenance not stated (legacy recording) — no strip claimed.",
      segments: rec.segments.map((g) => ({
        id: g.id, speaker: g.speaker, text: g.text,
        startSec: timed ? g.startSec : null,
        highlighted: !!g.highlighted,
        speakerSource: g.speakerSource || null,
        hasVector: Array.isArray(g.vector),
      })),
      summary: vcSanitizeSummary(rec.summary),
      translations: (rec.translations || []).map((t) => ({
        sourceLang: t.sourceLang, targetLang: t.targetLang,
        segmentCount: t.segments.length, partial: t.partial, translatedAt: t.translatedAt,
      })),
      talkTime: talkTimeOf(rec),
      wordShare: wordShareOf(rec),
      share: share ? {
        collaborators: share.collaborators,
        commentCount: (share.comments || []).length,
        comments: share.comments || [],
      } : null,
    };
  };

  registerLensAction("voice", "strip-board", (ctx, _a, _params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const recordings = [...vcList(s, userId)]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((rec) => stripView(s, rec));
    const sharedWithMe = [];
    for (const share of s.shares.values()) {
      if (!share.collaborators.includes(userId) || share.ownerId === userId) continue;
      const ownerRecs = s.recordings.get(share.ownerId) || [];
      const rec = ownerRecs.find((r) => r.id === share.recordingId);
      if (!rec) continue;
      sharedWithMe.push({
        recordingId: rec.id, title: rec.title, createdAt: rec.createdAt,
        segmentCount: rec.segments.length,
        commentCount: (share.comments || []).length,
        timing: timingOf(rec), hasAudio: !!rec.audio,
      });
    }
    return { ok: true, result: {
      recordings,
      sharedWithMe,
      liveSessions: (s.liveSessions.get(userId) || []).map((g) => ({
        id: g.id, title: g.title, language: g.language, status: g.status,
        wordCount: g.words.length, startedAt: g.startedAt, recordingId: g.recordingId,
      })),
      meetings: [...(s.meetings.get(userId) || [])].sort((a, b) => a.startAt.localeCompare(b.startAt)),
      voicePrints: printList(s, userId).map((p) => ({
        id: p.id, name: p.name, sampleCount: p.sampleCount,
        dimensions: p.vector.length, createdAt: p.createdAt, updatedAt: p.updatedAt,
        consent: p.consent || null,
      })),
      note: "Strips are drawn only from stored audio peaks or stated timecodes. Untimed and legacy transcripts get no strip. Sharing notifies nobody.",
    } };
  });

  registerLensAction("voice", "strip-create", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const fTitle = vcStrictStr(params.title, 200, "Recording title");
    const fFolder = vcStrictStr(params.folder, 80, "Folder");
    const fNote = vcStrictStr(params.consentNote, 300, "Consent note");
    const fDur = vcStrictNum(params.durationSec, "Duration");
    const fErr = vcFirstError(fTitle, fFolder, fNote, fDur);
    if (fErr) return { ok: false, error: fErr };
    const title = fTitle.value || "";
    if (!title) return { ok: false, error: "recording title required" };
    if (params.consentConfirmed !== true) {
      return { ok: false, error: "Recording consent must be confirmed first — everyone here knows we're recording." };
    }
    if (params.mode !== undefined && params.mode !== "timed" && params.mode !== "untimed")
      {return { ok: false, error: "Timing mode must be timed or untimed — nothing was saved." };}
    const mode = params.mode === "untimed" ? "untimed" : "timed";
    const rawSegments = Array.isArray(params.segments) ? params.segments : [];
    const segments = [];
    let prevStart = -1;
    for (const seg of rawSegments) {
      if (!seg || typeof seg !== "object") return { ok: false, error: "Transcript lines must be records with speaker and text — nothing was saved." };
      const gText = vcStrictStr(seg.text, 4000, "Transcript line");
      const gSpeaker = vcStrictStr(seg.speaker, 60, "Speaker name");
      const gErr = vcFirstError(gText, gSpeaker);
      if (gErr) return { ok: false, error: gErr };
      const text = gText.value || "";
      if (!text) continue;
      let startSec = 0;
      if (mode === "timed") {
        if (typeof seg.startSec !== "number" || !Number.isFinite(seg.startSec) || seg.startSec < 0) {
          return { ok: false, error: "Timed segments need a real start second (0 or more). Use untimed mode if there are no timecodes." };
        }
        startSec = Math.round(seg.startSec);
        if (startSec <= prevStart && segments.length > 0) {
          return { ok: false, error: "Timed segment start seconds must be strictly increasing — check the timecodes." };
        }
        prevStart = startSec;
      }
      segments.push({
        id: vcId("sg"),
        speaker: gSpeaker.value || "Speaker 1",
        text, startSec, highlighted: false,
      });
    }
    if (segments.length === 0 && !params.audio) {
      return { ok: false, error: "Add at least one transcript line, or stored audio." };
    }
    const audioRes = cleanAudio(params.audio, vcActor(ctx));
    if (!audioRes.ok) return { ok: false, error: audioRes.error };
    const durationSec = audioRes.audio
      ? audioRes.audio.durationSec
      : mode === "timed"
        ? Math.max(Math.round(fDur.value || 0), segments.length ? segments[segments.length - 1].startSec : 0)
        : 0;
    if (mode === "timed" && segments.length && durationSec < segments[segments.length - 1].startSec) {
      return { ok: false, error: "Duration is shorter than the last segment start — check the timecodes." };
    }
    const recording = {
      id: vcId("rec"), title,
      folder: fFolder.value || "All recordings",
      durationSec, segments, summary: null, createdAt: vcNow(),
      timing: { kind: mode, source: mode === "timed" ? "timecodes entered by you" : "untimed transcript entered by you" },
      consent: { confirmed: true, at: vcNow(), note: fNote.value || "Everyone here knows we're recording" },
      ...(audioRes.audio ? { audio: audioRes.audio } : {}),
    };
    vcList(s, vcActor(ctx)).push(recording);
    saveVoice();
    return { ok: true, result: { recording: stripView(s, recording),
      note: audioRes.audio
        ? "Strip saved with your stored audio — peaks as decoded in your browser from the attached file (ownership verified; peaks not re-decoded server-side). Consent recorded."
        : mode === "timed"
          ? "Strip saved from stated timecodes. No stored audio, so no spectrogram burn. Consent recorded."
          : "Untimed transcript saved — no strip, no timecodes invented. Consent recorded." } };
  });

  registerLensAction("voice", "strip-attach-audio", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    const audioRes = cleanAudio(params.audio, vcActor(ctx));
    if (!audioRes.ok || !audioRes.audio) return { ok: false, error: audioRes.error || "audio required" };
    rec.audio = audioRes.audio;
    rec.durationSec = audioRes.audio.durationSec;
    if (timingOf(rec).kind === "unstated") {
      rec.timing = { kind: "timed", source: "stored audio attached; segment timecodes as previously entered" };
    }
    saveVoice();
    return { ok: true, result: { recording: stripView(s, rec),
      note: "Your stored audio attached — strip peaks as decoded in your browser from the attached file (ownership verified; peaks not re-decoded server-side)." } };
  });

  registerLensAction("voice", "strip-consent", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rec = vcList(s, vcActor(ctx)).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "recording not found" };
    if (params.confirmed !== true) return { ok: false, error: "Confirm everyone knows before recording consent." };
    const cNote = vcStrictStr(params.note, 300, "Consent note");
    if (cNote.error) return { ok: false, error: cNote.error };
    rec.consent = { confirmed: true, at: vcNow(), note: cNote.value || "Everyone here knows we're recording" };
    saveVoice();
    return { ok: true, result: { consent: rec.consent, note: "Consent recorded on this strip with its date." } };
  });

  registerLensAction("voice", "strip-voiceprint-enroll", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (params.consentConfirmed !== true) {
      return { ok: false, error: "Voiceprint enrollment needs the speaker's recorded agreement first." };
    }
    const vName = vcStrictStr(params.name, 80, "Speaker name");
    const vNote = vcStrictStr(params.consentNote, 300, "Consent note");
    const vErr = vcFirstError(vName, vNote);
    if (vErr) return { ok: false, error: vErr };
    const name = vName.value || "";
    if (!name) return { ok: false, error: "speaker name required" };
    const vector = normVector(params.vector);
    if (!vector) return { ok: false, error: "vector required (numeric array of >= 2 acoustic features)" };
    const arr = printList(s, vcActor(ctx));
    const consent = { confirmed: true, at: vcNow(), note: vNote.value || "Speaker agreed to voiceprint enrollment" };
    const existing = arr.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      const n = existing.sampleCount + 1;
      existing.vector = existing.vector.map((x, i) => (x * existing.sampleCount + (vector[i] ?? x)) / n);
      existing.sampleCount = n;
      existing.updatedAt = vcNow();
      existing.consent = consent;
      saveVoice();
      return { ok: true, result: { voicePrint: { id: existing.id, name: existing.name, sampleCount: n, consent }, refined: true,
        note: `Voiceprint refined for ${name} — agreement recorded. Matching is nearest enrolled print within threshold, not identity proof.` } };
    }
    const print = { id: vcId("vp"), name, vector, sampleCount: 1, createdAt: vcNow(), updatedAt: vcNow(), consent };
    arr.push(print);
    saveVoice();
    return { ok: true, result: { voicePrint: { id: print.id, name, sampleCount: 1, consent }, refined: false,
      note: `Voiceprint enrolled for ${name} — agreement recorded. Delete it any time in Speakers.` } };
  });

  registerLensAction("voice", "strip-shared-detail", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const recId = vcClean(params.recordingId, 80);
    const share = s.shares.get(recId);
    const ownsIt = vcList(s, userId).some((r) => r.id === recId);
    if (!ownsIt && !(share && share.collaborators.includes(userId))) {
      return { ok: false, error: "recording not found or not shared with you" };
    }
    const ownerRecs = share ? (s.recordings.get(share.ownerId) || []) : vcList(s, userId);
    const rec = ownerRecs.find((r) => r.id === recId);
    if (!rec) {
      if (share) { s.shares.delete(recId); saveVoice(); }
      return { ok: false, error: "recording not found" };
    }
    const view = stripView(s, rec);
    // Collaborators see counts, not the owner's collaborator id list.
    if (!ownsIt && view.share) view.share = { collaborators: [], collaboratorCount: share.collaborators.length, commentCount: view.share.commentCount, comments: view.share.comments };
    return { ok: true, result: { recording: view, isOwner: ownsIt,
      note: "Shared strip — open, play stored audio if present, and comment. Nothing was sent to you by Concord; the owner added your account id." } };
  });

  registerLensAction("voice", "strip-export", (ctx, _a, _params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const payload = {
      provenance: "Provenance: Voice (The Sound Spectrograph) export — your strips, timing provenance, consent records, summaries, meetings and voiceprint names. Voiceprint vectors are never exported. Stored audio files do not travel in this JSON; media ids are references only.",
      exportedAt: vcNow(),
      recordings: [...vcList(s, userId)].map((rec) => stripView(s, rec)),
      meetings: s.meetings.get(userId) || [],
      voicePrints: printList(s, userId).map((p) => ({
        name: p.name, sampleCount: p.sampleCount, consent: p.consent || null, createdAt: p.createdAt,
      })),
    };
    return { ok: true, result: { filename: "voice-strips.json", content: JSON.stringify(payload, null, 2),
      note: "Export carries provenance and consent records. Voiceprint vectors and audio files are not in it." } };
  });

  registerLensAction("voice", "strip-import", (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rows = Array.isArray(params.recordings) ? params.recordings : null;
    if (!rows) return { ok: false, error: "Import needs a recordings array (a Voice strips export works)." };
    const mine = vcList(s, vcActor(ctx));
    let imported = 0, deduped = 0, demoted = 0;
    const rejected = [];
    // Nested strict (audit 7-10): object speaker, over-long text,
    // bogus timing/consent reject the row; summary/consent are
    // whitelisted so a vector can never ride board or export.
    rows.forEach((row, i) => {
      if (i >= 200) { rejected.push(`row ${i + 1}: over the 200-strip import cap`); return; }
      if (!row || typeof row !== "object" || Array.isArray(row)) { rejected.push(`row ${i + 1}: not a strip record`); return; }
      const iTitle = vcStrictStr(row.title, 200, "Recording title");
      const iFolder = vcStrictStr(row.folder, 80, "Folder");
      const iDur = vcStrictNum(row.durationSec, "Duration");
      const iErr = vcFirstError(iTitle, iFolder, iDur);
      if (iErr) { rejected.push(`row ${i + 1}: ${iErr}`); return; }
      const title = iTitle.value || "";
      if (!title) { rejected.push(`row ${i + 1}: no title`); return; }
      if (mine.some((r) => r.title.toLowerCase() === title.toLowerCase())) { deduped++; return; }
      if (row.timing !== undefined && (!row.timing || typeof row.timing !== "object"
        || !["timed", "live", "untimed", "unstated"].includes(row.timing.kind))) {
        rejected.push(`row ${i + 1}: timing kind must be timed, live, untimed or unstated`); return;
      }
      let consent = null;
      if (row.consent !== undefined && row.consent !== null) {
        if (typeof row.consent !== "object" || Array.isArray(row.consent) || row.consent.confirmed !== true) {
          rejected.push(`row ${i + 1}: consent record must confirm consent as true`); return;
        }
        const cNote = vcStrictStr(row.consent.note, 300, "Consent note");
        const cAt = vcStrictStr(row.consent.at, 40, "Consent date");
        const cErr = vcFirstError(cNote, cAt);
        if (cErr) { rejected.push(`row ${i + 1}: ${cErr}`); return; }
        consent = { confirmed: true, at: cAt.value || vcNow(), note: cNote.value || "Everyone here knows we're recording" };
      }
      if (row.summary !== undefined && row.summary !== null
        && (typeof row.summary !== "object" || Array.isArray(row.summary))) {
        rejected.push(`row ${i + 1}: summary is not a summary record`); return;
      }
      const rawSegments = row.segments === undefined ? [] : row.segments;
      if (!Array.isArray(rawSegments) || rawSegments.length > 1000) {
        rejected.push(`row ${i + 1}: segments must be a list of at most 1000`); return;
      }
      let kind = row.timing?.kind === "timed" || row.timing?.kind === "live" ? "timed" : "untimed";
      const segments = [];
      let prevStart = -1;
      for (const seg of rawSegments) {
        if (!seg || typeof seg !== "object" || Array.isArray(seg)) {
          rejected.push(`row ${i + 1}: a transcript line is not a record`); return;
        }
        const gText = vcStrictStr(seg.text, 4000, "Transcript line");
        const gSpeaker = vcStrictStr(seg.speaker, 60, "Speaker name");
        const gStart = vcStrictNum(seg.startSec, "Segment start second");
        const gHigh = vcStrictBool(seg.highlighted, "Highlighted");
        const gErr = vcFirstError(gText, gSpeaker, gStart, gHigh);
        if (gErr) { rejected.push(`row ${i + 1}: ${gErr}`); return; }
        const text = gText.value || "";
        if (!text) continue;
        let startSec = 0;
        if (kind === "timed") {
          if (gStart.value === undefined || Math.round(gStart.value) <= prevStart && segments.length) {
            kind = "untimed"; demoted++;
            segments.forEach((g) => { g.startSec = 0; });
            startSec = 0;
          } else {
            startSec = Math.round(gStart.value);
            prevStart = startSec;
          }
        }
        segments.push({ id: vcId("sg"), speaker: gSpeaker.value || "Speaker 1", text, startSec, highlighted: gHigh.value === true });
      }
      mine.push({
        id: vcId("rec"), title,
        folder: iFolder.value || "All recordings",
        durationSec: kind === "timed" ? Math.round(iDur.value || 0) : 0,
        segments,
        summary: vcSanitizeSummary(row.summary),
        createdAt: vcNow(),
        timing: { kind, source: "imported strip export" },
        consent,
        // Audio file does not travel in JSON — media reference dropped.
      });
      imported++;
    });
    saveVoice();
    return { ok: true, result: { imported, deduped, rejected,
      note: `Import: ${imported} imported, ${deduped} already here (deduped by title), ${rejected.length} rejected${rejected.length ? ` (${rejected.join("; ")})` : ""}${demoted ? `, ${demoted} with invalid timing demoted to untimed` : ""}. The audio file does not travel in JSON, so imported strips have no stored audio until re-attached. Voiceprint vectors are never imported.` } };
  });

  registerLensAction("voice", "strip-calendar", async (ctx, _a, params = {}) => {
    const s = getVoiceState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = vcActor(ctx);
    const calTitle = vcStrictStr(params.title, 200, "Reminder title");
    if (calTitle.error) return { ok: false, error: calTitle.error };
    const title = calTitle.value || "";
    if (!title) return { ok: false, error: "reminder title required" };
    const fDate = vcStrictStr(params.date, 10, "Reminder date");
    const fTime = vcStrictStr(params.time, 5, "Reminder time");
    const calErr = vcFirstError(fDate, fTime);
    if (calErr) return { ok: false, error: calErr };
    const date = fDate.value || "";
    const parsed = new Date(`${date}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      return { ok: false, error: "Give a real date (YYYY-MM-DD) for the recording reminder." };
    }
    const time = fTime.value || "10:00";
    const tm = /^(\d{2}):(\d{2})$/.exec(time);
    if (!tm || +tm[1] > 23 || +tm[2] > 59)
      {return { ok: false, error: "Give a real time (HH:MM, 00:00-23:59) for the recording reminder." };}
    const receipts = stripReceipts(s);
    const key = `calendar:${userId}:${title.toLowerCase()}:${date}T${time}`;
    const marker = `voice-strip:${title.toLowerCase()}:${date}T${time}`;
    if (receipts.has(key)) {
      const existing = receipts.get(key);
      const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof searchFn === "function") {
        let alive = false; let conclusive = true;
        for (const query of [`Record: ${title}`, existing.marker || marker]) {
          try {
            const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch (_e) { conclusive = false; }
        }
        if (!alive && conclusive) receipts.delete(key);
      }
      if (receipts.has(key) && verifiedAlive) {
        return { ok: true, result: { confirmed: true, deduped: true,
          note: "Already in Calendar for that recording and time — verified alive, no duplicate made. A reminder records nothing by itself." } };
      }
      if (receipts.has(key)) {
        return { ok: true, result: { confirmed: false, deduped: false,
          note: "A Calendar receipt exists for that recording and time but Calendar search could not verify the reminder is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." } };
      }
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar dispatch unavailable — record-only here. No reminder was created anywhere else." } };
    }
    let calEventId = null;
    try {
      const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
        title: `Record: ${title}`,
        start: `${date}T${time}:00.000Z`,
        end: new Date(Date.parse(`${date}T${time}:00.000Z`) + 30 * 60000).toISOString(),
        allDay: false,
        description: `Voice strip recording reminder. Consent first: everyone here knows we're recording. The reminder records nothing by itself. [${marker}]`,
      });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
      calEventId = res?.result?.event?.id || res?.event?.id || null;
    } catch (_e) {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar did not confirm — record-only here. No reminder was created." } };
    }
    receipts.set(key, { eventId: calEventId || null, marker, at: vcNow() });
    saveVoice();
    return { ok: true, result: { confirmed: true, deduped: false,
      note: `Recording reminder in Calendar for ${date} ${time}. Reminder only — consent first, nothing records itself.` } };
  });

  // Full-collector export: own strips/meetings/voiceprint names
  // exactly once; vectors and collaborator identities never ride;
  // raw state leg excluded.
  registerLensExportProvider("voice", (ctx) => {
    const s = getVoiceState();
    if (!s) return [];
    const userId = vcActor(ctx);
    const rows = [];
    for (const rec of vcList(s, userId)) {
      const view = stripView(s, rec);
      rows.push({ id: rec.id, type: "voice-strip", title: rec.title,
        content: view.segments.map((g) => `${g.speaker}: ${g.text}`).join("\n"),
        data: { title: rec.title, folder: rec.folder, timing: view.timing, consent: view.consent,
          hasAudio: view.hasAudio, durationSec: view.durationSec, stripNote: view.stripNote,
          segments: view.segments, summary: view.summary, talkTime: view.talkTime,
          wordShare: view.wordShare, createdAt: rec.createdAt } });
    }
    for (const m of s.meetings.get(userId) || []) {
      rows.push({ id: m.id, type: "voice-meeting", title: m.title || "Meeting",
        content: `Meeting ${m.startAt || ""} (${m.status || "scheduled"})`,
        data: { title: m.title, startAt: m.startAt, status: m.status } });
    }
    for (const p of printList(s, userId)) {
      rows.push({ id: p.id, type: "voice-voiceprint", title: p.name,
        content: `Voiceprint for ${p.name} — ${p.sampleCount} sample(s), agreement recorded; vector never exported`,
        data: { name: p.name, sampleCount: p.sampleCount, consent: p.consent || null, createdAt: p.createdAt } });
    }
    return rows;
  }, { excludeStateLeg: true });

}
