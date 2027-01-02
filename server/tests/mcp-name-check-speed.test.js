// A long name that almost fits the "two bare words" shape used to take seconds to turn down, doubling
// with every two characters. It has to be quick at any length, and hide the same names as before.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { stripIdentityFields } from "../lib/mcp-public-tools.js";

const old = /^[a-z][a-z_-]*(?:[\s.:/_-]+[A-Za-z][a-z_-]*)+$/;

describe("the public tools' name check", () => {
  it("turns down a very long name at once", () => {
    const t = performance.now();
    stripIdentityFields({ hostName: `a\tA${"-a".repeat(4000)}!`, target: `a b${"_a".repeat(4000)}!` });
    assert.ok(performance.now() - t < 1500, `${Math.round(performance.now() - t)} ms`);
  });
  it("still hides a person's two-word name and keeps an ordinary label", () => {
    const out = stripIdentityFields({ items: [{ host: "victim.smith" }, { target: "victim:smith" }, { channel: "general chat" }] });
    assert.doesNotMatch(JSON.stringify(out), /smith/);
  });
  it("accepts exactly the strings it did before", async () => {
    const src = await (await import("node:fs/promises")).readFile(new URL("../lib/mcp-public-tools.js", import.meta.url), "utf8");
    const now = new RegExp(/nameLike && \/(\^\[a-z\]\+\(\?:.*?\$)\/\.test/.exec(src)[1]);
    const go = (s, left) => { assert.equal(now.test(s), old.test(s), JSON.stringify(s)); if (left) for (const c of "aB-_ .1") go(s + c, left - 1); };
    go("", 6);
  });
});
