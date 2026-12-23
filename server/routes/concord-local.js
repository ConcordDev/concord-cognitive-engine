// Concord Local Tier 2 routes — thin express wrapper over the
// framework-agnostic registry (lib/concord-local/tier2-registry.js).
//
//   POST   /api/local/pair/start        user auth → { code, expiresAt }
//   POST   /api/local/pair/claim        pairing code → { deviceId, deviceToken, userId }
//   POST   /api/local/device/heartbeat  device auth { grants, paused, version, watchEvents? }
//   GET    /api/local/device/poll?wait=ms device auth → { call }
//   POST   /api/local/device/result     device auth { callId, result }
//   GET    /api/local/devices           user auth → { devices }
//   DELETE /api/local/devices/:id       user auth → revoke
//   POST   /api/local/devices/:id/challenge       user auth { workspaceId? } → root spot-check now
//   POST   /api/local/devices/:id/root-reconfirm  user auth { workspaceId?, confirm:true } → accept changed root
//   POST   /api/local/device/approvals        device auth → queue phone approval
//   GET    /api/local/device/approvals/:id?wait=ms device auth → status (+token once)
//   POST   /api/local/device/approvals/:id/consume device auth → single-use report
//   GET    /api/local/approvals               user auth → own approvals (phone/web)
//   POST   /api/local/approvals/:id/decide    user auth { decision, via }
//   GET    /api/local/policy                  user auth → effective institution caps
//   PUT    /api/local/policy                  owner/admin → set caps
//   GET    /api/local/bindings                user auth → { needs, bindings, availableGrants, policy }
//   POST   /api/local/bindings                user auth { lensId, tier, workspaceId, deviceId?, mode?, exec? } → { binding }
//   DELETE /api/local/bindings/:lensId        user auth → { lensId, removed }
//   POST   /api/local/bindings/:lensId/package user auth { name, files } → propose package (never applied)
//   POST   /api/local/bindings/:lensId/package-provider user auth { designId?, binaryFiles? } → lens provider package → propose
//   GET    /api/local/packs                  user auth → { packs } (public + own private)
//   POST   /api/local/packs                  user auth { name, version?, price:0, visibility?, lensBindings?, files|templates, solverChains?, docs? } → { pack }
//   GET    /api/local/packs/:id              user auth → { pack } (private: owner only, else 404)
//   POST   /api/local/packs/:id/fork         user auth { name?, visibility? } → { pack }
//   POST   /api/local/packs/:id/install      user auth { lensId } → propose into bound workspace (never applied)
//   GET    /api/local/classroom/assignments  user auth → { assignments } (own taught + published)
//   POST   /api/local/classroom/assignments  user auth { title, packId|pack, lockedInputs?, requiredChecks?, dueAt? } → { assignment }
//   POST   /api/local/classroom/assignments/:id/install user auth { lensId } → propose pack + assignment manifest
//   POST   /api/local/classroom/assignments/:id/submit  user auth { filesManifest } → { submission } with receipt hash
//   GET    /api/local/classroom/assignments/:id/submissions user auth → teacher: all; student: own (?scope=all non-teacher → 403)
//   GET    /api/local/watch/invalidations?since=&lensId= user auth → external-change hints for bound lenses
//   GET/POST /api/local/orgs              user auth → own orgs / create (creator is owner)
//   GET    /api/local/orgs/:id            member only (non-member → 404)
//   PUT    /api/local/orgs/:id/policy-caps owner/admin → restrict-only caps
//   POST   /api/local/orgs/:id/members    owner/admin { memberId, role } (never owner)
//   DELETE /api/local/orgs/:id/members/:memberId owner/admin (never owner)
//   POST   /api/local/orgs/:id/cohorts    teacher+ { name, memberIds? }
//   PUT    /api/local/orgs/:id/cohorts/:cohortId/members teacher+ { memberIds }
//
// Device auth is `Authorization: Bearer <deviceToken>` + `x-device-id`;
// the token is verified against its stored hash in the registry and
// dies on revoke. The claim/heartbeat/result POSTs carry no user
// session, so server.js lists them in WRITE_AUTH_PUBLIC_PATHS — the
// pairing code / device token is the access control, checked here.

