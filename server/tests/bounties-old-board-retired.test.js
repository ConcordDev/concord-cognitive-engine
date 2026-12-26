// The older CC-reward bounty board is retired in favor of the commission
// board: its actions answer "retired" and change nothing, and the commission
// board's actions are still there. (What someone posted on the old board
// stays in their export; bounty-board-export-provider.test.js pins that.)
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerBounties from "../domains/bounties.js";

const actions = new Map();
registerBounties((domain, name, fn) => { actions.set(`${domain}.${name}`, fn); });
const ctx = { actor: { userId: "ada" }, userId: "ada" };

describe("the old bounty board is retired", () => {
  beforeEach(() => { globalThis._concordSTATE = {}; globalThis._concordSaveStateDebounced = () => {}; });

  it("every old action answers retired and points to the commission board", async () => {
    for (const name of ["create", "list", "get", "submit", "review", "release-milestone", "dispute-open", "dispute-resolve", "update", "cancel", "delete", "leaderboard", "my-activity"]) {
      const fn = actions.get(`bounties.${name}`);
      assert.equal(typeof fn, "function", name);
      const r = await fn(ctx, { data: {} }, { title: "x", rewardCc: 25 });
      assert.deepEqual([r.ok, r.error, r.use], [false, "retired", "bounties.board-find"], name);
    }
    assert.equal(globalThis._concordSTATE.bountiesLens?.bounties?.size ?? 0, 0, "nothing was created");
  });

  it("the commission board's actions are still registered", () => {
    for (const name of ["board-find", "board-create", "board-claim", "board-submit", "board-review"]) {
      assert.equal(typeof actions.get(`bounties.${name}`), "function", name);
    }
  });

});
