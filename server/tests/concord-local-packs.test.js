// Concord Local workspace packs + classroom pins — publish/list/
// private/fork lineage, install propose-only (mock executor and a
// real binding), traversal/never-list/executable refusals, price>0
// money_off, exec-widening refusal, classroom locked-input tamper,
// required-check missing, submit receipt, cross-user submission
// list refusal, persistence sanitize, and the HTTP routes.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  _resetBindingsForTests,
  _setBindingDepsForTests,
  bindWorkspace,
  declareLensWorkspaceNeed,
} from "../lib/concord-local/bindings.js";
import {
  _resetForTests as resetPacks,
  _setPackDepsForTests,
  forkPack,
  getPack,
  hydratePacks,
  installPack,
  listPacks,
  publishPack,
  sanitizePackRecord,
  serializePacks,
  validatePackManifest,
} from "../lib/concord-local/packs.js";
import {
  _resetForTests as resetClassroom,
  createAssignment,
  getAssignment,
  hydrateAssignments,
  installAssignment,
  listAssignments,
  listSubmissions,
  serializeAssignments,
  submitAssignment,
  submissionReceiptHash,
} from "../lib/concord-local/classroom-local.js";
import { mountConcordLocal } from "../routes/concord-local.js";

const sha256 = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

let calls;
let bound; // `${userId}\0${lensId}` the mock executor serves
function resetWorld() {
  resetPacks();
  resetClassroom();
  _resetBindingsForTests();
  delete globalThis._concordSTATE;
  delete process.env.CONCORD_MONEY_LIVE;
  calls = [];
  bound = new Set(["alice\0code", "student1\0code", "student2\0code"]);
  _setPackDepsForTests({
    executorForBinding: (userId, lensId) => (bound.has(`${userId}\0${lensId}`)
      ? {
        execute: async (tool, input) => {
          calls.push({ userId, lensId, tool, input });
          return { ok: true, tool, op: "propose", proposalId: `prop_${input.path}` };
        },
      }
      : null),
  });
}
beforeEach(resetWorld);
afterEach(() => {
  resetPacks();
  resetClassroom();
  _resetBindingsForTests();
  delete globalThis._concordSTATE;
  delete process.env.CONCORD_MONEY_LIVE;
});

const starterPack = (overrides = {}) => ({
  name: "Bracket Starter",
  version: "1.0.0",
  description: "A starter bracket workspace",
  price: 0,
  lensBindings: [{ lensId: "code", mode: "read+propose" }],
  files: [
    { path: "README.md", content: "# Bracket\n" },
    { path: "inputs/spec.txt", content: "locked spec\n" },
    { path: "src/main.js", content: "export {};\n" },
  ],
  solverChains: [{ name: "mass-check", steps: [{ solver: "mass", inputs: { material: "alu" } }] }],
  docs: "Start from README.md",
  ...overrides,
});