import {
  authenticateDevice,
  challengeDevice,
  claimPairing,
  heartbeat,
  listDevices,
  poll,
  reconfirmRoot,
  revokeDevice,
  startPairing,
  submitResult,
} from "../lib/concord-local/tier2-registry.js";
import {
  consumeApproval,
  createApproval,
  decideApproval,
  listApprovals,
  pollApproval,
} from "../lib/concord-local/approvals.js";
import { effectivePolicy, setPolicy } from "../lib/concord-local/policy.js";
import {
  bindWorkspace,
  executorForBinding,
  lensInvalidations,
  listBindings,
  unbindWorkspace,
} from "../lib/concord-local/bindings.js";
import {
  createCohort,
  createOrg,
  getOrg,
  listOrgs,
  removeOrgMember,
  setCohortMembers,
  setOrgMember,
  setOrgPolicyCaps,
} from "../lib/concord-local/orgs.js";
import { packageFromProvider, proposePackage } from "../lib/concord-local/package.js";
import {
  forkPack,
  getPack,
  installPack,
  listPacks,
  publishPack,
} from "../lib/concord-local/packs.js";
import {
  createAssignment,
  installAssignment,
  listAssignments,
  listSubmissions,
  submitAssignment,
} from "../lib/concord-local/classroom-local.js";

function send(res, envelope) {
  // A failure's `status` is its HTTP code. On success it is part of the answer
  // ("approved"), and the paired computer waits for it.
  if (envelope.ok) return res.status(200).json(envelope);
  const { status, ...body } = envelope;
  return res.status(status || 400).json(body);
}
const userIdOf = (req) => req.user?.id || req.user?.userId || null;
function deviceAuthOf(req) {
  const header = String(req.headers?.authorization || "");
  const deviceToken = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return { deviceId: String(req.headers?.["x-device-id"] || ""), deviceToken };
}

/** A device-channel call carrying a valid device token. Used by the anonymous rate limiter: a
 *  paired computer polls and answers all day, so it must not share the 30/min signed-out budget. */
export function isPairedDeviceRequest(req) {
  return req.path.startsWith("/api/local/device/") && !!authenticateDevice(deviceAuthOf(req));
}

