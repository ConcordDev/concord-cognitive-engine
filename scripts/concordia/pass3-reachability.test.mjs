// Concordia Pass 3 pin, Pass 4 hardened (RE-AUDIT-3 fix 2):
// consumer reachability + master-flag + HUD gate.
// Hardening: block+line comments AND string/char literals stripped
// (length-preserving) before parsing; a call site counts only inside
// a reachable method span (Update/OnGUI/HitScan/Refresh/Send/Start/
// Awake/OnEnable/FixedUpdate/LateUpdate — panel button handlers live
// inside OnGUI) and never inside an if(false)/while(false) dead
// branch; SystemConsumerLines must be CALLED from ConcordiaHUD.OnGUI
// and its lines array must carry all six model lines; Visible toggle
// asserted inside ConcordiaHUD.Update with F10 + MasterOn in the same
// method block; Vendor Buy call site + newSparksBalance parse/shown +
// 402 branch + storefront record-only asserted.
// Fail-before demonstrated Pass 4: hardened pin fails on Pass 2 head
// tree (CONCORDIA_PIN_ROOT fixture) and on a dead-branch fixture
// (TrackQuest call moved into if(false) + comment/string mentions).
// C# compile remains proof-blocked-runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { concordiaSystemCatalog, dispatchConcordiaSystem }
  from "../../server/lib/concordia-integration-index.js";

const ROOT = process.env.CONCORDIA_PIN_ROOT
  ? path.resolve(process.env.CONCORDIA_PIN_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const S = "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/";

// Length-preserving strip: block comments, line comments, regular /
// verbatim / interpolated strings, char literals -> spaces (newlines
// kept), so offsets and brace matching stay valid and a mention in a
// comment or string can never count as a call site.
function stripCs(src) {
  const out = src.split("");
  const blank = (a, b) => {
    for (let i = a; i < b && i < out.length; i++)
      if (out[i] !== "\n") out[i] = " ";
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1] || "";
    if (c === "/" && n === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      blank(i, stop); i = stop;
    } else if (c === "/" && n === "/") {
      let stop = src.indexOf("\n", i);
      if (stop < 0) stop = src.length;
      blank(i, stop); i = stop;
    } else if ((c === "@" || c === "$") && n === '"'
        || c === "$" && n === "@" && src[i + 2] === '"'
        || c === "@" && n === "$" && src[i + 2] === '"') {
      // Verbatim / interpolated-verbatim: ends at unescaped "" pair end.
      let j = src.indexOf('"', i) + 1;
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') { j += 2; continue; }
          j++; break;
        }
        j++;
      }
      blank(i, j); i = j;
    } else if (c === '"' || (c === "$" && n === '"')) {
      let j = c === "$" ? i + 2 : i + 1;
      while (j < src.length && src[j] !== "\n") {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === '"') { j++; break; }
        j++;
      }
      blank(i, j); i = j;
    } else if (c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== "\n") {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "'") { j++; break; }
        j++;
      }
      // Only blank plausible char literals (short), not apostrophes
      // in already-stripped comment space.
      if (j - i <= 6) { blank(i, j); i = j; } else i++;
    } else i++;
  }
  return out.join("");
}

function braceSpan(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return [openIdx, i];
  }
  return [openIdx, text.length];
}

const REACHABLE = ["Update", "OnGUI", "HitScan", "Refresh", "Send",
  "Start", "Awake", "OnEnable", "FixedUpdate", "LateUpdate"];

// Spans of reachable method bodies in stripped text.
function reachableSpans(text) {
  const spans = [];
  const re = new RegExp("\\b(" + REACHABLE.join("|")
    + ")\\s*\\([^)]*\\)\\s*\\{", "g");
  for (const m of text.matchAll(re)) {
    // Skip call sites masquerading as declarations: a declaration has
    // a return type / modifier before the name on the same statement.
    const before = text.slice(Math.max(0, m.index - 80), m.index);
    if (/[.=]\s*$/.test(before.trimEnd().slice(-2))) continue;
    if (!/\b(void|bool|Task|IEnumerator|async|public|private|protected|internal|static|override)\b[^;{}]*$/.test(before)
        && !/^\s*$/.test(before.split("\n").pop())) continue;
    const open = m.index + m[0].length - 1;
    spans.push({ method: m[1], span: braceSpan(text, open) });
  }
  return spans;
}

