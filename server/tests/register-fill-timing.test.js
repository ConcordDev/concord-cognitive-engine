// Signup anti-bot timing: one clock where possible, so a fast device clock
// never makes a real person look like a bot.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerFillElapsedMs, isTooFastFill } from "../lib/register-fill-timing.js";

const NOW = 1_800_000_000_000;

describe("register fill timing", () => {
  it("uses the browser-measured fill time and ignores a skewed wall clock", () => {
    // Device clock 1.5 s ahead: _t alone would read 3000 - 1500 = 1500 ms (a false bot).
    const body = { _t: NOW - 3000 + 1500, _elapsed: 3000 };
    assert.equal(registerFillElapsedMs(body, NOW), 3000);
    assert.equal(isTooFastFill(registerFillElapsedMs(body, NOW)), false);
  });

  it("still rejects a genuinely fast submit measured on the browser clock", () => {
    const ms = registerFillElapsedMs({ _t: NOW - 10_000, _elapsed: "800" }, NOW);
    assert.equal(ms, 800);
    assert.equal(isTooFastFill(ms), true);
  });

  it("falls back to the wall-clock difference for an older page without _elapsed", () => {
    assert.equal(registerFillElapsedMs({ _t: NOW - 1200 }, NOW), 1200);
    assert.equal(isTooFastFill(1200), true);
    assert.equal(registerFillElapsedMs({ _t: NOW - 5000, _elapsed: "" }, NOW), 5000);
  });

  it("a skewed negative wall-clock difference and a garbage _elapsed are not treated as bots", () => {
    const ms = registerFillElapsedMs({ _t: NOW + 4000, _elapsed: "abc" }, NOW);
    assert.equal(ms, -4000);
    assert.equal(isTooFastFill(ms), false);
    assert.equal(registerFillElapsedMs({ _elapsed: -5 }, NOW), null);
    assert.equal(isTooFastFill(null), false);
  });
});
