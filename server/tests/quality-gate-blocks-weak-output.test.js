// The gate approved 98% of what citizens wrote at a perfect score, refusals and
// cut-off text included (PR-B1). It has to stop those, and let good work through.
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { assessCreation, _resetForTest } from "../lib/emergents/quality/creation-gate.js";

let dir, file, db;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "quality-gate-"));
  file = path.join(dir, "c.db");
  db = new Database(file);
  await runMigrations(db);
  db.pragma("foreign_keys = OFF");
  db.prepare("INSERT INTO dtus (id, title, body_json, tags_json, owner_user_id) VALUES ('dtu_wood', 'Oak grain', '{}', '[]', 'u')").run();
});
beforeEach(() => { _resetForTest(); });
after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const look = (text, extra = {}) => assessCreation({ kind: "observation", text, emergentId: "e1", db, artifactIds: ["dtu_wood"], requireDtuLink: true, ...extra });
const why = (text, extra) => { const r = look(text, extra); assert.equal(r.status, "rejected", text); assert.ok(r.score < 0.5); return r.reasons; };

test("refusals and error text are rejected", () => {
  for (const text of [
    "I cannot make an observation about these items because no details about them were supplied here.",
    "I'm sorry, but I can't describe a pattern in this set, since every item shares the same single title.",
    "Looking at this set, I don't have access to the contents of the items, so no pattern can be described here.",
    "The run ended with task_failed after the third attempt, and nothing about the items was written down at all.",
    "ai_allowance: the background budget for today has been spent, so this observation could not be produced now.",
  ]) assert.ok(why(text).includes("refusal_or_meta"), text);
});

test("text cut off mid-sentence is rejected", () => {
  for (const text of [
    "The oak and ash samples both list a density near 700 kg per cubic metre. The pine sample sits far below them, which sugges",
    "Four of the five items describe joints that fail along the grain, and the fifth one describes a joint that fails across the",
    "Three of the bridges in this set share a span of about forty metres, and each of the three was rebuilt after a flood wa",
  ]) assert.ok(why(text).includes("cut_off"), text);
});

test("fragments are too short for an observation or a dream", () => {
  assert.ok(why("Wood, wood, wood: a pattern of wood again and again.").includes("length"));
  assert.ok(why("A door opens onto a wide sea of quiet glass.", { kind: "dream", requireDtuLink: false }).includes("length"));
});

test("a template is rejected, inside one text and across many", () => {
  assert.ok(why("The lattice hums with quiet light. The lattice hums with quiet light. The lattice hums with quiet light. A gull passes over.").includes("repetitive"));
  const topics = ["a harbour where ferries wait out the fog until morning", "twelve gears that share one worn tooth between them all", "a ledger whose columns balance only on the longest night", "the smell of rain rising from a road nobody has used"];
  const results = topics.map((t, i) => assessCreation({ kind: "dream", text: `Drifting through the endless lattice, I notice ${t}, and it stays with me for hours.`, emergentId: `e${i}`, db }));
  assert.deepEqual(results.map((r) => r.status), ["accepted", "accepted", "accepted", "rejected"]);
  assert.deepEqual(results[3].reasons, ["template_phrase"]);
});

test("a repeat is still caught after a restart, from the database", () => {
  const text = "Both kiln logs show the temperature falling for an hour before the glaze cracked, never after it had cracked.";
  assert.equal(look(text).status, "accepted");
  _resetForTest(); // what a restart does to this process's memory
  const again = new Database(file);
  assert.ok(look(text, { db: again, emergentId: "e2" }).reasons.includes("near_duplicate"));
  assert.ok(look(text.replace("had cracked", "had split"), { db: again }).reasons.includes("near_duplicate"));
  again.close();
});

test("a grounded observation passes, and scores above an ungrounded one, neither at 1.0 by default", () => {
  const cited = look("The oak and ash samples list densities near 700 kg per cubic metre, while the pine sample sits closer to 450.");
  assert.deepEqual([cited.status, cited.reasons], ["accepted", []]);
  const madeUp = look("Every river town in this set built its market on the north bank, where the spring floods arrive last.", { artifactIds: ["dtu_not_there"] });
  assert.equal(madeUp.status, "accepted");
  assert.ok(cited.score > madeUp.score);
  assert.ok(madeUp.score < 1);
});

test("good work still passes: a vault report, and Concordia's own codex", () => {
  const report = `# Cantilever bracket, 6061-T6

## Load case
A 500 N tip load on a 200 mm arm gives a root bending moment of 100 N·m.

## Findings
- Peak bending stress is 74 MPa at the root fillet, against a yield of 276 MPa.
- Tip deflection is 0.61 mm, inside the 1 mm limit.
- The bolt group carries 1.9 kN per bolt, well under the M8 proof load.

## Checks
| Check | Value | Limit |
|---|---|---|
| Stress | 74 MPa | 184 MPa |
| Deflection | 0.61 mm | 1 mm |`;
  assert.deepEqual(look(report, { kind: "synthesis" }).reasons, []);

  let n = 0;
  for (const name of ["eight-refusals", "living-world-ecology"]) {
    const codex = JSON.parse(fs.readFileSync(new URL(`../../content/codex/${name}.json`, import.meta.url), "utf8"));
    const texts = [codex.codex_description, ...[...(codex.refusals || []), ...(codex.entries || [])].flatMap((e) => [e.incarnation, e.the_cost, e.thread])];
    for (const text of texts.filter((t) => t?.length >= 200)) {
      assert.deepEqual(look(text, { kind: "synthesis" }).reasons, [], text);
      n++;
    }
  }
  assert.ok(n >= 10, `${n} codex passages`);
});

test("a hundred approvals leave about one history row, and every rejection leaves one", () => {
  const rows = (d) => db.prepare("SELECT COUNT(*) AS n FROM emergent_quality_history WHERE decision = ?").get(d).n;
  const before = [rows("approve"), rows("reject")];
  const word = (i, k) => ["amber", "birch", "cedar", "delta", "ember", "flint", "grove", "heron", "islet", "jetty"][Math.floor(i / 10 ** k) % 10];
  let approved = 0;
  for (let i = 0; i < 100; i++) {
    const text = `${word(i, 0)} ${word(i, 1)} ${i} records ${word(i, 1)} against ${word(i, 0)} ${i * 7}, then the ${word(i, 1)} column ${i * 3} drops below ${word(i, 0)} row ${i * 11}.`;
    if (look(text, { random: () => i / 100 }).status === "accepted") approved++;
  }
  assert.equal(approved, 100);
  assert.equal(rows("approve") - before[0], 1);
  for (let i = 0; i < 5; i++) look("I cannot help with that request about the items, and there is nothing else to add here.");
  assert.equal(rows("reject") - before[1], 5);
  const kept = db.prepare("SELECT stages_json FROM emergent_quality_history WHERE decision = 'approve' ORDER BY created_at DESC LIMIT 1").get();
  assert.equal(JSON.parse(kept.stages_json).sampledOneIn, 100);
});