// Pass 5 (RE-AUDIT-4): constant-false conditions generalized —
// false, !true, false==true, true==false, and integer literal
// comparisons that evaluate false (1==0, 0==1, 1!=1, 0>1, ...).
function isConstantFalse(cond) {
  const c = cond.replace(/\s+/g, "");
  if (c === "false" || c === "!true" || c === "false==true"
      || c === "true==false" || c === "false!=false"
      || c === "true!=true") return true;
  const m = c.match(/^(-?\d+)(==|!=|<=|>=|<|>)(-?\d+)$/);
  if (!m) return false;
  const a = Number(m[1]), b = Number(m[3]);
  return { "==": a === b, "!=": a !== b, "<": a < b, ">": a > b,
    "<=": a <= b, ">=": a >= b }[m[2]] === false;
}

// Balanced-paren condition spans for if/while/for headers.
function conditionalBlocks(text) {
  const blocks = [];
  for (const m of text.matchAll(/\b(if|while|for)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    let depth = 0, close = -1;
    for (let i = open; i < text.length; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")" && --depth === 0) { close = i; break; }
    }
    if (close < 0) continue;
    let cond = text.slice(open + 1, close);
    if (m[1] === "for") cond = cond.split(";")[1] ?? "";
    let j = close + 1;
    while (j < text.length && /\s/.test(text[j])) j++;
    let body;
    if (text[j] === "{") body = braceSpan(text, j);
    else {
      const semi = text.indexOf(";", j);
      body = [j, semi < 0 ? text.length : semi];
    }
    blocks.push({ kind: m[1], cond, head: [m.index, close], body });
  }
  return blocks;
}

// Dead branches: constant-false if/while/for, braced or single-stmt.
function deadSpans(text) {
  return conditionalBlocks(text)
    .filter((b) => isConstantFalse(b.cond))
    .map((b) => b.body);
}

// First unconditional return/throw at method-body top level (brace
// depth 1, statement starts with return/throw — `if (x) return;`
// and `else return;` are conditional and do not count). A call site
// after it in the same method is unreachable (RE-AUDIT-4 early
// return fixture).
function firstUnconditionalReturn(text, span) {
  let depth = 0, stmtStart = span[0] + 1;
  for (let i = span[0]; i <= span[1] && i < text.length; i++) {
    const c = text[i];
    if (c === "{") { depth++; if (depth === 2) stmtStart = i + 1; }
    else if (c === "}") { depth--; if (depth === 1) stmtStart = i + 1; }
    else if (c === ";" && depth === 1) {
      const stmt = text.slice(stmtStart, i).trim();
      if (/^(return|throw)\b/.test(stmt)) {
        const at = text.indexOf(stmt.split(/\s/)[0], stmtStart);
        return at;
      }
      stmtStart = i + 1;
    }
  }
  return -1;
}

function csFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = dir + e.name;
    if (e.isDirectory()) out.push(...csFiles(p + "/"));
    else if (e.name.endsWith(".cs")) out.push(p);
  }
  return out;
}
const FILES = csFiles(S).map((p) => {
  const text = stripCs(read(p));
  return { path: p, text, reach: reachableSpans(text), dead: deadSpans(text) };
});
const fileOf = (suffix) => FILES.find((f) => f.path.endsWith(suffix));
const inSpan = (idx, span) => idx >= span[0] && idx <= span[1];

// Reachable external call sites of `name(`: inside a reachable method
// span, outside dead branches, not the declaration. Panel methods may
// be called from their own panel OnGUI (button handler); every other
// consumer must be called from a different file than its definition.
function reachableCalls(name, definingSuffix, allowOwnPanel = false) {
  const hits = [];
  const re = new RegExp("\\b" + name + "\\s*\\(", "g");
  for (const f of FILES) {
    const own = f.path.endsWith(definingSuffix);
    if (own && !allowOwnPanel) continue;
    for (const m of f.text.matchAll(re)) {
      const before = f.text.slice(Math.max(0, m.index - 60), m.index);
      if (/\b(public|private|protected|internal|static|async|Task|void|bool|string)\s+[\w<>\[\]]*\s*$/.test(before)
        && !before.includes(".") && !before.includes("=")
        && !before.includes("return") && !before.includes("(")
        && !before.includes("_ =")) continue; // declaration
      if (f.dead.some((s) => inSpan(m.index, s))) continue;
      const ctx = f.reach.find((r) => inSpan(m.index, r.span));
      if (!ctx) continue;
      // Pass 5: unreachable after unconditional top-level return.
      const cut = firstUnconditionalReturn(f.text, ctx.span);
      if (cut >= 0 && m.index > cut) continue;
      if (own && ctx.method !== "OnGUI") continue;
      hits.push(f.path.replace(S, "") + ":" + ctx.method);
    }
  }
  return hits;
}

