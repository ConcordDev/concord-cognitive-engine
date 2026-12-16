// The Binder — exact-ID search (Pair 2 Batch 1, F4's ID leg).
//
// Review 2's batch-cycle re-walk (2026-12-02): a DTU saved from the
// Expedition Journal almanac showed its ID at save (dtu_…) and was
// findable in the Binder by TITLE, but exact-ID search failed entire —
// "No cards match" — because shelf-browse's query filter matched title /
// summary / body / claims / tags and never the card's own id. An ID the
// surface itself hands the user must be a working search key.
//
// Harness mirrors the expedition seam tests: the domain is driven through
// its own register export; _concordUserVisibleDTUs is stubbed to the
// helper's real contract (the rows this viewer may see).

import test from "node:test";
import assert from "node:assert/strict";

import registerDtusBinder from "../domains/dtus-binder.js";

const ME = "binder-id-tester";
const MINE_ID = "dtu_612e87d07edbbc6c9788";
const OTHER_ID = "dtu_5c2d531857f64ddb58da";

function harness() {
  const dtus = new Map();
  dtus.set(MINE_ID, {
    id: MINE_ID,
    title: "Base camp almanac — 8 sites (2026-12-02)",
    ownerId: ME,
    visibility: "private",
    human: { summary: "Sunrise and sunset times for eight base camps." },
    tags: ["almanac"],
    createdAt: "2026-12-02T08:00:00.000Z",
  });
  dtus.set(OTHER_ID, {
    id: OTHER_ID,
    title: "Someone else's field notes",
    ownerId: "another-user",
    visibility: "private",
    human: { summary: "Private notes belonging to another account." },
    tags: [],
    createdAt: "2026-12-01T08:00:00.000Z",
  });
  globalThis._concordSTATE = { dtus };
  // The visibility helper's contract: rows the viewer may see (their own +
  // published). The other user's private DTU is not among them.
  globalThis._concordUserVisibleDTUs = (viewer) =>
    [...dtus.values()].filter((d) => d.ownerId === viewer || d.visibility === "public");
  globalThis._concordPublishedDTUIds = () => [];
  const handlers = new Map();
  registerDtusBinder((d, a, h) => handlers.set(`${d}.${a}`, h));
  const ctx = { actor: { userId: ME } };
  const browse = (params) => handlers.get("dtus.shelf-browse")(ctx, null, params);
  return { browse };
}

test("exact-ID search finds the owner's card", async () => {
  const { browse } = harness();
  const r = await browse({ scope: "mine", q: MINE_ID });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 200));
  assert.equal(r.result.total, 1);
  assert.equal(r.result.cards[0].id, MINE_ID);
});

test("title search still finds the card (control)", async () => {
  const { browse } = harness();
  const r = await browse({ scope: "mine", q: "almanac" });
  assert.equal(r.ok, true);
  assert.equal(r.result.total, 1);
  assert.equal(r.result.cards[0].id, MINE_ID);
});

test("exact-ID search does not leak another account's private card", async () => {
  const { browse } = harness();
  const r = await browse({ scope: "mine", q: OTHER_ID });
  assert.equal(r.ok, true);
  assert.equal(r.result.total, 0);
});

test("a non-matching query still returns no cards", async () => {
  const { browse } = harness();
  const r = await browse({ scope: "mine", q: "dtu_00000000000000000000" });
  assert.equal(r.ok, true);
  assert.equal(r.result.total, 0);
});
