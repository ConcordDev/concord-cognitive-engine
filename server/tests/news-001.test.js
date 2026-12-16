// FIX-news-001 pin (narrowed legs): the news lens's data-tier chip must not
// assert that live data is arriving. B4's filing: B8's in-room degraded chip
// is honest, but the title chip still read "Live" and its label read
// "Data tier: Live. Real, polled live from an external source." while the
// feed was stale/unavailable. The headlines action itself reports
// fresh | stale | unavailable; the badge now names the sources and points
// at that status instead of asserting arrival (a LENS_DEPTH_OVERRIDE, the
// mechanism that exists for captions that misdescribe a lens).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(here, "..", "..", "concord-frontend", "hooks", "useDepthBadge.ts");
const src = fs.readFileSync(HOOK, "utf8");
const newsBlock = src.match(/\bnews:\s*\{[^}]*\}/)?.[0] || "";

describe("news-001: the data-tier chip does not assert live arrival", () => {
  test("a news override exists in LENS_DEPTH_OVERRIDE", () => {
    assert.ok(newsBlock, "useDepthBadge.ts must carry a news entry in LENS_DEPTH_OVERRIDE");
  });

  test("the chip's label is not the bare assertion 'Live'", () => {
    const label = newsBlock.match(/label:\s*'([^']+)'/)?.[1];
    assert.ok(label, "the override must set a label");
    assert.notEqual(label, "Live");
  });

  test("the caption names the real sources and the freshness status", () => {
    const caption = newsBlock.match(/caption:\s*'([^']+)'/)?.[1] || "";
    assert.ok(caption.includes("GDELT"), "the caption must name GDELT");
    assert.ok(caption.includes("RSS"), "the caption must name the RSS feeds");
    assert.ok(/fresh/.test(caption) && /stale/.test(caption) && /unavailable/.test(caption),
      "the caption must point at the fresh | stale | unavailable status the room shows");
    assert.ok(!caption.includes("polled live from an external source"),
      "the caption must not carry the generic arrival assertion");
  });

  test("the generic REAL_LIVE tier is untouched for other lenses", () => {
    assert.ok(src.includes("Real, polled live from an external source."),
      "TIER_INFO's generic REAL_LIVE caption stays for lenses that do poll live");
  });
});
