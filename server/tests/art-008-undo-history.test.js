// FIX-art-008 — Undo must invert the last ACTION, not pop the last stroke.
// Before the cure, stroke-undo was a blind layer.strokes.pop(): after a
// selection-delete it removed a different pre-existing mark instead of
// restoring the deleted one (premise 2026-12-09 19:50-20:01 ET: delete
// 24->23, one Undo 23->22, deleted stroke never returned). The cure is a
// typed undo/redo history on the layer: element-delete, stroke-commit and
// layer-transform record their inverse, and stroke-undo/stroke-redo walk it.
//
// Red-first: the delete->undo->redo assertions fail before the cure
// (undo pops the wrong stroke; redo cannot re-delete), and the
// move->undo assertions fail (a transform is not recorded at all).
//
// Drives the real domain actions end to end (art-layer-clear-count idiom):
// create -> commit -> delete/transform -> undo -> redo.

import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerArtActions from "../domains/art.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const ctx = { actor: { userId: "u_art008" } };
function call(name, params) {
  const fn = ACTIONS.get(`art.${name}`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => {
  globalThis._concordSTATE = {};
  registerArtActions(register);
});

function makeArtwork() {
  const created = call("artwork-create", { title: "probe", width: 200, height: 200 });
  assert.equal(created.ok, true);
  return created.result.artwork;
}

function strokesOf(artId) {
  const got = call("artwork-get", { id: artId });
  assert.equal(got.ok, true);
  return got.result.artwork.layers[0].strokes;
}

function commitStroke(artId, layerId, points) {
  const r = call("stroke-commit", {
    artworkId: artId, layerId,
    stroke: { points, color: "#000000", size: 2, tool: "brush" },
  });
  assert.equal(r.ok, true);
  return r.result.strokeId;
}

describe("art undo history inverts a selection-delete (FIX-art-008)", () => {
  it("delete -> undo restores the deleted stroke -> redo re-deletes it", () => {
    const art = makeArtwork();
    const layerId = art.layers[0].id;
    const a = commitStroke(art.id, layerId, [[1, 1], [5, 5]]);
    const b = commitStroke(art.id, layerId, [[10, 10], [20, 20]]);
    assert.equal(strokesOf(art.id).length, 2);

    assert.equal(call("element-delete", { artworkId: art.id, layerId, ids: [a] }).ok, true);
    let strokes = strokesOf(art.id);
    assert.equal(strokes.length, 1);
    assert.equal(strokes[0].id, b);

    const undone = call("stroke-undo", { artworkId: art.id, layerId });
    assert.equal(undone.ok, true);
    strokes = strokesOf(art.id);
    assert.equal(strokes.length, 2);
    assert.deepEqual(strokes.map((s) => s.id), [a, b]);

    const redone = call("stroke-redo", { artworkId: art.id, layerId });
    assert.equal(redone.ok, true);
    strokes = strokesOf(art.id);
    assert.equal(strokes.length, 1);
    assert.equal(strokes[0].id, b);

    // Undo again restores it a second time (linear history, not a one-shot).
    assert.equal(call("stroke-undo", { artworkId: art.id, layerId }).ok, true);
    assert.deepEqual(strokesOf(art.id).map((s) => s.id), [a, b]);
  });

  it("commit -> undo removes the last stroke -> redo restores it (old behaviour kept)", () => {
    const art = makeArtwork();
    const layerId = art.layers[0].id;
    const a = commitStroke(art.id, layerId, [[1, 1], [5, 5]]);
    assert.equal(strokesOf(art.id).length, 1);

    assert.equal(call("stroke-undo", { artworkId: art.id, layerId }).ok, true);
    assert.equal(strokesOf(art.id).length, 0);

    assert.equal(call("stroke-redo", { artworkId: art.id, layerId }).ok, true);
    const strokes = strokesOf(art.id);
    assert.equal(strokes.length, 1);
    assert.equal(strokes[0].id, a);
  });

  it("move -> undo reverses the move -> redo re-applies it", () => {
    const art = makeArtwork();
    const layerId = art.layers[0].id;
    const a = commitStroke(art.id, layerId, [[10, 10], [20, 20]]);
    const before = strokesOf(art.id).find((s) => s.id === a).points;

    assert.equal(call("layer-transform", { artworkId: art.id, layerId, dx: 5, dy: 0, scale: 1, ids: [a] }).ok, true);
    let moved = strokesOf(art.id).find((s) => s.id === a).points;
    assert.deepEqual(moved.map((p) => p.slice(0, 2)), before.map((p) => [p[0] + 5, p[1]]));

    assert.equal(call("stroke-undo", { artworkId: art.id, layerId }).ok, true);
    let undone = strokesOf(art.id).find((s) => s.id === a).points;
    assert.deepEqual(undone.map((p) => p.slice(0, 2)), before.map((p) => [p[0], p[1]]));

    assert.equal(call("stroke-redo", { artworkId: art.id, layerId }).ok, true);
    let redone = strokesOf(art.id).find((s) => s.id === a).points;
    assert.deepEqual(redone.map((p) => p.slice(0, 2)), before.map((p) => [p[0] + 5, p[1]]));
  });

  it("history is linear: a new action after a delete undoes the new action first", () => {
    const art = makeArtwork();
    const layerId = art.layers[0].id;
    const a = commitStroke(art.id, layerId, [[1, 1], [5, 5]]);
    assert.equal(call("element-delete", { artworkId: art.id, layerId, ids: [a] }).ok, true);
    const e = commitStroke(art.id, layerId, [[30, 30], [40, 40]]);
    assert.equal(strokesOf(art.id).length, 1);

    // Undo removes the newest commit, not the deleted stroke.
    assert.equal(call("stroke-undo", { artworkId: art.id, layerId }).ok, true);
    assert.equal(strokesOf(art.id).length, 0);

    // Undo again restores the deleted stroke.
    assert.equal(call("stroke-undo", { artworkId: art.id, layerId }).ok, true);
    const strokes = strokesOf(art.id);
    assert.equal(strokes.length, 1);
    assert.equal(strokes[0].id, a);
    assert.equal(e === strokes[0].id, false);
  });

  it("batch: one undo removes only the last stroke of the batch (GB-1858)", () => {
    // GB-1858: the first art-008 cure recorded a batch as ONE add entry, so
    // one undo wiped all three strokes (parity test expected 2, got 0).
    // A batch records one undo entry per stroke; undo is stroke-granular.
    const art = makeArtwork();
    const layerId = art.layers[0].id;
    const batch = call("stroke-batch", {
      artworkId: art.id, layerId,
      strokes: [
        { points: [[1, 1], [5, 5]], color: "#000000", size: 2, tool: "brush" },
        { points: [[10, 10], [20, 20]], color: "#000000", size: 2, tool: "brush" },
        { points: [[30, 30], [40, 40]], color: "#000000", size: 2, tool: "brush" },
      ],
    });
    assert.equal(batch.ok, true);
    assert.equal(batch.result.added, 3);
    const ids = strokesOf(art.id).map((s) => s.id);

    assert.equal(call("stroke-undo", { artworkId: art.id, layerId }).ok, true);
    assert.deepEqual(strokesOf(art.id).map((s) => s.id), ids.slice(0, 2));

    assert.equal(call("stroke-undo", { artworkId: art.id, layerId }).ok, true);
    assert.deepEqual(strokesOf(art.id).map((s) => s.id), ids.slice(0, 1));

    assert.equal(call("stroke-redo", { artworkId: art.id, layerId }).ok, true);
    assert.deepEqual(strokesOf(art.id).map((s) => s.id), ids.slice(0, 2));
  });
});
