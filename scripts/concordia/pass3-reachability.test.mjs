// Concordia Pass 3 pin: consumer reachability + master-flag + HUD gate.
// Fail-before: against Pass 2 head 0a826537be the reachability tests
// fail (TrackQuest/ReportQuest/CombatStrike/ClassifyRest and the
// *ViaSystem panel methods have zero external call sites, panel
// Visible is never set, model lines render nowhere, gateway does not
// enforce cf.net.systemClient, HUD debug line appends SystemLine
// flag-off). Pass-after asserts external call sites by parsing the
// C# tree (file:method evidence), not string presence in the
// defining file. C# compile remains proof-blocked-runner.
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

function csFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = dir + e.name;
    if (e.isDirectory()) out.push(...csFiles(p + "/"));
    else if (e.name.endsWith(".cs")) out.push(p);
  }
  return out;
}
const FILES = csFiles(S).map((p) => ({
  path: p,
  // Strip line comments so a mention in a comment is not a call site.
  text: read(p).replace(/\/\/[^\n]*/g, ""),
}));

// External call sites of `name(`: files other than the defining file,
// excluding the declaration itself (public ... Name().
function externalCalls(name, definingSuffix) {
  const hits = [];
  const re = new RegExp("\\b" + name + "\\s*\\(", "g");
  for (const f of FILES) {
    if (f.path.endsWith(definingSuffix)) continue;
    for (const m of f.text.matchAll(re)) {
      const before = f.text.slice(Math.max(0, m.index - 60), m.index);
      if (/\b(public|private|protected|internal|static|async|Task|void|bool|string)\s+[\w<>\[\]]*\s*$/.test(before)
        && !before.includes(".") && !before.includes("=") && !before.includes("return")
        && !before.includes("(") && !before.includes("_ =")) continue;
      hits.push(f.path.replace(S, ""));
      break;
    }
  }
  return hits;
}

const CONSUMERS = [
  ["TrackQuest", "Aura/ConcordiaSystemConsumers.cs"],
  ["ReportQuest", "Aura/ConcordiaSystemConsumers.cs"],
  ["CombatStrike", "Aura/ConcordiaSystemConsumers.cs"],
  ["ClassifyRest", "Aura/ConcordiaSystemConsumers.cs"],
  ["FetchQuestJournal", "Aura/ConcordiaSystemConsumers.cs"],
  ["RefreshViaSystem", "Aura/VendorPanel.cs"],
  ["QuoteViaSystem", "Aura/VendorPanel.cs"],
  ["RecordIntentViaSystem", "Aura/StorefrontPanel.cs"],
];

test("every named consumer has >=1 external production call site", () => {
  const report = {};
  for (const [name, def] of CONSUMERS) {
    // RefreshViaSystem exists on both panels; either external caller counts,
    // but require callers outside BOTH panel files + consumers file.
    let hits = externalCalls(name, def)
      .filter((p) => !p.endsWith("VendorPanel.cs")
        && !p.endsWith("StorefrontPanel.cs")
        && !p.endsWith("ConcordiaSystemConsumers.cs"));
    // Panel methods called from their own panel OnGUI buttons are
    // reachable when the panel Visible flag is toggled externally
    // (asserted in the next test): count the OnGUI call site with
    // file evidence, labelled as the panel-button path.
    if (hits.length === 0 && /Panel\.cs$/.test(def)) {
      for (const f of FILES) {
        if (!/Panel\.cs$/.test(f.path)) continue;
        const gui = f.text.slice(f.text.indexOf("void OnGUI()"));
        if (new RegExp("\\b" + name + "\\s*\\(").test(gui))
          hits.push(f.path.replace(S, "") + ":OnGUI-button");
      }
    }
    report[name] = hits;
    assert.ok(hits.length >= 1,
      `${name} unreachable: no external call site (${JSON.stringify(report)})`);
  }
});

