// D2 slop: per-kind generated-candidate gate + shadow/system
// visibility with megas/hypers visible. No deletions.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateGeneratedCandidate } from "../lib/dtu-write-guard.js";
import { isHiddenSystemDtu, countWouldHide } from "../lib/system-dtu-visibility.js";
import { isSearchHiddenDtu } from "../lib/dtu-search-hits.js";

const cand = (extra = {}) => ({
  title: "A real claim", human: { summary: "body text" },
  lineage: { parents: ["dtu_1"] }, ...extra,
});
const trace = (score = 1, novel = true) => ({
  trace: { stages: { targetSelection: { score }, novelty: { novel } } },
});

describe("per-kind gate", () => {
  it("autogen keeps gap+novelty+evidence", () => {
    assert.equal(evaluateGeneratedCandidate({ kind: "autogen", result: trace(0), candidate: cand() }).ok, false);
    assert.equal(evaluateGeneratedCandidate({ kind: "autogen", result: trace(), candidate: cand() }).ok, true);
  });
  it("dream needs evidence + novelty, not a gap signal", () => {
    assert.equal(evaluateGeneratedCandidate({ kind: "dream", result: trace(0), candidate: cand() }).ok, true);
    assert.equal(evaluateGeneratedCandidate({ kind: "dream", result: trace(0), candidate: cand({ lineage: {} }) }).error, "no_evidence");
    assert.equal(evaluateGeneratedCandidate({ kind: "dream", result: trace(0, false), candidate: cand() }).error, "not_novel");
  });
  it("evolution/synthesize/subconscious need evidence + novelty; empty shell blocked", () => {
    for (const kind of ["evolution", "synthesize", "synth", "subconscious"]) {
      assert.equal(evaluateGeneratedCandidate({ kind, result: trace(0), candidate: cand() }).ok, true, kind);
      assert.equal(evaluateGeneratedCandidate({ kind, result: trace(0), candidate: { title: "x", source: "system.dream" } }).ok, false, kind);
    }
  });
  it("mega/hyper consolidation passes on lineage evidence", () => {
    assert.equal(evaluateGeneratedCandidate({ kind: "evolution", result: trace(0),
      candidate: { title: "MEGA", tier: "mega", lineage: ["a", "b"], human: { summary: "s" } } }).ok, true);
  });
});

describe("visibility", () => {
  it("shadow unreachable, system sources hidden, mega/hyper visible", () => {
    assert.equal(isHiddenSystemDtu({ id: "1", tier: "shadow", source: "user" }), true);
    assert.equal(isHiddenSystemDtu({ id: "2", tags: ["shadow"] }), true);
    for (const source of ["system.dream", "system.evolution", "system.synthesize", "system.autogen", "dream", "synth", "subconscious", "heartbeat"]) {
      assert.equal(isHiddenSystemDtu({ id: "3", source }), true, source);
      assert.equal(isSearchHiddenDtu({ id: "3", source }), true, source);
    }
    assert.equal(isHiddenSystemDtu({ id: "4", tier: "mega", source: "system.evolution" }), false);
    assert.equal(isHiddenSystemDtu({ id: "5", tier: "hyper", source: "system.synthesize" }), false);
    assert.equal(isSearchHiddenDtu({ id: "4", tier: "mega", source: "system.evolution" }), false);
    assert.equal(isHiddenSystemDtu({ id: "6", source: "user", title: "mine" }), false);
    // shadow mega still hidden (shadow wins)
    assert.equal(isHiddenSystemDtu({ id: "7", tier: "shadow", tags: ["mega"] }), true);
  });
  it("countWouldHide tallies without deleting", () => {
    const rows = [
      { id: "1", tier: "shadow" }, { id: "2", source: "system.dream" },
      { id: "3", tier: "mega", source: "system.evolution" },
      { id: "4", source: "user" }, { id: "5", visibility: "internal" },
    ];
    const c = countWouldHide(rows);
    assert.equal(c.total, 5);
    assert.equal(c.wouldHide, 3);
    assert.equal(c.megaHyperVisible, 1);
    assert.equal(rows.length, 5);
  });
});
