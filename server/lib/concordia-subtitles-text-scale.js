
// AU-P12 subtitles + text scale. Queue derivation from dialogue
// lines {speaker,text}: duration from text length at a
// tuning-pending reading speed, clamped; lines sequence without
// overlap; activeSubtitle is a pure time lookup. AD-A21 dialogue
// panels carry no speaker field, so panel-derived lines name
// speaker null honestly rather than inventing one. Text scale
// clamps to proposal bounds (no source values in tree, labelled).
// Look is proof-blocked-editor. Behind cf.audio.subtitles (OFF).
export const SUBTITLE_TUNING = Object.freeze({
  charsPerSecond: 17, minMs: 1200, maxMs: 7000,
  textScaleMin: 0.8, textScaleMax: 1.6, textScaleDefault: 1,
  tuningPending: true,
  note: "reading speed + scale bounds are proposals" });
export function subtitleDurationMs(text, tuning = SUBTITLE_TUNING) {
  const len = String(text ?? "").trim().length;
  if (len === 0) return 0;
  const raw = (len / tuning.charsPerSecond) * 1000;
  return Math.round(Math.min(tuning.maxMs, Math.max(tuning.minMs, raw)));
}
export function buildSubtitleQueue(lines = [], { startMs = 0,
  tuning = SUBTITLE_TUNING } = {}) {
  const queue = [], skipped = [];
  let cursor = startMs;
  for (const line of Array.isArray(lines) ? lines : []) {
    const text = typeof line?.text === "string" ? line.text.trim() : "";
    if (!text) { skipped.push({ reason: "empty-line" }); continue; }
    const durationMs = subtitleDurationMs(text, tuning);
    queue.push({ speaker: line.speaker ?? null,
      speakerReason: line.speaker ? null : "no-speaker-in-source-data",
      text, startMs: cursor, endMs: cursor + durationMs, durationMs });
    cursor += durationMs;
  }
  return { queue, skipped, totalMs: cursor - startMs,
    empty: queue.length === 0,
    emptyReason: queue.length === 0 ? "no-subtitle-lines-honest-empty" : null,
    tuningPending: true };
}
export function activeSubtitle(queue, atMs) {
  if (!Array.isArray(queue)) return null;
  return queue.find((q) => atMs >= q.startMs && atMs < q.endMs) ?? null;
}
export function linesFromDialoguePanel(panel) {
  if (!panel?.ok) return { lines: [], reason: panel?.reason ?? "no-panel" };
  return { lines: panel.lines.map((l) => ({
      speaker: null, text: l.text, kind: l.kind })),
    speakerNote: "AD-A21 panel data has no speaker field — null, not invented" };
}
export function normalizeTextScaleSettings(stored = {},
  tuning = SUBTITLE_TUNING) {
  const raw = Number(stored.textScale);
  const textScale = Number.isFinite(raw)
    ? Math.min(tuning.textScaleMax, Math.max(tuning.textScaleMin, raw))
    : tuning.textScaleDefault;
  return { subtitlesEnabled: stored.subtitlesEnabled !== false,
    textScale, clamped: Number.isFinite(raw) && raw !== textScale,
    tuningPending: true,
    lookProof: "proof-blocked-editor (subtitle look)" };
}
