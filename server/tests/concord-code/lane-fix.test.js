// A lane writes a fix: real cockpit engine, real executor and verifier, real tier
// gate, real code-lens workspace. The brain is a fake that answers like a model
// would; nothing calls a real model or runs member code. What this pins:
//   - the lane sees the ticket's whole files and proposes a fix through propose_patch;
//   - the fix is held on the ticket (FIXED_PENDING_VERIFY), the project is not changed,
//     and nothing here makes a ticket VERIFIED (only a device receipt does);
//   - "no patch" is recorded with the lane's reason, retried once with that reason fed back,
//     then the ticket goes to a person with the reason; nothing loops;
//   - a lane that never answers usefully fails its run instead of waiting for a person.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ccDb } from "./_db.js";
import { openTicket, getTicket, listEvents } from "../../lib/concord-code/ledger.js";
import { createRun, getRun } from "../../lib/cockpit/run-store.js";
import { driveRun } from "../../lib/cockpit/engine.js";
import { makeExec } from "../../lib/cockpit/executor.js";
import { verifyStep } from "../../lib/cockpit/verifier.js";
import { getToolSpec } from "../../lib/cockpit/tool-spec.js";
import { buildToolMenu } from "../../lib/cockpit/tool-menu.js";
import { tierGateForRun } from "../../lib/concord-code/tier-policy.js";
import { laneTick } from "../../lib/concord-code/lanes.js";
import { runLaneTool } from "../../lib/concord-code/lane-tools.js";
import registerCodeActions from "../../domains/code.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ON = { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_LANES: "1" };
const BUGGY = "export const total = (xs) => xs.reduce((s, x) => s + x.price, 0);\n";
const FIXED = "export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";

const ACTIONS = new Map();
registerCodeActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
const code = (name, params, user = "u1") => {
  const r = ACTIONS.get(`code.${name}`)({ actor: { userId: user } }, { id: null, data: {}, meta: {} }, params);
  assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
  return r.result;
};
const saved = (pid, p, user = "u1") => globalThis._concordSTATE.codeLens.files.get(user).get(pid).get(p)?.content;

let savedState;
before(() => { savedState = globalThis._concordSTATE; globalThis._concordSTATE = { dtus: new Map() }; });
after(() => { globalThis._concordSTATE = savedState; });

let n = 0;
async function world({ tier = "CHEAP" } = {}) {
  const d = await ccDb();
  (await import(path.join(here, "..", "..", "migrations", "501_cockpit_runs.js"))).up(d);
  const pid = code("projects-create", { name: `shop-${++n}` }).project.id;
  code("files-write", { projectId: pid, path: "src/total.js", content: BUGGY });
  code("files-write", { projectId: pid, path: "src/total.pin.test.js", content: "test('qty', () => {});\n" });
  code("git-stage", { projectId: pid });
  code("git-commit", { projectId: pid, message: "start" });
  const tid = `T-${n}`;
  assert.equal(openTicket(d, { userId: "u1", ticket: { id: tid, title: "Total ignores qty", repro: "qty 3 shows the price once", repo_kind: "concord", repo_id: pid, suspected_area: ["src/total.js"], tier } }).ok, true);
  return { d, pid, tid };
}

/** A fake brain: answers from a list (the last one repeats) and records what it was asked. */
function brain(...answers) {
  const calls = [];
  const chat = async ({ slot, messages }) => {
    calls.push({ slot, user: messages.at(-1).content });
    return { ok: true, text: answers[Math.min(calls.length - 1, answers.length - 1)], tokensIn: 10, tokensOut: 10 };
  };
  return { chat, calls };
}

/** One pump pass the way server.js wires it: lane tick, then drive each started run to rest. */
async function pump(d, chat, now) {
  const t = laneTick(d, { createRun, env: ON, now });
  for (const s of t.started) {
    const run = getRun(d, s.runId);
    const deps = {
      exec: makeExec({ db: d, userId: run.userId, sessionId: null, runMacro: async () => ({ ok: false }), lensActions: new Map(), surface: run.surface, runId: run.id }),
      lensActions: new Map(), verify: verifyStep, tierGate: tierGateForRun(run), sleep: async () => {}, lane: { brainChat: chat },
    };
    await driveRun({ db: d, runId: run.id, owner: "test", deps, maxTicks: 30 });
  }
  laneTick(d, { createRun: () => ({ ok: false, reason: "not_now" }), env: ON, now: now + 1 }); // reconcile only
  return t;
}
const runStatuses = (d) => d.prepare("SELECT status, status_reason FROM cockpit_runs ORDER BY created_at, rowid").all();

