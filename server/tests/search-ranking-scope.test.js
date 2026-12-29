// Ranked-search scope vocabulary: DTU records carry federation scope
// words (local/global/regional/national, private/public) while the
// ranking layer speaks personal/org/public/federated. The mapping must
// not silently filter visible records out of ranked results.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { rankResults, normalizeScope } from "../lib/search-ranking.js";

function stateWith(dtus) {
  return { dtus: new Map(dtus.map((d) => [d.id, d])) };
}
const base = { title: "t", createdAt: new Date().toISOString(), lineage: {} };

describe("search ranking scope mapping", () => {
  it("maps federation vocabulary onto ranking scopes", () => {
    assert.equal(normalizeScope({ scope: "global" }), "public");
    assert.equal(normalizeScope({ scope: "local" }), "personal");
    assert.equal(normalizeScope({ scope: "private" }), "personal");
    assert.equal(normalizeScope({ scope: "regional" }), "federated");
    assert.equal(normalizeScope({ scope: "national" }), "federated");
    assert.equal(normalizeScope({ scope: "public" }), "public");
    assert.equal(normalizeScope({ scope: "personal" }), "personal");
    assert.equal(normalizeScope({ scope: "org" }), "org");
    assert.equal(normalizeScope({ federation_tier: "global" }), "public");
    assert.equal(normalizeScope({ federation_tier: "local" }), "personal");
    assert.equal(normalizeScope({ visibility: "private" }), "personal");
    assert.equal(normalizeScope({}), "public");
  });

  it("keeps global records for anonymous ranked search", () => {
    const STATE = stateWith([{ ...base, id: "g1", scope: "global", ownerId: "someone" }]);
    const out = rankResults([{ id: "g1", dtuId: "g1", score: 0.9 }], STATE, {
      userId: null,
      allowedScopes: ["public"],
    });
    assert.equal(out.length, 1);
    assert.equal(out[0].scope, "public");
  });

  it("keeps local records for their owner and hides them from others", () => {
    const STATE = stateWith([{ ...base, id: "l1", scope: "local", ownerId: "owner-1" }]);
    const scopes = ["public", "personal", "org", "federated"];
    const own = rankResults([{ id: "l1", dtuId: "l1", score: 0.9 }], STATE, {
      userId: "owner-1",
      allowedScopes: scopes,
    });
    assert.equal(own.length, 1);
    assert.equal(own[0].scope, "personal");
    const other = rankResults([{ id: "l1", dtuId: "l1", score: 0.9 }], STATE, {
      userId: "owner-2",
      allowedScopes: scopes,
    });
    assert.equal(other.length, 0, "another user's personal record never ranks");
    const byForm = rankResults([{ id: "l1", dtuId: "l1", score: 0.9 }], STATE, {
      userId: "auth-id-form",
      userIdForms: ["auth-id-form", "owner-1"],
      allowedScopes: scopes,
    });
    assert.equal(byForm.length, 1, "owner id forms match");
    const anon = rankResults([{ id: "l1", dtuId: "l1", score: 0.9 }], STATE, {
      userId: null,
      allowedScopes: ["public"],
    });
    assert.equal(anon.length, 0);
  });
});
