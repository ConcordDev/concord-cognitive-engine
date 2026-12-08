// FIX-music-005 pin: entering an out-of-range tempo must not silently
// revert. Review 4 (filed staged 2026-12-06) saw 9999 revert to 120
// with no visible error and no invalid marking, in both methods.
// The tempo field now keeps the typed text, marks itself invalid, and
// shows the 20-999 BPM range error; blur restores the last accepted
// tempo while the error stays visible.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bar = readFileSync(
  path.join(root, "concord-frontend/components/studio/daw/TransportBar.tsx"),
  "utf8",
);

test("out-of-range tempo shows a range error and invalid marking, no silent drop", () => {
  // The old silent-drop shape must be gone.
  assert.doesNotMatch(bar, /if \(v >= TEMPO_MIN && v <= TEMPO_MAX\) p\.onBpm\(v\); \}\}/);
  // Typed text is kept in local state instead of snapping back to bpm.
  assert.match(bar, /const \[tempoText, setTempoText\] = useState\(String\(p\.project\.bpm\)\)/);
  assert.match(bar, /value=\{tempoText\}/);
  // Out-of-range entry sets the range error and the invalid marking.
  assert.match(bar, /Tempo must be between \$\{TEMPO_MIN\} and \$\{TEMPO_MAX\} BPM\./);
  assert.match(bar, /aria-invalid=\{tempoError !== null\}/);
  assert.match(bar, /<p id="tempo-range-error" role="alert"[^>]*>\{tempoError\}<\/p>/);
  // Blur restores the last accepted tempo.
  assert.match(bar, /const handleTempoBlur = \(\) => \{\s*if \(tempoError\) setTempoText\(String\(p\.project\.bpm\)\);/);
});

test("in-range tempo still reaches onBpm", () => {
  assert.match(bar, /setTempoError\(null\);\s*p\.onBpm\(v\);/);
});
