/**
 * FIX-marketplace-001 — a marketplace listing DTU must be able to pass the
 * council admission gate. Before the fix, scoreAdmission never counted the
 * meta.listing payload, so every listing published from the marketplace
 * panel scored exactly 1 (title only) against the generic public bar of 2
 * and was rejected as low_value, however complete the listing was.
 *
 * These tests pin the listing signal AND the gate's remaining teeth:
 * a bare title-only public save is still refused, and the media / formula
 * profiles are unchanged.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreAdmission } from "../lib/dtu-content-classes.js";

const listingDtu = (listing, extra = {}) => ({
  title: "For sale — Walker Test 123",
  tags: ["marketplace", "listing", "public", "for-sale", "digital-art"],
  meta: { visibility: "public", listing },
  ...extra,
});

test("public listing with title + price + description is admitted", () => {
  const r = scoreAdmission(
    listingDtu({
      title: "Walker Test 123",
      price: 0.01,
      description: "A complete listing description with real substance.",
      category: "digital-art",
      tags: ["walker"],
    }),
    { userInitiated: true, promotePublic: true },
  );
  assert.equal(r.ok, true, `expected admission, got ${JSON.stringify(r)}`);
  assert.ok(r.score >= r.minScore);
});

test("public listing with title + price and no description is admitted", () => {
  const r = scoreAdmission(
    listingDtu({ title: "Walker Test 123", price: 0.01, category: "digital-art" }),
    { userInitiated: true, promotePublic: true },
  );
  assert.equal(r.ok, true, `expected admission, got ${JSON.stringify(r)}`);
});

test("private listing mint (personal bar) is admitted", () => {
  const dtu = listingDtu({ title: "Walker Test 123", price: 0.01 });
  dtu.meta = { visibility: "private", listing: dtu.meta.listing };
  const r = scoreAdmission(dtu, { userInitiated: true, promotePublic: false });
  assert.equal(r.ok, true, `expected admission, got ${JSON.stringify(r)}`);
});

test("title-only public save with no listing payload is still refused", () => {
  const r = scoreAdmission(
    { title: "For sale — something", tags: ["marketplace"], meta: { visibility: "public" } },
    { userInitiated: true, promotePublic: true },
  );
  assert.equal(r.ok, false);
  assert.equal(r.reason, "low_value");
  assert.equal(r.score, 1);
  assert.equal(r.minScore, 2);
});

test("listing payload with a non-positive price earns no listing signal", () => {
  const r = scoreAdmission(
    listingDtu({ title: "Walker Test 123", price: 0, description: "Text." }),
    { userInitiated: true, promotePublic: true },
  );
  assert.equal(r.ok, false);
  assert.equal(r.score, 1);
});

test("listing payload with no title earns no listing signal", () => {
  const r = scoreAdmission(
    listingDtu({ title: "", price: 5, description: "Text." }),
    { userInitiated: true, promotePublic: true },
  );
  assert.equal(r.ok, false);
  assert.equal(r.score, 1);
});

test("media profile unchanged: title-only media draft at the personal bar passes", () => {
  const r = scoreAdmission(
    { title: "A song", tags: ["music"], meta: { visibility: "private" } },
    { userInitiated: true, promotePublic: false },
  );
  assert.equal(r.contentClass, "media");
  assert.equal(r.ok, true);
});

test("formula profile unchanged: public formula without composition is refused", () => {
  const r = scoreAdmission(
    { title: "New alloy formula", tags: ["formula"], meta: { visibility: "public" } },
    { userInitiated: true, promotePublic: true },
  );
  assert.equal(r.contentClass, "formula");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "formula_missing_composition");
});
