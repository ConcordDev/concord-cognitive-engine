// One idea, whole business (wild sweep F3). Fixtures are TEST ideas; the
// design step runs the real deterministic ConKay families (no model), and
// the other apps are injected calls that record exactly what the line
// asked them to do — print waits for the press, launch stays a draft.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as m518 } from "../migrations/518_conkay_builds.js";
import { up as m557, down as m557down } from "../migrations/557_conkay_idea_line.js";
import { prepareIdea, startIdeaLine, getIdeaLine, listIdeaLines, pressIdeaStep, undoIdeaStep, printChoices } from "../lib/handoff/idea-line.js";
import { askFirst } from "../lib/ask-first.js";
import { stepById } from "../lib/handoff/steps.js";

const PASS_IDEA = "TEST steel I-beam 200 mm deep, 100 mm flange width, 8 mm flange thickness, 5 mm web thickness, span 4 m, carrying 10 kN at midspan";
const FAIL_IDEA = "TEST steel I-beam 100 mm deep, 50 mm flange width, 3 mm flange thickness, 2 mm web thickness, span 6 m, carrying 100 kN at midspan";

function setup() {
  const db = new Database(":memory:");
  m518(db); m557(db);
  const calls = [];
  const call = async (domain, action, input) => {
    calls.push({ domain, action, input });
    if (domain === "printers" && action === "list") return { printers: [{ id: "pr1", name: "TEST printer", reachable: true, materials: ["PLA"] }] };
    if (domain === "printers" && action === "parts") return { parts: [], design: "TEST beam", ready: true };
    if (domain === "printers" && action === "print") return { job: { id: "job1", printer: "TEST printer", part: input.part, material: input.material, state: "waiting" } };
    if (domain === "studio" && action === "compose") return { project: { id: "proj1", name: input.title, bpm: 82, key: "C" } };
    if (domain === "studio" && action === "project-delete") return { deleted: input.id };
    if (domain === "marketing" && action === "board-campaign-create") return { campaign: { id: "cmp1", stage: "draft", pieces: [] } };
    if (domain === "marketing" && action === "board-piece-save") return { campaign: { id: input.campaignId, stage: "draft", pieces: [{ title: input.title }] } };
    if (domain === "marketing" && action === "board-campaign-delete") return { deleted: input.campaignId };
    throw Object.assign(new Error("That app isn't available right now."), { refusal: { ok: false, error: "app_unavailable", message: "That app isn't available right now." } });
  };
  const pack = async () => ({ ok: true, files: [
    { name: "beam.stl", data: Buffer.from("solid TEST beam\nendsolid\n") },
    { name: "notes.txt", data: Buffer.from("TEST notes") },
  ] });
  return { db, calls, deps: { call, pack } };
}

test("migration 557 up/down/up, 557 was free after 556", () => {
  const db = new Database(":memory:");
  m557(db);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='conkay_idea_lines'").get());
  m557down(db);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='conkay_idea_lines'").get(), undefined);
  m557(db);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='idx_idea_lines_idem'").get());
});

