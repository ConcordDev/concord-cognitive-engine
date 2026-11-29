import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerPhysicsActions from "../domains/physics.js";

// CK-CR-01 (FIX-physics-004 completion) — the energy ledger behind
// CONCORD_PHYSICS_ENERGY_LEDGER=1. The FIX-physics-004 accounting (see
// physics-energy-accounting.test.js) ledgered only the impact channels;
// drag, buoyancy, spring damping and the constraint velocity pass removed
// energy invisibly, so energyDrift still blamed the integrator for joules
// those channels physically removed. With the flag on: gravity integrates
// exactly, every channel is measured at its point of application, and
// energyDrift IS the unaccounted residual (measured from the true initial
// energy). Flag off: the historical behaviour, pinned here as the control.

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`physics.${name}`);
  if (!fn) throw new Error(`physics.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerPhysicsActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
after(() => { delete process.env.CONCORD_PHYSICS_ENERGY_LEDGER; });

const ctx = { actor: { userId: "u" }, userId: "u" };
const BODY = { id: "b1", name: "Circle 1", type: "circle", x: 400, y: 100, vx: 0, vy: 0, mass: 2, radius: 24, restitution: 0.7, isStatic: false };
const SETTINGS = { gravityX: 0, gravityY: 9.81, airDensity: 0, restitutionGlobal: null, wallBounce: true, bounds: { w: 800, h: 600 } };

const dragFall = () => call("simulate-scene", ctx, {
  bodies: [BODY], constraints: [], fluids: [],
  settings: { ...SETTINGS, wallBounce: false, airDensity: 1.225 }, steps: 900, substeps: 6,
});
const springScene = (damping) => call("simulate-scene", ctx, {
  bodies: [
    { id: "a", name: "A", type: "circle", x: 300, y: 300, vx: 40, vy: 0, mass: 1, radius: 10, restitution: 0, isStatic: false },
    { id: "b", name: "B", type: "circle", x: 500, y: 300, vx: -40, vy: 0, mass: 1, radius: 10, restitution: 0, isStatic: false }],
  constraints: [{ type: "spring", a: "a", b: "b", restLength: 200, stiffness: 0.5, damping }],
  fluids: [], settings: { ...SETTINGS, gravityY: 0, wallBounce: false }, steps: 600, substeps: 6,
});
const pendulum = () => call("simulate-scene", ctx, {
  bodies: [
    { id: "anchor", name: "Anchor", type: "fixed", x: 400, y: 100, vx: 0, vy: 0, mass: 1, radius: 6, restitution: 0, isStatic: true },
    { id: "bob", name: "Bob", type: "circle", x: 550, y: 100, vx: 0, vy: 0, mass: 1, radius: 12, restitution: 0, isStatic: false }],
  constraints: [{ type: "rod", a: "anchor", b: "bob", restLength: 150, stiffness: 1, damping: 0 }],
  fluids: [], settings: { ...SETTINGS, wallBounce: false }, steps: 900, substeps: 6,
});
const fluidSink = () => call("simulate-scene", ctx, {
  bodies: [{ id: "s", name: "Sinker", type: "circle", x: 400, y: 320, vx: 0, vy: 0, mass: 2, radius: 24, restitution: 0, isStatic: false }],
  constraints: [], fluids: [{ x: 0, y: 300, w: 800, h: 300, density: 0.0005, drag: 0.01 }],
  settings: SETTINGS, steps: 900, substeps: 6,
});

function assertIdentity(r) {
  const L = r.result.energyLedger;
  const sum = L.rawDrift + L.impacts + L.drag + L.buoyancy + L.springDamping + L.constraintProjection;
  assert.ok(Math.abs(r.result.energyDrift - sum) < 0.05,
    `drift ${r.result.energyDrift} must equal rawDrift + channels ${sum}`);
  assert.ok(Math.abs(r.result.energyDissipated - (L.impacts + L.drag + L.buoyancy + L.springDamping + L.constraintProjection)) < 0.05,
    "energyDissipated must carry every accounted channel");
}

describe("physics — energy ledger (CK-CR-01), flag OFF (control)", () => {
  beforeEach(() => { delete process.env.CONCORD_PHYSICS_ENERGY_LEDGER; });

  it("a drag fall dissipates nothing on paper and drifts unaccounted", () => {
    const r = dragFall();
    assert.equal(r.ok, true);
    assert.equal(r.result.energyLedger, undefined);
    assert.equal(r.result.energyDissipated, 0);
    assert.ok(r.result.energyDrift < -300, `unaccounted drag drift ${r.result.energyDrift}`);
  });

  it("a pendulum's projection removal stays invisible", () => {
    const r = pendulum();
    assert.equal(r.ok, true);
    assert.equal(r.result.energyLedger, undefined);
    assert.ok(r.result.energyDrift < -4, `pendulum drift ${r.result.energyDrift}`);
  });
});

describe("physics — energy ledger (CK-CR-01), flag ON", () => {
  beforeEach(() => { process.env.CONCORD_PHYSICS_ENERGY_LEDGER = "1"; });

  it("true free fall conserves energy to float rounding (exact gravity step)", () => {
    const r = call("simulate-scene", ctx, {
      bodies: [{ ...BODY, y: 40 }], constraints: [], fluids: [],
      settings: { ...SETTINGS, wallBounce: false, bounds: { w: 800, h: 100000 } },
      steps: 900, substeps: 6,
    });
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.result.energyDrift) < 0.5, `free-fall residual ${r.result.energyDrift} J`);
    assertIdentity(r);
  });

  it("air drag is ledgered and the residual closes", () => {
    const r = dragFall();
    assert.equal(r.ok, true);
    assert.ok(r.result.energyLedger.drag > 300, `drag channel ${r.result.energyLedger.drag}`);
    assert.ok(Math.abs(r.result.energyDrift) < 5, `drag-fall residual ${r.result.energyDrift} J`);
    assertIdentity(r);
  });

  it("spring damping is ledgered; an undamped spring ledgers zero", () => {
    const damped = springScene(0.3);
    assert.ok(damped.result.energyLedger.springDamping > 1500,
      `spring channel ${damped.result.energyLedger.springDamping}`);
    assert.ok(Math.abs(damped.result.energyDrift) < 5, `spring residual ${damped.result.energyDrift} J`);
    assertIdentity(damped);
    const undamped = springScene(0);
    assert.equal(undamped.result.energyLedger.springDamping, 0);
  });

  it("the constraint velocity pass is ledgered (pendulum)", () => {
    const r = pendulum();
    assert.ok(r.result.energyLedger.constraintProjection > 4,
      `projection channel ${r.result.energyLedger.constraintProjection}`);
    assert.ok(Math.abs(r.result.energyDrift) < 5, `pendulum residual ${r.result.energyDrift} J`);
    assertIdentity(r);
  });

  it("fluid drag and buoyancy are ledgered (sinking body)", () => {
    const r = fluidSink();
    assert.ok(r.result.energyLedger.buoyancy > 2000, `buoyancy channel ${r.result.energyLedger.buoyancy}`);
    assert.ok(r.result.energyLedger.drag > 100, `fluid drag channel ${r.result.energyLedger.drag}`);
    assert.ok(Math.abs(r.result.energyDrift) < 25, `fluid residual ${r.result.energyDrift} J`);
    assertIdentity(r);
  });
});