// Method body span by name in one file (stripped text).
function methodSpan(file, name) {
  const re = new RegExp("\\b" + name + "\\s*\\([^)]*\\)\\s*\\{", "g");
  for (const m of file.text.matchAll(re)) {
    const before = file.text.slice(Math.max(0, m.index - 80), m.index);
    if (/[.=]\s*$/.test(before.trimEnd().slice(-2))) continue;
    const open = m.index + m[0].length - 1;
    const span = braceSpan(file.text, open);
    return { span, body: file.text.slice(span[0], span[1] + 1) };
  }
  return null;
}

const CONSUMERS = [
  ["TrackQuest", "Aura/ConcordiaSystemConsumers.cs", false],
  ["ReportQuest", "Aura/ConcordiaSystemConsumers.cs", false],
  ["CombatStrike", "Aura/ConcordiaSystemConsumers.cs", false],
  ["ClassifyRest", "Aura/ConcordiaSystemConsumers.cs", false],
  ["FetchQuestJournal", "Aura/ConcordiaSystemConsumers.cs", false],
  ["RefreshViaSystem", "Aura/VendorPanel.cs", true],
  ["QuoteViaSystem", "Aura/VendorPanel.cs", true],
  ["RecordIntentViaSystem", "Aura/StorefrontPanel.cs", true],
];

test("every named consumer reachable from Update/OnGUI/gameplay method", () => {
  const report = {};
  for (const [name, def, ownPanel] of CONSUMERS) {
    let hits = reachableCalls(name, def, ownPanel);
    if (!ownPanel)
      hits = hits.filter((p) => !p.startsWith("Aura/VendorPanel.cs")
        && !p.startsWith("Aura/StorefrontPanel.cs")
        && !p.startsWith("Aura/ConcordiaSystemConsumers.cs"));
    report[name] = hits;
    assert.ok(hits.length >= 1,
      `${name} unreachable in reachable method (${JSON.stringify(report)})`);
  }
});

