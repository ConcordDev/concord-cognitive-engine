
// AN-F23 gamepad look curves + sensitivity. Pure stick shaping:
// radial deadzone (rescaled so full deflection still reaches 1),
// expo response curve on magnitude (direction preserved), then
// sensitivity x base rate x dt. Ranges reuse the existing mouse
// sensitivity band (0.2..3, ConcordiaSettings) so settings UI has
// one scale; deadzone 0..0.4 and exponent 1..3 are proposals for
// the editor feel pass (AN-F21 cross-lane), labelled as such.
// Flag off (cf.input.gamepadLook, default): raw stick x base rate,
// no deadzone/curve/sensitivity — legacy passthrough.
// JS mirror of GamepadLook.cs.
export const BASE_LOOK_DEG_PER_SEC = 180; // proposal, feel pass to confirm
export const DEFAULT_SETTINGS = Object.freeze({
  sensitivity: 1, deadzone: 0.15, exponent: 1.6, invertY: false,
});
const clamp = (v, lo, hi, dflt) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
export function normalizeSettings(s = {}) {
  return {
    sensitivity: clamp(s.sensitivity, 0.2, 3, DEFAULT_SETTINGS.sensitivity),
    deadzone: clamp(s.deadzone, 0, 0.4, DEFAULT_SETTINGS.deadzone),
    exponent: clamp(s.exponent, 1, 3, DEFAULT_SETTINGS.exponent),
    invertY: s.invertY === true || s.invertY === 1,
  };
}
export function shapeStick(x, y, settings = {}) {
  const s = normalizeSettings(settings);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { x: 0, y: 0 };
  const mag = Math.min(1, Math.hypot(x, y));
  if (mag <= s.deadzone || mag === 0) return { x: 0, y: 0 };
  const rescaled = (mag - s.deadzone) / (1 - s.deadzone);
  const shaped = Math.pow(rescaled, s.exponent);
  const k = shaped / Math.hypot(x, y);
  return { x: x * k, y: y * k };
}
export function lookDelta(stick, dtSec, settings = {}, flagOn = false) {
  const dt = Number.isFinite(dtSec) ? Math.max(0, dtSec) : 0;
  if (!flagOn) {
    const x = Number.isFinite(stick?.x) ? stick.x : 0;
    const y = Number.isFinite(stick?.y) ? stick.y : 0;
    return { yawDeg: x * BASE_LOOK_DEG_PER_SEC * dt,
             pitchDeg: y * BASE_LOOK_DEG_PER_SEC * dt };
  }
  const s = normalizeSettings(settings);
  const v = shapeStick(stick?.x, stick?.y, s);
  const rate = BASE_LOOK_DEG_PER_SEC * s.sensitivity * dt;
  return { yawDeg: v.x * rate, pitchDeg: (s.invertY ? -v.y : v.y) * rate };
}
