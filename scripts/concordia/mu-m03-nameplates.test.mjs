import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveNameplates, nameplateAction } from "../../server/lib/concordia-nameplates.js";
import { createSocialSafetyStore } from "../../server/lib/concordia-social-safety.js";
import { REPORT_CATEGORIES } from "../../server/lib/content-moderation.js";
describe("MU-M03 nameplates", () => {
  it("plates from real rows; missing name null; self excluded", () => {
    const safety = createSocialSafetyStore();
    const plates = deriveNameplates({viewerId:"me",safety,players:[
      {userId:"me",displayName:"Me"},{userId:"b",displayName:"Bee"},
      {userId:"a"}]});
    assert.deepEqual(plates.map((p)=>[p.userId,p.displayName]),
      [["a",null],["b","Bee"]]);
    assert.deepEqual(plates[0].menu, ["report","block","mute"]);
  });
  it("block via menu hides plate; report records pending only", () => {
    const safety = createSocialSafetyStore();
    const rep = nameplateAction({safety,viewerId:"me",targetId:"b",
      action:"report",category:REPORT_CATEGORIES[0],nowMs:1});
    assert.equal(rep.ok,true); assert.equal(rep.report.status,"pending");
    assert.equal(nameplateAction({safety,viewerId:"me",targetId:"b",action:"block"}).ok,true);
    assert.deepEqual(deriveNameplates({viewerId:"me",safety,
      players:[{userId:"b",displayName:"Bee"}]}), []);
    assert.equal(nameplateAction({safety,viewerId:"me",targetId:"b",action:"kick"}).ok,false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ UiNameplates, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.ui\.nameplates': false/);
  });
});
