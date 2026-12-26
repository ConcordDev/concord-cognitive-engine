// Concordia integration Phase 5 pin: the five double-check not-met
// tickets, headless proof built where possible, exact remainder
// pinned where acceptance cannot be met headless. Substituted
// acceptance never counts done: all five verdicts are partial.
//   SY-01 ">=40 recipes, >=30 gun parts, >=30 spell components
//     loaded by EditMode tests" — real loaders count 0/0/0 authored
//     (4 craft chains are not cooking recipes; no part/component
//     catalog in tree; Resources/GameplayCore json absent).
//   PF-05 "gain measured vs embed breakage" — local TEST header-gate
//     + SAB/Atomics measurement + embed-surface classification over
//     real tree files; gate default OFF, nothing emitted; browser
//     gain/breakage unmeasured (deploy decision owed).
//   WF-08 "PlayMode agent walks plaza -> gate across a tile seam" —
//     plaza district tile derived from real city-layout, tile-graph
//     path to edge tile pinned (baked:false); no gate node authored
//     in city-layout, PlayMode/editor bake proof-blocked.
//   AD-04 "4 raids; 8-player party test with bots" — 8 labelled
//     TEST players through the real raids consumer (shared store,
//     Phase 5) defeat Hollow Warden at exact scaled HP, loot
//     record-only ccMoved 0, abandon + outsider/over-cap refusals;
//     authored raids remain 2 of 4.
//   CP-12 "4 raids with bosses bound" — 2 bound exact, 2 empty
//     slots named, none invented.
// Plus BATCHES-status.csv sweep validation when the ledger file is
// present beside the worktree (it lives outside the repo; guarded).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchConcordiaSystem }
  from "../../server/lib/concordia-integration-index.js";
import { listCookingRecipes }
  from "../../server/lib/concordia-cooking.js";
import { buildBenchPanel }
  from "../../server/lib/concordia-gunsmithing-bench.js";
import { buildDeskPanel }
  from "../../server/lib/concordia-spellcrafting-desk.js";
import { modulePacksFromListing, GAMEPLAY_CORE_MODULES }
  from "../../server/lib/concordia-content-packs.js";
import { measureThreadsSpike }
  from "../../server/lib/concordia-threads-measurement.js";
import { buildNavTileGraph, navPath, TILE_SIZE_M }
  from "../../server/lib/concordia-nav-tiles.js";
import { sampleRenderedHeight }
  from "../../server/lib/world-terrain.js";
import { compileRaidRoster }
  from "../../server/lib/concordia-raid-roster.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));

test("SY-01 loader counts exact: 0/40 recipes, 0/30 gun parts, 0/30 spell components", () => {
  const chains = readJson("content/world/concordia-hub/recipes/chains.json").chains;
  assert.equal(chains.length, 4); // authored craft chains, real
  const cooking = listCookingRecipes(chains);
  assert.equal(cooking.entries.length, 0); // none is a cooking recipe in its data
  assert.equal(cooking.excluded.length, 4);
  assert.equal(cooking.empty, true);
  const bench = buildBenchPanel(); // no catalog in tree data
  assert.equal(bench.partCount, 0);
  assert.equal(bench.emptyReason, "no-parts-catalog-in-tree-honest-empty");
  const desk = buildDeskPanel();
  assert.equal(desk.componentCount, 0);
  assert.equal(desk.emptyReason, "no-component-catalog-in-tree-honest-empty");
  // Acceptance files Resources/Concordia/GameplayCore/*.json absent.
  const resDir = path.join(ROOT, "apps/concordia-living-world/unity-client",
    "Assets/Resources/Concordia/GameplayCore");
  assert.equal(fs.existsSync(resDir), false);
  // Pack registry substrate is real but is NOT the acceptance.
  const gcDir = path.join(ROOT, "apps/concordia-living-world/unity-client",
    "Assets/Concordia/Scripts/GameplayCore");
  const packs = modulePacksFromListing(fs.readdirSync(gcDir));
  assert.equal(packs.length, GAMEPLAY_CORE_MODULES.length);
  assert.ok(packs.every((p) => p.present));
  // Verdict arithmetic: 0>=40 false, 0>=30 false, 0>=30 false -> partial.
  assert.ok(cooking.entries.length < 40 && bench.partCount < 30
    && desk.componentCount < 30);
});

