import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { matureEligible, effectiveMatureSettings, normalizeMatureSettings, MATURE_DEFAULTS }
  from "../../server/lib/concordia-mature.js";
describe("MA-01 mature settings + matureEligible hello", () => {
  it("eligibility only from explicit account shape; never inferred", () => {
    assert.equal(matureEligible(null), false);
    assert.equal(matureEligible({}), false);
    assert.equal(matureEligible({ username: "adultman99", email: "a@b.c" }), false);
    assert.equal(matureEligible({ date_of_birth: "1990-01-01" }), true);
    assert.equal(matureEligible({ date_of_birth: "2999-01-01" }), false);
    const now = new Date();
    const kidDob = `${now.getUTCFullYear()-10}-01-01`;
    assert.equal(matureEligible({ date_of_birth: kidDob }), false);
    assert.equal(matureEligible({ age_verified: true }), true);
    assert.equal(matureEligible({ age_verified: "yes" }), false); // strict boolean only
    assert.equal(matureEligible({ adult_attested: true }), true);
  });
  it("defaults safest (gore off, Q11 pending); stored applies only eligible + flag on", () => {
    assert.equal(MATURE_DEFAULTS.gore, "off");
    assert.equal(MATURE_DEFAULTS.q11Pending, true);
    const adult = { date_of_birth: "1990-01-01" };
    assert.equal(effectiveMatureSettings({account:adult,stored:{gore:"full"},flagOn:false}).gore,"off");
    assert.equal(effectiveMatureSettings({account:{},stored:{gore:"full"},flagOn:true}).gore,"off");
    assert.equal(effectiveMatureSettings({account:adult,stored:{gore:"full"},flagOn:true}).gore,"full");
    assert.equal(normalizeMatureSettings({gore:"extreme"}).gore,"off");
    // hello wiring: unity advertises, godot mount passes no extras provider
    assert.match(read("server/lib/unity-bridge.js"), /matureEligible/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.mature': false/);
    assert.match(read("server/lib/godot-gateway.js"), /getHelloExtras/);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ Mature, false \}/);
  });
});
