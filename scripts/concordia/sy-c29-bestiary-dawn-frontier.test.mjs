import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { dawnFrontierBestiary, DAWN_MISSING_SOURCES }
  from "../../server/lib/concordia-bestiary-dawn-frontier.js";
import fs2 from "node:fs";
describe("SY-C29 Dawn + Frontier bestiary", () => {
  it("Frontier real rows; Dawn honest-empty, absence verified in tree", () => {
    assert.equal(fs2.existsSync(path.join(ROOT, "content/world/dawn")),
      false);
    const frontier = JSON.parse(read(
      "content/world/concord-link-frontier/creatures.json"));
    const out = dawnFrontierBestiary({ frontierRows: frontier,
      discoveredIds: [frontier[0].id] });
    const [dawn, front] = out.lands;
    assert.equal(dawn.honestEmpty, true);
    assert.deepEqual(dawn.missingSources, [...DAWN_MISSING_SOURCES]);
    assert.equal(front.counts.total, frontier.length);
    assert.equal(front.entries.find((e) => e.discovered).name,
      frontier[0].name);
    assert.ok(front.entries.filter((e) => !e.discovered)
      .every((e) => e.name === null && e.description === null));
    assert.equal(out.counts.total, frontier.length);
  });
  it("no rows supplied: both honest-empty, nothing invented", () => {
    const out = dawnFrontierBestiary({});
    assert.ok(out.lands.every((l) => l.honestEmpty));
    assert.equal(out.counts.total, 0);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayBestiaryDawnFrontier, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.bestiaryDawnFrontier': false/);
  });
});
