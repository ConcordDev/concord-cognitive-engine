// Concordia integration Phase 6 hardening pin: the invariants the
// final verification sweep recomputed, pinned headless-checkable so
// they cannot silently regress before landing.
//
// 1. Orphan closure, import-graph basis (stricter than Phase 0's
//    mention basis): every server/lib/concordia-*.js module is
//    import-referenced from production server code (server/** excl.
//    tests) EXCEPT the exact 19 named library/test-only/measurement/
//    mature-presentation modules below, each with consumer + reason.
//    Phase 0's mention method missed 3 mature modules referenced
//    only as source strings in concordia-rating-self-assessment
//    (creature-gore / mature-notice / wound-states); they are
//    presentation logic the client renders (gore default off, Q11),
//    listed here explicitly — unexplained orphans = 0.
//    concordia-threads-spike is NOT in the orphan set: it is
//    imported by the PF-05 measurement module (itself listed).
// 2. C# Aura orphan closure, filename-stem basis: every Aura/*.cs
//    class name is referenced by non-test C# (composition
//    descriptors cover the inventory classes: Phase1-4 183 =
//    62+31+70+20 (112 method-invoke + 1 construct-property + 56
//    descriptor-const + 14 library; Pass 2 recount, const mirrors
//    are descriptor data not behaviour), Phase5 +6 = 189 total.
// 3. Flag parity/defaults: JS hello flags == C# ConcordiaFlags
//    constants == C# Defaults == env mappings (230 each); the only
//    default-true flags are cf.anim.locomotionPolish +
//    cf.net.livingHub; catalog = 136 systems (37+22+55+11+11), unique
//    ids/flags, every catalog flag in hello + env, none default-on.
// 4. Grep invariants: no hardcoded node_modules path in concordia
//    pins (test-deps.mjs helper comment excepted); no nonzero
//    ccMoved/moneyMoved literal in server/lib (money off).
// 5. .meta GUID uniqueness across apps/** and every Aura .cs has a
//    .meta sibling.
// 6. The 3 mature-presentation modules behave safest-default:
//    gore off / fade, wound posture-only, notice never shown to
//    ineligible or flag-off accounts.
// Compile/EditMode/PlayMode proof remains proof-blocked-runner/editor;
// nothing here claims it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { concordiaSystemCatalog }
  from "../../server/lib/concordia-integration-index.js";
import { creatureGoreDecision }
  from "../../server/lib/concordia-creature-gore.js";
import { deriveWoundState, woundPresentation }
  from "../../server/lib/concordia-wound-states.js";
import { createNoticeState, shouldShowNotice }
  from "../../server/lib/concordia-mature-notice.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const AURA = path.join(ROOT,
  "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/Aura");
const read = (p) => fs.readFileSync(p, "utf8");
function walk(dir, ext, skip = new Set(["node_modules", "tests", "Tests"])) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return skip.has(e.name) ? [] : walk(p, ext, skip);
    return e.name.endsWith(ext) ? [p] : [];
  });
}

// Exact import-orphan set with classification (consumer + reason in
// docs/concordia/INTEGRATION-INVENTORY.csv for the 15 inventory rows;
// the 3 mature-presentation rows + PF-05 measurement are named here).
const EXPECTED_ORPHANS = {
  // library-by-design (13 of 14; threads-spike is imported by the
  // PF-05 measurement module, so it is referenced, not orphan)
  "concordia-anim-validation.js": "library AN-F24 offline CI/EditMode validation job",
  "concordia-tunya-slice-verify.js": "library SY-03 CI/runner slice verification",
  "concordia-heap-download-budget.js": "library PF-06 build/download pipeline gate",
  "concordia-renderer-reduction.js": "library PF-P08 editor/perf scene analysis",
  "concordia-webgpu-spike.js": "library PF-04 renderer boot diagnostics, runner proof owed",
  "concordia-creature-rig-audit.js": "library AN-06 editor retarget pass",
  "concordia-prim-replacement.js": "library AR-14 editor art pass",
  "concordia-legacy-ring-retirement.js": "library WF-13 editor/world migration",
  "concordia-music-sourcing.js": "library AU-01 audio import after sourcing decision",
  "concordia-rating-self-assessment.js": "library MA-09 ship/rating review report",
  "concordia-vehicle-mesh-pipeline.js": "library SY-06 asset import, meshes honest-missing",
  "concordia-gate6-checklist.js": "library GATE-6 review, gate not claimed",
  "concordia-cloud-streaming-spike.js": "library PF-08 Q17 decision brief, no spend path",
  // test-only (2)
  "concordia-load-bots.js": "test-only MU-01 local load harness, capacity not claimed",
  "concordia-two-client-test.js": "test-only MU-M10 scenario harness, Unity leg proof-blocked",
  // PF-05 local measurement (1)
  "concordia-threads-measurement.js": "PF-05 local TEST measurement, headers not emitted, deploy decision owed",
  // mature presentation logic, client-rendered (3) — Phase 6 finding
  "concordia-creature-gore.js": "mature-presentation MA-07 client renders, gore default off Q11, rating review references as source",
  "concordia-wound-states.js": "mature-presentation MA-03 client renders, gore default off Q11, rating review references as source",
  "concordia-mature-notice.js": "mature-presentation MA-11 client renders first-launch notice, rating review references as source",
};