test("prepare shows the steps before doing anything and writes nothing", () => {
  const { db } = setup();
  const r = prepareIdea({ idea: "I want to make a phone stand" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.steps.map((s) => s.id), ["design", "print", "music", "launch"]);
  assert.equal(r.steps.find((s) => s.id === "print").ask, true);
  assert.match(JSON.stringify(r.steps), /Nothing is sent/);
  assert.doesNotMatch(JSON.stringify(r.steps), /sell|checkout|price/i);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM conkay_idea_lines").get().n, 0);
  assert.equal(prepareIdea({ idea: "x" }).ok, false);
});

test("print is ask-first for an agent, by both names", () => {
  assert.ok(askFirst("printers", "print"));
  assert.ok(askFirst("conkay_design", "idea-print"));
  assert.ok(askFirst("conkay_design", "idea-start"));
});

test("a failed design stops the line and says why; later steps never run", async () => {
  const { db, calls, deps } = setup();
  const r = await startIdeaLine(db, { userId: "u1", idea: FAIL_IDEA, deps });
  assert.equal(r.ok, true);
  assert.equal(r.line.status, "stopped_failed");
  const design = r.line.steps.find((s) => s.id === "design");
  assert.equal(design.state, "stopped");
  assert.match(design.message, /failed the checks we ran/);
  assert.ok(r.line.buildId);
  const press = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print", input: { how: "download" }, deps });
  assert.equal(press.ok, false);
  assert.equal(calls.length, 0);
});

test("passing design: print waits for the press, download is real, music and launch draft follow", async () => {
  const { db, calls, deps } = setup();
  const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, idempotencyKey: "k1", deps });
  assert.equal(r.line.status, "at_print");
  assert.match(r.line.steps[0].message, /Passed the checks we ran/);
  // Nothing printed, composed or drafted before the person presses.
  assert.equal(calls.length, 0);
  // Double start with the same key is the same line.
  const again = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, idempotencyKey: "k1", deps });
  assert.equal(again.alreadyStarted, true);
  assert.equal(again.line.id, r.line.id);
  // Resume: a fresh read carries on at the print step.
  const resumed = getIdeaLine(db, { userId: "u1", lineId: r.line.id });
  assert.equal(resumed.line.currentStep, "print");
  // Another account cannot see or press it.
  assert.equal(getIdeaLine(db, { userId: "u2", lineId: r.line.id }).ok, false);
  assert.equal((await pressIdeaStep(db, { userId: "u2", lineId: r.line.id, step: "print", input: { how: "download" }, deps })).ok, false);

  const choices = await printChoices(db, { userId: "u1", lineId: r.line.id, deps });
  assert.equal(choices.printers[0].name, "TEST printer");
  assert.match(choices.downloadNote, /None of this design's parts are 3D printed/);

  const dl = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print", input: { how: "download" }, deps });
  assert.equal(dl.ok, true);
  assert.equal(dl.download.name, "beam.stl");
  assert.equal(Buffer.from(dl.download.base64, "base64").toString(), "solid TEST beam\nendsolid\n");
  assert.match(dl.line.steps[1].message, /Nothing was printed/);
  // Pressing again does not download or print twice.
  const twice = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print", input: { how: "download" }, deps });
  assert.equal(twice.alreadyDone, true);

  const music = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps });
  assert.equal(music.line.status, "at_launch");
  assert.equal(music.line.steps[2].record, "proj1");
  assert.match(music.line.steps[2].link, /studio/);

  const launch = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "launch", input: {}, deps });
  assert.equal(launch.line.status, "done");
  assert.match(launch.line.steps[3].message, /Nothing has been sent and nothing is published/);
  assert.equal(launch.line.steps[3].detail.sent, false);
  const create = calls.find((c) => c.action === "board-campaign-create");
  assert.equal(create.input.source.product, "conkay");
  assert.equal(create.input.source.id, r.line.buildId);
  const piece = calls.find((c) => c.action === "board-piece-save");
  assert.equal(piece.input.origin, "generated_draft");
  // No selling anywhere on the line.
  assert.doesNotMatch(JSON.stringify(launch.line), /checkout|coming soon/i);

  // Undo takes the launch draft back, then the music.
  const undo1 = await undoIdeaStep(db, { userId: "u1", lineId: r.line.id, deps });
  assert.match(undo1.said, /launch draft is gone/);
  assert.equal(undo1.line.currentStep, "launch");
  const music2 = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps });
  assert.equal(music2.alreadyDone, true);
});

test("print press sends to the person's printer and says it has not printed yet", async () => {
  const { db, calls, deps } = setup();
  const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
  const printed = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print",
    input: { printerId: "pr1", part: "TEST part", material: "PLA" }, deps });
  assert.equal(printed.ok, true);
  assert.match(printed.line.steps[1].message, /has not printed it yet/);
  assert.equal(calls.filter((c) => c.action === "print").length, 1);
  const undo = await undoIdeaStep(db, { userId: "u1", lineId: r.line.id, deps });
  assert.equal(undo.ok, false);
  assert.equal(undo.error, "cannot_undo_print");
});

test("one app unavailable keeps the rest and retry only takes that step", async () => {
  const { db, deps } = setup();
  let studioDown = true;
  const flaky = { ...deps, call: async (d, a, i) => {
    if (d === "studio" && studioDown) {throw Object.assign(new Error("That app isn't available right now."),
      { refusal: { ok: false, error: "app_unavailable", message: "That app isn't available right now." } });}
    return deps.call(d, a, i);
  } };
  const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps: flaky });
  await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print", input: { how: "download" }, deps: flaky });
  const down = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps: flaky });
  assert.equal(down.ok, true);
  assert.equal(down.unavailable, true);
  assert.equal(down.line.steps[1].state, "done"); // print kept
  assert.equal(down.line.steps[2].state, "unavailable");
  studioDown = false;
  const retry = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps: flaky });
  assert.equal(retry.line.steps[2].state, "done");
  assert.equal(listIdeaLines(db, { userId: "u1" }).lines.length, 1);
});

