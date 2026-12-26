// MU-M01 pin (structural; EditMode green proof-blocked-runner, P0-12
// closure proof-blocked-editor): cf.mmo.hud default off both sides, HUD
// derives connected/reconnecting/offline from real client state, no fake ping.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (rel) => fs.readFileSync(path.join(U, rel), "utf8");
describe("MU-M01 connection HUD", () => {
  it("flag cf.mmo.hud default off in C# registry and server hello", () => {
    assert.match(read("Scripts/Aura/ConcordiaFlags.cs"), /\{ MmoHud, false \}/);
    assert.match(read("Scripts/Aura/ConcordiaFlags.cs"), /"cf\.mmo\.hud"/);
    const bridge = fs.readFileSync(path.join(ROOT, "server/lib/unity-bridge.js"), "utf8");
    assert.match(bridge, /'cf\.mmo\.hud': false/);
    assert.match(bridge, /CONCORDIA_FF_MMO_HUD/);
  });
  it("state derivation honest: connected/reconnecting/offline, no ping invented", () => {
    const s = read("Scripts/Aura/ConnectionHud.cs");
    for (const frag of ["Connected", "Reconnecting", "Offline", "Connecting"]) assert.ok(s.includes(frag), frag);
    assert.doesNotMatch(s, /"[^"]*(ping|latency|\d+\s*ms)/i); // no metric in any label string
    assert.match(s, /everConnected/);
  });
  it("HUD draws indicator only behind the flag, from ConcordClient state", () => {
    const hud = read("Scripts/ConcordiaHUD.cs");
    assert.match(hud, /ConnectionIndicator\(w, h\)/);
    assert.match(hud, /ConcordiaFlags\.On\(Aura\.ConcordiaFlags\.MmoHud\)|ConnectionHud\.Enabled/);
    assert.match(hud, /ConcordClient\.Live/);
  });
  it("EditMode test covers derivation", () => {
    const s = read("Tests/EditMode/ConnectionHudTests.cs");
    assert.match(s, /ConnectionHud\.Derive/);
    assert.match(s, /Reconnecting/);
  });
});
