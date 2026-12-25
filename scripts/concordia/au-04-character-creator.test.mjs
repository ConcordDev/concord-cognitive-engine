import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { validateCreatorState, composeHud, HAIR_NAMES }
  from "../../server/lib/concordia-character-creator.js";
describe("AU-04 character creator + HUD", () => {
  it("options match real C# metadata in tree", () => {
    const appearance = read(path.join(U, "Scripts/AppearanceStore.cs"));
    for (const name of HAIR_NAMES) assert.ok(appearance.includes(`"${name}"`), name);
    const creator = read(path.join(U, "Scripts/CharacterCreator.cs"));
    assert.match(creator, /"Hair val"[^;]*0\.05f, 0\.6f/);
    assert.match(creator, /"Skin"[^;]*0f, 1f/);
    console.log("AU-04 hair options", HAIR_NAMES.join(","));
  });
  it("state validation: clamp named, unknown refused", () => {
    const ok = validateCreatorState({ archetype: "guard", hairStyle: 3,
      skin: 0.5, hairVal: 2 }, [{ archetype: "guard" }]);
    assert.equal(ok.ok, true); assert.equal(ok.state.hairName, "Bun");
    assert.deepEqual(ok.clamps, [{ field: "hairVal", from: 2, to: 0.6 }]);
    assert.equal(validateCreatorState({ hairStyle: 99 }).ok, false);
    assert.equal(validateCreatorState({ archetype: "paladin-x" },
      [{ archetype: "guard" }]).ok, false);
    assert.equal(validateCreatorState({ archetype: "guard" }, []).ok, false);
  });
  it("HUD composition names missing slots", () => {
    const hud = composeHud({ vitals: { hp: 10 }, questTracker: { id: "q" } });
    assert.equal(hud.presentCount, 2);
    assert.deepEqual(hud.missing, ["dualWallet", "standing", "compass"]);
    assert.match(hud.runnerRender, /proof-blocked-runner/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayCharacterCreator, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.characterCreator': false/);
  });
});