test("designer unavailable keeps the idea and retry designs it", async () => {
  const { db, deps } = setup();
  const down = { ...deps, build: async () => ({ ok: false, error: "no_model" }) };
  const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps: down });
  assert.equal(r.line.status, "design_unavailable");
  const retry = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "design", input: {}, deps });
  assert.equal(retry.line.status, "at_print");
});

test("Threads launch-draft step refuses an unchecked design", () => {
  const step = stepById("launch-draft");
  assert.ok(step);
  assert.match(step.stop({ report: { verdict: "unchecked" } }), /has not passed/);
  assert.equal(step.stop({ report: { verdict: "passes_checked" } }), null);
});

// ── Pass 2 (F3-AUDIT-1 defects 1–6) ─────────────────────────────────────

test("pass2 ask-first: idea-press and idea-undo classified, generic print refused", async () => {
  const { classifyLensActionRisk, BRIDGE_RISK } = await import("../lib/mcp-hermes-identity.js");
  assert.ok(askFirst("conkay_design", "idea-press"), "generic press is ask-first for Kay");
  assert.ok(askFirst("conkay_design", "idea-undo"), "undo is ask-first for Kay (handoff.undo parity)");
  assert.equal(classifyLensActionRisk("conkay_design", "idea-press"), BRIDGE_RISK.HIGH);
  assert.equal(classifyLensActionRisk("conkay_design", "idea-undo"), BRIDGE_RISK.HIGH);
  assert.equal(classifyLensActionRisk("conkay_design", "idea-print"), BRIDGE_RISK.HIGH);
  assert.equal(classifyLensActionRisk("printers", "print"), BRIDGE_RISK.HIGH);
  // Even a person-shaped call on the generic action cannot print: the
  // exact print press is its own action. Download via generic still works.
  const { db, calls, deps } = setup();
  const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
  const generic = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print",
    input: { printerId: "pr1", part: "TEST part", material: "PLA" }, deps, generic: true });
  assert.equal(generic.ok, false);
  assert.equal(generic.error, "use_idea_print");
  assert.equal(calls.filter((c) => c.action === "print").length, 0, "no print job from generic press");
  const dl = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print",
    input: { how: "download" }, deps, generic: true });
  assert.equal(dl.ok, true, "person download path unchanged");
});

test("pass2 design deleted or edited after passing: every later press rechecks and refuses named", async () => {
  // Deleted before print/download.
  {
    const { db, calls, deps } = setup();
    const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
    db.prepare("DELETE FROM conkay_builds WHERE id = ?").run(r.line.buildId);
    const print = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print",
      input: { printerId: "pr1", part: "TEST part", material: "PLA" }, deps });
    assert.equal(print.ok, false);
    assert.equal(print.error, "design_missing");
    assert.match(print.message, /no longer in your ConKay work/);
    const dl = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print",
      input: { how: "download" }, deps });
    assert.equal(dl.ok, false);
    assert.equal(dl.error, "design_missing");
    assert.equal(calls.length, 0, "nothing downstream ran for a deleted design");
    const choices = await printChoices(db, { userId: "u1", lineId: r.line.id, deps });
    assert.equal(choices.ok, false);
    assert.equal(choices.error, "design_missing");
  }
  // Edited into failing before music; edited into unchecked before launch.
  {
    const { db, calls, deps } = setup();
    const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
    await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print", input: { how: "download" }, deps });
    const row = db.prepare("SELECT report_json FROM conkay_builds WHERE id = ?").get(r.line.buildId);
    const report = JSON.parse(row.report_json);
    db.prepare("UPDATE conkay_builds SET report_json = ?, status = 'fails' WHERE id = ?")
      .run(JSON.stringify({ ...report, verdict: "fails", headline: "TEST edited: flange stress over the limit." }), r.line.buildId);
    const music = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps });
    assert.equal(music.ok, false);
    assert.equal(music.error, "design_no_longer_passes");
    assert.match(music.message, /changed since this line checked it/);
    assert.match(music.message, /flange stress over the limit/);
    assert.equal(calls.filter((c) => c.domain === "studio").length, 0);
    // Fix it back to passing and the same press works — refusal kept the step.
    db.prepare("UPDATE conkay_builds SET report_json = ?, status = 'passes_checked' WHERE id = ?")
      .run(JSON.stringify(report), r.line.buildId);
    const music2 = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps });
    assert.equal(music2.ok, true);
    db.prepare("UPDATE conkay_builds SET report_json = ?, status = 'unchecked' WHERE id = ?")
      .run(JSON.stringify({ ...report, verdict: "unchecked", headline: "TEST edited: nothing checked." }), r.line.buildId);
    const launch = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "launch", input: {}, deps });
    assert.equal(launch.ok, false);
    assert.equal(launch.error, "design_no_longer_passes");
    assert.match(launch.message, /not passed the checks we ran/);
    assert.equal(calls.filter((c) => c.domain === "marketing").length, 0);
  }
  // Blocking questions appearing after the pass also stop the press.
  {
    const { db, deps } = setup();
    const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
    const row = db.prepare("SELECT plan_json FROM conkay_builds WHERE id = ?").get(r.line.buildId);
    const plan = JSON.parse(row.plan_json);
    plan.questions = [{ blocking: true, text: "TEST: how much must it carry?" }];
    db.prepare("UPDATE conkay_builds SET plan_json = ? WHERE id = ?").run(JSON.stringify(plan), r.line.buildId);
    const dl = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print",
      input: { how: "download" }, deps });
    assert.equal(dl.ok, false);
    assert.equal(dl.error, "design_needs_answers");
    assert.match(dl.message, /how much must it carry/);
  }
});