describe("packs publish/list/private/fork", () => {
  it("publishes a price-0 pack with dtu + lineage + manifest hash", () => {
    const r = publishPack({ userId: "alice", pack: starterPack() });
    assert.equal(r.ok, true);
    assert.equal(r.pack.price, 0);
    assert.equal(r.pack.visibility, "public");
    assert.equal(r.pack.dtu.kind, "workspace-pack");
    assert.equal(r.pack.dtu.price, 0);
    assert.equal(r.pack.dtu.manifestHash, r.pack.manifest.manifestHash);
    assert.match(r.pack.manifest.manifestHash, /^[0-9a-f]{64}$/);
    assert.deepEqual(r.pack.lineage, { parentId: null, rootId: r.pack.id, generation: 0 });
    assert.equal(r.pack.manifest.fileCount, 3);
    assert.equal(r.pack.files.length, 3);
  });

  it("refuses anonymous publish/list/get/fork/install", async () => {
    const { pack } = publishPack({ userId: "alice", pack: starterPack() });
    for (const anon of [null, undefined, "", "anon", "anonymous", "guest"]) {
      assert.equal(publishPack({ userId: anon, pack: starterPack() }).code, "auth_required");
      assert.equal(listPacks({ userId: anon }).code, "auth_required");
      assert.equal(getPack({ userId: anon, packId: pack.id }).code, "auth_required");
      assert.equal(forkPack({ userId: anon, packId: pack.id }).code, "auth_required");
      assert.equal((await installPack({ userId: anon, packId: pack.id, lensId: "code" })).code, "auth_required");
    }
  });

  it("private packs are owner-only; others read not-found and list excludes them", () => {
    const priv = publishPack({ userId: "alice", pack: starterPack({ name: "Secret", visibility: "private" }) }).pack;
    const pub = publishPack({ userId: "alice", pack: starterPack({ name: "Open" }) }).pack;
    assert.equal(getPack({ userId: "bob", packId: priv.id }).status, 404);
    assert.equal(getPack({ userId: "bob", packId: priv.id }).code, "pack_not_found");
    assert.equal(forkPack({ userId: "bob", packId: priv.id }).code, "pack_not_found");
    assert.deepEqual(listPacks({ userId: "bob" }).packs.map((p) => p.id), [pub.id]);
    assert.equal(listPacks({ userId: "alice" }).packs.length, 2);
    // List views carry no file contents.
    assert.equal(listPacks({ userId: "alice" }).packs[0].files, undefined);
  });

  it("fork keeps root, bumps generation, changes owner", () => {
    const src = publishPack({ userId: "alice", pack: starterPack() }).pack;
    const fork1 = forkPack({ userId: "bob", packId: src.id }).pack;
    assert.equal(fork1.ownerId, "bob");
    assert.deepEqual(fork1.lineage, { parentId: src.id, rootId: src.id, generation: 1 });
    const fork2 = forkPack({ userId: "carol", packId: fork1.id, name: "Bracket Remix" }).pack;
    assert.deepEqual(fork2.lineage, { parentId: fork1.id, rootId: src.id, generation: 2 });
    assert.equal(fork2.name, "Bracket Remix");
    assert.equal(fork2.files.length, 3);
  });

  it("templates alias works and lens mode is capped at the lens max", () => {
    const r = publishPack({
      userId: "alice",
      pack: starterPack({
        files: undefined,
        templates: { "a.md": "hi\n" },
        // conkay_design maxMode is read+write; ask read+write on a
        // lens capped lower via a declared mode above cap:
        lensBindings: [{ lensId: "conkay_design", mode: "read+write" }],
      }),
    });
    assert.equal(r.ok, true);
    assert.equal(r.pack.files[0].path, "a.md");
    // Mode above the lens cap is capped down, never honoured.
    declareLensWorkspaceNeed("readonly_lens", { label: "Read Only", maxMode: "read" });
    const capped = validatePackManifest(starterPack({
      lensBindings: [{ lensId: "readonly_lens", mode: "read+write" }],
    }));
    assert.equal(capped.ok, true);
    assert.equal(capped.manifest.lensBindings[0].mode, "read");
    assert.equal(capped.manifest.lensBindings[0].exec, false);
  });
});

