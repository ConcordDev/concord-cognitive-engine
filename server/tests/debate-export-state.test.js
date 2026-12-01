// CB-1451 / NT-debate-export_nothing-210 — the debate export's STATE leg
// must title a debate row with its thesis, not its record id, and must
// read only the caller's bucket of STATE.debateLens.debates.
//
// Live evidence (hand-walk 2026-11-29): the exported JSON carried
// "title": "dbt_mx1xpse3_qzsc2m" (the record id) with the human title
// only under data.thesis. rowFromRecord's title fallback chain did not
// include `thesis`, the field debate records actually carry.
//
// Folded step (office routing 2026-11-29, from B11's NT-home-improvement-
// export_nothing-208 byte read): the same fallback gap titles a
// home-improvement maintenance row with its record id — a maintenance
// record's human text lives under data.task. The `task` step rides this
// stack's lens-export.js hunk (one file, one fire) with its own pin
// coverage in the second describe below.
//
// Second folded step (office routing 2026-11-29, from B11's
// NT-linguistics-export_nothing-238 byte read): the export's
// domain-store vocab-word rows are titled by record id while their text
// lives under data.word. The `word` step rides the same hunk with its
// own pin coverage in the third describe below. (The duplicate emission
// of each word — once as a vocab_word row, once as a words row — is
// desk-held and NOT addressed here.)

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { exportCallerLensState } from "../lib/lens-export.js";

function debateState() {
  const debates = new Map();
  debates.set("user-a", [
    {
      id: "dbt_test_1",
      thesis: "This house would export honestly",
      claims: [],
      positions: [],
      shareToken: null,
      createdAt: "2026-11-29T14:00:00.000Z",
      updatedAt: "2026-11-29T14:00:00.000Z",
    },
  ]);
  debates.set("user-b", [
    {
      id: "dbt_test_2",
      thesis: "Someone else's debate",
      claims: [],
      positions: [],
      shareToken: null,
      createdAt: "2026-11-29T14:01:00.000Z",
      updatedAt: "2026-11-29T14:01:00.000Z",
    },
  ]);
  return { debateLens: { debates } };
}

describe("debate export STATE leg (NT-debate-export_nothing-210)", () => {
  it("titles the row with the thesis, not the record id", () => {
    const rows = exportCallerLensState(debateState(), "debate", { actor: { userId: "user-a" } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].type, "debates");
    assert.equal(rows[0].title, "This house would export honestly");
    assert.equal(rows[0].data.thesis, "This house would export honestly");
  });

  it("reads only the caller's bucket", () => {
    const rows = exportCallerLensState(debateState(), "debate", { actor: { userId: "user-a" } });
    assert.ok(!rows.some((r) => r.id === "dbt_test_2"));
    const none = exportCallerLensState(debateState(), "debate", { actor: { userId: "user-c" } });
    assert.equal(none.length, 0);
  });

  it("a deleted debate (spliced from the bucket) no longer exports", () => {
    const state = debateState();
    const bucket = state.debateLens.debates.get("user-a");
    bucket.splice(0, bucket.length);
    const rows = exportCallerLensState(state, "debate", { actor: { userId: "user-a" } });
    assert.equal(rows.length, 0);
  });
});

describe("export title fallback — task (NT-home-improvement-export_nothing-208, folded step)", () => {
  it("titles a maintenance row with its task text, not the record id", () => {
    // The record shape is the live one from the 2026-11-29 byte read:
    // a maintenance reminder carries its human text only under `task`.
    // The store shape is the domain's own: homeImprovementLens holds a
    // per-user Map for each record list (hiList in homeimprovement.js).
    const maintenance = new Map();
    maintenance.set("user-a", [
      {
        id: "maint_test_1",
        task: "Clean gutters before leaf fall",
        season: "fall",
        intervalDays: 365,
        dueDate: "2026-12-01",
        lastDone: "",
        done: false,
        createdAt: "2026-11-01T22:13:06.748Z",
      },
    ]);
    const state = { homeImprovementLens: { maintenance } };
    const rows = exportCallerLensState(state, "home-improvement", { actor: { userId: "user-a" } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].type, "maintenance");
    assert.equal(rows[0].title, "Clean gutters before leaf fall");
    assert.equal(rows[0].data.task, "Clean gutters before leaf fall");
  });
});

describe("export title fallback — word (NT-linguistics-export_nothing-238, folded step)", () => {
  it("titles a vocab-word row with its word, not the record id", () => {
    // The record shape is the live one from the 2026-11-29 byte read:
    // a domain-store vocab word carries its text only under `word`.
    // The store shape is the domain's own: linguisticsLens.words is a
    // per-user Map (getLingState in linguistics.js).
    const words = new Map();
    words.set("user-a", [
      {
        id: "vw_test_1",
        word: "unhappiness",
        definition: "The state of not being happy.",
        partOfSpeech: "noun",
        example: null,
        etymology: null,
        phonetic: null,
        audio: null,
      },
    ]);
    const state = { linguisticsLens: { words } };
    const rows = exportCallerLensState(state, "linguistics", { actor: { userId: "user-a" } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].type, "words");
    assert.equal(rows[0].title, "unhappiness");
    assert.equal(rows[0].data.word, "unhappiness");
  });
});