test("pass2 undo after unavailable launch keeps the campaign link; retry makes one campaign total", async () => {
  const { db, deps } = setup();
  let pieceDown = true, creates = 0;
  const flaky = { ...deps, call: async (d, a, i) => {
    if (d === "marketing" && a === "board-campaign-create") creates += 1;
    if (d === "marketing" && a === "board-piece-save" && pieceDown) {
      throw Object.assign(new Error("That app isn't available right now."),
        { refusal: { ok: false, error: "app_unavailable", message: "That app isn't available right now." } });
    }
    return deps.call(d, a, i);
  } };
  const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps: flaky });
  await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print", input: { how: "download" }, deps: flaky });
  await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps: flaky });
  const down = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "launch", input: {}, deps: flaky });
  assert.equal(down.unavailable, true);
  assert.equal(down.line.steps[3].detail.campaignId, "cmp1", "kept campaign named on the step");
  const undo = await undoIdeaStep(db, { userId: "u1", lineId: r.line.id, deps: flaky });
  assert.equal(undo.ok, true);
  assert.match(undo.said, /campaign.*kept|kept.*campaign/i, "undo says the kept campaign stays linked");
  assert.equal(undo.line.steps[3].detail?.campaignId, "cmp1", "link preserved through undo");
  pieceDown = false;
  await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps: flaky });
  const launch = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "launch", input: {}, deps: flaky });
  assert.equal(launch.ok, true);
  assert.equal(creates, 1, "one campaign total — no orphan, no duplicate");
  assert.equal(launch.line.steps[3].record, "cmp1");
});

test("pass2 launch words say what really happened; Threads stop and piece-fail cleanup", async () => {
  // Download-only line: no "made by hand", the download is named.
  {
    const { db, calls, deps } = setup();
    const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
    await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print", input: { how: "download" }, deps });
    await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps });
    await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "launch", input: {}, deps });
    const body = calls.find((c) => c.action === "board-piece-save").input.body;
    assert.doesNotMatch(body, /made by hand/);
    assert.match(body, /downloaded/);
    assert.match(body, /beam\.stl/);
    assert.match(body, /designed and checked in ConKay/);
  }
  // Printed line: sent to the printer, not yet printed, never "made".
  {
    const { db, calls, deps } = setup();
    const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
    await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print",
      input: { printerId: "pr1", part: "TEST part", material: "PLA" }, deps });
    await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "music", input: {}, deps });
    await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "launch", input: {}, deps });
    const body = calls.find((c) => c.action === "board-piece-save").input.body;
    assert.doesNotMatch(body, /made by hand/);
    assert.match(body, /sent to TEST printer/);
  }
  // Threads step: blocking questions stop it; body claims no making;
  // a piece-save failure deletes the created campaign (no orphan).
  const step = stepById("launch-draft");
  assert.match(step.stop({ report: { verdict: "passes_checked" },
    plan: { questions: [{ blocking: true, text: "TEST carry?" }] } }), /answer/);
  const build = { id: "bld_t", report: { verdict: "passes_checked" },
    plan: { ir: { design: { name: "TEST beam" } }, questions: [] } };
  const seen = [];
  const okCall = async (d, a, i) => { seen.push({ d, a, i });
    return a === "board-campaign-create" ? { campaign: { id: "cmpT" } } : { campaign: { id: i.campaignId } }; };
  const made = await step.run(build, {}, { call: okCall });
  assert.equal(made.made, "marketing.campaign:cmpT");
  assert.doesNotMatch(seen.find((c) => c.a === "board-piece-save").i.body, /made by hand/);
  const seen2 = [];
  const failCall = async (d, a, i) => { seen2.push({ d, a, i });
    if (a === "board-campaign-create") return { campaign: { id: "cmpT2" } };
    if (a === "board-piece-save") {
      throw Object.assign(new Error("That app isn't available right now."),
        { refusal: { ok: false, error: "app_unavailable", message: "That app isn't available right now." } });
    }
    return { deleted: i.campaignId }; };
  await assert.rejects(() => step.run(build, {}, { call: failCall }), /isn't available/);
  assert.deepEqual(seen2.map((c) => c.a),
    ["board-campaign-create", "board-piece-save", "board-campaign-delete"],
    "piece failure cleans up the campaign it created");
});

