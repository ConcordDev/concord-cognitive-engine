import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildSubtitleQueue, activeSubtitle, subtitleDurationMs,
  linesFromDialoguePanel, normalizeTextScaleSettings }
  from "../../server/lib/concordia-subtitles-text-scale.js";
import { buildDialoguePanel }
  from "../../server/lib/concordia-dialogue-panel.js";
describe("AU-P12 subtitles + text scale", () => {
  it("queue sequences with clamped durations; active lookup pure", () => {
    const { queue, totalMs } = buildSubtitleQueue([
      { speaker: "Lyra", text: "Welcome to the studio." },
      { text: "x".repeat(500) },
      { speaker: "Nobody", text: "  " }]);
    assert.equal(queue.length, 2);
    assert.equal(queue[0].speaker, "Lyra");
    assert.equal(queue[1].speaker, null);
    assert.match(queue[1].speakerReason, /no-speaker/);
    assert.equal(queue[1].durationMs, 7000); // max clamp
    assert.equal(queue[1].startMs, queue[0].endMs);
    assert.equal(totalMs, queue[1].endMs);
    assert.equal(activeSubtitle(queue, queue[0].startMs).speaker, "Lyra");
    assert.equal(activeSubtitle(queue, totalMs + 1), null);
    assert.equal(subtitleDurationMs("hi"), 1200); // min clamp
    assert.equal(buildSubtitleQueue([]).empty, true);
  });
  it("AD-A21 panel integration: speaker null named, never invented", () => {
    const panel = buildDialoguePanel({ id: "q1", title: "T",
      description: "A line of dialogue.",
      breadcrumbs: [{ content: "Another line." }] });
    const { lines, speakerNote } = linesFromDialoguePanel(panel);
    assert.ok(lines.length >= 2);
    assert.ok(lines.every((l) => l.speaker === null));
    assert.match(speakerNote, /not invented/);
  });
  it("text scale clamps to labelled proposal bounds", () => {
    assert.equal(normalizeTextScaleSettings({ textScale: 3 }).textScale, 1.6);
    assert.equal(normalizeTextScaleSettings({ textScale: 3 }).clamped, true);
    assert.equal(normalizeTextScaleSettings({ textScale: 0.1 }).textScale, 0.8);
    assert.equal(normalizeTextScaleSettings({}).textScale, 1);
    assert.equal(normalizeTextScaleSettings(
      { subtitlesEnabled: false }).subtitlesEnabled, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AudioSubtitles, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.audio\.subtitles': false/);
  });
});