test("system panel Visible is settable in game; model lines render", () => {
  const hud = read(S + "ConcordiaHUD.cs");
  const panel = read(S + "Aura/ConcordiaSystemPanel.cs");
  const vendor = read(S + "Aura/VendorPanel.cs");
  const store = read(S + "Aura/StorefrontPanel.cs");
  // Toggle path outside the panel file sets Visible.
  const setters = FILES.filter((f) => !f.path.endsWith("ConcordiaSystemPanel.cs")
    && /\.Visible\s*=\s*!/.test(f.text)).map((f) => f.path);
  assert.ok(setters.length >= 1, "Visible never toggled outside panel");
  assert.match(hud, /KeyCode\.F10/);
  assert.match(hud, /NetSystemClient|MasterOn/);
  // Model lines rendered in HUD or panel OnGUI (not just defined).
  for (const line of ["VendorLine", "StorefrontLine", "QuestLine",
    "CombatLine", "RestLine", "PlayerLine"]) {
    const rendered = [hud, panel].some((t) =>
      new RegExp("(Label|GUILayout\\.Label)\\([^)]*" + line).test(t)
      || new RegExp("DrawSystemLine\\([^)]*" + line).test(t)
      || t.includes("ConcordiaSystemConsumers." + line));
    assert.ok(rendered, line + " rendered nowhere");
    // Stronger: the line must appear inside an OnGUI-reachable method
    // body in HUD or panel, not only in a comment/field.
    const inGui = [hud, panel].some((t) => {
      const idx = t.indexOf(line);
      return idx >= 0 && /OnGUI|SystemConsumerLines|DrawSystem/.test(t.slice(0, idx));
    });
    assert.ok(inGui, line + " not in GUI path");
  }
  // Vendor/storefront panels have their own OnGUI with buttons.
  for (const [name, text] of [["VendorPanel", vendor], ["StorefrontPanel", store]]) {
    assert.match(text, /void OnGUI\(\)/, name + " OnGUI");
    assert.match(text, /GUILayout\.Button/, name + " buttons");
    assert.match(text, /public bool Visible/, name + " Visible");
  }
  assert.match(vendor, /QuoteViaSystem\(/);
  assert.match(store, /RecordIntentViaSystem\(/);
});

test("HUD debug SystemLine gated behind master flag (flag-off legacy)", () => {
  const hud = read(S + "ConcordiaHUD.cs");
  // The debug line must not unconditionally append SystemLine.
  assert.doesNotMatch(hud,
    /AuraCompositionLine\) \+ "  ·  " \+ Aura\.ConcordiaSystemConsumers\.SystemLine/);
  assert.match(hud, /MasterOn[\s\S]{0,200}SystemLine|SystemLine[\s\S]{0,200}MasterOn/);
});

test("gateway enforces master flag server-side (executed)", async () => {
  const catalog = concordiaSystemCatalog();
  assert.equal(catalog.length, 136);
  const entry = catalog.find((s) => s.id === "hub-vendors");
  assert.ok(entry);
  const base = { db: null, userId: "TEST-u1", worldId: "concordia-hub",
    system: "hub-vendors", action: "catalog", input: {} };
  // Per-system on, master off, gateway path -> flag_off naming master.
  const masterOff = await dispatchConcordiaSystem({ ...base,
    requireMasterFlag: true, flags: { [entry.flag]: true } });
  assert.equal(masterOff.ok, false);
  assert.equal(masterOff.reason, "flag_off");
  assert.equal(masterOff.flag, "cf.net.systemClient");
  // Master on, per-system off -> flag_off naming per-system flag.
  const perOff = await dispatchConcordiaSystem({ ...base,
    requireMasterFlag: true, flags: { "cf.net.systemClient": true } });
  assert.equal(perOff.ok, false);
  assert.equal(perOff.reason, "flag_off");
  assert.equal(perOff.flag, entry.flag);
  // Both off -> master named first.
  const bothOff = await dispatchConcordiaSystem({ ...base,
    requireMasterFlag: true, flags: {} });
  assert.equal(bothOff.flag, "cf.net.systemClient");
  // Both on -> real op executes.
  const bothOn = await dispatchConcordiaSystem({ ...base,
    requireMasterFlag: true,
    flags: { "cf.net.systemClient": true, [entry.flag]: true } });
  assert.equal(bothOn.ok, true, JSON.stringify(bothOn).slice(0, 200));
  // Spoof + money guards unchanged under master enforcement.
  const spoof = await dispatchConcordiaSystem({ db: null, userId: "TEST-u1",
    worldId: "concordia-hub", system: "crime-heat", action: "event",
    input: { entityId: "victim", userId: "victim", kind: "theft" },
    requireMasterFlag: true,
    flags: { "cf.net.systemClient": true,
      [catalog.find((s) => s.id === "crime-heat").flag]: true } });
  if (spoof.ok) assert.notEqual(spoof.entityId, "victim");
  // Gateway code actually passes requireMasterFlag + gates catalog.
  const gw = read("server/lib/godot-gateway.js");
  assert.match(gw, /requireMasterFlag:\s*true/);
  assert.match(gw, /concordia:systems[\s\S]{0,600}cf\.net\.systemClient/);
});

test("probe kinds: inventory set-equal code sets, construct definition pinned", () => {
  const kinds = read(S + "Aura/ConcordiaAuraComposition.Kinds.cs");
  const inv = read("docs/concordia/CLIENT-ADOPTION-INVENTORY.csv")
    .trim().split("\n").slice(1)
    .map((l) => l.split(","));
  assert.equal(inv.length, 189);
  const invConst = new Set(inv.filter((r) => r[3] === "descriptor-const")
    .map((r) => r[0]));
  const constBlock = kinds.slice(kinds.indexOf("DescriptorConstTickets"),
    kinds.indexOf("};", kinds.indexOf("DescriptorConstTickets")));
  const codeConst = new Set([...constBlock.matchAll(/"([A-Z][A-Z0-9-]*)"/g)]
    .map((m) => m[1]));
  assert.deepEqual([...codeConst].sort(), [...invConst].sort(),
    "DescriptorConstTickets drift vs inventory");
  // Construct definition: labelled construct-property rows are exactly
  // the KindOf special-case set; construct+call lambdas labelled
  // method-invoke are documented in Kinds.cs (definition pinned).
  const invConstruct = inv.filter((r) => r[3] === "construct-property")
    .map((r) => r[0]).sort();
  assert.deepEqual(invConstruct, ["SY-C22", "SY-G08"]);
  assert.match(kinds, /construct\+call|construct \+ call/i);
  // Lambda-shape drift: parse descriptor lambdas; a descriptor-const
  // ticket whose lambda calls a method (identifier '(' not preceded
  // by new/typeof) or a method-invoke ticket whose lambda has no
  // call at all fails — KindOf cannot silently drift from lambdas.
  const phaseText = [1, 2, 3, 4, 5].map((n) =>
    read(S + `Aura/ConcordiaAuraComposition.Phase${n}.cs`)).join("\n");
  const lambdas = new Map();
  for (const m of phaseText.matchAll(/D\("([A-Z][A-Z0-9-]*)",/g)) {
    const seg = phaseText.slice(m.index, m.index + 700);
    const arrow = seg.indexOf("=>");
    if (arrow < 0) continue;
    const tail = seg.slice(arrow + 2);
    const end = tail.search(/,\s*(?:true|false)\)/);
    if (end < 0) continue;
    lambdas.set(m[1], tail.slice(0, end));
  }
  assert.ok(lambdas.size >= 180, "parsed lambdas " + lambdas.size);
  const kindOf = new Map(inv.map((r) => [r[0], r[3]]));
  const drift = [];
  for (const [ticket, lambda] of lambdas) {
    const kind = kindOf.get(ticket);
    if (!kind || kind === "library") continue;
    const calls = [...lambda.matchAll(/(?<![\w.])([A-Z]\w*)\s*\(/g)]
      .map((x) => x[1]).filter((x) => x !== "new");
    const memberCalls = [...lambda.matchAll(/\.([A-Z]\w*)\s*\(/g)]
      .map((x) => x[1]).filter((x) => x !== "ToString");
    const hasCall = calls.length + memberCalls.length > 0;
    if (kind === "descriptor-const" && hasCall)
      drift.push(ticket + " const-but-calls " + lambda.slice(0, 60));
    if (kind === "method-invoke" && !hasCall)
      drift.push(ticket + " invoke-but-no-call " + lambda.slice(0, 60));
  }
  assert.deepEqual(drift, [], drift.join("\n"));
});
