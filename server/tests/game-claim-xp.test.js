// FIX-game-003 — Claim reports finished but never records the reward:
// a session at 20 XP stays at 20 XP after Claim (Reward XP 100) in both
// methods and after reload, while Level Up works and persists. Root
// cause: the server `game/claim` handler recorded claimed/reward/
// claimedAt but never added the reward XP to the session's `xp` — and it
// returned no message, so the frontend showed a fallback that described
// the broken behaviour as if it were the design. The cure adds the
// reward XP to the session, returns a message naming the new XP, and
// grants the reward once (a repeat Claim leaves XP unchanged, so the
// checker's two-method walk still reads 120, not 220).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load } from "./depth/_harness.js";

describe("game claim records the reward XP (FIX-game-003)", () => {
  let LENS_ACTIONS;

  before(async () => {
    const t = await load();
    LENS_ACTIONS = t.LENS_ACTIONS || globalThis.__concordLensActions;
    assert.ok(LENS_ACTIONS, "LENS_ACTIONS missing");
  });

  function gameHandler(name) {
    const fn = LENS_ACTIONS.get(`game.${name}`);
    assert.ok(typeof fn === "function", `game.${name} not registered`);
    return fn;
  }

  // A playtest session as the lens stores it: level/xp/turns on data.
  function session(xp, level = 1) {
    return {
      id: "game_probe_1",
      domain: "game",
      type: "playtest",
      data: { level, xp, turns: [{ id: "turn_1", action: "attack", outcome: "success", xpGained: 10 }] },
      meta: {},
    };
  }

  const ctx = { actor: { userId: "u_game003" } };

  it("claim adds the reward XP to the session (20 -> 120)", () => {
    const art = session(20, 2);
    const r = gameHandler("claim")(ctx, art, { reward: { xp: 100, type: "manual" } });
    assert.equal(r.ok, true);
    assert.equal(art.data.xp, 120);
    assert.equal(art.data.claimed, true);
    assert.equal(typeof r.message, "string");
    assert.match(r.message, /120/);
  });

  it("claim with no reward param uses the 100 XP default", () => {
    const art = session(20, 1);
    const r = gameHandler("claim")(ctx, art, {});
    assert.equal(r.ok, true);
    assert.equal(art.data.xp, 120);
  });

  it("a repeat claim does not pay twice (20 -> 120, then still 120)", () => {
    const art = session(20, 2);
    assert.equal(gameHandler("claim")(ctx, art, { reward: { xp: 100, type: "manual" } }).ok, true);
    assert.equal(art.data.xp, 120);
    const again = gameHandler("claim")(ctx, art, { reward: { xp: 100, type: "manual" } });
    assert.equal(again.ok, true);
    assert.equal(art.data.xp, 120);
    assert.equal(again.alreadyClaimed, true);
  });

  it("a negative reward is refused, not subtracted", () => {
    const art = session(20, 1);
    const r = gameHandler("claim")(ctx, art, { reward: { xp: -50, type: "manual" } });
    assert.equal(r.ok, false);
    assert.equal(art.data.xp, 20);
    assert.equal(art.data.claimed, undefined);
  });

  it("levelup still works and does not touch xp", () => {
    const art = session(20, 1);
    const r = gameHandler("levelup")(ctx, art, {});
    assert.equal(r.ok, true);
    assert.equal(r.newLevel, 2);
    assert.equal(art.data.level, 2);
    assert.equal(art.data.xp, 20);
  });
});
