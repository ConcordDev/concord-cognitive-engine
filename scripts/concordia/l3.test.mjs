// P0-11 pin — slice L3 landed and the HUD tab strip flag-gated.
//
// MODEL STATED ON ITS FACE: structural/content assertions against the
// checked-out tree (no Unity compiler exists at this seat — compile and
// the EditMode run are the desk/CI leg, the row's named remainder, as
// with P0-13/P0-20). The blob-for-blob identity of the 22 landed files
// against aura/gameplay is build evidence recorded in the SECTION DONE,
// not re-asserted here; this pin guards the properties that can regress
// silently in the tree: the files' presence, and the flag gate's shape —
// cf.ui.settingsTabs read with default false, wrapping the tab strip, so
// flag-off renders the pre-L3 menu.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const has = (rel) => fs.existsSync(path.join(U, rel));

describe("P0-11 slice L3 presence", () => {
  it("the settings/input/verify files are landed", () => {
    for (const rel of [
      "Scripts/Aura/AuraVerify.cs", "Scripts/Aura/ConcordiaSettings.cs", "Scripts/Aura/ConcordiaInput.cs",
      "Resources/Concordia/ConcordiaControls.inputactions",
      "Editor/Aura/AuraVerifyProbe.cs", "Editor/Aura/SettingsProbe.cs", "Editor/Aura/InputProbe.cs",
      "Editor/Aura/RebindProbe.cs", "Editor/Aura/AuraShots.cs", "Editor/Aura/ComponentDump.cs", "Editor/Aura/HeroRigProbe.cs",
    ]) assert.ok(has(rel), rel);
  });
});

describe("P0-11 HUD gate (row 920: flag off = HUD unchanged)", () => {
  const hud = fs.readFileSync(path.join(U, "Scripts/ConcordiaHUD.cs"), "utf8");
  it("the tab strip reads cf.ui.settingsTabs through the registry, default off", () => {
    assert.match(hud, /ConcordiaFlags\.Get\("cf\.ui\.settingsTabs", false\)/);
  });
  it("the gate wraps the strip: the flag read precedes the tab rendering, and both tab bodies exist", () => {
    const gate = hud.indexOf('ConcordiaFlags.Get("cf.ui.settingsTabs"');
    const strip = hud.indexOf("_menuTabs.Length");
    assert.ok(gate > 0 && strip > gate, "gate before strip");
    assert.match(hud, /void SettingsTab\(/);
    assert.match(hud, /void ControlsTab\(/);
    assert.match(hud, /ConcordiaSettings\.ReducedMotion/);
  });
});
