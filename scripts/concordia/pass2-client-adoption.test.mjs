// Concordia Pass 2 pin: client adoption + honesty closure.
// Fail-before: run against head 6b6eccecf4 this file failed 6/6
// (no Unity concordia:system sender, no consumers, 229 flags, no
// descriptor kinds/inventory, thin tickets uncatalogued, gamepad/
// healthbar unwired). Pass-after pins the closure headless-side;
// C# compile/EditMode/PlayMode remain proof-blocked-runner/editor.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { concordiaSystemCatalog, dispatchConcordiaSystem }
  from "../../server/lib/concordia-integration-index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const S = "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/";

test("client sends concordia:system over existing socket, flag-gated, correlated", () => {
  const client = read(S + "ConcordClient.cs");
  assert.match(client, /SendEvt\("concordia:system"/);
  assert.match(client, /SendEvt\("concordia:systems"/);
  assert.match(client, /concordia:system:result/);
  assert.match(client, /concordia:systems:result/);
  assert.match(client, /NetSystemClient/);
  assert.match(client, /no_gateway/);
  assert.match(client, /flag_off/);
  assert.match(client, /timeout/);
  // No parallel socket: the sender lives on ConcordClient itself.
  assert.doesNotMatch(read(S + "Aura/ConcordiaSystemClient.cs"),
    /ClientWebSocket|new WebSocket/);
  const sys = read(S + "Aura/ConcordiaSystemClient.cs");
  assert.doesNotMatch(sys, /\\"userId\\":/);
  assert.doesNotMatch(sys, /\\"buyerId\\":/);
  assert.match(sys, /requestId/);
  assert.match(sys, /unknown_system/);
  // Wire shape keys exactly as gateway reads them.
  for (const k of ["system", "action", "worldId", "requestId", "input"])
    assert.ok(sys.includes('\\"' + k + '\\":'), k);
});

test("slice consumers use responses (lines + raw bodies applied)", () => {
  const cons = read(S + "Aura/ConcordiaSystemConsumers.cs");
  for (const id of ["hub-vendors", "creator-storefronts", "quest-journal",
    "quest-tracker", "quest-sync", "swing-registry", "combat-events",
    "rest-retry"])
    assert.ok(cons.includes(id), id);
  for (const field of ["VendorLine", "StorefrontLine", "QuestLine",
    "CombatLine", "PlayerLine", "ConnectionLine", "VendorRaw",
    "StorefrontRaw", "QuestRaw"])
    assert.ok(cons.includes(field), field);
  // Quest ack response drives the autosave trigger; combat ack is
  // recorded-not-applied by name (P0-14).
  assert.match(cons, /QuestSync\.OnAck/);
  assert.match(cons, /ack recorded, not applied \(P0-14\)/);
  const panel = read(S + "Aura/ConcordiaSystemPanel.cs");
  assert.match(panel, /InvokeCatalog/);
  assert.match(panel, /FetchCatalog/);
  assert.match(panel, /ResultLine/);
  assert.match(panel, /KindLabel/);
});

test("flag parity 230 exact, master default OFF", () => {
  const bridge = read("server/lib/unity-bridge.js");
  const flagsCs = read(S + "Aura/ConcordiaFlags.cs");
  const hello = [...bridge.matchAll(/'(cf\.[a-zA-Z0-9.]+)':\s*(?:true|false)/g)].map(m => m[1]);
  const env = [...bridge.matchAll(/'(cf\.[a-zA-Z0-9.]+)':\s*'[A-Z][A-Z0-9_]*'/g)].map(m => m[1]);
  const consts = [...flagsCs.matchAll(/=\s*"(cf\.[a-zA-Z0-9.]+)";/g)].map(m => m[1]);
  const defaults = [...flagsCs.matchAll(/\{\s*\w+,\s*(?:true|false)\s*\}/g)];
  for (const [n, a] of [["hello", hello], ["env", env], ["consts", consts]])
    assert.equal(new Set(a).size, 230, n + "=" + new Set(a).size);
  assert.equal(defaults.length, 230, "defaults=" + defaults.length);
  assert.ok(hello.includes("cf.net.systemClient"));
  assert.match(flagsCs, /\{\s*NetSystemClient,\s*false\s*\}/);
  assert.match(bridge, /'cf\.net\.systemClient': false/);
});

test("descriptor kinds classified; inventory recount exact; unexplained const 0", () => {
  const comp = read(S + "Aura/ConcordiaAuraComposition.cs");
  assert.match(comp, /ProbeKind/);
  assert.match(comp, /LastProbeResults/);
  assert.doesNotMatch(comp, /discarded/i);
  const inv = read("docs/concordia/CLIENT-ADOPTION-INVENTORY.csv")
    .trim().split("\n");
  assert.equal(inv.length - 1, 189, "inventory rows");
  const kinds = {};
  for (const line of inv.slice(1)) {
    const kind = line.split(",")[3];
    kinds[kind] = (kinds[kind] || 0) + 1;
  }
  assert.deepEqual(kinds, {
    "method-invoke": 115, "construct-property": 2,
    "descriptor-const": 57, "library": 15,
  });
  const unexplained = inv.slice(1).filter(l =>
    /,descriptor-const,/.test(l)
    && !/ConcordiaSystemPanel|VendorPanel|StorefrontPanel/.test(l));
  assert.equal(unexplained.length, 0, unexplained.join("\n"));
  // Every inventory row names a consumer.
  for (const line of inv.slice(1))
    assert.ok(line.split(",").length >= 7, line);
});

test("catalog 136; thin + sweep + slice systems present; dispatch contract", async () => {
  const catalog = concordiaSystemCatalog();
  assert.equal(catalog.length, 136);
  const ids = new Set(catalog.map(s => s.id));
  for (const id of ["enemy-health-bar", "interior-grammar",
    "ruins-settlements", "hollow-warden", "hub-vendors",
    "creator-storefronts", "containers", "forge-panel",
    "spellcasting", "hub-metro", "crime-heat"])
    assert.ok(ids.has(id), id);
  const flags = {};
  for (const s of catalog) flags[s.flag] = true;
  const d = (system, action, input = {}, f = flags, userId = "u1") =>
    dispatchConcordiaSystem({ db: null, userId, worldId: "concordia-hub",
      system, action, input, flags: f });
  // Client request shape (system/action/input) reaches real ops.
  const vendor = await d("hub-vendors", "catalog");
  assert.equal(vendor.ok, true);
  assert.ok(vendor.vendors.length >= 3);
  const quote = await d("hub-vendors", "quote",
    { npcId: "merchant_01", itemId: "stone", quantity: 2 });
  assert.equal(quote.ok, true);
  assert.equal(quote.currency, "sparks");
  // Flag-off / unknown refuse by name; module never runs.
  assert.equal((await d("hub-vendors", "catalog", {}, {})).reason, "flag_off");
  assert.equal((await d("nope", "x")).reason, "unknown_system");
  assert.equal((await d("hub-vendors", "nope")).reason, "unknown_action");
  assert.equal((await d("hub-vendors", "catalog", {}, flags, null)).reason,
    "auth_required");
  // Identity spoof in input is never trusted (crime-heat entity).
  const heat = await d("crime-heat", "event",
    { amount: 5, entityId: "victim", userId: "victim" });
  assert.equal(heat.entityId, "u1");
  // Storefront without db refuses honestly; no invented listings.
  assert.equal((await d("creator-storefronts", "list")).reason,
    "db_unavailable");
  // Thin-ticket ops behave.
  assert.equal((await d("enemy-health-bar", "derive",
    { hp: 40, maxHp: 80 })).fraction, 0.5);
  assert.equal((await d("enemy-health-bar", "derive", {})).visible, false);
  const warden = await d("hollow-warden", "create", { partySize: 1 });
  assert.equal(warden.ok, true);
  const hit = await d("hollow-warden", "hit",
    { damage: 10, userId: "victim" });
  assert.equal(hit.ok, true);
  assert.ok(hit.hp < warden.encounter.maxHp);
  assert.equal((await d("forge-panel", "panel", {})).empty, true);
  const metro = await d("hub-metro", "derive", {});
  assert.equal(metro.ok, true);
  assert.ok(metro.counts.districts > 0);
});

test("gamepad + healthbar + rest-retry client wiring", () => {
  const player = read(S + "ConcordiaPlayer.cs");
  assert.match(player, /GamepadLook\.LookDelta/);
  assert.match(player, /InputGamepadLook/);
  assert.match(player, /GamepadSensitivity/);
  const hud = read(S + "ConcordiaHUD.cs");
  assert.match(hud, /EnemyHealthBar\.Fraction/);
  assert.match(hud, /ConcordiaSystemConsumers\.ConnectionLine/);
  assert.match(hud, /ConcordiaSystemConsumers\.SystemLine/);
  const rest = read(S + "Aura/Net/ConcordRest.cs");
  assert.match(rest, /RestRetryPolicy\.ShouldRetry/);
  assert.match(rest, /NetRestRetry/);
});