test("PF-05 local TEST measurement: gate OFF emits nothing, ON exact pair, SAB local, embeds classified", () => {
  const serverJs = fs.readFileSync(path.join(ROOT, "server/server.js"), "utf8");
  assert.match(serverJs, /Cross-Origin-Resource-Policy", "cross-origin"/);
  assert.doesNotMatch(serverJs, /Cross-Origin-Embedder-Policy/); // not emitted
  const unityRoute = fs.readFileSync(path.join(ROOT,
    "concord-frontend/app/unity-client/index.html/route.ts"), "utf8");
  assert.match(unityRoute, /Same-origin iframe/);
  const iframeFiles = ["UnityFrame.tsx", "LensStationOverlay.tsx",
    "NativeWorldPlayer.tsx"].map((f) => {
    const src = fs.readFileSync(path.join(ROOT,
      "concord-frontend/components/world", f), "utf8");
    assert.match(src, /<iframe/, f);
    return { id: f, kind: "iframe-dynamic-src", crossOrigin: null };
  });
  const m = measureThreadsSpike({ surfaces: [
    { id: "server.js CORP header", kind: "response-header",
      crossOrigin: true, corp: "cross-origin" },
    { id: "unity-client route", kind: "same-origin-iframe-embed",
      crossOrigin: false },
    ...iframeFiles,
  ] });
  assert.equal(m.verdict, "partial");
  assert.equal(m.headers.gateDefault, "off");
  assert.equal(m.headers.emittedByDefault, 0);
  assert.deepEqual(m.headers.offHeaders, {});
  assert.deepEqual(m.headers.onHeaders, {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  });
  assert.equal(m.headers.onIsExactPair, true);
  assert.equal(m.headers.deployGate.wiredIntoServer, false);
  // Local in-process SAB/Atomics actually executed (Node TEST label).
  assert.equal(m.sharedArrayBuffer.sharedArrayBuffer, true);
  assert.equal(m.sharedArrayBuffer.atomicsOk, true);
  assert.equal(m.sharedArrayBuffer.counterAfter, 42);
  assert.equal(m.sharedArrayBuffer.gainClaimed, false);
  assert.equal(m.sharedArrayBuffer.detect.threads, false); // not isolated here
  assert.equal(m.sharedArrayBuffer.detectIsolated.threads, true);
  assert.deepEqual(m.embeds.counts, { surfaces: 5, survives: 1,
    survivesWithCorp: 1, wouldBreak: 0, unknownOrigin: 3 });
  assert.match(m.remainder, /deploy decision/);
});

test("WF-08 nav path proof: plaza tile from real layout, path to edge tile, gate node absent, baked false", async () => {
  const layout = readJson("content/world/concordia-hub/city-layout.json");
  const plaza = layout.buildings.filter(
    (b) => b.district_id === "concordia-hub:plaza");
  assert.equal(plaza.length, 9);
  const cx = plaza.reduce((a, b) => a + b.position.x, 0) / plaza.length;
  const cz = plaza.reduce((a, b) => a + b.position.z, 0) / plaza.length;
  const sideM = 2000;
  const tx = Math.floor((cx + sideM / 2) / TILE_SIZE_M);
  const tz = Math.floor((cz + sideM / 2) / TILE_SIZE_M);
  assert.equal(`t${tx}_${tz}`, "t1_1");
  // No gate node authored anywhere in the layout (id/name scan).
  const named = [...layout.buildings, ...layout.landingPads]
    .filter((b) => /gate/i.test(`${b.id} ${b.name ?? ""}`));
  assert.equal(named.length, 0);
  const graph = buildNavTileGraph({ sideM, heightAt: sampleRenderedHeight });
  assert.equal(graph.ok, true);
  assert.deepEqual(graph.counts, { tiles: 16, walkable: 16, edges: 24 });
  assert.equal(graph.baked, false);
  // Plaza tile -> far edge tile (NOT a gate; none authored to walk to).
  const p = navPath(graph, "t1_1", "t3_3");
  assert.equal(p.ok, true);
  assert.deepEqual(p.path, ["t1_1", "t2_1", "t3_1", "t3_2", "t3_3"]);
  assert.equal(p.costM, 2048);
  assert.equal(p.baked, false);
  // Same path through the real consumer (Phase 3 nav-tiles wire).
  const viaConsumer = await dispatchConcordiaSystem({
    userId: "TEST-nav", worldId: "TEST-world", system: "nav-tiles",
    action: "path", input: { fromId: "t1_1", toId: "t3_3" },
    flags: { "cf.world.navTiles": true } });
  assert.equal(viaConsumer.ok, true);
  assert.deepEqual(viaConsumer.path, p.path);
  assert.equal(viaConsumer.costM, 2048);
  assert.equal(viaConsumer.baked, false);
});

test("AD-04 8-player TEST bot raid through consumer: exact scaled HP, defeat, loot record-only, abandon", async () => {
  const members = Array.from({ length: 8 }, (_, i) => `TEST-bot-${i + 1}`);
  const d = (action, input, userId) => dispatchConcordiaSystem({
    userId, worldId: "TEST-world", system: "raids", action, input,
    flags: { "cf.play.raids": true } });
  const open = await d("open", { raidId: "raid:hollow_warden",
    nowMs: 1_000_000, party: { id: "TEST-party-8", members } }, members[0]);
  assert.equal(open.ok, true, JSON.stringify(open).slice(0, 300));
  // 4000 authored x (1 + 7*0.6) = 4000 x 5.2 = 20800.
  assert.equal(open.raid.encounter.maxHp, 20800);
  assert.equal(open.raid.encounter.sizeFactor, 5.2);
  assert.equal(open.ccMoved, 0);
  const id = open.raid.id;
  // Outsider + over-cap (500) refused before the fight.
  const outsider = await d("hit", { instanceId: id, damage: 100,
    nowMs: 1_000_100 }, "TEST-outsider");
  assert.equal(outsider.reason, "not-a-raid-member");
  const overCap = await d("hit", { instanceId: id, damage: 501,
    nowMs: 1_000_100 }, members[0]);
  assert.equal(overCap.reason, "damage_cap_exceeded");
  assert.equal(overCap.cap, 500);
  // All 8 bots hit through the consumer as themselves (shared store):
  // 5 rounds x 8 x 500 = 20000, hp 800; then 500 + 300 defeats.
  let last = null, hits = 0;
  for (let round = 0; round < 5; round++)
    for (const m of members) {
      last = await d("hit", { instanceId: id, damage: 500,
        nowMs: 1_001_000 + hits }, m);
      assert.equal(last.ok, true, `${m} round ${round}: ${JSON.stringify(last).slice(0, 200)}`);
      hits++;
    }
  assert.equal(last.raid.encounter.hp, 800);
  last = await d("hit", { instanceId: id, damage: 500, nowMs: 1_002_000 }, members[0]);
  assert.equal(last.raid.encounter.hp, 300);
  last = await d("hit", { instanceId: id, damage: 300, nowMs: 1_002_100 }, members[1]);
  hits += 2;
  assert.equal(hits, 42);
  assert.equal(last.raid.status, "defeated");
  assert.equal(last.raid.encounter.hp, 0);
  assert.equal(Object.keys(last.raid.encounter.damageBy).length, 8);
  assert.equal(last.raid.encounter.damageBy[members[0]], 3000);
  assert.equal(last.raid.encounter.damageBy[members[1]], 2800);
  assert.equal(last.raid.lootEligibility.recordOnly, true);
  assert.deepEqual(last.raid.lootEligibility.eligible, members);
  assert.deepEqual(last.raid.lootEligibility.itemsMinted, []);
  assert.equal(last.raid.lootEligibility.ccMoved, 0);
  assert.equal(last.ccMoved, 0);
  // Lockout from authored 18h applies to every member.
  const lock = await d("lockout", { raidId: "raid:hollow_warden",
    nowMs: 1_002_200 }, members[7]);
  assert.equal(lock.locked, true);
  assert.equal(lock.untilMs, 1_002_100 + 18 * 3600_000);
  // Abandon path on the second authored raid (Tide 6000 x 5.2).
  const open2 = await d("open", { raidId: "raid:tide_colossus",
    nowMs: 1_003_000, party: { id: "TEST-party-8b", members } }, members[0]);
  assert.equal(open2.ok, true);
  assert.equal(open2.raid.encounter.maxHp, 31200);
  const outsiderAbandon = await d("abandon",
    { instanceId: open2.raid.id }, "TEST-outsider");
  assert.equal(outsiderAbandon.reason, "not-a-raid-member");
  const abandoned = await d("abandon", { instanceId: open2.raid.id }, members[3]);
  assert.equal(abandoned.ok, true);
  assert.equal(abandoned.raid.status, "abandoned");
  assert.equal(abandoned.ccMoved, 0);
  // Flag-off refuses (legacy untouched).
  const off = await dispatchConcordiaSystem({ userId: members[0],
    worldId: "TEST-world", system: "raids", action: "roster",
    input: {}, flags: {} });
  assert.equal(off.reason, "flag_off");
});

test("CP-12 boss binding exact: 2 of 4 bound, 2 empty slots named, none invented", async () => {
  const roster = compileRaidRoster({ targetSlots: 4 });
  assert.deepEqual(roster.raids.map((r) => [r.raidId, r.bossId, r.baseHp, r.lockoutH]),
    [["raid:hollow_warden", "hollow_warden", 4000, 18],
     ["raid:tide_colossus", "tide_colossus", 6000, 24]]);
  assert.deepEqual(roster.counts, { authoredRaids: 2, targetSlots: 4,
    emptySlots: 2, landAssigned: 0 });
  assert.equal(roster.gap, 2);
  assert.deepEqual(roster.emptySlots.map((s) => s.slot), [3, 4]);
  assert.ok(roster.emptySlots.every((s) => s.raidId === null
    && /none invented/.test(s.reason)));
  // Unknown raid refused through consumer with known list exact.
  const unknown = await dispatchConcordiaSystem({ userId: "TEST-cp12",
    worldId: "TEST-world", system: "raids", action: "open",
    input: { raidId: "raid:TEST-invented",
      party: { members: ["TEST-cp12", "TEST-ally"] } },
    flags: { "cf.play.raids": true } });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, "unknown-raid");
  assert.deepEqual(unknown.knownRaids,
    ["raid:hollow_warden", "raid:tide_colossus"]);
});

