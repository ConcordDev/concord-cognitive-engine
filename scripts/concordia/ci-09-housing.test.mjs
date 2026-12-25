import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { housingDescriptor, housingAccess, housingSummary }
  from "../../server/lib/concordia-housing.js";
const towns = ["concordia-hub:plaza", "concordia-hub:market"];
const house = { id: "ph_1", user_id: "TEST-owner", world_id: "concordia-hub",
  name: "TEST House", visibility: "friends",
  district_id: "concordia-hub:plaza" };
describe("CI-09 housing", () => {
  it("descriptor anchors to B8 town districts; no rent/upkeep invented", () => {
    const d = housingDescriptor(house, { townDistrictIds: towns });
    assert.equal(d.ok, true);
    assert.equal(d.house.townAnchored, true);
    assert.equal(d.house.rent, null);
    assert.equal(d.house.upkeepSparks, null);
    assert.match(d.house.rentReason, /none-invented/);
    assert.equal(d.house.ccMoved, 0);
    const stray = housingDescriptor({ ...house, district_id: "nowhere" },
      { townDistrictIds: towns });
    assert.equal(stray.house.townAnchored, false);
    assert.equal(housingDescriptor(null).ok, false);
    assert.equal(housingDescriptor({ id: "h", visibility: "bogus" })
      .house.visibility, "private");
  });
  it("access mirrors substrate visibility semantics", () => {
    assert.equal(housingAccess(house,
      { visitorId: "TEST-owner" }).access, "owner");
    assert.equal(housingAccess(house, { visitorId: "friend-1",
      friendIds: ["friend-1"] }).access, "visit-friend");
    assert.equal(housingAccess(house,
      { visitorId: "stranger" }).access, "denied");
    assert.equal(housingAccess({ ...house, visibility: "public" },
      { visitorId: "stranger" }).access, "visit-public");
    assert.equal(housingAccess({ ...house, visibility: "private" },
      { visitorId: "friend-1", friendIds: ["friend-1"] }).access, "denied");
  });
  it("substrate audit pinned: exports exist, no rent/CC in substrate", () => {
    const src = read("server/lib/player-housing.js");
    for (const fn of ["claimHouse", "canVisit", "setVisibility",
        "placeFurniture", "listMyHouses"])
      assert.match(src, new RegExp("export function " + fn), fn);
    assert.doesNotMatch(src, /concordia_credits|rent/i);
    assert.equal(housingSummary([]).empty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ EconomyHousing, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.economy\.housing': false/);
  });
});
