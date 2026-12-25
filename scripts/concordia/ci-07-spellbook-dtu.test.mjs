import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { publishSpellbook, sellSpellbookIntent, useSpellbook }
  from "../../server/lib/concordia-spellbook-dtu.js";
const book = { id: "book-1", ownerId: "TEST-owner",
  meta: { license_class: "tradeable" },
  data: { spells: [{ id: "dtu_lattice_arc_v1", resource_bar: "mana",
    bar_cost: 18, range_m: 14 }, { id: "bogus" }] } };
describe("CI-07 spellbook DTU", () => {
  it("publish requires licence pass + a real normalized spell", () => {
    const p = publishSpellbook(book);
    assert.equal(p.ok, true);
    assert.deepEqual(p.spellIds, ["dtu_lattice_arc_v1"]);
    assert.deepEqual(p.invalidSpellIds, ["bogus"]);
    assert.equal(p.moneyMoved, 0);
    assert.equal(publishSpellbook({ id: "e",
      meta: { license_class: "tradeable" }, data: { spells: [] } }).reason,
      "no-valid-spells-honest-empty");
    const raw = { id: "raw", meta: { source: "mixamo", file: "x.fbx" },
      data: { spells: book.data.spells } };
    assert.equal(publishSpellbook(raw).ok, false);
  });
  it("sell is record-only intent, moneyMoved 0 pinned", () => {
    const s = sellSpellbookIntent(book, { buyerId: "TEST-buyer", price: 50 });
    assert.equal(s.ok, true); assert.equal(s.moneyMoved, 0);
    assert.equal(s.ccMoved, 0); assert.equal(s.status, "recorded_money_off");
    assert.equal(sellSpellbookIntent(book,
      { buyerId: "b", price: 0 }).status, "recorded_free");
  });
  it("use validates ownership + real spell data", () => {
    assert.equal(useSpellbook(book, { userId: "TEST-owner",
      spellId: "dtu_lattice_arc_v1" }).ok, true);
    assert.equal(useSpellbook(book, { userId: "someone-else",
      spellId: "dtu_lattice_arc_v1" }).reason, "not-owner");
    assert.equal(useSpellbook(book, { userId: "TEST-owner",
      spellId: "fireball-invented" }).reason, "unknown-spell");
    assert.equal(useSpellbook({ id: "x", data: { spells: [] } },
      { userId: "u", spellId: "s" }).reason, "owner-unknown-honest-refusal");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomySpellbookDtu, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.spellbookDtu': false/);
  });
});
