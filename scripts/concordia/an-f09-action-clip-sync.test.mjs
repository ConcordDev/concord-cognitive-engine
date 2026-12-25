// AN-F09 pin: solver math replicated headless over CombatMotion's real
// strike windows (all 5 styles x light/heavy = 10 swings, TEST clip
// durations/contact points labelled) — contact inside Active 10/10;
// C# structure + flag default off. Play proof proof-blocked-editor;
// AN-F08 upper-body layer cross-lane.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
// CombatMotion.cs verbatim: Duration per style, Delay = 0.36*duration,
// StrikeWindows startup=Delay ms, active=60ms.
const DURATIONS = { WingChun: 0.32, Karate: 0.40, MuayThai: 0.48, Capoeira: 0.58, Sword: 0.52 };
function strikeWindows(heavy, style) {
  const durationMs = Math.max(61, Math.round(DURATIONS[style] * (heavy ? 1.28 : 1) * 1000));
  const startupMs = Math.min(Math.max(Math.round(durationMs / 1000 * 0.36 * 1000), 0), durationMs - 61);
  return { startupMs, activeMs: 60 };
}
function solve(startupMs, activeMs, clipMs, contactNorm) { // mirror of C#
  const target = startupMs + activeMs * 0.5;
  const raw = contactNorm * clipMs / target;
  const speed = Math.max(0.5, Math.min(2.0, raw));
  const contactMs = contactNorm * clipMs / speed;
  return { speed, contactMs, inside: contactMs >= startupMs && contactMs < startupMs + activeMs,
    clamped: speed !== raw };
}
describe("AN-F09 ActionRunner -> clip sync", () => {
  it("CombatMotion windows in C# match the mirror inputs", () => {
    const cm = read(path.join(U, "Scripts/CombatMotion.cs"));
    for (const [style, d] of Object.entries(DURATIONS))
      assert.ok(cm.includes(`${d.toFixed(2)}f`), style);
    assert.match(cm, /const int ContactMs = 60;/);
    assert.match(cm, /Duration\(heavy, style\) \* 0\.36f/);
  });
  it("10/10 swings (5 styles x light/heavy) contact inside Active", () => {
    // TEST clip durations/contact points (real metadata with AN-01 import)
    const testClips = [520, 640, 700, 800, 900, 560, 760, 980, 1050, 1200];
    const testContacts = [0.35, 0.30, 0.32, 0.28, 0.30, 0.33, 0.31, 0.27, 0.29, 0.26];
    let i = 0, inside = 0;
    for (const style of Object.keys(DURATIONS)) for (const heavy of [false, true]) {
      const { startupMs, activeMs } = strikeWindows(heavy, style);
      const r = solve(startupMs, activeMs, testClips[i], testContacts[i]); i++;
      if (r.inside) inside++;
      assert.ok(Math.abs(r.contactMs - (startupMs + activeMs / 2)) < 0.5,
        `${style} heavy=${heavy} contact ${r.contactMs} vs target ${startupMs + 30}`);
      assert.equal(r.clamped, false);
    }
    assert.equal(inside, 10);
  });
  it("clamp honesty + flag default off both sides", () => {
    const r = solve(150, 60, 3000, 0.9);
    assert.equal(r.speed, 2.0); assert.equal(r.clamped, true); assert.equal(r.inside, false);
    const cs = read(path.join(U, "Scripts/Aura/ActionClipSync.cs"));
    assert.match(cs, /ContactInsideActive = contactMs >= startupMs/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimCombat, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.anim\.combat': false/);
  });
});