test("server import-orphans are exactly the 19 named library/test/measurement/presentation modules", () => {
  const prod = walk(path.join(ROOT, "server"), ".js");
  const refs = new Map();
  for (const p of prod) {
    for (const m of read(p).matchAll(
      /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
      const b = path.basename(m[1]);
      if (!refs.has(b)) refs.set(b, []);
      refs.get(b).push(path.relative(ROOT, p));
    }
  }
  const mods = fs.readdirSync(path.join(ROOT, "server/lib"))
    .filter((f) => f.startsWith("concordia-") && f.endsWith(".js"));
  assert.ok(mods.length >= 220, `concordia lib modules ${mods.length}`);
  const orphans = mods.filter((f) =>
    !(refs.get(f) || []).some((p) => p !== `server/lib/${f}`)).sort();
  assert.deepEqual(orphans, Object.keys(EXPECTED_ORPHANS).sort(),
    "unexplained server orphans must be 0; update classification, do not smooth");
  // threads-spike referenced only by the PF-05 measurement module
  assert.deepEqual(refs.get("concordia-threads-spike.js"),
    ["server/lib/concordia-threads-measurement.js"]);
});

test("C# Aura classes: 0 orphans filename-basis; descriptors 183 = 62+31+70+20, 14 library", () => {
  const nonTest = walk(path.join(ROOT, "apps"), ".cs")
    .filter((p) => !path.basename(p).includes("Test"));
  const texts = new Map(nonTest.map((p) => [p, read(p)]));
  const auraFiles = fs.readdirSync(AURA).filter((f) => f.endsWith(".cs"));
  const orphans = [];
  for (const f of auraFiles) {
    let name = f.replace(/\.cs$/, "");
    if (name.startsWith("ConcordiaAuraComposition")) name = "ConcordiaAuraComposition";
    const self = path.join(AURA, f);
    const re = new RegExp(`\\b${name}\\b`);
    if (![...texts].some(([p, t]) => p !== self && re.test(t))) orphans.push(f);
  }
  assert.deepEqual(orphans, [], "unexplained C# Aura orphans must be 0");

  const inv = read(path.join(ROOT, "docs/concordia/INTEGRATION-INVENTORY.csv"))
    .trim().split("\n").slice(1)
    .map((l) => l.split(","))
    .filter((c) => c[0] === "csharp-class");
  assert.equal(inv.length, 183);
  const flagsCs = read(path.join(AURA, "ConcordiaFlags.cs"));
  const consts = new Set([...flagsCs.matchAll(/public const string (\w+) =/g)]
    .map((m) => m[1]));
  let total = 0, library = 0;
  const seen = new Set();
  const expectedPerPhase = { 1: 62, 2: 31, 3: 70, 4: 20 };
  for (let phase = 1; phase <= 4; phase++) {
    const src = read(path.join(AURA,
      `ConcordiaAuraComposition.Phase${phase}.cs`));
    const adds = [...src.matchAll(
      /systems\.Add\(D\("([^"]+)",\s*ConcordiaFlags\.(\w+),\s*typeof\((\w+)\)([\s\S]*?),\s*(true|false)\)\);/g)];
    assert.equal(adds.length, expectedPerPhase[phase], `phase ${phase} descriptors`);
    for (const [, , flagConst, cls, probe, lib] of adds) {
      total++;
      if (lib === "true") library++;
      assert.ok(consts.has(flagConst), `${cls} flag const ${flagConst} missing`);
      assert.ok(!seen.has(cls), `${cls} descriptor duplicated`);
      seen.add(cls);
      // probe invokes behaviour beyond typeof (method/const/property)
      assert.ok(new RegExp(`\\b${cls}\\s*[.({]`).test(probe),
        `${cls} probe is typeof-only`);
    }
    // partial implementation present in its phase file
    assert.match(src, new RegExp(`static partial void AddPhase${phase}\\(`));
  }
  assert.equal(total, 183);
  assert.equal(library, 14);
  assert.deepEqual([...seen].sort(), inv.map((c) => c[2]).sort(),
    "descriptor class set must equal inventory C# set");
  const core = read(path.join(AURA, "ConcordiaAuraComposition.cs"));
  for (let phase = 1; phase <= 4; phase++) {
    assert.match(core, new RegExp(`static partial void AddPhase${phase}\\(List<Descriptor> systems\\);`));
    assert.match(core, new RegExp(`AddPhase${phase}\\(systems\\);`));
  }
});

test("flag parity 230 JS == C# consts == C# defaults == env; only 2 default-true", () => {
  const ub = read(path.join(ROOT, "server/lib/unity-bridge.js"));
  const helloBlock = ub.split("CONCORDIA_HELLO_FLAGS = Object.freeze({")[1]
    .split("});")[0];
  const hello = Object.fromEntries([...helloBlock.matchAll(
    /'(cf\.[^']+)':\s*(true|false)/g)].map((m) => [m[1], m[2] === "true"]));
  const envBlock = ub.split("const FLAG_ENV = Object.freeze({")[1].split("});")[0];
  const env = Object.fromEntries([...envBlock.matchAll(
    /'(cf\.[^']+)':\s*'([A-Z0-9_]+)'/g)].map((m) => [m[1], m[2]]));
  const flagsCs = read(path.join(AURA, "ConcordiaFlags.cs"));
  const consts = Object.fromEntries([...flagsCs.matchAll(
    /public const string (\w+) = "(cf\.[^"]+)";/g)].map((m) => [m[1], m[2]]));
  const defaultsBlock = flagsCs
    .split("Defaults = new Dictionary<string, bool>")[1].split("};")[0];
  const defaults = [...defaultsBlock.matchAll(/\{\s*(\w+),\s*(true|false)\s*\}/g)]
    .map((m) => [consts[m[1]], m[2] === "true"]);

  assert.equal(Object.keys(hello).length, 230);
  assert.equal(Object.keys(env).length, 230);
  assert.equal(Object.keys(consts).length, 230);
  assert.equal(defaults.length, 230);
  assert.deepEqual(Object.keys(env).sort(), Object.keys(hello).sort());
  assert.deepEqual(Object.values(consts).sort(), Object.keys(hello).sort());
  assert.equal(new Set(Object.values(env)).size, 230, "env names unique");
  const trueHello = Object.keys(hello).filter((k) => hello[k]).sort();
  assert.deepEqual(trueHello,
    ["cf.anim.locomotionPolish", "cf.net.livingHub"]);
  assert.deepEqual(defaults.filter(([, v]) => v).map(([k]) => k).sort(),
    trueHello, "C# defaults must match JS true list");
  for (const [flag, v] of defaults)
    assert.equal(v, hello[flag], `default mismatch ${flag}`);
  // gore / mature defaults off, explicitly
  for (const f of ["cf.mature", "cf.mature.creatureGore",
    "cf.mature.woundStates", "cf.mature.notice", "cf.mature.ragdolls"])
    assert.equal(hello[f], false, `${f} must default off`);
});

test("catalog 136 = 37+22+55+11+11, unique ids/flags, all flags in hello+env, none default-on", () => {
  const catalog = concordiaSystemCatalog();
  assert.equal(catalog.length, 136);
  const byPhase = {};
  for (const s of catalog) byPhase[s.phase] = (byPhase[s.phase] || 0) + 1;
  assert.deepEqual(byPhase, { 1: 37, 2: 22, 3: 55, 4: 11, 5: 11 });
  assert.equal(new Set(catalog.map((s) => s.id)).size, 136);
  assert.equal(new Set(catalog.map((s) => s.flag)).size, 136);
  const ub = read(path.join(ROOT, "server/lib/unity-bridge.js"));
  const helloBlock = ub.split("CONCORDIA_HELLO_FLAGS = Object.freeze({")[1]
    .split("});")[0];
  const hello = Object.fromEntries([...helloBlock.matchAll(
    /'(cf\.[^']+)':\s*(true|false)/g)].map((m) => [m[1], m[2] === "true"]));
  const envBlock = ub.split("const FLAG_ENV = Object.freeze({")[1].split("});")[0];
  for (const s of catalog) {
    assert.ok(s.flag in hello, `${s.id} flag ${s.flag} not in hello`);
    assert.ok(envBlock.includes(`'${s.flag}'`), `${s.id} flag ${s.flag} no env mapping`);
    assert.equal(hello[s.flag], false, `${s.id} flag must default off`);
  }
});

test("grep invariants: no hardcoded node_modules in pins; no nonzero ccMoved/moneyMoved in server/lib", () => {
  const pins = fs.readdirSync(path.join(ROOT, "scripts/concordia"))
    .filter((f) => f.endsWith(".test.mjs"));
  assert.ok(pins.length >= 260, `pins ${pins.length}`);
  for (const f of pins) {
    const t = read(path.join(ROOT, "scripts/concordia", f));
    assert.ok(!/node_modules\//.test(t), `${f} hardcodes a node_modules path`);
  }
  // helper comment exception, named: test-deps.mjs mentions the word
  // in prose only, resolves deps via server/package.json.
  const helper = read(path.join(ROOT, "scripts/concordia/test-deps.mjs"));
  assert.ok(!/["'][^"']*node_modules\//.test(helper));
  for (const p of walk(path.join(ROOT, "server/lib"), ".js", new Set())) {
    const t = read(p);
    assert.ok(!/\b(?:ccMoved|moneyMoved)\s*[:=]\s*[1-9]/.test(t),
      `${path.relative(ROOT, p)} moves money/CC (money off)`);
    assert.ok(!/\b(?:ccMoved|moneyMoved)\s*\+=/.test(t),
      `${path.relative(ROOT, p)} accumulates money/CC`);
  }
});

test(".meta GUIDs unique across apps; every Aura .cs has .meta", () => {
  const metas = walk(path.join(ROOT, "apps"), ".meta", new Set(["node_modules"]));
  const guids = new Map();
  for (const p of metas) {
    const m = read(p).match(/guid:\s*([0-9a-f]{32})/);
    if (!m) continue;
    assert.ok(!guids.has(m[1]),
      `GUID collision ${m[1]}: ${guids.get(m[1])} vs ${path.relative(ROOT, p)}`);
    guids.set(m[1], path.relative(ROOT, p));
  }
  assert.ok(guids.size >= 1178, `guids ${guids.size}`);
  for (const f of fs.readdirSync(AURA).filter((x) => x.endsWith(".cs")))
    assert.ok(fs.existsSync(path.join(AURA, f + ".meta")), `${f} missing .meta`);
});

test("mature-presentation trio safest-default behaviour (gore off)", () => {
  const gore = creatureGoreDecision({ family: "beast" });
  assert.equal(gore.gore, "off");
  assert.equal(gore.presentation, "fade");
  const goreHub = creatureGoreDecision({ family: "beast", zone: "hub" });
  assert.equal(goreHub.gore, "off");
  const wound = deriveWoundState({ hp: 10, maxHp: 100 });
  assert.equal(wound.ok, true);
  assert.equal(wound.state, "critical");
  const pres = woundPresentation({ wound });
  assert.equal(pres.gore ?? "off", "off");
  assert.equal(deriveWoundState({ hp: null, maxHp: null }).ok, false);
  const state = createNoticeState(null);
  assert.equal(shouldShowNotice(state, { eligible: false, flagOn: true }).show, false);
  assert.equal(shouldShowNotice(state, { eligible: true, flagOn: false }).show, false);
  assert.equal(shouldShowNotice(state, { eligible: true, flagOn: true }).show, true);
});