test("pass2 idempotency fingerprint, migration 557 shape repair, dup idem rows", async () => {
  const { db, deps } = setup();
  const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, idempotencyKey: "k-dup", deps });
  const mismatch = await startIdeaLine(db, { userId: "u1", idea: FAIL_IDEA, idempotencyKey: "k-dup", deps });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error, "idempotency_key_reused");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM conkay_idea_lines").get().n, 1);
  const same = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, idempotencyKey: "k-dup", deps });
  assert.equal(same.alreadyStarted, true);
  assert.equal(same.line.id, r.line.id);

  // Partial table (missing columns incl. updated_at) repairs on ensure.
  const partial = new Database(":memory:");
  partial.exec("CREATE TABLE conkay_idea_lines (id TEXT PRIMARY KEY, user_id TEXT, idea TEXT)");
  partial.prepare("INSERT INTO conkay_idea_lines VALUES ('idea_p', 'u1', 'TEST partial')").run();
  const listed = listIdeaLines(partial, { userId: "u1" });
  assert.equal(listed.ok, true);
  assert.equal(listed.lines[0].idea, "TEST partial");
  const cols = new Set(partial.prepare("PRAGMA table_info(conkay_idea_lines)").all().map((c) => c.name));
  for (const c of ["status", "build_id", "steps_json", "history_json", "idempotency_key", "created_at", "updated_at", "claim_owner", "claim_until"]) {
    assert.ok(cols.has(c), `repaired column ${c}`);
  }
  assert.ok(partial.prepare("SELECT name FROM sqlite_master WHERE name='idx_idea_lines_idem'").get());

  // Duplicate idempotency rows pre-index: migration repairs, rows preserved.
  const dup = new Database(":memory:");
  dup.exec(`CREATE TABLE conkay_idea_lines (id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '',
    idea TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'at_design', build_id TEXT,
    steps_json TEXT NOT NULL DEFAULT '{}', history_json TEXT NOT NULL DEFAULT '[]',
    idempotency_key TEXT, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)`);
  const ins = dup.prepare("INSERT INTO conkay_idea_lines (id, user_id, idea, idempotency_key, created_at, updated_at) VALUES (?, 'u1', ?, 'same-key', ?, ?)");
  ins.run("idea_a", "TEST first", 100, 100);
  ins.run("idea_b", "TEST second", 200, 200);
  m557(dup); // must not throw UNIQUE
  m557(dup); // idempotent re-up
  const rows = dup.prepare("SELECT id, idempotency_key FROM conkay_idea_lines ORDER BY created_at").all();
  assert.equal(rows.length, 2, "both rows preserved");
  assert.equal(rows[0].idempotency_key, "same-key", "earliest keeps the key");
  assert.equal(rows[1].idempotency_key, null, "later duplicate key cleared, row kept");
  assert.ok(dup.prepare("SELECT name FROM sqlite_master WHERE name='idx_idea_lines_idem'").get());
});