test("status sweep ledger validation (when BATCHES-status.csv present beside wt)", () => {
  const csvPath = path.join(ROOT, "..", "BATCHES-status.csv");
  if (!fs.existsSync(csvPath)) return; // ledger lives outside repo
  // Minimal CSV parse honouring quoted fields + embedded newlines.
  const text = fs.readFileSync(csvPath, "utf8");
  const records = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q && c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
    else if (c === '"') q = !q;
    else if (c === "," && !q) { row.push(cur); cur = ""; }
    else if ((c === "\n" || c === "\r") && !q) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.length > 1 || row[0] !== "") records.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); records.push(row); }
  assert.equal(records.length, 271); // header + 270
  const header = records[0];
  const idIdx = header.indexOf("ticket_id");
  const resIdx = header.indexOf("build_result_20261224");
  const rows = records.slice(1);
  assert.equal(rows.length, 270);
  const ids = rows.map((r) => r[idIdx]);
  assert.equal(new Set(ids).size, 270);
  const counts = { "done-headless": 0, "partial-headless": 0,
    "partial-blocked": 0 };
  for (const r of rows) {
    const cls = r[resIdx].split(" ")[0];
    assert.ok(cls in counts, `${r[idIdx]}: ${r[resIdx]}`);
    assert.ok(r[resIdx].length > cls.length, `${r[idIdx]} empty result detail`);
    counts[cls]++;
  }
  assert.equal(counts["done-headless"] + counts["partial-headless"]
    + counts["partial-blocked"], 270);
  assert.deepEqual(counts, { "done-headless": 95,
    "partial-headless": 174, "partial-blocked": 1 }); // Pass 3 121/148/1, Pass 4 relabels 24 -> 97/172/1, Pass 5 relabels P0-27+AN-F13 -> 95/174/1, total 270
  const byId = new Map(rows.map((r) => [r[idIdx], r[resIdx]]));
  for (const id of ["SY-01", "PF-05", "WF-08", "AD-04", "CP-12",
    "P0-09", "AN-05", "SY-05", "P0-11", "P0-13", "CI-09", "SY-G12", "WF-01",
    "P0-27", "AN-F13"])
    assert.match(byId.get(id), /^partial-headless /, id);
  assert.match(byId.get("CP-03"), /^partial-blocked /);
});
