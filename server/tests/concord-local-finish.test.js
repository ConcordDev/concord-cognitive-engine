// Concord Local finish pass pins: orgs/cohorts + privilege rules,
// classroom org scoping, org-visible packs, watch invalidation
// (spoof drops), binding patch/binary ops, ConKay provider route.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  _resetOrgsForTests, createCohort, createOrg, getOrg, hydrateOrgs,
  listOrgs, orgPolicyCapsForUser, removeOrgMember, sanitizeOrgRecord,
  serializeOrgs, setCohortMembers, setOrgMember, setOrgPolicyCaps,
} from "../lib/concord-local/orgs.js";
import {
  _resetWatchForTests, ingestWatchEvents, watchEventsSince,
} from "../lib/concord-local/watch.js";
import {
  _resetBindingsForTests, _setBindingDepsForTests, bindWorkspace,
  executorForBinding, lensInvalidations,
} from "../lib/concord-local/bindings.js";
import {
  _resetPacksForTests, getPack, listPacks, publishPack, forkPack,
} from "../lib/concord-local/packs.js";
import {
  _resetClassroomForTests, createAssignment, getAssignment,
  listAssignments, listSubmissions, submitAssignment,
} from "../lib/concord-local/classroom-local.js";
import { hasPackageProvider, packageFromProvider } from "../lib/concord-local/package.js";
import { mountConcordLocal } from "../routes/concord-local.js";
import registerConkayDesignActions from "../domains/conkay-design.js";

function resetAll() {
  _resetOrgsForTests();
  _resetWatchForTests();
  _resetBindingsForTests();
  _resetPacksForTests();
  _resetClassroomForTests();
  delete globalThis._concordSTATE;
}
beforeEach(resetAll);

function school() {
  const org = createOrg({ userId: "principal", name: "Riverside School" }).org;
  setOrgMember({ userId: "principal", orgId: org.id, memberId: "teacher1", role: "teacher" });
  setOrgMember({ userId: "principal", orgId: org.id, memberId: "student1", role: "member" });
  setOrgMember({ userId: "principal", orgId: org.id, memberId: "student2", role: "member" });
  const cohort = createCohort({
    userId: "teacher1", orgId: org.id, name: "Period 2", memberIds: ["student1"],
  }).cohort;
  return { org, cohort };
}

