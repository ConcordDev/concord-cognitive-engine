// server/tests/physics-energy-accounting-004.test.js
//
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-physics-004 — "Lab simulator reports thousands of joules of
// energy drift in a no-collision free-fall run." Mechanism, measured
// at this seat against the lens-local engine (domains/physics.js
// simulateScene — not a ConKay solver): the integrator is honest.
// The identical 2 kg / 15 s free fall kept in bounds drifts −6.014 J.
// The phantom thousands came from the energy SAMPLING: potential
// energy was clamped at the floor (Math.max(0, h − y)), so with wall
// bounce off a body falling out of the world froze its PE at 0 while
// its KE kept growing — reported drift +10,910.274 J, matching B6's
// live walk (+10,869.715 J at its click placement). PE is height
// above the floor datum, signed; unclamped, the out-of-world fall
// reports the same honest residual as the in-bounds fall. The
// impact-dissipation accounting (drift + dissipated ≈ residual) was
// already in-tree and is pinned here as a guard.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerPhysicsActions from "../domains/physics.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, params) {
  const fn = ACTIONS.get(`physics.${name}`);
  if (!fn) throw new Error(`${name} not registered`);
  return fn({ actor: { userId: "u1" }, userId: "u1" }, { id: null, data: {}, meta: {} }, params || {});
}

before(() => { registerPhysicsActions(register); });

const BALL = { id: "ball", type: "circle", x: 400, y: 50, vx: 0, vy: 0, mass: 2, radius: 20, restitution: 0.7 };
function fall(settings) {
  const r = call("simulate-scene", { bodies: [BALL], settings, dt: 1 / 60, steps: 900, substeps: 4 });
  assert.equal(r.ok, true);
  return r.result;
}

describe("physics energy accounting (FIX-physics-004)", () => {
  it("no-collision free fall out of the world reports the integrator's residual, not phantom thousands", () => {
    // The walk's exact configuration: floor at 600, wall bounce OFF.
    const res = fall({ gravityY: 9.81, airDensity: 0, wallBounce: false, bounds: { w: 800, h: 600 } });
    assert.equal(res.collisions, 0);
    assert.equal(res.energyDissipated, 0);
    assert.ok(Math.abs(res.energyDrift) < 50, `expected |drift| < 50 J, got ${res.energyDrift}`);
  });

  it("the identical fall kept in bounds drifts the same small residual (integrator honesty)", () => {
    const res = fall({ gravityY: 9.81, airDensity: 0, wallBounce: false, bounds: { w: 800, h: 2000 } });
    assert.equal(res.collisions, 0);
    assert.ok(Math.abs(res.energyDrift) < 50, `expected |drift| < 50 J, got ${res.energyDrift}`);
  });

  it("with wall bounce on, drift + dissipated still separates to the residual (accounting guard)", () => {
    const res = fall({ gravityY: 9.81, airDensity: 0, wallBounce: true, bounds: { w: 800, h: 600 } });
    assert.ok(res.collisions >= 1, `expected at least one counted impact, got ${res.collisions}`);
    assert.ok(res.energyDissipated > 0, "the impact's dissipation is on the ledger");
    assert.ok(Math.abs(res.energyDrift + res.energyDissipated) < 1,
      `expected |drift + dissipated| < 1 J, got ${res.energyDrift + res.energyDissipated}`);
  });
});
