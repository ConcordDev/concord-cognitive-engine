// CB-1507 item 7 — state-sync wiring. Before this item the module was
// inert three times over: the redis adapter's initRedis was never
// called, the publishers were module-private and uncalled, and
// _handleInvalidation only logged. The pin proves the wiring this
// item adds. No Redis exists at the test seat: the handlers are
// driven directly through _internal (the house test surface), which
// is exactly the code a real pub/sub delivery would run; the
// transport itself is declared not-run here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  initStateSync,
  notifyDTUChange,
  notifySessionChange,
  notifyInvalidation,
  notifyUserInvalidation,
  _internal,
} from "../lib/state-sync.js";

const serverSrc = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");

describe("publishers are exported and safe while uninitialized", () => {
  it("all four publishers exist and no-op without throwing", async () => {
    for (const fn of [notifyDTUChange, notifySessionChange, notifyInvalidation, notifyUserInvalidation]) {
      assert.equal(typeof fn, "function");
      await fn("x", "create", null); // must resolve, not throw
    }
  });
});

describe("real invalidation through the registered handler", () => {
  it("a foreign user: invalidation busts exactly those users; user:* busts all; own messages ignored", async () => {
    const busted = [];
    const STATE = { dtus: new Map() };
    await initStateSync(STATE, { bustUserCache: (id) => busted.push(id === undefined ? "*" : id) });
    const foreign = { instanceId: "another-copy", keys: ["user:u1", "user:u2", "other:key"] };
    _internal._handleInvalidation(foreign);
    assert.deepEqual(busted, ["u1", "u2"], "user keys bust; other keys do not");
    _internal._handleInvalidation({ instanceId: "another-copy", keys: ["user:*"] });
    assert.deepEqual(busted, ["u1", "u2", "*"], "user:* busts all");
    _internal._handleInvalidation({ instanceId: _internal.INSTANCE_ID, keys: ["user:u9"] });
    assert.deepEqual(busted, ["u1", "u2", "*"], "own messages are ignored");
  });
  it("a foreign DTU change applies to STATE.dtus (create and delete)", async () => {
    const STATE = { dtus: new Map() };
    await initStateSync(STATE, {});
    _internal._handleDTUChange({ instanceId: "another-copy", dtuId: "d1", action: "create", dtu: { id: "d1", title: "T" } });
    assert.equal(STATE.dtus.get("d1")?.title, "T");
    _internal._handleDTUChange({ instanceId: "another-copy", dtuId: "d1", action: "delete" });
    assert.equal(STATE.dtus.has("d1"), false);
  });
});

describe("server.js wiring (source pins)", () => {
  it("boot connects the adapter before initStateSync and registers bustUserCache", () => {
    assert.ok(serverSrc.includes('initRedis as initRedisAdapter'));
    assert.ok(serverSrc.includes("await initRedisAdapter()"));
    assert.ok(serverSrc.includes("initStateSync(STATE, { bustUserCache })"));
    assert.ok(
      serverSrc.indexOf("await initRedisAdapter()") < serverSrc.indexOf("initStateSync(STATE, { bustUserCache })"),
      "the adapter connects before state-sync initializes",
    );
  });
  it("the write paths publish: bustUserCache, upsertDTU, the delete macro", () => {
    assert.ok(serverSrc.includes("notifyUserInvalidation(userId || null)"));
    assert.ok(serverSrc.includes('notifyDTUChange(dtu.id, isNew ? "create" : "update", dtu)'));
    assert.ok(serverSrc.includes('notifyDTUChange(id, "delete", null)'));
  });
});
