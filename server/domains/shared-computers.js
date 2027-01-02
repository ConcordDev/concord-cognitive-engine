// server/domains/shared-computers.js
//
// Shared computers actions (draft only, stays off).
// One action serves the button and Kay; pairing, pausing, resuming,
// removing, and queueing a job are ask-first for an agent
// (lib/ask-first.js) because they connect a machine to the account,
// stop it, cut its key, or send work to it. Reading needs a
// signed-in person. All checks live in lib/shared-computers.js,
// server-side, owner-scoped on every action. The machine-facing
// claim/complete surface is routes/shared-computers.js, authed by
// the machine's own key — never by a person session.

import { actorId, guardAnonWrites } from "../lib/lens-authz.js";
import {
  sharedStatus, pairStart, machineSetStatus, enqueueJob,
} from "../lib/shared-computers.js";

export default function registerSharedComputersActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction);
  const run = (fn) => async (ctx, _a, params) => {
    const me = actorId(ctx);
    if (!me) return { ok: false, error: "auth_required", message: "Sign in to see your computers." };
    if (!ctx?.db) return { ok: false, error: "no_database", message: "No database is available for your computers." };
    const r = await fn(ctx.db, me, params || {});
    return r.ok ? { ok: true, result: r } : { ...r, result: { errors: r.errors || (r.message ? [r.message] : []) } };
  };

  registerLensAction("shared_computers", "status", run((db, me, p) => sharedStatus(db, { userId: me, limit: p.limit, offset: p.offset,
    jobsLimit: p.jobsLimit, jobsOffset: p.jobsOffset,
    ledgerLimit: p.ledgerLimit, ledgerOffset: p.ledgerOffset })));
  registerLensAction("shared_computers", "pair-start", run((db, me, p) => pairStart(db, { userId: me, name: p.name })));
  registerLensAction("shared_computers", "pause", run((db, me, p) => machineSetStatus(db, { userId: me, machineId: p.machineId || p.id, status: "paused" })));
  registerLensAction("shared_computers", "resume", run((db, me, p) => machineSetStatus(db, { userId: me, machineId: p.machineId || p.id, status: "active" })));
  registerLensAction("shared_computers", "remove", run((db, me, p) => machineSetStatus(db, { userId: me, machineId: p.machineId || p.id, status: "removed" })));
  registerLensAction("shared_computers", "enqueue", run((db, me, p) => enqueueJob(db, {
    userId: me, kind: p.kind, request: p.request, idempotencyKey: p.idempotencyKey })));
}
