// A feed resting in backoff is a STATE, not a 400 (walk 3: CS-law-loads-clean).
//
// The law lens's external-feed panels answered { ok:false, status:'unavailable',
// reason:'key_backoff' } (lib/feed-cache.js) while a feed rested, and /api/lens/run
// sent that as HTTP 400: two console resource errors on every load. It now rides
// HTTP 200 with the body intact, like missing_api_key and the not-connected family.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { httpStatusForLensFailure, shapeLensRunHttp } from "../lib/lens-run-http.js";

describe("feed backoff rides HTTP 200", () => {
  it("maps the feed cache's unavailable + backoff reasons to 200 with the body intact", () => {
    for (const reason of ["key_backoff", "upstream_backoff", "budget_exhausted"]) {
      const raw = { ok: false, status: "unavailable", reason, lastOkAt: null, error: `upstream unavailable: ${reason}` };
      assert.equal(httpStatusForLensFailure(raw.error, raw), 200, reason);
      const shaped = shapeLensRunHttp(raw);
      assert.equal(shaped.status, 200, reason);
      assert.equal(shaped.body.ok, false);
      assert.equal(shaped.body.reason, reason);
      assert.equal(shaped.body.status, "unavailable");
    }
  });

  it("only that exact shape: other unavailable reasons and a bare backoff reason are unchanged", () => {
    // A non-backoff reason with the cache's status is not exempted by this rule.
    assert.notEqual(httpStatusForLensFailure("refused", { status: "unavailable", reason: "http_500" }), 200);
    // The cache's own outage text is 200 for any reason since FIX-suffering-001
    // (b4ff320344): an upstream being down is never bad input.
    assert.equal(httpStatusForLensFailure("upstream unavailable: http_500", { status: "unavailable", reason: "http_500" }), 200);
    assert.notEqual(httpStatusForLensFailure("refused", { reason: "key_backoff" }), 200);
    assert.equal(httpStatusForLensFailure("missing_api_key"), 200);
    assert.equal(httpStatusForLensFailure("insufficient_balance"), 409);
  });
});
