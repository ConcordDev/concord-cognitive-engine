// P0-15 pin — slice L7 landed, and ConcordRest's G-05 shape guarded.
//
// MODEL STATED ON ITS FACE: structural/content assertions against the
// checked-out tree (no Unity compiler at this seat; ConcordRestTests
// 3/3 is the EditMode remainder). The G-05 property — no token in the
// log — is asserted at the client source: ConcordRest's log lines carry
// method, path, and reason only, never a header, cookie, or token. The
// online half of the acceptance (GET /api/worlds/concordia-hub/quests
// ok) was verified live at the premise and is build evidence in the
// SECTION DONE, not re-asserted here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (rel) => fs.readFileSync(path.join(U, rel), "utf8");

describe("P0-15 slice L7 landed", () => {
  it("the net + living-hub files are present", () => {
    for (const rel of ["Scripts/Aura/Net/ConcordRest.cs", "Scripts/Aura/ServerProgress.cs", "Scripts/HubResidents.cs", "Scripts/AerialTraffic.cs"])
      assert.ok(fs.existsSync(path.join(U, rel)), rel);
    assert.match(read("Scripts/Aura/Net/ConcordRest.cs"), /class ConcordRest/);
  });
  it("ConcordRest never logs a token: its log lines name method + path only", () => {
    const src = read("Scripts/Aura/Net/ConcordRest.cs");
    const logLines = src.split("\n").filter((l) => /Debug\.Log/.test(l));
    assert.ok(logLines.length >= 1, "log lines exist to be checked");
    for (const l of logLines) assert.doesNotMatch(l, /token|cookie|header|Authorization/i, l);
    assert.match(src, /token never appears in a log line/i);
  });
});

describe("P0-15 batch-1 wiring (landed files were unwired)", () => {
  it("client requests residents and routes residents/conversation/aerial frames", () => {
    const c = read("Scripts/ConcordClient.cs");
    assert.match(c, /RequestLivingHub\(\)/);
    assert.match(c, /SendEvt\("npc:residents"/);
    assert.match(c, /evt == "npc:residents"[\s\S]{0,200}HubResidents\.Apply\(text\)/);
    assert.match(c, /evt == "npc:conversation-bid"[\s\S]{0,200}HubResidents\.PlayConversation\(text\)/);
    assert.match(c, /evt == "world:aerial-traffic"[\s\S]{0,200}AerialTraffic\.Apply\(text\)/);
    assert.equal((c.match(/evt == "npc:conversation-bid"/g) || []).length, 1, "one conversation handler");
  });
  it("cf.net.livingHub is a kill-switch defaulting on (landed live, no behaviour change)", () => {
    assert.match(read("Scripts/Aura/ConcordiaFlags.cs"), /\{ NetLivingHub, true \}/);
    assert.match(read("Scripts/HubResidents.cs"), /ConcordiaFlags\.Get\(Aura\.ConcordiaFlags\.NetLivingHub, true\)/);
    assert.match(read("Scripts/AerialTraffic.cs"), /ConcordiaFlags\.Get\(Aura\.ConcordiaFlags\.NetLivingHub, true\)/);
  });
});