describe("a lane writes the fix", () => {
  test("it reads the whole file, proposes the fix, and the ticket is fixed-pending-verify with the fix held on the ticket", async () => {
    const { d, pid, tid } = await world();
    const b = brain(JSON.stringify({ path: "src/total.js", content: FIXED, reason: "multiply by qty" }));
    await pump(d, b.chat, 1_800_000_000);
    assert.equal(b.calls.length, 1);
    assert.equal(b.calls[0].slot, "utility", "a CHEAP ticket is written by the utility brain");
    assert.ok(b.calls[0].user.includes(BUGGY), "the lane saw the whole file");
    assert.ok(b.calls[0].user.includes("qty 3 shows the price once"));
    assert.deepEqual(runStatuses(d).map((r) => r.status), ["done"]);
    const t = getTicket(d, tid, "u1");
    assert.equal(t.status, "FIXED_PENDING_VERIFY");
    const lp = listEvents(d, tid, "u1").filter((e) => e.kind === "lane_patch").map((e) => e.data.lane_patch);
    assert.equal(lp.length, 1);
    assert.equal(lp[0].path, "src/total.js");
    assert.equal(lp[0].content, FIXED);
    assert.equal(saved(pid, "src/total.js"), BUGGY, "the project is not changed until the member takes the fix");
    assert.ok(!listEvents(d, tid, "u1").some((e) => e.kind === "receipt" || e.data?.status === "VERIFIED"), "a lane never verifies");
  });

  test("no patch: retried once with its reason fed back, then an honest no-patch for a person; never again on its own", async () => {
    const { d, tid } = await world();
    const b = brain(JSON.stringify({ no_patch: "the qty field is not in the data I can see" }), JSON.stringify({ no_patch: "still no qty field anywhere" }));
    let now = 1_800_000_000;
    for (let i = 0; i < 6; i++) { await pump(d, b.chat, now); now += 10; }
    assert.equal(b.calls.length, 2, "the first try and one retry; nothing after");
    assert.deepEqual(b.calls.map((c) => c.slot), ["utility", "utility"], "the retry is at the same tier");
    assert.doesNotMatch(b.calls[0].user, /earlier attempt/);
    assert.match(b.calls[1].user, /An earlier attempt on this ticket gave no patch\. It said:\n- the qty field is not in the data I can see/);
    const fails = listEvents(d, tid, "u1").filter((e) => e.kind === "failure").map((e) => e.data);
    assert.deepEqual(fails.map((f) => f.lane_said), ["the qty field is not in the data I can see", "still no qty field anywhere"]);
    const t = getTicket(d, tid, "u1");
    assert.equal(t.status, "NEEDS_HUMAN");
    const last = listEvents(d, tid, "u1").filter((e) => e.kind === "status").at(-1).data;
    assert.deepEqual(last.no_patch, { reason: "still no qty field anywhere", tries: 2 });
    assert.equal(d.prepare("SELECT COUNT(*) AS n FROM cc_claims").get().n, 0, "no claim left behind");
    assert.equal(runStatuses(d).length, 2, "two runs, no more");
  });

  test("a ticket naming no file in the project stops at once with that reason; it is not re-dispatched every tick", async () => {
    const d = await ccDb();
    (await import(path.join(here, "..", "..", "migrations", "501_cockpit_runs.js"))).up(d);
    const pid = code("projects-create", { name: `empty-${++n}` }).project.id;
    assert.equal(openTicket(d, { userId: "u1", ticket: { id: "E-1", title: "Something", repo_kind: "concord", repo_id: pid, suspected_area: [], tier: "CHEAP" } }).ok, true);
    const b = brain("{}");
    for (let i = 0; i < 4; i++) await pump(d, b.chat, 1_800_000_000 + i * 10);
    assert.equal(b.calls.length, 0);
    assert.equal(getTicket(d, "E-1", "u1").status, "NEEDS_HUMAN");
    assert.equal(listEvents(d, "E-1", "u1").filter((e) => e.kind === "status").at(-1).data.no_patch.reason, "The ticket names no file in the project for a lane to read.");
    assert.ok(runStatuses(d).length <= 1, `runs: ${runStatuses(d).length}`);
  });

  test("a plan that cannot be saved is counted, so it ends with a person instead of making a run every tick", async () => {
    const { d, tid } = await world();
    // A cockpit_steps table that refuses every insert stands in for a plan that will not save.
    d.exec("CREATE TRIGGER no_steps BEFORE INSERT ON cockpit_steps BEGIN SELECT RAISE(ABORT, 'nope'); END;");
    for (let i = 0; i < 12; i++) laneTick(d, { createRun, env: ON, now: 1_800_000_000 + i * 10 });
    assert.equal(getTicket(d, tid, "u1").status, "NEEDS_HUMAN");
    assert.equal(listEvents(d, tid, "u1").filter((e) => e.kind === "failure" && e.data.run_reason === "plan_not_saved").length, 6, "two at each tier, then a person");
    assert.equal(runStatuses(d).length, 6, "no run after the ticket reached a person");
  });

  test("answers it cannot use are re-asked; a lane that never answers usefully fails its run, it does not wait for a person", async () => {
    const { d, tid } = await world();
    const b = brain("Sure, here is the fix: multiply by qty.");
    await pump(d, b.chat, 1_800_000_000);
    assert.ok(b.calls.length >= 2, "the lane is asked again");
    assert.match(b.calls[1].user, /could not be used: The answer was not one JSON object/);
    const [run] = runStatuses(d);
    assert.equal(run.status, "failed", JSON.stringify(run));
    assert.ok(listEvents(d, tid, "u1").some((e) => e.kind === "failure" && e.data.run_status === "failed"));
    assert.equal(getTicket(d, tid, "u1").status, "OPEN");
  });

  test("a fix to a file it was not shown is refused and re-asked", async () => {
    const { d, tid } = await world();
    const b = brain(JSON.stringify({ path: "src/other.js", content: "x" }), JSON.stringify({ path: "src/total.js", content: FIXED }));
    await pump(d, b.chat, 1_800_000_000);
    assert.match(b.calls[1].user, /src\/other\.js, which is not one of the files shown/);
    assert.equal(getTicket(d, tid, "u1").status, "FIXED_PENDING_VERIFY");
  });
});

