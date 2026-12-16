// GB-1729 PR 2: the three adaptive_music lookups (domains/music.js,
// domains/studio.js, server.js) used `visibility != 'private'`, which
// defeats idx_dtus_visibility and leaves the LIKE scan walking ~1.2M
// rows. The IN form is index-usable and — over the DTU write
// vocabulary — returns the same rows. These pins read the sources:
// each adaptive query carries the IN form, no `!= 'private'` survives
// in any of the three files (each held exactly one, all adaptive),
// and the equivalence guard: the DTU schema enum stays exactly the
// four values the equivalence was proven over — a fifth value fails
// this pin and forces the predicate to be revisited.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const IN_FORM = "visibility IN ('public', 'internal', 'marketplace')";

describe("adaptive_music visibility predicate (GB-1729 PR 2)", () => {
  for (const [file, marker] of [
    ["domains/music.js", "tags_json LIKE '%adaptive_music%'"],
    ["domains/studio.js", "tags_json LIKE '%adaptive_music%'"],
    ["server.js", "tags_json LIKE ? AND visibility"],
  ]) {
    it(`${file}: the adaptive lookup uses the IN form and no != 'private' remains in the file`, () => {
      const text = read(file);
      const at = text.indexOf(marker);
      assert.ok(at >= 0, "the adaptive lookup is present");
      const block = text.slice(at, at + 200);
      assert.ok(block.includes(IN_FORM), `the adaptive query carries ${IN_FORM}`);
      assert.ok(!text.includes("visibility != 'private'"), "no != 'private' survives in this file");
    });
  }

  it("equivalence guard: the DTU visibility enum is exactly private/internal/public/marketplace", () => {
    const text = read("server.js");
    assert.ok(text.includes('z.enum(["private", "internal", "public", "marketplace"])'),
      "the DTU write vocabulary the IN equivalence was proven over is unchanged");
  });
});
