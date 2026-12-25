
// AN-F23 pin: radial deadzone + expo curve + sensitivity math, settings
// shape clamped/persisted (ConcordiaSettings PlayerPrefs keys), flag
// cf.input.gamepadLook default OFF = raw stick passthrough. Wiring into
// the look path is AN-F21 editor cross-lane; curve feel proof-blocked.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { shapeStick, lookDelta, normalizeSettings, DEFAULT_SETTINGS }
  from "./gamepad-look.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const near = (a, b) => Math.abs(a - b) < 1e-9;
describe("AN-F23 gamepad look curves + sensitivity", () => {
  it("deadzone: inside is zero, edge rescales to full deflection", () => {
    assert.deepEqual(shapeStick(0.1, 0, { deadzone: 0.15 }), { x: 0, y: 0 });
    const full = shapeStick(1, 0, { deadzone: 0.15, exponent: 1 });
    assert.ok(near(full.x, 1) && near(full.y, 0));
    const half = shapeStick(0.575, 0, { deadzone: 0.15, exponent: 1 });
    assert.ok(near(half.x, 0.5), `half=${half.x}`); // (0.575-0.15)/0.85
  });
  it("expo curve softens centre, preserves direction and endpoints", () => {
    const lin = shapeStick(0.5, 0, { deadzone: 0, exponent: 1 });
    const expo = shapeStick(0.5, 0, { deadzone: 0, exponent: 2 });
    assert.ok(near(lin.x, 0.5) && near(expo.x, 0.25));
    const diag = shapeStick(0.6, 0.8, { deadzone: 0, exponent: 2 });
    assert.ok(near(Math.hypot(diag.x, diag.y), 1)); // magnitude 1 stays 1
    assert.ok(near(diag.x / diag.y, 0.75)); // direction preserved
    const over = shapeStick(2, 0, { deadzone: 0, exponent: 1 });
    assert.ok(near(over.x, 1)); // clamped to unit circle
  });
  it("lookDelta: sensitivity, invertY, dt; flag off is raw passthrough", () => {
    const s = { deadzone: 0, exponent: 1, sensitivity: 2, invertY: false };
    const d = lookDelta({ x: 0.8, y: 0.6 }, 0.5, s, true); // unit magnitude
    assert.ok(near(d.yawDeg, 0.8 * 2 * 0.5 * 180) && near(d.pitchDeg, 0.6 * 2 * 0.5 * 180));
    const inv = lookDelta({ x: 0, y: 0.5 }, 0.5, { ...s, invertY: true }, true);
    assert.ok(inv.pitchDeg < 0);
    const raw = lookDelta({ x: 0.05, y: 0 }, 1, s, false); // inside deadzone, flag off
    assert.ok(near(raw.yawDeg, 0.05 * 180));
    assert.deepEqual(lookDelta({ x: NaN, y: 0 }, 1, s, true), { yawDeg: 0, pitchDeg: 0 });
  });
  it("settings shape clamps to persisted ranges; C# mirror + prefs keys", () => {
    assert.deepEqual(normalizeSettings({}), DEFAULT_SETTINGS);
    const n = normalizeSettings({ sensitivity: 99, deadzone: -1, exponent: 0, invertY: 1 });
    assert.equal(n.sensitivity, 3); assert.equal(n.deadzone, 0);
    assert.equal(n.exponent, 1); assert.equal(n.invertY, true);
    const settings = read(path.join(U, "Scripts/Aura/ConcordiaSettings.cs"));
    for (const k of ["gamepadSensitivity", "gamepadDeadzone", "gamepadCurveExponent", "gamepadInvertY"])
      assert.ok(settings.includes(`"${k}"`), k);
    assert.match(read(path.join(U, "Scripts/Aura/GamepadLook.cs")), /ShapeStick/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ InputGamepadLook, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.input\.gamepadLook': false/);
  });
});
