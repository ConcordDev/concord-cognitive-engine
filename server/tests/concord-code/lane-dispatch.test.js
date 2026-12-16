// What the lane runtime starts: a code_ticket run WITH a plan (read the ticket's
// files, then propose the fix), only for Concord-project tickets, and under the
// owner preview only for the owner. No model is called here.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ccDb } from "./_db.js";
import { openTicket } from "../../lib/concord-code/ledger.js";
import { createRun, listSteps } from "../../lib/cockpit/run-store.js";
import { laneTick, SURFACE } from "../../lib/concord-code/lanes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const ON = { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_LANES: "1" };
const T0 = 1_800_000_000;
async function db() {
  const d = await ccDb();
  (await import(path.join(here, "..", "..", "migrations", "501_cockpit_runs.js"))).up(d);
  return d;
}
const open = (d, id, over = {}, user = "u1") => assert.equal(openTicket(d, { userId: user, ticket: { id, title: `fix ${id}`, repo_kind: "concord", repo_id: "P1", suspected_area: ["src/total.js"], tier: "CHEAP", ...over } }).ok, true);
const runsOf = (d) => d.prepare("SELECT id, user_id, status, lens_context FROM cockpit_runs WHERE surface = ?").all(SURFACE);

describe("lane dispatch", () => {
  test("a lane run starts with its plan: read the ticket's files, then propose the fix", async () => {
    const d = await db();
    open(d, "T1", { suspected_area: ["src/total.js", ".env", "src/cart.js"] });
    const out = laneTick(d, { createRun, env: ON, now: T0 });
    assert.equal(out.started.length, 1, JSON.stringify(out));
    const steps = listSteps(d, out.started[0].runId);
    assert.deepEqual(steps.map((s) => [s.tool, s.required]), [["read_file", true], ["propose_patch", true]]);
    assert.deepEqual(steps[0].args, { paths: ["src/total.js", "src/cart.js"] }, "denied paths never reach the plan");
    assert.equal(steps[1].args, null, "the fix is written by the lane, not planned in advance");
    assert.deepEqual(steps[1].dependsOn, [steps[0].id]);
  });

  test("a GitHub ticket, or one with no readable files, gets no run and no claim", async () => {
    const d = await db();
    open(d, "G1", { repo_kind: "github", repo_id: "acme/shop@main" });
    open(d, "E1", { suspected_area: [".env"] });
    const out = laneTick(d, { createRun, env: ON, now: T0 });
    assert.deepEqual(out.started, []);
    assert.deepEqual(out.queued.map((q) => [q.ticketId, q.reason]).sort(), [["E1", "no_files"], ["G1", "concord_projects_only"]]);
    assert.equal(d.prepare("SELECT COUNT(*) n FROM cc_claims").get().n, 0);
    assert.deepEqual(runsOf(d).map((r) => r.status), ["cancelled"], "the run made for a ticket with no files is cancelled, not left to finish empty");
  });

  test("the owner preview runs lanes for the owner's tickets only", async () => {
    const d = await db();
    open(d, "T1", {}, "owner");
    open(d, "T2", {}, "someone");
    assert.equal(laneTick(d, { createRun, env: {}, now: T0 }).skipped, "disabled");
    const out = laneTick(d, { createRun, env: { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: "owner" }, now: T0 });
    assert.deepEqual(out.started.map((s) => s.ticketId), ["T1"]);
    assert.deepEqual(runsOf(d).map((r) => r.user_id), ["owner"]);
  });
});
