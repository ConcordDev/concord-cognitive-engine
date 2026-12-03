// CC-PL-15 pins: lens findings become planner tickets.
// The code-quality and dx-platform inputs are produced by the REAL lens handlers
// (captured from their register functions), so a shape change there breaks these
// pins. The OSV and review-comment inputs are fixtures copying the exact shapes
// repos.js emits (security-scan's dependabot rows, pull-comment rows); the OSV
// network call itself is not made here.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import registerCodeQuality from "../../domains/code-quality.js";
import registerDx from "../../domains/dx-platform.js";
import { ticketsFromSources, SOURCES } from "../../lib/concord-code/planner-sources.js";
import { groupTickets } from "../../lib/concord-code/grouping.js";
import { MAX_TICKETS } from "../../lib/concord-code/planner.js";

const handlers = {};
const reg = (domain, name, fn) => { handlers[`${domain}.${name}`] = fn; };
registerCodeQuality(reg);
registerDx(reg);
const ctx = { actor: { userId: "u-sources" }, userId: "u-sources" };
const REPO = { id: "repo1", files: [{ path: "lib/cart.js" }, { path: "lib/tax.js" }, { path: "package.json" }] };

async function analyze(files) {
  const r = await handlers["code-quality.analyze"](ctx, null, { files });
  assert.equal(r.ok, true);
  return r.result;
}
const OSV_ROW = { kind: "dependency", package: "lodash", version: "4.17.15", severity: "high", summary: "Prototype Pollution in lodash", fixedIn: "4.17.21", osvId: "GHSA-p6mc-m468-83gw" };

describe("planner sources (CC-PL-15)", () => {
  test("a code-quality finding becomes a ticket with source code-quality, its file, line and fix hint", async () => {
    const codeQuality = await analyze([{ path: "lib/cart.js", content: "var x = 1;\nif (x == 2) { x = 3; }\n" }]);
    const r = ticketsFromSources({ codeQuality }, { repo: REPO });
    assert.equal(r.ok, true);
    const loose = r.tickets.find((t) => t.key.endsWith(":loose-equality"));
    assert.ok(loose, JSON.stringify(r.tickets.map((t) => t.key)));
    assert.equal(loose.source, "code-quality");
    assert.deepEqual(loose.suspected_area, ["lib/cart.js"]);
    assert.match(loose.repro_steps[0], /^lib\/cart\.js line 2:/);
    assert.equal(loose.severity, "medium");
    assert.equal(loose.root_cause_group, "code-quality-loose-equality");
    assert.equal(loose.status, "OPEN");
  });

  test("an OSV advisory becomes a STRONG security ticket that needs human review and keeps the advisory", () => {
    const r = ticketsFromSources({ securityScan: { dependabot: [OSV_ROW], codeScanning: [] } }, { repo: REPO });
    const [t] = r.tickets;
    assert.equal(t.source, "osv");
    assert.equal(t.tier, "STRONG");
    assert.equal(t.tier_reason, "tag:security");
    assert.ok(t.tags.includes("security"));
    assert.equal(t.needs_human_review, true);
    assert.equal(t.severity, "high");
    assert.deepEqual(t.advisory, { id: "GHSA-p6mc-m468-83gw", package: "lodash", version: "4.17.15", fixedIn: "4.17.21", source: "osv.dev" });
    assert.match(t.expected, /lodash at 4\.17\.21 or later/);
  });

  test("dx-platform reviewDiff findings become tickets; an eval detector is a security ticket", async () => {
    const diff = "diff --git a/lib/cart.js b/lib/cart.js\n--- a/lib/cart.js\n+++ b/lib/cart.js\n@@ -1,1 +1,2 @@\n x\n+eval(userInput);\n";
    const rv = await handlers["dx-platform.reviewDiff"](ctx, null, { diff });
    assert.equal(rv.ok, true);
    const r = ticketsFromSources({ dxReview: rv.result }, { repo: REPO });
    const t = r.tickets.find((x) => x.source === "dx-review");
    assert.ok(t);
    assert.deepEqual(t.suspected_area, ["lib/cart.js"]);
    assert.equal(t.severity, "high");
    assert.equal(t.tier, "STRONG");
    assert.match(t.repro_steps[0], /eval\(userInput\)/);
  });

  test("review comments on a line become tickets; a comment not on a line is dropped with its reason", () => {
    const comments = [
      { id: "cmt_1", pullId: "pr_7", body: "This rounds tax before summing.", path: "lib/tax.js", line: 12 },
      { id: "cmt_2", pullId: "pr_7", body: "LGTM overall" },
    ];
    const r = ticketsFromSources({ pullComments: comments }, { repo: REPO });
    assert.equal(r.tickets.length, 1);
    assert.equal(r.tickets[0].source, "pr-review");
    assert.match(r.tickets[0].title, /lib\/tax\.js:12/);
    assert.deepEqual(r.dropped, [{ source: "pr-review", key: "cmt:cmt_2", reason: "comment_not_on_a_line" }]);
  });

  test("nothing is cut silently: info findings, unknown files, duplicates and overflow are listed in dropped", async () => {
    const codeQuality = await analyze([{ path: "lib/ghost.js", content: "if (a == b) {}\n" }]);
    const r = ticketsFromSources({ codeQuality, securityScan: { dependabot: [OSV_ROW, OSV_ROW], codeScanning: [] } }, { repo: REPO });
    assert.ok(r.dropped.some((d) => d.reason === "unknown_area" && d.paths[0] === "lib/ghost.js"));
    assert.ok(r.dropped.some((d) => d.reason === "duplicate" && d.source === "osv"));
    const many = Array.from({ length: MAX_TICKETS + 3 }, (_, i) => ({ ...OSV_ROW, package: `p${i}` }));
    const over = ticketsFromSources({ securityScan: { dependabot: many } }, { repo: REPO });
    assert.equal(over.tickets.length, MAX_TICKETS);
    assert.equal(over.dropped.filter((d) => d.reason === "over_ticket_cap").length, 3);
    const info = ticketsFromSources({ codeQuality: { files: [{ file: "lib/cart.js", findings: [{ rule: "todo-marker", severity: "info", line: 1, message: "TODO" }] }] } }, { repo: REPO });
    assert.equal(info.ok, false);
    assert.equal(info.reason, "no_findings");
    assert.deepEqual(info.dropped.map((d) => d.reason), ["below_floor"]);
  });

  test("ids are stable for the same finding, and same-rule findings land in one batch", async () => {
    const codeQuality = await analyze([
      { path: "lib/cart.js", content: "if (a == b) {}\n" },
      { path: "lib/tax.js", content: "if (c == d) {}\n" },
    ]);
    const a = ticketsFromSources({ codeQuality }, { repo: REPO });
    const b = ticketsFromSources({ codeQuality }, { repo: REPO });
    assert.deepEqual(a.tickets.map((t) => t.id), b.tickets.map((t) => t.id));
    const loose = a.tickets.filter((t) => t.key.endsWith(":loose-equality"));
    assert.equal(loose.length, 2);
    const groups = groupTickets(loose);
    assert.equal(groups.length, 1, "one fix pattern, one batch");
    assert.deepEqual(SOURCES, ["code-quality", "osv", "repos-code-scan", "pr-review", "dx-review"]);
  });
});
