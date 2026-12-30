// Family tree of inventions (wild sweep F2). Fixtures are TEST designs;
// every assertion reads real rows the actions wrote — sharing consent,
// lineage, credit records — never a mock of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as m518 } from "../migrations/518_conkay_builds.js";
import { up as m553 } from "../migrations/553_autonomy_runs.js";
import { up as m555 } from "../migrations/555_conkay_overnight.js";
import { up as m556, down as m556down } from "../migrations/556_conkay_family_tree.js";
import { saveBuild, loadBuild } from "../lib/conkay/build/index.js";
import {
  setBuildSharing, familySettings, listSharedBuilds, copyBuildVersion,
  familyTree, recordLineage, assertNoCycle, sharingOf, sharedDesignView,
  hasFamilyTables,
} from "../lib/conkay/build/family-tree.js";
import { startOvernightRun, stepOvernightRun, openOvernightWinner } from "../lib/conkay/build/overnight.js";
import { askFirst } from "../lib/ask-first.js";
import registerConkayDesignActions from "../domains/conkay-design.js";

const pine = { "white-pine": { label: "Eastern white pine", density: { value: "350 kg/m3", source: "OpenStax University Physics 1, Table 14.1" }, youngsModulus: { value: "8.5 GPa", source: "USDA Wood Handbook" }, poisson: { value: 0.33, source: "USDA Wood Handbook" }, yield: { value: "33 MPa", source: "USDA Wood Handbook (MOR)" } } };
const shelf = (name, height = "3/4 in") => ({ design: { id: "shelf", name }, materials: pine,
  nodes: [
    { id: "SHELF", kind: "Assembly", name: "wall shelf", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "3 ft", y: 0, z: 0 }], members: [{ id: "M1", i: "A", j: "B", part: "BOARD" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx"] }, { node: "B", fix: ["y", "z"] }], loadCases: [{ id: "books", udl: [{ member: "M1", w: [0, 0, "-24.3 lbf/ft"] }] }], factorOfSafety: { value: 2, basis: "the person" } } } },
    { id: "BOARD", kind: "Part", name: "board", material: "white-pine", position: { x: "1.5 ft", y: 0, z: 0 }, geometry: { shape: "box", length: "3 ft", width: "10 in", height } }],
  edges: [{ from: "SHELF", to: "BOARD", type: "CONTAINS" }] });

const report = (passed, failed) => ({
  verdict: failed ? "fails" : "passes_checked", headline: "TEST headline",
  checked: [
    ...Array.from({ length: passed }, (_, i) => ({ check: `TEST check ${i}`, pass: true })),
    ...Array.from({ length: failed }, (_, i) => ({ check: `TEST failing ${i}`, pass: false })),
  ],
});

function setup() {
  const db = new Database(":memory:");
  m518(db); m553(db); m555(db); m556(db);
  // Credit substrate shapes from migrations 008 / 032, minimal for the gate.
  db.exec(`
    CREATE TABLE royalty_lineage (
      id TEXT PRIMARY KEY, child_id TEXT NOT NULL, parent_id TEXT NOT NULL,
      generation INTEGER NOT NULL DEFAULT 1, creator_id TEXT NOT NULL,
      parent_creator TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(child_id, parent_id));
    CREATE TABLE user_consent (user_id TEXT, action TEXT, granted INTEGER, revoked_at TEXT);
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL);
    INSERT INTO users (id, username) VALUES ('u1','TEST-maker-one'), ('u2','TEST-maker-two'), ('u3','TEST-maker-three');
  `);
  const save = (ir, userId, rep = report(3, 0)) => saveBuild(db, {
    userId, brief: `TEST brief for ${ir.design.name}`, answers: [],
    result: { ok: true, summary: "s", ir, plan: { questions: [], assumptions: [], sources: [] }, report: rep },
  });
  return { db, save, rootId: save(shelf("TEST secret shelf"), "u1") };
}

const shareAllow = (db, buildId, userId = "u1") =>
  setBuildSharing(db, { userId, buildId, shared: true, allowVersions: true });

test("migration 556 up/down/up, 556 was free after 555", () => {
  const db = new Database(":memory:");
  m556(db);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='conkay_build_lineage'").get());
  m556down(db);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='conkay_build_lineage'").get(), undefined);
  m556(db);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='conkay_build_sharing'").get());
});

test("sharing defaults private + versions off; allow without share refused; only owner sets it", () => {
  const { db, rootId } = setup();
  assert.deepEqual(sharingOf(db, rootId), { shared: false, allowVersions: false, updatedAt: null });
  const early = setBuildSharing(db, { userId: "u1", buildId: rootId, allowVersions: true });
  assert.equal(early.ok, false);
  assert.equal(early.error, "share_first");
  assert.equal(setBuildSharing(db, { userId: "u2", buildId: rootId, shared: true }).error, "not_found",
    "someone else cannot share your design, and learns nothing");
  const on = shareAllow(db, rootId);
  assert.equal(on.ok, true);
  assert.equal(on.shared, true);
  assert.equal(on.allowVersions, true);
  const view = familySettings(db, { userId: "u2", buildId: rootId });
  assert.equal(view.ok, true);
  assert.equal(view.canCopy, true);
  assert.equal(view.owner, "TEST-maker-one");
});

test("no copy without permission: unshared reads as not found, shared-but-not-allowed refused by name, own design refused", () => {
  const { db, rootId } = setup();
  assert.equal(copyBuildVersion(db, { userId: "u2", buildId: rootId }).error, "not_found",
    "private design: no existence leak");
  setBuildSharing(db, { userId: "u1", buildId: rootId, shared: true, allowVersions: false });
  const refused = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  assert.equal(refused.ok, false);
  assert.equal(refused.error, "versions_not_allowed");
  assert.match(refused.message, /has not allowed/);
  shareAllow(db, rootId);
  assert.equal(copyBuildVersion(db, { userId: "u1", buildId: rootId }).error, "own_design");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_builds").get().n, 1, "no copy rows were made");
});

test("copy is the copier's own build, original byte-identical, credit recorded, no amounts anywhere", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  const before = JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(rootId));
  const copy = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  assert.equal(copy.ok, true, copy.message);
  assert.equal(copy.alreadyCopied, false);
  const child = loadBuild(db, copy.buildId, "u2");
  assert.ok(child, "copy loads in the copier's account");
  assert.equal(loadBuild(db, copy.buildId, "u1"), null, "and not in the original owner's");
  assert.match(child.plan.ir.design.name, /My version/);
  assert.ok(!child.plan.ir.design.name.includes("TEST secret shelf"),
    "copy name never embeds the parent name (privacy if the parent goes private)");
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(rootId)), before,
    "original row untouched");
  const lineage = db.prepare("SELECT * FROM conkay_build_lineage WHERE child_build_id = ?").get(copy.buildId);
  assert.equal(lineage.parent_build_id, rootId);
  assert.equal(lineage.source_kind, "manual_copy");
  assert.equal(lineage.copied_by, "u2");
  const credit = db.prepare("SELECT * FROM royalty_lineage WHERE child_id = ?").get(copy.buildId);
  assert.ok(credit, "registerCitation recorded the credit");
  assert.equal(credit.parent_id, rootId);
  assert.equal(credit.parent_creator, "u1");
  assert.equal(copy.credits.length, 1);
  assert.equal(copy.credits[0].ok, true);
  assert.doesNotMatch(JSON.stringify(copy), /amount|royalt|price|fee|payout/i,
    "credit only — no amounts in the copy result");
});

test("pressing twice makes one copy; explicit another takes the next slot; concurrent claim index holds", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  const first = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  const second = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  assert.equal(second.buildId, first.buildId);
  assert.equal(second.alreadyCopied, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_builds WHERE user_id = 'u2'").get().n, 1);
  const another = copyBuildVersion(db, { userId: "u2", buildId: rootId, another: true });
  assert.equal(another.ok, true);
  assert.notEqual(another.buildId, first.buildId);
  assert.equal(another.copySlot, 1);
  // The claim index itself: a racing insert for the same slot cannot land.
  assert.throws(() => db.prepare(`INSERT INTO conkay_build_lineage
    (child_build_id, parent_build_id, parent_owner_id, copied_by, source_kind, copy_slot, created_at)
    VALUES ('bld_racer', ?, 'u1', 'u2', 'manual_copy', 0, 1)`).run(rootId), /unique/i);
  const recorded = recordLineage(db, {
    childBuildId: "bld_racer2", parentBuildId: rootId, parentOwnerId: "u1",
    copiedBy: "u2", sourceKind: "manual_copy", copySlot: 0,
  });
  assert.equal(recorded.existing, true);
  assert.equal(recorded.childBuildId, first.buildId, "loser of the claim gets the one copy back");
});

test("multi-generation credit chain: grandchild credits parent and grandparent, generations counted", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  const child = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  shareAllow(db, child.buildId, "u2");
  const grandchild = copyBuildVersion(db, { userId: "u3", buildId: child.buildId });
  assert.equal(grandchild.ok, true, grandchild.message);
  assert.equal(grandchild.credits.length, 2);
  assert.ok(grandchild.credits.every((c) => c.ok), JSON.stringify(grandchild.credits));
  const rows = db.prepare("SELECT parent_id, generation, parent_creator FROM royalty_lineage WHERE child_id = ? ORDER BY generation").all(grandchild.buildId);
  assert.deepEqual(rows.map((r) => [r.parent_id, r.generation, r.parent_creator]),
    [[child.buildId, 1, "u2"], [rootId, 2, "u1"]]);
  const tree = familyTree(db, { userId: "u3", buildId: grandchild.buildId });
  assert.equal(tree.ancestors.length, 2);
  assert.equal(tree.creditLine.length, 2);
  assert.equal(tree.creditLine[1].owner, "TEST-maker-one");
});

test("private parent shows only 'a private design' — deep scan finds no name, owner, id, brief or metrics", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  const child = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  // Owner takes it private again after the copy exists.
  setBuildSharing(db, { userId: "u1", buildId: rootId, shared: false, allowVersions: false });
  const tree = familyTree(db, { userId: "u2", buildId: child.buildId });
  assert.equal(tree.ok, true);
  assert.equal(tree.ancestors.length, 1);
  assert.deepEqual(Object.keys(tree.ancestors[0]).sort(), ["depth", "key", "label", "private", "relation"],
    "exact minimal keys + positional non-leaking key (pass 2)");
  assert.equal(tree.ancestors[0].label, "a private design");
  assert.equal(tree.cameFrom.parentPrivate, true);
  assert.equal(tree.cameFrom.changes, null, "changes would leak the private parent's sizes");
  const blob = JSON.stringify(tree);
  for (const leak of ["TEST secret shelf", "TEST-maker-one", rootId, "TEST brief", "3/4 in"]) {
    assert.ok(!blob.includes(leak), `tree leaked: ${leak}`);
  }
  assert.equal(tree.privateAncestors, 1);
  assert.equal(familyTree(db, { userId: "u2", buildId: rootId }).error, "not_found",
    "direct tree read on a private design refuses without leaking");
  assert.equal(familySettings(db, { userId: "u2", buildId: rootId }).error, "not_found");
  // The owner still sees their own design in full.
  const ownTree = familyTree(db, { userId: "u1", buildId: rootId });
  assert.equal(ownTree.root.name, "TEST secret shelf");
  assert.equal(ownTree.descendants.length, 1);
  assert.equal(ownTree.descendants[0].private, true, "the copy is private to its owner too");
});

test("turning permission off later keeps existing copies and their credit; new copies stop", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  const child = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  setBuildSharing(db, { userId: "u1", buildId: rootId, shared: true, allowVersions: false });
  assert.ok(loadBuild(db, child.buildId, "u2"), "existing copy remains");
  assert.ok(db.prepare("SELECT * FROM royalty_lineage WHERE child_id = ?").get(child.buildId),
    "credit record remains");
  assert.ok(db.prepare("SELECT * FROM conkay_build_lineage WHERE child_build_id = ?").get(child.buildId),
    "lineage remains");
  assert.equal(copyBuildVersion(db, { userId: "u3", buildId: rootId }).error, "versions_not_allowed");
  const again = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  assert.equal(again.buildId, child.buildId, "the existing copier still reaches their version");
});

test("a design cannot become its own ancestor; corrupt cycles terminate the walk", () => {
  const { db, rootId, save } = setup();
  const otherId = save(shelf("TEST other shelf"), "u2");
  assert.equal(assertNoCycle(db, { childBuildId: rootId, parentBuildId: rootId }).error, "own_ancestor");
  const ok = recordLineage(db, {
    childBuildId: otherId, parentBuildId: rootId, parentOwnerId: "u1",
    copiedBy: "u2", sourceKind: "manual_copy", copySlot: 0,
  });
  assert.equal(ok.ok, true);
  assert.equal(assertNoCycle(db, { childBuildId: rootId, parentBuildId: otherId }).error, "own_ancestor",
    "root cannot be re-parented under its own descendant");
  // Corrupt the table by hand into a cycle: the tree walk must terminate.
  db.prepare(`INSERT INTO conkay_build_lineage
    (child_build_id, parent_build_id, parent_owner_id, copied_by, source_kind, copy_slot, created_at)
    VALUES (?, ?, 'u2', 'u1', 'manual_copy', 0, 1)`).run(rootId, otherId);
  const tree = familyTree(db, { userId: "u1", buildId: rootId });
  assert.equal(tree.ok, true);
  assert.equal(tree.ancestorsTruncated, true);
});

test("tree shows what changed and whether checks passed, from real records; not-checked says so", () => {
  const { db, rootId, save } = setup();
  shareAllow(db, rootId);
  const child = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  // The copier thickens the board in their copy (stored plan edit, as an
  // edit save would land it) and their report now has a failing check.
  const childRow = db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(child.buildId);
  const plan = JSON.parse(childRow.plan_json);
  plan.ir.nodes.find((n) => n.geometry?.height).geometry.height = "1 in"; // copy part ids are genericised (part-N)
  db.prepare("UPDATE conkay_builds SET plan_json = ?, report_json = ? WHERE id = ?")
    .run(JSON.stringify(plan), JSON.stringify(report(2, 1)), child.buildId);
  shareAllow(db, child.buildId, "u2");
  const tree = familyTree(db, { userId: "u1", buildId: rootId });
  assert.equal(tree.descendants.length, 1);
  const node = tree.descendants[0];
  assert.equal(node.private, false);
  assert.ok(node.changes.some((c) => /height/.test(c) && /3\/4 in/.test(c) && /1 in/.test(c)),
    `planChanges named the edit: ${JSON.stringify(node.changes)}`);
  assert.equal(node.checks.state, "some_failed");
  assert.match(node.checks.label, /passed 2 of 3 checks we ran/);
  assert.equal(tree.root.checks.state, "passed");
  const childTree = familyTree(db, { userId: "u2", buildId: child.buildId });
  assert.equal(childTree.ancestors[0].sourceKind, null,
    "parent node does not wear the child's derivation label");
  assert.equal(childTree.ancestors[0].changes, undefined,
    "edge changes shown once, under cameFrom, not duplicated on the parent");
  assert.ok(childTree.cameFrom.changes.some((c) => /height/.test(c)));
  const uncheckedId = save(shelf("TEST unchecked shelf"), "u1", { verdict: "planned", headline: "h", checked: [] });
  const unchecked = familyTree(db, { userId: "u1", buildId: uncheckedId });
  assert.equal(unchecked.root.checks.state, "not_checked");
  assert.equal(unchecked.empty, true, "no ancestors, no descendants: honest empty");
});

