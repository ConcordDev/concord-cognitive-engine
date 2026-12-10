// FIX-music-005 return-leg pin: Review 4's re-review of PR #3087 (dossier
// FAILING line 8425) found the message leg CURED but the restore leg
// FAILING — the invalid entry changed the saved tempo from 92 to 91, and
// Method 1 left the field at 0 while Method 2 left it at 91.
//
// A live reproduction on the current build (Tester, demo 'Night Drive',
// tempo 92, three sequences: select-all + 0 + blur; no-select + 0 + blur;
// select-all + 0 + Enter) did NOT reproduce the saved-tempo write-through:
// the saved tempo stayed 92 after every reload. What it DID show, twice,
// is the restore gap this cure closes: (a) Enter left the invalid 0 in
// the field with the error showing — the field never restored to 92;
// (b) blur restored the field to 92 but left the error text visible next
// to the valid value — a stale false error. The cure: Enter restores the
// field like blur does, and the restore clears the error with the field.
// The saved tempo is never written on either path — an invalid entry never
// reaches onBpm, and a valid entry is already live (onBpm fires on change).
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

test("blur restores the field AND clears the error", () => {
  const start = bar.indexOf("const handleTempoBlur");
  assert.notEqual(start, -1);
  const body = bar.slice(start, bar.indexOf("};", start));
  assert.match(body, /setTempoText\(String\(p\.project\.bpm\)\)/);
  assert.match(body, /setTempoError\(null\)/);
});

test("Enter restores the field to the last accepted tempo", () => {
  assert.match(bar, /const handleTempoKeyDown/);
  assert.match(bar, /if \(e\.key !== 'Enter'\) return;/);
  const start = bar.indexOf("const handleTempoKeyDown");
  const body = bar.slice(start, bar.indexOf("};", start));
  assert.match(body, /setTempoText\(String\(p\.project\.bpm\)\)/);
  assert.match(body, /setTempoError\(null\)/);
  assert.match(bar, /onKeyDown=\{handleTempoKeyDown\}/);
});

test("an invalid entry never reaches onBpm (saved tempo cannot move)", () => {
  // The only onBpm call sits in the in-range branch of handleTempoChange,
  // after the blank / non-numeric / out-of-range early returns.
  const calls = [...bar.matchAll(/p\.onBpm\(/g)];
  assert.equal(calls.length, 1);
  const changeStart = bar.indexOf("const handleTempoChange");
  const changeBody = bar.slice(changeStart, bar.indexOf("};", changeStart));
  assert.match(changeBody, /p\.onBpm\(v\)/);
  assert.match(changeBody, /if \(v < TEMPO_MIN \|\| v > TEMPO_MAX\)/);
});

test("neither restore path writes the saved tempo", () => {
  for (const name of ["handleTempoBlur", "handleTempoKeyDown"]) {
    const start = bar.indexOf(`const ${name}`);
    assert.notEqual(start, -1);
    // The handlers' comments name onBpm for context — strip comment lines
    // before checking the executable code.
    const body = bar
      .slice(start, bar.indexOf("};", start))
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    assert.doesNotMatch(body, /onBpm/);
  }
});
