// FIX-fishing-003 pin: the cast result panel lacked dialog semantics,
// Tab escaped it, and Escape did not close it (Review 3 FAILING, live
// 708345fb0c, run 2026-12-05 16:52–16:56 ET). The FishingMinigameOverlay
// had a fixed overlay with a Close/Done button and no key handling at
// all beyond the reeling-phase W/S tension keys. The cure gives the
// overlay dialog semantics, traps Tab inside it, and closes the result
// on Escape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const overlay = readFileSync(
  path.join(root, "concord-frontend/components/world-lens/FishingMinigameOverlay.tsx"),
  "utf8",
);

function fixBody() {
  const start = overlay.indexOf("FIX-fishing-003");
  assert.notEqual(start, -1, "no FIX-fishing-003 block");
  const end = overlay.indexOf("}, [open, phase, onClose]);", start);
  assert.notEqual(end, -1);
  return overlay.slice(start, end);
}

test("the overlay carries dialog semantics", () => {
  assert.match(overlay, /role="dialog"/);
  assert.match(overlay, /aria-modal="true"/);
  assert.match(overlay, /aria-labelledby="fishing-overlay-title"/);
  assert.match(overlay, /<h3 id="fishing-overlay-title"/);
});

test("Escape closes the cast result", () => {
  const body = fixBody();
  assert.match(body, /if \(e\.key === 'Escape' && \(phase === 'caught' \|\| phase === 'missed'\)\)/);
  assert.match(body, /onClose\(\);/);
});

test("Escape never abandons a live cast", () => {
  const body = fixBody();
  // The Escape branch fires only in the result phases — the reeling,
  // casting, waiting, and biting phases are not in its guard.
  assert.doesNotMatch(body, /phase === 'reeling'|phase === 'casting'|phase === 'waiting'|phase === 'biting'/);
});

test("Tab cycles focus inside the dialog", () => {
  const body = fixBody();
  assert.match(body, /if \(e\.key !== 'Tab'\) return;/);
  assert.match(body, /root\.querySelectorAll<HTMLElement>\(/);
  assert.match(body, /if \(e\.shiftKey && document\.activeElement === first\)/);
  assert.match(body, /last\.focus\(\);/);
  assert.match(body, /first\.focus\(\);/);
  assert.match(body, /window\.addEventListener\('keydown', onKey\)/);
  assert.match(body, /return \(\) => window\.removeEventListener\('keydown', onKey\)/);
});

test("focus moves into the dialog on open", () => {
  assert.match(overlay, /closeRef\.current\?\.focus\(\);/);
  assert.match(overlay, /<button ref=\{closeRef\} onClick=\{onClose\}/);
});

test("the reeling-phase W/S keys still work", () => {
  assert.match(overlay, /if \(\['w', 'W', 'ArrowUp'\]\.includes\(e\.key\)\) setTension/);
  assert.match(overlay, /if \(\['s', 'S', 'ArrowDown'\]\.includes\(e\.key\)\) setTension/);
});