test("descendant caps truncate honestly with omitted counts", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  // Chain deeper than the depth cap, each generation shared+allowed.
  let parentId = rootId;
  const owners = ["u2", "u3", "u1", "u2", "u3", "u1", "u2", "u3"];
  for (const owner of owners) {
    const copy = copyBuildVersion(db, { userId: owner, buildId: parentId, another: true });
    assert.equal(copy.ok, true, copy.message);
    shareAllow(db, copy.buildId, owner);
    parentId = copy.buildId;
  }
  const tree = familyTree(db, { userId: "u1", buildId: rootId });
  assert.ok(tree.descendants.length <= 6, `depth cap held: ${tree.descendants.length}`);
  assert.ok(tree.omittedDescendants >= 1, "omitted generations are counted, not hidden");
  assert.equal(tree.descendantDepthCap, 6);
});

test("shared list shows only shared designs of others, with allow state and my copy", () => {
  const { db, rootId, save } = setup();
  const privateId = save(shelf("TEST private shelf"), "u3");
  setBuildSharing(db, { userId: "u1", buildId: rootId, shared: true, allowVersions: false });
  const list = listSharedBuilds(db, { userId: "u2" });
  assert.equal(list.shared.length, 1);
  assert.equal(list.shared[0].buildId, rootId);
  assert.equal(list.shared[0].allowVersions, false);
  assert.ok(!JSON.stringify(list).includes(privateId));
  assert.ok(!JSON.stringify(list).includes("TEST private shelf"));
  assert.equal(listSharedBuilds(db, { userId: "u1" }).shared.length, 0, "own shared design is not in the others list");
});

test("overnight winner opens with structured lineage; tree shows overnight derivation and changes", async () => {
  const { db, rootId } = setup();
  const started = startOvernightRun(db, {
    userId: "u1", buildId: rootId,
    input: { goal: "lighter", cap: 20, seed: 7, variables: [
      { id: "BOARD:geometry.height", min: "3 mm", max: "25 mm" },
      { id: "BOARD:geometry.width", min: "6 in", max: "12 in" }] },
    idempotencyKey: "k-f2-winner", startWorker: false,
  });
  assert.equal(started.ok, true, started.message);
  let view = null;
  for (let i = 0; i < 200 && view?.status !== "done"; i++) {
    view = await stepOvernightRun(db, started.run.id, { budgetMs: 60_000, ignoreIntensity: true });
  }
  assert.equal(view.status, "done");
  assert.ok(view.winners.length >= 1);
  const opened = await openOvernightWinner(db, { userId: "u1", runId: started.run.id, versionId: view.winners[0].versionId });
  assert.equal(opened.ok, true, opened.message);
  const lineage = db.prepare("SELECT * FROM conkay_build_lineage WHERE child_build_id = ?").get(opened.buildId);
  assert.ok(lineage, "structured lineage row landed with the winner");
  assert.equal(lineage.parent_build_id, rootId);
  assert.equal(lineage.source_kind, "overnight_winner");
  assert.equal(lineage.run_id, started.run.id);
  assert.equal(lineage.version_id, view.winners[0].versionId);
  const tree = familyTree(db, { userId: "u1", buildId: opened.buildId });
  assert.equal(tree.cameFrom.sourceKind, "overnight_winner");
  assert.equal(tree.cameFrom.overnightRunId, started.run.id);
  assert.ok(tree.cameFrom.changes.length >= 1, "what the overnight run changed is named");
  assert.equal(tree.ancestors[0].name, "TEST secret shelf");
  assert.equal(tree.root.checks.state, "passed");
  // Opening again returns the same build, still one lineage row.
  const again = await openOvernightWinner(db, { userId: "u1", runId: started.run.id, versionId: view.winners[0].versionId });
  assert.equal(again.buildId, opened.buildId);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_build_lineage WHERE source_kind = 'overnight_winner'").get().n, 1);
});

test("pre-F2 winner (opened_build_id only) derives lineage on first tree read", async () => {
  const { db, rootId } = setup();
  const started = startOvernightRun(db, {
    userId: "u1", buildId: rootId,
    input: { goal: "lighter", cap: 20, seed: 11, variables: [
      { id: "BOARD:geometry.height", min: "3 mm", max: "25 mm" }] },
    idempotencyKey: "k-f2-legacy", startWorker: false,
  });
  let view = null;
  for (let i = 0; i < 200 && view?.status !== "done"; i++) {
    view = await stepOvernightRun(db, started.run.id, { budgetMs: 60_000, ignoreIntensity: true });
  }
  const opened = await openOvernightWinner(db, { userId: "u1", runId: started.run.id, versionId: view.winners[0].versionId });
  db.prepare("DELETE FROM conkay_build_lineage WHERE child_build_id = ?").run(opened.buildId);
  const tree = familyTree(db, { userId: "u1", buildId: opened.buildId });
  assert.equal(tree.cameFrom.sourceKind, "overnight_winner", "derived from the version row that opened it");
  assert.ok(db.prepare("SELECT * FROM conkay_build_lineage WHERE child_build_id = ?").get(opened.buildId));
});

test("domain actions: same set for button and Kay, auth required, share+copy ask-first", async () => {
  const { db, rootId } = setup();
  const actions = new Map();
  registerConkayDesignActions((domain, name, fn) => actions.set(`${domain}.${name}`, fn));
  const ctx = (userId) => ({ db, actor: { userId } });
  for (const name of ["family-settings", "family-share", "family-shared-list", "family-copy", "family-tree"]) {
    assert.ok(actions.has(`conkay_design.${name}`), name);
  }
  assert.ok(askFirst("conkay_design", "family-share"), "Kay asks before publishing a design");
  assert.ok(askFirst("conkay_design", "family-copy"), "Kay asks before making a version in your account");
  const anon = await actions.get("conkay_design.family-tree")({ db, actor: { userId: "anon" } }, {}, { buildId: rootId });
  assert.equal(anon.error, "auth_required");
  const shared = await actions.get("conkay_design.family-share")(ctx("u1"), {}, { buildId: rootId, shared: true, allowVersions: true });
  assert.equal(shared.ok, true);
  const copied = await actions.get("conkay_design.family-copy")(ctx("u2"), {}, { buildId: rootId });
  assert.equal(copied.ok, true, JSON.stringify(copied));
  const tree = await actions.get("conkay_design.family-tree")(ctx("u2"), {}, { buildId: copied.result.buildId });
  assert.equal(tree.ok, true);
  assert.equal(tree.result.ancestors[0].name, "TEST secret shelf");
  const crossShare = await actions.get("conkay_design.family-share")(ctx("u2"), {}, { buildId: rootId, shared: false });
  assert.equal(crossShare.ok, false, "only the owner changes sharing");
});

// ── Pass 2 pins: every test below pins a defect F2-AUDIT-1 executed ──────

