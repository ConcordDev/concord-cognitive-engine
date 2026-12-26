import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { evaluateGate6, GATE6_REQUIREMENTS } from "../../server/lib/concordia-gate6-checklist.js";
import { runTwoClientScenario } from "../../server/lib/concordia-two-client-test.js";
import { runLoadBots } from "../../server/lib/concordia-load-bots.js";
describe("GATE-6 headless half", () => {
  it("no evidence = honest missing list, gate not passed", () => {
    const r = evaluateGate6();
    assert.equal(r.headlessComplete,false);
    assert.equal(r.gatePassed,false);
    assert.equal(r.missingOrFailing.length, GATE6_REQUIREMENTS.length);
  });
  it("assembles reconnect/two-client/load from actual runs only", () => {
    const two = runTwoClientScenario();
    const load = runLoadBots({bots:10,ticks:2,seed:3});
    const evidence = {
      "MU-M10": {pass: two.ok, source:"runTwoClientScenario local TEST",
        detail: two.steps.map((s)=>s.name+":"+(s.pass?"pass":"FAIL")).join(",")},
      "RECONNECT": {pass: two.steps.find((s)=>s.name==="resume-no-duplicate").pass,
        source:"MU-M10 resume step"},
      "MU-01": {pass: load.ok && load.capacityClaim === null,
        source:"runLoadBots local in-process",
        detail: JSON.stringify(load.measured)},
    };
    const r = evaluateGate6({evidence});
    assert.deepEqual(r.rows.filter((x)=>x.status==="pass-headless").map((x)=>x.id),
      ["MU-01","MU-M10","RECONNECT"].sort((a,b)=>
        GATE6_REQUIREMENTS.findIndex((q)=>q.id===a)-GATE6_REQUIREMENTS.findIndex((q)=>q.id===b)));
    assert.equal(r.gatePassed,false);
    assert.match(r.gateNote, /NOT claimed passed/);
    console.log("GATE-6 assembled", JSON.stringify(evidence));
  });
  it("full headless evidence still does not claim gate passed", () => {
    const evidence = Object.fromEntries(GATE6_REQUIREMENTS.map((q)=>
      [q.id,{pass:true,source:"TEST record"}]));
    const r = evaluateGate6({evidence});
    assert.equal(r.headlessComplete,true);
    assert.equal(r.gatePassed,false);
    assert.ok(r.outstanding.length >= 4);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetGate6Checklist, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.gate6Checklist': false/);
  });
});