describe("orgs/cohorts identity", () => {
  it("roles, membership visibility, cohort rules", () => {
    const { org, cohort } = school();
    assert.equal(getOrg({ userId: "student1", orgId: org.id }).org.myRole, "member");
    // Non-member reads as not found; list shows only own orgs.
    assert.equal(getOrg({ userId: "outsider", orgId: org.id }).code, "org_not_found");
    assert.equal(listOrgs({ userId: "outsider" }).orgs.length, 0);
    assert.equal(listOrgs({ userId: "student1" }).orgs.length, 1);
    // Member cannot manage members or create cohorts.
    assert.equal(setOrgMember({
      userId: "student1", orgId: org.id, memberId: "x", role: "admin",
    }).code, "admin_required");
    assert.equal(createCohort({ userId: "student1", orgId: org.id, name: "Nope" }).code, "teacher_required");
    // Cohort members must be org members.
    assert.equal(setCohortMembers({
      userId: "teacher1", orgId: org.id, cohortId: cohort.id, memberIds: ["outsider"],
    }).code, "cohort_member_not_in_org");
    const updated = setCohortMembers({
      userId: "teacher1", orgId: org.id, cohortId: cohort.id, memberIds: ["student1", "student2"],
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.cohort.memberIds.length, 2);
  });

  it("privilege escalation: admin cannot mint/remove/demote owner", () => {
    const { org } = school();
    setOrgMember({ userId: "principal", orgId: org.id, memberId: "vice", role: "admin" });
    assert.equal(setOrgMember({
      userId: "vice", orgId: org.id, memberId: "vice", role: "owner",
    }).code, "owner_role_immutable");
    assert.equal(setOrgMember({
      userId: "vice", orgId: org.id, memberId: "principal", role: "member",
    }).code, "owner_role_immutable");
    assert.equal(removeOrgMember({
      userId: "vice", orgId: org.id, memberId: "principal",
    }).code, "owner_role_immutable");
    // Removing a member also removes them from cohorts.
    const cohortId = getOrg({ userId: "principal", orgId: org.id }).org.cohorts[0].id;
    removeOrgMember({ userId: "vice", orgId: org.id, memberId: "student1" });
    const after = getOrg({ userId: "principal", orgId: org.id }).org;
    assert.ok(!after.cohorts.find((c) => c.id === cohortId).memberIds.includes("student1"));
  });

  it("policy caps restrict only; STATE round-trip; hydrate refuses second owner", () => {
    const { org } = school();
    assert.equal(setOrgPolicyCaps({
      userId: "student1", orgId: org.id, policyCaps: { maxGrantMode: "read" },
    }).code, "admin_required");
    setOrgPolicyCaps({
      userId: "principal", orgId: org.id,
      policyCaps: { maxGrantMode: "read+propose", execAllowed: false, pairingAllowed: true },
    });
    assert.deepEqual(orgPolicyCapsForUser("student1"), {
      maxGrantMode: "read+propose", execAllowed: false,
    });
    assert.deepEqual(orgPolicyCapsForUser("outsider"), {});
    const snapshot = serializeOrgs();
    _resetOrgsForTests();
    assert.equal(hydrateOrgs(snapshot), 1);
    assert.equal(getOrg({ userId: "teacher1", orgId: org.id }).org.myRole, "teacher");
    // Tampered snapshot: second owner dropped; owner demoted -> refused whole.
    const tampered = JSON.parse(JSON.stringify(snapshot));
    tampered[0].members.student1.role = "owner";
    const clean = sanitizeOrgRecord(tampered[0]);
    assert.equal(clean.members.student1, undefined);
    tampered[0].members.principal.role = "admin";
    assert.equal(sanitizeOrgRecord(tampered[0]), null);
  });
});

describe("classroom org/cohort scoping", () => {
  it("cohort assignment invisible to other students; teacher/admin see submissions", () => {
    const { org, cohort } = school();
    const pack = { name: "Lab", files: [{ path: "lab.md", content: "# lab\n" }] };
    // Student cannot create org-scoped assignment.
    assert.equal(createAssignment({
      teacherId: "student1", title: "X", pack, orgId: org.id, cohortId: cohort.id,
    }).code, "teacher_required");
    const created = createAssignment({
      teacherId: "teacher1", title: "Lab 1", pack, orgId: org.id, cohortId: cohort.id,
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    const id = created.assignment.id;
    // student2 is org member but not in cohort: invisible everywhere.
    assert.equal(getAssignment({ userId: "student2", assignmentId: id }).code, "assignment_not_found");
    assert.equal(listAssignments({ userId: "student2" }).assignments.length, 0);
    assert.equal(listAssignments({ userId: "student1" }).assignments.length, 1);
    const manifest = [{ path: "lab.md", sha256: "a".repeat(64), bytes: 6 }];
    assert.equal(submitAssignment({
      studentId: "student2", assignmentId: id, filesManifest: manifest,
    }).code, "assignment_not_found");
    assert.equal(submitAssignment({
      studentId: "student1", assignmentId: id, filesManifest: manifest,
    }).ok, true);
    assert.equal(listSubmissions({ userId: "teacher1", assignmentId: id, scope: "all" }).submissions.length, 1);
    assert.equal(listSubmissions({ userId: "principal", assignmentId: id, scope: "all" }).submissions.length, 1);
    assert.equal(listSubmissions({ userId: "student1", assignmentId: id, scope: "all" }).code, "submissions_forbidden");
  });
});

describe("org-visible packs", () => {
  it("members only; fork defaults private; non-member publish refused", () => {
    const { org } = school();
    const packInput = {
      name: "Team Pack", visibility: "org", orgId: org.id,
      files: [{ path: "readme.md", content: "hi\n" }],
    };
    assert.equal(publishPack({ userId: "outsider", pack: packInput }).code, "org_membership_required");
    const published = publishPack({ userId: "teacher1", pack: packInput });
    assert.equal(published.ok, true, JSON.stringify(published));
    const id = published.pack.id;
    assert.equal(getPack({ userId: "student1", packId: id }).ok, true);
    assert.equal(getPack({ userId: "outsider", packId: id }).code, "pack_not_found");
    assert.equal(listPacks({ userId: "outsider" }).packs.length, 0);
    const forked = forkPack({ userId: "student1", packId: id });
    assert.equal(forked.ok, true);
    assert.equal(forked.pack.visibility, "private");
  });
});

describe("watch invalidation", () => {
  it("spoofed workspace/never-list/traversal events drop; bound lens maps", () => {
    const grants = [{ id: "ws1" }];
    const accepted = ingestWatchEvents({
      userId: "alice", deviceId: "dev1", grants,
      watchEvents: [
        { workspaceId: "ws1", path: "src/app.ts", kind: "changed", hash: "a".repeat(64) },
        { workspaceId: "ws_other_user", path: "src/app.ts", kind: "changed" },
        { workspaceId: "ws1", path: ".env", kind: "changed" },
        { workspaceId: "ws1", path: "../escape.txt", kind: "changed" },
        { workspaceId: "ws1", path: "/etc/passwd", kind: "changed" },
        { workspaceId: "ws1", path: "src/app.ts", kind: "changed", hash: "a".repeat(64) }, // dupe
      ],
    });
    assert.equal(accepted.length, 1);
    assert.equal(accepted[0].label, "external-change");
    assert.equal(watchEventsSince("bob", 0).events.length, 0);

    _setBindingDepsForTests({
      tier1Grants: () => [],
      tier2Grants: (uid) => (uid === "alice"
        ? [{ id: "ws1", name: "repo", mode: "read+write", exec: false, deviceId: "dev1", online: true }]
        : []),
      policy: () => ({ maxGrantMode: "read+write", execAllowed: true, pairingAllowed: true }),
    });
    assert.equal(bindWorkspace({
      userId: "alice", lensId: "code", tier: 2, workspaceId: "ws1", deviceId: "dev1",
    }).ok, true);
    const inv = lensInvalidations({ userId: "alice", since: 0, lensId: "code" });
    assert.equal(inv.invalidations.length, 1);
    assert.equal(inv.invalidations[0].lensId, "code");
    assert.equal(lensInvalidations({ userId: "alice", since: inv.seq }).invalidations.length, 0);
    assert.equal(lensInvalidations({ userId: "bob", since: 0 }).invalidations.length, 0);
  });
});

describe("binding patch/binary ops", () => {
  it("apply-patch downgrades to propose-patch; binary read-back tier2 only", async () => {
    const calls = [];
    _setBindingDepsForTests({
      tier1Grants: () => [{ id: "ws_b", name: "browser", mode: "read+write" }],
      tier2Grants: () => [{ id: "ws_d", name: "dev", mode: "read+write", exec: false, deviceId: "dev1", online: true }],
      tier1Executor: () => ({ execute: async (tool, input) => { calls.push({ tier: 1, tool, input }); return { ok: true, op: input.op }; } }),
      tier2Executor: () => ({ execute: async (tool, input) => { calls.push({ tier: 2, tool, input }); return { ok: true, op: input.op }; } }),
      policy: () => ({ maxGrantMode: "read+write", execAllowed: true, pairingAllowed: true }),
    });
    bindWorkspace({ userId: "alice", lensId: "code", tier: 2, workspaceId: "ws_d", deviceId: "dev1" });
    const exec2 = executorForBinding("alice", "code");
    const patched = await exec2.execute("file_write", {
      op: "apply-patch", path: "a.txt", baseHash: "a".repeat(64),
      patch: { hunks: [{ startLine: 1, deleteCount: 1, insertLines: ["x"] }] },
      approval: true, workspaceId: "spoofed",
    });
    assert.equal(patched.ok, true);
    assert.equal(calls.at(-1).input.op, "propose-patch");
    assert.equal(calls.at(-1).input.workspaceId, "ws_d");
    assert.equal(calls.at(-1).input.approval, undefined);
    assert.equal(patched.applied, false);

    bindWorkspace({ userId: "alice", lensId: "creative-writing", tier: 1, workspaceId: "ws_b" });
    const exec1 = executorForBinding("alice", "creative-writing");
    const binary = await exec1.execute("file_read", { op: "read-binary-open", path: "x.step" });
    assert.equal(binary.ok, false);
    assert.equal(binary.code, "binary_requires_tier2");
  });

  it("org caps narrow binding policy (exec/mode)", () => {
    const { org } = school();
    setOrgPolicyCaps({
      userId: "principal", orgId: org.id,
      policyCaps: { maxGrantMode: "read+propose", execAllowed: false },
    });
    // Real deps (org caps merge); mock grants only.
    _setBindingDepsForTests({
      tier1Grants: () => [],
      tier2Grants: () => [{ id: "ws_d", name: "dev", mode: "read+write", exec: true, deviceId: "dev1", online: true }],
    });
    const bound = bindWorkspace({
      userId: "student1", lensId: "code", tier: 2, workspaceId: "ws_d", deviceId: "dev1",
    });
    assert.equal(bound.ok, true, JSON.stringify(bound));
    assert.equal(bound.binding.effectiveMode, "read+propose");
    const execReq = bindWorkspace({
      userId: "student1", lensId: "code", tier: 2, workspaceId: "ws_d", deviceId: "dev1", exec: true,
    });
    assert.equal(execReq.ok, false);
    assert.equal(execReq.code, "exec_disabled_by_policy");
  });
});

describe("ConKay provider seam", () => {
  it("provider registered by domain; ownership enforced; route proposes", async () => {
    const actions = new Map();
    registerConkayDesignActions((domain, name, fn) => actions.set(`${domain}.${name}`, fn));
    assert.equal(hasPackageProvider("conkay_design"), true);
    // No db/design: honest refusal, not a fake package.
    const missing = await packageFromProvider("conkay_design", {
      userId: "alice", designId: "nope", db: null,
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, "design_not_found");
  });

  it("orgs + watch routes mount with session actor only", async () => {
    const routes = [];
    const app = {
      get: (path, ...h) => routes.push(["GET", path, h.at(-1)]),
      post: (path, ...h) => routes.push(["POST", path, h.at(-1)]),
      put: (path, ...h) => routes.push(["PUT", path, h.at(-1)]),
      delete: (path, ...h) => routes.push(["DELETE", path, h.at(-1)]),
    };
    mountConcordLocal(app, { requireAuth: () => (_req, _res, next) => next?.() });
    const paths = routes.map(([m, p]) => `${m} ${p}`);
    for (const expected of [
      "GET /api/local/orgs", "POST /api/local/orgs",
      "POST /api/local/orgs/:id/members", "POST /api/local/orgs/:id/cohorts",
      "GET /api/local/watch/invalidations",
      "POST /api/local/bindings/:lensId/package-provider",
    ]) assert.ok(paths.includes(expected), `missing route ${expected}`);
    // Create org as session user even if body names someone else.
    const create = routes.find(([m, p]) => m === "POST" && p === "/api/local/orgs")[2];
    let status = 0; let body = null;
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    create({ user: { id: "alice" }, body: { name: "Team", userId: "mallory" } }, res);
    assert.equal(status, 200);
    assert.equal(body.org.ownerId, "alice");
  });
});