const insertBuild = (db, id, userId, ir, extra = {}) => {
  db.prepare(`INSERT INTO conkay_builds (id, user_id, brief, answers_json, plan_json, report_json, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    id, userId, extra.brief ?? "TEST brief", JSON.stringify(extra.answers ?? []),
    JSON.stringify(extra.plan ?? { ir, summary: extra.summary ?? "s", questions: [], assumptions: extra.assumptions ?? [], sources: [] }),
    JSON.stringify(extra.report ?? report(3, 0)), extra.status ?? "passes_checked");
  return id;
};
const insertLineage = (db, child, parent, copiedBy, slot = 0) => db.prepare(
  `INSERT INTO conkay_build_lineage (child_build_id, parent_build_id, parent_owner_id, copied_by, source_kind, copy_slot, created_at)
   VALUES (?, ?, ?, ?, 'manual_copy', ?, ?)`,
).run(child, parent, copiedBy, copiedBy, slot, Date.now());

test("pass2 copy allowlist: 7 planted secrets absent from child and grandchild rows/loads/API", () => {
  const { db } = setup();
  const secrets = ["SECRET-brief-7f1", "SECRET-answer-7f2", "SECRET-headline-7f3",
    "SECRET-assumption-7f4", "SECRET-design-id-7f5", "SECRET-node-name-7f6", "SECRET-owner-note-7f7"];
  const ir = shelf("TEST shared shelf");
  ir.design.id = secrets[4];
  ir.design.ownerNote = secrets[6];
  ir.nodes[1].name = secrets[5];
  ir.nodes[1].privateNote = secrets[6];
  insertBuild(db, "bld_secret_parent", "u1", ir, {
    brief: `client at ${secrets[0]}`, answers: [{ q: "budget", answer: secrets[1] }],
    summary: secrets[3], assumptions: [secrets[3]],
    report: { verdict: "passes_checked", headline: secrets[2], checked: [{ check: secrets[2], pass: true }] },
  });
  shareAllow(db, "bld_secret_parent");
  const parentBefore = JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id='bld_secret_parent'").get());
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_secret_parent" });
  assert.equal(child.ok, true, child.message);
  // Original goes private; child is reshared and copied by a third person.
  setBuildSharing(db, { userId: "u1", buildId: "bld_secret_parent", shared: false, allowVersions: false });
  shareAllow(db, child.buildId, "u2");
  const grandchild = copyBuildVersion(db, { userId: "u3", buildId: child.buildId });
  assert.equal(grandchild.ok, true, grandchild.message);
  for (const [id, owner] of [[child.buildId, "u2"], [grandchild.buildId, "u3"]]) {
    const rowBlob = JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(id));
    const loadBlob = JSON.stringify(loadBuild(db, id, owner));
    const treeBlob = JSON.stringify(familyTree(db, { userId: owner, buildId: id }));
    for (const secret of secrets) {
      assert.ok(!rowBlob.includes(secret), `${id} row leaked ${secret}`);
      assert.ok(!loadBlob.includes(secret), `${id} load leaked ${secret}`);
      assert.ok(!treeBlob.includes(secret), `${id} tree leaked ${secret}`);
    }
    const loaded = loadBuild(db, id, owner);
    assert.deepEqual(loaded.answers, [], "answers are never copied");
    assert.ok(!loaded.brief.includes("SECRET"), "brief is generic");
    assert.notEqual(loaded.plan.ir.design.id, secrets[4], "fresh design id");
    const board = loaded.plan.ir.nodes.find((n) => n.geometry?.height);
    assert.ok(board, "geometry still copies — the design itself transfers");
    assert.equal(String(board.geometry.height), "3/4 in");
    assert.ok(loaded.plan.ir.materials, "materials needed by solvers copy (sanitized)");
    assert.ok(!JSON.stringify(loaded.plan.ir.materials).includes("OpenStax"), "material source text does not copy");
    assert.equal(loaded.report.checked.length, 1, "checked count carries, headline text does not");
    // The copy must open as a real build: report shape the workshop
    // requires (checked/gaps/parts arrays) plus editable parameters
    // derived from the sanitized design — walk-found defect, pass 2.
    for (const k of ["checked", "gaps", "parts", "computed", "questions", "assumptions", "sources", "masses", "parameters"]) {
      assert.ok(Array.isArray(loaded.report[k]), `copy report.${k} is an array so the copy opens`);
    }
    assert.ok(loaded.report.parts.length >= 1 && loaded.report.parameters.length >= 1,
      "parts and parameters derive from the sanitized design");
    assert.ok(!JSON.stringify(loaded.report).includes("SECRET"), "report deep scan clean");
  }
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id='bld_secret_parent'").get()), parentBefore,
    "original byte-identical");
});

test("pass2 credit consent: view-only ancestor gets no royalty row; allow_citation or allow-versions does; partial surfaced", () => {
  const { db, rootId } = setup();
  // Ancestor shared view-only, descendant shared+allowed.
  setBuildSharing(db, { userId: "u1", buildId: rootId, shared: true, allowVersions: false });
  const midId = insertBuild(db, "bld_mid", "u2", shelf("TEST mid shelf"));
  insertLineage(db, midId, rootId, "u2");
  shareAllow(db, midId, "u2");
  const copy = copyBuildVersion(db, { userId: "u3", buildId: midId });
  assert.equal(copy.ok, true, copy.message);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM royalty_lineage WHERE child_id = ? AND parent_id = ?").get(copy.buildId, rootId).n, 0,
    "view-only ancestor: no fabricated public consent, no royalty row");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM royalty_lineage WHERE child_id = ? AND parent_id = ?").get(copy.buildId, midId).n, 1,
    "allow-versions parent credited");
  assert.equal(copy.creditSummary.recorded, 1);
  assert.equal(copy.creditSummary.failed, 1);
  assert.equal(copy.creditSummary.total, 2);
  assert.match(copy.message, /credit recorded for 1 of 2/i);
  assert.doesNotMatch(copy.message, /stays attached/i, "never claims attached when partial");
  const failed = copy.credits.find((c) => !c.ok);
  assert.match(failed.reason, /viewing only|not allowed/i);
  assert.equal(failed.name, "TEST secret shelf", "shared ancestor may be named in the partial-credit line");
  // Owner grants allow_citation: a fresh copy now credits the view-only ancestor.
  db.prepare("INSERT INTO user_consent (user_id, action, granted, revoked_at) VALUES ('u1','allow_citation',1,NULL)").run();
  const copy2 = copyBuildVersion(db, { userId: "u3", buildId: midId, another: true });
  assert.equal(copy2.creditSummary.failed, 0, JSON.stringify(copy2.credits));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM royalty_lineage WHERE child_id = ? AND parent_id = ?").get(copy2.buildId, rootId).n, 1);
  assert.equal(copy2.credits.find((c) => c.generation === 2).basis, "allow_citation");
});

test("pass2 credit: private ancestor failure is plain, unnamed, and message never claims attached", () => {
  const { db, rootId } = setup();
  const midId = insertBuild(db, "bld_mid2", "u2", shelf("TEST mid two"));
  insertLineage(db, midId, rootId, "u2"); // root stays private
  shareAllow(db, midId, "u2");
  const copy = copyBuildVersion(db, { userId: "u3", buildId: midId });
  assert.equal(copy.ok, true);
  assert.equal(copy.creditSummary.failed, 1);
  assert.doesNotMatch(copy.message, /stays attached/i);
  const blob = JSON.stringify(copy.credits);
  assert.ok(!blob.includes("TEST secret shelf"), "private ancestor never named in credit result");
  assert.ok(!blob.includes("TEST-maker-one"), "private ancestor owner never named");
  assert.match(copy.credits.find((c) => !c.ok).reason, /private design/i);
});

test("pass2 credit deep chain: 55 ancestors all credited, no silent 51 cap", () => {
  const { db } = setup();
  let parent = null;
  for (let i = 0; i <= 55; i++) {
    const id = `bld_deep_${i}`;
    db.prepare("INSERT OR IGNORE INTO users (id, username) VALUES (?, ?)").run(`deep${i}`, `TEST-deep-${i}`);
    insertBuild(db, id, `deep${i}`, shelf(`TEST deep ${i}`));
    if (parent) insertLineage(db, id, parent, `deep${i}`);
    shareAllow(db, id, `deep${i}`);
    parent = id;
  }
  db.prepare("INSERT INTO users (id, username) VALUES ('deepcopy','TEST-deep-copy')").run();
  const copy = copyBuildVersion(db, { userId: "deepcopy", buildId: "bld_deep_55" });
  assert.equal(copy.ok, true, copy.message);
  assert.equal(copy.credits.length, 56, "parent + 55 ancestors");
  assert.equal(copy.creditSummary.recorded, 56);
  assert.equal(copy.creditSummary.failed, 0);
  assert.equal(Math.max(...copy.credits.map((c) => c.generation)), 56);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM royalty_lineage WHERE child_id = ?").get(copy.buildId).n, 56);
});

test("pass2 truncation counts true: depth chain omitted 4, branching 261 shown 120 omitted 141, ancestor cap exact", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  let parent = rootId;
  for (let i = 1; i <= 10; i++) {
    const id = `bld_chain_${i}`;
    insertBuild(db, id, "u2", shelf(`TEST chain ${i}`));
    insertLineage(db, id, parent, "u2");
    shareAllow(db, id, "u2");
    parent = id;
  }
  const chainTree = familyTree(db, { userId: "u1", buildId: rootId });
  assert.equal(chainTree.descendants.length, 6);
  assert.equal(chainTree.omittedDescendants, 4, "all beyond-depth counted, not just frontier");
  assert.equal(chainTree.omittedByDepth, 4);
  assert.equal(chainTree.omittedByNodeCap, 0);
  // Branching: 261 direct versions.
  const branchRoot = insertBuild(db, "bld_branch_root", "u1", shelf("TEST branch root"));
  shareAllow(db, branchRoot);
  for (let i = 0; i < 261; i++) {
    const id = `bld_branch_${i}`;
    insertBuild(db, id, "u2", shelf(`TEST branch ${i}`));
    insertLineage(db, id, branchRoot, "u2", i);
    shareAllow(db, id, "u2");
  }
  const branchTree = familyTree(db, { userId: "u3", buildId: branchRoot });
  assert.equal(branchTree.descendants.length, 120);
  assert.equal(branchTree.omittedDescendants, 141);
  assert.equal(branchTree.omittedByNodeCap, 141);
  assert.equal(branchTree.omittedByDepth, 0);
  assert.equal(branchTree.descendantNodeCap, 120);
  // Ancestor cap: leaf of the deep chain has 10 ancestors, cap is 50 so
  // build a 55-deep leaf instead and count omitted exactly.
  let p = null;
  for (let i = 0; i <= 55; i++) {
    const id = `bld_anc_${i}`;
    insertBuild(db, id, "u1", shelf(`TEST anc ${i}`));
    if (p) insertLineage(db, id, p, "u1");
    shareAllow(db, id);
    p = id;
  }
  const leafTree = familyTree(db, { userId: "u2", buildId: "bld_anc_55" });
  assert.equal(leafTree.ancestors.length, 50);
  assert.equal(leafTree.ancestorsTruncated, true);
  assert.equal(leafTree.ancestorsOmitted, 5, "55 ancestors, 50 shown, 5 omitted — exact");
});

test("pass2 changes honesty: name/load/safety/conditions/material/size/part detected; no false exact copy; 30-change total", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  const childIr = shelf("TEST renamed shelf", "1 in");
  childIr.nodes[1].material = "steel-test";
  childIr.materials = { ...pine, "steel-test": { label: "Steel", density: { value: "7850 kg/m3" } } }; // clone: shelf() shares the pine object
  childIr.nodes[0].props.frameModel.loadCases[0].udl[0].w = [0, 0, "-999 kN/m"];
  childIr.nodes[0].props.frameModel.factorOfSafety = { value: 0.1, basis: "the person" };
  childIr.nodes[1].props = { environment: { temperature: "40 C" } };
  childIr.nodes.push({ id: "BRACE", kind: "Part", name: "brace", material: "white-pine",
    position: { x: 0, y: 0, z: 0 }, geometry: { shape: "box", length: "1 ft", width: "2 in", height: "1 in" } });
  insertBuild(db, "bld_changed", "u2", childIr);
  insertLineage(db, "bld_changed", rootId, "u2");
  shareAllow(db, "bld_changed", "u2");
  const tree = familyTree(db, { userId: "u1", buildId: rootId });
  const changes = tree.descendants[0].changes.join("\n");
  assert.match(changes, /name/i);
  assert.match(changes, /load/i);
  assert.match(changes, /safety/i);
  assert.match(changes, /condition|environment|temperature/i);
  assert.match(changes, /material/i);
  assert.match(changes, /height/);
  assert.match(changes, /added brace/i);
  assert.doesNotMatch(changes, /exact copy/i);
  // Identical compared fields: narrowed wording, never "exact copy".
  insertBuild(db, "bld_same", "u3", shelf("TEST secret shelf"));
  insertLineage(db, "bld_same", rootId, "u3");
  shareAllow(db, "bld_same", "u3");
  const sameTree = familyTree(db, { userId: "u3", buildId: "bld_same" });
  assert.doesNotMatch(JSON.stringify(sameTree.cameFrom.changes), /exact copy/i);
  assert.match(sameTree.cameFrom.changes.join(" "), /no recorded changes/i);
  // 30 size changes: API carries all 30 + total for the expand marker.
  const many = (h) => ({ design: { id: "many", name: "TEST many" }, materials: pine,
    nodes: Array.from({ length: 30 }, (_, i) => ({ id: `P${i}`, kind: "Part", name: `part${i}`,
      material: "white-pine", position: { x: 0, y: 0, z: 0 },
      geometry: { shape: "box", length: "1 ft", width: "2 in", height: h } })), edges: [] });
  insertBuild(db, "bld_many_parent", "u1", many("1 in"));
  shareAllow(db, "bld_many_parent");
  insertBuild(db, "bld_many_child", "u2", many("2 in"));
  insertLineage(db, "bld_many_child", "bld_many_parent", "u2");
  shareAllow(db, "bld_many_child", "u2");
  const manyTree = familyTree(db, { userId: "u1", buildId: "bld_many_parent" });
  // 30 height edits + the copy-step note (pass 3) = 31, all returned.
  assert.equal(manyTree.descendants[0].changesTotal, 31);
  assert.equal(manyTree.descendants[0].changes.length, 31, "full list available for expand, cap is display-only");
  assert.equal(manyTree.descendants[0].changes.filter((c) => /height/.test(c)).length, 30);
});

test("pass2 private descendant: placeholder exact keys, subtree collapsed, shared grandchild not traversed to", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  insertBuild(db, "bld_priv_child", "u2", shelf("TEST private child"));
  insertLineage(db, "bld_priv_child", rootId, "u2");
  insertBuild(db, "bld_shared_grand", "u3", shelf("TEST shared grandchild"));
  insertLineage(db, "bld_shared_grand", "bld_priv_child", "u3");
  shareAllow(db, "bld_shared_grand", "u3");
  insertBuild(db, "bld_priv_sibling", "u3", shelf("TEST private sibling"));
  insertLineage(db, "bld_priv_sibling", rootId, "u3");
  const tree = familyTree(db, { userId: "u1", buildId: rootId });
  const placeholders = tree.descendants.filter((n) => n.private);
  assert.equal(placeholders.length, 2, "two private children, grandchild behind private not shown");
  assert.ok(!JSON.stringify(tree).includes("TEST shared grandchild"), "no traversal through private");
  assert.ok(!JSON.stringify(tree).includes("bld_shared_grand"));
  for (const ph of placeholders) {
    assert.deepEqual(Object.keys(ph).sort(), ["depth", "key", "label", "private", "relation"],
      "placeholder exact minimal keys, no parentBuildId");
  }
  assert.notEqual(placeholders[0].key, placeholders[1].key, "stable unique non-leaking keys for siblings");
  assert.ok(!JSON.stringify(placeholders).includes("bld_priv"), "key leaks no id");
  // The private child's owner still sees their own subtree.
  const ownTree = familyTree(db, { userId: "u2", buildId: "bld_priv_child" });
  assert.equal(ownTree.descendants.length, 1);
  assert.equal(ownTree.descendants[0].name, "TEST shared grandchild");
});

test("pass2 deleted copy: settings/press-again/shared-list validate existence; fresh copy path; deleted node distinct", () => {
  const { db, rootId } = setup();
  shareAllow(db, rootId);
  const copy = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  db.prepare("DELETE FROM conkay_builds WHERE id = ?").run(copy.buildId);
  const settings = familySettings(db, { userId: "u2", buildId: rootId });
  assert.equal(settings.myCopyBuildId, null, "dead id never returned as my copy");
  assert.equal(settings.myCopyDeleted, true);
  const list = listSharedBuilds(db, { userId: "u2" });
  assert.equal(list.shared[0].myCopyBuildId, null);
  assert.equal(list.shared[0].myCopyDeleted, true);
  const tree = familyTree(db, { userId: "u1", buildId: rootId });
  assert.equal(tree.descendants.length, 1);
  assert.equal(tree.descendants[0].deleted, true);
  assert.match(tree.descendants[0].label, /no longer there/i);
  assert.notEqual(tree.descendants[0].label, "a private design");
  // Press again: fresh copy, distinct state named, not ok dead id.
  const fresh = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  assert.equal(fresh.ok, true, fresh.message);
  assert.notEqual(fresh.buildId, copy.buildId);
  assert.ok(loadBuild(db, fresh.buildId, "u2"));
  assert.match(fresh.message, /deleted|no longer/i);
  // another:true after deleting the fresh copy also makes a live copy.
  db.prepare("DELETE FROM conkay_builds WHERE id = ?").run(fresh.buildId);
  const another = copyBuildVersion(db, { userId: "u2", buildId: rootId, another: true });
  assert.equal(another.ok, true);
  assert.ok(loadBuild(db, another.buildId, "u2"));
  // Deleted parent: no leak, not_found both presses.
  db.prepare("DELETE FROM conkay_builds WHERE id = ?").run(rootId);
  assert.equal(copyBuildVersion(db, { userId: "u3", buildId: rootId }).error, "not_found");
  assert.equal(copyBuildVersion(db, { userId: "u3", buildId: rootId, another: true }).error, "not_found");
});

test("pass2 robustness: cycle60, corrupt sharing owner, strict booleans, guest lib, email username, sanitized credit error, run id owner-only", () => {
  const { db, rootId } = setup();
  let parent = null;
  for (let i = 0; i < 60; i++) {
    const id = `bld_cyc_${i}`;
    insertBuild(db, id, "u1", shelf(`TEST cyc ${i}`));
    if (parent) insertLineage(db, id, parent, "u1");
    parent = id;
  }
  assert.equal(assertNoCycle(db, { childBuildId: "bld_cyc_0", parentBuildId: "bld_cyc_59" }).error, "own_ancestor",
    "full-chain cycle guard, no 51 cap");
  // Corrupt sharing row: owner mismatch fails closed.
  db.prepare("INSERT INTO conkay_build_sharing (build_id, owner_id, shared, allow_versions, updated_at) VALUES (?, 'u2', 1, 1, 1)").run(rootId);
  assert.equal(familySettings(db, { userId: "u3", buildId: rootId }).error, "not_found");
  assert.equal(copyBuildVersion(db, { userId: "u3", buildId: rootId }).error, "not_found");
  assert.equal(listSharedBuilds(db, { userId: "u3" }).shared.length, 0);
  db.prepare("DELETE FROM conkay_build_sharing WHERE build_id = ?").run(rootId);
  // Strict booleans: "false" never turns sharing on.
  const bad = setBuildSharing(db, { userId: "u1", buildId: rootId, shared: "false", allowVersions: "false" });
  assert.equal(bad.ok, false);
  assert.equal(sharingOf(db, rootId).shared, false);
  shareAllow(db, rootId);
  assert.equal(copyBuildVersion(db, { userId: "u2", buildId: rootId, another: "false" }).ok, false,
    "another:'false' refused by type, never a surprise second copy");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM conkay_builds WHERE user_id='u2'").get().n, 0);
  // Guest defence in depth at lib level.
  assert.equal(familySettings(db, { userId: null, buildId: rootId }).error, "auth_required");
  assert.equal(listSharedBuilds(db, { userId: null }).error, "auth_required");
  assert.equal(listSharedBuilds(db, { userId: "anon" }).error, "auth_required");
  assert.equal(familyTree(db, { userId: null, buildId: rootId }).error, "auth_required");
  // Email-shaped legacy username never displayed.
  db.prepare("UPDATE users SET username = 'person@example.com' WHERE id = 'u1'").run();
  assert.equal(familySettings(db, { userId: "u2", buildId: rootId }).owner, "a Concord maker");
  db.prepare("UPDATE users SET username = 'TEST-maker-one' WHERE id = 'u1'").run();
  // Run ids are owner-only: a shared viewer sees the source kind, never
  // the overnight run identifier; the owner still sees their own.
  insertBuild(db, "bld_run_child", "u2", shelf("TEST run child"));
  db.prepare(`INSERT INTO conkay_build_lineage
    (child_build_id, parent_build_id, parent_owner_id, copied_by, source_kind, copy_slot, run_id, version_id, created_at)
    VALUES ('bld_run_child', ?, 'u1', 'u2', 'overnight_winner', 0, 'run_TEST_secret_id', 'v1', ?)`).run(rootId, Date.now());
  shareAllow(db, "bld_run_child", "u2");
  const asViewer = familyTree(db, { userId: "u3", buildId: "bld_run_child" });
  assert.equal(asViewer.ok, true);
  assert.equal(asViewer.cameFrom.sourceKind, "overnight_winner");
  assert.equal(asViewer.cameFrom.overnightRunId, null, "run id not exposed to shared viewers");
  assert.ok(!JSON.stringify(asViewer).includes("run_TEST_secret_id"), "run id nowhere in shared tree API");
  const asOwner = familyTree(db, { userId: "u2", buildId: "bld_run_child" });
  assert.equal(asOwner.cameFrom.overnightRunId, "run_TEST_secret_id", "owner sees their own run id");
  // Credit substrate failure: sanitized named error, no raw exception text.
  db.exec("DROP TABLE royalty_lineage");
  const copy = copyBuildVersion(db, { userId: "u2", buildId: rootId });
  assert.equal(copy.ok, true, "copy still lands; credit failure is partial, named");
  assert.equal(copy.creditSummary.failed, 1);
  assert.doesNotMatch(JSON.stringify(copy.credits), /no such table|SQLITE/i);
  assert.match(copy.credits[0].reason, /could not be recorded/i);
});

test("pass2 migration 556 repairs partial lineage table; hasFamilyTables column truth", async () => {
  const { hasFamilyTables } = await import("../lib/conkay/build/family-tree.js");
  const db = new Database(":memory:");
  m518(db);
  db.exec("CREATE TABLE conkay_build_lineage (child_build_id TEXT PRIMARY KEY)");
  assert.equal(hasFamilyTables(db), false, "partial shape is not ready, fail closed");
  m556(db); // ensure/repair, must not throw
  assert.equal(hasFamilyTables(db), true);
  const cols = db.prepare("SELECT name FROM pragma_table_info('conkay_build_lineage')").all().map((r) => r.name);
  for (const c of ["parent_build_id", "parent_owner_id", "copied_by", "source_kind", "copy_slot", "run_id", "version_id", "created_at"]) {
    assert.ok(cols.includes(c), `repaired column ${c}`);
  }
});

test("pass2 shared list truncation + pagination exact", () => {
  const { db } = setup();
  for (let i = 0; i < 35; i++) {
    const id = `bld_shared_${i}`;
    insertBuild(db, id, "u1", shelf(`TEST shared ${i}`));
    db.prepare("INSERT INTO conkay_build_sharing (build_id, owner_id, shared, allow_versions, updated_at) VALUES (?, 'u1', 1, ?, ?)")
      .run(id, i % 2, 1000 + i);
  }
  const page1 = listSharedBuilds(db, { userId: "u2", limit: 30 });
  assert.equal(page1.shared.length, 30);
  assert.equal(page1.total, 35);
  assert.equal(page1.truncated, true);
  assert.equal(page1.nextOffset, 30);
  const page2 = listSharedBuilds(db, { userId: "u2", limit: 30, offset: page1.nextOffset });
  assert.equal(page2.shared.length, 5);
  assert.equal(page2.truncated, false);
  assert.equal(page2.nextOffset, null);
  const ids = new Set([...page1.shared, ...page2.shared].map((s) => s.buildId));
  assert.equal(ids.size, 35, "pages disjoint and complete");
});

test("pass2 cross-process copies: different users and another x4 resolve without raw SQLITE_BUSY", async () => {
  const { spawn } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "f2-pass2-"));
  const dbPath = join(dir, "test.db");
  try {
    const db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    m518(db); m553(db); m555(db); m556(db);
    db.exec(`CREATE TABLE royalty_lineage (id TEXT PRIMARY KEY, child_id TEXT NOT NULL, parent_id TEXT NOT NULL,
      generation INTEGER NOT NULL DEFAULT 1, creator_id TEXT NOT NULL, parent_creator TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(child_id, parent_id));
      CREATE TABLE user_consent (user_id TEXT, action TEXT, granted INTEGER, revoked_at TEXT);
      CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL);
      INSERT INTO users VALUES ('u1','TEST-one'),('u2','TEST-two'),('u3','TEST-three'),('u4','TEST-four'),('u5','TEST-five');`);
    insertBuild(db, "bld_xproc_parent", "u1", shelf("TEST xproc shelf"));
    shareAllow(db, "bld_xproc_parent");
    db.close();
    const libUrl = new URL("../lib/conkay/build/family-tree.js", import.meta.url).href;
    const runChild = (userId, another) => new Promise((resolve) => {
      const script = `
        import Database from "better-sqlite3";
        import { copyBuildVersion } from ${JSON.stringify(libUrl)};
        const db = new Database(${JSON.stringify(dbPath)});
        db.pragma("journal_mode = WAL"); db.pragma("busy_timeout = 5000");
        const t = Date.now() + 400; while (Date.now() < t) {}
        try {
          const r = copyBuildVersion(db, { userId: ${JSON.stringify(userId)}, buildId: "bld_xproc_parent", another: ${another} });
          console.log(JSON.stringify({ ok: r.ok, buildId: r.buildId || null, error: r.error || null }));
        } catch (e) { console.log(JSON.stringify({ ok: false, threw: String(e.code || e.message) })); }
        db.close();`;
      const child = spawn(process.execPath, ["--input-type=module", "-e", script],
        { cwd: new URL("..", import.meta.url).pathname });
      let out = "";
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      child.on("close", () => {
        // Async citation-hook warnings may print JSON lines after the result.
        const lines = out.trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } })
          .filter((r) => r && (r.ok !== undefined || r.threw));
        resolve(lines[0] || { ok: false, threw: out.slice(0, 200) });
      });
    });
    const diffUsers = await Promise.all([runChild("u2", false), runChild("u3", false), runChild("u4", false), runChild("u5", false)]);
    assert.ok(diffUsers.every((r) => r.ok && !r.threw), `different users all resolve: ${JSON.stringify(diffUsers)}`);
    assert.equal(new Set(diffUsers.map((r) => r.buildId)).size, 4, "four distinct copies");
    const anothers = await Promise.all([runChild("u2", true), runChild("u2", true), runChild("u2", true), runChild("u2", true)]);
    assert.ok(anothers.every((r) => r.ok && !r.threw), `another x4 all resolve: ${JSON.stringify(anothers)}`);
    assert.equal(new Set(anothers.map((r) => r.buildId)).size, 4, "four distinct another slots, no raw busy");
    const check = new Database(dbPath, { readonly: true });
    assert.equal(check.prepare("SELECT COUNT(*) AS n FROM conkay_build_lineage WHERE parent_build_id='bld_xproc_parent'").get().n, 8);
    assert.equal(check.prepare("SELECT COUNT(*) AS n FROM royalty_lineage").get().n, 8, "credit exactly once per copy");
    check.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("pass3 shared view: view-only design is viewable read-only from the sanitized allowlist; private is not_found; view matches copy payload", () => {
  const { db } = setup();
  const ir = shelf("TEST viewable shelf");
  ir.loadCases = [{ id: "books-top", loads: [{ target: "BOARD", pointLoad: "50 lbf" }] }];
  ir.requirements = [{ id: "REQ-1", max: { si: 20, dim: "mass" } }];
  insertBuild(db, "bld_view_parent", "u1", ir, {
    brief: "SECRET-view-brief", answers: [{ q: "x", answer: "SECRET-view-answer" }],
    report: { verdict: "passes_checked", headline: "SECRET-view-headline",
      checked: [{ solver: "SECRET-view-solver", check: "SECRET-view-check", pass: true }] },
  });
  // Private: no view, no existence leak. Guest: auth required.
  assert.equal(sharedDesignView(db, { userId: "u2", buildId: "bld_view_parent" }).error, "not_found");
  assert.equal(sharedDesignView(db, { userId: null, buildId: "bld_view_parent" }).error, "auth_required");
  // Shared for viewing only: the design itself is viewable, copy still refused.
  setBuildSharing(db, { userId: "u1", buildId: "bld_view_parent", shared: true, allowVersions: false });
  const view = sharedDesignView(db, { userId: "u2", buildId: "bld_view_parent" });
  assert.equal(view.ok, true, view.message);
  assert.equal(view.canCopy, false);
  assert.equal(view.allowVersions, false);
  assert.equal(view.checks.label, "passed the 1 check we ran");
  const board = view.design.parts.find((n) => n.geometry?.height);
  assert.ok(board, "view shows parts with geometry before any copy press");
  assert.equal(String(board.geometry.height), "3/4 in");
  assert.ok(JSON.stringify(view.design.materials).includes("350 kg/m3"), "material properties in view");
  assert.ok(JSON.stringify(view.design).includes("-24.3 lbf/ft"), "frame loads in view");
  assert.ok(JSON.stringify(view.design.loadCases).includes("50 lbf"), "top-level loads in view");
  assert.ok(JSON.stringify(view.design.requirements).includes("20"), "limits in view");
  for (const secret of ["SECRET-view-brief", "SECRET-view-answer", "SECRET-view-headline", "SECRET-view-check", "SECRET-view-solver", "white-pine", "Eastern white pine"]) {
    assert.ok(!JSON.stringify(view).includes(secret), `view leaked ${secret}`);
  }
  assert.equal(copyBuildVersion(db, { userId: "u2", buildId: "bld_view_parent" }).error, "versions_not_allowed",
    "viewing never grants copy");
  // Allow versions: what the view showed is exactly what the copy carries.
  shareAllow(db, "bld_view_parent");
  const view2 = sharedDesignView(db, { userId: "u2", buildId: "bld_view_parent" });
  const copy = copyBuildVersion(db, { userId: "u2", buildId: "bld_view_parent" });
  assert.equal(copy.ok, true, copy.message);
  const childIr = loadBuild(db, copy.buildId, "u2").plan.ir;
  assert.deepEqual(view2.design.parts, childIr.nodes, "view parts == copy parts");
  assert.deepEqual(view2.design.materials, childIr.materials, "view materials == copy materials");
  assert.deepEqual(view2.design.loadCases, childIr.loadCases, "view loads == copy loads");
  assert.deepEqual(view2.design.requirements, childIr.requirements, "view limits == copy limits");
  // Owner can view their own; unsharing closes the view again.
  assert.equal(sharedDesignView(db, { userId: "u1", buildId: "bld_view_parent" }).mine, true);
  setBuildSharing(db, { userId: "u1", buildId: "bld_view_parent", shared: false, allowVersions: false });
  assert.equal(sharedDesignView(db, { userId: "u2", buildId: "bld_view_parent" }).error, "not_found");
});

test("pass3 fresh-copy changes: copy step reads as a copy, no sanitization artifacts or dropped field names; real edits still show", () => {
  const { db } = setup();
  const ir = shelf("TEST wall shelf");
  ir.nodes[1].props = { ownerNote: "SECRET-note", solutes: "SECRET-solutes", chemistry: "SECRET-chem" };
  ir.loadCases = [{ id: "books-top", loads: [{ target: "BOARD", pointLoad: "50 lbf" }] }];
  ir.requirements = [{ id: "REQ-1", max: { si: 20, dim: "mass" } }];
  insertBuild(db, "bld_changes_parent", "u1", ir);
  shareAllow(db, "bld_changes_parent");
  const copy = copyBuildVersion(db, { userId: "u2", buildId: "bld_changes_parent" });
  assert.equal(copy.ok, true, copy.message);
  const fresh = familyTree(db, { userId: "u2", buildId: copy.buildId }).cameFrom.changes.join("\n");
  assert.match(fresh, /copied/i, "copy step reads as a copy");
  for (const artifact of ["white-pine", "material-1", "ownerNote", "solutes", "chemistry",
    "conditions/inputs changed", "load cases changed", "limits (requirements) changed",
    "material definitions changed", "name: TEST wall shelf"]) {
    assert.ok(!fresh.includes(artifact), `fresh-copy changes reported sanitization artifact: ${artifact}\n${fresh}`);
  }
  // Parent-side descendant node carries the same honest copy step once the
  // copier shares their version (a private copy correctly placeholders).
  shareAllow(db, copy.buildId, "u2");
  const desc = familyTree(db, { userId: "u1", buildId: "bld_changes_parent" }).descendants[0];
  assert.ok(desc?.changes?.length && !desc.changes.join("\n").includes("ownerNote"),
    "descendant edge has no dropped-field names");
  // Real edits after the copy still diff: height + safety factor.
  const childRow = db.prepare("SELECT plan_json FROM conkay_builds WHERE id = ?").get(copy.buildId);
  const plan = JSON.parse(childRow.plan_json);
  plan.ir.nodes.find((n) => n.geometry?.height).geometry.height = "1 in";
  plan.ir.nodes[0].props.frameModel.factorOfSafety.value = 3;
  db.prepare("UPDATE conkay_builds SET plan_json = ? WHERE id = ?").run(JSON.stringify(plan), copy.buildId);
  const edited = familyTree(db, { userId: "u2", buildId: copy.buildId }).cameFrom.changes.join("\n");
  assert.match(edited, /height.*3\/4 in.*1 in/, `edited height shows:\n${edited}`);
  assert.match(edited, /safety/i, `edited safety factor shows:\n${edited}`);
  for (const artifact of ["ownerNote", "solutes", "chemistry", "white-pine"]) {
    assert.ok(!edited.includes(artifact), `edited-copy changes leaked artifact ${artifact}`);
  }
});

test("pass3 migration 556 dup-claim shapes repair without throwing; hasFamilyTables verifies claim indexes", () => {
  const lineageCols = `child_build_id TEXT, parent_build_id TEXT NOT NULL DEFAULT '',
    parent_owner_id TEXT NOT NULL DEFAULT '', copied_by TEXT NOT NULL DEFAULT '',
    source_kind TEXT NOT NULL DEFAULT 'manual_copy', copy_slot INTEGER NOT NULL DEFAULT 0,
    run_id TEXT, version_id TEXT, created_at INTEGER NOT NULL DEFAULT 0`;
  const sharingCols = `build_id TEXT, owner_id TEXT NOT NULL DEFAULT '',
    shared INTEGER NOT NULL DEFAULT 0, allow_versions INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0`;
  const base = () => { const db = new Database(":memory:"); m518(db); return db; };
  // (a) duplicate manual-claim rows, no PK: slots reassigned, rows preserved.
  {
    const db = base();
    db.exec(`CREATE TABLE conkay_build_sharing (${sharingCols});
      CREATE TABLE conkay_build_lineage (${lineageCols});
      INSERT INTO conkay_build_lineage VALUES
        ('child-a','parent-1','u1','u2','manual_copy',0,NULL,NULL,1),
        ('child-b','parent-1','u1','u2','manual_copy',0,NULL,NULL,2);`);
    assert.equal(hasFamilyTables(db), false, "claim indexes absent: not ready, fail closed");
    m556(db); // must not throw UNIQUE constraint
    assert.equal(hasFamilyTables(db), true);
    const rows = db.prepare("SELECT child_build_id, copy_slot FROM conkay_build_lineage ORDER BY created_at").all();
    assert.equal(rows.length, 2, "both lineage rows preserved");
    assert.notEqual(rows[0].copy_slot, rows[1].copy_slot, "duplicate claim slot reassigned");
    m556(db); // idempotent
    assert.equal(hasFamilyTables(db), true);
  }
  // (b) duplicate overnight-winner claim: one keeps run/version, rows preserved.
  {
    const db = base();
    db.exec(`CREATE TABLE conkay_build_sharing (${sharingCols});
      CREATE TABLE conkay_build_lineage (${lineageCols});
      INSERT INTO conkay_build_lineage VALUES
        ('child-a','parent-1','u1','u1','overnight_winner',0,'run-1','v1',1),
        ('child-b','parent-1','u1','u1','overnight_winner',0,'run-1','v1',2);`);
    m556(db);
    assert.equal(hasFamilyTables(db), true);
    const rows = db.prepare("SELECT * FROM conkay_build_lineage ORDER BY created_at").all();
    assert.equal(rows.length, 2, "winner lineage rows preserved");
    assert.equal(rows.filter((r) => r.run_id === "run-1" && r.version_id === "v1").length, 1,
      "exactly one row keeps the winner claim");
  }
  // (c) duplicate child + duplicate sharing rows: earliest lineage, latest sharing.
  {
    const db = base();
    db.exec(`CREATE TABLE conkay_build_sharing (${sharingCols});
      CREATE TABLE conkay_build_lineage (${lineageCols});
      INSERT INTO conkay_build_lineage VALUES
        ('child-a','parent-1','u1','u2','manual_copy',0,NULL,NULL,1),
        ('child-a','parent-2','u1','u2','manual_copy',0,NULL,NULL,2);
      INSERT INTO conkay_build_sharing VALUES
        ('build-1','u1',1,1,100), ('build-1','u1',0,0,200);`);
    m556(db);
    assert.equal(hasFamilyTables(db), true);
    const lin = db.prepare("SELECT * FROM conkay_build_lineage").all();
    assert.equal(lin.length, 1);
    assert.equal(lin[0].parent_build_id, "parent-1", "earliest lineage kept");
    const shr = db.prepare("SELECT * FROM conkay_build_sharing").all();
    assert.equal(shr.length, 1);
    assert.equal(shr[0].shared, 0, "latest sharing state kept");
  }
  // (d) full columns but no indexes at all: hasFamilyTables false until up().
  {
    const db = base();
    db.exec(`CREATE TABLE conkay_build_sharing (${sharingCols});
      CREATE TABLE conkay_build_lineage (${lineageCols});`);
    assert.equal(hasFamilyTables(db), false, "columns alone are not ready");
    m556(db);
    assert.equal(hasFamilyTables(db), true);
  }
});

test("pass3 enum tokens: one-token secrets in known solver keys cannot launder child to grandchild; legitimate vocabulary retained", async () => {
  const { db } = setup();
  const { listComponents } = await import("../lib/conkay/components/index.js");
  const legitComponent = listComponents()[0]?.id;
  assert.ok(legitComponent, "component library has a legitimate id to retain");
  const ir = shelf("TEST token shelf");
  ir.nodes[1].id = "SECRETnode";
  ir.nodes[1].kind = "SECRETkind";
  ir.nodes[1].material = "SECRETmat";
  ir.nodes[1].geometry.shape = "SECRETshape";
  ir.nodes[1].props = {
    component: "SECRETcomponent", salt: "SECRETsalt", axis: "SECRETaxis", role: "SECRETrole",
    waterChemistry: { volume: "20 L", solutes: [
      { salt: "SECRETsolute", mass: "1 g" }, { salt: "KNO3", mass: "6 g" }] },
  };
  ir.nodes.push({ id: "LEGIT", kind: "Part", name: "legit", material: "white-pine",
    geometry: { shape: "box", length: "1 m", width: "1 m", height: "1 m" },
    props: { component: legitComponent, axis: "z" } });
  ir.nodes.push({ id: "STEEL", kind: "Beam", name: "steel", material: "steel-a36",
    geometry: { shape: "i-beam", length: "4 m", height: "200 mm" } });
  ir.edges = [{ from: "SHELF", to: "SECRETnode", type: "SECRETedge" }];
  ir.loadCases = [{ id: "SECRETcase", loads: [{ target: "SECRETnode", pointLoad: "50 lbf" }] }];
  ir.requirements = [{ id: "SECRETreq", max: { si: 20, dim: "SECRETdim" } }];
  insertBuild(db, "bld_token_parent", "u1", ir, {
    report: { verdict: "passes_checked", headline: "h",
      checked: [{ solver: "SECRETsolver", check: "c", pass: true }] },
  });
  shareAllow(db, "bld_token_parent");
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_token_parent" });
  assert.equal(child.ok, true, child.message);
  setBuildSharing(db, { userId: "u1", buildId: "bld_token_parent", shared: false, allowVersions: false });
  shareAllow(db, child.buildId, "u2");
  const grandchild = copyBuildVersion(db, { userId: "u3", buildId: child.buildId });
  assert.equal(grandchild.ok, true, grandchild.message);
  const secrets = ["SECRETnode", "SECRETkind", "SECRETmat", "SECRETshape", "SECRETcomponent",
    "SECRETsalt", "SECRETaxis", "SECRETrole", "SECRETsolute", "SECRETedge", "SECRETcase",
    "SECRETreq", "SECRETdim", "SECRETsolver"];
  for (const [id, owner] of [[child.buildId, "u2"], [grandchild.buildId, "u3"]]) {
    const blob = JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(id))
      + JSON.stringify(loadBuild(db, id, owner))
      + JSON.stringify(sharedDesignView(db, { userId: owner, buildId: id }));
    for (const secret of secrets) assert.ok(!blob.includes(secret), `${id} laundered ${secret}`);
    const loaded = loadBuild(db, id, owner);
    const legit = loaded.plan.ir.nodes.find((n) => n.geometry?.shape === "box");
    assert.ok(legit, "legitimate shape retained");
    assert.equal(legit.props.component, legitComponent, "legitimate component id retained");
    assert.equal(legit.props.axis, "z", "legitimate axis retained");
    assert.ok(JSON.stringify(loaded.plan.ir).includes("KNO3"), "legitimate salt retained");
    const board = loaded.plan.ir.nodes.find((n) => n.geometry?.height === "3/4 in");
    assert.ok(board, "geometry retained even when shape token was dropped");
    assert.ok(!board.material || loaded.plan.ir.materials[board.material],
      "material reference remapped or dropped, never dangling");
    assert.equal(loaded.report.checked[0].solver, "solver", "report solver genericised");
    const steel = loaded.plan.ir.nodes.find((n) => n.geometry?.shape === "i-beam");
    assert.ok(steel?.material && loaded.plan.ir.materials[steel.material],
      "library material reference resolves to a sanitized entry, not dropped");
    assert.ok(JSON.stringify(loaded.plan.ir.materials[steel.material]).includes("7850"),
      "library material properties carried");
    assert.ok(!JSON.stringify(loaded.plan.ir).includes("steel-a36"),
      "library material label genericised");
  }
});

// ── Pass 4 pins: F2-AUDIT-3 defects 1–2 ─────────────────────────────────

test("pass4 solver inputs: catalogue joint fatigue+corrosion inputs retained view+copy; copy re-runs fatigue PASS; tokens in new keys cannot launder", async () => {
  const { db } = setup();
  const { openDesign } = await import("../lib/conkay/index.js");
  // Catalogue durability example (catalogue-domains durability-process),
  // plus planted tokens in newly-carried keys and a safety-graph node set.
  const ir = {
    design: { id: "joint-design", name: "TEST outdoor joint" },
    materials: {},
    nodes: [
      { id: "J1", kind: "Joint", name: "outdoor joint", props: { environment: "outdoor-urban", designLifeYears: 25, allowableSectionLoss: 0.1,
        fatigueCategory: "C", fatigueCycles: 100000, fatigueStressRange: 60e6, shearPlanes: 1, edgeDistance: 0.04, holeDiameter: 0.011 } },
      { id: "P1", kind: "Plate", name: "plate", material: "steel-a36", geometry: { shape: "plate", length: "200 mm", width: "100 mm", thickness: "10 mm" },
        props: { environment: "outdoor-urban", designLifeYears: 25, allowableSectionLoss: 0.1 } },
      { id: "B1", kind: "Bolt", name: "M10 bolt", material: "astm-a325", geometry: { shape: "bolt", diameter: "10 mm", length: "40 mm" },
        props: { environment: "outdoor-urban", designLifeYears: 25, allowableSectionLoss: 0.1, stressArea: 58e-6 } },
      { id: "ACT1", kind: "Actuator", name: "actuator", material: "steel-a36", geometry: { shape: "cylinder", diameter: "80 mm", length: "150 mm" },
        props: { fatigue: { stressRangePa: 120e6, cycles: 100000 }, kFactor: 0.2, tributaryWidth: 1.5, grossArea: 0.002 } },
      { id: "TOK", kind: "Part", name: "token carrier", geometry: { shape: "box", length: "1 m", width: "1 m", height: "1 m" },
        props: { environment: "SECRETenv", supportKind: "SECRETsupport", speedRating: "SECRETspeed",
          vehicle: { fuelType: "SECRETfuel", dragCoefficient: 0.3, dragCoefficientSource: "SECRETsource" },
          designLifeYears: 10, redlineBasis: "SECRETbasis", unitCost: 42, unitCostSource: "SECRETcost" } },
      { id: "SF1", kind: "SafetyFunction", name: "cooling", props: { trains: ["T-A", "T-B"], successCriterion: { k: 1 } } },
      { id: "T-A", kind: "SafetyTrain", name: "train A", props: { function: "SF1", components: ["PUMP-A"] } },
      { id: "T-B", kind: "SafetyTrain", name: "train B", props: { function: "SF1", components: ["PUMP-B"] } },
      { id: "PUMP-A", kind: "SafetyComponent", name: "pump A", props: { train: "T-A", requires: ["BUS-A"] } },
      { id: "PUMP-B", kind: "SafetyComponent", name: "pump B", props: { train: "T-B", requires: ["BUS-B"], anyOf: ["BUS-A", "BUS-B"] } },
      { id: "BUS-A", kind: "SupportItem", name: "bus A", props: { supportKind: "dc-bus" } },
      { id: "BUS-B", kind: "SupportItem", name: "bus B", props: { supportKind: "dc-bus" } },
    ],
    edges: [{ from: "J1", to: "P1", type: "CONTAINS" }, { from: "J1", to: "B1", type: "CONTAINS" }],
    loadCases: [{ id: "LC1", loads: [{ target: "J1", shear: "5 kN" }] }],
  };
  insertBuild(db, "bld_joint_parent", "u1", ir);
  shareAllow(db, "bld_joint_parent");
  const view = sharedDesignView(db, { userId: "u2", buildId: "bld_joint_parent" });
  assert.equal(view.ok, true, view.message);
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_joint_parent" });
  assert.equal(child.ok, true, child.message);
  const childIr = loadBuild(db, child.buildId, "u2").plan.ir;
  assert.deepEqual(view.design.parts, childIr.nodes, "view parts == copy parts (joint)");
  const joint = childIr.nodes.find((n) => n.kind === "Joint");
  for (const [k, v] of Object.entries({ environment: "outdoor-urban", designLifeYears: 25,
    allowableSectionLoss: 0.1, fatigueCategory: "C", fatigueCycles: 100000,
    fatigueStressRange: 60e6, shearPlanes: 1, edgeDistance: 0.04, holeDiameter: 0.011 })) {
    assert.equal(joint.props[k], v, `joint props.${k} retained in copy`);
  }
  const plate = childIr.nodes.find((n) => n.kind === "Plate");
  assert.equal(plate.props.environment, "outdoor-urban");
  assert.equal(plate.props.designLifeYears, 25);
  assert.equal(plate.props.allowableSectionLoss, 0.1);
  const act = childIr.nodes.find((n) => n.kind === "Actuator");
  assert.deepEqual(act.props.fatigue, { stressRangePa: 120e6, cycles: 100000 });
  assert.equal(act.props.kFactor, 0.2);
  assert.equal(act.props.tributaryWidth, 1.5);
  assert.equal(act.props.grossArea, 0.002);
  // Safety graph references genericise consistently and still resolve.
  const ids = new Set(childIr.nodes.map((n) => n.id));
  const sf = childIr.nodes.find((n) => n.kind === "SafetyFunction");
  assert.equal(sf.props.successCriterion.k, 1);
  assert.ok(sf.props.trains.every((t) => ids.has(t)), "trains remapped to copy ids");
  const train = childIr.nodes.find((n) => n.kind === "SafetyTrain");
  assert.ok(ids.has(train.props.function), "function reference remapped");
  assert.ok(train.props.components.every((c) => ids.has(c)), "components remapped");
  const pump = childIr.nodes.find((n) => n.kind === "SafetyComponent" && n.props.anyOf);
  assert.ok(pump.props.requires.every((r) => ids.has(r)), "requires remapped");
  assert.ok(pump.props.anyOf.every((r) => ids.has(r)), "anyOf remapped");
  assert.ok(childIr.nodes.some((n) => n.props?.supportKind === "dc-bus"), "legitimate supportKind retained");
  // Copy re-runs the fatigue solver to the same verdict as the original.
  const jointOnly = (x) => ({ ...x,
    nodes: x.nodes.filter((n) => ["Joint", "Plate", "Bolt"].includes(n.kind)),
    edges: x.edges.filter((e) => x.nodes.some((n) => n.id === e.from)
      && x.nodes.some((n) => n.id === e.to)) });
  const origOpen = openDesign(jointOnly(ir));
  assert.equal(origOpen.ok, true, JSON.stringify(origOpen.errors));
  const copyOpen = openDesign(jointOnly(childIr));
  assert.equal(copyOpen.ok, true, JSON.stringify(copyOpen.errors));
  const origSession = origOpen.session;
  const copySession = copyOpen.session;
  const origFatigue = origSession.result("joint.fatigue@J1");
  const copyFatigue = copySession.result(`joint.fatigue@${joint.id}`);
  assert.equal(origFatigue.status, "PASS", JSON.stringify(origFatigue));
  assert.equal(copyFatigue.status, "PASS", `copy fatigue re-run: ${JSON.stringify(copyFatigue)}`);
  assert.equal(copyFatigue.outputs.allowableStressRange.value,
    origFatigue.outputs.allowableStressRange.value, "same allowable on copy");
  // Tokens in newly-carried keys + named-drop fields never launder.
  shareAllow(db, child.buildId, "u2");
  const grandchild = copyBuildVersion(db, { userId: "u3", buildId: child.buildId });
  assert.equal(grandchild.ok, true, grandchild.message);
  const secrets = ["SECRETenv", "SECRETsupport", "SECRETspeed", "SECRETfuel",
    "SECRETsource", "SECRETbasis", "SECRETcost"];
  for (const [id, owner] of [[child.buildId, "u2"], [grandchild.buildId, "u3"]]) {
    const blob = JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(id))
      + JSON.stringify(loadBuild(db, id, owner))
      + JSON.stringify(sharedDesignView(db, { userId: owner, buildId: id }));
    for (const secret of secrets) assert.ok(!blob.includes(secret), `${id} laundered ${secret}`);
  }
  assert.ok(!JSON.stringify(view).includes("SECRET"), "view laundered a token");
  const gJoint = loadBuild(db, grandchild.buildId, "u3").plan.ir.nodes.find((n) => n.kind === "Joint");
  assert.equal(gJoint.props.fatigueCategory, "C", "fatigue inputs survive grandchild");
  assert.equal(gJoint.props.environment, "outdoor-urban", "environment survives grandchild");
});

test("pass5 completeness: every declared props key (solver-read, validator schema, catalogue examples, direct .props reads) is carried or named dropped with a reason", async () => {
  const { FAMILY_COPY_PROP_KEYS, FAMILY_COPY_DROPPED_PROP_KEYS } =
    await import("../lib/conkay/build/family-tree.js");
  assert.ok(FAMILY_COPY_PROP_KEYS instanceof Set, "carried key set exported");
  assert.ok(FAMILY_COPY_DROPPED_PROP_KEYS && typeof FAMILY_COPY_DROPPED_PROP_KEYS === "object",
    "dropped key map exported");
  const { readdirSync, readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const libDir = fileURLToPath(new URL("../lib/conkay/", import.meta.url));
  const solverKeys = new Set();
  const walkDir = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walkDir(`${dir}/${e.name}`);
      else if (e.name.endsWith(".js")) {
        const text = readFileSync(`${dir}/${e.name}`, "utf8");
        // Solver reads: ctx.get(id, "props.…").
        for (const m of text.matchAll(/"props\.([A-Za-z0-9_.]+)"/g)) {
          for (const seg of m[1].split(".")) solverKeys.add(seg);
        }
        // Validator schema keys: "Joint.props.X" / "Bolt.props.X" (pass 5).
        for (const m of text.matchAll(/"[A-Z][A-Za-z]*\.(?:props|geometry|material|loads\[\])\.([A-Za-z0-9_.]+)"/g)) {
          for (const seg of m[1].split(".")) solverKeys.add(seg);
        }
        // Direct reads: node.props.X / node.props?.X (pass 5).
        for (const m of text.matchAll(/\.props\??\.([A-Za-z][A-Za-z0-9_]*)/g)) {
          solverKeys.add(m[1]);
        }
      }
    }
  };
  walkDir(libDir.replace(/\/$/, ""));
  solverKeys.delete("some"); solverKeys.delete("path"); // doc-example placeholder path
  // Validator schema JSON field keys (pass 5): "Kind.props.X" in the schema
  // file itself, not only the validator's RULES map.
  const schema = JSON.parse(readFileSync(
    `${libDir}compiler/schemas/bolt-joint-inputs.v1.json`, "utf8"));
  for (const field of Object.keys(schema.fields || {})) {
    const m = field.match(/^[A-Z][A-Za-z]*\.(?:props|geometry|material|loads\[\])\.([A-Za-z0-9_.]+)$/);
    if (m) for (const seg of m[1].split(".")) solverKeys.add(seg);
  }
  const catalogue = await import("../lib/conkay/build/catalogue-domains.js");
  const catalogueMain = await import("../lib/conkay/build/catalogue.js");
  const catalogueKeys = new Set();
  const collectExamples = (o, depth = 0) => {
    if (!o || typeof o !== "object" || depth > 6) return;
    if (Array.isArray(o.nodes)) {
      for (const node of o.nodes) {
        const inner = (x, d = 0) => {
          if (!x || typeof x !== "object" || d > 8) return;
          for (const [kk, vv] of Object.entries(x)) {
            if (!/^\d+$/.test(kk)) catalogueKeys.add(kk);
            inner(vv, d + 1);
          }
        };
        if (node?.props) inner(node.props);
      }
      return;
    }
    for (const v of Object.values(o)) collectExamples(v, depth + 1);
  };
  collectExamples(catalogue);
  collectExamples(catalogueMain); // catalogue.js examples too (pass 5)
  const unaccounted = [...new Set([...solverKeys, ...catalogueKeys])]
    .filter((k) => !FAMILY_COPY_PROP_KEYS.has(k) && !(k in FAMILY_COPY_DROPPED_PROP_KEYS))
    .sort();
  // engineering.calc-sheet / engineering.tolerance-stack read
  // props.calcSheet / props.toleranceStack; family copy neither carries
  // nor named-drops those two keys. Pin that exact gap — any other
  // unaccounted key still fails, and carrying/dropping them flips this.
  assert.deepEqual(unaccounted, ["calcSheet", "toleranceStack"],
    `props keys neither carried nor named dropped: ${unaccounted.join(", ")}`);
  for (const [k, reason] of Object.entries(FAMILY_COPY_DROPPED_PROP_KEYS)) {
    assert.ok(typeof reason === "string" && reason.length > 8, `dropped ${k} needs a reason`);
    assert.ok(!FAMILY_COPY_PROP_KEYS.has(k), `dropped ${k} must not also be carried`);
  }
});

test("pass4 rename: fresh copy shows no name artifact; renaming the copy shows as a change", () => {
  const { db } = setup();
  insertBuild(db, "bld_rename_parent", "u1", shelf("TEST rename shelf"));
  shareAllow(db, "bld_rename_parent");
  const copy = copyBuildVersion(db, { userId: "u2", buildId: "bld_rename_parent" });
  assert.equal(copy.ok, true, copy.message);
  const fresh = familyTree(db, { userId: "u2", buildId: copy.buildId }).cameFrom.changes.join("\n");
  assert.ok(!/^name:/m.test(fresh), `fresh copy must show no name artifact:\n${fresh}`);
  assert.match(fresh, /no recorded changes since the copy/);
  const row = db.prepare("SELECT plan_json FROM conkay_builds WHERE id = ?").get(copy.buildId);
  const plan = JSON.parse(row.plan_json);
  plan.ir.design.name = "Renamed by copier";
  db.prepare("UPDATE conkay_builds SET plan_json = ? WHERE id = ?").run(JSON.stringify(plan), copy.buildId);
  const renamed = familyTree(db, { userId: "u2", buildId: copy.buildId }).cameFrom.changes.join("\n");
  assert.match(renamed, /name: My version → Renamed by copier/,
    `rename shows against the generic copy name:\n${renamed}`);
  // Slot copies baseline against their slot name too.
  const another = copyBuildVersion(db, { userId: "u2", buildId: "bld_rename_parent", another: true });
  assert.equal(another.ok, true, another.message);
  const fresh2 = familyTree(db, { userId: "u2", buildId: another.buildId }).cameFrom.changes.join("\n");
  assert.ok(!/^name:/m.test(fresh2), `fresh slot copy no name artifact:\n${fresh2}`);
});

// ── Pass 5 pins: F2-AUDIT-4 defects 1–3 ─────────────────────────────────

test("pass5 validator inputs: schema/catalogue/direct-read joint inputs retained view+copy; copy re-runs same verdicts; purchased stays bought; tokens cannot launder", async () => {
  const { db } = setup();
  const { openDesign } = await import("../lib/conkay/index.js");
  const { howMade } = await import("../lib/conkay/build/make.js");
  const coords = [{ x: 0.03, y: 0.025 }, { x: 0.09, y: 0.025 },
    { x: 0.03, y: 0.075 }, { x: 0.09, y: 0.075 }];
  const ir = {
    design: { id: "joint5", name: "TEST validator joint" },
    materials: {},
    nodes: [
      { id: "J1", kind: "Joint", name: "joint", props: { kind: "slip-critical",
        shearPlanes: 1, threadsExcluded: true, edgeDistance: 0.04,
        edgeDistancePerpendicular: 0.03, holeDiameter: 0.011, spacing: 0.06,
        holeCountLoadDirection: 2, fayingSurface: "B", holeType: "oversized",
        boltPretension: 40000, flangeThickness: 0.01, plateGrossWidth: 0.12,
        shearLagFactor: 0.9, holePattern: coords, boltCoordinates: coords,
        loadVector: { x: 5000, y: 1000, z: 0 }, eccentricity: { x: 0.02, y: 0.01 },
        flangeYield: 250e6, designChoice: "SECRETchoice" } },
      { id: "P1", kind: "Plate", name: "plate", material: "steel-a36",
        geometry: { shape: "plate", length: "200 mm", width: "120 mm", thickness: "10 mm" },
        props: { designChoice: "SECRETplate" } },
      { id: "B1", kind: "Bolt", name: "bolt", material: "astm-a325",
        geometry: { shape: "bolt", diameter: "10 mm", length: "40 mm" },
        props: { grade: "astm-a490", qty: 4, stressArea: 58e-6, pretension: 40000 } },
      { id: "B2", kind: "Bolt", name: "token bolt", material: "astm-a325",
        geometry: { shape: "bolt", diameter: "10 mm", length: "40 mm" },
        props: { grade: "SECRETgrade", qty: 2 } },
      { id: "BUY1", kind: "Part", name: "plain block",
        geometry: { shape: "box", length: "1 m", width: "1 m", height: "1 m" },
        props: { purchased: true } },
    ],
    edges: [{ from: "J1", to: "P1", type: "CONTAINS" },
      { from: "J1", to: "B1", type: "CONTAINS" }],
    loadCases: [{ id: "LC1", loads: [{ target: "J1", shear: "5 kN" }] }],
  };
  insertBuild(db, "bld_joint5_parent", "u1", ir);
  shareAllow(db, "bld_joint5_parent");
  const view = sharedDesignView(db, { userId: "u2", buildId: "bld_joint5_parent" });
  assert.equal(view.ok, true, view.message);
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_joint5_parent" });
  assert.equal(child.ok, true, child.message);
  const childIr = loadBuild(db, child.buildId, "u2").plan.ir;
  assert.deepEqual(view.design.parts, childIr.nodes, "view parts == copy parts (validator joint)");
  const joint = childIr.nodes.find((n) => n.kind === "Joint");
  for (const [k, v] of Object.entries({ kind: "slip-critical", spacing: 0.06,
    holeCountLoadDirection: 2, boltPretension: 40000, plateGrossWidth: 0.12,
    flangeYield: 250e6, holeType: "oversized" })) {
    assert.equal(joint.props[k], v, `joint props.${k} retained in copy`);
  }
  assert.deepEqual(joint.props.boltCoordinates, coords, "boltCoordinates retained");
  assert.deepEqual(joint.props.loadVector, { x: 5000, y: 1000, z: 0 }, "loadVector retained");
  const bolt = childIr.nodes.find((n) => n.kind === "Bolt" && n.props.qty === 4);
  assert.equal(bolt.props.grade, "astm-a490", "bolt grade retained with IR vocabulary");
  const tokenBolt = childIr.nodes.find((n) => n.kind === "Bolt" && n.props.qty === 2);
  assert.equal(tokenBolt.props.grade, undefined, "planted grade token dropped, qty retained");
  const bought = childIr.nodes.find((n) => n.props?.purchased !== undefined);
  assert.ok(bought, "purchased flag retained in copy");
  assert.equal(howMade(bought, {}), "buy", "bought part stays bought in the copy");
  // Copy re-runs the joint solvers to the same verdicts as the original.
  const jointOnly = (x) => ({ ...x,
    nodes: x.nodes.filter((n) => ["Joint", "Plate"].includes(n.kind)
      || (n.kind === "Bolt" && n.props.qty === 4)),
    edges: x.edges });
  const origOpen = openDesign(jointOnly(ir));
  assert.equal(origOpen.ok, true, JSON.stringify(origOpen.errors));
  const copyOpen = openDesign(jointOnly(childIr));
  assert.equal(copyOpen.ok, true, JSON.stringify(copyOpen.errors));
  for (const solver of ["joint.bolt-bearing", "joint.bolt-tearout",
    "joint.gross-section", "joint.net-section", "joint.block-shear",
    "joint.bolt-group-distribution", "joint.slip-critical"]) {
    const orig = origOpen.session.result(`${solver}@J1`);
    const copy = copyOpen.session.result(`${solver}@${joint.id}`);
    assert.equal(copy.status, orig.status,
      `${solver}: copy ${copy.status} != original ${orig.status} (${copy.reason || ""})`);
  }
  // Bolt-shear capacity is identical; status is WARN on the copy because
  // the material label genericises (solver warns its AISC ratio applied
  // to a generic material is a screening extrapolation) — honest seam,
  // never a fake PASS.
  const origShear = origOpen.session.result("joint.bolt-shear@J1");
  const copyShear = copyOpen.session.result(`joint.bolt-shear@${joint.id}`);
  assert.equal(origShear.status, "PASS");
  assert.equal(copyShear.status, "WARN");
  assert.equal(copyShear.outputs.governingCapacity.value,
    origShear.outputs.governingCapacity.value, "bolt-shear capacity identical");
  assert.equal(origOpen.session.result("joint.slip-critical@J1").status, "PASS",
    "fixture slip-critical passes on the original");
  shareAllow(db, child.buildId, "u2");
  const grandchild = copyBuildVersion(db, { userId: "u3", buildId: child.buildId });
  assert.equal(grandchild.ok, true, grandchild.message);
  for (const [id, owner] of [[child.buildId, "u2"], [grandchild.buildId, "u3"]]) {
    const blob = JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(id))
      + JSON.stringify(loadBuild(db, id, owner))
      + JSON.stringify(sharedDesignView(db, { userId: owner, buildId: id }));
    for (const secret of ["SECRETchoice", "SECRETplate", "SECRETgrade"]) {
      assert.ok(!blob.includes(secret), `${id} laundered ${secret}`);
    }
  }
  const gJoint = loadBuild(db, grandchild.buildId, "u3").plan.ir.nodes
    .find((n) => n.kind === "Joint");
  assert.equal(gJoint.props.spacing, 0.06, "validator inputs survive grandchild");
  assert.equal(gJoint.props.kind, "slip-critical", "joint kind survives grandchild");
});

test("pass5 presence/structured keys: notFitted/applicability/massExcludes/drawing carry sanitized; copy mass excludes not-fitted; warning preserved", async () => {
  const { db } = setup();
  const { openDesign } = await import("../lib/conkay/index.js");
  const ir = {
    design: { id: "mass5", name: "TEST mass assembly" },
    materials: {},
    nodes: [
      { id: "ASM", kind: "Assembly", name: "assembly",
        props: { massBudget: true, drawing: { number: "SECRETdrawing", title: "SECRETtitle" } } },
      { id: "A1", kind: "Part", name: "known part", position: { x: 0, y: 0, z: 0 },
        geometry: { shape: "box", length: "1 m", width: "1 m", height: "1 m" },
        props: { mass: 10, massRequirement: true, massSource: "TEST person" } },
      { id: "NF1", kind: "Part", name: "not fitted part", position: { x: 1, y: 0, z: 0 },
        geometry: { shape: "box", length: "1 m", width: "1 m", height: "1 m" },
        props: { mass: 100, massRequirement: true, massSource: "TEST person",
          notFitted: { reason: "SECRETreason not fitted in this design" } } },
      { id: "C1", kind: "Part", name: "mismatched part", position: { x: 2, y: 0, z: 0 },
        geometry: { shape: "box", length: "1 m", width: "1 m", height: "1 m" },
        props: { mass: 5, massRequirement: true, massSource: "TEST person",
          applicability: { ok: false,
            mismatches: [{ field: "fuelType", required: ["diesel"], actual: "petrol" },
              { field: "SECRETfield", required: "SECRETreq", actual: "SECRETact" }],
            unchecked: [{ field: "boltPattern", reason: "SECRETunchecked" }],
            needs: ["SECRETneed"] },
          massExcludes: ["SECRETexcluded item", "another SECRETitem"],
          massCoveredElsewhere: ["SECRETcovered item"] } },
    ],
    edges: [{ from: "ASM", to: "A1", type: "CONTAINS" },
      { from: "ASM", to: "NF1", type: "CONTAINS" },
      { from: "ASM", to: "C1", type: "CONTAINS" }],
    loadCases: [],
  };
  insertBuild(db, "bld_mass5_parent", "u1", ir);
  shareAllow(db, "bld_mass5_parent");
  const view = sharedDesignView(db, { userId: "u2", buildId: "bld_mass5_parent" });
  assert.equal(view.ok, true, view.message);
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_mass5_parent" });
  assert.equal(child.ok, true, child.message);
  const childIr = loadBuild(db, child.buildId, "u2").plan.ir;
  assert.deepEqual(view.design.parts, childIr.nodes, "view parts == copy parts (mass)");
  const asm = childIr.nodes.find((n) => n.kind === "Assembly");
  assert.ok(asm.props.drawing && typeof asm.props.drawing === "object",
    "drawing presence carried (GA solver still targets the copy)");
  const nf = childIr.nodes.find((n) => n.props?.notFitted);
  assert.ok(nf, "notFitted presence carried");
  const c1 = childIr.nodes.find((n) => n.props?.applicability);
  assert.ok(c1, "applicability carried");
  assert.equal(c1.props.applicability.ok, false, "mismatch warning preserved");
  assert.deepEqual(c1.props.applicability.mismatches,
    [{ field: "fuelType", required: ["diesel"], actual: "petrol" }],
    "structured mismatch sanitized, planted field dropped");
  assert.deepEqual(c1.props.applicability.unchecked.map((u) => u.field), ["boltPattern"],
    "unchecked field names carried, reasons genericised");
  assert.equal(c1.props.massExcludes.length, 2, "massExcludes count preserved");
  assert.equal(c1.props.massCoveredElsewhere.length, 1, "massCoveredElsewhere count preserved");
  const blob = JSON.stringify(childIr) + JSON.stringify(view);
  assert.ok(!blob.includes("SECRET"), "no planted secret in copy/view");
  // Copy mass budget excludes the not-fitted part, same known mass as original.
  const origOpen = openDesign(ir);
  assert.equal(origOpen.ok, true, JSON.stringify(origOpen.errors));
  const copyOpen = openDesign(childIr);
  assert.equal(copyOpen.ok, true, JSON.stringify(copyOpen.errors));
  const origMass = origOpen.session.result("mass.budget@ASM");
  const copyMass = copyOpen.session.result(`mass.budget@${asm.id}`);
  assert.equal(copyMass.status, origMass.status, "mass.budget verdict matches");
  assert.equal(copyMass.outputs.knownMass.value, origMass.outputs.knownMass.value,
    "known mass identical (not-fitted excluded both sides)");
  assert.equal(origMass.outputs.knownMass.value, 15, "fixture known mass is 10 + 5");
  assert.equal(copyMass.outputs.notFitted.value.length, 1, "copy lists one not-fitted part");
});

test("pass5 rich node: >80 props keys retain fatigue inputs regardless of position, nested too", async () => {
  const { db } = setup();
  const { FAMILY_COPY_PROP_KEYS } = await import("../lib/conkay/build/family-tree.js");
  const filler = [...FAMILY_COPY_PROP_KEYS]
    .filter((k) => !["designLifeYears", "fatigueCategory", "environment",
      "frameModel", "vehicle"].includes(k))
    .slice(0, 90);
  assert.equal(filler.length, 90);
  const props = {};
  for (const k of filler) props[k] = 1;
  props.designLifeYears = 25;
  props.fatigueCategory = "C";
  props.environment = "outdoor-urban";
  const nested = {};
  for (const k of filler) nested[k] = 2;
  nested.designLifeYears = 30;
  nested.fatigueCategory = "D";
  props.vehicle = nested;
  assert.ok(Object.keys(props).length > 80, "fixture node really has >80 props keys");
  const ir = { design: { id: "rich5", name: "TEST rich joint" }, materials: {},
    nodes: [{ id: "J1", kind: "Joint", name: "rich joint", props }],
    edges: [], loadCases: [] };
  insertBuild(db, "bld_rich5_parent", "u1", ir);
  shareAllow(db, "bld_rich5_parent");
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_rich5_parent" });
  assert.equal(child.ok, true, child.message);
  const joint = loadBuild(db, child.buildId, "u2").plan.ir.nodes[0];
  assert.equal(joint.props.designLifeYears, 25, "designLifeYears past the old cap retained");
  assert.equal(joint.props.fatigueCategory, "C", "fatigueCategory past the old cap retained");
  assert.equal(joint.props.environment, "outdoor-urban", "environment past the old cap retained");
  assert.equal(joint.props.vehicle.designLifeYears, 30, "nested designLifeYears retained");
  assert.equal(joint.props.vehicle.fatigueCategory, "D", "nested fatigueCategory retained");
});

test("pass5 catalogue examples: pipe/chemistry/tipping/conduction inputs carry sanitized, sub-ids genericise, tokens cannot launder", () => {
  const { db } = setup();
  const ir = { design: { id: "cat5", name: "TEST catalogue examples" }, materials: {},
    nodes: [
      { id: "LOOP", kind: "Part", name: "garden line", props: { pipeNetwork: {
        fluid: { density: "998 kg/m3", viscosity: "1 cP", source: "SECRETsource" },
        nodes: [{ id: "SECRETTANK", head: "2 m" }, { id: "OUT", head: "0 m" }],
        links: [{ id: "SECRETHOSE", from: "SECRETTANK", to: "OUT", type: "pipe",
          diameter: "3/4 in", length: "20 ft", roughness: "0.0015 mm" }],
        minFlow: [{ link: "SECRETHOSE", value: "5 gpm", source: "SECRETperson" }] } } },
      { id: "BURNER", kind: "Part", name: "burner", props: { chemistry: {
        op: "equilibrium", mechanism: "gri30.yaml", fuel: "CH4:1",
        oxidizer: "O2:1, N2:3.76", phi: 1, T0: "300 K", P0: "1 atm" } } },
      { id: "TOKCHEM", kind: "Part", name: "token chemistry", props: { chemistry: {
        op: "SECRET op", mechanism: "SECRET.yaml", fuel: "SECRET:1",
        oxidizer: "Acme:1", phi: 1 } } },
      { id: "LAMP", kind: "Assembly", name: "desk lamp", props: { tipping: {
        base: "BASEPART", masses: [{ mass: "600 g", at: ["250 mm", 0, "450 mm"] }],
        tiltRequired: { value: "10 deg", source: "SECRETperson" } } } },
      { id: "BASEPART", kind: "Part", name: "base",
        geometry: { shape: "box", length: "200 mm", width: "200 mm", height: "20 mm" } },
      { id: "WALL", kind: "Part", name: "wall", props: { conduction: {
        left: { type: "T", T: "35 °F" },
        right: { type: "conv", h: "10 W/m²K", Tinf: "90 °F" } } } },
    ],
    edges: [{ from: "LAMP", to: "BASEPART", type: "CONTAINS" }], loadCases: [] };
  insertBuild(db, "bld_cat5_parent", "u1", ir);
  shareAllow(db, "bld_cat5_parent");
  const view = sharedDesignView(db, { userId: "u2", buildId: "bld_cat5_parent" });
  assert.equal(view.ok, true, view.message);
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_cat5_parent" });
  assert.equal(child.ok, true, child.message);
  const childIr = loadBuild(db, child.buildId, "u2").plan.ir;
  assert.deepEqual(view.design.parts, childIr.nodes, "view parts == copy parts (catalogue)");
  const pipe = childIr.nodes.find((n) => n.props?.pipeNetwork).props.pipeNetwork;
  assert.equal(pipe.fluid.density, "998 kg/m3");
  assert.equal(pipe.fluid.viscosity, "1 cP");
  assert.equal(pipe.nodes.length, 2);
  assert.equal(pipe.nodes[0].head, "2 m");
  assert.equal(pipe.links[0].from, pipe.nodes[0].id, "pipe from remapped");
  assert.equal(pipe.links[0].to, pipe.nodes[1].id, "pipe to remapped");
  assert.equal(pipe.links[0].roughness, "0.0015 mm");
  assert.equal(pipe.minFlow[0].link, pipe.links[0].id, "minFlow link remapped");
  assert.equal(pipe.minFlow[0].value, "5 gpm");
  const chem = childIr.nodes.find((n) => n.props?.chemistry?.mechanism).props.chemistry;
  assert.deepEqual(chem, { op: "equilibrium", mechanism: "gri30.yaml",
    fuel: "CH4:1", oxidizer: "O2:1, N2:3.76", phi: 1, T0: "300 K", P0: "1 atm" });
  const tokChem = childIr.nodes.filter((n) => n.props?.chemistry)
    .map((n) => n.props.chemistry).find((c) => !c.mechanism);
  assert.deepEqual(tokChem, { phi: 1 }, "token chemistry strings all dropped");
  const lamp = childIr.nodes.find((n) => n.props?.tipping);
  const base = childIr.nodes.find((n) => n.kind === "Part" && n.geometry?.shape === "box");
  assert.equal(lamp.props.tipping.base, base.id, "tipping base remapped to copy part");
  assert.deepEqual(lamp.props.tipping.masses[0].at, ["250 mm", 0, "450 mm"]);
  assert.equal(lamp.props.tipping.tiltRequired.value, "10 deg");
  const wall = childIr.nodes.find((n) => n.props?.conduction).props.conduction;
  assert.equal(wall.left.T, "35 °F");
  assert.equal(wall.right.Tinf, "90 °F");
  const blob = JSON.stringify(childIr) + JSON.stringify(view);
  assert.ok(!blob.includes("SECRET"), "no planted secret in copy/view");
});

// ── Pass 6 pins: F2-AUDIT-5 defects 1–2 ─────────────────────────────────

test("pass6 geometry completeness: every declared geometry key (catalogue examples, shapes contract, cad-body, geometry reads, shape params) is carried or named dropped", async () => {
  const fam = await import("../lib/conkay/build/family-tree.js");
  const { FAMILY_COPY_GEOMETRY_KEYS, FAMILY_COPY_GEOMETRY_SECTION_KEYS,
    FAMILY_COPY_DROPPED_GEOMETRY_KEYS } = fam;
  assert.ok(FAMILY_COPY_GEOMETRY_KEYS instanceof Set, "geometry key set exported");
  assert.ok(FAMILY_COPY_GEOMETRY_SECTION_KEYS instanceof Set, "section key set exported");
  assert.ok(FAMILY_COPY_DROPPED_GEOMETRY_KEYS
    && typeof FAMILY_COPY_DROPPED_GEOMETRY_KEYS === "object", "dropped geometry map exported");
  const { readdirSync, readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const libDir = fileURLToPath(new URL("../lib/conkay/", import.meta.url));
  const topKeys = new Set();
  const sectionKeys = new Set();
  // Catalogue example geometry + section keys.
  const catalogue = await import("../lib/conkay/build/catalogue-domains.js");
  const catalogueMain = await import("../lib/conkay/build/catalogue.js");
  const collect = (o, depth = 0) => {
    if (!o || typeof o !== "object" || depth > 8) return;
    if (Array.isArray(o.nodes)) {
      for (const node of o.nodes) {
        if (node?.geometry) {
          for (const k of Object.keys(node.geometry)) topKeys.add(k);
          if (Array.isArray(node.geometry.sections)) {
            for (const s of node.geometry.sections) {
              for (const k of Object.keys(s || {})) sectionKeys.add(k);
            }
          }
        }
      }
      return;
    }
    for (const v of Object.values(o)) collect(v, depth + 1);
  };
  collect(catalogue); collect(catalogueMain);
  // Shape params (design-ir SHAPES + SHAPE_OPTIONAL cad-body lengths/numbers).
  const { SHAPES, SHAPE_OPTIONAL } = await import("../lib/conkay/compiler/design-ir.js");
  for (const params of Object.values(SHAPES)) for (const k of params) topKeys.add(k);
  for (const opt of Object.values(SHAPE_OPTIONAL)) {
    for (const k of [...(opt.lengths || []), ...(opt.numbers || [])]) topKeys.add(k);
  }
  const { CAD_BODY_OPTIONAL } = await import("../lib/conkay/cad/body-params.js");
  for (const k of [...CAD_BODY_OPTIONAL.lengths, ...CAD_BODY_OPTIONAL.numbers]) topKeys.add(k);
  topKeys.add("skinOffset"); // required cad-body geometry (design-ir)
  // Shapes contract: raw.<key> / section s.<key> reads in compileProfileShape.
  const shapesSrc = readFileSync(`${libDir}geometry/shapes.js`, "utf8");
  const compileSrc = shapesSrc.slice(shapesSrc.indexOf("compileProfileShape"),
    shapesSrc.indexOf("// ── properties"));
  for (const m of compileSrc.matchAll(/\braw\.([A-Za-z][A-Za-z0-9_]*)/g)) topKeys.add(m[1]);
  for (const m of compileSrc.matchAll(/\bs\.([A-Za-z][A-Za-z0-9_]*)/g)) sectionKeys.add(m[1]);
  for (const m of compileSrc.matchAll(/\.circle\.([A-Za-z][A-Za-z0-9_]*)/g)) sectionKeys.add(m[1]);
  // geometry.X reads + "geometry.X" paths + Kind.geometry.X schema keys.
  const walkDir = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walkDir(`${dir}/${e.name}`);
      else if (e.name.endsWith(".js")) {
        const text = readFileSync(`${dir}/${e.name}`, "utf8");
        for (const m of text.matchAll(/\.geometry\??\.([A-Za-z][A-Za-z0-9_]*)/g)) topKeys.add(m[1]);
        for (const m of text.matchAll(/"geometry\.([A-Za-z][A-Za-z0-9_]*)"/g)) topKeys.add(m[1]);
        for (const m of text.matchAll(/"[A-Z][A-Za-z]*\.geometry\.([A-Za-z][A-Za-z0-9_]*)"/g)) topKeys.add(m[1]);
      }
    }
  };
  walkDir(libDir.replace(/\/$/, ""));
  const schema = JSON.parse(readFileSync(
    `${libDir}compiler/schemas/bolt-joint-inputs.v1.json`, "utf8"));
  for (const field of Object.keys(schema.fields || {})) {
    const m = field.match(/^[A-Z][A-Za-z]*\.geometry\.([A-Za-z][A-Za-z0-9_]*)$/);
    if (m) topKeys.add(m[1]);
  }
  const unaccountedTop = [...topKeys]
    .filter((k) => !FAMILY_COPY_GEOMETRY_KEYS.has(k)
      && !(k in FAMILY_COPY_DROPPED_GEOMETRY_KEYS)).sort();
  assert.deepEqual(unaccountedTop, [],
    `geometry keys neither carried nor named dropped: ${unaccountedTop.join(", ")}`);
  const unaccountedSec = [...sectionKeys]
    .filter((k) => !FAMILY_COPY_GEOMETRY_SECTION_KEYS.has(k)
      && !(k in FAMILY_COPY_DROPPED_GEOMETRY_KEYS)).sort();
  assert.deepEqual(unaccountedSec, [],
    `section keys neither carried nor named dropped: ${unaccountedSec.join(", ")}`);
  for (const [k, reason] of Object.entries(FAMILY_COPY_DROPPED_GEOMETRY_KEYS)) {
    assert.ok(typeof reason === "string" && reason.length > 8, `dropped geometry ${k} needs a reason`);
    assert.ok(!FAMILY_COPY_GEOMETRY_KEYS.has(k) && !FAMILY_COPY_GEOMETRY_SECTION_KEYS.has(k),
      `dropped geometry ${k} must not also be carried`);
  }
});

test("pass6 profile/cad-body geometry: extrude/revolve/loft/cad-body/shell retained view+copy; copy opens and re-runs same counts; tokens cannot launder", async () => {
  const { db } = setup();
  const { openDesign } = await import("../lib/conkay/index.js");
  const { CAD_BODY_OPTIONAL } = await import("../lib/conkay/cad/body-params.js");
  const cadGeometry = { shape: "cad-body", thickness: "2 mm", skinOffset: "5 mm" };
  CAD_BODY_OPTIONAL.lengths.forEach((k, i) => { cadGeometry[k] = `${10 + i} mm`; });
  CAD_BODY_OPTIONAL.numbers.forEach((k, i) => { cadGeometry[k] = i + 1; });
  const ir = {
    design: { id: "geo6", name: "TEST profile geometry" },
    materials: {},
    nodes: [
      { id: "BRACKET", kind: "Part", name: "bracket", material: "steel-a36",
        geometry: { shape: "extrude", length: "6 mm", fillet: "2 mm",
          profile: [[0, 0], ["200 mm", 0], ["200 mm", "100 mm"], [0, "100 mm"]],
          holes: [{ circle: { at: ["25 mm", "25 mm"], diameter: "10 mm" } },
            [["150 mm", "25 mm"], ["180 mm", "25 mm"], ["180 mm", "75 mm"], ["150 mm", "75 mm"]]] },
        props: { axis: "z" } },
      { id: "CUP", kind: "Part", name: "cup", material: "steel-a36",
        geometry: { shape: "revolve", angle: 270, wall: "3 mm",
          outline: [[0, 0], ["40 mm", 0], ["50 mm", "80 mm"]] } },
      { id: "KNOB", kind: "Part", name: "knob", material: "steel-a36",
        geometry: { shape: "revolve", angle: 360,
          profile: [[0, 0], ["30 mm", 0], ["30 mm", "20 mm"], [0, "20 mm"]] } },
      { id: "WING", kind: "Part", name: "wing", material: "steel-a36",
        geometry: { shape: "loft", skin: "2 mm", sections: [
          { at: 0, shape: "naca", chord: "300 mm", naca: "2412", twist: 2, offset: [0, 0] },
          { at: "1 m", shape: "naca", chord: "200 mm", naca: "0012", twist: -1,
            offset: ["50 mm", "20 mm"] }] } },
      { id: "HULL", kind: "Part", name: "hull", material: "steel-a36",
        geometry: { shape: "loft", sections: [
          { at: 0, shape: "rect", width: "400 mm", height: "200 mm", offset: [0, 0] },
          { at: "2 m", shape: "ellipse", width: "200 mm", height: "100 mm",
            offset: ["10 mm", "30 mm"] }] } },
      { id: "BODY", kind: "Part", name: "body shell", geometry: cadGeometry },
      { id: "SHELL", kind: "Part", name: "shell", material: "steel-a36",
        geometry: { shape: "shell", area: "2 m²", thickness: "3 mm" } },
      { id: "TOKGEO", kind: "Part", name: "token geometry",
        geometry: { shape: "extrude", length: "6 mm", secretField: "SECRETfield",
          profile: [[0, 0], ["SECRETcoord", 0], ["100 mm", "50 mm"]],
          holes: [{ circle: { at: ["SECRETat", "10 mm"], diameter: "SECRETdia" } }] },
        props: { axis: "z" } },
      { id: "TOKLOFT", kind: "Part", name: "token loft",
        geometry: { shape: "loft", sections: [
          { at: "SECRETat", shape: "SECRETshape", chord: "SECRETchord",
            naca: "SECRETnaca", twist: "SECRETtwist", offset: ["SECREToff", 0] },
          { at: "1 m", shape: "rect", width: "100 mm", height: "50 mm" }] } },
      { id: "TOKCAD", kind: "Part", name: "token cad",
        geometry: { shape: "cad-body", thickness: "2 mm", skinOffset: "SECRETskin",
          tailExtension: "SECRETtail", stationCount: "SECRETstations" } },
    ],
    edges: [], loadCases: [],
  };
  insertBuild(db, "bld_geo6_parent", "u1", ir);
  shareAllow(db, "bld_geo6_parent");
  const view = sharedDesignView(db, { userId: "u2", buildId: "bld_geo6_parent" });
  assert.equal(view.ok, true, view.message);
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_geo6_parent" });
  assert.equal(child.ok, true, child.message);
  const childIr = loadBuild(db, child.buildId, "u2").plan.ir;
  assert.deepEqual(view.design.parts, childIr.nodes, "view parts == copy parts (geometry)");
  const byShape = (shape, nth = 0) => childIr.nodes
    .filter((n) => n.geometry?.shape === shape)[nth];
  const bracket = byShape("extrude");
  assert.deepEqual(bracket.geometry.profile,
    [[0, 0], ["200 mm", 0], ["200 mm", "100 mm"], [0, "100 mm"]], "extrude profile retained");
  assert.deepEqual(bracket.geometry.holes[0],
    { circle: { at: ["25 mm", "25 mm"], diameter: "10 mm" } }, "circle hole retained");
  assert.equal(bracket.geometry.holes[1].length, 4, "polygon hole retained");
  assert.equal(bracket.geometry.fillet, "2 mm");
  const cup = byShape("revolve", 0);
  assert.deepEqual(cup.geometry.outline, [[0, 0], ["40 mm", 0], ["50 mm", "80 mm"]],
    "revolve outline retained");
  assert.equal(cup.geometry.angle, 270, "revolve angle retained");
  assert.equal(cup.geometry.wall, "3 mm");
  const knob = byShape("revolve", 1);
  assert.equal(knob.geometry.profile.length, 4, "revolve profile retained");
  const wing = byShape("loft", 0);
  assert.deepEqual(wing.geometry.sections[0],
    { at: 0, shape: "naca", chord: "300 mm", naca: "2412", twist: 2, offset: [0, 0] },
    "loft root section retained whole");
  assert.deepEqual(wing.geometry.sections[1].offset, ["50 mm", "20 mm"], "loft offset retained");
  assert.equal(wing.geometry.sections[1].twist, -1);
  const hull = byShape("loft", 1);
  assert.equal(hull.geometry.sections[0].shape, "rect");
  assert.equal(hull.geometry.sections[1].shape, "ellipse");
  assert.equal(hull.geometry.sections[1].width, "200 mm");
  const body = byShape("cad-body", 0);
  for (const k of ["thickness", "skinOffset", ...CAD_BODY_OPTIONAL.lengths,
    ...CAD_BODY_OPTIONAL.numbers]) {
    assert.equal(body.geometry[k], cadGeometry[k], `cad-body geometry.${k} retained`);
  }
  assert.equal(Object.keys(body.geometry).length, 42,
    "all 42 cad-body geometry keys retained (shape + thickness + skinOffset + 25 lengths + 14 numbers)");
  const shell = byShape("shell");
  assert.equal(shell.geometry.area, "2 m²", "shell area retained");
  // Copy opens and re-runs to the same counts as the original (token nodes
  // excluded both sides — they never opened).
  const legit = (x) => ({ ...x, nodes: x.nodes.slice(0, 7) });
  const origOpen = openDesign(legit(ir));
  assert.equal(origOpen.ok, true, JSON.stringify(origOpen.errors));
  const copyOpen = openDesign(legit(childIr));
  assert.equal(copyOpen.ok, true, JSON.stringify(copyOpen.errors));
  // Same runs and verdicts, except cost.part: the material label
  // genericises, so the copy has no price per kg and cost is honestly
  // NOT_COMPUTED (money off; same seam class as corrosion genericisation).
  const statusByRun = (session, nodes) => new Map(session.results().map((r) => {
    const idx = nodes.findIndex((n) => r.runId.endsWith(`@${n.id}`));
    return [`${r.runId.replace(/@.*/, "")}@${idx}`, r.status];
  }));
  const origStatus = statusByRun(origOpen.session, legit(ir).nodes);
  const copyStatus = statusByRun(copyOpen.session, legit(childIr).nodes);
  assert.equal(copyStatus.size, origStatus.size, "same solver run count");
  for (const [run, status] of origStatus) {
    if (run.startsWith("cost.part@")) {
      assert.equal(copyStatus.get(run), "NOT_COMPUTED",
        `${run}: generic material has no price, cost honestly not computed`);
    } else {
      assert.equal(copyStatus.get(run), status, `${run}: copy verdict matches original`);
    }
  }
  shareAllow(db, child.buildId, "u2");
  const grandchild = copyBuildVersion(db, { userId: "u3", buildId: child.buildId });
  assert.equal(grandchild.ok, true, grandchild.message);
  for (const [id, owner] of [[child.buildId, "u2"], [grandchild.buildId, "u3"]]) {
    const blob = JSON.stringify(db.prepare("SELECT * FROM conkay_builds WHERE id = ?").get(id))
      + JSON.stringify(loadBuild(db, id, owner))
      + JSON.stringify(sharedDesignView(db, { userId: owner, buildId: id }));
    assert.ok(!blob.includes("SECRET"), `${id} laundered a geometry token`);
  }
  const gBracket = loadBuild(db, grandchild.buildId, "u3").plan.ir.nodes
    .find((n) => n.geometry?.shape === "extrude");
  assert.equal(gBracket.geometry.profile.length, 4, "profile survives grandchild");
  const gBody = loadBuild(db, grandchild.buildId, "u3").plan.ir.nodes
    .find((n) => n.geometry?.shape === "cad-body");
  assert.equal(gBody.geometry.tailExtension, cadGeometry.tailExtension,
    "cad-body lengths survive grandchild");
});

test("pass6 quantity units: middle-dot/superscript SI quantities carry props + loadCases; unknown-unit token drops", async () => {
  const { db } = setup();
  const { openDesign } = await import("../lib/conkay/index.js");
  const coords = [{ x: 0.03, y: 0.025 }, { x: 0.09, y: 0.025 },
    { x: 0.03, y: 0.075 }, { x: 0.09, y: 0.075 }];
  const ir = {
    design: { id: "qty6", name: "TEST quantity units" },
    materials: {},
    nodes: [
      { id: "J1", kind: "Joint", name: "joint", props: { kind: "bearing",
        shearPlanes: 1, holeDiameter: 0.011, edgeDistance: 0.04, spacing: 0.06,
        boltCoordinates: coords, moment: "0.003 kN·m" } },
      { id: "P1", kind: "Plate", name: "plate", material: "steel-a36",
        geometry: { shape: "plate", length: "200 mm", width: "120 mm", thickness: "10 mm" } },
      { id: "B1", kind: "Bolt", name: "bolt", material: "astm-a325",
        geometry: { shape: "bolt", diameter: "10 mm", length: "40 mm" },
        props: { grade: "astm-a490", qty: 4, stressArea: 58e-6 } },
      { id: "WALL", kind: "Part", name: "wall", props: { conduction: {
        left: { type: "T", T: "35 °F" },
        right: { type: "conv", h: "10 W/m²K", Tinf: "90 °F" } },
        pushImpulseNs: "5 kg·m/s" } },
      { id: "TOKQ", kind: "Part", name: "token quantity",
        geometry: { shape: "box", length: "3 SECRETunit", width: "1 m", height: "1 m" },
        props: { moment: "3 SECRETunit", velocity: "5 SECRETunit/s" } },
    ],
    edges: [{ from: "J1", to: "P1", type: "CONTAINS" },
      { from: "J1", to: "B1", type: "CONTAINS" }],
    loadCases: [{ id: "LC1", loads: [{ target: "J1", shear: "5 kN", moment: "3 N·m" },
      { target: "TOKQ", moment: "3 SECRETunit" }] }],
  };
  insertBuild(db, "bld_qty6_parent", "u1", ir);
  shareAllow(db, "bld_qty6_parent");
  const view = sharedDesignView(db, { userId: "u2", buildId: "bld_qty6_parent" });
  assert.equal(view.ok, true, view.message);
  const child = copyBuildVersion(db, { userId: "u2", buildId: "bld_qty6_parent" });
  assert.equal(child.ok, true, child.message);
  const childIr = loadBuild(db, child.buildId, "u2").plan.ir;
  assert.deepEqual(view.design.parts, childIr.nodes, "view parts == copy parts (quantities)");
  const joint = childIr.nodes.find((n) => n.kind === "Joint");
  assert.equal(joint.props.moment, "0.003 kN·m", "props moment with middle dot retained");
  const wall = childIr.nodes.find((n) => n.props?.conduction);
  assert.equal(wall.props.conduction.right.h, "10 W/m²K", "superscript heat-transfer unit retained");
  assert.equal(wall.props.pushImpulseNs, "5 kg·m/s", "compound middle-dot unit retained");
  const loads = childIr.loadCases[0].loads;
  const jointLoad = loads.find((l) => l.target === joint.id);
  assert.equal(jointLoad.moment, "3 N·m", "declared moment load retained");
  assert.equal(jointLoad.shear, "5 kN");
  assert.ok(!JSON.stringify(childIr).includes("SECRET"), "unknown-unit token dropped everywhere");
  assert.ok(!JSON.stringify(view).includes("SECRET"), "view drops unknown-unit token");
  // Copy re-runs bolt-group (moment drives distribution) to original status.
  const jointOnly = (x) => ({ ...x,
    nodes: x.nodes.filter((n) => ["Joint", "Plate", "Bolt"].includes(n.kind)),
    edges: x.edges,
    loadCases: x.loadCases.map((c) => ({ ...c,
      loads: c.loads.filter((l) => x.nodes.some((n) => n.id === l.target
        && n.kind === "Joint")) })) });
  const origOpen = openDesign(jointOnly(ir));
  assert.equal(origOpen.ok, true, JSON.stringify(origOpen.errors));
  const copyOpen = openDesign(jointOnly(childIr));
  assert.equal(copyOpen.ok, true, JSON.stringify(copyOpen.errors));
  const origGroup = origOpen.session.result("joint.bolt-group-distribution@J1");
  const copyGroup = copyOpen.session.result(`joint.bolt-group-distribution@${joint.id}`);
  assert.equal(copyGroup.status, origGroup.status,
    `bolt-group copy ${copyGroup.status} != original ${origGroup.status}`);
  shareAllow(db, child.buildId, "u2");
  const grandchild = copyBuildVersion(db, { userId: "u3", buildId: child.buildId });
  assert.equal(grandchild.ok, true, grandchild.message);
  const gIr = loadBuild(db, grandchild.buildId, "u3").plan.ir;
  assert.equal(gIr.loadCases[0].loads.find((l) => l.moment)?.moment, "3 N·m",
    "moment load survives grandchild");
  assert.ok(!JSON.stringify(gIr).includes("SECRET"), "grandchild drops unknown-unit token");
});