export function mountConcordLocal(app, { requireAuth } = {}) {
  if (!app || typeof app.get !== "function") {
    throw new Error("mountConcordLocal: Express app required");
  }
  const auth = typeof requireAuth === "function" ? requireAuth() : (_req, _res, next) => next();
  const body = (req) => (req.body && typeof req.body === "object" ? req.body : {});

  app.post("/api/local/pair/start", auth, (req, res) =>
    send(res, startPairing({ userId: userIdOf(req) })));

  app.post("/api/local/pair/claim", (req, res) => {
    const b = body(req);
    return send(res, claimPairing({
      code: b.code, deviceName: b.deviceName, platform: b.platform, publicKeyB64: b.publicKeyB64,
      ip: req.ip || req.socket?.remoteAddress || null,
    }));
  });

  app.post("/api/local/device/heartbeat", (req, res) => {
    const b = body(req);
    return send(res, heartbeat({
      ...deviceAuthOf(req),
      grants: b.grants, printers: b.printers, paused: b.paused, version: b.version, watchEvents: b.watchEvents,
    }));
  });

  app.get("/api/local/device/poll", async (req, res) => {
    const waitMs = Math.min(Math.max(Number(req.query?.wait) || 0, 0), 25_000);
    return send(res, await poll({ ...deviceAuthOf(req), waitMs }));
  });

  app.post("/api/local/device/result", (req, res) => {
    const b = body(req);
    return send(res, submitResult({ ...deviceAuthOf(req), callId: b.callId, result: b.result }));
  });

  app.get("/api/local/devices", auth, (req, res) =>
    send(res, listDevices({ userId: userIdOf(req) })));

  app.delete("/api/local/devices/:id", auth, (req, res) =>
    send(res, revokeDevice({ userId: userIdOf(req), deviceId: req.params?.id })));

  // Root spot-checks: owner-only. The daemon answers over its normal
  // poll/result channel; there is no model/agent route to either verb.
  app.post("/api/local/devices/:id/challenge", auth, async (req, res) => {
    const b = body(req);
    return send(res, await challengeDevice({
      userId: userIdOf(req), deviceId: req.params?.id, workspaceId: b.workspaceId,
    }));
  });

  app.post("/api/local/devices/:id/root-reconfirm", auth, (req, res) => {
    const b = body(req);
    return send(res, reconfirmRoot({
      userId: userIdOf(req), deviceId: req.params?.id,
      workspaceId: b.workspaceId, confirm: b.confirm,
    }));
  });

  // Phone approvals: daemon side is device-auth (under the write-auth
  // exempt /api/local/device/ prefix); decide/list are the signed-in
  // person. The model has no route to either.
  app.post("/api/local/device/approvals", (req, res) => {
    const b = body(req);
    return send(res, createApproval({
      ...deviceAuthOf(req),
      kind: b.kind, workspaceId: b.workspaceId, workspaceName: b.workspaceName,
      summary: b.summary, detail: b.detail, argsHash: b.argsHash, ttlMs: b.ttlMs,
    }));
  });

  app.get("/api/local/device/approvals/:id", async (req, res) => {
    const waitMs = Math.min(Math.max(Number(req.query?.wait) || 0, 0), 25_000);
    return send(res, await pollApproval({ ...deviceAuthOf(req), approvalId: req.params?.id, waitMs }));
  });

  app.post("/api/local/device/approvals/:id/consume", (req, res) =>
    send(res, consumeApproval({ ...deviceAuthOf(req), approvalId: req.params?.id })));

  app.get("/api/local/approvals", auth, (req, res) =>
    send(res, listApprovals({ userId: userIdOf(req) })));

  app.post("/api/local/approvals/:id/decide", auth, (req, res) => {
    const b = body(req);
    return send(res, decideApproval({
      userId: userIdOf(req), approvalId: req.params?.id, decision: b.decision, via: b.via,
    }));
  });

  // Institution (schools) policy: readable by any signed-in user so UI
  // and daemon can label caps honestly; writable by owner/admin only.
  app.get("/api/local/policy", auth, (_req, res) =>
    send(res, { ok: true, policy: effectivePolicy() }));

  app.put("/api/local/policy", auth, (req, res) => {
    const role = req.user?.role;
    if (role !== "owner" && role !== "admin") {
      return res.status(403).json({ ok: false, code: "admin_required", error: "Only an institution admin (owner/admin role) can change Concord Local policy." });
    }
    try {
      return send(res, setPolicy({ patch: body(req), updatedBy: userIdOf(req) }));
    } catch (e) {
      return res.status(400).json({ ok: false, code: "invalid_policy", error: String(e?.message || e) });
    }
  });

  // Lens workspace bindings: the signed-in person's own bindings and
  // bindable grants. The actor is the session user only — a userId in
  // the body is ignored, and someone else's grant reads as not found.
  app.get("/api/local/bindings", auth, (req, res) =>
    send(res, listBindings({ userId: userIdOf(req) })));

  app.post("/api/local/bindings", auth, (req, res) => {
    const b = body(req);
    return send(res, bindWorkspace({
      userId: userIdOf(req),
      lensId: b.lensId, tier: b.tier,
      workspaceId: b.workspaceId ?? b.grantId,
      deviceId: b.deviceId, mode: b.mode, exec: b.exec,
    }));
  });

  app.delete("/api/local/bindings/:lensId", auth, (req, res) =>
    send(res, unbindWorkspace({ userId: userIdOf(req), lensId: req.params?.lensId })));

  // Propose a text package into the lens's bound workspace. Files are
  // proposed as diffs sequentially; nothing is applied by this route.
  app.post("/api/local/bindings/:lensId/package", auth, async (req, res) => {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ ok: false, code: "auth_required", error: "Sign in to propose a package into a bound workspace." });
    }
    const lensId = req.params?.lensId;
    const executor = executorForBinding(userId, lensId);
    if (!executor) {
      return res.status(409).json({
        ok: false, code: "binding_not_found", applied: false,
        error: `No workspace is bound to lens "${lensId}" for your account. Bind one first (POST /api/local/bindings); nothing was proposed.`,
      });
    }
    const b = body(req);
    const result = await proposePackage(executor, { name: b.name, files: b.files });
    const status = result.ok ? 200
      : result.status === "invalid" ? 400
      : result.status === "partial" ? 207
      : 409;
    return res.status(status).json({ lensId, ...result });
  });

  // Lens package-provider route: the lens branch registered how to
  // build its package (ConKay Realization Package); this route
  // resolves + validates it and proposes into the caller's binding.
  // The actor is the session user; provider args cannot name another
  // user (userId is server-set, body userId ignored).
  app.post("/api/local/bindings/:lensId/package-provider", auth, async (req, res) => {
    const userId = userIdOf(req);
    if (!userId) {
      return res.status(401).json({ ok: false, code: "auth_required", error: "Sign in to propose a lens package into a bound workspace." });
    }
    const lensId = req.params?.lensId;
    const executor = executorForBinding(userId, lensId);
    if (!executor) {
      return res.status(409).json({
        ok: false, code: "binding_not_found", applied: false,
        error: `No workspace is bound to lens "${lensId}" for your account. Bind one first (POST /api/local/bindings); nothing was proposed.`,
      });
    }
    const b = body(req);
    const resolved = await packageFromProvider(lensId, {
      userId,
      designId: b.designId,
      binaryFiles: b.binaryFiles,
      db: globalThis._concordSTATE?.db ?? null,
    });
    if (!resolved.ok) {
      const status = resolved.code === "no_package_provider" ? 404
        : resolved.code === "invalid_package" ? 400 : 409;
      return res.status(status).json({ lensId, applied: false, ...resolved });
    }
    const result = await proposePackage(executor, resolved.package);
    const status = result.ok ? 200
      : result.status === "invalid" ? 400
      : result.status === "partial" ? 207
      : 409;
    return res.status(status).json({
      lensId, ...result,
      ...(resolved.meta ? { providerMeta: resolved.meta } : {}),
    });
  });

  // Workspace packs: price-0 publish/fork/install. The actor is the
  // session user only; a private pack belonging to someone else
  // reads as not found, and install proposes into the caller's own
  // lens binding — nothing is applied by these routes.
  app.get("/api/local/packs", auth, (req, res) =>
    send(res, listPacks({ userId: userIdOf(req) })));

  app.post("/api/local/packs", auth, (req, res) =>
    send(res, publishPack({ userId: userIdOf(req), pack: body(req) })));

  app.get("/api/local/packs/:id", auth, (req, res) =>
    send(res, getPack({ userId: userIdOf(req), packId: req.params?.id })));

  app.post("/api/local/packs/:id/fork", auth, (req, res) => {
    const b = body(req);
    return send(res, forkPack({
      userId: userIdOf(req), packId: req.params?.id,
      name: b.name, visibility: b.visibility, orgId: b.orgId,
    }));
  });

  // Install envelopes carry a string proposal status, so they do not
  // go through send() (which reads status as the HTTP code).
  const sendInstall = (res, result) => {
    const status = result.ok ? 200
      : result.code === "auth_required" ? 401
      : result.code === "pack_not_found" || result.code === "assignment_not_found" ? 404
      : result.status === "partial" ? 207
      : result.code === "lens_required" ? 400
      : 409;
    return res.status(status).json(result);
  };

  app.post("/api/local/packs/:id/install", auth, async (req, res) =>
    sendInstall(res, await installPack({
      userId: userIdOf(req), packId: req.params?.id, lensId: body(req).lensId,
    })));

  // Classroom: teacher publishes an assignment over a pack; students
  // install propose-only and submit a hash manifest. Submissions
  // list is teacher-all / student-own, enforced in the module.
  app.get("/api/local/classroom/assignments", auth, (req, res) =>
    send(res, listAssignments({ userId: userIdOf(req) })));

  app.post("/api/local/classroom/assignments", auth, (req, res) => {
    const b = body(req);
    return send(res, createAssignment({
      teacherId: userIdOf(req),
      title: b.title, packId: b.packId, pack: b.pack,
      lockedInputs: b.lockedInputs, requiredChecks: b.requiredChecks,
      dueAt: b.dueAt, orgId: b.orgId, cohortId: b.cohortId,
    }));
  });

  app.post("/api/local/classroom/assignments/:id/install", auth, async (req, res) =>
    sendInstall(res, await installAssignment({
      studentId: userIdOf(req), assignmentId: req.params?.id, lensId: body(req).lensId,
    })));

  app.post("/api/local/classroom/assignments/:id/submit", auth, (req, res) =>
    send(res, submitAssignment({
      studentId: userIdOf(req), assignmentId: req.params?.id,
      filesManifest: body(req).filesManifest,
    })));

  app.get("/api/local/classroom/assignments/:id/submissions", auth, (req, res) =>
    send(res, listSubmissions({
      userId: userIdOf(req), assignmentId: req.params?.id,
      scope: req.query?.scope,
    })));

  // Watch invalidations: external-change hints for the caller's bound
  // lenses (paired-device file watch; path/kind/hash only).
  app.get("/api/local/watch/invalidations", auth, (req, res) =>
    send(res, lensInvalidations({
      userId: userIdOf(req),
      since: Number(req.query?.since) || 0,
      lensId: typeof req.query?.lensId === "string" ? req.query.lensId : null,
    })));

  // Orgs/cohorts: actor is always the session user; membership and
  // role rules live in orgs.js (non-members read orgs as not found).
  app.get("/api/local/orgs", auth, (req, res) =>
    send(res, listOrgs({ userId: userIdOf(req) })));

  app.post("/api/local/orgs", auth, (req, res) => {
    const b = body(req);
    return send(res, createOrg({
      userId: userIdOf(req), name: b.name, policyCaps: b.policyCaps,
    }));
  });

  app.get("/api/local/orgs/:id", auth, (req, res) =>
    send(res, getOrg({ userId: userIdOf(req), orgId: req.params?.id })));

  app.put("/api/local/orgs/:id/policy-caps", auth, (req, res) =>
    send(res, setOrgPolicyCaps({
      userId: userIdOf(req), orgId: req.params?.id, policyCaps: body(req).policyCaps ?? body(req),
    })));

  app.post("/api/local/orgs/:id/members", auth, (req, res) => {
    const b = body(req);
    return send(res, setOrgMember({
      userId: userIdOf(req), orgId: req.params?.id,
      memberId: b.memberId ?? b.userId, role: b.role,
    }));
  });

  app.delete("/api/local/orgs/:id/members/:memberId", auth, (req, res) =>
    send(res, removeOrgMember({
      userId: userIdOf(req), orgId: req.params?.id, memberId: req.params?.memberId,
    })));

  app.post("/api/local/orgs/:id/cohorts", auth, (req, res) => {
    const b = body(req);
    return send(res, createCohort({
      userId: userIdOf(req), orgId: req.params?.id, name: b.name, memberIds: b.memberIds,
    }));
  });

  app.put("/api/local/orgs/:id/cohorts/:cohortId/members", auth, (req, res) =>
    send(res, setCohortMembers({
      userId: userIdOf(req), orgId: req.params?.id,
      cohortId: req.params?.cohortId, memberIds: body(req).memberIds,
    })));
}