describe("packs validation refusals", () => {
  it("price > 0 is money_off, and paid_packs_not_supported when money live", () => {
    const off = publishPack({ userId: "alice", pack: starterPack({ price: 5 }) });
    assert.equal(off.ok, false);
    assert.equal(off.code, "money_off");
    process.env.CONCORD_MONEY_LIVE = "1";
    _setPackDepsForTests({ moneyLive: () => process.env.CONCORD_MONEY_LIVE === "1" });
    const live = publishPack({ userId: "alice", pack: starterPack({ price: 5 }) });
    assert.equal(live.code, "paid_packs_not_supported");
    // Price 0 still publishes with money live; fees untouched.
    assert.equal(publishPack({ userId: "alice", pack: starterPack({ price: 0 }) }).ok, true);
  });

  it("invalid prices refuse", () => {
    for (const price of [-1, NaN, Infinity, "5"]) {
      assert.equal(publishPack({ userId: "alice", pack: starterPack({ price }) }).code, "invalid_price");
    }
  });

  it("traversal and never-list paths refuse", () => {
    for (const path of ["../escape.txt", "a/../../b.txt", ".env", ".ssh/id_rsa", "secrets/key.pem", "/abs.txt"]) {
      const r = publishPack({ userId: "alice", pack: starterPack({ files: [{ path, content: "x\n" }] }) });
      assert.equal(r.ok, false, path);
    }
    const never = publishPack({ userId: "alice", pack: starterPack({ files: [{ path: ".env", content: "x\n" }] }) });
    assert.ok(never.errors.some((e) => e.code === "never_listed"));
    const trav = publishPack({ userId: "alice", pack: starterPack({ files: [{ path: "../x.txt", content: "x\n" }] }) });
    assert.ok(trav.errors.some((e) => e.code === "path_traversal"));
  });

  it("executable and hook paths refuse", () => {
    for (const path of ["run.sh", "bin/tool.exe", "lib.dll", "a/b.PS1", "x.jar", ".git/hooks/pre-commit", "setup.msi"]) {
      const r = publishPack({ userId: "alice", pack: starterPack({ files: [{ path, content: "x\n" }] }) });
      assert.equal(r.ok, false, path);
      assert.ok(r.errors.some((e) => e.code === "executable_not_allowed"), path);
    }
    // A markdown file merely mentioning an exe is fine.
    assert.equal(publishPack({
      userId: "alice",
      pack: starterPack({ files: [{ path: "notes.exe.md", content: "x\n" }] }),
    }).ok, true);
  });

  it("duplicate paths refuse (via package validation)", () => {
    const r = publishPack({
      userId: "alice",
      pack: starterPack({ files: [{ path: "a.md", content: "1\n" }, { path: "A.md", content: "2\n" }] }),
    });
    assert.equal(r.ok, false);
  });

  it("exec:true in a lensBinding is refused — packs cannot widen exec", () => {
    const r = publishPack({
      userId: "alice",
      pack: starterPack({ lensBindings: [{ lensId: "code", mode: "read+write", exec: true }] }),
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, "exec_not_allowed_in_pack");
  });

  it("unknown lens and bad mode refuse", () => {
    assert.equal(publishPack({
      userId: "alice", pack: starterPack({ lensBindings: [{ lensId: "nope_lens", mode: "read" }] }),
    }).code, "unknown_lens");
    assert.equal(publishPack({
      userId: "alice", pack: starterPack({ lensBindings: [{ lensId: "code", mode: "root" }] }),
    }).code, "invalid_mode");
  });

  it("solver chains are capped data: count, steps, functions, size", () => {
    const tooMany = publishPack({
      userId: "alice",
      pack: starterPack({ solverChains: Array.from({ length: 21 }, (_, i) => ({ name: `c${i}`, steps: [] })) }),
    });
    assert.equal(tooMany.ok, false);
    const tooManySteps = publishPack({
      userId: "alice",
      pack: starterPack({ solverChains: [{ name: "c", steps: Array.from({ length: 51 }, () => ({})) }] }),
    });
    assert.equal(tooManySteps.ok, false);
    const fn = publishPack({
      userId: "alice",
      pack: starterPack({ solverChains: [{ name: "c", steps: [{ run: () => 1 }] }] }),
    });
    assert.equal(fn.code, "solver_chain_not_data");
    const huge = publishPack({
      userId: "alice",
      pack: starterPack({ solverChains: [{ name: "c", steps: [{ blob: "x".repeat(70 * 1024) }] }] }),
    });
    assert.equal(huge.ok, false);
  });
});

describe("pack install (propose-only)", () => {
  it("proposes files + generated .concord/workspace.json, applied:false", async () => {
    const { pack } = publishPack({ userId: "alice", pack: starterPack() });
    const r = await installPack({ userId: "alice", packId: pack.id, lensId: "code" });
    assert.equal(r.ok, true);
    assert.equal(r.applied, false);
    assert.equal(r.status, "proposed");
    const paths = calls.map((c) => c.input.path);
    assert.deepEqual(paths.sort(), [".concord/workspace.json", "README.md", "inputs/spec.txt", "src/main.js"]);
    assert.ok(calls.every((c) => c.tool === "file_write" && c.input.op === "propose"));
    const ws = JSON.parse(calls.find((c) => c.input.path === ".concord/workspace.json").input.content);
    assert.equal(ws.packId, pack.id);
    assert.equal(ws.version, "1.0.0");
    assert.equal(ws.manifestHash, pack.manifest.manifestHash);
    assert.deepEqual(ws.lensBindings, [{ lensId: "code", mode: "read+propose", exec: false }]);
    assert.deepEqual(ws.lineage, pack.lineage);
  });

  it("no binding is an honest refusal, nothing proposed", async () => {
    const { pack } = publishPack({ userId: "alice", pack: starterPack() });
    const r = await installPack({ userId: "bob", packId: pack.id, lensId: "code" });
    assert.equal(r.ok, false);
    assert.equal(r.code, "binding_not_found");
    assert.equal(r.applied, false);
    assert.equal(calls.length, 0);
  });

  it("installs through a real lens binding (mock grant deps)", async () => {
    resetPacks(); // restore real executorForBinding dep
    const grantCalls = [];
    _setBindingDepsForTests({
      tier1Grants: (u) => (u === "alice" ? [{ id: "ws_a", name: "alice-repo", mode: "read+write" }] : []),
      tier2Grants: () => [],
      tier1Executor: () => ({
        execute: async (tool, input) => {
          grantCalls.push({ tool, input });
          return { ok: true, tool, op: "propose", proposalId: `p_${input.path}` };
        },
      }),
      tier2Executor: () => null,
      policy: () => ({ maxGrantMode: "read+write", execAllowed: true }),
    });
    assert.equal(bindWorkspace({ userId: "alice", lensId: "code", tier: 1, workspaceId: "ws_a" }).ok, true);
    const { pack } = publishPack({ userId: "alice", pack: starterPack() });
    const r = await installPack({ userId: "alice", packId: pack.id, lensId: "code" });
    assert.equal(r.ok, true);
    assert.equal(r.applied, false);
    assert.equal(grantCalls.length, 4);
    assert.ok(grantCalls.every((c) => c.input.workspaceId === "ws_a" && c.input.op === "propose"));
  });
});

describe("pack persistence sanitize", () => {
  it("serialize/hydrate round-trips; priced or never-listed records refuse whole", () => {
    const { pack } = publishPack({ userId: "alice", pack: starterPack() });
    const snapshot = serializePacks();
    resetPacks();
    assert.equal(hydratePacks(snapshot), 1);
    assert.equal(getPack({ userId: "alice", packId: pack.id }).ok, true);

    const priced = JSON.parse(JSON.stringify(snapshot[0]));
    priced.price = 9;
    assert.equal(sanitizePackRecord(priced), null);
    const never = JSON.parse(JSON.stringify(snapshot[0]));
    never.files = [{ path: ".env", content: "SECRET=1\n" }];
    assert.equal(sanitizePackRecord(never), null);
    const exe = JSON.parse(JSON.stringify(snapshot[0]));
    exe.files = [{ path: "run.sh", content: "rm -rf /\n" }];
    assert.equal(sanitizePackRecord(exe), null);
    // Manifest hash is recomputed, not trusted from the snapshot.
    const lying = JSON.parse(JSON.stringify(snapshot[0]));
    lying.manifest.manifestHash = "0".repeat(64);
    assert.equal(sanitizePackRecord(lying).manifest.manifestHash, pack.manifest.manifestHash);
  });

  it("mirrors into STATE.concordLocalPacks", () => {
    globalThis._concordSTATE = {};
    publishPack({ userId: "alice", pack: starterPack() });
    assert.equal(globalThis._concordSTATE.concordLocalPacks.length, 1);
    assert.equal(globalThis._concordSTATE.concordLocalPacks[0].price, 0);
  });
});

// ── Classroom ────────────────────────────────────────────────────────
function makeAssignment(overrides = {}) {
  const r = createAssignment({
    teacherId: "teacher1",
    title: "Bracket lab",
    pack: starterPack(),
    lockedInputs: [{ path: "inputs/spec.txt" }],
    requiredChecks: [
      { id: "report", label: "Report present", path: "report.md" },
      { id: "tests-pass", label: "Tests pass" },
    ],
    ...overrides,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.assignment;
}
const goodManifest = () => ([
  { path: "inputs/spec.txt", sha256: sha256("locked spec\n"), bytes: 12 },
  { path: "report.md", sha256: sha256("# done\n"), bytes: 7 },
  { path: "src/main.js", sha256: sha256("export {};\n"), bytes: 11 },
]);

describe("classroom assignments", () => {
  it("teacher publishes inline pack; locked hash computed from pack", () => {
    const a = makeAssignment();
    assert.equal(a.role, "teacher");
    assert.equal(a.status, "published");
    assert.deepEqual(a.lockedInputs, [{ path: "inputs/spec.txt", sha256: sha256("locked spec\n") }]);
    assert.equal(a.submissionCount, 0);
    // Students see it published, without submission count.
    const seen = getAssignment({ userId: "student1", assignmentId: a.id }).assignment;
    assert.equal(seen.role, "student");
    assert.equal(seen.submissionCount, undefined);
    assert.equal(listAssignments({ userId: "student1" }).assignments.length, 1);
    assert.equal(listAssignments({ userId: null }).code, "auth_required");
  });

  it("references an existing public/own pack; private other pack not found", () => {
    const priv = publishPack({ userId: "alice", pack: starterPack({ visibility: "private" }) }).pack;
    const refused = createAssignment({ teacherId: "teacher1", title: "X", packId: priv.id });
    assert.equal(refused.code, "pack_not_found");
    const own = createAssignment({ teacherId: "alice", title: "X", packId: priv.id });
    assert.equal(own.ok, true);
  });

  it("locked input must exist in pack and caller hash must match", () => {
    const missing = createAssignment({
      teacherId: "teacher1", title: "X", pack: starterPack(),
      lockedInputs: [{ path: "inputs/nope.txt" }],
    });
    assert.equal(missing.code, "locked_input_not_in_pack");
    const lying = createAssignment({
      teacherId: "teacher1", title: "X", pack: starterPack(),
      lockedInputs: [{ path: "inputs/spec.txt", sha256: "0".repeat(64) }],
    });
    assert.equal(lying.code, "locked_input_hash_mismatch");
  });

  it("requiredChecks shape validated", () => {
    for (const requiredChecks of [
      [{ label: "no id" }],
      [{ id: "x" }],
      [{ id: "x", label: "a" }, { id: "x", label: "dupe" }],
      [{ id: "x", label: "a", path: "../escape.md" }],
      [{ id: "x", label: "a", path: ".env" }],
    ]) {
      const r = createAssignment({ teacherId: "teacher1", title: "X", pack: starterPack(), requiredChecks });
      assert.equal(r.ok, false, JSON.stringify(requiredChecks));
    }
  });

  it("student install proposes pack + .concord/assignment.json, applied:false", async () => {
    const a = makeAssignment();
    const r = await installAssignment({ studentId: "student1", assignmentId: a.id, lensId: "code" });
    assert.equal(r.ok, true);
    assert.equal(r.applied, false);
    assert.equal(r.assignmentId, a.id);
    const paths = calls.map((c) => c.input.path);
    assert.ok(paths.includes(".concord/workspace.json"));
    assert.ok(paths.includes(".concord/assignment.json"));
    const manifest = JSON.parse(calls.find((c) => c.input.path === ".concord/assignment.json").input.content);
    assert.equal(manifest.assignmentId, a.id);
    assert.deepEqual(manifest.lockedInputs, a.lockedInputs);
    assert.equal(manifest.requiredChecks.length, 2);
    // Unbound student: honest refusal.
    const refused = await installAssignment({ studentId: "student9", assignmentId: a.id, lensId: "code" });
    assert.equal(refused.code, "binding_not_found");
    assert.equal(refused.applied, false);
  });
});

describe("classroom submissions", () => {
  it("submit returns a canonical receipt; teacher lists, student lists own", () => {
    const a = makeAssignment();
    const manifest = goodManifest();
    const r = submitAssignment({ studentId: "student1", assignmentId: a.id, filesManifest: manifest });
    assert.equal(r.ok, true);
    assert.equal(r.submission.status, "submitted");
    assert.equal(r.submission.late, false);
    assert.equal(r.submission.receiptHash, submissionReceiptHash(a.id, "student1", manifest));
    // Receipt is order-insensitive over the manifest.
    const shuffled = [...manifest].reverse();
    assert.equal(submissionReceiptHash(a.id, "student1", shuffled), r.submission.receiptHash);

    assert.equal(listSubmissions({ userId: "teacher1", assignmentId: a.id }).submissions.length, 1);
    assert.equal(listSubmissions({ userId: "student1", assignmentId: a.id }).submissions.length, 1);
  });

  it("locked-input tamper and omission refuse", () => {
    const a = makeAssignment();
    const tampered = goodManifest().map((f) => (f.path === "inputs/spec.txt"
      ? { ...f, sha256: sha256("tampered\n") } : f));
    const r = submitAssignment({ studentId: "student1", assignmentId: a.id, filesManifest: tampered });
    assert.equal(r.ok, false);
    assert.equal(r.code, "locked_input_changed");
    const omitted = goodManifest().filter((f) => f.path !== "inputs/spec.txt");
    assert.equal(
      submitAssignment({ studentId: "student1", assignmentId: a.id, filesManifest: omitted }).code,
      "locked_input_missing",
    );
  });

  it("required check path missing refuses and names the check", () => {
    const a = makeAssignment();
    const noReport = goodManifest().filter((f) => f.path !== "report.md");
    const r = submitAssignment({ studentId: "student1", assignmentId: a.id, filesManifest: noReport });
    assert.equal(r.ok, false);
    assert.equal(r.code, "required_check_missing");
    assert.deepEqual(r.missingChecks, [{ id: "report", label: "Report present", path: "report.md" }]);
  });

  it("manifest paths validate: never-list, traversal, bad hash, dupes", () => {
    const a = makeAssignment();
    const withPath = (path) => [...goodManifest(), { path, sha256: sha256("x"), bytes: 1 }];
    assert.equal(submitAssignment({ studentId: "s", assignmentId: a.id, filesManifest: withPath(".env") }).code, "never_listed");
    assert.equal(submitAssignment({ studentId: "s", assignmentId: a.id, filesManifest: withPath("../x.txt") }).code, "path_traversal");
    assert.equal(submitAssignment({
      studentId: "s", assignmentId: a.id,
      filesManifest: [...goodManifest(), { path: "x.md", sha256: "nope", bytes: 1 }],
    }).code, "invalid_sha256");
    assert.equal(submitAssignment({
      studentId: "s", assignmentId: a.id,
      filesManifest: [...goodManifest(), goodManifest()[0]],
    }).code, "duplicate_path");
  });

  it("late submissions are accepted and labelled late", () => {
    const a = makeAssignment({ dueAt: "2026-12-01T00:00:00.000Z" });
    const onTime = submitAssignment({
      studentId: "student1", assignmentId: a.id, filesManifest: goodManifest(),
      now: Date.parse("2026-11-30T00:00:00.000Z"),
    });
    assert.equal(onTime.submission.late, false);
    const late = submitAssignment({
      studentId: "student1", assignmentId: a.id, filesManifest: goodManifest(),
      now: Date.parse("2026-12-02T00:00:00.000Z"),
    });
    assert.equal(late.ok, true);
    assert.equal(late.submission.late, true);
  });

  it("cross-user submission list: student never sees another's; scope=all refused", () => {
    const a = makeAssignment();
    submitAssignment({ studentId: "student1", assignmentId: a.id, filesManifest: goodManifest() });
    submitAssignment({ studentId: "student2", assignmentId: a.id, filesManifest: goodManifest() });
    const mine = listSubmissions({ userId: "student1", assignmentId: a.id });
    assert.equal(mine.submissions.length, 1);
    assert.equal(mine.submissions[0].studentId, "student1");
    const all = listSubmissions({ userId: "student1", assignmentId: a.id, scope: "all" });
    assert.equal(all.ok, false);
    assert.equal(all.code, "submissions_forbidden");
    // Another teacher is not this assignment's teacher.
    assert.equal(listSubmissions({ userId: "teacher2", assignmentId: a.id, scope: "all" }).code, "submissions_forbidden");
    assert.equal(listSubmissions({ userId: "teacher2", assignmentId: a.id }).submissions.length, 0);
    assert.equal(listSubmissions({ userId: "teacher1", assignmentId: a.id, scope: "all" }).submissions.length, 2);
  });

  it("assignment persistence round-trips with submissions; STATE mirror", () => {
    globalThis._concordSTATE = {};
    const a = makeAssignment();
    submitAssignment({ studentId: "student1", assignmentId: a.id, filesManifest: goodManifest() });
    assert.equal(globalThis._concordSTATE.concordLocalAssignments.length, 1);
    const snapshot = serializeAssignments();
    resetClassroom();
    assert.equal(hydrateAssignments(snapshot), 1);
    assert.equal(listSubmissions({ userId: "teacher1", assignmentId: a.id }).submissions.length, 1);
    // Malformed snapshot records drop, not crash.
    assert.equal(hydrateAssignments([{ id: "x" }, null, "junk"]), 0);
  });
});

// ── Routes ───────────────────────────────────────────────────────────
function fakeApp() {
  const routes = [];
  const app = {};
  for (const method of ["get", "post", "put", "delete"]) {
    app[method] = (path, ...handlers) => routes.push({ method, path, handlers });
  }
  return { app, routes };
}
async function call(routes, method, path, { user, body = {}, query = {} } = {}) {
  const route = routes.find((r) => r.method === method && r.path === path);
  assert.ok(route, `${method} ${path} mounted`);
  const params = {};
  // Only :id / :lensId style params used here; caller passes via body.__params
  Object.assign(params, body.__params || {});
  const req = { user: user ? { id: user } : null, body, query, params, headers: {} };
  const res = {
    statusCode: 200,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };
  // auth handler is a pass-through when requireAuth is not supplied
  for (const handler of route.handlers) {
    let nextCalled = false;
    await handler(req, res, () => { nextCalled = true; });
    if (!nextCalled) break;
  }
  return res;
}

describe("pack + classroom routes", () => {
  it("mounts and serves the pack/classroom endpoints", async () => {
    const { app, routes } = fakeApp();
    mountConcordLocal(app, {});
    for (const [method, path] of [
      ["get", "/api/local/packs"], ["post", "/api/local/packs"],
      ["get", "/api/local/packs/:id"], ["post", "/api/local/packs/:id/fork"],
      ["post", "/api/local/packs/:id/install"],
      ["get", "/api/local/classroom/assignments"], ["post", "/api/local/classroom/assignments"],
      ["post", "/api/local/classroom/assignments/:id/install"],
      ["post", "/api/local/classroom/assignments/:id/submit"],
      ["get", "/api/local/classroom/assignments/:id/submissions"],
    ]) {
      assert.ok(routes.some((r) => r.method === method && r.path === path), `${method} ${path}`);
    }

    const published = await call(routes, "post", "/api/local/packs", { user: "alice", body: starterPack() });
    assert.equal(published.statusCode, 200);
    const packId = published.payload.pack.id;

    const priced = await call(routes, "post", "/api/local/packs", { user: "alice", body: starterPack({ price: 3 }) });
    assert.equal(priced.statusCode, 403);
    assert.equal(priced.payload.code, "money_off");

    const listed = await call(routes, "get", "/api/local/packs", { user: "bob" });
    assert.equal(listed.payload.packs.length, 1);

    const forked = await call(routes, "post", "/api/local/packs/:id/fork", {
      user: "bob", body: { __params: { id: packId } },
    });
    assert.equal(forked.payload.pack.lineage.generation, 1);

    const installed = await call(routes, "post", "/api/local/packs/:id/install", {
      user: "alice", body: { __params: { id: packId }, lensId: "code" },
    });
    assert.equal(installed.statusCode, 200);
    assert.equal(installed.payload.applied, false);

    const unbound = await call(routes, "post", "/api/local/packs/:id/install", {
      user: "bob", body: { __params: { id: packId }, lensId: "code" },
    });
    assert.equal(unbound.statusCode, 409);
    assert.equal(unbound.payload.code, "binding_not_found");

    const created = await call(routes, "post", "/api/local/classroom/assignments", {
      user: "teacher1",
      body: {
        title: "Bracket lab", packId,
        lockedInputs: [{ path: "inputs/spec.txt" }],
        requiredChecks: [{ id: "report", label: "Report", path: "report.md" }],
      },
    });
    assert.equal(created.statusCode, 200);
    const assignmentId = created.payload.assignment.id;

    const submitted = await call(routes, "post", "/api/local/classroom/assignments/:id/submit", {
      user: "student1",
      body: { __params: { id: assignmentId }, filesManifest: goodManifest() },
    });
    assert.equal(submitted.statusCode, 200);
    assert.match(submitted.payload.submission.receiptHash, /^[0-9a-f]{64}$/);

    const forbidden = await call(routes, "get", "/api/local/classroom/assignments/:id/submissions", {
      user: "student2", body: { __params: { id: assignmentId } }, query: { scope: "all" },
    });
    assert.equal(forbidden.statusCode, 403);

    const teacherList = await call(routes, "get", "/api/local/classroom/assignments/:id/submissions", {
      user: "teacher1", body: { __params: { id: assignmentId } },
    });
    assert.equal(teacherList.payload.submissions.length, 1);
  });
});
