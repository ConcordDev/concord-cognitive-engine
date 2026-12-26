import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { guildHalls, guildHallAccess }
  from "../../server/lib/concordia-guild-halls.js";
import { deriveTowns } from "../../server/lib/concordia-hub-towns.js";
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("CI-10 guild halls", () => {
  it("substrate real: guild-substrate claimHallBuilding exists in tree", () => {
    assert.match(read("server/lib/guild-substrate.js"),
      /export function claimHallBuilding/);
    assert.match(read("server/lib/guild-substrate.js"), /hall_building_id/);
  });
  it("hall anchored only to a real B8 derived town district; rent 0", () => {
    const towns = deriveTowns(layout).towns ?? deriveTowns(layout);
    const list = Array.isArray(towns) ? towns : towns.towns;
    assert.ok(list.length >= 1);
    const districtId = list[0].districts[0];
    const out = guildHalls({ towns: list,
      claims: [{ orgId: "TEST-org", hallBuildingId: "TEST-bldg", districtId }],
      membersByOrg: { "TEST-org": [{ userId: "TEST-u1", officer: true },
        { userId: "TEST-u2" }] } });
    assert.equal(out.halls.length, 1);
    assert.equal(out.halls[0].anchor.townId, list[0].townId);
    assert.equal(out.halls[0].memberCount, 2);
    assert.equal(out.halls[0].officerCount, 1);
    assert.equal(out.ccMoved, 0); assert.equal(out.halls[0].rentCc, 0);
    assert.equal(guildHallAccess({ hall: out.halls[0], userId: "TEST-u1",
      members: [{ userId: "TEST-u1", officer: true }] }).access, "officer");
    assert.equal(guildHallAccess({ hall: out.halls[0], userId: "TEST-x",
      members: [] }).access, "visitor");
  });
  it("no claim = honest-empty; fake district refused, anchor never invented", () => {
    assert.equal(guildHalls({}).empty, true);
    const out = guildHalls({ towns: [],
      claims: [{ orgId: "TEST-org", hallBuildingId: "b", districtId: "nowhere" }] });
    assert.equal(out.halls.length, 0); assert.equal(out.refused.length, 1);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CityGuildHalls, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.city\.guildHalls': false/);
  });
});