test("pass2 cross-process: double print makes one job, double start one line, no raw throws", async () => {
  const { spawn } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "f3-pass2-"));
  const dbPath = join(dir, "test.db");
  try {
    const db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    m518(db); m557(db);
    db.exec("CREATE TABLE print_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, line_id TEXT)");
    const { deps } = setup();
    const started = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
    const lineId = started.line.id;
    db.close();
    const libUrl = new URL("../lib/handoff/idea-line.js", import.meta.url).href;
    const runChild = (script) => new Promise((resolve) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script],
        { cwd: new URL("..", import.meta.url).pathname });
      let out = "";
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      child.on("close", () => {
        const lines = out.trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } })
          .filter((x) => x && (x.ok !== undefined || x.threw));
        resolve(lines[0] || { ok: false, threw: out.slice(0, 300) });
      });
    });
    const pressScript = `
      import Database from "better-sqlite3";
      import { pressIdeaStep } from ${JSON.stringify(libUrl)};
      const db = new Database(${JSON.stringify(dbPath)});
      db.pragma("journal_mode = WAL"); db.pragma("busy_timeout = 5000");
      const call = async (domain, action, input) => {
        await new Promise((r) => setTimeout(r, 400));
        db.prepare("INSERT INTO print_jobs (line_id) VALUES (?)").run(${JSON.stringify(lineId)});
        return { job: { id: "job-x", printer: "TEST printer", part: input.part, material: input.material, state: "waiting" } };
      };
      try {
        const r = await pressIdeaStep(db, { userId: "u1", lineId: ${JSON.stringify(lineId)}, step: "print",
          input: { printerId: "pr1", part: "TEST part", material: "PLA" }, deps: { call } });
        console.log(JSON.stringify({ ok: r.ok, error: r.error || null, alreadyDone: !!r.alreadyDone }));
      } catch (e) { console.log(JSON.stringify({ ok: false, threw: String(e.code || e.message) })); }
      db.close();`;
    const presses = await Promise.all([runChild(pressScript), runChild(pressScript)]);
    assert.ok(presses.every((p) => !p.threw), `no raw throws: ${JSON.stringify(presses)}`);
    assert.equal(presses.filter((p) => p.ok && !p.alreadyDone).length, 1, "exactly one press printed");
    const check = new Database(dbPath, { readonly: true });
    assert.equal(check.prepare("SELECT COUNT(*) n FROM print_jobs").get().n, 1, "one print job across processes");
    check.close();

    const startScript = (idea) => `
      import Database from "better-sqlite3";
      import { startIdeaLine } from ${JSON.stringify(libUrl)};
      const db = new Database(${JSON.stringify(dbPath)});
      db.pragma("journal_mode = WAL"); db.pragma("busy_timeout = 5000");
      const build = async () => { await new Promise((r) => setTimeout(r, 400));
        return { ok: true, summary: "TEST", ir: { design: { name: "TEST beam" } },
          plan: { questions: [], assumptions: [], sources: [] },
          report: { verdict: "passes_checked", headline: "TEST passed" } }; };
      try {
        const r = await startIdeaLine(db, { userId: "u1", idea: ${JSON.stringify(idea)},
          idempotencyKey: "xproc-key", deps: { build } });
        console.log(JSON.stringify({ ok: r.ok, error: r.error || null,
          lineId: r.line?.id || null, alreadyStarted: !!r.alreadyStarted }));
      } catch (e) { console.log(JSON.stringify({ ok: false, threw: String(e.code || e.message) })); }
      db.close();`;
    const starts = await Promise.all([runChild(startScript(PASS_IDEA)), runChild(startScript(PASS_IDEA))]);
    assert.ok(starts.every((s) => s.ok && !s.threw), `double start resolves: ${JSON.stringify(starts)}`);
    assert.equal(new Set(starts.map((s) => s.lineId)).size, 1, "one line across processes");
    const mismatch = await runChild(startScript(FAIL_IDEA));
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.error, "idempotency_key_reused");
    const check2 = new Database(dbPath, { readonly: true });
    assert.equal(check2.prepare("SELECT COUNT(*) n FROM conkay_idea_lines WHERE idempotency_key='xproc-key'").get().n, 1);
    check2.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("pass2 print step carries its app link; choices name the actual download file", async () => {
  const { db, deps } = setup();
  const r = await startIdeaLine(db, { userId: "u1", idea: PASS_IDEA, deps });
  const choices = await printChoices(db, { userId: "u1", lineId: r.line.id, deps });
  assert.equal(choices.downloadFile?.name, "beam.stl", "button can name the real file/format");
  const printed = await pressIdeaStep(db, { userId: "u1", lineId: r.line.id, step: "print",
    input: { printerId: "pr1", part: "TEST part", material: "PLA" }, deps });
  assert.match(printed.line.steps[1].link, /view=make/);
  assert.match(printed.line.steps[1].link, new RegExp(r.line.buildId));
});