describe("the lane tools", () => {
  test("they exist only for code_ticket runs, and the lane menu is only them", async () => {
    assert.equal(getToolSpec("read_file"), null);
    assert.equal(getToolSpec("propose_patch", { surface: "chat" }), null);
    assert.equal(getToolSpec("propose_patch", { surface: "code_ticket" }).risk, "compute");
    const { menu } = await buildToolMenu({ goal: "Write the fix", declaredTool: "propose_patch", profile: "local-2b", surface: "code_ticket" });
    assert.deepEqual(menu.map((m) => m.id), ["propose_patch", "read_file", "search_repo"]);
  });

  test("they read and propose only inside the run's own ticket project, and refuse what is off limits", async () => {
    const { d, pid } = await world();
    const run = createRun(d, { userId: "u1", surface: "code_ticket", goal: "fix", lensContext: JSON.stringify({ ccTicketId: `T-${n}`, tier: "CHEAP" }) }).run;
    const t = (tool, params, user = "u1") => runLaneTool(d, { userId: user, runId: run.id, tool, params });
    assert.equal(t("read_file", { paths: ["src/total.js"] }).result.files[0].content, BUGGY);
    assert.equal(t("read_file", { paths: [".env"] }).error, "path_denied");
    assert.equal(t("read_file", { paths: ["src/total.js"] }, "u2").error, "not_a_lane_run");
    assert.deepEqual(t("search_repo", { query: "x.price" }).result.hits.map((h) => h.path), ["src/total.js"]);
    assert.equal(t("propose_patch", { path: "src/new.js", content: "x" }).error, "file_not_in_project");
    assert.equal(t("propose_patch", { path: "src/total.js", content: BUGGY }).error, "no_change");
    assert.equal(t("propose_patch", { path: "src/total.js", content: FIXED }).ok, true);
    assert.equal(saved(pid, "src/total.js"), BUGGY);
    const other = createRun(d, { userId: "u1", surface: "chat", goal: "x" }).run;
    assert.equal(runLaneTool(d, { userId: "u1", runId: other.id, tool: "read_file", params: { paths: ["src/total.js"] } }).error, "not_a_lane_run");
  });
});