test("panel Visible toggle in HUD.Update same block F10+MasterOn; model lines called from OnGUI", () => {
  const hud = fileOf("ConcordiaHUD.cs");
  const panel = fileOf("Aura/ConcordiaSystemPanel.cs");
  const vendor = fileOf("Aura/VendorPanel.cs");
  const store = fileOf("Aura/StorefrontPanel.cs");
  assert.ok(hud && panel && vendor && store);
  const update = methodSpan(hud, "Update");
  assert.ok(update, "HUD.Update span");
  assert.match(update.body, /_relockCursorWhenFree/);
  // Pass 5 (RE-AUDIT-4): toggle must be INSIDE the F10+MasterOn
  // conditional block (not merely same method), every Visible toggle
  // assignment in Update must be so gated (ungated-toggle fixture),
  // and no unconditional top-level return may precede it
  // (early-return fixture).
  const gated = conditionalBlocks(hud.text).filter((b) =>
    b.kind === "if" && /MasterOn/.test(b.cond)
    && /KeyCode\.F10/.test(b.cond)
    && inSpan(b.head[0], update.span));
  assert.ok(gated.length >= 1, "F10+MasterOn conditional block in Update");
  const toggles = [...hud.text.matchAll(/\.Visible\s*=\s*!\s*\w+\.Visible/g)]
    .map((m) => m.index)
    .filter((idx) => inSpan(idx, update.span));
  assert.ok(toggles.length >= 1, "Visible toggle in Update");
  for (const idx of toggles) {
    assert.ok(gated.some((b) => inSpan(idx, b.body)),
      "Visible toggle outside F10+MasterOn block at " + idx);
    assert.ok(!hud.dead.some((s) => inSpan(idx, s)),
      "Visible toggle inside constant-false dead branch at " + idx);
  }
  const cut = firstUnconditionalReturn(hud.text, update.span);
  assert.ok(cut < 0 || cut > Math.max(...toggles),
    "unconditional return before Visible toggle in Update");
  // Pass 5: HUD tracker TrackQuest call specifically (panel call site
  // must not mask a dead/early-returned HUD call): inside Update,
  // outside constant-false dead spans, before any unconditional cut.
  const trackCalls = [...hud.text.matchAll(/\bTrackQuest\s*\(/g)]
    .map((m) => m.index).filter((idx) => inSpan(idx, update.span));
  assert.ok(trackCalls.length >= 1, "TrackQuest call in HUD.Update");
  assert.ok(trackCalls.some((idx) =>
    !hud.dead.some((s) => inSpan(idx, s)) && (cut < 0 || idx < cut)),
    "HUD TrackQuest call dead-branch/early-return unreachable");
  // SystemConsumerLines CALLED from OnGUI specifically (not mere
  // presence after OnGUI text), and its body carries all six lines
  // in the rendered array.
  const ongui = methodSpan(hud, "OnGUI");
  assert.ok(ongui, "HUD.OnGUI span");
  assert.match(ongui.body, /\bSystemConsumerLines\s*\(/);
  const guiCut = firstUnconditionalReturn(hud.text, ongui.span);
  const linesCall = hud.text.indexOf("SystemConsumerLines", ongui.span[0]);
  assert.ok(guiCut < 0 || guiCut > linesCall,
    "unconditional return before SystemConsumerLines call in OnGUI");
  const lines = methodSpan(hud, "SystemConsumerLines");
  assert.ok(lines, "SystemConsumerLines span");
  assert.match(lines.body, /MasterOn/);
  for (const line of ["VendorLine", "StorefrontLine", "QuestLine",
    "CombatLine", "RestLine", "PlayerLine"])
    assert.match(lines.body,
      new RegExp("ConcordiaSystemConsumers\\." + line),
      line + " not in SystemConsumerLines array");
  assert.match(lines.body, /GUI\.Label\([\s\S]{0,200}lines\[i\]/);
  // Panel lines rendered in panel OnGUI body.
  const panelGui = methodSpan(panel, "OnGUI");
  assert.ok(panelGui, "panel OnGUI span");
  for (const line of ["VendorLine", "QuestLine", "CombatLine", "RestLine"])
    assert.match(panelGui.body,
      new RegExp("ConcordiaSystemConsumers\\." + line),
      line + " not rendered in panel OnGUI");
  for (const [name, f] of [["VendorPanel", vendor], ["StorefrontPanel", store]]) {
    const gui = methodSpan(f, "OnGUI");
    assert.ok(gui, name + " OnGUI span");
    assert.match(gui.body, /GUILayout\.Button/, name + " buttons in OnGUI");
    assert.match(f.text, /public bool Visible/, name + " Visible");
  }
});

test("Vendor Buy reachable + balance shown + 402 honest; storefront record-only", () => {
  const vendor = fileOf("Aura/VendorPanel.cs");
  const gui = methodSpan(vendor, "OnGUI");
  assert.match(gui.body, /\bBuy\s*\(/, "Buy call site in VendorPanel.OnGUI");
  const buyCut = firstUnconditionalReturn(vendor.text, gui.span);
  const buyCall = gui.span[0]
    + vendor.text.slice(gui.span[0], gui.span[1]).search(/\bBuy\s*\(/);
  assert.ok(buyCut < 0 || buyCall < buyCut,
    "unconditional return before Buy call in VendorPanel.OnGUI");
  const buy = methodSpan(vendor, "Buy");
  assert.ok(buy, "Buy span");
  // Strings are stripped, so assert parse + shown wiring structurally:
  // regex match assigned, group value concatenated into Status, 402
  // branch sets Status (literal text verified in pass4 pin raw read).
  assert.match(buy.body, /Regex\.Match\(/);
  assert.match(buy.body, /bal\.Success/);
  assert.match(buy.body, /bal\.Groups\[1\]\.Value/);
  assert.match(buy.body, /r\.status == 402/);
  assert.match(buy.body, /Status = r\.status == 402/);
  assert.match(buy.body, /Uri\.EscapeDataString\(npcId\)/);
  assert.match(buy.body, /ConcordiaSystemClient\.Escape\(itemId\)/);
  const vendorRaw = read(S + "Aura/VendorPanel.cs");
  assert.match(vendorRaw, /newSparksBalance/);
  assert.match(vendorRaw, /Sparks balance/);
  assert.match(vendorRaw, /not enough Sparks/);
  // Storefront record-only: intent input carries artifactId only, no
  // buyer identity field; line names no-coin-moved on recordOnly.
  const consumers = read(S + "Aura/ConcordiaSystemConsumers.cs");
  const intent = consumers.slice(consumers.indexOf("RecordStorefrontIntent"));
  assert.match(intent.slice(0, 900), /artifactId/);
  assert.doesNotMatch(intent.slice(0, 900), /buyerId|userId|price/);
  assert.match(consumers, /no coin moved \(money off\)/);
  const store = fileOf("Aura/StorefrontPanel.cs");
  assert.match(methodSpan(store, "OnGUI").body, /\bRecordIntentViaSystem\s*\(/);
});

test("HUD debug SystemLine gated behind master flag (flag-off legacy)", () => {
  const hud = fileOf("ConcordiaHUD.cs");
  assert.doesNotMatch(hud.text,
    /AuraCompositionLine\) \+ [^;]*ConcordiaSystemConsumers\.SystemLine/);
  // MasterOn conditional in the same statement region as SystemLine.
  const idx = hud.text.indexOf("ConcordiaSystemConsumers.SystemLine");
  assert.ok(idx >= 0);
  assert.match(hud.text.slice(Math.max(0, idx - 300), idx + 100), /MasterOn/);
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

// Pass 5 (RE-AUDIT-4): adversarial fixtures for the residual
// gameability list. Each synthetic mutation must be DETECTED by the
// same helpers the real assertions use; the unmutated shape passes.
test("adversarial: early return / ungated toggle / constant-false detected", () => {
  const gatedShape = `void Update() {
    if (MasterOn && Input.GetKeyDown(KeyCode.F10)) {
      if (sysPanel != null) { sysPanel.Visible = !sysPanel.Visible; }
    }
    TrackQuest(entry, pos);
  }`;
  const spanOf = (src) => {
    const open = src.indexOf("{");
    return braceSpan(src, open);
  };
  const toggleGated = (src) => {
    const span = spanOf(src);
    const gated = conditionalBlocks(src).filter((b) =>
      b.kind === "if" && /MasterOn/.test(b.cond)
      && /KeyCode\.F10/.test(b.cond));
    const toggles = [...src.matchAll(/\.Visible\s*=\s*!\s*\w+\.Visible/g)]
      .map((m) => m.index);
    const cut = firstUnconditionalReturn(src, span);
    return toggles.length >= 1
      && toggles.every((idx) => gated.some((b) => inSpan(idx, b.body)))
      && (cut < 0 || cut > Math.max(...toggles));
  };
  // Current-code shape passes.
  assert.equal(toggleGated(gatedShape), true, "gated shape must pass");
  // Early unconditional return before toggle/call sites: detected.
  const early = gatedShape.replace("void Update() {",
    "void Update() { return;");
  assert.equal(toggleGated(early), false, "early return must fail");
  const earlySpan = spanOf(early);
  const earlyCut = firstUnconditionalReturn(early, earlySpan);
  assert.ok(earlyCut >= 0 && earlyCut < early.indexOf("TrackQuest"),
    "early return precedes TrackQuest call site");
  // Conditional return is NOT unconditional (no false positive).
  const condReturn = gatedShape.replace("void Update() {",
    "void Update() { if (!player) return;");
  assert.equal(toggleGated(condReturn), true,
    "conditional return must not fail the gate");
  assert.equal(firstUnconditionalReturn(condReturn, spanOf(condReturn)), -1);
  // Ungated toggle with F10+MasterOn present elsewhere: detected.
  const ungated = `void Update() {
    if (MasterOn && Input.GetKeyDown(KeyCode.F10)) { EnsurePanels(); }
    sysPanel.Visible = !sysPanel.Visible;
  }`;
  assert.equal(toggleGated(ungated), false, "ungated toggle must fail");
  // Extra ungated toggle beside a gated one: detected (every-toggle).
  const extra = gatedShape.replace("TrackQuest(entry, pos);",
    "other.Visible = !other.Visible; TrackQuest(entry, pos);");
  assert.equal(toggleGated(extra), false, "extra ungated toggle must fail");
  // Constant-false dead branches generalized: call inside is dead.
  for (const cond of ["false", "!true", "1 == 0", "0 == 1", "1 != 1",
      "false == true", "true == false", "0 > 1", "2 <= 1"]) {
    const src = `void Update() { if (${cond}) { TrackQuest(e, p); } }`;
    const dead = deadSpans(src);
    const call = src.indexOf("TrackQuest");
    assert.ok(dead.some((s) => inSpan(call, s)),
      `if (${cond}) must be a dead span`);
  }
  for (const cond of ["false", "1 == 0", "0 == 1"]) {
    const src = `void Update() { while (${cond}) { TrackQuest(e, p); } }`;
    const dead = deadSpans(src);
    assert.ok(dead.some((s) => inSpan(src.indexOf("TrackQuest"), s)),
      `while (${cond}) must be a dead span`);
  }
  // Constant-true / real conditions are not dead (no false positive).
  for (const cond of ["true", "1 == 1", "MasterOn", "x > 0"]) {
    const src = `void Update() { if (${cond}) { TrackQuest(e, p); } }`;
    assert.equal(deadSpans(src).length, 0,
      `if (${cond}) must not be dead`);
  }
});
