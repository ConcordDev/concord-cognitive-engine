import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { extractStringTable, validateLocale, localize,
  localizationReport } from "../../server/lib/concordia-localization.js";
function realQuests() {
  return fs.readdirSync(path.join(ROOT, "content/quests"))
    .filter((f) => f.endsWith(".json"))
    .flatMap((f) => JSON.parse(read(path.join("content/quests", f))));
}
describe("AU-02 localization", () => {
  it("extracts real strings from 60 authored quests, keys stable", () => {
    const quests = realQuests();
    assert.equal(quests.length, 60);
    const a = extractStringTable({ quests });
    const b = extractStringTable({ quests });
    assert.deepEqual(a.keys, b.keys);
    assert.ok(a.counts.strings > 100);
    assert.ok(a.keys.every((k) => k.startsWith("quest.")));
    assert.equal(a.sourceLocale, "en");
  });
  it("missing translations named; no fake locale by default", () => {
    const r = localizationReport({ quests: realQuests() });
    assert.deepEqual(r.suppliedLocales, []);
    assert.match(r.localesNote, /no fake locale/);
    const table = extractStringTable({ uiStrings:
      { greet: "Hello {name}", bye: "Bye" } });
    const v = validateLocale(table, "TEST-locale",
      { "ui.greet": "TEST {nombre}" });
    assert.deepEqual(v.missing, ["ui.bye"]);
    assert.equal(v.placeholderMismatches.length, 1);
    assert.deepEqual(v.placeholderMismatches[0].want, ["name"]);
    assert.equal(v.complete, false);
  });
  it("fallback chain exact -> language -> source -> key, named", () => {
    const table = extractStringTable({ uiStrings: { hi: "Hi" } });
    const locales = { "TEST": { "ui.hi": "TEST-hi" } };
    assert.equal(localize(table, locales, "TEST-XX", "ui.hi").text,
      "TEST-hi");
    const fb = localize(table, {}, "fr", "ui.hi");
    assert.equal(fb.text, "Hi");
    assert.equal(fb.fellBack, true);
    assert.equal(fb.localeUsed, "en");
    const none = localize(table, {}, "fr", "ui.absent");
    assert.equal(none.text, "ui.absent");
    assert.match(none.reason, /key shown/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ UiLocalization, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.ui\.localization': false/);
  });
});
